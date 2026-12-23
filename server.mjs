import http from 'node:http';
import {readFile, writeFile, mkdir, unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {parse,consolidate} from './parse.mjs';

const account = process.argv[2]?.toLowerCase();
if (!account || !/^[^@\s]+@[^@\s]+$/.test(account)) throw Error('Run node server.mjs your-job-email@example.com');
const dir = join(homedir(),'.job-tracker');
await mkdir(dir,{recursive:true,mode:0o700});
const client = JSON.parse(await readFile(join(dir,'credentials.json'),'utf8')).installed;
if (!client?.client_id || !client.client_secret) throw Error('Choose Desktop app credentials');
const tokenPath = join(dir,Buffer.from(account).toString('base64url')+'.token');
const host = '127.0.0.1:4317';
const origin = 'http://'+host;
const redirect_uri = origin+'/callback';
const scope = 'https://www.googleapis.com/auth/gmail.readonly';
let pending, access, expires = 0, cache;
const nonce = ()=>randomBytes(32).toString('base64url');
const assets = {'/':['index.html','text/html'],'/js/app.js':['js/app.js','text/javascript'],
  '/css/style.css':['css/style.css','text/css'],'/xlsx.js':['node_modules/xlsx/dist/xlsx.full.min.js','text/javascript']};

async function token(params) {
  const body = new URLSearchParams({client_id:client.client_id,client_secret:client.client_secret,...params});
  const response = await fetch('https://oauth2.googleapis.com/token',{method:'POST',body,signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('auth');
  return response.json();
}
async function gmail(path,bearer) {
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/'+path,
    {headers:{Authorization:'Bearer '+bearer},signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw Error(response.status===401?'auth':'gmail');
  return response.json();
}
async function verify(bearer) {
  if ((await gmail('profile',bearer)).emailAddress.toLowerCase() !== account) throw Error('wrong account');
}
async function refresh() {
  if (access && Date.now()<expires) return;
  const refresh_token = await readFile(tokenPath,'utf8').catch(()=>null);
  if (!refresh_token) throw Error('auth');
  const grant = await token({refresh_token,grant_type:'refresh_token'});
  await verify(grant.access_token);
  access=grant.access_token;
  expires=Date.now()+grant.expires_in*1000-60000;
}
function plain(part) {
  if (part.filename) return '';
  if (part.mimeType==='text/plain' && part.body?.data)
    return Buffer.from(part.body.data,'base64url').toString('utf8').split(/\n(?:>|On .*wrote:|From: )/)[0].slice(0,7000);
  if (part.mimeType==='text/html' && part.body?.data)
    return Buffer.from(part.body.data,'base64url').toString('utf8')
      .replace(/<(style|script|blockquote)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
      .replace(/<[^>]+>|&nbsp;/gi,' ').replace(/\s+/g,' ').slice(0,7000);
  return (part.parts||[]).map(plain).find(Boolean)||'';
}
async function sync() {
  await refresh();
  const q='newer_than:30d -in:spam -in:trash -in:sent -in:drafts -subject:"job alert" {subject:application subject:assessment subject:interview subject:screening subject:"next steps" subject:"coding challenge" subject:"offer letter" subject:"your availability" subject:"thanks for applying" subject:"thank you for applying" subject:"checking in about" subject:"follow up on your interest"}';
  const rows=[];
  let pageToken='';
  const since=cache?.time ? ' after:'+Math.floor((cache.time-60000)/1000) : '';
  const time=Date.now();
  do {
    const params=new URLSearchParams({q:q+since,maxResults:100});
    if (pageToken) params.set('pageToken',pageToken);
    const page=await gmail('messages?'+params,access);
    const items=page.messages||[];
    for(let i=0;i<items.length;i+=4) {
      const batch=await Promise.all(items.slice(i,i+4).map(async ({id})=>{
        const msg=await gmail('messages/'+id+'?format=full&fields=id,threadId,internalDate,snippet,payload',access);
        return parse(msg,account,plain(msg.payload));
      }));
      rows.push(...batch.filter(Boolean));
    }
    pageToken=page.nextPageToken;
  } while(pageToken);
  cache={version:1,time,jobs:consolidate([...(cache?.jobs||[]),...rows])};
  return cache;
}

let running;
http.createServer(async (req,res)=>{
  const send=(code,data,type='text/plain')=>{
    res.writeHead(code,{'Content-Type':type+'; charset=utf-8'});
    res.end(data);
  };
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
  if(req.headers.host!==host) return send(403,'Invalid host');
  const {pathname,searchParams}=new URL(req.url,origin);
  try {
    if(req.method==='GET' && Object.hasOwn(assets,pathname)){
      const [file,type]=assets[pathname];
      let data=await readFile(new URL(file,import.meta.url),'utf8').catch(()=>null);
      if (data===null) return send(404,'Missing asset');
      if(pathname==='/') data=data.replace(/https:\/\/cdn.sheetjs.com[^"]+/, '/xlsx.js');
      return send(200,data,type);
    }
    if(pathname==='/callback' && req.method==='GET'){
      if(!pending || pending.until<Date.now() || searchParams.get('state')!==pending.state) return send(400,'Restart sign-in.');
      const {verifier}=pending;
      pending=null;
      if(!searchParams.get('code')) return send(400,'Authorization cancelled. Return to the tracker.');
      const grant=await token({code:searchParams.get('code'),code_verifier:verifier,redirect_uri,grant_type:'authorization_code'});
      if(!grant.refresh_token) throw Error('auth');
      await verify(grant.access_token);
      await writeFile(tokenPath,grant.refresh_token,{mode:0o600});
      access=null;cache=null;
      res.writeHead(303,{Location:'/'}); return res.end();
    }
    if(req.method!=='POST' || req.headers.origin!==origin || req.headers['x-tracker']!=='1') return send(403,'Local requests only');
    if(pathname==='/connect'){
      pending={state:nonce(),verifier:nonce(),until:Date.now()+600000};
      const params=new URLSearchParams({client_id:client.client_id,redirect_uri,scope,
        response_type:'code',access_type:'offline',prompt:'consent',login_hint:account,state:pending.state,
        code_challenge_method:'S256',code_challenge:createHash('sha256').update(pending.verifier).digest('base64url')});
      return send(200,'https://accounts.google.com/o/oauth2/v2/auth?'+params);
    }
    if(pathname==='/disconnect'){
      if(running) return send(409,'Wait for sync to finish.');
      await unlink(tokenPath).catch(e=>{if(e.code!=='ENOENT')throw e});
      access=null;pending=null;cache=null;
      return send(200,'Disconnected. Existing rows remain in this browser.');
    }
    if(pathname==='/sync'){
      running ||= sync().finally(()=>{running=null});
      return send(200,JSON.stringify(await running),'application/json');
    }
    send(404,'Unknown request');
  } catch(error) {
    if(error.message==='wrong account') return send(403,'Wrong Gmail account. Return to the tracker and choose the configured account.');
    if(error.message==='auth') return send(401,'Connect your job Gmail account to enable sync.');
    send(502,'Sync failed. Check Gmail API access and your connection, then retry.');
  }
}).listen(4317,'127.0.0.1',()=>console.log('Open '+origin));

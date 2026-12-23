import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {once} from 'node:events';

test('local OAuth callback, sync, account guard and disconnect with mocked Google endpoints', async t=>{
  const home=await mkdtemp(join(tmpdir(),'tracker-test-'));
  const dir=join(home,'.job-tracker');
  await mkdir(dir);
  await writeFile(join(dir,'credentials.json'),JSON.stringify({installed:{client_id:'test',client_secret:'test'}}));
  const account='tester@example.org';
  process.env.HOME=home;
  process.argv[2]=account;
  const request=global.fetch;
  let profile='other@example.org';
  global.fetch=async input=>{
    const url=new URL(input);
    if(url.hostname==='oauth2.googleapis.com') return Response.json({access_token:'mock',refresh_token:'dummy',expires_in:3600});
    assert.equal(url.hostname,'gmail.googleapis.com');
    if(url.pathname.endsWith('/profile')) return Response.json({emailAddress:profile});
    if(url.pathname.endsWith('/messages')) return Response.json({messages:[{id:'123'}]});
    return Response.json({id:'123',threadId:'xyz',internalDate:Date.now(),payload:{headers:[
      {name:'Subject',value:'Interview Invitation for Engineer at Example'}],
      mimeType:'text/plain',body:{data:Buffer.from('Please respond by March 6, 2027').toString('base64url')}}});
  };
  const create=http.createServer;
  let server;
  http.createServer=(...args)=>{server=create(...args);return server;};
  t.after(async()=>{server?.close();http.createServer=create;global.fetch=request;await rm(home,{recursive:true,force:true});});
  await import('./server.mjs');
  if (!server.listening) await once(server,'listening');
  const origin='http://127.0.0.1:4317';
  const post=path=>request(origin+path,{method:'POST',headers:{Origin:origin,'X-Tracker':'1'}});
  async function login() {
    const url=new URL(await (await post('/connect')).text());
    assert.match(url.searchParams.get('scope'),/gmail.readonly$/);
    return request(origin+'/callback?code=test&state='+url.searchParams.get('state'),{redirect:'manual'});
  }
  assert.equal((await post('/sync')).status,401);
  assert.equal((await login()).status,403);
  profile=account;
  assert.equal((await login()).status,303);
  const data=await (await post('/sync')).json();
  assert.equal(data.jobs[0].due,'2027-03-06');
  assert.equal(data.jobs[0].status,'Interview');
  assert.equal((await post('/disconnect')).status,200);
  assert.equal((await post('/sync')).status,401);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {parse,consolidate} from './parse.mjs';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function mail(value, snippet='', threadId='a', day=1) {
  return parse({id:'abcdef',threadId,snippet,internalDate:Date.UTC(2026,0,day),
    payload:{headers:[{name:'From',value:'Acme Careers <careers@example.org>'},{name:'Subject',value}]}},'user@example.org');
}
test('screening date and employer',()=>{
  const row=mail('Action Requested: Your application for Software Engineer position at Acme (123)','Reply no later than Monday, January 12, 2026.');
  assert.equal(row.due,'2026-01-12');
  assert.equal(row.company,'Acme');
  assert.equal(row.role,'Software Engineer');
  assert.equal(row.status,'Screening');
});
test('assessment submission clears an old deadline across threads',()=>{
  const a=mail('Reminder: Acme Embedded Engineer Technical Assessment Invite','Due January 8.');
  const b=mail('Your assessment is being reviewed by Acme','','b',2);
  const rows=consolidate([b,a,a]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].assessment,'Submitted');
  assert.equal(rows[0].due,'');
});
test('interview invitation, time and rejection',()=>{
  const a=mail('Interview Invitation for Developer at Acme');
  assert.equal(a.role,'Developer');
  const b=mail('Interview confirmed','Scheduled for January 7, 2026 at 10:00 AM ET','a',2);
  assert.equal(consolidate([a,b])[0].interview,'2026-01-07 10:00 AM ET');
  assert.equal(mail('Your application','You have not been selected.').status,'Rejected');
});
test('job ads and unrelated mail are ignored',()=>{
  assert.equal(mail('Job alert: interview invitation'),undefined);
  assert.equal(mail('Newsletter'),undefined);
});
test('browser merge handles replay, edits, rejected links and deletion',()=>{
  const node=()=>({append(){},replaceChildren(){},insertRow:node,insertCell:node,value:'All',
    options:['Interview','Applied','Assessment','Under review'].map(value=>({value}))});
  const elements={};
  const data=new Map();
  const context=vm.createContext({document:{getElementById:id=>elements[id]??=node(),createElement:node},
    location:{origin:'file://'},localStorage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)},URL});
  vm.runInContext(readFileSync(new URL('./js/app.js',import.meta.url),'utf8'),context);
  const row=mail('Interview Invitation for Developer at Acme');
  const sync=r=>context.merge({version:1,jobs:[r]});
  sync(row);sync(row);
  assert.equal(JSON.parse(data.get('jobs')).length,1);
  sync({...row,action:'Done',updated:'2026-02-01T00:00:00Z'});
  sync(row);
  assert.equal(JSON.parse(data.get('jobs'))[0].action,'Done');
  assert.throws(()=>sync({...row,email:'javascript:alert(1)'}));
  data.set('removedJobIds',JSON.stringify([row.id]));
  context.save([]);sync(row);
  assert.equal(data.get('jobs'),'[]');
});

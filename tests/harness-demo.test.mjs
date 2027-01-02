import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoAdapter} from '../scripts/demo-adapter.mjs';
import {fixture,uuid} from './harness-fixture.mjs';

test('restart of the local adapter ignores an unknown admission and drains another session',async t=>{
  const h=await fixture(t),a=await h.send(),leaseId=await h.claim(a),threadId=await h.bind();
  assert.equal((await h.rpc('mark_dispatched',{messageId:a,leaseId,threadId,turnId:uuid()})).status,'verified');
  for(let i=0;i<51;i++)await h.send();
  h.db.exec("UPDATE workbench_messages SET created_at='2000-01-01T00:00:00.000Z' WHERE task_id='a'");
  await h.bind('b');
  const b=await h.send('b'),claims=[];
  const demo=createDemoAdapter({rpc:(name,args)=>{
    if(name==='claim')claims.push(args.messageId);
    return h.rpc(name,args)
  },delayMs:0});
  for(let i=0;i<3;i++)await demo.tick();
  assert.deepEqual(claims,[b]);
  assert.equal((await h.history('a')).messages.filter(m=>m.role==='assistant').length,0);
  const replies=(await h.history('b')).messages.filter(m=>m.role==='assistant');
  assert.equal(replies.length,1);assert.equal(replies[0].replyTo,b);
  assert.match(replies[0].text,/Local simulation/);
  assert.deepEqual((await h.rpc('list_dispatched')).messages.map(m=>m.messageId),[a]);
});

test('the local adapter advances its receipt cursor and cycles after the final page',async()=>{
  const cursor={dispatchedAt:'2026-01-01T00:00:00.000Z',messageId:uuid()},calls=[];
  const demo=createDemoAdapter({rpc:async(name,args)=>{
    if(name==='list_pending')return {messages:[]};
    assert.equal(name,'list_dispatched');calls.push(args);
    return args.after?{messages:[]}:{messages:[],nextCursor:cursor};
  }});
  await demo.tick();await demo.tick();await demo.tick();
  assert.deepEqual(calls,[{limit:50},{limit:50,after:cursor},{limit:50}]);
});

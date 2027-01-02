import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,uuid,attachment} from './harness-fixture.mjs';

test('race: a native receipt between the ordinary check and commit wins exclusively',async t=>{
  const h=await fixture(t),threadId=await h.bind(),messageId=await h.send(),leaseId=await h.claim(messageId),turnId=uuid();
  const save=h.DB.batch.bind(h.DB);
  h.DB.batch=async statements=>{
    h.DB.batch=save;
    assert.equal((await h.rpc('mark_dispatched',{messageId,leaseId,threadId,turnId})).status,'verified');
    return save(statements);
  };
  const reply=await h.rpc('reply_complete',{messageId,leaseId,text:'Ordinary',status:'completed'});
  assert.equal(reply.rejected,true);
  assert.equal((await h.history()).messages.length,1);
  assert.deepEqual((await h.rpc('list_dispatched')).messages.map(m=>m.turnId),[turnId]);
  const terminal={messageId,threadId,turnId,nativeOutcome:'completed',text:'Synthetic result'};
  assert.equal((await h.rpc('reconcile_native_terminal',terminal)).status,'verified');
  assert.equal((await h.rpc('reconcile_native_terminal',terminal)).status,'unchanged');
  assert.equal((await h.history()).messages.length,2);
});
test('lost claim acknowledgment interleaved with admission cannot return a stale lease',async t=>{
  const h=await fixture(t),threadId=await h.bind(),messageId=await h.send(),leaseId=await h.claim(messageId),turnId=uuid();
  const prepare=h.DB.prepare.bind(h.DB);
  h.DB.prepare=sql=>{
    const q=prepare(sql);
    if(!sql.includes('workbench_conversation_dispositions')||!sql.startsWith('SELECT'))return q;
    h.DB.prepare=prepare;
    return {bind(...args){const bound=q.bind(...args);return {...bound,first:async()=>{
      assert.equal((await h.rpc('mark_dispatched',{messageId,leaseId,threadId,turnId})).status,'verified');
      return bound.first();
    }}}};
  };
  assert.equal((await h.rpc('claim',{messageId,claimId:leaseId})).status,'already_dispatched');
  assert.equal((await h.rpc('renew_claim',{messageId,leaseId})).status,'conflict');
});
test('blocked backlog cannot consume the ready queue window of another conversation',async t=>{
  const h=await fixture(t),threadId=await h.bind(),messageId=await h.send(),leaseId=await h.claim(messageId);
  await h.rpc('mark_dispatched',{messageId,leaseId,threadId,turnId:uuid()});
  for(let i=0;i<52;i++)await h.send();
  h.db.exec("UPDATE workbench_messages SET created_at='2000-01-01T00:00:00.000Z' WHERE task_id='a'");
  const ready=await h.send('b');
  for(const limit of [1,20,50]){
    const list=(await h.rpc('list_pending',{limit})).messages;
    assert.equal(list[0].id,ready);
    assert.equal(list.length,limit);
    assert.ok(list.slice(1).every(m=>m.blocked===true));
  }
  await h.claim(ready);
  h.expire(ready);
  const expired=(await h.rpc('list_pending',{limit:1})).messages[0];
  assert.equal(expired.id,ready);assert.equal(expired.expired,true);
});
test('same millisecond FIFO uses insertion order even when UUID order is reversed',async t=>{
  const h=await fixture(t);
  const ids=['ffffffff-ffff-4fff-8fff-ffffffffffff','11111111-1111-4111-8111-111111111111'];
  const time='2026-01-01T00:00:00.000Z';
  for(const id of ids)h.db.prepare("INSERT INTO workbench_messages(id,owner_id,task_id,role,client_id,text,status,created_at,updated_at) VALUES(?,'owner','a','user',?,'Test','queued',?,?)").run(id,id,time,time);
  assert.deepEqual((await h.history()).messages.map(m=>m.id),ids);
  assert.deepEqual((await h.rpc('list_pending')).messages.map(m=>m.id),ids);
  assert.equal((await h.rpc('claim',{messageId:ids[1],claimId:uuid()})).status,'conflict');
  await h.claim(ids[0]);
});
test('case variants of a native thread cannot bind different conversations',async t=>{
  const h=await fixture(t),threadId=await h.bind('a','fedcba01-1234-4123-8123-abcdefabcdef');
  const second=await h.rpc('bind_native_thread',{taskId:'b',threadId:threadId.toUpperCase()});
  assert.equal(second.status,'conflict');
  assert.equal((await h.rpc('get_native_route',{taskId:'b'})).route,null);
});
test('same turn in another case cannot produce a second dispatch',async t=>{
  const h=await fixture(t),threadId=await h.bind(),messageId=await h.send(),leaseId=await h.claim(messageId);
  const turnId='fedcba01-5555-4123-8123-abcdefabcdef';
  await h.rpc('mark_dispatched',{messageId,leaseId,threadId,turnId});
  await h.rpc('reconcile_native_terminal',{messageId,threadId,turnId,nativeOutcome:'completed',text:'Checked'});
  const id=await h.send(),next=await h.claim(id);
  assert.equal((await h.rpc('mark_dispatched',{messageId:id,leaseId:next,threadId,turnId:turnId.toUpperCase()})).status,'conflict');
});
test('cancellation and confirmed questions are never reported as lease recovery',async t=>{
  const h=await fixture(t),id=await h.send();
  await h.request('/api/messages','PATCH',{taskId:'a',messageId:id,action:'cancel'});
  const messageId=await h.send(),leaseId=await h.claim(messageId);
  await h.rpc('reply_complete',{messageId,leaseId,text:'Choose',status:'needs_attention'});
  for(const mid of [id,messageId])assert.equal((await h.rpc('recover_expired',{messageId:mid})).status,'conflict');
});
test('lease expires before attachment transfer and registration',async t=>{
  const h=await fixture(t),a=await attachment(h);
  assert.ok((await a.read()).dataBase64);
  h.expire(a.messageId);
  assert.equal((await a.read()).rejected,true);
  assert.equal((await a.register()).rejected,true);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM workbench_attachment_deliveries').get().n,0);
});
test('lease expires during attachment digest verification',async t=>{
  const h=await fixture(t),a=await attachment(h);
  const prepare=h.DB.prepare.bind(h.DB);
  h.DB.prepare=sql=>{
    const q=prepare(sql);
    if(!sql.includes('FROM workbench_attachment_chunks'))return q;
    h.DB.prepare=prepare;
    return {bind(...args){const b=q.bind(...args);return {...b,first:async()=>{const row=await b.first();h.expire(a.messageId);return row}}}};
  };
  const result=await a.read();
  assert.equal(result.rejected,true);assert.equal(result.dataBase64,undefined);
});
test('dispatch closes file transfer while preserving the registered proof',async t=>{
  const h=await fixture(t),threadId=await h.bind(),a=await attachment(h);
  assert.equal((await a.register()).status,'verified');
  assert.equal((await h.rpc('mark_dispatched',{messageId:a.messageId,leaseId:a.leaseId,threadId,turnId:uuid()})).status,'verified');
  assert.equal((await a.read()).rejected,true);
  const file=(await h.rpc('get_message_attachments',{messageId:a.messageId})).attachments[0];
  assert.equal(file.libraryFileId,'libfile_synthetic_only');
});
test('two tabs cannot queue contradictory choices, replay of saved intent is safe',async t=>{
  const h=await fixture(t),messageId=await h.send(),leaseId=await h.claim(messageId);
  const r=await h.rpc('reply_complete',{messageId,leaseId,text:'Please choose one: ① Amber; ② Blue',status:'needs_attention'});
  const clientId='choice_'+r.message.id;
  const first=await h.post('a',{clientId,text:'Amber'});
  assert.equal(first.http,200);
  assert.equal((await h.post('a',{clientId,text:'Amber'})).message.id,first.message.id);
  assert.equal((await h.post('a',{clientId,text:'Blue'})).http,409);
  assert.equal((await h.post('b',{clientId,text:'Amber'})).http,409);
  assert.equal((await h.rpc('list_pending')).messages.length,1);
});
test('stale choice loses to a newer ordinary submission at the SQL write boundary',async t=>{
  const h=await fixture(t),messageId=await h.send(),leaseId=await h.claim(messageId);
  const r=await h.rpc('reply_complete',{messageId,leaseId,text:'Please choose one: ① Amber; ② Blue',status:'completed'});
  const save=h.DB.batch.bind(h.DB);
  h.DB.batch=async statements=>{h.DB.batch=save;await h.send('a',{text:'Changed request'});return save(statements)};
  const late=await h.post('a',{clientId:'choice_'+r.message.id,text:'Blue'});
  assert.equal(late.http,409);
  assert.equal((await h.rpc('list_pending')).messages.length,1);
});
test('lost acknowledgement can be checked in exact owner history without a second POST',async t=>{
  const h=await fixture(t),clientId=uuid(),text='Same words';
  await h.send('a',{text});
  const messageId=await h.send('a',{text,clientId});
  const history=await h.history();
  assert.ok(Number.isSafeInteger(history.revision));
  assert.deepEqual(history.messages.filter(m=>m.clientId===clientId).map(m=>m.id),[messageId]);
  assert.ok((await h.rpc('list_pending')).messages.every(m=>!('clientId' in m)));
  assert.equal((await h.history('b')).messages.length,0);
});
test('init acknowledgement loss: discard targets only the matching empty upload',async t=>{
  const h=await fixture(t),post=body=>h.request('/api/attachments','POST',body);
  const init={action:'init',taskId:'a',clientId:uuid(),name:'test.txt',mime:'text/plain',size:100,sha256:'a'.repeat(64)};
  assert.equal((await post(init)).http,200);
  const remove={action:'discard_init',taskId:'a',clientId:init.clientId,sha256:init.sha256};
  for(const extra of [{taskId:'b'},{sha256:'b'.repeat(64)}]){
    assert.notEqual((await post({...remove,...extra})).status,'discarded');
    assert.equal(h.db.prepare('SELECT count(*) AS n FROM workbench_attachments').get().n,1);
  }
  assert.equal((await post(remove)).status,'discarded');
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM workbench_attachments').get().n,0);
  const a=await attachment(h);
  assert.notEqual((await post({...remove,clientId:a.init.clientId,sha256:a.init.sha256})).status,'discarded');
  assert.equal((await a.read()).rejected,false);
});

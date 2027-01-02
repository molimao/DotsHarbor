import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,uuid,attachment} from './harness-fixture.mjs';

test('summary counts, latest activity, unread and owner revision share one SQLite read',async t=>{
  const h=await fixture(t),messageId=await h.send(),leaseId=await h.claim(messageId);
  await h.rpc('reply_complete',{messageId,leaseId,text:'Sample result',status:'completed'});
  await h.send('b');
  const before=(await h.request('/api/queue-revision')).revision;
  const prepare=h.DB.prepare.bind(h.DB),reads=[];
  h.DB.prepare=sql=>{reads.push(sql);return prepare(sql)};
  const r=await h.request('/api/queue-summary');
  assert.equal(r.http,200);assert.equal(reads.length,1);assert.equal(r.revision,before);
  assert.equal(r.tasks.b.queued,1);assert.equal(r.unreadByTask.a,1);assert.equal(r.unreadTotal,1);
  assert.ok(r.latest.a&&r.latest.b);assert.doesNotMatch(JSON.stringify(r),/Sample result/);
});

test('only a completed response tied to this prompt closes its reminder, preserving both receipts',async t=>{
  const h=await fixture(t),messageId=await h.send(),leaseId=await h.claim(messageId);
  const q=await h.rpc('reply_complete',{messageId,leaseId,text:'Choose one: ① Amber; ② Blue',status:'needs_attention'});
  const queue=async()=>(await h.request('/api/queue-summary')).tasks.a;
  const unrelated=await h.send(),another=await h.claim(unrelated);
  await h.rpc('reply_complete',{messageId:unrelated,leaseId:another,text:'Please check again.',status:'needs_attention'});
  assert.equal((await queue()).awaitingAction,2);
  assert.equal((await h.post('a',{clientId:'choice_'+q.message.id,text:'Amber'})).http,409);
  const prompt=(await h.history()).messages.at(-1);
  const answer=await h.send('a',{clientId:'choice_'+prompt.id,text:'Blue'});
  assert.equal((await queue()).awaitingAction,2);
  await h.rpc('reply_complete',{messageId:answer,leaseId:await h.claim(answer),text:'Processed',status:'completed'});
  assert.equal((await queue()).awaitingAction,1);
  const rows=(await h.history()).messages;
  assert.equal(rows.find(x=>x.id===q.message.id).attentionState,'awaiting_action');
  assert.equal(rows.find(x=>x.id===prompt.id).attentionState,'answered');
  assert.equal(rows.find(x=>x.id===prompt.id).status,'needs_attention');
});

test('page through native receipts without missing equal timestamps or replaying the prior page',async t=>{
  const h=await fixture(t),all=[];
  for(const taskId of ['a','b','c']){
    const threadId=await h.bind(taskId),messageId=await h.send(taskId),turnId=uuid(),leaseId=await h.claim(messageId);
    await h.rpc('mark_dispatched',{messageId,leaseId,threadId,turnId});all.push(messageId);
  }
  h.db.exec("UPDATE workbench_messages SET dispatched_at='2026-01-01T00:00:00.000Z'");
  const first=await h.rpc('list_dispatched',{limit:2}),last=first.messages.at(-1);
  assert.equal(first.nextCursor.messageId,last.messageId);
  await h.rpc('reconcile_native_terminal',{messageId:last.messageId,threadId:last.threadId,turnId:last.turnId,nativeOutcome:'completed',text:'Done'});
  const next=await h.rpc('list_dispatched',{limit:2,after:first.nextCursor});
  assert.equal(next.nextCursor,undefined);
  assert.deepEqual([...first.messages,...next.messages].map(m=>m.messageId),all.sort());
  assert.equal((await h.rpc('list_dispatched',{after:{...first.nextCursor,dispatchedAt:'bad'}})).rejected,true);
  assert.equal((await h.rpc('list_dispatched',{after:{...first.nextCursor,owner:'other'}})).rejected,true);
});

test('registration races lease expiry at the INSERT, leaving no proof row',async t=>{
  const h=await fixture(t),a=await attachment(h),prepare=h.DB.prepare.bind(h.DB);
  h.DB.prepare=sql=>{
    if(sql.startsWith('INSERT INTO workbench_attachment_deliveries'))h.expire(a.messageId);
    return prepare(sql);
  };
  assert.equal((await a.register()).rejected,true);
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM workbench_attachment_deliveries').get().n,0);
});

test('crash with no admission receipt stays unverified without a retry or invented assistant result',async t=>{
  const h=await fixture(t),id=await h.send();
  await h.claim(id);h.expire(id);
  for(let pass=0;pass<2;pass++)assert.equal((await h.rpc('recover_expired',{messageId:id})).status,'needs_attention');
  assert.equal((await h.rpc('list_pending')).messages.length,0);
  assert.equal((await h.rpc('list_dispatched')).messages.length,0);
  assert.equal((await h.rpc('claim',{messageId:id,claimId:uuid()})).rejected,true);
  const history=(await h.history()).messages;
  assert.equal(history.length,1);assert.equal(history[0].attentionState,'unverified');
  assert.equal((await h.request('/api/queue-summary')).tasks.a.unverified,1);
});

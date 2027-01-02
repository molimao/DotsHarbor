import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture,uuid} from './harness-fixture.mjs';

// Exercise the assembled Worker's RPC and owner endpoints, including the real
// migration triggers, using SQLite transactions. A zero-row UPDATE is success.
async function setup(t,taskId='a',options={}){
  const h=await fixture(t,options),messageId=await h.send(taskId),leaseId=await h.claim(messageId);
  const args={messageId,leaseId,text:'Synthetic final answer',status:'completed'};
  const reply=(overrides={})=>h.rpc('reply_complete',{...args,...overrides});
  const rows=()=>h.db.prepare(`SELECT id,role,status,reply_to,lease_token,lease_until,native_turn_id
    FROM workbench_messages WHERE task_id=? ORDER BY rowid`).all(taskId);
  const seq=()=>h.db.prepare('SELECT count(*) n FROM workbench_reply_sequence WHERE task_id=?').get(taskId).n;
  function pair(r,status='completed'){
    const all=rows();
    assert.equal(all.length,2);
    const [u,a]=all;
    assert.deepEqual([u.id,u.role,u.status,u.lease_token,u.lease_until],
      [messageId,'user',status,null,null]);
    assert.deepEqual([a.role,a.status,a.reply_to,a.id],['assistant',status,u.id,r.message.id]);
    assert.equal(r.userMessage.status,status);
    assert.equal(r.message.replyTo,messageId);
    assert.equal(seq(),1);
  }
  function pending(){
    const all=rows();
    assert.equal(all.length,1);
    assert.deepEqual([all[0].role,all[0].status,all[0].lease_token],['user','processing',leaseId]);
    assert.equal(seq(),0);
  }
  function intercept(action){
    const save=h.DB.batch.bind(h.DB);
    h.DB.batch=async statements=>{
      h.DB.batch=save;
      return action(save,statements);
    };
  }
  function expireSoon(){
    const end=Date.now()+900;
    h.db.prepare("UPDATE workbench_messages SET lease_until=? WHERE id=?").run(new Date(end).toISOString(),messageId);
    return async()=>{
      await sleep(Math.max(0,end-Date.now()+60));
      const row=h.db.prepare("SELECT julianday(lease_until)<=julianday('now') AS expired FROM workbench_messages WHERE id=?").get(messageId);
      assert.equal(row.expired,1);
    };
  }
  return {...h,messageId,leaseId,reply,pair,pending,rows,intercept,expireSoon};
}

test('lease expires between accepted INSERT and finish: commit exactly one complete pair',async t=>{
  const h=await setup(t),cross=h.expireSoon();
  let crossed=false,counts;
  h.intercept(async(save,[insert,...rest])=>{
    const result=await save([{run:async()=>{
      const inserted=await insert.run();
      assert.equal(inserted.meta.changes,1);
      await cross();crossed=true;
      return inserted;
    }},...rest]);
    counts=result.slice(0,2).map(x=>x.meta.changes);
    return result;
  });
  const r=await h.reply();
  assert.equal(crossed,true);
  assert.deepEqual(counts,[1,1]);
  assert.equal(r.status,'verified');h.pair(r);
  assert.equal((await h.rpc('recover_expired',{messageId:h.messageId})).rejected,true);
  const again=await h.reply();
  assert.equal(again.status,'unchanged');assert.equal(again.message.id,r.message.id);h.pair(again);
  assert.equal((await h.reply({text:'Contradictory'})).status,'conflict');
  assert.equal((await h.history()).messages.length,2);
});

test('lease expires after preflight but before INSERT: zero writes, no fabricated answer',async t=>{
  const h=await setup(t),cross=h.expireSoon();
  let counts;
  h.intercept(async(save,statements)=>{
    await cross();
    const result=await save(statements);
    counts=result.map(x=>x.meta.changes);
    return result;
  });
  const r=await h.reply();
  assert.equal(r.status,'conflict');assert.ok(counts.every(n=>n===0));h.pending();
  assert.equal((await h.rpc('recover_expired',{messageId:h.messageId})).status,'needs_attention');
  assert.equal((await h.reply()).rejected,true);
  assert.deepEqual((await h.history()).messages.map(x=>x.attentionState),['unverified']);
});

test('forced zero-row finish rolls back assistant, read sequence and trigger revisions',async t=>{
  const h=await setup(t);
  const rev=async()=>(await h.request('/api/queue-revision')).revision;
  const before=await rev();
  h.db.exec(`CREATE TEMP TRIGGER ignore_finish BEFORE UPDATE OF status ON workbench_messages
    WHEN OLD.role='user' AND OLD.status='processing' AND NEW.status='completed'
    BEGIN SELECT RAISE(IGNORE); END`);
  const r=await h.reply();
  assert.equal(r.rejected,true);h.pending();
  assert.equal(await rev(),before);
  h.db.exec('DROP TRIGGER ignore_finish');
  const retry=await h.reply();assert.equal(retry.status,'verified');h.pair(retry);
});

test('SQL error after assistant insert rolls back all effects before a successful retry',async t=>{
  const h=await setup(t);
  h.db.exec(`CREATE TEMP TRIGGER stop_finish BEFORE UPDATE OF status ON workbench_messages
    WHEN OLD.role='user' AND NEW.status='completed' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END`);
  assert.equal((await h.reply()).rejected,true);h.pending();
  h.db.exec('DROP TRIGGER stop_finish');
  const retry=await h.reply();assert.equal(retry.status,'verified');h.pair(retry);
});

test('a new lease or an expired recovery winning before INSERT cannot be finalized by stale work',async t=>{
  const h=await setup(t),next=uuid();
  h.intercept(async(save,statements)=>{
    h.db.prepare("UPDATE workbench_messages SET lease_token=? WHERE id=?").run(next,h.messageId);
    return save(statements);
  });
  assert.equal((await h.reply()).status,'conflict');
  assert.equal(h.rows().length,1);assert.equal(h.rows()[0].lease_token,next);
  h.intercept(async(save,statements)=>{
    h.expire(h.messageId);
    await h.rpc('recover_expired',{messageId:h.messageId});
    return save(statements);
  });
  assert.equal((await h.reply({leaseId:next})).status,'conflict');
  assert.deepEqual(h.rows().map(x=>[x.role,x.status]),[['user','needs_attention']]);
});

test('lost post-commit acknowledgement retries idempotently even for a failed answer',async t=>{
  const h=await setup(t);
  h.intercept(async(save,statements)=>{
    await save(statements);
    throw Error('synthetic lost response');
  });
  assert.equal((await h.reply({status:'failed'})).rejected,true);
  const retry=await h.reply({status:'failed'});
  assert.equal(retry.status,'unchanged');h.pair(retry,'failed');
  assert.equal((await h.reply()).status,'conflict');
});

test('a simultaneous identical reply between user and assistant reads returns the same receipt',async t=>{
  const h=await setup(t),prepare=h.DB.prepare.bind(h.DB);
  let first;
  h.DB.prepare=sql=>{
    const plan=prepare(sql);
    if(!sql.includes("reply_to=? AND role='assistant'"))return plan;
    h.DB.prepare=prepare;
    return {bind(...args){
      const stmt=plan.bind(...args);
      return {...stmt,first:async()=>{first=await h.reply();return stmt.first()}};
    }};
  };
  const retry=await h.reply();
  assert.equal(first.status,'verified');
  assert.equal(retry.status,'unchanged');assert.equal(first.message.id,retry.message.id);h.pair(retry);
});

test('competing ordinary completion beats late native admission and every divergent retry',async t=>{
  const h=await setup(t),threadId=await h.bind(),turnId=uuid();
  let winner;
  h.intercept(async(save,statements)=>{
    winner=await h.reply({status:'needs_attention'});
    return save(statements);
  });
  assert.equal((await h.reply()).status,'conflict');
  assert.equal(winner.status,'verified');h.pair(winner,'needs_attention');
  assert.equal((await h.rpc('mark_dispatched',{messageId:h.messageId,leaseId:h.leaseId,threadId,turnId})).status,'conflict');
  assert.equal((await h.rpc('list_dispatched')).messages.length,0);
  assert.equal(h.rows()[0].native_turn_id,null);
});

test('native admission before ordinary INSERT wins, survives expiry and terminal no-op rollback',async t=>{
  const h=await setup(t),threadId=await h.bind(),turnId=uuid(),messageId=h.messageId;
  let admission;
  h.intercept(async(save,statements)=>{
    admission=await h.rpc('mark_dispatched',{messageId,leaseId:h.leaseId,threadId,turnId});
    return save(statements);
  });
  assert.equal((await h.reply()).status,'native_reconciliation_required');
  assert.equal(admission.status,'verified');h.pending();
  h.expire(messageId);
  assert.equal((await h.rpc('recover_expired',{messageId})).status,'needs_attention');
  const terminal=()=>h.rpc('reconcile_native_terminal',{threadId,turnId,messageId,nativeOutcome:'completed',text:'Synthetic terminal'});
  h.db.exec(`CREATE TEMP TRIGGER ignore_terminal BEFORE UPDATE OF status ON workbench_messages
    WHEN OLD.role='user' AND NEW.status='completed' BEGIN SELECT RAISE(IGNORE); END`);
  assert.equal((await terminal()).rejected,true);
  assert.equal(h.rows().length,1);
  assert.deepEqual((await h.rpc('list_dispatched')).messages.map(x=>x.turnId),[turnId]);
  h.db.exec('DROP TRIGGER ignore_terminal');
  const done=await terminal();
  assert.equal(done.status,'verified');h.pair(done);
  assert.equal((await terminal()).status,'unchanged');
  assert.equal((await h.rpc('list_dispatched')).messages.length,0);
  assert.equal((await h.reply()).status,'native_reconciliation_required');
});

test('a separate SQLite connection cannot see an orphan or admit native work inside the winning transaction',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'harbor-reply-')),database=join(dir,'queue.sqlite');
  const h=await setup(t,'a',{database});
  const other=new DatabaseSync(database);
  t.after(()=>{other.close();rmSync(dir,{recursive:true,force:true})});
  other.exec('PRAGMA busy_timeout=0');
  const read=()=>other.prepare("SELECT role,status,native_turn_id FROM workbench_messages WHERE task_id='a' ORDER BY rowid").all();
  const admit=()=>other.prepare("UPDATE workbench_messages SET native_turn_id=? WHERE id=? AND status='processing' AND lease_token=? AND native_turn_id IS NULL").run(uuid(),h.messageId,h.leaseId);
  let blocked=false;
  h.intercept(async(save,[insert,...rest])=>save([{run:async()=>{
    const result=await insert.run();
    assert.equal(result.meta.changes,1);
    assert.deepEqual(read().map(m=>[m.role,m.status]),[['user','processing']]);
    assert.throws(admit,e=>e.errcode===5);
    blocked=true;
    return result;
  }},...rest]));
  const answer=await h.reply();
  assert.equal(blocked,true);assert.equal(answer.status,'verified');h.pair(answer);
  assert.equal(admit().changes,0);
  assert.deepEqual(read().map(m=>[m.role,m.status,m.native_turn_id]),
    [['user','completed',null],['assistant','completed',null]]);
});

test('ignored INSERT cannot accidentally finish the parent or advance read receipts',async t=>{
  const h=await setup(t);
  h.db.exec(`CREATE TEMP TRIGGER ignore_reply BEFORE INSERT ON workbench_messages
    WHEN NEW.role='assistant' BEGIN SELECT RAISE(IGNORE); END`);
  assert.equal((await h.reply()).status,'conflict');h.pending();
  h.db.exec('DROP TRIGGER ignore_reply');
  const r=await h.reply();assert.equal(r.status,'verified');h.pair(r);
});

test('RPC history and the owner transcript agree on the parent before its same-timestamp reply',async t=>{
  const h=await fixture(t);
  const user='ffffffff-ffff-4fff-8fff-ffffffffffff',assistant='11111111-1111-4111-8111-111111111111';
  const stamp='2026-01-01T00:00:00.000Z';
  const add=h.db.prepare(`INSERT INTO workbench_messages(id,owner_id,task_id,role,client_id,text,status,created_at,updated_at,reply_to)
    VALUES(?,'owner','a',?,?,'Synthetic','completed',?,?,?)`);
  add.run(user,'user',user,stamp,stamp,null);
  add.run(assistant,'assistant','reply_'+user,stamp,stamp,user);
  const ui=(await h.history()).messages;
  assert.deepEqual(ui.map(x=>x.id),[user,assistant]);
  const rpc=(await h.rpc('get_workbench_messages',{taskId:'a'})).messages;
  assert.deepEqual(rpc.map(x=>x.id),[user,assistant]);
  assert.equal(rpc[1].replyTo,rpc[0].id);
  assert.ok(rpc.every(x=>!('clientId' in x)));
});

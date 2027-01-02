const MSG_MAX=8192, MSG_BODY_MAX=16384, MSG_LEASE_MS=15*60*1000;
const msgKeys=KEYS;
const validTaskId=s=>typeof s==='string'&&/^[A-Za-z0-9:_~-]{1,128}$/.test(s);
const validClientId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{8,100}$/.test(s)&&!s.startsWith('reply_');
const validMsgId=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
const validText=s=>typeof s==='string'&&!!s.trim()&&bytes(s).byteLength<=MSG_MAX&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);
const messageRow=r=>({id:r.id,taskId:r.task_id,role:r.role,text:r.text,status:r.cancelled_at?'cancelled':r.status,createdAt:r.created_at,...(r.cancelled_at?{cancelledAt:r.cancelled_at}:{}),...(r.dispatched_at?{dispatchedAt:r.dispatched_at}:{}),...(r.status==='needs_attention'&&!r.cancelled_at?{attentionState:r.attention_state||'unverified'}:{}),...(r.reply_to?{replyTo:r.reply_to}:{}),...(r.quoted_message_id?{inReplyTo:r.quoted_message_id,quote:r.quote_json?JSON.parse(r.quote_json):null}:{}),...(Number.isSafeInteger(Number(r.read_seq))&&Number(r.read_seq)>0?{readSeq:Number(r.read_seq)}:{}),attachments:JSON.parse(r.attachment_meta_json||'[]')});
// Retain all original receipt statuses. Only a completed ordinary response to
// this precise card settles its workbench reminder. Never infer an approval.
const choiceAnswered=alias=>`EXISTS(
 SELECT 1 FROM workbench_messages question
 JOIN workbench_messages answer ON answer.owner_id=question.owner_id AND answer.task_id=question.task_id
  AND answer.client_id='choice_'||lower(question.id)
 WHERE question.owner_id=${alias}.owner_id AND question.task_id=${alias}.task_id
  AND question.role='assistant' AND question.status='needs_attention'
  AND question.id=CASE WHEN ${alias}.role='assistant' THEN ${alias}.id
   ELSE (SELECT ask.id FROM workbench_messages ask WHERE ask.owner_id=${alias}.owner_id
    AND ask.task_id=${alias}.task_id AND ask.reply_to=${alias}.id) END
  AND answer.role='user' AND answer.status='completed' AND answer.cancelled_at IS NULL
  AND EXISTS(SELECT 1 FROM workbench_messages done WHERE done.owner_id=answer.owner_id
   AND done.task_id=answer.task_id AND done.reply_to=answer.id AND done.role='assistant' AND done.status='completed')
)`;
const MSG_COLS=`id,task_id,role,text,status,created_at,reply_to,client_id,lease_token,lease_until,attempts,cancelled_at,native_turn_id,dispatched_at,attachment_ids_json,attachment_meta_json,quoted_message_id,CASE WHEN status<>'needs_attention' THEN NULL WHEN ${choiceAnswered('workbench_messages')} THEN 'answered' WHEN role='assistant' OR EXISTS(SELECT 1 FROM workbench_messages reply WHERE reply.owner_id=workbench_messages.owner_id AND reply.task_id=workbench_messages.task_id AND reply.reply_to=workbench_messages.id AND reply.role='assistant' AND reply.status='needs_attention') THEN 'awaiting_action' ELSE 'unverified' END AS attention_state,(SELECT json_object('id',q.id,'role',q.role,'preview',substr(q.text,1,160),'attachmentCount',json_array_length(q.attachment_ids_json)) FROM workbench_messages q WHERE q.owner_id=workbench_messages.owner_id AND q.task_id=workbench_messages.task_id AND q.id=workbench_messages.quoted_message_id) AS quote_json,(SELECT seq FROM workbench_reply_sequence rr WHERE rr.owner_id=workbench_messages.owner_id AND rr.task_id=workbench_messages.task_id AND rr.message_id=workbench_messages.id) AS read_seq`;
const mFind=(db,ownerId,id)=>db.prepare(`SELECT ${MSG_COLS} FROM workbench_messages WHERE owner_id=? AND id=?`).bind(ownerId,id).first();
function fallbackSnapshot(){try{const raw=ASSETS['/data.js'];const match=/^\s*window\.DOT_DATA\s*=\s*([\s\S]*?)\s*;?\s*$/.exec(raw||'');return match?validate(JSON.parse(match[1])):null}catch{return null}}
async function knownTask(db,ownerId,taskId,includeRemoved=false){if(!validTaskId(taskId))return false;if(scheduleTaskId(taskId))return await knownSchedule(db,ownerId,taskId.slice(9));if(!includeRemoved&&await getDisposition(db,ownerId,taskId)==='removed')return false;if(taskId.startsWith('chat_'))return !!await db.prepare('SELECT id FROM workbench_sessions WHERE owner_id=? AND id=?').bind(ownerId,taskId).first();const current=await readSnapshot(db,ownerId);const s=current.snapshot||fallbackSnapshot();return !!s?.tasks?.some(t=>t.id===taskId)}
async function parseMsg(req){if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||'')||Number(req.headers.get('content-length')||0)>MSG_BODY_MAX||!req.body)throw Error('invalid request');const r=req.body.getReader(),d=new TextDecoder('utf-8',{fatal:true});let size=0,out='';try{while(true){const x=await r.read();if(x.done)break;size+=x.value.byteLength;if(size>MSG_BODY_MAX){await r.cancel();throw Error('request too large')}out+=d.decode(x.value,{stream:true})}return JSON.parse(out+d.decode())}finally{r.releaseLock()}}
async function queueMessage(db,ownerId,{taskId,text,clientId,attachmentIds=[],inReplyTo=null},now=Date.now()){
 if(inReplyTo!==null&&!validMsgId(inReplyTo))return {error:'invalid quote',status:400};
 if(!validTaskId(taskId)||!validClientId(clientId)||!attIds(attachmentIds)||!(validText(text)||text===''&&attachmentIds.length)){
  return {error:'invalid message',status:400}
 }
 if(!await knownTask(db,ownerId,taskId)||scheduleTaskId(taskId))return {error:'unknown task',status:404};
 // Card choices are ordinary messages. One prompt has one intent key across tabs.
 const choice=clientId.startsWith('choice_')&&validMsgId(clientId.slice(7))?clientId.slice(7):null;
 if(choice&&(choice!==choice.toLowerCase()||attachmentIds.length||inReplyTo))return {error:'invalid choice',status:400};
 const idsJSON=JSON.stringify(attachmentIds);
 const find=()=>db.prepare(`SELECT ${MSG_COLS} FROM workbench_messages
  WHERE owner_id=? AND task_id=? AND client_id=?`).bind(ownerId,taskId,clientId).first();
 const same=r=>r?.role==='user'&&r.text===text&&r.attachment_ids_json===idsJSON&&(r.quoted_message_id||null)===inReplyTo;
 const old=await find();
 if(old)return same(old)?{message:messageRow(old)}:{error:'client id reused with different message',status:409};
 const id=crypto.randomUUID(),at=new Date(now).toISOString();
 // Check quote, upload readiness, archive state and choice freshness at insertion.
 // Retries resolve via the original key before asking whether the card is still current.
 const insert=db.prepare(`
  WITH chosen AS (
   SELECT a.id,a.name,a.size,a.mime,a.sha256,CAST(j.key AS INTEGER) AS ord
   FROM json_each(?) j JOIN workbench_attachments a
    ON a.owner_id=? AND a.task_id=? AND a.id=j.value AND a.status='ready'
  )
  INSERT INTO workbench_messages(id,owner_id,task_id,role,client_id,text,status,created_at,updated_at,
    attachment_ids_json,attachment_meta_json,quoted_message_id)
  SELECT ?,?,?,'user',?,?,'queued',?,?,?,
   (SELECT COALESCE(json_group_array(json_object('id',id,'name',name,'size',size,'mime',mime,'sha256',sha256)),'[]')
    FROM (SELECT * FROM chosen ORDER BY ord)),?
  WHERE (SELECT count(*) FROM chosen)=? AND (SELECT COALESCE(sum(size),0) FROM chosen)<=10485760
   AND NOT EXISTS(SELECT 1 FROM workbench_sessions WHERE owner_id=? AND id=? AND archived=1)
   AND NOT EXISTS(SELECT 1 FROM workbench_conversation_dispositions WHERE owner_id=? AND task_id=? AND state<>'active')
   AND (? IS NULL OR EXISTS(SELECT 1 FROM workbench_messages q WHERE q.owner_id=? AND q.task_id=? AND q.id=?
    AND q.cancelled_at IS NULL AND q.status IN ('completed','failed','needs_attention') AND q.role IN ('user','assistant')))
   AND (? IS NULL OR ?=(SELECT CASE WHEN last.role='assistant' AND last.status IN ('completed','needs_attention')
     AND last.cancelled_at IS NULL THEN lower(last.id) END FROM workbench_messages last
    WHERE last.owner_id=? AND last.task_id=? ORDER BY last.created_at DESC,last.rowid DESC LIMIT 1))
  ON CONFLICT(owner_id,task_id,client_id) DO NOTHING
 `).bind(idsJSON,ownerId,taskId,id,ownerId,taskId,clientId,text,at,at,idsJSON,inReplyTo,attachmentIds.length,
         ownerId,taskId,ownerId,taskId,inReplyTo,ownerId,taskId,inReplyTo,choice,choice,ownerId,taskId);
 const touch=db.prepare(`UPDATE workbench_sessions SET updated_at=? WHERE owner_id=? AND id=?
  AND EXISTS(SELECT 1 FROM workbench_messages WHERE owner_id=? AND id=?)`).bind(at,ownerId,taskId,ownerId,id);
 await db.batch([insert,touch]);
 const row=await find();
 if(!same(row))return {error:choice?'choice no longer current':'attachment not ready, invalid task, quota or archived chat',status:409};
 return {message:messageRow(row)}
}

// The revision and its rows must be observed in the same database snapshot.
async function ownerTranscript(db,id,taskId){
 const result=await db.prepare(`
  WITH rev AS (SELECT COALESCE((SELECT revision FROM workbench_task_revision WHERE owner_id=? AND task_id=?),0) AS revision),
  page AS (SELECT rowid AS seq, ${MSG_COLS} FROM workbench_messages WHERE owner_id=? AND task_id=?
           ORDER BY created_at DESC,rowid DESC LIMIT 200)
  SELECT rev.revision,page.* FROM rev LEFT JOIN page ON 1=1 ORDER BY page.created_at,page.seq
 `).bind(id,taskId,id,taskId).all();
 const revision=Number(result.results[0]?.revision);
 if(!Number.isSafeInteger(revision)||revision<0)throw Error('invalid history revision');
 return json({revision,messages:result.results.filter(r=>r.id!==null).map(r=>({
  ...messageRow(r),...(r.role==='user'&&!scheduleTaskId(taskId)?{clientId:r.client_id}:{})
 }))});
}

async function conversationRoute(req,env){
 const u=new URL(req.url);
 if(u.pathname!=='/api/messages')return null;
 const id=owner(req,env);
 if(!id)return json({error:'access denied'},403);
 try{
  if(req.method==='GET'){
   const taskId=u.searchParams.get('taskId');
   if([...u.searchParams.keys()].length!==1||!await knownTask(env.DB,id,taskId))return json({error:'unknown task'},404);
   return await ownerTranscript(env.DB,id,taskId)
  }
if(!['POST','PATCH'].includes(req.method))return json({error:'method not allowed'},405);if(req.headers.get('origin')!==u.origin||u.search)return json({error:'cross-origin denied'},403);let data;try{data=await parseMsg(req)}catch{return json({error:'invalid request'},400)}if(req.method==='PATCH'){if(!KEYS(data,['taskId','messageId','action'])||data.action!=='cancel'||!validMsgId(data.messageId)||!await knownTask(env.DB,id,data.taskId))return json({error:'invalid cancellation'},400);const row=await mFind(env.DB,id,data.messageId);if(!row||row.task_id!==data.taskId)return json({error:'unknown message'},404);if(row.role!=='user')return json({error:'invalid sender'},400);const at=new Date().toISOString();await env.DB.prepare("UPDATE workbench_messages SET status='needs_attention',cancelled_at=?,updated_at=? WHERE owner_id=? AND id=? AND status='queued'").bind(at,at,id,data.messageId).run();const current=await mFind(env.DB,id,data.messageId);return current.cancelled_at?json({message:messageRow(current)}):json({error:'already processing or complete'},409)}if(!(msgKeys(data,['taskId','text','clientId'])||msgKeys(data,['taskId','text','clientId','attachmentIds'])||msgKeys(data,['taskId','text','clientId','inReplyTo'])||msgKeys(data,['taskId','text','clientId','attachmentIds','inReplyTo']))||scheduleTaskId(data.taskId))return json({error:'invalid message'},400);const result=await queueMessage(env.DB,id,data);return result.message?json({message:{...result.message,clientId:data.clientId}}):json({error:result.error},result.status)}catch{return json({error:'conversation unavailable'},503)}}
const replyStatus=['completed','needs_attention','failed'];
// A queue page must not be monopolized by one busy conversation. Rank only active
// rows first, then materialize message bodies for the bounded page. A blocked row
// remains visible to older readers. The claim UPDATE is always authoritative.
const openAdmission=alias=>`(${alias}.status='needs_attention' AND ${alias}.native_turn_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM workbench_messages rep WHERE rep.owner_id=${alias}.owner_id
 AND rep.task_id=${alias}.task_id AND rep.reply_to=${alias}.id))`;
async function pendingMessages(db,ownerId,limit=20,now=Date.now()){
 const at=new Date(now).toISOString();
 const q=await db.prepare(`
  WITH ranked AS (
   SELECT m.rowid AS seq,m.created_at AS stamp,m.status AS state,m.lease_until AS expiry,
          m.native_turn_id AS turn,
          ROW_NUMBER() OVER (PARTITION BY m.task_id ORDER BY m.status='queued',m.created_at,m.rowid) AS pos
   FROM workbench_messages m
   WHERE m.owner_id=? AND m.role='user' AND m.cancelled_at IS NULL
   AND m.status IN ('queued','processing','needs_attention')
   AND (m.status IN ('queued','processing') OR ${openAdmission('m')})
   AND NOT EXISTS (SELECT 1 FROM workbench_sessions ss WHERE ss.owner_id=m.owner_id AND ss.id=m.task_id AND ss.archived=1)
   AND NOT EXISTS (SELECT 1 FROM workbench_conversation_dispositions d WHERE d.owner_id=m.owner_id AND d.task_id=m.task_id AND d.state<>'active')
  ), page AS (
   SELECT seq,stamp,(state='queued' AND pos>1) AS blocked FROM ranked
   WHERE turn IS NULL AND (state='queued' OR (state='processing' AND expiry<=?))
   ORDER BY blocked,stamp,seq LIMIT ?
  )
  SELECT ${MSG_COLS},page.blocked FROM page JOIN workbench_messages ON workbench_messages.rowid=page.seq
  WHERE owner_id=? ORDER BY page.blocked,page.stamp,page.seq
 `).bind(ownerId,at,limit,ownerId).all();
 return {messages:q.results.map(r=>({...messageRow(r),expired:r.status==='processing',attempts:r.attempts,blocked:!!r.blocked}))}
}

async function quoteContext(db,ownerId,m){if(!m.quoted_message_id)return null;const q=await db.prepare('SELECT id,role,text,attachment_ids_json FROM workbench_messages WHERE owner_id=? AND task_id=? AND id=? AND cancelled_at IS NULL').bind(ownerId,m.task_id,m.quoted_message_id).first();return q?{id:q.id,role:q.role,text:q.text,attachmentCount:JSON.parse(q.attachment_ids_json||'[]').length}:null}
async function claimMessage(db,ownerId,messageId,claimId,now=Date.now(),quoteAware=false){
 const at=new Date(now).toISOString(),until=new Date(now+MSG_LEASE_MS).toISOString();
 const old=await mFind(db,ownerId,messageId);
 if(!old||old.role!=='user'||!await knownTask(db,ownerId,old.task_id))return {status:'unknown_task_or_message'};
 if(old.native_turn_id)return {status:'already_dispatched'};
 if(old.quoted_message_id&&!quoteAware)return {status:'quote_context_required'};
 const quoted=await quoteContext(db,ownerId,old);
 if(old.quoted_message_id&&!quoted)return {status:'quote_context_unavailable'};
 const r=await db.prepare(`
  UPDATE workbench_messages SET status='processing',lease_token=?,lease_until=?,updated_at=?,attempts=attempts+1
  WHERE owner_id=? AND id=? AND role='user' AND status='queued' AND native_turn_id IS NULL AND cancelled_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM workbench_messages other WHERE other.owner_id=workbench_messages.owner_id
   AND other.task_id=workbench_messages.task_id AND other.role='user' AND other.cancelled_at IS NULL
   AND other.id<>workbench_messages.id AND (other.status='processing' OR ${openAdmission('other')}
    OR (other.status='queued' AND (other.created_at,other.rowid)<(workbench_messages.created_at,workbench_messages.rowid))))
  AND NOT EXISTS (SELECT 1 FROM workbench_sessions ss WHERE ss.owner_id=workbench_messages.owner_id AND ss.id=workbench_messages.task_id AND ss.archived=1)
  AND NOT EXISTS (SELECT 1 FROM workbench_conversation_dispositions d WHERE d.owner_id=workbench_messages.owner_id AND d.task_id=workbench_messages.task_id AND d.state<>'active')
 `).bind(claimId,until,at,ownerId,messageId).run();
 // Re-read even on an idempotent retry. Admission may have raced the preflight.
 const current=await mFind(db,ownerId,messageId);
 if(current?.native_turn_id)return {status:'already_dispatched'};
 if(current?.status==='processing'&&current.lease_token===claimId&&Date.parse(current.lease_until)>Date.now()){
  return {status:'claimed',message:messageRow(current),leaseId:claimId,leaseUntil:current.lease_until,unchanged:r.meta?.changes!==1,...(quoted?{quoteContext:quoted}:{})}
 }
 return {status:'conflict',currentStatus:current?.status||'unknown'}
}
async function renewMessage(db,ownerId,messageId,leaseId,now=Date.now()){
 const at=new Date(now).toISOString(),until=new Date(now+MSG_LEASE_MS).toISOString();
 const x=await db.prepare(`UPDATE workbench_messages SET lease_until=?,updated_at=? WHERE owner_id=? AND id=?
  AND role='user' AND status='processing' AND lease_token=? AND lease_until>? AND native_turn_id IS NULL
  AND cancelled_at IS NULL AND julianday(lease_until)>julianday('now')`).bind(until,at,ownerId,messageId,leaseId,at).run();
 return x.meta?.changes===1?{status:'renewed',leaseUntil:until}:{status:'conflict'}
}
async function recoverMessage(db,ownerId,messageId,now=Date.now()){
 const at=new Date(now).toISOString();
 await db.prepare(`UPDATE workbench_messages SET status='needs_attention',lease_token=NULL,lease_until=NULL,updated_at=?
  WHERE owner_id=? AND id=? AND role='user' AND status='processing' AND lease_until<=? AND cancelled_at IS NULL`).bind(at,ownerId,messageId,at).run();
 const row=await mFind(db,ownerId,messageId);
 return row?.role==='user'&&row.status==='needs_attention'&&row.attempts>0&&!row.cancelled_at&&row.attention_state==='unverified'
  ?{status:'needs_attention',message:messageRow(row)}:{status:'conflict'}
}

// Read the assistant record before re-reading its parent. A competing request
// can complete between the preflight and this lookup, including on a retry.
const readReply=(db,ownerId,user)=>db.prepare(`SELECT ${MSG_COLS} FROM workbench_messages
 WHERE owner_id=? AND task_id=? AND reply_to=? AND role='assistant'`).bind(ownerId,user.task_id,user.id).first();

async function replyReceipt(db,ownerId,user,reply,text,status,insertedId=null,turnId=null){
 const final=await mFind(db,ownerId,user.id);
 if(turnId===null&&final?.native_turn_id)return {status:'native_reconciliation_required'};
 if(!final||final.role!=='user'||final.task_id!==user.task_id||final.native_turn_id!==turnId||
   final.status!==status||final.cancelled_at||final.lease_token!==null||final.lease_until!==null||
   !reply||reply.text!==text||reply.status!==status||reply.cancelled_at)return {status:'conflict'};
 return {status:reply.id===insertedId?'verified':'unchanged',message:messageRow(reply),userMessage:messageRow(final)}
}

// Both ordinary completions and reconciled admissions use one D1 transaction.
// A zero-row UPDATE is not a SQL error. Fail the batch, including the unread
// sequence and revision triggers, if our exact reply has no finalized parent.
// SQLite RAISE() is trigger-only. The existing NOT NULL constraint on status
// supplies the assertion without a migration. This statement writes zero rows
// on all valid paths (including a lost race where our INSERT inserted nothing).
async function commitReplyPair(db,ownerId,user,{replyId,insert,finish,text,status,at,turnId=null}){
 const assertPair=db.prepare(`
  UPDATE OR ABORT workbench_messages SET status=NULL
  WHERE id=? AND owner_id=? AND task_id=? AND reply_to=? AND role='assistant'
   AND NOT EXISTS(SELECT 1 FROM workbench_messages parent
    WHERE parent.id=workbench_messages.reply_to AND parent.owner_id=workbench_messages.owner_id
     AND parent.task_id=workbench_messages.task_id AND parent.role='user'
     AND parent.status=workbench_messages.status AND parent.status=?
     AND parent.lease_token IS NULL AND parent.lease_until IS NULL
     AND parent.cancelled_at IS NULL AND parent.native_turn_id IS ?)
 `).bind(replyId,ownerId,user.task_id,user.id,status,turnId);
 const touch=db.prepare(`
  UPDATE workbench_sessions SET updated_at=? WHERE owner_id=? AND id=?
   AND EXISTS(SELECT 1 FROM workbench_messages WHERE owner_id=? AND task_id=? AND id=? AND reply_to=?)
 `).bind(at,ownerId,user.task_id,ownerId,user.task_id,replyId,user.id);
 await db.batch([insert,finish,assertPair,touch]);
 const reply=await readReply(db,ownerId,user);
 return replyReceipt(db,ownerId,user,reply,text,status,replyId,turnId)
}

async function replyToMessage(db,ownerId,{messageId,leaseId,text,status},now=Date.now()){
 const at=new Date(now).toISOString(),replyId=crypto.randomUUID(),clientId='reply_'+messageId;
 const user=await mFind(db,ownerId,messageId);
 if(!user||user.role!=='user')return {status:'unknown_message'};
 if(user.native_turn_id)return {status:'native_reconciliation_required'};
 const existing=await readReply(db,ownerId,user);
 if(existing)return replyReceipt(db,ownerId,user,existing,text,status);
 if(user.status!=='processing'||user.lease_token!==leaseId||user.lease_until<=at)return {status:'conflict'};
 const guard=`owner_id=? AND task_id=? AND id=? AND role='user' AND status='processing'
  AND lease_token=? AND native_turn_id IS NULL AND cancelled_at IS NULL`;
 // The INSERT is the only in-transaction lease clock check. After it succeeds
 // the exact reply ID proves admission, even if the clock crosses lease_until
 // while the same transaction is running. A denied INSERT cannot finish work.
 const insert=db.prepare(`
  INSERT INTO workbench_messages(id,owner_id,task_id,role,client_id,text,status,created_at,updated_at,reply_to)
  SELECT ?,owner_id,task_id,'assistant',?,?,?,?,?,id FROM workbench_messages
  WHERE ${guard} AND lease_until>? AND julianday(lease_until)>julianday('now')
  ON CONFLICT DO NOTHING
 `).bind(replyId,clientId,text,status,at,at,ownerId,user.task_id,messageId,leaseId,at);
 const finish=db.prepare(`
  UPDATE workbench_messages SET status=?,lease_token=NULL,lease_until=NULL,updated_at=?
  WHERE ${guard} AND EXISTS(SELECT 1 FROM workbench_messages r
   WHERE r.id=? AND r.owner_id=workbench_messages.owner_id AND r.task_id=workbench_messages.task_id
    AND r.reply_to=workbench_messages.id AND r.role='assistant' AND r.client_id=? AND r.status=?)
 `).bind(status,at,ownerId,user.task_id,messageId,leaseId,replyId,clientId,status);
 return commitReplyPair(db,ownerId,user,{replyId,insert,finish,text,status,at})
}
const conversationTools=[
{name:'list_pending',description:'List one ready head per conversation and expired leases first, then blocked followers. Skip blocked=true. Expired actions must be recovered for review, not automatically redelivered.',inputSchema:objS({limit:{type:'integer',minimum:1,maximum:50}},[])},
{name:'list_dispatched',description:'List exact native-admitted messages still awaiting terminal reconciliation. Read-only, never re-send these messages. When returned, pass nextCursor as after on the next call. Verify the exact turn using authorized thread_management.read_thread of its exact bound thread.',inputSchema:objS({limit:{type:'integer',minimum:1,maximum:50},after:objS({dispatchedAt:strS,messageId:strS})},[])},
{name:'reconcile_native_terminal',description:'Persist owner-visible sanitized result only after official read_thread confirmed terminal status and exact bound native thread and admitted turn. Never resend. No raw tool results, prompts, secrets or private paths. If exact evidence unavailable do not call.',inputSchema:objS({messageId:strS,threadId:strS,turnId:strS,nativeOutcome:{enum:['completed','failed','interrupted']},text:strS})},
{name:'claim',description:'Claim one queued user message with fresh UUID claimId; retry the same claimId if acknowledgment lost. Claiming is not permission for external side effects.',inputSchema:objS({messageId:strS,claimId:strS,quoteAware:{type:'boolean'}},['messageId','claimId'])},
{name:'renew_claim',description:'Extend unexpired lease while handling one claimed message.',inputSchema:objS({messageId:strS,leaseId:strS})},
{name:'recover_expired',description:'Mark expired processing message needs_attention. Do not replay actions.',inputSchema:objS({messageId:strS})},
{name:'mark_dispatched',description:'Record a real native task admission after exact bound thread handed back a verified turn ID. It is not completion. Same lease, no replay.',inputSchema:objS({messageId:strS,leaseId:strS,threadId:strS,turnId:strS,inReplyTo:strS},['messageId','leaseId','threadId','turnId'])},
{name:'reply_complete',description:'Record verified response to one claimed user message. Only same lease may finalize.',inputSchema:objS({messageId:strS,leaseId:strS,text:strS,status:{enum:replyStatus}})}];
async function conversationTool(db,id,name,a){let r;if(name==='list_pending'){if(!a||!(msgKeys(a,[])||msgKeys(a,['limit']))||('limit'in a&&(!Number.isInteger(a.limit)||a.limit<1||a.limit>50)))return textResult({error:'invalid arguments'},true);r=await pendingMessages(db,id,a.limit??20)}else if(name==='list_dispatched'){
 const valid=!!a&&[[],['limit'],['after'],['limit','after']].some(keys=>msgKeys(a,keys));
 if(!valid||('limit'in a&&(!Number.isInteger(a.limit)||a.limit<1||a.limit>50))||
   ('after'in a&&(!msgKeys(a.after,['dispatchedAt','messageId'])||!validMsgId(a.after.messageId)||
    !utcDate(a.after.dispatchedAt)||new Date(a.after.dispatchedAt).toISOString()!==a.after.dispatchedAt))){
  return textResult({error:'invalid arguments'},true)
 }
 r=await listDispatched(db,id,a.limit??20,a.after)

}else if(name==='reconcile_native_terminal'){if(!msgKeys(a,['messageId','threadId','turnId','nativeOutcome','text'])||!validMsgId(a.messageId)||!nativeThreadId(a.threadId)||!nativeThreadId(a.turnId)||!['completed','failed','interrupted'].includes(a.nativeOutcome)||!validText(a.text)||!safeScheduleText(a.text))return textResult({error:'invalid arguments'},true);r=await reconcileNativeTerminal(db,id,a)}else if(name==='claim'){if(!(msgKeys(a,['messageId','claimId'])||msgKeys(a,['messageId','claimId','quoteAware'])&&a.quoteAware===true)||!validMsgId(a.messageId)||!validMsgId(a.claimId))return textResult({error:'invalid arguments'},true);r=await claimMessage(db,id,a.messageId,a.claimId,Date.now(),a.quoteAware===true)}else if(name==='renew_claim'){if(!msgKeys(a,['messageId','leaseId'])||!validMsgId(a.messageId)||!validMsgId(a.leaseId))return textResult({error:'invalid arguments'},true);r=await renewMessage(db,id,a.messageId,a.leaseId)}else if(name==='recover_expired'){if(!msgKeys(a,['messageId'])||!validMsgId(a.messageId))return textResult({error:'invalid arguments'},true);r=await recoverMessage(db,id,a.messageId)}else if(name==='mark_dispatched'){if(!(msgKeys(a,['messageId','leaseId','threadId','turnId'])||msgKeys(a,['messageId','leaseId','threadId','turnId','inReplyTo'])&&validMsgId(a.inReplyTo))||!validMsgId(a.messageId)||!validMsgId(a.leaseId)||!nativeThreadId(a.threadId)||!nativeThreadId(a.turnId))return textResult({error:'invalid arguments'},true);r=await markDispatched(db,id,a)}else if(name==='reply_complete'){if(!msgKeys(a,['messageId','leaseId','text','status'])||!validMsgId(a.messageId)||!validMsgId(a.leaseId)||!validText(a.text)||!replyStatus.includes(a.status))return textResult({error:'invalid arguments'},true);r=await replyToMessage(db,id,a)}else return null;return textResult(r,!!r.status&&!['claimed','renewed','needs_attention','verified','unchanged'].includes(r.status))}

async function markDispatched(db,id,a){
 const now=new Date().toISOString(),m=await mFind(db,id,a.messageId);
 if(!m||m.role!=='user'||m.status!=='processing'||m.lease_token!==a.leaseId||m.lease_until<=now)return {status:'conflict'};
 const route=await readNativeRoute(db,id,m.task_id);
 if(!route||route.threadId!==a.threadId)return {status:'conflict'};
 if((m.quoted_message_id||null)!==(a.inReplyTo||null))return {status:'quote_context_mismatch'};
 if(!await attachmentDeliveryReady(db,id,m))return {status:'attachments_not_transferred'};
 if(m.native_turn_id)return m.native_turn_id===a.turnId?{status:'unchanged',message:messageRow(m)}:{status:'conflict'};
 const result=await db.prepare(`
  UPDATE workbench_messages SET native_turn_id=?,dispatched_at=?,updated_at=?
  WHERE owner_id=? AND id=? AND role='user' AND status='processing' AND lease_token=? AND lease_until>?
   AND native_turn_id IS NULL AND cancelled_at IS NULL AND julianday(lease_until)>julianday('now')
   AND EXISTS(SELECT 1 FROM workbench_native_routes nr WHERE nr.owner_id=workbench_messages.owner_id
    AND nr.task_id=workbench_messages.task_id AND nr.thread_id=?)
   AND NOT EXISTS(SELECT 1 FROM workbench_messages other WHERE other.owner_id=workbench_messages.owner_id
    AND other.task_id=workbench_messages.task_id AND other.native_turn_id=? COLLATE NOCASE)
 `).bind(a.turnId,now,now,id,a.messageId,a.leaseId,now,a.threadId,a.turnId).run();
 const saved=await mFind(db,id,a.messageId);
 if(saved?.native_turn_id!==a.turnId)return {status:'conflict'};
 return {status:result.meta?.changes===1?'verified':'unchanged',message:messageRow(saved)}
}

// Native-admitted work is never replayed, even when the dispatch lease expires.
// Trusted Dot verifies exact official thread/turn terminal evidence independently.
// Worker verifies recorded identities, owner, state and idempotence, not native evidence itself.
async function listDispatched(db,id,limit=20,after=null,now=Date.now()){
 const at=new Date(now).toISOString();
 const q=await db.prepare("SELECT m.id,m.task_id,m.native_turn_id,m.dispatched_at,m.status,m.lease_until,m.updated_at,r.thread_id FROM workbench_messages m JOIN workbench_native_routes r ON r.owner_id=m.owner_id AND r.task_id=m.task_id WHERE m.owner_id=? AND m.role='user' AND m.native_turn_id IS NOT NULL AND m.cancelled_at IS NULL AND m.status IN ('processing','needs_attention') AND NOT EXISTS(SELECT 1 FROM workbench_messages done WHERE done.owner_id=m.owner_id AND done.task_id=m.task_id AND done.reply_to=m.id) AND (m.dispatched_at,m.id)>(?,?) ORDER BY m.dispatched_at,m.id LIMIT ?").bind(id,after?.dispatchedAt||'',after?.messageId||'',limit+1).all();
 const last=q.results[limit-1],nextCursor=q.results.length>limit?{dispatchedAt:last.dispatched_at,messageId:last.id}:null;
 return {...(nextCursor?{nextCursor}:{}),messages:q.results.slice(0,limit).map(x=>({messageId:x.id,taskId:x.task_id,threadId:x.thread_id,turnId:x.native_turn_id,status:x.status,dispatchedAt:x.dispatched_at,expired:x.status==='processing'&&x.lease_until<=at,updatedAt:x.updated_at}))};
}
async function reconcileNativeTerminal(db,id,a,now=Date.now()){
 const at=new Date(now).toISOString(),replyId=crypto.randomUUID(),clientId='reply_'+a.messageId;
 const status=a.nativeOutcome==='completed'?'completed':'failed';
 const m=await mFind(db,id,a.messageId);
 if(!m||m.role!=='user'||m.cancelled_at||m.native_turn_id!==a.turnId)return {status:'conflict'};
 const route=await readNativeRoute(db,id,m.task_id);
 if(!route||route.threadId!==a.threadId)return {status:'conflict'};
 const existing=await readReply(db,id,m);
 if(existing)return replyReceipt(db,id,m,existing,a.text,status,null,a.turnId);
 if(!['processing','needs_attention'].includes(m.status))return {status:'conflict'};
 const guard="owner_id=? AND id=? AND role='user' AND native_turn_id=? AND cancelled_at IS NULL AND status IN ('processing','needs_attention') AND EXISTS(SELECT 1 FROM workbench_native_routes route WHERE route.owner_id=workbench_messages.owner_id AND route.task_id=workbench_messages.task_id AND route.thread_id=?)";
 const insert=db.prepare("INSERT INTO workbench_messages(id,owner_id,task_id,role,client_id,text,status,created_at,updated_at,reply_to) SELECT ?,owner_id,task_id,'assistant',?,?,?,?,?,id FROM workbench_messages WHERE "+guard+" ON CONFLICT DO NOTHING").bind(replyId,clientId,a.text,status,at,at,id,m.id,a.turnId,a.threadId);
 const finish=db.prepare("UPDATE workbench_messages SET status=?,lease_token=NULL,lease_until=NULL,updated_at=? WHERE "+guard+" AND EXISTS(SELECT 1 FROM workbench_messages r WHERE r.id=? AND r.owner_id=workbench_messages.owner_id AND r.task_id=workbench_messages.task_id AND r.reply_to=workbench_messages.id)").bind(status,at,id,m.id,a.turnId,a.threadId,replyId);
 return commitReplyPair(db,id,m,{replyId,insert,finish,text:a.text,status,at,turnId:a.turnId})
}

// A bounded, independently filtered native history page, not a raw transcript.
// Caller verifies official source/exact terminal turn; Worker only enforces declared shape, scope and CAS.
// Unknown names/identifiers cannot be perfectly detected by regex; caller must omit uncertain content entirely.
const NH_MAX=50,NH_BYTES=96*1024;
const nhSensitiveTitle=/邮件|邮箱|个人资料|身份证|收款|账户|财务|健康|病历|债务|隐私|工资|交易|证券|持仓|订单|email|mailbox|personal|finance|bank|wallet|health|medical|salary|payment|trading|broker|portfolio/i;
const nhTextUnsafe=/(?:https?:\/\/|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b|(?:\+?\d[\s()\-]*){7,}|\b[\da-f]{32,}\b|\b(?:Bearer|Basic)\s+\S+|password|passwd|secret|api.?key|access.?token|private.?key|密钥|密码|身份证|手机号|电话号码|邮箱|住址|家庭地址|\bsk-[A-Za-z0-9_-]{8,}|-----BEGIN|[A-Za-z]:[\\\/]|(?:^|\s)\/(?:[\w.-]+\/)+[\w.-]+|\/workspace\/|\/agent_notes\/|Sentinel_|TaskTopic_|\[truncated\]|\[attachment\]|\[file\]|\[redacted\]|已截断|附件内容|\b(?:tool output|tool_result|tool_call)\b)/i;
const nhId=s=>typeof s==='string'&&/^[a-zA-Z0-9:_-]{1,160}$/.test(s);
const nhDate=(x,now)=>typeof x==='string'&&x.length<=35&&Number.isFinite(Date.parse(x))&&Date.parse(x)<=now+60000;
const nhCount=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000;
const nhVersion=n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER;
const nhOutcome={enum:['completed','failed','interrupted']};
const nhCoverage={enum:['latest_partial','all_visible_reviewed']};
const nhRecord=objS({messageId:strS,turnId:strS,source:{enum:['user','final_assistant']},terminalOutcome:nhOutcome,createdAt:strS,text:strS});
const nativeHistoryTools=[
 {name:'list_native_history_targets',description:'List only this owner’s verified non-sensitive bound workbench tasks for bounded native history sync. No message content or unrelated native threads.',inputSchema:objS({})},
 {name:'get_native_history_page',description:'Read only a verified bound task’s minimized cached native history page, not live native history. Sensitive tasks are disabled.',inputSchema:objS({taskId:strS,threadId:strS})},
 {name:'replace_native_history_page',description:'Replace one bounded page after authorized official read_thread of this exact thread (stable message ID, exact terminal turn). Only explicitly user-visible user/final assistant complete plain text, no internal/tool outputs, secrets, PII, names/contact details, URLs, paths, attachments, truncation, private conversation or uncertain content. Omit whole unsafe item, count omission; do not export raw provider output. CAS expectedVersion. Only approved non-sensitive tasks.',inputSchema:objS({taskId:strS,threadId:strS,expectedVersion:{type:'integer',minimum:0},page:objS({observedAt:strS,coverage:nhCoverage,filteredCount:{type:'integer',minimum:0},records:arrS(nhRecord,NH_MAX)})})}
];
async function nativeHistoryAccess(db,id,taskId,threadId){
 if(!validTaskId(taskId)||scheduleTaskId(taskId)||!await knownTask(db,id,taskId))return {state:'unknown_task'};
 let title='',group='other';
 if(taskId.startsWith('chat_')){const row=await db.prepare('SELECT title FROM workbench_sessions WHERE owner_id=? AND id=?').bind(id,taskId).first();title=row?.title||''}
 else {const snap=(await readSnapshot(db,id)).snapshot||fallbackSnapshot();const t=snap?.tasks?.find(x=>x.id===taskId);title=t?.title||'';group=t?.group||'other';}
 if(['finance','life'].includes(group)||nhSensitiveTitle.test(title))return {state:'sensitive_disabled'};
 const route=await readNativeRoute(db,id,taskId);if(!route)return {state:'unbound'};
 if(threadId!==undefined&&route.threadId!==threadId)return {state:'route_conflict'};
 return {state:'eligible',route};
}
function cleanNativePage(p,now=Date.now()){
 if(!KEYS(p,['observedAt','coverage','filteredCount','records'])||!nhDate(p.observedAt,now)||!nhCoverage.enum.includes(p.coverage)||!nhCount(p.filteredCount)||!Array.isArray(p.records)||p.records.length>NH_MAX)throw Error('invalid page');
 const observed=Date.parse(p.observedAt),seen=new Set(),records=[];
 for(const r of p.records){
  if(!KEYS(r,['messageId','turnId','source','terminalOutcome','createdAt','text'])||!nhId(r.messageId)||seen.has(r.messageId)||!nativeThreadId(r.turnId)||!['user','final_assistant'].includes(r.source)||!nhOutcome.enum.includes(r.terminalOutcome)||!nhDate(r.createdAt,observed)||Date.parse(r.createdAt)>observed||!validText(r.text)||nhTextUnsafe.test(r.text)||!safeScheduleText(r.text)||bytes(r.text).byteLength>4000)throw Error('unsafe native history item');
  seen.add(r.messageId);records.push({messageId:r.messageId,turnId:r.turnId,source:r.source,terminalOutcome:r.terminalOutcome,createdAt:new Date(r.createdAt).toISOString(),text:r.text});
 }
 records.sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||a.messageId.localeCompare(b.messageId));
 const value={observedAt:new Date(p.observedAt).toISOString(),coverage:p.coverage,filteredCount:p.filteredCount,records};
 if(bytes(JSON.stringify(value)).byteLength>NH_BYTES)throw Error('page too large');return value;
}
async function nativeHistoryRow(db,id,taskId){return db.prepare('SELECT thread_id,version,observed_at,payload_json,digest FROM workbench_native_history WHERE owner_id=? AND task_id=?').bind(id,taskId).first();}
async function readNativeHistory(db,id,taskId,threadId){
 const access=await nativeHistoryAccess(db,id,taskId,threadId);
 if(access.state!=='eligible')return {state:access.state,version:0,page:null};
 const row=await nativeHistoryRow(db,id,taskId);if(!row)return {state:'not_synced',version:0,page:null};
 if(row.thread_id!==access.route.threadId||await digest(row.payload_json)!==row.digest)throw Error('history integrity');
 const page=cleanNativePage(JSON.parse(row.payload_json));
 const a=await db.prepare("SELECT native_turn_id FROM workbench_messages WHERE owner_id=? AND task_id=? AND role='user' AND native_turn_id IS NOT NULL").bind(id,taskId).all();
 const turns=new Set(a.results.map(x=>x.native_turn_id));let duplicateCount=0;
 page.records=page.records.filter(r=>{if(turns.has(r.turnId)){duplicateCount++;return false}return true});
 return {state:'cached',version:row.version,threadId:row.thread_id,page:{...page,duplicateCount}};
}
async function replaceNativeHistory(db,id,a,now=Date.now()){
 const access=await nativeHistoryAccess(db,id,a.taskId,a.threadId);if(access.state!=='eligible')return {status:access.state};
 let page;try{page=cleanNativePage(a.page,now)}catch{return {status:'invalid_page'}};
 const payload=JSON.stringify(page),hash=await digest(payload),old=await nativeHistoryRow(db,id,a.taskId);
 if(old&&old.thread_id!==a.threadId)return {status:'route_conflict'};
 if(old?.digest===hash)return {status:'unchanged',version:old.version};
 if((old?.version??0)!==a.expectedVersion)return {status:'conflict',version:old?.version??0};
 if(old&&Date.parse(old.observed_at)>=Date.parse(page.observedAt))return {status:'stale',version:old.version};
 const next=a.expectedVersion+1;
 const result=await db.prepare("INSERT INTO workbench_native_history(owner_id,task_id,thread_id,version,observed_at,payload_json,digest) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workbench_native_routes WHERE owner_id=? AND task_id=? AND thread_id=?) ON CONFLICT(owner_id,task_id) DO UPDATE SET version=excluded.version,observed_at=excluded.observed_at,payload_json=excluded.payload_json,digest=excluded.digest WHERE workbench_native_history.version=? AND workbench_native_history.thread_id=excluded.thread_id AND workbench_native_history.observed_at<excluded.observed_at").bind(id,a.taskId,a.threadId,next,page.observedAt,payload,hash,id,a.taskId,a.threadId,a.expectedVersion).run();
 const saved=await nativeHistoryRow(db,id,a.taskId);
 return saved?.digest===hash?{status:result.meta?.changes===1?'verified':'unchanged',version:saved.version}:{status:'conflict',version:saved?.version??0};
}
async function nativeHistoryTool(db,id,name,a){
 if(!nativeHistoryTools.some(t=>t.name===name))return null;
 if(name==='list_native_history_targets'){if(!KEYS(a,[]))return textResult({error:'invalid arguments'},true);const rows=await db.prepare("SELECT r.task_id,r.thread_id,h.version,h.observed_at FROM workbench_native_routes r LEFT JOIN workbench_native_history h ON h.owner_id=r.owner_id AND h.task_id=r.task_id WHERE r.owner_id=? ORDER BY COALESCE(h.observed_at,'') ASC,r.task_id LIMIT 40").bind(id).all();const targets=[];for(const r of rows.results){const x=await nativeHistoryAccess(db,id,r.task_id,r.thread_id);if(x.state==='eligible')targets.push({taskId:r.task_id,threadId:r.thread_id,version:r.version??0,observedAt:r.observed_at??null});if(targets.length===10)break}return textResult({targets})}
 if(!validTaskId(a?.taskId)||!nativeThreadId(a?.threadId))return textResult({error:'invalid arguments'},true);
 if(name==='get_native_history_page'){
  if(!KEYS(a,['taskId','threadId']))return textResult({error:'invalid arguments'},true);
  return textResult(await readNativeHistory(db,id,a.taskId,a.threadId));
 }
 if(!KEYS(a,['taskId','threadId','expectedVersion','page'])||!nhVersion(a.expectedVersion))return textResult({error:'invalid arguments'},true);
 const result=await replaceNativeHistory(db,id,a);return textResult(result,!['verified','unchanged'].includes(result.status));
}
async function nativeHistoryRoute(req,env){
 const url=new URL(req.url);if(url.pathname!=='/api/native-history')return null;
 const id=owner(req,env);if(!id)return json({error:'access denied'},403);
 if(req.method!=='GET')return json({error:'method not allowed'},405);
 const taskId=url.searchParams.get('taskId');
 if([...url.searchParams.keys()].length!==1||!validTaskId(taskId))return json({error:'unknown task'},404);
 try{const data=await readNativeHistory(env.DB,id,taskId);if(data.state==='unknown_task')return json({error:'unknown task'},404);const {threadId,...safeView}=data;return json(safeView)}catch{return json({error:'history unavailable'},503)}
}

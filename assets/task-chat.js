(function(root,factory){const a=factory();if(typeof module==='object'&&module.exports)module.exports=a;else root.DotTaskChat=a;})(globalThis,function(){'use strict';
const tr=s=>globalThis.DotI18n?.t(s)??s;
const STATES={queued:'已收件 · 排队',processing:'处理中',completed:'已完成',needs_attention:'待核实',failed:'执行失败',cancelled:'已撤回'},MAX_BODY=8192,MAX_HISTORY=200,FILE_MAX=5*1024*1024,TOTAL_MAX=10*1024*1024,CHUNK=262144,ATTACH_MAX=4;
const MIME_BY_EXT={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',pdf:'application/pdf',txt:'text/plain',csv:'text/csv',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'};
const ATTACH_ID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const IMAGE_MIME=new Set(['image/jpeg','image/png','image/webp','image/gif']);
const extOf=n=>String(n).split('.').at(-1).toLowerCase();
const fileMime=f=>MIME_BY_EXT[extOf(f.name)];
const readyIds=s=>s.attachments.filter(a=>a.status==='ready').map(a=>a.id);
const sameIds=(a=[],b=[])=>JSON.stringify(a)===JSON.stringify(b);
const fmtSize=n=>!Number.isFinite(n)?'':n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(2)+' MB';
function payload(task,text,clientId,attachmentIds=[],inReplyTo=null){if(inReplyTo!==null&&!isQuoteId(inReplyTo))throw Error(tr('引用无效'));if(!Array.isArray(attachmentIds)||attachmentIds.length>ATTACH_MAX||new Set(attachmentIds).size!==attachmentIds.length||!attachmentIds.every(x=>ATTACH_ID.test(x)))throw Error(tr('附件状态无效'));const raw=JSON.stringify({taskId:task,text,clientId,...(attachmentIds.length?{attachmentIds}:{}),...(inReplyTo?{inReplyTo}:{})});if(new TextEncoder().encode(raw).length>MAX_BODY)throw Error(tr('消息超过8KB限制'));return raw}
function isQuoteId(x){return typeof x==='string'&&ATTACH_ID.test(x)}function validQuote(m){if(m?.inReplyTo==null)return m?.quote==null;if(m.role!=='user'||!isQuoteId(m.inReplyTo))return false;if(m.quote==null)return true;const q=m.quote;return q&&q.id===m.inReplyTo&&['user','assistant'].includes(q.role)&&typeof q.preview==='string'&&Array.from(q.preview).length<=160&&Number.isSafeInteger(q.attachmentCount)&&q.attachmentCount>=0&&q.attachmentCount<=ATTACH_MAX}function valid(m,task){if(!validQuote(m))throw Error(tr('引用格式无效'));if(m?.attachments!==undefined&&(!Array.isArray(m.attachments)||m.attachments.length>ATTACH_MAX||!m.attachments.every(a=>validAttachment(a,task,false))))throw Error(tr('附件格式无效'));if(!m||m.taskId!==task||typeof m.id!=='string'||!m.id||!['user','assistant'].includes(m.role)||typeof m.text!=='string'||!Object.hasOwn(STATES,m.status)||!Number.isFinite(Date.parse(m.createdAt)))throw Error(tr('消息格式无效'));return m}
function readDeadline(ms,parent){
 const ctrl=new AbortController(),cancel=()=>ctrl.abort();
 if(parent?.aborted)cancel();
 else parent?.addEventListener('abort',cancel,{once:true});
 const timer=setTimeout(cancel,ms);
 return {signal:ctrl.signal,close(){clearTimeout(timer);parent?.removeEventListener('abort',cancel)}}
}
async function request(task,body,opts={}){if(!task||!['https:','http:'].includes(opts.protocol||globalThis.location?.protocol||''))throw Error(tr('无法连接任务服务'));const fetcher=opts.fetcher||globalThis.fetch,controller=readDeadline(12000,body?null:opts.signal);try{const res=await fetcher(body?'/api/messages':'/api/messages?taskId='+encodeURIComponent(task),{method:body?'POST':'GET',mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:payload(task,body.text,body.clientId,body.attachmentIds||[],body.inReplyTo||null)}:{}),signal:controller.signal});if(!res.ok)throw Object.assign(Error(tr('任务服务返回 ')+res.status),{http:res.status});if(!/application\/json/i.test(res.headers.get('content-type')||''))throw Error(tr('任务服务响应无效'));const data=await res.json();if(body){const m=valid(data.message,task);if(m.role!=='user'||typeof m.clientId!=='string'||!m.clientId||m.clientId!==body.clientId||m.text!==body.text||!sameIds((m.attachments||[]).map(a=>a.id),body.attachmentIds||[])||(m.inReplyTo||null)!==(body.inReplyTo||null))throw Error(tr('收件确认不匹配'));return m;}if(!Array.isArray(data.messages)||data.messages.length>MAX_HISTORY)throw Error(tr('消息历史无效'));const seen=new Set();const rows=data.messages.map(m=>{const v=valid(m,task);if(seen.has(v.id))throw Error(tr('消息重复'));seen.add(v.id);return v;}).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
 return opts.withRevision?{history:rows,revision:data.revision}:rows
 }finally{controller.close()}}
const tasks=new Map();let active=null,view=null,readTimer=null;
function makeAdaptivePoller({canRun,run,delay,keepRetrying=false,setTimer=setTimeout,clearTimer=clearTimeout}){let enabled=false,timer=null,busy=false,urgent=false,failures=0,generation=0;
 const clear=()=>{if(timer!==null){clearTimer(timer);timer=null}};
 const arm=ms=>{clear();if(!enabled||!canRun()||(!keepRetrying&&failures>=6))return;timer=setTimer(()=>{timer=null;void tick()},ms)};
 async function tick(){if(!enabled||!canRun()||busy||(!keepRetrying&&failures>=6))return;busy=true;const epoch=generation;let ok=false;try{ok=(await run())===true}catch{}finally{busy=false;if(epoch===generation)failures=ok?0:Math.min(6,failures+1);if(!enabled||!canRun()){urgent=false;return}if((!keepRetrying&&failures>=6)){urgent=false;return}const asap=urgent;urgent=false;arm(asap?0:failures?Math.min(30000,2000*2**(failures-1)):delay())}}
 function wake(reset=false){if(reset){generation++;failures=0}clear();if(!enabled||!canRun()||(!keepRetrying&&failures>=6))return;if(busy){urgent=true;return}arm(0)}
 function start(){enabled=true;wake(true)}function park(){urgent=false;clear()}function stop(){enabled=false;generation++;park()}
 return {start,stop,park,wake};}
function pollDelay(s){if(s.revisionFallbackUntil>Date.now())return 6000;const rows=new Map((s.history||[]).map(m=>[m.id,m]));for(const [id,m] of (s.accepted||[]))if(!rows.has(id))rows.set(id,m);return s.sending||[...rows.values()].some(m=>m.role==='user'&&['queued','processing'].includes(m.status))?900:3500}
function pollForeground(){return isOpen()&&document.visibilityState==='visible'&&typeof document.hasFocus==='function'&&document.hasFocus()}
const poller=makeAdaptivePoller({keepRetrying:true,canRun:pollForeground,run:()=>refresh(active),delay:()=>active?pollDelay(state(active)):3500});
async function fetchMessageRevision(id,signal){const ctrl=readDeadline(4000,signal);try{const r=await fetch('/api/message-revision?taskId='+encodeURIComponent(id),{credentials:'same-origin',cache:'no-store',redirect:'error',signal:ctrl.signal});if(!r.ok)throw Error('revision unavailable');const x=await r.json();if(!Number.isSafeInteger(x.revision)||x.revision<0)throw Error('invalid revision');return x.revision}finally{ctrl.close()}}

function persistedAttempt(a){return a&&typeof a.text==='string'&&typeof a.clientId==='string'&&(ATTACH_ID.test(a.clientId)||a.clientId.startsWith('choice_')&&isQuoteId(a.clientId.slice(7)))&&(a.inReplyTo==null||isQuoteId(a.inReplyTo))&&(!a.attachmentIds||Array.isArray(a.attachmentIds)&&a.attachmentIds.length<=ATTACH_MAX&&new Set(a.attachmentIds).size===a.attachmentIds.length&&a.attachmentIds.every(x=>ATTACH_ID.test(x)))?{text:a.text,clientId:a.clientId,attachmentIds:a.attachmentIds||[],...(a.inReplyTo?{inReplyTo:a.inReplyTo}:{})}:null}
function draftAttachmentMeta(a){if(!a||!ATTACH_ID.test(a.clientId)||!/^[a-f0-9]{64}$/.test(a.sha256)||typeof a.name!=='string'||!a.name.trim()||new TextEncoder().encode(a.name).byteLength>240||MIME_BY_EXT[extOf(a.name)]!==a.mime||!Number.isSafeInteger(a.size)||a.size<1||a.size>FILE_MAX||(a.id&&!ATTACH_ID.test(a.id)))return null;return {id:a.id||null,clientId:a.clientId,name:a.name,mime:a.mime,size:a.size,sha256:a.sha256,receivedBytes:Number.isSafeInteger(a.receivedBytes)&&a.receivedBytes>=0&&a.receivedBytes<=a.size?a.receivedBytes:0,nextIndex:Number.isSafeInteger(a.nextIndex)&&a.nextIndex>=0&&a.nextIndex<=Math.ceil(a.size/CHUNK)?a.nextIndex:0,initAttempted:!!a.initAttempted};}
function restoreDraft(d){const attempt=persistedAttempt(d?.attempt),attachments=[];for(const raw of (Array.isArray(d?.attachments)?d.attachments:[]).slice(0,ATTACH_MAX)){const a=draftAttachmentMeta(raw);if(!a||attachments.some(x=>x.clientId===a.clientId||a.id&&x.id===a.id)||attachments.reduce((n,x)=>n+x.size,0)+a.size>TOTAL_MAX)continue;attachments.push({...a,status:a.id?'checking':'waiting_file'});}
 for(const id of [...new Set([...(Array.isArray(d?.readyIds)?d.readyIds:[]),...(attempt?.attachmentIds||[])])])if(ATTACH_ID.test(id)&&attachments.length<ATTACH_MAX&&!attachments.some(x=>x.id===id))attachments.push({id,status:'checking',name:tr('正在核实已上传附件'),size:0});
 const exact=attempt?attempt.attachmentIds.map(id=>attachments.find(a=>a.id===id)||{id,status:'checking',name:tr('正在核实已上传附件'),size:0}):attachments;return {draft:attempt?attempt.text:typeof d?.draft==='string'?d.draft:'',attempt,inReplyTo:attempt?(attempt.inReplyTo||null):(isQuoteId(d?.inReplyTo)?d.inReplyTo:null),attachments:exact,sendError:attempt?tr('上次发送未确认，请重试原消息。'):''};}
function state(id){if(!tasks.has(id)){let d={};try{d=JSON.parse(localStorage.getItem('dotwb:draft:'+id)||'{}')}catch{};tasks.set(id,{...restoreDraft(d),attachmentError:'',scrollPosition:null,contextOpen:false,nativeExpanded:false,history:[],accepted:new Map(),sending:false,loading:false,loaded:false,error:'',note:''});}return tasks.get(id)}
function persistDraft(id,s){try{const attachments=s.attachments.map(draftAttachmentMeta).filter(Boolean),readyIds=s.attachments.filter(a=>a.id&&['ready','checking'].includes(a.status)).map(a=>a.id);if(!s.draft&&!s.attempt&&!s.inReplyTo&&!attachments.length&&!readyIds.length)localStorage.removeItem('dotwb:draft:'+id);else localStorage.setItem('dotwb:draft:'+id,JSON.stringify({draft:s.draft,attempt:s.attempt,inReplyTo:s.inReplyTo||null,attachments,readyIds}))}catch{}}
function quoteEligible(m,task){return !!m&&m.taskId===task&&isQuoteId(m.id)&&['user','assistant'].includes(m.role)&&['completed','failed','needs_attention'].includes(m.status)&&!m.cancelledAt}function findQuoted(s,task,ref=s.inReplyTo){return ref&&Array.isArray(s.history)?s.history.find(m=>m.id===ref&&quoteEligible(m,task))||null:null}function setQuote(s,task,ref){if(s.sending||s.attempt)return false;if(ref!==null&&!findQuoted(s,task,ref))return false;s.inReplyTo=ref;return true}function chooseAttempt(s,text,attachmentIds,task=null){const ref=s.inReplyTo||null;if(s.attempt){if(s.attempt.text!==text||!sameIds(s.attempt.attachmentIds,attachmentIds)||(s.attempt.inReplyTo||null)!==ref)throw Error(tr('上一条发送尚未确认，请重试或明确放弃。'));return s.attempt}if(ref&&(!task||!findQuoted(s,task,ref)))throw Error(tr('引用的原消息未核实'));return {text,clientId:crypto.randomUUID(),attachmentIds,...(ref?{inReplyTo:ref}:{})}}
function elem(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function isOpen(){return !!active&&!!view?.root.isConnected&&!document.hidden&&!document.body.classList.contains('list-open')}
function validAttachment(a,task,upload=true){
 if(!a||!ATTACH_ID.test(a.id)||(upload?a.taskId!==task:a.taskId!==undefined&&a.taskId!==task)||typeof a.name!=='string'||!a.name.trim()||typeof a.mime!=='string'||MIME_BY_EXT[extOf(a.name)]!==a.mime||!Number.isSafeInteger(a.size)||a.size<1||a.size>FILE_MAX)return false;
 if(!upload)return /^[a-f0-9]{64}$/.test(a.sha256);
 return ['uploading','ready'].includes(a.status)&&/^[a-f0-9]{64}$/.test(a.sha256)&&Number.isSafeInteger(a.receivedBytes)&&a.receivedBytes>=0&&a.receivedBytes<=a.size&&Number.isSafeInteger(a.nextIndex)&&a.nextIndex>=0&&a.nextIndex<=Math.ceil(a.size/CHUNK)&&a.receivedBytes===Math.min(a.nextIndex*CHUNK,a.size)&&(a.status!=='ready'||a.receivedBytes===a.size);
}
function validateFile(f,imageOnly=false){const mime=fileMime(f);if(!mime||imageOnly&&!IMAGE_MIME.has(mime))return tr('此文件格式不支持');if(!Number.isSafeInteger(f.size)||f.size<1||f.size>FILE_MAX)return tr('单项文件须为 1 B 至 5 MB');if(new TextEncoder().encode(f.name).byteLength>240||/[\/\\\x00-\x1f]/.test(f.name))return tr('文件名不符合要求');if(f.type&&f.type!==mime)return tr('扩展名和文件类型不一致');return ''}
function freePreview(a){if(a.preview){URL.revokeObjectURL(a.preview);a.preview=null}}
function selectOriginal(a,f){return !a.file&&a.status==='waiting_file'&&a.name===f.name&&a.size===f.size&&a.mime===fileMime(f)}
function addFiles(id,files,imageOnly=false){const s=state(id);if(s.sending||s.attempt||view?.archived)return;s.attachmentError='';for(const f of files){const invalid=validateFile(f,imageOnly);if(invalid){s.attachmentError=f.name+'：'+invalid;continue}const existing=s.attachments.find(a=>selectOriginal(a,f));if(existing){existing.file=f;existing.resumeVerify=true;existing.error='';uploadAttachment(id,existing);continue}
 if(s.attachments.some(a=>a.status==='waiting_file')){s.attachmentError=tr('请先选择同一原文件续传，或移除该待续传项。');continue}
 if(s.attachments.length>=ATTACH_MAX){s.attachmentError=tr('最多选择 4 个附件');break}if(s.attachments.some(a=>a.status==='checking')){s.attachmentError=tr('请先等已有附件状态核实');break}if(s.attachments.reduce((n,a)=>n+(a.size||0),0)+f.size>TOTAL_MAX){s.attachmentError=tr('附件合计超过 10 MB');continue}
 const a={file:f,name:f.name,mime:fileMime(f),size:f.size,clientId:crypto.randomUUID(),status:'hashing',receivedBytes:0,preview:null};if(IMAGE_MIME.has(a.mime)&&f.type===a.mime)try{a.preview=URL.createObjectURL(f)}catch{}s.attachments.push(a);uploadAttachment(id,a)}
 if(active===id)draw();
}
async function attachRequest(task,url,{body,raw=false}={}){const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),30000);try{const r=await fetch(url,{method:body===undefined?'GET':'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',headers:{Accept:'application/json',...(body===undefined?{}:{'Content-Type':raw?'application/octet-stream':'application/json'})},...(body===undefined?{}:{body:raw?body:JSON.stringify(body)}),signal:ctrl.signal});if(!r.ok)throw Error(tr('上传服务返回 ')+r.status);if(!/application\/json/i.test(r.headers.get('content-type')||''))throw Error(tr('上传服务响应无效'));const d=await r.json();if(!validAttachment(d.attachment,task))throw Error(tr('附件确认格式无效'));return d.attachment}finally{clearTimeout(timeout)}}
function applyMeta(a,meta){if(a.id&&a.id!==meta.id||a.sha256&&a.sha256!==meta.sha256||a.file&&(meta.size!==a.size||meta.mime!==a.mime||meta.name!==a.name))throw Error(tr('附件确认不一致'));Object.assign(a,{id:meta.id,name:meta.name,mime:meta.mime,size:meta.size,sha256:meta.sha256,status:meta.status,receivedBytes:meta.receivedBytes,nextIndex:meta.nextIndex,error:''})}
const statusUrl=(task,id)=>'/api/attachments?taskId='+encodeURIComponent(task)+'&attachmentId='+encodeURIComponent(id);
async function restoreAttachment(id,a){if(a.busy)return;a.busy=true;try{const meta=await attachRequest(id,statusUrl(id,a.id));applyMeta(a,meta);if(a.status!=='ready'){a.status='waiting_file';a.error=tr('选择原文件即可续传')}}catch(e){a.status='failed';a.error=e.message}finally{a.busy=false;persistDraft(id,state(id));if(active===id)draw()}}
async function uploadAttachment(id,a){if(a.busy||!a.file)return;a.busy=true;a.error='';const s=state(id),update=()=>{if(active===id)draw()};try{
 a.status='hashing';update();if(!a.sha256||a.resumeVerify){const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await a.file.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');if(a.sha256&&a.sha256!==sha){a.file=null;a.status='waiting_file';a.error=tr('文件内容不同，请选择原文件');return}a.sha256=sha;a.resumeVerify=false;}if(a.removed)return;persistDraft(id,s);
 a.status='uploading';update();if(!a.id){a.initAttempted=true;persistDraft(id,s)}const initial=a.id?await attachRequest(id,statusUrl(id,a.id)):await attachRequest(id,'/api/attachments',{body:{action:'init',taskId:id,clientId:a.clientId,name:a.name,size:a.size,mime:a.mime,sha256:a.sha256}});applyMeta(a,initial);if(a.removed)return;persistDraft(id,s);update();
 while(a.status!=='ready'&&a.receivedBytes<a.size){const i=a.nextIndex,start=i*CHUNK,chunk=a.file.slice(start,Math.min(start+CHUNK,a.size));const meta=await attachRequest(id,'/api/attachment-chunk?taskId='+encodeURIComponent(id)+'&attachmentId='+encodeURIComponent(a.id)+'&index='+i,{body:chunk,raw:true});if(meta.nextIndex!==i+1)throw Error(tr('分片收件未确认'));applyMeta(a,meta);if(a.removed)return;persistDraft(id,s);update()}
 if(a.status!=='ready'){a.status='finalizing';update();applyMeta(a,await attachRequest(id,'/api/attachments',{body:{action:'finalize',taskId:id,attachmentId:a.id}}));if(a.status!=='ready')throw Error(tr('尚未确认上传完整'))}
 }catch(e){if(!a.removed){a.status='failed';a.error=e.message||tr('上传失败')}}finally{a.busy=false;if(!a.removed){persistDraft(id,s);update()}else discardDraftAttachment(id,a)}}
async function discardDraftAttachment(id,a){
 if(a.discarding||!a.id&&!a.initAttempted)return;
 const body=a.id?{action:'discard',taskId:id,attachmentId:a.id}:
  {action:'discard_init',taskId:id,clientId:a.clientId,sha256:a.sha256};
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
 a.discarding=true;
 try{
  const r=await fetch('/api/attachments',{method:'POST',credentials:'same-origin',mode:'same-origin',
   redirect:'error',signal:ctrl.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const d=await r.json();if(!r.ok||d.status!=='discarded')throw Error('discard not confirmed')}catch{const s=state(id);s.attachmentError=tr('已从草稿移除，服务器清理未确认。');if(active===id)draw()}finally{clearTimeout(timer);a.discarding=false}}
function removeDraftAttachment(id,a){const s=state(id);if(s.sending||s.attempt)return;a.removed=true;freePreview(a);s.attachments=s.attachments.filter(x=>x!==a);s.attachmentError='';if(!a.busy)discardDraftAttachment(id,a);if(s.attempt&&!sameIds(s.attempt.attachmentIds,readyIds(s)))s.sendError=tr('附件已修改；若上一次发送状态未知，请先检查消息记录。');persistDraft(id,s);if(active===id)draw()}
function renderDraftAttachments(id,s){const tray=view?.attachmentTray;if(!tray)return;const key=JSON.stringify([s.sending,!!s.attempt,s.attachments.map(a=>[a.id||a.clientId,a.name,a.size,a.status,a.receivedBytes,a.error,a.preview])]);if(view.attachmentKey===key)return;view.attachmentKey=key;const top=tray.scrollTop||0,left=tray.scrollLeft||0,focused=tray.contains?.(document.activeElement)?document.activeElement?.dataset?.attachmentControl:null;tray.replaceChildren();tray.hidden=!s.attachments.length;
 for(const a of s.attachments){const row=elem('div','composer-attachment');if(a.preview){const img=elem('img','composer-thumb');img.src=a.preview;img.alt=tr('本地图片预览');row.append(img)}else row.append(elem('span','composer-file-icon',IMAGE_MIME.has(a.mime)?'▧':'▤'));
 const info=elem('div','composer-file-info'),name=elem('strong','',a.name);name.title=a.name;info.append(name,elem('small','',fmtSize(a.size)+(a.size?' · ':'')+({checking:tr('正在核实'),waiting_file:tr('等待原文件续传'),hashing:tr('检查文件'),uploading:tr('上传中 ')+Math.floor(100*(a.receivedBytes||0)/a.size)+'%',finalizing:tr('校验上传'),ready:tr('已上传 · 未发送'),failed:tr('上传失败')}[a.status]||tr('未确认'))));
 if(a.status==='uploading'||a.status==='finalizing'){const bar=elem('progress','composer-progress');bar.max=a.size;bar.value=a.receivedBytes||0;bar.setAttribute('aria-label',tr('附件上传进度'));info.append(bar)}
 if(a.error)info.append(elem('small','composer-upload-error',a.error));row.append(info);
 if(a.status==='failed'){const retry=elem('button','composer-retry',a.file?tr('重试'):tr('重新核实'));retry.type='button';retry.dataset.attachmentControl=(a.clientId||a.id)+':retry';retry.disabled=s.sending;retry.onclick=()=>a.file?uploadAttachment(id,a):restoreAttachment(id,a);row.append(retry)}
 const remove=elem('button','composer-remove','×');remove.type='button';remove.dataset.attachmentControl=(a.clientId||a.id)+':remove';remove.setAttribute('aria-label',tr('从草稿移除 ')+a.name);remove.disabled=s.sending||!!s.attempt;remove.onclick=()=>removeDraftAttachment(id,a);row.append(remove);tray.append(row)}
 tray.scrollTop=top;tray.scrollLeft=left;if(focused){const target=[...tray.querySelectorAll('[data-attachment-control]')].find(x=>x.dataset.attachmentControl===focused);target?.focus({preventScroll:true})}
}
// Renderer is optional until its independent module is installed. Always fall back to inert text.
function renderMessageBody(text,controlId=''){const box=elem('div','taskchat-text message-rich');try{const render=globalThis.DotMessageRender?.render;if(typeof render==='function'){const node=render(text);if(!node||![1,3,11].includes(node.nodeType))throw Error('invalid rendered message');box.append(node);box.classList?.add('is-rendered');if(controlId)for(const [i,c] of [...box.querySelectorAll('a[href],button,[tabindex="0"]')].entries())c.dataset.messageControl=controlId+':rich:'+i;return box}}catch{}box.className='taskchat-text message-rich';box.textContent=String(text);return box}
function collapseFailedPreview(frame){const list=view?.list;if(!list||!frame.isConnected||!list.contains(frame)){frame.hidden=true;return}const near=list.scrollHeight-list.scrollTop-list.clientHeight<80,anchor=!near?historyAnchor(list):null,top=list.scrollTop;frame.hidden=true;if(near){list.scrollTop=list.scrollHeight;return}list.scrollTop=top;if(anchor){const row=[...list.querySelectorAll('[data-message-id]')].find(x=>x.dataset.messageId===anchor.id);if(row)list.scrollTop+=row.getBoundingClientRect().top-list.getBoundingClientRect().top-anchor.offset}}
function renderHistoryAttachments(m,task){const list=elem('div','message-attachments');if(m.taskId!==task||!Array.isArray(m.attachments))return list;for(const a of m.attachments){if(!validAttachment(a,task,false))continue;const q='?taskId='+encodeURIComponent(task)+'&attachmentId='+encodeURIComponent(a.id),card=elem('div','message-attachment-card'),row=elem('a','message-attachment');row.href='/api/attachment-download'+q;row.download=a.name;row.dataset.messageControl=m.id+':attachment:'+a.id;row.setAttribute('aria-label',tr('下载 ')+a.name);const icon=elem('span','composer-file-icon',IMAGE_MIME.has(a.mime)?'▧':'▤'),meta=elem('span','message-file-meta'),fname=elem('strong','',a.name),size=elem('small','',fmtSize(a.size)),action=elem('span','message-file-download',tr('下载'));icon.setAttribute('aria-hidden','true');fname.title=a.name;meta.append(fname,size);action.setAttribute('aria-hidden','true');row.append(icon,meta,action);if(IMAGE_MIME.has(a.mime)&&ATTACH_ID.test(m.id)){const frame=elem('div','message-image-preview'),img=elem('img','message-image');img.alt=a.name;img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.addEventListener('error',()=>collapseFailedPreview(frame),{once:true});frame.append(img);card.append(frame);img.src='/api/attachment-preview?taskId='+encodeURIComponent(task)+'&messageId='+encodeURIComponent(m.id)+'&attachmentId='+encodeURIComponent(a.id)}card.append(row);list.append(card)}return list}
function taskContextPanel(events,summary,session,list){
 if(!events.length&&!summary)return null;
 const context=elem('details','conversation-context pinned-context'),head=elem('summary','',tr('任务背景 · ')+events.length),body=elem('div','pinned-context-body');context.open=!!session.contextOpen;
 if(summary)body.append(elem('p','context-summary',summary));if(events.length){const timeline=elem('div','compact-timeline');for(const ev of [...events].sort((a,b)=>(Date.parse(a.time)||0)-(Date.parse(b.time)||0))){const row=elem('div','timeline-row');row.append(elem('span','timeline-time',ev.time?new Date(ev.time).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—'),elem('strong','',ev.title),elem('p','',ev.summary||''));timeline.append(row)}body.append(timeline)}context.append(head,body);
 let savedTop=null;head.addEventListener('click',()=>{if(view?.contextPanel!==context)return;savedTop=list.scrollTop;view.contextReadHold=true;resetReadDwell()});
 context.addEventListener('toggle',()=>{session.contextOpen=context.open;if(view?.contextPanel!==context)return;view.contextReadHold=true;resetReadDwell();if(savedTop!==null){list.scrollTop=savedTop;savedTop=null}});return context;
}
function historyRenderPlan(previous,rows,{loaded,summary,events,error,archived=false}){
 const key=JSON.stringify([loaded,summary,events,archived,rows,rows.length?null:error]);return {key,changed:previous?.key!==key,hasNew:!!previous&&rows.some(r=>!previous.ids.has(r.id)),ids:new Set(rows.map(r=>r.id))};
}
// Read receipts are scoped to an actual persisted assistant message occupying the foreground viewport.
function foregroundAssistant(list,doc=globalThis.document,win=globalThis){
 if(!list?.isConnected||doc?.visibilityState!=='visible'||typeof doc.hasFocus!=='function'||!doc.hasFocus()||doc.body?.classList.contains('list-open')||doc.querySelector?.('dialog[open]')||!doc.elementFromPoint)return null;
 const b=list.getBoundingClientRect(),vp=win.visualViewport,top=Math.max(b.top,vp?.offsetTop||0),left=Math.max(b.left,vp?.offsetLeft||0),bottom=Math.min(b.bottom,(vp?.offsetTop||0)+(vp?.height||win.innerHeight||0)),right=Math.min(b.right,(vp?.offsetLeft||0)+(vp?.width||win.innerWidth||0));
 if(bottom-top<20||right-left<24)return null;
 const rows=[...list.querySelectorAll('article.assistant[data-message-id][data-read-seq]')].filter(r=>Number.isSafeInteger(Number(r.dataset.readSeq))&&Number(r.dataset.readSeq)>0).sort((a,b)=>Number(b.dataset.readSeq)-Number(a.dataset.readSeq));
 for(const row of rows){
  const content=row.querySelector('.taskchat-text,.message-attachments')||row,rect=content.getBoundingClientRect();
  const x1=Math.max(rect.left,left),x2=Math.min(rect.right,right),y1=Math.max(rect.top,top),y2=Math.min(rect.bottom,bottom);
  if(x2-x1<24||y2-y1<Math.min(32,Math.max(12,rect.height*.65)))continue;
  const x=(x1+x2)/2,y=(y1+y2)/2,hit=doc.elementFromPoint(x,y);
  if(hit&&row.contains(hit))return row.dataset.messageId;
 }
 return null;
}
function resetReadDwell(){if(readTimer){clearTimeout(readTimer);readTimer=null}if(view)view.readCandidate=null}
function scheduleReadReceipt(){
 if(typeof globalThis.DotReadReceipt!=='function'||!view||!active||!isOpen()||view.contextPanel?.open||view.contextReadHold){resetReadDwell();return}
 const panel=view,id=active,s=state(id),messageId=foregroundAssistant(panel.list);
 if(!messageId||!s.loaded||panel.archived||s.readSeen?.has(messageId)||s.readInFlight){resetReadDwell();return}
 if(panel.readCandidate===messageId&&readTimer)return;
 resetReadDwell();panel.readCandidate=messageId;
 readTimer=setTimeout(async()=>{readTimer=null;panel.readCandidate=null;if(view!==panel||active!==id||!isOpen()||panel.contextPanel?.open||panel.contextReadHold||foregroundAssistant(panel.list)!==messageId||s.readInFlight)return;
  s.readInFlight=true;try{if(await globalThis.DotReadReceipt(id,messageId)){if(!s.readSeen)s.readSeen=new Set();s.readSeen.add(messageId)}}finally{s.readInFlight=false;}
 },750);
}
function historyAnchor(list){const top=list.getBoundingClientRect().top;for(const row of list.querySelectorAll('[data-message-id]')){const r=row.getBoundingClientRect();if(r.bottom>top)return {id:row.dataset.messageId,offset:r.top-top};}return null}
function scrollLatest(){if(!view||!active)return;view.list.scrollTop=view.list.scrollHeight;view.jump.hidden=true;state(active).scrollPosition=null;scheduleReadReceipt()}
// Parse only explicit assistant choice prompts. This is a normal message, never a native approval.
const choiceMarks='①②③④⑤⑥';
const numberedCue=/(?:^|[。；;\n]|\.\s+)\s*(请确认你指的是|请选择(?:以下(?:选项|方案)之一|一个(?:选项|方案))?|请从以下(?:选项|方案)中选择|Please choose (?:one|one option)|Which option do you prefer)[：:]\s*/giu;
const quotedCue=/(?:^|[。；;\n])\s*(请确认|请选择)[：:]?\s*(?=「)/gu;
function explicitChoices(message,task){
 if(message?.taskId!==task||message.role!=='assistant'||!['completed','needs_attention'].includes(message.status)||typeof message.text!=='string')return [];
 const text=message.text.trim();
 if(text.length>8192||/`|(?:^|\n)\s*>|[\p{Cf}\p{Cs}]/u.test(text))return [];
 const numbered=[...text.matchAll(numberedCue)],quoted=[...text.matchAll(quotedCue)];
 if(numbered.length+quoted.length!==1)return [];
 const cue=numbered[0]||quoted[0],tail=text.slice(cue.index+cue[0].length).trim(),english=/^[A-Z]/i.test(cue[1]);
 let labels,showMarks=!!numbered.length;
 if(showMarks){
  const parts=tail.replace(/[。.!！]$/u,'').split(/[;；\n]+/u).map(x=>x.trim()).filter(Boolean);
  if(parts.length<2||parts.length>choiceMarks.length)return [];
  labels=parts.map((part,i)=>part.startsWith(choiceMarks[i])?part.slice(1).trim():null);
 }else{const m=tail.match(/^「([^「」]+)」\s*(?:或|还是)\s*「([^「」]+)」[。！!]?$/u);if(!m)return [];labels=m.slice(1);}
 if(labels.some(x=>!x||Array.from(x).length>180||/[\p{Cc}\p{Cf}\p{Cs}<>「」①②③④⑤⑥。.;；\[\]`]/u.test(x)||/(?:https?:|javascript:|data:|\w+:\/\/)/i.test(x)))return [];
 if(new Set(labels).size!==labels.length)return [];
 return labels.map((label,i)=>({mark:choiceMarks[i],label,text:(english?'I choose: ':'我选择：')+(showMarks?choiceMarks[i]+' ':'')+label}));
}
function allowedChoiceDraft(s,text){return !s.sending&&!s.attempt&&!s.inReplyTo&&!s.attachments.length&&(!s.draft.trim()||s.draft===text)}
function offerChoices(row,message,s,bound,panel,actionable){
 const choices=explicitChoices(message,bound);if(!choices.length)return;
 const box=elem('section','choice-options'),title=elem('strong','choice-options-title',tr(actionable?'可选回复':'历史选项 · 仅供查看'));
 box.setAttribute('aria-label',title.textContent);box.append(title,elem('p','choice-help',tr(actionable?'点击即发送普通回复。不会执行平台审批；先处理其他草稿、引用或附件。':'这是较早消息或已归档会话中的选项，不可直接操作。')));
 for(const choice of choices){
  const b=elem(actionable?'button':'div','choice-option'+(actionable?'':' choice-option-static'));
  b.append(elem('span','choice-number',choice.mark),elem('span','choice-label',choice.label));
  if(actionable){b.type='button';b.dataset.messageControl=message.id+':choice:'+choice.mark;b.dataset.choiceText=choice.text;b.title=tr('发送普通回复');
   b.onclick=()=>{
    if(active!==bound||view?.root!==panel||!row.isConnected||view.archived||!s.loaded||s.error||view.latestMessageId!==message.id)return;
    if(!allowedChoiceDraft(s,choice.text)){s.note=tr('现有草稿、引用或附件已保留；处理后可直接选择');draw();view.input.focus();return}
    s.draft=choice.text;view.input.value=choice.text;void submit(bound,message.id);
   };
  }else b.setAttribute('aria-disabled','true');
  box.append(b)
 }
 row.append(box)
}
function quoteLabel(q){ return q.role==='assistant'?tr('任务助手'):tr('你') }function quoteText(text,count){const v=Array.from(String(text||'')).slice(0,160).join('');return v.trim()?v:count?tr('附件 ')+count+tr(' 项（仅引用）'):tr('原消息')}function renderHistoricalQuote(m){const q=m.quote,box=elem('div','message-quote');box.append(elem('strong','quote-author',q?tr('回复 ')+quoteLabel(q):tr('引用原消息')),elem('span','quote-preview',q?quoteText(q.preview,q.attachmentCount):tr('原消息暂不可查看')));return box}function updateQuoteDraft(id,s){const tray=view?.quoteTray;if(!tray)return;const q=findQuoted(s,id),ref=s.inReplyTo||null,locked=!!s.attempt||s.sending||view.archived;const k=JSON.stringify([ref,q?.id,q?.text,q?.attachments?.length,locked]);if(view.quoteKey===k)return;view.quoteKey=k;tray.replaceChildren();tray.hidden=!ref;if(!ref)return;const content=elem('div','quote-content'),clear=elem('button','quote-clear','×');content.append(elem('strong','quote-author',q?tr('回复 ')+quoteLabel(q):tr('回复原消息')),elem('span','quote-preview',q?quoteText(q.text,q.attachments?.length||0):s.attempt?tr('原引用保留，等待重试确认'):tr('正在核实引用，或取消后重新选择')));clear.type='button';clear.setAttribute('aria-label',tr('取消引用'));clear.disabled=locked;clear.onclick=()=>{if(active!==id||view?.quoteTray!==tray||view.archived||!setQuote(s,id,null))return;persistDraft(id,s);draw();view.input.focus({preventScroll:true})};tray.append(content,clear)}function draw(){if(!view||!active)return;const s=state(active),{list,status,send,input,retry}=view;
 const all=displayMessages(s);
 const rows=[...all.values()].sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)).slice(-MAX_HISTORY);
 const plan=historyRenderPlan(view.historyPlan,rows,{loaded:s.loaded,summary:view.summary,events:view.events,error:s.error,archived:view.archived});
 view.latestMessageId=rows.at(-1)?.id;
 if(plan.changed){
  const first=!view.historyPlan,scrollBefore=first?s.scrollPosition:list.scrollTop,near=first?scrollBefore===null:list.scrollHeight-list.scrollTop-list.clientHeight<80;
  const anchor=!first&&!near?historyAnchor(list):null;const focused=list.contains(document.activeElement)?document.activeElement?.dataset?.messageControl:null;
  view.historyPlan=plan;list.replaceChildren();
  for(const m of rows){const row=elem('article','taskchat-message '+m.role),head=elem('div','taskchat-meta');row.dataset.messageId=m.id;row.dataset.messageStatus=m.status;if(m.role==='assistant'&&Number.isSafeInteger(m.readSeq)&&m.readSeq>0)row.dataset.readSeq=String(m.readSeq);head.append(elem('strong','',m.role==='user'?tr('你'):tr('任务助手')),elem('span','',new Intl.DateTimeFormat(globalThis.DotI18n?.locale||'zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(m.createdAt))),elem('span','taskchat-state',m.status==='processing'&&m.dispatchedAt?tr('已交给本机模拟器'):m.status==='needs_attention'?(m.attentionState==='answered'?tr('已回应选项'):m.attentionState==='awaiting_action'?tr('待确认/处理'):tr('待核实')):tr(STATES[m.status])));row.append(head);if(m.inReplyTo)row.append(renderHistoricalQuote(m));if(m.text)row.append(renderMessageBody(m.text,m.id));if(m.attachments?.length)row.append(renderHistoryAttachments(m,active));if(quoteEligible(m,active)){const b=elem('button','message-action quote-action',tr('回复'));b.type='button';b.dataset.messageControl=m.id+':quote';b.dataset.replyTarget=m.id;b.setAttribute('aria-label',tr('回复此消息'));const bound=active,sourcePanel=view.root;b.onclick=()=>{if(active!==bound||view?.root!==sourcePanel||view.archived||!setQuote(s,bound,m.id))return;persistDraft(bound,s);s.note='';draw();view.input.focus({preventScroll:true})};row.append(b)}if(m.role==='user'&&m.status==='queued'){const b=elem('button','message-action',tr('撤回'));b.dataset.messageControl=m.id+':cancel';b.dataset.cancelId=m.id;b.onclick=()=>cancelQueued(m);row.append(b)}offerChoices(row,m,s,active,view.root,!view.archived&&m===rows.at(-1));list.append(row)}
  if(!rows.length)list.append(elem('p','taskchat-empty',s.loaded?(tr('发条消息开始')):(s.error?tr('历史暂不可用，试试刷新。'):tr('正在加载…'))));
  if(near||s.followLatest){scrollLatest();s.followLatest=false}else{list.scrollTop=scrollBefore||0;if(anchor){const target=[...list.querySelectorAll('[data-message-id]')].find(x=>x.dataset.messageId===anchor.id);if(target)list.scrollTop+=target.getBoundingClientRect().top-list.getBoundingClientRect().top-anchor.offset}if(plan.hasNew)view.jump.hidden=false;}
  if(focused)[...list.querySelectorAll('[data-message-control]')].find(x=>x.dataset.messageControl===focused)?.focus({preventScroll:true});
 }
 let tooLarge=false;try{payload(active,s.draft.trim(),s.attempt?.text===s.draft.trim()?s.attempt.clientId:'5893abee-abe9-5f85-9577-140fae5b8526',readyIds(s),s.inReplyTo||null)}catch{tooLarge=true}
 const queued=rows.filter(m=>m.role==='user'&&m.status==='queued'),running=rows.filter(m=>m.role==='user'&&m.status==='processing');
 const notice=tr(s.sendError)||tr(s.cancelError)||tr(s.attachmentError)||tr(s.error)||(view.archived?tr('已归档 · 恢复后可发送'):'')||(tooLarge?tr('消息超过 8 KB'):'')||tr(s.note)||[queued.length?tr('排队 ')+queued.length+tr(' 条 · 仅本机模拟'):'',running.length?tr('处理中 ')+running.length+tr(' 条'):''].filter(Boolean).join(' · ');
 if(status.textContent!==notice)status.textContent=notice;status.classList.toggle('is-error',!!(s.error||s.sendError||s.cancelError||s.attachmentError||tooLarge));status.title=notice;
 for(const btn of list.querySelectorAll('[data-cancel-id]'))btn.disabled=view.archived||s.cancelling?.has(btn.dataset.cancelId);
 const attachmentsPending=s.attachments.some(a=>a.status!=='ready');renderDraftAttachments(active,s);updateQuoteDraft(active,s);const quotePending=!!s.inReplyTo&&!s.attempt&&!findQuoted(s,active);for(const q of list.querySelectorAll('[data-reply-target]'))q.disabled=view.archived||s.sending||!!s.attempt;for(const b of list.querySelectorAll('[data-choice-text]'))b.disabled=view.archived||s.sending||!!s.attempt||!s.loaded||!!s.error;
 send.disabled=view.archived||s.sending||attachmentsPending||quotePending||(!s.draft.trim()&&!s.attachments.length)||tooLarge;view.abandon.hidden=!s.attempt||s.sending;view.fileBtn.title=s.attempt?tr('先确认上一条发送'):tr('PDF、Office、TXT、CSV；最多4项，5MB/项，总10MB');
 send.textContent=s.sending?tr('发送中…'):s.attempt&&s.attempt.text===s.draft.trim()&&sameIds(s.attempt.attachmentIds,readyIds(s))&&(s.attempt.inReplyTo||null)===(s.inReplyTo||null)?tr('重试发送'):tr('发送');
 input.readOnly=s.sending||!!s.attempt;input.disabled=view.archived;retry.disabled=s.loading;view.fileBtn.disabled=view.archived||s.sending||!!s.attempt||(s.attachments.length>=ATTACH_MAX&&!s.attachments.some(a=>a.status==='waiting_file'));view.imageBtn.disabled=view.fileBtn.disabled;scheduleReadReceipt();
}
function receiptMatches(id,attempt,m){
 return !!attempt&&m.role==='user'&&m.taskId===id&&typeof m.clientId==='string'&&!!m.clientId&&m.clientId===attempt.clientId&&m.text===attempt.text&&
  (m.inReplyTo||null)===(attempt.inReplyTo||null)&&sameIds((m.attachments||[]).map(x=>x.id),attempt.attachmentIds||[])
}
function finishAttempt(id,s){
 const attempt=s.attempt;
 for(const a of s.attachments)freePreview(a);
 s.attachments=[];s.draft='';s.attempt=null;s.inReplyTo=null;s.sendError='';s.attachmentError='';
 // Never erase a new draft written by another tab while this request was in flight.
 try{
  const key='dotwb:draft:'+id;
  const saved=JSON.parse(localStorage.getItem(key));
  if(saved?.attempt?.clientId===attempt.clientId&&saved.attempt.text===attempt.text)localStorage.removeItem(key)
 }catch{}
 if(active===id&&view)view.input.value=''
}
function validHistoryRevision(actual,observed,previous){
 return Number.isSafeInteger(actual)&&actual>=0&&actual>=(observed??0)&&actual>=(previous??0)
}
async function refresh(id=active){
 if(!id)return false;
 const s=state(id);
 if(s.loading)return s.refreshPromise||false;
 const signal=view?.reads?.signal;
 s.loading=true;
 if(active===id&&view)view.retry.disabled=true;
 s.refreshPromise=(async()=>{
  let redraw=true;
  try{
   let observed=null;
   const cached=s.loaded&&!s.error&&!s.accepted.size&&!s.cancelReceipts?.size&&Date.now()-(s.lastFullRead||0)<30000;
   if(cached&&!(s.revisionFallbackUntil>Date.now())){
    try{observed=await fetchMessageRevision(id,signal);s.revisionFallbackUntil=0}
    catch{if(signal?.aborted)return false;s.revisionFallbackUntil=Date.now()+30000}
    if(observed!==null&&observed===s.serverRevision){redraw=false;return true}
   }
   const response=await request(id,null,{withRevision:true,signal}),h=response.history;
   if(signal?.aborted)return false;
   if(!validHistoryRevision(response.revision,observed,s.serverRevision))throw Error('stale history');
   const changed=s.loaded&&JSON.stringify(s.history)!==JSON.stringify(h);
   s.history=h;reconcileCancelReceipts(s,h);
   for(const m of h)s.accepted.delete(m.id);
   // Only drop local display overlays that have aged out of the bounded transcript.
   if(h.length===200){
    const first=Date.parse(h[0].createdAt);
    for(const map of [s.accepted,s.cancelReceipts])for(const [key,m] of map||[]){
     if(Date.parse(m.createdAt)<first)map.delete(key)
    }
   }
   if(s.attempt&&!s.sending&&h.some(m=>receiptMatches(id,s.attempt,m))){
    finishAttempt(id,s);s.note=tr('已核对收件记录，未重发')
   }
   s.loaded=true;s.error='';s.serverRevision=response.revision;s.lastFullRead=Date.now();
   if(changed&&active===id&&pollForeground())globalThis.dispatchEvent?.(new Event('dot-message-change'));
   return true
  }catch{
   if(!signal?.aborted)s.error=tr('历史暂不可用 · 可刷新重试');
   return false
  }finally{
   s.loading=false;s.refreshPromise=null;
   if(active===id){if(redraw)draw();else if(view)view.retry.disabled=false}
  }
 })();
 return s.refreshPromise
}
async function submit(id,choiceSource=null){if(active!==id||!view?.root.isConnected||view.archived)return;const s=state(id),text=s.draft.trim(),attachmentIds=readyIds(s);if(s.sending||s.attachments.some(a=>a.status!=='ready')||(!text&&!attachmentIds.length))return;try{const attempt=chooseAttempt(s,text,attachmentIds,id);
 if(choiceSource!==null){
  if(!isQuoteId(choiceSource)||s.attempt||attachmentIds.length||s.inReplyTo)return;
  attempt.clientId='choice_'+choiceSource.toLowerCase()
 }
 payload(id,text,attempt.clientId,attachmentIds,attempt.inReplyTo||null);s.attempt=attempt;persistDraft(id,s)}catch(e){s.sendError=e.message;draw();return}const wasFocused=active===id&&view&&document.activeElement===view.input;const sourcePanel=active===id?view?.root:null;s.sending=true;s.sendError='';s.note='';draw();try{const m=await request(id,s.attempt);s.followLatest=true;s.accepted.set(m.id,m);finishAttempt(id,s);
 window.dispatchEvent(new Event('dot-message-change'));s.note=''
 }catch(e){
  if(e.http===409&&s.attempt?.clientId.startsWith('choice_')){
   finishAttempt(id,s);s.note=tr('选项已更新或冲突，未提交新回复。请核对最新消息。')
  }else s.sendError=tr('发送未确认 · 内容已保留，请重试原文。')
 }
finally{s.sending=false;if(active===id){draw();if(view?.root===sourcePanel&&(wasFocused||globalThis.matchMedia?.('(pointer:fine)').matches))view.input.focus({preventScroll:true})}}s.lastFullRead=0;if(active===id)poller.wake(true)}
function displayMessages(s){
 const rows=new Map(s.history.map(m=>[m.id,m]));
 for(const [id,m] of s.accepted)if(!rows.has(id))rows.set(id,m);
 for(const [id,m] of s.cancelReceipts||[])rows.set(id,m);
 return rows
}
function reconcileCancelReceipts(s,history){
 for(const m of history){
  if(m.role!=='user')continue;
  if(m.status==='cancelled'&&m.cancelledAt&&s.cancelReceipts?.get(m.id)?.cancelledAt===m.cancelledAt)s.cancelReceipts.delete(m.id);
  if(m.id===s.cancelTarget&&m.status!=='queued'){s.cancelError='';s.cancelTarget=null}
 }
}
async function cancelQueued(m){
 const id=m.taskId;
 if(active!==id||!view?.root.isConnected||view.archived)return;
 const s=state(id);
 s.cancelling??=new Set();
 if(s.cancelling.has(m.id)||displayMessages(s).get(m.id)?.status!=='queued')return;
 s.cancelling.add(m.id);s.cancelTarget=m.id;s.cancelError='';draw();
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
 try{
  const r=await fetch('/api/messages',{method:'PATCH',credentials:'same-origin',mode:'same-origin',cache:'no-store',
   signal:ctrl.signal,redirect:'error',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({taskId:id,messageId:m.id,action:'cancel'})});
  if(!r.ok||!/application\/json/i.test(r.headers.get('content-type')||''))throw Error('missing receipt');
  const receipt=valid((await r.json()).message,id);
  if(receipt.role!=='user'||receipt.id!==m.id||receipt.createdAt!==m.createdAt||receipt.text!==m.text||
    receipt.status!=='cancelled'||!Number.isFinite(Date.parse(receipt.cancelledAt)))throw Error('wrong receipt');
  s.cancelReceipts??=new Map();
  s.cancelReceipts.set(m.id,receipt);s.accepted.delete(m.id);
  window.dispatchEvent(new Event('dot-message-change'))
 }catch{
  if(s.cancelTarget===m.id&&displayMessages(s).get(m.id)?.status==='queued')s.cancelError=tr('撤回未确认')
 }finally{
  clearTimeout(timer);s.cancelling.delete(m.id);s.lastFullRead=0;
  if(active===id){draw();poller.wake(true)}
 }
}
function nativeHistoryPanel(id){
 const details=elem('details','native-history'),head=elem('summary','',tr('原生记录')),body=elem('div','native-history-body'),notice=elem('p','muted',tr('尚未读取已缓存的原生记录。')),refreshButton=elem('button','ghost',tr('↻ 刷新原生记录'));refreshButton.type='button';
 body.append(notice,refreshButton);details.append(head,body);let started=false,busy=false;
 async function reload(){
  if(busy)return;busy=true;refreshButton.disabled=true;notice.textContent=tr('正在读取缓存…');for(const n of body.querySelectorAll('.native-entry'))n.remove();
  try{
   const r=await fetch('/api/native-history?taskId='+encodeURIComponent(id),{credentials:'same-origin',cache:'no-store',mode:'same-origin',redirect:'error'});if(!r.ok)throw Error(tr('读取失败'));const d=await r.json();if(!details.isConnected)return;
   for(const n of body.querySelectorAll('.native-entry'))n.remove();
   const notes={not_synced:tr('原生记录尚未同步，不代表没有历史。'),unbound:tr('尚未绑定原生会话，暂无可读取的原生缓存。'),sensitive_disabled:tr('敏感任务不在此同步原生记录，请使用原生入口。'),route_conflict:tr('原生绑定不一致，请使用原生入口。')};
   if(d.state!=='cached'){notice.textContent=notes[d.state]||tr('原生记录不可用，请使用原生入口。');return}
   const p=d.page;if(!p||!Array.isArray(p.records)||p.records.length>50||!Number.isFinite(Date.parse(p.observedAt)))throw Error(tr('缓存格式无效'));
   const obs=new Date(p.observedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});notice.textContent=tr('缓存于 ')+obs+' · '+(p.coverage==='all_visible_reviewed'?tr('已检查全部可见记录'):tr('仅最近部分记录'))+tr(' · 安全过滤 ')+p.filteredCount+tr(' 条 · 站内重复过滤 ')+p.duplicateCount+tr(' 条。')+(p.records.length?'':tr('本次没有可展示的安全记录，不代表原生会话没有历史。'));
   for(const m of p.records){if(!['user','final_assistant'].includes(m.source)||typeof m.text!=='string'||!Number.isFinite(Date.parse(m.createdAt)))throw Error(tr('缓存记录格式无效'));const row=elem('article','native-entry '+m.source);row.append(elem('strong','',m.source==='user'?tr('原生 · 用户'):tr('原生 · 最终回复')),elem('small','',new Date(m.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})),renderMessageBody(m.text));body.append(row)}
  }catch(e){if(details.isConnected)notice.textContent=tr('读取原生缓存失败，不代表没有历史。')}finally{busy=false;refreshButton.disabled=false}
 }
 const session=state(id);details.open=!!session.nativeExpanded;details.addEventListener('toggle',()=>{session.nativeExpanded=details.open;if(details.open&&!started){started=true;reload()}});refreshButton.onclick=reload;return details;
}
function pause(){resetReadDwell();poller.stop();view?.reads?.abort();if(active&&view?.root.isConnected&&view.list.clientHeight>0){const l=view.list;state(active).scrollPosition=l.scrollHeight-l.scrollTop-l.clientHeight<80?null:l.scrollTop}}
function resume(){if(!active||!view?.root.isConnected)return false;if(view.reads?.signal.aborted)view.reads=new AbortController();poller.start();return true}
function unmount(){pause();active=null;view=null}
function mount(container,id,events=[],summary='',archived=false){pause();active=String(id);const s=state(active),bound=active;const panel=elem('section','taskchat'),heading=elem('h3','',tr('对话'));heading.id='taskchat-heading';panel.setAttribute('aria-labelledby',heading.id);const lead=elem('p','taskchat-lead','');const list=elem('div','taskchat-list');list.setAttribute('role','log');list.setAttribute('aria-label',tr('本任务最近200条消息'));list.tabIndex=0;const status=elem('p','taskchat-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');const form=elem('form','taskchat-form'),label=elem('label','taskchat-label',tr('输入消息'));label.htmlFor='taskchat-input';const input=elem('textarea','taskchat-input');input.id=label.htmlFor;input.rows=2;input.maxLength=8192;input.value=s.draft;input.placeholder=tr('输入消息，或添加附件…');input.setAttribute('aria-label',tr('输入消息'));const actions=elem('div','taskchat-actions'),abandon=elem('button','composer-abandon',tr('放弃重试')),tools=elem('div','composer-tools'),fileBtn=elem('button','composer-tool',tr('文件')),imageBtn=elem('button','composer-tool',tr('图片')),filePicker=elem('input','composer-picker'),imagePicker=elem('input','composer-picker'),attachmentTray=elem('div','composer-attachments'),quoteTray=elem('div','composer-quote'),limitHint=elem('small','composer-limit',tr('最多 4 项 · 单项 5 MB · 合计 10 MB')),retry=elem('button','ghost','↻'),send=elem('button','primary',tr('发送'));filePicker.type=imagePicker.type='file';filePicker.multiple=imagePicker.multiple=true;filePicker.hidden=imagePicker.hidden=true;filePicker.accept=Object.keys(MIME_BY_EXT).map(x=>'.'+x).join(',');imagePicker.accept='.jpeg,.jpg,.png,.webp,.gif';fileBtn.type=imageBtn.type='button';const toolIcon=(button,path)=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.7');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');for(const d of path){const l=document.createElementNS('http://www.w3.org/2000/svg','path');l.setAttribute('d',d);svg.append(l)}button.prepend(svg)};toolIcon(fileBtn,['M8 13.5 14 7.5a3 3 0 0 1 4.2 4.2l-7.9 7.9A5 5 0 0 1 3.2 12.5l8-8']);toolIcon(imageBtn,['M4 5h16v14H4z','m4 17 4-4 3 3 3-4 6 6','M8 9h.01']);fileBtn.setAttribute('aria-label',tr('添加文件'));fileBtn.title=tr('PDF、Office、TXT、CSV；最多 4 项，5 MB/项，总计 10 MB');imageBtn.setAttribute('aria-label',tr('添加图片'));imageBtn.title=tr('JPEG、PNG、WebP、GIF；最多 4 项，5 MB/项，总计 10 MB');fileBtn.onclick=()=>filePicker.click();imageBtn.onclick=()=>imagePicker.click();filePicker.onchange=()=>{addFiles(bound,Array.from(filePicker.files||[]));filePicker.value=''};imagePicker.onchange=()=>{addFiles(bound,Array.from(imagePicker.files||[]),true);imagePicker.value=''};attachmentTray.setAttribute('aria-label',tr('待发送附件'));tools.append(fileBtn,imageBtn,filePicker,imagePicker);send.title=tr('Enter 发送 · Shift+Enter 换行');retry.type='button';send.type='submit';abandon.type='button';abandon.hidden=true;abandon.onclick=()=>{if(!s.attempt||s.sending)return;if(!window.confirm(tr('上一次发送可能已经送达。放弃重试只会解锁编辑，不会撤回已送达消息。确定继续？')))return;s.attempt=null;s.sendError='';s.note=tr('已解锁编辑。原消息可能已送达，请勿重复发送。');persistDraft(bound,s);draw();input.focus({preventScroll:true})};retry.setAttribute('aria-label',tr('刷新消息'));retry.title=tr('刷新消息');retry.onclick=()=>{if(active===bound){s.lastFullRead=0;s.revisionFallbackUntil=0;poller.wake(true)}};const jump=elem('button','chat-jump',tr('↓ 新消息'));jump.type='button';jump.hidden=true;jump.onclick=scrollLatest;let composing=false;input.addEventListener('compositionstart',()=>{composing=true});input.addEventListener('compositionend',()=>{composing=false});input.addEventListener('input',()=>{s.draft=input.value;persistDraft(bound,s);s.note='';if(s.attempt&&s.attempt.text!==s.draft.trim())s.sendError=tr('文字已修改；上一条送达状态仍未确认。');draw()});input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!composing&&!e.isComposing&&e.keyCode!==229&&!e.repeat){e.preventDefault();submit(bound)}});form.onsubmit=e=>{e.preventDefault();submit(bound)};actions.append(tools,retry,abandon,send);quoteTray.hidden=true;quoteTray.setAttribute('aria-label',tr('引用消息'));form.append(label,quoteTray,attachmentTray,input,actions);const contextPanel=taskContextPanel(events,summary,s,list);panel.append(heading,lead);if(contextPanel)panel.append(contextPanel);panel.append(nativeHistoryPanel(active),list,jump,status,form);container.append(panel);view={root:panel,reads:new AbortController(),contextPanel,contextReadHold:false,list,jump,status,send,input,retry,abandon,fileBtn,imageBtn,attachmentTray,quoteTray,archived,summary,events:[...events].sort((a,b)=>(Date.parse(a.time)||0)-(Date.parse(b.time)||0))};const resumeContextReads=()=>{if(view?.list===list&&!contextPanel?.open&&view.contextReadHold){view.contextReadHold=false;scheduleReadReceipt()}};for(const type of ['pointerdown','keydown','wheel','touchstart'])list.addEventListener(type,resumeContextReads,{passive:true});list.addEventListener('scroll',()=>{if(view?.list!==list)return;s.scrollPosition=list.scrollHeight-list.scrollTop-list.clientHeight<80?null:list.scrollTop;if(s.scrollPosition===null)jump.hidden=true;scheduleReadReceipt()},{passive:true});draw();for(const a of s.attachments)if(a.status==='checking')restoreAttachment(bound,a);poller.start()}
if(typeof document!=='undefined'){document.addEventListener('visibilitychange',()=>{resetReadDwell();if(pollForeground()){poller.wake(true);scheduleReadReceipt()}else poller.park()});globalThis.addEventListener?.('focus',()=>{poller.wake(true);scheduleReadReceipt()});globalThis.addEventListener?.('blur',()=>{poller.park();resetReadDwell()});globalThis.addEventListener?.('online',()=>poller.wake(true));globalThis.addEventListener?.('resize',scheduleReadReceipt);document.addEventListener('toggle',scheduleReadReceipt,true);const resize=()=>{if(globalThis.visualViewport&&document.documentElement)document.documentElement.style.setProperty('--workbench-viewport',Math.floor(visualViewport.height)+'px');scheduleReadReceipt()};globalThis.visualViewport?.addEventListener('resize',resize);resize()}function setArchived(id,archived){if(active===id&&view&&view.archived!==archived){view.archived=archived;draw()}}function refreshCurrent(){if(!active)return;scheduleReadReceipt();const s=state(active);s.lastFullRead=0;s.revisionFallbackUntil=0;poller.wake(true)}return {explicitChoices,allowedChoiceDraft,mount,pause,resume,unmount,setArchived,refreshCurrent,request,valid,payload,nativeHistoryPanel,validateFile,validAttachment,uploadAttachment,historyRenderPlan,restoreDraft,draftAttachmentMeta,chooseAttempt,selectOriginal,renderMessageBody,renderHistoryAttachments,foregroundAssistant,taskContextPanel,makeAdaptivePoller,pollDelay,quoteEligible,findQuoted,setQuote,validQuote,renderHistoricalQuote};});

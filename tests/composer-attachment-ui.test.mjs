import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';
const source=fs.readFileSync('assets/task-chat.js','utf8'),CHUNK=262144;
const fakeId=crypto.randomUUID(),task='test-att-task',file=new File([new Uint8Array(CHUNK+17)],'sample.png',{type:'image/png'});
function make(fetch){const drafts=new Map();const ctx={fetch,Date,Intl,TextEncoder,AbortController,setTimeout,clearTimeout,crypto,Uint8Array,URL,localStorage:{getItem:k=>drafts.get(k)||null,setItem:(k,v)=>drafts.set(k,v),removeItem:k=>drafts.delete(k)}};vm.createContext(ctx);vm.runInContext(source,ctx);return ctx.DotTaskChat}
const response=attachment=>({ok:true,headers:{get:()=> 'application/json'},json:async()=>({attachment})});
test('composer validates file, rejects risky extension/invalid size, supports attachment-only payload',()=>{
 const c=make(()=>{throw Error('unexpected')});
 assert.equal(c.validateFile(file),'');assert.ok(c.validateFile(new File(['bad'],'x.svg',{type:'image/svg+xml'}),true));assert.ok(c.validateFile(new File(['x'],'x.html',{type:'text/html'})));assert.ok(c.validateFile(new File(['x'],'x.png',{type:'text/html'})));assert.ok(c.validateFile(new File([],'x.pdf',{type:'application/pdf'})));
 assert.deepEqual(JSON.parse(c.payload(task,'','abcdef012345',[fakeId])),{taskId:task,text:'',clientId:'abcdef012345',attachmentIds:[fakeId]});
 assert.throws(()=>c.payload(task,'','abcdef012345',[fakeId,fakeId]));
});
test('upload verified init, chunks, final ready, exact SHA, resume after lost response',async()=>{
 const calls=[];let sha256,received=0,failedOnce=false;
 const meta=status=>({id:fakeId,taskId:task,name:file.name,mime:'image/png',size:file.size,sha256,status,receivedBytes:received,nextIndex:Math.ceil(received/CHUNK)});
 const c=make(async(url,opt)=>{
  calls.push({url,method:opt.method});
  if(url==='/api/attachments'){const body=JSON.parse(opt.body);if(body.action==='init'){sha256=body.sha256;assert.match(sha256,/^[a-f0-9]{64}$/);return response(meta('uploading'))}assert.equal(body.action,'finalize');assert.equal(received,file.size);return response(meta('ready'))}
  if(url.includes('/api/attachment-chunk')){const index=Number(new URL(url,'https://test.example').searchParams.get('index'));assert.equal(index,Math.ceil(received/CHUNK));assert.equal(opt.body.size,Math.min(CHUNK,file.size-received));received+=opt.body.size;if(!failedOnce){failedOnce=true;throw Error('response lost')}return response(meta('uploading'))}
  if(url.startsWith('/api/attachments?'))return response(meta('uploading'));
  throw Error('unexpected route');
 });
 const a={file,name:file.name,size:file.size,mime:'image/png',clientId:crypto.randomUUID(),status:'hashing',receivedBytes:0};
 await c.uploadAttachment(task,a);assert.equal(a.status,'failed');assert.equal(a.id,fakeId);assert.equal(received,CHUNK);
 await c.uploadAttachment(task,a);assert.equal(a.status,'ready');assert.equal(a.receivedBytes,file.size);
 assert.equal(calls.filter(x=>x.url.includes('index=0')).length,1);assert.equal(calls.filter(x=>x.url.includes('index=1')).length,1);
 assert.equal(calls.filter(x=>x.url.startsWith('/api/attachments?')).length,1);
});
test('uncertain message retains exact original ID and payload, including attachment order, then only explicit null starts new',()=>{
 const c=make(()=>{throw Error('unexpected')});const a=crypto.randomUUID(),b=crypto.randomUUID(),clientId=crypto.randomUUID();
 const source={draft:'new text accidentally edited',attempt:{text:'original',clientId,attachmentIds:[b,a]},readyIds:[a,b]};
 const s=c.restoreDraft(source);
 assert.equal(s.draft,'original');assert.equal(s.attempt.clientId,clientId);assert.deepEqual(Array.from(s.attachments,x=>x.id),[b,a]);
 assert.equal(c.chooseAttempt(s,'original',[b,a]).clientId,clientId);
 assert.throws(()=>c.chooseAttempt(s,'different',[b,a]),/尚未确认/);assert.throws(()=>c.chooseAttempt(s,'original',[a,b]),/尚未确认/);
 s.attempt=null;assert.notEqual(c.chooseAttempt(s,'new',[a]).clientId,clientId);
});
test('partial attachment restore retains upload identity and progress; same filename/size wrong bytes cannot resume',async()=>{
 const calls=[],clientId=crypto.randomUUID();
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
 const c=make(async(url)=>{calls.push(url);throw Error('unexpected network')});
 const original={id:fakeId,clientId,name:file.name,mime:file.type,size:file.size,sha256,receivedBytes:CHUNK,nextIndex:1,initAttempted:true};
 const meta=c.draftAttachmentMeta({...original,file,preview:'local blob',extra:'ignore'});
 assert.equal(meta.clientId,clientId);assert.equal(meta.receivedBytes,CHUNK);assert.equal(meta.sha256,sha256);assert.ok(!('file'in meta)&&!('preview'in meta));
 const a=c.restoreDraft({attachments:[meta]}).attachments[0];assert.equal(a.id,fakeId);assert.equal(a.status,'checking');a.status='waiting_file';
 assert.equal(c.selectOriginal(a,file),true);assert.equal(c.selectOriginal(a,new File(['x'],'sample.png',{type:'image/png'})),false);
 a.file=new File([new Uint8Array(file.size).fill(1)],file.name,{type:file.type});a.resumeVerify=true;await c.uploadAttachment(task,a);
 assert.equal(a.status,'waiting_file');assert.match(a.error,/文件内容不同/);assert.equal(a.file,null);assert.equal(calls.length,0);
 const noId=c.restoreDraft({attachments:[{...meta,id:null}]}).attachments[0];assert.equal(noId.status,'waiting_file');assert.equal(noId.clientId,clientId);
});
test('history render plan keeps identical message log stable when only input/progress changes, notices new message or status',()=>{
 const c=make(()=>{throw Error('unexpected')});const context={loaded:true,summary:'task',events:[]};const rows=[{id:'one',status:'queued',text:'a'}];
 let a=c.historyRenderPlan(null,rows,context);assert.equal(a.changed,true);assert.equal(a.hasNew,false);
 let b=c.historyRenderPlan(a,[{...rows[0]}],context);assert.equal(b.changed,false);
 let d=c.historyRenderPlan(b,[{...rows[0],status:'completed'}],context);assert.equal(d.changed,true);assert.equal(d.hasNew,false);
 let e=c.historyRenderPlan(d,[{...rows[0],status:'completed'},{id:'two',text:'b'}],context);assert.equal(e.changed,true);assert.equal(e.hasNew,true);
});

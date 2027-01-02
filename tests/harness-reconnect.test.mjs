import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {fixture,uuid} from './harness-fixture.mjs';

const code=readFileSync('assets/task-chat.js','utf8');
const marker=code.lastIndexOf("if(typeof document!=='undefined')");
assert.ok(marker>0);
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const message=(extra={})=>({taskId:'a',id:uuid(),role:'user',status:'queued',text:'Sample',
  createdAt:new Date().toISOString(),attachments:[],...extra});

// Run the actual module inside an isolated document. Replace rendering only,
// keeping request, draft, cancellation, revision and submit behavior intact.
function client(fetch,store=new Map()){
  const renders=[];
  const box=vm.createContext({crypto,Request,Response,AbortController,AbortSignal,TextEncoder,
    Event,CustomEvent,fetch,setTimeout,clearTimeout,location:{protocol:'https:'},
    window:{dispatchEvent(){}},localStorage:{getItem:key=>store.get(key)??null,
      setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)},renders});
  vm.runInContext(code.slice(0,marker)+`
    draw=()=>renders.push(active);
    globalThis.lab={
      state,refresh,cancelQueued,submit,receiptMatches,restoreDraft,
      open(id){
        active=id;
        view={root:{isConnected:true},input:{value:state(id).draft,focus(){}},retry:{},reads:new AbortController()};
        return view
      },
      abort(){view.reads.abort()},
      pick(id,choice,mid){return submit(id,mid)}
    };
  `+code.slice(marker),box);
  box.document={activeElement:null,body:{classList:{contains:()=>false}},visibilityState:'hidden'};
  return {...box.lab,store,renders};
}

test('successful save then response loss: reload restores by exact matching receipt with no second POST',async t=>{
  const h=await fixture(t),store=new Map(),calls=[];
  const fetch=async(path,options)=>{
    calls.push(options.method);
    const result=await h.request(path,options.method,options.body&&JSON.parse(options.body));
    assert.equal(result.http,200);
    if(options.method==='POST')throw Error('lost response');
    return response(result);
  };
  const a=client(fetch,store);
  a.open('a');a.state('a').draft='Synthetic message';await a.submit('a');
  assert.match(a.state('a').sendError,/未确认/);
  assert.ok(store.has('dotwb:draft:a'));
  const b=client(fetch,store),view=b.open('a');
  assert.equal(await b.refresh('a'),true);
  assert.equal(view.input.value,'');assert.equal(b.state('a').attempt,null);
  assert.match(b.state('a').note,/未重发/);assert.equal(store.size,0);
  assert.deepEqual(calls,['POST','GET']);
  assert.equal((await h.rpc('list_pending')).messages.length,1);
});

test('unknown receipt keeps the attempt locked and manual retry uses the identical request',async t=>{
  const h=await fixture(t),sent=[];
  const clientA=client(async(path,options)=>{
    if(options.method==='POST'){
      sent.push(options.body);
      if(sent.length===1)throw Error('request never reached server');
    }
    return response(await h.request(path,options.method,options.body&&JSON.parse(options.body)));
  });
  clientA.open('a');const s=clientA.state('a');
  s.draft='Offline sample';await clientA.submit('a');await clientA.refresh('a');
  assert.ok(s.attempt);assert.equal(sent.length,1);
  await clientA.submit('a');
  assert.equal(s.attempt,null);assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);
  assert.equal((await h.history()).messages.length,1);
});

test('never clear a different draft, or match another task, quote, attachment order or author',async()=>{
  const a=uuid(),b=uuid(),quote=uuid();
  const m=message({clientId:uuid()}),attempt={text:m.text,clientId:m.clientId,attachmentIds:[a,b],inReplyTo:quote};
  const c=client(async()=>response({revision:1,messages:[m]}));
  const saved={...m,attachments:[{id:a},{id:b}],inReplyTo:quote};
  assert.ok(c.receiptMatches('a',attempt,saved));
  for(const change of [{role:'assistant'},{text:'different'},{taskId:'b'},{clientId:uuid()},{inReplyTo:uuid()},{attachments:[{id:b},{id:a}]}]){
    assert.equal(c.receiptMatches('a',attempt,{...saved,...change}),false);
  }
  c.open('a');const s=c.state('a');
  s.attempt={text:m.text,clientId:m.clientId,attachmentIds:[]};s.draft=m.text;
  c.store.set('dotwb:draft:a',JSON.stringify({draft:'a newer draft in a second tab'}));
  await c.refresh('a');
  assert.equal(s.attempt,null);
  assert.equal(JSON.parse(c.store.get('dotwb:draft:a')).draft,'a newer draft in a second tab');
});

test('receipt after switching tasks only unlocks its own composer',async()=>{
  const pending=Promise.withResolvers();let sent;
  const c=client((path,opts)=>{sent=JSON.parse(opts.body);return pending.promise});
  c.open('a');c.state('a').draft='Sample';
  const post=c.submit('a');
  c.state('b').draft='Keep me';const view=c.open('b');
  assert.ok(sent.clientId);
  pending.resolve(response({message:message({clientId:sent.clientId})}));await post;
  assert.equal(view.input.value,'Keep me');
  assert.equal(c.state('a').accepted.size,1);assert.equal(c.state('b').accepted.size,0);
});

test('stale card in another tab cannot contradict an ordinary selected answer',async t=>{
  const h=await fixture(t),messageId=await h.send(),leaseId=await h.claim(messageId);
  const q=await h.rpc('reply_complete',{messageId,leaseId,text:'Please choose one: ① Amber; ② Blue',status:'needs_attention'});
  const calls=[];
  for(const word of ['Amber','Blue']){
    const c=client(async(path,opts)=>{
      const body=JSON.parse(opts.body);calls.push(body);
      const result=await h.request(path,opts.method,body);
      return response(result,result.http);
    });
    c.open('a');c.state('a').draft=word;
    await c.pick('a',word,q.message.id);
    assert.equal(c.state('a').attempt,null);
    if(word==='Blue')assert.match(c.state('a').note,/冲突/);
  }
  assert.equal(calls.length,2);assert.equal(calls[0].clientId,calls[1].clientId);
  assert.deepEqual(calls.map(m=>m.text),['Amber','Blue']);
  assert.deepEqual((await h.rpc('list_pending')).messages.map(m=>m.text),['Amber']);
});

test('idle probe skips a 200-message transcript redraw without disabling manual refresh',async()=>{
  const rows=Array.from({length:200},()=>message({text:'x'.repeat(7800),status:'completed'}));
  let reads=0,probes=0;
  const c=client(async url=>{
    if(url.startsWith('/api/message-revision')){probes++;return response({revision:9})}
    reads++;return response({revision:9,messages:rows});
  });
  const view=c.open('a'),s=c.state('a');
  s.accepted.set('old',message({id:'old',createdAt:'2000-01-01T00:00:00.000Z'}));
  await c.refresh('a');
  assert.equal(s.accepted.size,0);
  for(let i=0;i<10;i++)assert.equal(await c.refresh('a'),true);
  assert.equal(probes,10);assert.equal(reads,1);assert.equal(c.renders.length,1);
  assert.equal(view.retry.disabled,false);
  s.lastFullRead=Date.now()-31000;await c.refresh('a');assert.equal(reads,2);
});

test('abandoning a slow read neither applies stale history nor aborts the other task',async()=>{
  const c=client(async(url,opts)=>{
    if(url.endsWith('=a'))return new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('old view'))));
    return response({revision:3,messages:[message({taskId:'b'})]});
  });
  c.open('a');const p=c.refresh('a');c.abort();c.open('b');
  const q=c.refresh('b');
  assert.equal(await p,false);assert.equal(await q,true);
  assert.equal(c.state('a').error,'');assert.equal(c.state('a').history.length,0);
  assert.equal(c.state('b').history[0].taskId,'b');assert.deepEqual(c.renders,['b']);
});

test('cancellation acknowledgement for another task is rejected, coalesced and scoped',async()=>{
  const m=message(),pending=Promise.withResolvers();let calls=0;
  const c=client(async()=>{calls++;return pending.promise});
  c.open('a');c.state('a').history=[m];
  const first=c.cancelQueued(m);await c.cancelQueued(m);c.open('b');
  c.state('b').sendError='Keep this error';
  pending.resolve(response({message:{...m,taskId:'b',status:'cancelled',cancelledAt:new Date().toISOString()}}));
  await first;
  assert.equal(calls,1);assert.equal(c.state('b').sendError,'Keep this error');
  assert.equal(c.state('a').history[0].status,'queued');
  assert.ok(c.state('a').cancelError||c.state('a').cancelErrors?.get(m.id));
});

test('read-only revision probe followed by an older response cannot replace new state',async()=>{
  const c=client(async path=>path.startsWith('/api/message-revision')?response({revision:10}):response({revision:7,messages:[]}));
  c.open('a');const s=c.state('a');s.history=[message()];s.loaded=true;s.serverRevision=9;s.lastFullRead=Date.now();
  assert.equal(await c.refresh('a'),false);
  assert.equal(s.serverRevision,9);assert.equal(s.history.length,1);
});

test('a successful session creation invalidates an older list request without switching back',async()=>{
  const app=readFileSync('assets/app.js','utf8');
  const start=app.indexOf("$('new-form').onsubmit");
  const form=app.slice(start,app.indexOf('\n',start));
  const fields=new Map(),field=id=>{
    if(!fields.has(id))fields.set(id,{value:'',close(){},focus(){}});
    return fields.get(id);
  };
  field('new-title').value='Synthetic independent conversation';
  const noop=()=>{},session={id:'chat_'+uuid(),title:field('new-title').value};
  const context={crypto,sessionEpoch:5,newAttempt:null,custom:[],section:'tasks',group:'all',filter:'all',
    selected:null,$:field,tr:s=>s,toast:error=>assert.fail(error),save:noop,switchSection:noop,
    renderList:noop,renderChat:noop,rebuildAll:noop,rememberPage:noop,document:{getElementById:field},
    selectTask:id=>context.selected=id,openTask:id=>context.selected=id,
    fetch:async(path,opts)=>{assert.equal(path,'/api/sessions');assert.equal(opts.method,'POST');return response({session})}};
  vm.runInNewContext(form,context);
  const oldEpoch=context.sessionEpoch;
  await field('new-form').onsubmit({preventDefault:noop});
  assert.equal(context.selected,session.id);assert.ok(context.sessionEpoch>oldEpoch);
  assert.equal(context.custom[0].id,session.id);
});

test('right text with a different request ID does not clear a pending send',async()=>{
  const c=client(async()=>response({message:message({clientId:uuid()})}));
  c.open('a');const s=c.state('a');s.draft='Sample';
  await c.submit('a');
  assert.ok(s.attempt);assert.equal(s.draft,'Sample');assert.equal(s.accepted.size,0);
});

test('init failed before acknowledgement sends one scoped cleanup with no retry of init',async()=>{
  const source=readFileSync('assets/task-chat.js','utf8');
  const start=source.indexOf('async function discardDraftAttachment(');
  const fn=source.slice(start,source.indexOf('function removeDraftAttachment(',start));
  const calls=[],s={};
  const box={tr:x=>x,AbortController,setTimeout,clearTimeout,active:null,state:()=>s,
    fetch:async(path,opts)=>{calls.push([path,JSON.parse(opts.body)]);return response({status:'discarded'})}};
  vm.runInNewContext(fn,box);
  const attempt={clientId:uuid(),sha256:'a'.repeat(64),initAttempted:true};
  await Promise.all([box.discardDraftAttachment('a',attempt),box.discardDraftAttachment('a',attempt)]);
  assert.deepEqual(calls,[['/api/attachments',{action:'discard_init',taskId:'a',clientId:attempt.clientId,sha256:attempt.sha256}]]);
  assert.equal(s.attachmentError,undefined);
});

// Treat malformed 200s as unknown. Neither a plausible message ID nor the
// right words establish that this particular request reached the service.
function pendingIntent(c,taskId,key,text='Sample'){
  const s=c.state(taskId);
  assert.equal(s.sending,false);
  assert.equal(s.accepted.size,0);
  assert.equal(s.attempt?.clientId,key);
  assert.equal(s.draft,text);
  const stored=JSON.parse(c.store.get('dotwb:draft:'+taskId));
  assert.equal(stored.attempt.clientId,key);
  assert.equal(stored.draft,text);
}

for(const variant of ['missing','null','empty','different']){
  test('receipt key: '+variant+' in a POST response leaves the draft locked until the exact owner GET',async t=>{
    const h=await fixture(t),store=new Map(),methods=[];
    let key,phase='post';
    const transport=async(path,opts)=>{
      const body=opts.body&&JSON.parse(opts.body);
      methods.push(opts.method);
      if(body)key=body.clientId;
      const result=await h.request(path,opts.method,body);
      assert.equal(result.http,200);
      if(phase!=='verified'){
        const record=opts.method==='POST'?result.message:result.messages[0];
        if(variant==='missing')delete record.clientId;
        else record.clientId=variant==='null'?null:variant==='empty'?'':uuid();
      }
      return response(result);
    };
    const source=client(transport,store);
    source.open('a');source.state('a').draft='Sample';
    await source.submit('a');
    assert.match(source.state('a').sendError,/未确认/);
    pendingIntent(source,'a',key);
    phase='untrusted';
    const restored=client(transport,store),view=restored.open('a');
    assert.equal(view.input.value,'Sample');
    assert.equal(await restored.refresh('a'),true);
    pendingIntent(restored,'a',key);
    phase='verified';
    restored.state('a').lastFullRead=0; // Explicit refresh after the bad history response.
    assert.equal(await restored.refresh('a'),true);
    assert.equal(restored.state('a').attempt,null);
    assert.equal(view.input.value,'');assert.equal(store.size,0);
    assert.match(restored.state('a').note,/未重发/);
    assert.deepEqual(methods,['POST','GET','GET']);
    assert.equal((await h.rpc('list_pending')).messages.length,1);
  });
}

test('receipt key: a plausible 200 without a save survives reload and manual retry reuses every byte',async t=>{
  const h=await fixture(t),store=new Map(),posts=[];
  const transport=async(path,opts)=>{
    if(opts.method==='POST'){
      posts.push(opts.body);
      if(posts.length===1)return response({message:message()});
    }
    return response(await h.request(path,opts.method,opts.body&&JSON.parse(opts.body)));
  };
  const first=client(transport,store);
  first.open('a');first.state('a').draft='Sample';await first.submit('a');
  const key=JSON.parse(posts[0]).clientId;
  pendingIntent(first,'a',key);
  const second=client(transport,store);second.open('a');await second.refresh('a');
  assert.equal((await h.history()).messages.length,0);assert.equal(posts.length,1);
  pendingIntent(second,'a',key);
  await second.submit('a');
  assert.equal(posts.length,2);assert.equal(posts[0],posts[1]);
  assert.equal(second.state('a').attempt,null);assert.equal(second.state('a').accepted.size,1);
  assert.deepEqual((await h.history()).messages.map(m=>m.clientId),[key]);
});

test('receipt key: two damaged confirmations on the same saved request never erase or duplicate it',async t=>{
  const h=await fixture(t),posts=[];
  const c=client(async(path,opts)=>{
    const r=await h.request(path,opts.method,opts.body&&JSON.parse(opts.body));
    if(opts.method==='POST'){
      posts.push(opts.body);
      if(posts.length===1)r.message.clientId=uuid();
      else delete r.message.clientId;
    }
    return response(r);
  });
  c.open('a');c.state('a').draft='Sample';await c.submit('a');
  const key=JSON.parse(posts[0]).clientId;
  pendingIntent(c,'a',key);
  await c.submit('a');pendingIntent(c,'a',key);
  assert.equal(posts.length,2);assert.equal(posts[0],posts[1]);
  await c.refresh('a');
  assert.equal(c.state('a').attempt,null);assert.equal(posts.length,2);
  assert.deepEqual((await h.history()).messages.map(m=>m.clientId),[key]);
});

test('receipt key: a late missing key leaves both the source attempt and the other composer intact',async()=>{
  const ack=Promise.withResolvers();let key;
  const c=client(async(path,opts)=>{key=JSON.parse(opts.body).clientId;return ack.promise});
  c.open('a');c.state('a').draft='Sample';
  const send=c.submit('a');
  c.state('b').draft='Keep this draft';const other=c.open('b');
  ack.resolve(response({message:message()}));await send;
  pendingIntent(c,'a',key);
  assert.equal(c.state('b').attempt,null);assert.equal(other.input.value,'Keep this draft');
  assert.equal(c.state('b').draft,'Keep this draft');assert.equal(c.state('b').accepted.size,0);
});

test('receipt key: older same-text requests and a matching key with different content are not proof',async t=>{
  const h=await fixture(t);
  await h.send('a',{text:'Sample'});
  let exact=false,key;
  const c=client(async(path,opts)=>{
    const result=await h.request(path,opts.method,opts.body&&JSON.parse(opts.body));
    if(opts.method==='POST'){key=result.message.clientId;delete result.message.clientId}
    else if(!exact)result.messages.find(m=>m.clientId===key).text='Different content';
    return response(result);
  });
  c.open('a');c.state('a').draft='Sample';await c.submit('a');
  await c.refresh('a');pendingIntent(c,'a',key);
  exact=true;c.state('a').lastFullRead=0;await c.refresh('a');
  assert.equal(c.state('a').attempt,null);
  assert.equal((await h.history()).messages.length,2);
});

test('receipt key: an in-flight read cannot clear a send and a later full GET can reconcile it',async t=>{
  const h=await fixture(t),wait=Promise.withResolvers(),accepted=Promise.withResolvers();
  let key,posts=0;
  const c=client(async(path,opts)=>{
    const result=await h.request(path,opts.method,opts.body&&JSON.parse(opts.body));
    if(opts.method==='POST'){
      posts++;key=result.message.clientId;delete result.message.clientId;
      accepted.resolve();await wait.promise;
    }
    return response(result);
  });
  c.open('a');c.state('a').draft='Sample';
  const sending=c.submit('a');await accepted.promise;
  await c.refresh('a');assert.equal(c.state('a').attempt.clientId,key);
  wait.resolve();await sending;pendingIntent(c,'a',key);
  await c.refresh('a');
  assert.equal(c.state('a').attempt,null);assert.equal(posts,1);
});

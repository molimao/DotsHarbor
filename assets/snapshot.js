/* Shared on client/server: validates data-only metadata and never returns input objects. */
(function(root,factory){'use strict';const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.DotSnapshot=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){'use strict';
  const GROUPS=new Set(['analytics','product-a','product-b','monitoring','web-tools','calendar','apps','growth','career','intel','finance','life','other']);
  const STATUS=new Set(['in_progress','needs_attention','complete','failed','cancelled','upcoming','unknown']);
  const SCHEDULE_STATE=new Set(['启用','结束','暂停','未核实','未知']);
  const STALE_MS=15*60*1000, MAX_BYTES=2*1024*1024;
  const invalid=()=>{throw new Error('INVALID_SNAPSHOT')};
  function plain(o){return o!==null&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));}
  function exact(o,required,optional=[]){if(!plain(o)||required.some(k=>!Object.hasOwn(o,k))||Object.keys(o).some(k=>!required.includes(k)&&!optional.includes(k)))invalid();}
  function str(s,max,min=0){if(typeof s!=='string'||s.length<min||s.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s))invalid();return s;}
  function date(s,nullable=false){if(nullable&&(s===null||s===undefined))return null;if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(s)||!Number.isFinite(Date.parse(s)))invalid();return s;}
  function set(value,allowed){if(!allowed.has(value))invalid();return value;}
  function arr(v,max,fn){if(!Array.isArray(v)||v.length>max)invalid();return v.map(fn);}
  function allowedUrl(v){if(typeof v!=='string'||v.length>1024||!/^https:\/\/chatgpt\.com\//.test(v))return false;
    try{const u=new URL(v);if(u.protocol!=='https:'||u.hostname!=='chatgpt.com'||u.username||u.password||u.port||u.hash)return false;
      if(/^\/scheduled\/automation\/[a-f0-9]{32}$/i.test(u.pathname))return !u.search;
      if(/^\/c\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(u.pathname))return !u.search;
      if(u.pathname==='/dots'){const entries=[...u.searchParams.entries()];return entries.length===2&&/^[a-f0-9-]{36}~[a-f0-9]{32}$/i.test(u.searchParams.get('id')||'')&&/^Sentinel_[a-f0-9]{32}$/i.test(u.searchParams.get('message_id')||'');}
      return false;
    }catch{return false;}}
  function url(s){if(!allowedUrl(s))invalid();return s;}
  function link(o){exact(o,['label','url']);return {label:str(o.label,200,1),url:url(o.url)};}
  function schedule(o){exact(o,['title','url','state','next'],['last']);return {title:str(o.title,200,1),url:url(o.url),state:set(o.state,SCHEDULE_STATE),next:date(o.next,true),last:date(o.last,true)};}
  function event(o){exact(o,['title','summary','status','time']);return {title:str(o.title,200,1),summary:str(o.summary,1500),status:set(o.status,STATUS),time:date(o.time,true)};}
  function task(o){exact(o,['id','title','emoji','group','status','updated','summary','links','schedules','events']);const id=str(o.id,128,1);if(!/^[A-Za-z0-9:_~-]+$/.test(id))invalid();return {id,title:str(o.title,200,1),emoji:str(o.emoji,24),group:set(o.group,GROUPS),status:set(o.status,STATUS),updated:date(o.updated),summary:str(o.summary,1500),links:arr(o.links,20,link),schedules:arr(o.schedules,20,schedule),events:arr(o.events,100,event)};}
  function validate(input,{now=Date.now()}={}){exact(input,['generatedAt','source','tasks']);const generatedAt=date(input.generatedAt);if(Date.parse(generatedAt)>now+5*60*1000)invalid();const tasks=arr(input.tasks,1000,task);if(new Set(tasks.map(t=>t.id)).size!==tasks.length)invalid();return {generatedAt,source:str(input.source,160,1),tasks};}
  function freshness(snapshot,now=Date.now()){if(!snapshot)return {kind:'missing',ageMinutes:null};const delta=Math.max(0,now-Date.parse(snapshot.generatedAt));return {kind:delta>=STALE_MS?'stale':'fresh',ageMinutes:Math.floor(delta/60000)};}
  async function load({fetcher=globalThis.fetch,protocol=globalThis.location?.protocol,current=null,timeoutMs=8000,now=Date.now}={}){if(!['http:','https:'].includes(protocol))return {ok:false,reason:'local'};if(typeof fetcher!=='function')return {ok:false,reason:'unavailable'};
    const abort=new AbortController(), timer=setTimeout(()=>abort.abort(),timeoutMs);try{const response=await fetcher('/api/snapshot',{method:'GET',headers:{Accept:'application/json'},credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',signal:abort.signal});if(!response.ok)return {ok:false,reason:'http'};if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||''))return {ok:false,reason:'format'};
      const announced=Number(response.headers.get('content-length'));if(Number.isFinite(announced)&&announced>MAX_BYTES)return {ok:false,reason:'size'};let text;if(response.body?.getReader){const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,parts=[];try{while(true){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;if(bytes>MAX_BYTES){await reader.cancel();return {ok:false,reason:'size'};}parts.push(decoder.decode(chunk.value,{stream:true}));}parts.push(decoder.decode());text=parts.join('');}finally{reader.releaseLock();}}else{text=await response.text();if(new TextEncoder().encode(text).byteLength>MAX_BYTES)return {ok:false,reason:'size'};}
      let snapshot;try{snapshot=validate(JSON.parse(text),{now:now()});}catch{return {ok:false,reason:'invalid'};}if(current&&Date.parse(snapshot.generatedAt)<Date.parse(current.generatedAt))return {ok:false,reason:'older'};return {ok:true,snapshot,changed:!current||snapshot.generatedAt!==current.generatedAt};
    }catch{return {ok:false,reason:abort.signal.aborted?'timeout':'network'};}finally{clearTimeout(timer);}}
  return Object.freeze({validate,allowedUrl,freshness,load,STALE_MS,MAX_BYTES});
});

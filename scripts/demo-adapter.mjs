// Local simulation only: the adapter never opens remote services or invokes a native API.
// Its dependencies are injected and its admission/terminal IDs exist only in this demo process.
export function createDemoAdapter({rpc,now=Date.now,uuid=()=>crypto.randomUUID(),delayMs=1600}={}) {
 if(typeof rpc!=='function'||!Number.isFinite(delayMs)||delayMs<0)throw TypeError('Invalid demo adapter configuration');
 const admitted=new Map(); let busy=false,after=null;
 async function tick(){
  if(busy)return {busy:true};busy=true;
  try{
   const page=await rpc('list_dispatched',{limit:50,...(after?{after}:{})});
   const terminal=page.messages||[];
   after=page.nextCursor||null;
   for(const m of terminal){
    const a=admitted.get(m.messageId);
    // Never invent terminal receipts for unknown turns; they remain visible as awaiting reconciliation.
    if(!a||a.turnId!==m.turnId||a.threadId!==m.threadId||a.readyAt>now())continue;
    const r=await rpc('reconcile_native_terminal',{messageId:m.messageId,threadId:a.threadId,turnId:a.turnId,nativeOutcome:'completed',text:'[Local simulation] Your request reached the demo adapter and finished. No real agent or external service was called.'});
    if(['verified','unchanged'].includes(r.status))admitted.delete(m.messageId);
   }
   const pending=(await rpc('list_pending',{limit:50})).messages||[];
   for(const m of pending){
    if(m.blocked)continue;
    if(m.expired){await rpc('recover_expired',{messageId:m.id});continue;}
    const claimId=uuid(),claimed=await rpc('claim',{messageId:m.id,claimId,quoteAware:true});
    if(claimed.status!=='claimed')continue;
    const message=claimed.message;
    if(m.taskId.startsWith('schedule_')){await rpc('reply_complete',{messageId:m.id,leaseId:claimId,text:'[Local simulation] Schedule changes are not applied to any service by this demo. No schedule was changed.',status:'needs_attention'});continue;}
    if((message.attachments||[]).length){
     // No Library or external attachment delivery in the simulation.
     await rpc('reply_complete',{messageId:m.id,leaseId:claimId,text:'[Local simulation] Attachments are not transferred to agents in this demo. No file content was processed.',status:'needs_attention'});continue;
    }
    const route=(await rpc('get_native_route',{taskId:m.taskId})).route;
    if(!route){await rpc('reply_complete',{messageId:m.id,leaseId:claimId,text:'[Local simulation] Message processed by the local example queue. No real agent or external service was called.',status:'completed'});continue;}
    const turnId=uuid();
    const result=await rpc('mark_dispatched',{messageId:m.id,leaseId:claimId,threadId:route.threadId,turnId,...(message.inReplyTo?{inReplyTo:message.inReplyTo}:{})});
    if(['verified','unchanged'].includes(result.status))admitted.set(m.id,{threadId:route.threadId,turnId,readyAt:now()+delayMs});
   }
   return {busy:false,admitted:admitted.size};
  }finally{busy=false}
 }
 return {tick,pendingCount:()=>admitted.size};
}

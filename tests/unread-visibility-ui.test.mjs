import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';
const source=fs.readFileSync('assets/task-chat.js','utf8'),ctx={setTimeout,clearTimeout,Date,Intl,TextEncoder,AbortController};vm.createContext(ctx);vm.runInContext(source,ctx);const fn=ctx.DotTaskChat.foregroundAssistant;
function surface(rows,{visible=true,focused=true,overlay=false,mobileList=false,occluded=false,vp}={}){
 const rect=(top,bottom,left=0,right=300)=>({top,bottom,left,right,height:bottom-top,width:right-left});
 const nodes=rows.map(([id,seq,y1,y2])=>{const r={dataset:{messageId:id,readSeq:seq},getBoundingClientRect:()=>rect(y1,y2),querySelector(){return this},contains(hit){return hit===this}};return r});
 const list={isConnected:true,getBoundingClientRect:()=>rect(10,290),querySelectorAll:()=>nodes};
 const doc={visibilityState:visible?'visible':'hidden',hasFocus:()=>focused,body:{classList:{contains:()=>mobileList}},querySelector:()=>overlay?{}:null,elementFromPoint:(x,y)=>occluded?{}:nodes.find(n=>{const b=n.getBoundingClientRect();return y>=b.top&&y<=b.bottom})};
 return [list,doc,{innerHeight:300,innerWidth:300,visualViewport:vp}];
}
test('maximum visible server sequence wins independently of DOM/createdAt order',()=>{assert.equal(fn(...surface([['new',42,20,100],['old',3,120,190],['latest-out',55,310,390]])),'new')});
test('background, unfocused, obscured, mobile roster, dialog never acknowledges',()=>{for(const condition of [{visible:false},{focused:false},{occluded:true},{mobileList:true},{overlay:true}])assert.equal(fn(...surface([['new',42,20,100]],condition)),null)});
test('off-screen, tiny exposure, missing readSeq, keyboard-reduced viewport never clear new reply',()=>{assert.equal(fn(...surface([['offscreen',42,310,380],['sliver',23,285,350],['no-seq',undefined,30,130]])),null);assert.equal(fn(...surface([['new',42,180,255],['visible-old',12,20,90]],{vp:{offsetLeft:0,offsetTop:0,width:300,height:130}})),'visible-old')});

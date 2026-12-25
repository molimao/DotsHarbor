import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';
class Node {
 constructor(tag){this.tagName=tag;this.children=[];this.isConnected=true;this.handlers={};this.className='';this.textContent='';}
 append(...xs){for(const x of xs){x.parent=this;this.children.push(x)}}
 addEventListener(n,f){this.handlers[n]=f}
 querySelectorAll(sel){const match=x=>x.className.split(' ').includes(sel.slice(1));return this.children.flatMap(x=>[...(match(x)?[x]:[]),...x.querySelectorAll(sel)])}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this)}
}
test('UI fold reads only explicit cache, separates native content, clears on error and shows not synced',async()=>{
 const requests=[],queue=[];const document={createElement:tag=>new Node(tag),addEventListener(){}};
 const context={document,fetch:async(url,opts)=>{requests.push({url,opts});return queue.shift()},Date,Intl,TextEncoder,AbortController,setTimeout,clearTimeout};
 vm.createContext(context);vm.runInContext(fs.readFileSync('assets/task-chat.js','utf8'),context);
 const {nativeHistoryPanel}=context.DotTaskChat;
 const a=nativeHistoryPanel('synthetic-a'),b=nativeHistoryPanel('synthetic-b');
 assert.equal(requests.length,0);assert.equal(a.children[0].textContent,'原生记录');
 const at=new Date().toISOString();
 queue.push({ok:true,json:async()=>({state:'cached',page:{observedAt:at,coverage:'latest_partial',filteredCount:1,duplicateCount:2,records:[{source:'final_assistant',createdAt:at,text:'A only'}]}})});
 await a.children[1].children[1].onclick();assert.equal(requests[0].url,'/api/native-history?taskId=synthetic-a');
 assert.equal(a.querySelectorAll('.native-entry')[0].children[2].textContent,'A only');
 assert.match(a.children[1].children[0].textContent,/安全过滤 1 条 · 站内重复过滤 2 条/);
 queue.push({ok:true,json:async()=>({state:'not_synced'})});await b.children[1].children[1].onclick();
 assert.equal(requests[1].url,'/api/native-history?taskId=synthetic-b');
 assert.match(b.children[1].children[0].textContent,/不代表没有历史/);
 assert.equal(b.querySelectorAll('.native-entry').length,0);
 queue.push({ok:false});await a.children[1].children[1].onclick();assert.equal(a.querySelectorAll('.native-entry').length,0);assert.match(a.children[1].children[0].textContent,/读取原生缓存失败/);
 assert.ok(requests.every(r=>r.opts.credentials==='same-origin'&&r.opts.cache==='no-store'&&r.opts.mode==='same-origin'));
});

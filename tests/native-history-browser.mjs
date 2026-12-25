import fs from 'node:fs';import http from 'node:http';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {createRequire} from 'node:module';import worker,{replaceSnapshot} from '../worker/index.js';
const require=createRequire(import.meta.url);const {chromium}=require('playwright');
class D1{constructor(){this.db=new DatabaseSync(':memory:');this.db.exec('PRAGMA foreign_keys=ON');for(const n of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())this.db.exec(fs.readFileSync('drizzle/'+n,'utf8'))}prepare(sql){const db=this.db;return{bind(...a){return{first:async()=>db.prepare(sql).get(...a)??null,all:async()=>({results:db.prepare(sql).all(...a)}),run:async()=>({meta:{changes:Number(db.prepare(sql).run(...a).changes)}})}}}}async batch(statements){this.db.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());this.db.exec('COMMIT');return result}catch(e){this.db.exec('ROLLBACK');throw e}}}
const env={DB:new D1(),OWNER_EMAIL:'owner@example.test',OWNER_USER_ID:'owner'},auth={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'};
const at=new Date().toISOString();await replaceSnapshot(env.DB,'owner',{expectedVersion:0,snapshot:{generatedAt:at,source:'Synthetic browser acceptance',tasks:[{id:'task-a',title:'Test task A',emoji:'A',group:'other',status:'in_progress',updated:at,summary:'Synthetic task A',links:[],schedules:[],events:[{title:'Previous verified event',summary:'Historical evidence',status:'complete',time:at}]},{id:'task-b',title:'Test task B',emoji:'B',group:'other',status:'in_progress',updated:at,summary:'Synthetic task B',links:[],schedules:[],events:[]}] }});
const server=http.createServer(async(req,res)=>{try{let body;const chunks=[];for await(const c of req)chunks.push(c);if(chunks.length)body=Buffer.concat(chunks);const h={...req.headers,...auth};const r=await worker.fetch(new Request('http://127.0.0.1:'+server.address().port+req.url,{method:req.method,headers:h,...(body?{body}:{})}),env);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}catch(e){res.writeHead(500);res.end(String(e))}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true});
let page;const errors=[];
const rpc=async(name,args)=>{const r=await fetch(base+'/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});return JSON.parse((await r.json()).result.content[0].text)};

try {
 const threadId=crypto.randomUUID(),threadB=crypto.randomUUID(),turnId=crypto.randomUUID();
 assert.equal((await rpc('bind_native_thread',{taskId:'task-a',threadId})).status,'verified');
 assert.equal((await rpc('bind_native_thread',{taskId:'task-b',threadId:threadB})).status,'verified');
 const now=new Date().toISOString();
 const saved=await rpc('replace_native_history_page',{taskId:'task-a',threadId,expectedVersion:0,page:{observedAt:now,coverage:'latest_partial',filteredCount:1,records:[{messageId:'synthetic-1',turnId,source:'final_assistant',terminalOutcome:'completed',createdAt:now,text:'Native cache A only'}]}});
 assert.equal(saved.status,'verified');
 page=await browser.newPage({viewport:{width:1440,height:900},locale:"zh-CN"});page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(base);
 await page.locator('#sections button[data-section=tasks]').click();
 await page.locator('[data-task="task-a"]').click();
 await page.getByText('原生记录',{exact:true}).click();
 await page.getByText('Native cache A only',{exact:true}).waitFor();
 assert.match(await page.locator('.native-history-body .muted').innerText(),/安全过滤 1 条/);
 assert.equal(await page.locator('.taskchat-list').getByText('Native cache A only',{exact:true}).count(),0);
 await page.getByRole('button',{name:'↻ 刷新原生记录',exact:true}).click();
 await page.getByText('Native cache A only',{exact:true}).waitFor();
 await page.locator('[data-task="task-b"]').click();
 await page.getByText('原生记录',{exact:true}).click();
 await page.getByText('原生记录尚未同步，不代表没有历史。',{exact:true}).waitFor();
 assert.equal(await page.getByText('Native cache A only',{exact:true}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('UI native history independent fold, explicit cache refresh, task isolation and not-synced: passed');
} finally {await browser.close();await new Promise(r=>server.close(r));}

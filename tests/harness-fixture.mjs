import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import worker,{replaceSnapshot} from '../worker/index.js';

class FixtureDB {
  constructor(database=':memory:'){
    this.db=new DatabaseSync(database);
    this.db.exec('PRAGMA foreign_keys=ON');
    for(const file of readdirSync('drizzle').filter(s=>s.endsWith('.sql')).sort()){
      this.db.exec(readFileSync('drizzle/'+file,'utf8'));
    }
  }
  prepare(sql){
    const stmt=this.db.prepare(sql);
    return {bind:(...args)=>({
      first:async()=>stmt.get(...args)??null,
      all:async()=>({results:stmt.all(...args)}),
      run:async()=>({meta:{changes:Number(stmt.run(...args).changes)}})
    })};
  }
  async batch(statements){
    this.db.exec('BEGIN');
    try {
      const results=[];
      for(const statement of statements)results.push(await statement.run());
      this.db.exec('COMMIT');
      return results;
    }catch(error){this.db.exec('ROLLBACK');throw error}
  }
}
export const uuid=()=>crypto.randomUUID();
export async function fixture(t,{database}={}){
  const DB=new FixtureDB(database),db=DB.db;
  t.after(()=>db.close());
  const env={DB,OWNER_USER_ID:'owner',OWNER_EMAIL:'owner@example.test'};
  const base='https://synthetic.example.test',at=new Date().toISOString();
  const tasks=['a','b','c'].map(id=>({id,title:'Test '+id,emoji:'•',group:'other',
    status:'in_progress',updated:at,summary:'Test only',events:[],schedules:[],links:[]}));
  await replaceSnapshot(DB,'owner',{expectedVersion:0,snapshot:{source:'Test',generatedAt:at,tasks}});
  const request=async(path,method='GET',body,extra={})=>{
    const headers={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test',
      'content-type':'application/json',origin:base,...extra};
    const r=await worker.fetch(new Request(base+path,{method,headers,
      body:body instanceof Uint8Array?body:JSON.stringify(body)}),env);
    return {...await r.json(),http:r.status};
  };
  const rpc=async(name,args={})=>{
    const result=await request('/mcp','POST',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
    assert.equal(result.http,200);
    return {...JSON.parse(result.result.content[0].text),rejected:!!result.result.isError};
  };
  const post=(taskId='a',extra={})=>request('/api/messages','POST',{taskId,text:'Synthetic request',clientId:uuid(),...extra});
  const send=async(...args)=>{const r=await post(...args);assert.equal(r.http,200);return r.message.id};
  const claim=async(messageId,claimId=uuid())=>{
    assert.equal((await rpc('claim',{messageId,claimId})).status,'claimed');
    return claimId;
  };
  const bind=async(taskId='a',threadId=uuid())=>{
    assert.equal((await rpc('bind_native_thread',{taskId,threadId})).status,'verified');
    return threadId;
  };
  const expire=id=>db.prepare("UPDATE workbench_messages SET lease_until='2000-01-01T00:00:00.000Z' WHERE id=?").run(id);
  const history=(task='a')=>request('/api/messages?taskId='+task);
  return {db,DB,request,rpc,post,send,claim,bind,expire,history};
}
export async function attachment(h){
  const content=new TextEncoder().encode('Only synthetic data');
  const sha256=Buffer.from(await crypto.subtle.digest('SHA-256',content)).toString('hex');
  const init={action:'init',taskId:'a',clientId:uuid(),name:'synthetic.txt',size:content.length,mime:'text/plain',sha256};
  const postFile=body=>h.request('/api/attachments','POST',body);
  const attachmentId=(await postFile(init)).attachment.id;
  const uploaded=await h.request('/api/attachment-chunk?taskId=a&attachmentId='+attachmentId+'&index=0','POST',content,{'content-type':'application/octet-stream'});
  assert.equal(uploaded.http,200);
  assert.equal((await postFile({action:'finalize',taskId:'a',attachmentId})).http,200);
  const messageId=await h.send('a',{attachmentIds:[attachmentId]});
  const leaseId=await h.claim(messageId);
  const read=()=>h.rpc('read_message_attachment_chunk',{messageId,attachmentId,index:0,offset:0});
  const register=()=>h.rpc('register_message_attachment_library',{messageId,attachmentId,libraryFileId:'libfile_synthetic_only',sha256,size:content.length});
  return {messageId,attachmentId,leaseId,read,register,init};
}

import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
const file=readFileSync('assets/task-chat.js','utf8'),ctx={TextEncoder,Date,Intl,crypto,setTimeout,clearTimeout};vm.runInNewContext(file,ctx);const api=ctx.DotTaskChat,task='demo-a';
const msg={id:'example',taskId:task,role:'assistant',status:'needs_attention',text:'Fictional planning example. Please choose one option: ① Make a reading list; ② Keep the notes unchanged.'};
const parse=(text=msg.text,extra={})=>JSON.parse(JSON.stringify(api.explicitChoices({...msg,...extra,text},task)));
test('explicit bilingual numbered and quoted examples keep the exact labels',()=>{
 assert.deepEqual(parse(),[{mark:'①',label:'Make a reading list',text:'I choose: ① Make a reading list'},{mark:'②',label:'Keep the notes unchanged',text:'I choose: ② Keep the notes unchanged'}]);
 assert.equal(parse('示例任务：整理笔记。请选择：① 整理笔记；② 保留原样。').length,2);
 assert.deepEqual(parse('示例任务。请选择「整理笔记」或「保留原样」。').map(x=>x.text),['我选择：整理笔记','我选择：保留原样']);
});
test('ordinary lists, malformed, quoted, wrong role/task/status, injection and ambiguous prose do not become buttons',()=>{
 for(const text of ['① A；② B','> Please choose one: ① A; ② B','Please choose one: ① A; ③ B','Please choose one: ① A; ② A','Please choose one: ① A; ② https://example.test','Please choose one: ① A; ② B. Do something else','Please choose one: ① A; ② B; ③','请选择「A」或「B」或「C」。','请选择「A」或「B」。请选择「C」或「D」。','请选择「A」或「B\u202e」。','请选择「A」或「<B>」。','请选择「A」或「'+ 'x'.repeat(181)+'」。'])assert.deepEqual(parse(text),[],text);
 for(const extra of [{role:'user'},{status:'failed'},{status:'processing'},{taskId:'other'}])assert.deepEqual(parse(msg.text,extra),[]);
});
test('ordinary draft guard permits only empty/exact option and protects attachments, quote and pending request',()=>{
 const s={draft:'',attachments:[]};assert.equal(api.allowedChoiceDraft(s,'A'),true);assert.equal(api.allowedChoiceDraft({...s,draft:'A'},'A'),true);
 for(const changes of [{draft:'different'},{inReplyTo:'x'},{attachments:[{}]},{sending:true},{attempt:{}}])assert.equal(api.allowedChoiceDraft({...s,...changes},'A'),false);
});
test('archive state invalidates the existing render plan',()=>{
 const rows=[msg],a=api.historyRenderPlan(null,rows,{loaded:true,summary:'',events:[],archived:false});assert.equal(api.historyRenderPlan(a,rows,{loaded:true,summary:'',events:[],archived:true}).changed,true)
});

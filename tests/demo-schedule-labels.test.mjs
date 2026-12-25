import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const code=fs.readFileSync(new URL('../assets/app.js',import.meta.url),'utf8');
test('demo scheduling labels and links distinguish mocks from real integrations',()=>{
 const ctx={tr:s=>s,window:{DOT_LOCAL_DEMO:true},Snapshot:{allowedUrl:url=>url.startsWith('https://chatgpt.com/scheduled/automation/')},el:(tag,cls,text)=>({tag,cls,text})};
 vm.createContext(ctx);
 vm.runInContext(code.slice(code.indexOf('function localDemo('),code.indexOf('let listRenderKey='))+';this.label=scheduleText;this.makeLink=link;',ctx);
 const url='https://chatgpt.com/scheduled/automation/'+'0'.repeat(32);
 let a=ctx.makeLink({label:'查看计划',url});assert.equal(a.tag,'span');assert.equal(a.href,undefined);assert.match(a.text,/模拟来源（无外部跳转）/);
 assert.equal(ctx.label('保存修改','模拟保存修改'),'模拟保存修改');
 ctx.window.DOT_LOCAL_DEMO=false;a=ctx.makeLink({label:'查看计划',url});assert.equal(a.tag,'a');assert.equal(a.href,url);assert.equal(a.rel,'noopener noreferrer');assert.equal(ctx.label('保存修改','模拟保存修改'),'保存修改');assert.equal(ctx.makeLink({label:'bad',url:'https://evil.example'}),null);
 assert.match(code,/localDemo\(\)\&\&!synthetic/);
 assert.match(code,/schedule-demo-notice',tr\('模拟计划 · 仅在本机演示队列中验证请求/);
 assert.match(code,/模拟保存修改/);assert.match(code,/模拟请求已保存；不会更改任何真实计划/);
});

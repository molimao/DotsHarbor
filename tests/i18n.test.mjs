import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const src=fs.readFileSync('assets/i18n.js','utf8');
test('bilingual UI locale default, explicit persistent preference, static text and accessibility',()=>{
 const data=new Map(),attrs={},select={value:''},node={dataset:{i18n:'会话'},textContent:''};
 const doc={documentElement:{lang:''},querySelectorAll(q){return q==='[data-i18n]'?[node]:q==='[data-i18n-aria-label]'?[{getAttribute:()=> '搜索会话',setAttribute:(k,v)=>attrs[k]=v}]:[]},getElementById:k=>k==='locale'?select:null};
 const context={navigator:{language:'en-US'},localStorage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)},document:doc};vm.createContext(context);vm.runInContext(src,context);
 const t=context.DotI18n;assert.equal(t.locale,'en');assert.equal(node.textContent,'Chats');assert.equal(attrs['aria-label'],'Search chats');assert.equal(doc.documentElement.lang,'en');
 assert.equal(t.t('回复此消息'),'Reply to this message');assert.equal(t.t('已收件 · 排队'),'Received · queued');assert.equal(t.t('用户自由输入，保持原文'),'用户自由输入，保持原文');
 assert.equal(t.set('zh-CN'),true);assert.equal(node.textContent,'会话');assert.equal(attrs['aria-label'],'搜索会话');assert.equal(select.value,'zh-CN');assert.equal(t.t('Analytics'),'分析');assert.equal(t.set('invalid'),false);assert.equal(doc.documentElement.lang,'zh-CN');
 context.navigator.language='en-US';vm.runInContext(src,context);assert.equal(context.DotI18n.locale,'zh-CN');assert.equal(context.DotI18n.set('en'),true);assert.equal(context.DotI18n.locale,'en');
});
test('locale asset is loaded before UI, served by worker, and user message rendering remains unmodified',()=>{
 const html=fs.readFileSync('assets/index.html','utf8'),app=fs.readFileSync('assets/app.js','utf8'),worker=fs.readFileSync('worker/writer.js','utf8'),chat=fs.readFileSync('assets/task-chat.js','utf8');
 assert.ok(html.indexOf('src="i18n.js"')<html.indexOf('src="app.js"'));assert.match(html,/id="locale"/);assert.match(worker,/\/i18n\.js/);assert.match(app,/localeScheduleDraft/);assert.match(chat,/input.value=s.draft/);assert.match(chat,/renderMessageBody\(m.text,m.id\)/);assert.match(chat,/el(?:em)?\('span','taskchat-state'/);
});

import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const child=spawn(process.execPath,['tests/local-ui-server.mjs','--port','0'],{stdio:['ignore','pipe','pipe']});
let browser,output='';child.stderr.on('data',x=>output+=x);
try {
 const base=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Server not ready '+output)),10000);child.stdout.on('data',chunk=>{output+=chunk;const m=output.match(/LOCAL TEST READY (\d+)/);if(m){clearTimeout(timeout);resolve('http://127.0.0.1:'+m[1])}});child.once('error',reject)});
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({locale:'en-US',viewport:{width:1440,height:900}}), errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(base);await page.getByRole('button',{name:'Tasks',exact:false}).first().waitFor();
 assert.equal(await page.locator('html').getAttribute('lang'),'en');
 await page.locator('[data-section="tasks"]').click();await page.locator('[data-task="task-a"]').click();
 const locale=page.locator('#locale'),input=page.locator('#taskchat-input');await input.waitFor();
 const message='中文 user text must stay unchanged';await input.fill(message);
 await locale.selectOption('zh-CN');assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');assert.equal(await input.inputValue(),message);
 await page.getByRole('link',{name:'模拟任务入口'}).waitFor();
 await locale.selectOption('en');assert.equal(await input.inputValue(),message);await page.getByRole('link',{name:'Demo task source'}).waitFor();
 await input.press('Enter');await page.getByText(message,{exact:true}).waitFor();
 await page.getByText('[Local simulation] Your request reached the demo adapter and finished. No real agent or external service was called.',{exact:true}).waitFor({timeout:15000});
 await locale.selectOption('zh-CN');await page.reload();
 assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');assert.equal(await locale.inputValue(),'zh-CN');await page.locator('[data-task="task-a"]').click();await page.getByText(message,{exact:true}).waitFor();
 await locale.selectOption('en');await page.locator('[data-section="schedules"]').click();await page.getByText('Demo schedule · requests are tested only in the local queue. No real schedules are connected or changed.',{exact:true}).waitFor();
 await locale.selectOption('zh-CN');await page.getByText('模拟计划 · 仅在本机演示队列中验证请求，不连接或更改任何真实定时任务。',{exact:true}).waitFor();
 await page.locator('[data-section="tasks"]').click();await page.locator('[data-task="task-a"]').click();await locale.selectOption('en');await page.setViewportSize({width:390,height:844});await input.waitFor();
 assert.deepEqual(errors,[]);console.log('PASS real browser bilingual control, locale persistence, unchanged mixed-language draft/message, mock schedule and mobile');
} finally {if(browser)await browser.close();child.kill('SIGTERM')}

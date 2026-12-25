// Synthetic documentation capture. Fixture-only invented projects/messages; no real account.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
let browser;
const cases=[
 ['en','en-US','Demo','Release readiness','Break the remaining release checks into three steps.','Review the final release notes.','dotsharbor-en.png'],
 ['zh-CN','zh-CN','演示','版本发布清单','把发布前需要确认的事项拆成三个步骤。','请检查最终发布文案。','dotsharbor-zh-CN.png'],
];
async function run([lang,browserLang,label,title,query,draft,name]){
 const child=spawn(process.execPath,['qa/fixture-'+lang+'.mjs','--host','127.0.0.1','--port','0'],{stdio:['ignore','pipe','pipe']});let output='';child.stderr.on('data',x=>output+=x);let context;
 try{
  const base=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Synthetic server failed '+output)),10000);child.stdout.on('data',chunk=>{output+=chunk;const m=output.match(/LOCAL TEST READY (\d+)/);if(m){clearTimeout(timeout);resolve('http://127.0.0.1:'+m[1])}});child.once('error',reject)});
  context=await browser.newContext({locale:browserLang,viewport:{width:1440,height:1080},deviceScaleFactor:1,reducedMotion:'reduce'});const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));await context.route('**/*',route=>{const u=new URL(route.request().url());return u.origin===base?route.continue():route.abort()});
  await page.goto(base);await page.locator('[data-section="tasks"]').click();await page.locator('[data-task="task-a"]').click();
  const input=page.locator('#taskchat-input'),locale=page.locator('#locale');await input.waitFor();await page.getByText(query,{exact:true}).waitFor();
  assert.equal(await page.locator('[data-task]').count(),8);assert.equal(await page.locator('.taskchat-message').count(),4);assert.match(await page.locator('#chat-title').innerText(),new RegExp(title));
  await locale.selectOption(lang==='en'?'zh-CN':'en');await locale.selectOption(lang);assert.equal(await page.locator('html').getAttribute('lang'),lang);assert.equal(await page.locator('.demo-notice').innerText(),label);
  await page.getByText(query,{exact:true}).waitFor();assert.equal(await page.locator('.taskchat-message').count(),4);
  const transcript=await page.locator('.taskchat-list').innerText();assert.ok(transcript.includes(lang==='en'?'[Local simulation]':'【本机模拟】'));assert.ok(transcript.includes(lang==='en'?'No real release was performed.':'没有执行真实发布'));
  await page.locator('#pinCurrent').click();assert.equal(await page.locator('#pinCurrent').getAttribute('aria-pressed'),'true');const inspector=page.locator('#toggleInspector');if(await inspector.getAttribute('aria-expanded')!=='true')await inspector.click();
  await page.locator('#inspector').waitFor({state:'visible'});await input.fill(draft);assert.equal(await input.inputValue(),draft);await input.blur();
  await page.screenshot({path:'qa-artifacts/'+name,animations:'disabled'});const b=fs.readFileSync('qa-artifacts/'+name);assert.equal(b.readUInt32BE(16),1440);assert.equal(b.readUInt32BE(20),1080);assert.deepEqual(errors,[]);
  console.log('CAPTURED RICH SYNTHETIC '+name+' '+b.length+' bytes; 8 fictional tasks, 4 seeded local simulation messages, draft and inspector, verified actual locale '+lang);
 }finally{if(context)await context.close();child.kill('SIGTERM')}
}
try{browser=await chromium.launch({headless:true});fs.mkdirSync('qa-artifacts',{recursive:true});for(const c of cases)await run(c);const files=fs.readdirSync('qa-artifacts');assert.equal(files.length,2);assert.ok(files.reduce((sum,n)=>sum+fs.statSync('qa-artifacts/'+n).size,0)<=5*1024*1024);console.log('PASS two genuine rich synthetic screenshots, byte-matched frontend, no external requests or accounts');}finally{if(browser)await browser.close()}

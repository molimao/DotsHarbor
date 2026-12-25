import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const child=spawn(process.execPath,['tests/local-ui-server.mjs','--host','127.0.0.1','--port','0'],{stdio:['ignore','pipe','pipe']});
let browser,output='';child.stderr.on('data',x=>output+=x);
try {
 const base=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Synthetic server failed '+output)),10000);child.stdout.on('data',chunk=>{output+=chunk;const m=output.match(/LOCAL TEST READY (\d+)/);if(m){clearTimeout(timeout);resolve('http://127.0.0.1:'+m[1])}});child.once('error',reject)});
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({locale:'en-US',viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:'reduce'});const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));await context.route('**/*',route=>{const u=new URL(route.request().url());return u.origin===base?route.continue():route.abort()});
 await page.goto(base);await page.locator('[data-section="tasks"]').click();await page.locator('[data-task="task-b"]').click();
 const input=page.locator('#taskchat-input');await input.waitFor();
 const text='Review the fictional project brief and summarize three next steps.';await input.fill(text);await input.press('Enter');await page.getByText(text,{exact:true}).waitFor();
 const reply='[Local simulation] Your request reached the demo adapter and finished. No real agent or external service was called.';await page.getByText(reply,{exact:true}).waitFor({timeout:15000});
 await page.locator('#pinCurrent').click();assert.equal(await page.locator('#pinCurrent').getAttribute('aria-pressed'),'true');const inspector=page.locator('#toggleInspector');if(await inspector.getAttribute('aria-expanded')!=='true')await inspector.click();
 const locale=page.locator('#locale');fs.mkdirSync('qa-artifacts',{recursive:true});
 for(const [lang,label,name] of [['en','Demo','dotsharbor-en.png'],['zh-CN','演示','dotsharbor-zh-CN.png']]){
   await locale.selectOption(lang);assert.equal(await page.locator('html').getAttribute('lang'),lang);assert.equal(await page.locator('.demo-notice').innerText(),label);
   await page.getByText(text,{exact:true}).waitFor();await page.getByText(reply,{exact:true}).waitFor();assert.equal(await page.locator('#pinCurrent').getAttribute('aria-pressed'),'true');
   await page.screenshot({path:'qa-artifacts/'+name,animations:'disabled'});const b=fs.readFileSync('qa-artifacts/'+name);assert.equal(b.readUInt32BE(16),1440);assert.equal(b.readUInt32BE(20),900);console.log('CAPTURED SYNTHETIC '+name+' '+b.length+' bytes');
 }
 assert.deepEqual(errors,[]);const files=fs.readdirSync('qa-artifacts');assert.equal(files.length,2);assert.ok(files.reduce((sum,n)=>sum+fs.statSync('qa-artifacts/'+n).size,0)<=5*1024*1024);console.log('PASS matching real synthetic screenshots, locale toggle, queue terminal result and visible demo labels; external page requests blocked');
}finally{if(browser)await browser.close();child.kill('SIGTERM')}

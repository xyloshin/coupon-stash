const pup=require('puppeteer-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const browser=process.argv[2],brave=browser==='brave',ext=fs.mkdtempSync(path.resolve('upgrade-ext-')),profile=fs.mkdtempSync(path.resolve('upgrade-qa-'));
const results={browser,tests:[]},save=()=>fs.writeFileSync('upgrade-'+browser+'.json',JSON.stringify(results,null,2));
const ok=s=>{results.tests.push(s);save();console.log(s)};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let b,w,prevId;
async function launch(folder,version){
 fs.cpSync(folder,ext,{recursive:true});
 b=await pup.launch({headless:true,pipe:true,userDataDir:profile,executablePath:brave?'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser':'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',enableExtensions:[ext],args:brave?['--no-first-run','--disable-component-update']:[]});
 const t=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'),{timeout:12000});
 w=await t.worker();assert.equal(await w.evaluate(()=>chrome.runtime.getManifest().version),version);
 if(prevId)assert.equal(t.url(),prevId);
 assert.equal(await w.evaluate(()=>typeof saving),version==='0.5.10'?'function':'undefined');
 prevId=t.url();
 ok('Loaded '+version+' from the same path');
}
async function reload(folder,version){
 for(const p of await b.pages())if(p.url()!=='about:blank')await p.close();
 await w.client.detach();
 const old=new Set(b.targets());
 fs.cpSync(folder,ext,{recursive:true});
 const manager=await b.newPage();
 await manager.goto('chrome://extensions/');
 // A restart alone can leave the prior worker running after unpacked
 // files change. Use Reload in the disposable profile and verify the worker.
 const dev=await manager.waitForSelector('extensions-manager >>> extensions-toolbar >>> #devMode',{visible:true});
 if(!await dev.evaluate(toggle=>toggle.checked))await dev.click();
 await manager.waitForFunction(toggle=>toggle.checked,{timeout:5000},dev);
 const id=new URL(prevId).hostname;
 const button=await manager.waitForSelector('extensions-manager >>> extensions-item-list >>> #'+id+' >>> #dev-reload-button',{visible:true,timeout:5000});
 await button.click();
 const next=await b.waitForTarget(t=>!old.has(t)&&t.type()==='service_worker'&&t.url()===prevId,{timeout:12000});
 await manager.close();
 w=await next.worker();
 assert.equal(await w.evaluate(()=>chrome.runtime.getManifest().version),version);
 assert.equal(await w.evaluate(()=>typeof saving),version==='0.5.10'?'function':'undefined');
 ok('Reloaded '+version+' from the same path');
}
const read=()=>w.evaluate(()=>chrome.storage.local.get(null));
const key='coupon:qa.example:WIN10';
async function earn(code){
 const p=await b.newPage();let applied=false;
 await p.setRequestInterception(true);
 p.on('request',r=>r.url().includes('/wc/store/')?r.respond({contentType:'application/json',body:JSON.stringify({coupons:applied?[{code,totals:{total_discount:'1000',total_discount_tax:'0',currency_code:'USD',currency_minor_unit:2}}]:[]})}):r.respond({contentType:'text/html',body:'<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/"><aside id="total">100.00</aside><label>Discount code <input name="promo"></label><button>Apply</button><p role="status"></p>'}));
 await p.goto('https://qa.example/cart');await p.type('input',code);await wait(200);await p.click('button');applied=true;
 await p.evaluate(c=>{document.querySelector('p').textContent=c+' applied successfully';document.querySelector('#total').textContent='90.00'},code);
 await wait(2600);return p;
}
async function open(){
 const p=await b.newPage();await p.setViewport({width:390,height:600});p.on('pageerror',e=>console.log('pageerror',e.message));
 await p.goto(new URL('popup.html',prevId).href);
 await p.waitForSelector('#list li',{timeout:6000});return p;
}
(async()=>{
 try{
 await launch('previous','0.5.9');assert.deepEqual(await read(),{});await earn('WIN10');
 const before=await read();assert.equal(before[key].money.amount,10);assert.equal(before[key].confirmations,1);ok('Fresh install earned a $10 allocation');
 await reload('packaged','0.5.10');assert.deepEqual(await read(),before);ok('Exact saved record including confirmation ID survived unpacked upgrade');
 assert.equal(await w.evaluate(async()=>Object.keys(await chrome.storage.session.get(null)).length),0);ok('Session cleared');
 await earn('WIN10');const again=await read();assert.equal(again[key].confirmations,2);assert.equal(again[key].firstVerified,before[key].firstVerified);assert(again[key].saved>before[key].saved);ok('Reapply advanced date and count without duplicating');
 const p=await open();assert.equal(await p.$eval('.date',x=>x.textContent),'Today');
 assert.equal(await p.$eval('.history',x=>x.textContent),'2nd successful use');
 assert.deepEqual(again[key].previousMoney,before[key].money);
 assert.match(await p.$eval('.previous-saving',e=>e.innerText),/USD\s10\.00/);
 assert.match(await p.$eval('.current-saving',e=>e.innerText),/USD\s10\.00 off/);
 await p.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{value:async()=>{throw Error('denied')}}));await p.click('.copy');
 assert.equal(await p.evaluate(()=>window.getSelection().toString()),'WIN10');ok('Clipboard denial selected the code and date and count rendered');
 await p.focus('#toggle-search');await p.keyboard.press('Enter');await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.id),'toggle-search');ok('Keyboard and Escape restored focus');
 await p.evaluate(()=>chrome.storage.local.set({'coupon:bad:T':{code:'T',store:'bad',saved:1e17},'coupon:bad:Z':null,'coupon:old:LEGACY':{code:'LEGACY',store:'old',saved:1}}));
 await p.waitForSelector('#older-list li',{timeout:4000});assert.equal(await p.$$eval('#list li',els=>els.length),1);ok('Malformed rows ignored and unverified history separated');
 const perf=await p.evaluate(async()=>{
  const entries={};for(let i=0;i<1000;i++){const code='FIX'+i;entries['coupon:qa.example:'+code]={code,store:'qa.example',confirmations:1,saved:100+i}}
  const start=performance.now();await chrome.storage.local.set(entries);
  while(document.querySelectorAll('#list li').length!==1001&&performance.now()-start<10000)await new Promise(r=>setTimeout(r,35));
  return {ms:Math.round(performance.now()-start),rows:document.querySelectorAll('#list li').length};
 });results.scale=perf;assert.equal(perf.rows,1001);ok('1001 verified rows rendered');
 await p.click('#toggle-search');await p.type('#search','FIX999');assert.equal(await p.$eval('#list .code',e=>e.textContent),'FIX999');ok('Search in large collection');
 await require('./close.cjs')(b);await launch('packaged','0.5.10');assert.deepEqual((await read())[key],again[key]);ok('Second restart preserved updated entry');
 const all=await read();
 await reload('previous','0.5.9');assert.deepEqual(await read(),all);
 const oldPopup=await open();assert.match(await oldPopup.$eval('.history',x=>x.textContent),/Worked 2 times/);
 ok('Rollback reopened the collection and retained updated data');
 await reload('packaged','0.5.10');assert.deepEqual(await read(),all);
 ok('Re-upgrade kept the full collection');
 } finally {if(b?.connected)await require('./close.cjs')(b)}
})().catch(e=>{results.error=e.message;save();console.error(e);process.exitCode=1});

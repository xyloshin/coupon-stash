const pup=require('puppeteer-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const browser=process.argv[2],brave=browser==='brave',ext=fs.mkdtempSync(path.resolve('upgrade-ext-')),profile=fs.mkdtempSync(path.resolve('upgrade-qa-'));
const results={browser,tests:[]},save=()=>fs.writeFileSync('quota-'+browser+'.json',JSON.stringify(results,null,2));
const ok=s=>{results.tests.push(s);save();console.log(s)};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let b,w,prevId;
async function launch(folder,version){
 fs.cpSync(folder,ext,{recursive:true});
 b=await pup.launch({headless:true,pipe:true,userDataDir:profile,executablePath:brave?'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser':'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',enableExtensions:brave?true:[ext],args:brave?['--load-extension='+ext,'--disable-extensions-except='+ext,'--no-first-run','--disable-component-update']:[]});
 const t=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'),{timeout:12000});
 w=await t.worker();assert.equal(await w.evaluate(()=>chrome.runtime.getManifest().version),version);
 if(prevId)assert.equal(prevId,t.url());prevId=t.url();
 ok('Loaded '+version+' from the same path');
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
try {
 await launch('packaged','0.5.10');const tab=await earn('WIN10');
 const before=await read();assert.equal(before[key].money.amount,10);
 const p=await open();await p.setOfflineMode(true);await p.reload();await p.waitForSelector('#list li',{timeout:4500});assert.equal(await p.$eval('.code',x=>x.textContent),'WIN10');ok('Existing coupon readable with page offline');await p.close();
 results.quota=await w.evaluate(async()=>{
  const a=chrome.storage.local,limit=a.QUOTA_BYTES,n=await a.getBytesInUse(null);
  await a.set({padding:'z'.repeat(limit-n-64)});
  return {limit,space:limit-await a.getBytesInUse(null)};
 });
 await earn('FULL10');
 const firstQueued=await w.evaluate(async()=> (await chrome.storage.session.get('pending:coupon:qa.example:FULL10'))['pending:coupon:qa.example:FULL10']);
 assert.equal(firstQueued.confirmations,1);
 await earn('FULL10');await earn('FULL10');
 const latestQueued=await w.evaluate(async()=> (await chrome.storage.session.get('pending:coupon:qa.example:FULL10'))['pending:coupon:qa.example:FULL10']);
 assert.equal(latestQueued.confirmations,3);assert.equal(latestQueued.firstVerified,firstQueued.firstVerified);
 assert.notEqual(latestQueued.confirmationId,firstQueued.confirmationId);
 const readSmall=()=>w.evaluate(()=>chrome.storage.local.get(['coupon:qa.example:WIN10','coupon:qa.example:FULL10']));
 assert.deepEqual(await readSmall(),before);ok('Full storage preserved original and prevented extra write');
 const q=await open();results.notice=await q.$eval('#problem',el=>el.innerText);console.log(results.notice);
 results.feedback=await q.evaluate(()=>/error|capacity|space|full storage|quota|storage full|failed to save|unable to save/i.test(document.body.innerText));assert.equal(results.feedback,true);
 await q.waitForSelector('#problem:not([hidden])');ok('Storage failure shown outside full local storage');
 await q.screenshot({path:'storage-'+browser+'.png'});
 await q.click('#retry');await wait(300);
 assert.match(await q.$eval('#why',e=>e.innerText),/Retry failed/);
 assert.equal(await q.$eval('#problem-title',e=>e.innerText),'1 unsaved update');
 assert.deepEqual(await readSmall(),before);
 ok('Failed retry preserved existing history and kept pending record');

 await w.evaluate(()=>chrome.storage.local.remove('padding'));await q.click('#retry');await q.waitForSelector('#problem[hidden]');const recovered=await readSmall();
 assert.deepEqual(recovered['coupon:qa.example:FULL10'],latestQueued);results.recoveredUses=latestQueued.confirmations;
 assert.equal(await w.evaluate(async()=>Object.keys(await chrome.storage.session.get(null)).filter(k=>k.startsWith('pending:')).length),0);
 assert.deepEqual(recovered[key],before[key]);assert.equal(recovered['coupon:qa.example:FULL10'].money.amount,10);ok('Retry without reapplying after freeing space stored the coupon and preserved the first');
}finally{if(b?.connected)await require('./close.cjs')(b)}
})().catch(e=>{results.error=e.message;save();console.error(e);process.exitCode=1});

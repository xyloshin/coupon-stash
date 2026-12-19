// Reproduce the two removal races from the real popup and service worker.
const fs=require('node:fs'),assert=require('node:assert/strict'),pup=require('puppeteer-core'),path=require('node:path');
const ext=path.resolve('packaged'),name=process.argv[2],chrome=name==='chrome';
(async()=>{
 const b=await pup.launch({headless:true,pipe:true,executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
  const t=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'));
  const w=await t.worker();
  const key='coupon:merchant.example:TEST10',pending='pending:'+key;
  const original={code:'TEST10',store:'merchant.example',confirmations:1,saved:Date.now()-9000,confirmationId:'initial'};
  const next={...original,confirmations:2,saved:original.saved+4500,confirmationId:'next'};
  const other={...original,store:'elsewhere.example'};
  const otherKey='coupon:elsewhere.example:TEST10';
  const attempt={origin:'https://merchant.example',time:Date.now(),code:'TEST10',id:'still-checking'};
  await w.evaluate(async args=>{
    await chrome.storage.local.set(args.local);await chrome.storage.session.set(args.session);
  },{local:{[key]:original,[otherKey]:other},session:{[pending]:next,storageProblem:true,'attempt:1:0':attempt}});
  const popup=await b.newPage();await popup.setViewport({width:390,height:600});
  await popup.goto(new URL('popup.html',t.url()).href);
  await popup.waitForSelector('#problem:not([hidden])');
  await popup.click('#toggle-search');await popup.type('#search','merchant.example');
  assert.equal(await popup.$$eval('#list li',a=>a.length),1);
  await popup.click('.forget');
  assert.equal(await popup.$eval('.prompt',el=>el.innerText),'Remove saved and pending copies?');
  assert.match(await popup.$eval('.forget',el=>el.getAttribute('aria-label')),/saved and pending copies of TEST10 from merchant.example/);
  await popup.click('.forget');
  await popup.waitForFunction(()=>document.querySelector('#problem').hidden&&!document.querySelector('#list li'));
  await popup.evaluate(()=>chrome.runtime.sendMessage({type:'retry'}));
  const state=await w.evaluate(async()=>({local:await chrome.storage.local.get(null),session:await chrome.storage.session.get(null)}));
  assert.deepEqual(state.local,{[otherKey]:other});
  assert.equal(state.session[pending],undefined);
  assert.equal(state.session.storageProblem,undefined);
  assert.equal(state.session['attempt:1:0'],undefined);
  fs.writeFileSync('pending-popup-'+name+'.json',JSON.stringify({removed:true,otherIntact:true,warningCleared:true,noResurrection:true}));
  console.log('PASS',name);
 }finally{await require('./close.cjs')(b)}
})().catch(e=>{console.error(e);process.exitCode=1});

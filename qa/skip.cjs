const pup=require('puppeteer-core'), path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const sleep=t=>new Promise(r=>setTimeout(r,t));
const ext=path.resolve('packaged');
(async()=>{
 const b=await pup.launch({headless:true,pipe:true,executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try {
  const p=await b.newPage();await p.setRequestInterception(true);
  p.on('request',r=>r.respond({contentType:'text/html',body:'<form onsubmit="event.preventDefault();document.querySelector(\'#total\').textContent=90"><label>Coupon<input></label><button>Apply</button></form><p id=total>100</p>'}).catch(()=>{}));
  await p.goto('https://repricing.example/cart');await p.type('input','KEEP10');await p.click('button');
  const t=await b.waitForTarget(t=>t.url().endsWith('/background.js'));const w=await t.worker();
  await sleep(1500);
  const ready=b.waitForTarget(t=>t.url().endsWith('/popup.html'),{timeout:7000});
  await w.evaluate(()=>chrome.action.openPopup());
  const popup=await (await ready).asPage();
  await popup.waitForSelector('#empty:not([hidden])',{timeout:4000});
  assert.equal(await popup.$('#review, #keep, #dismiss, #manual'),null);
  assert.equal(await w.evaluate(async()=>chrome.action.getBadgeText({tabId:(await chrome.tabs.query({active:true,currentWindow:true}))[0].id})),'');
  await popup.close();await sleep(1400);
  assert.deepEqual(await w.evaluate(()=>chrome.storage.local.get(null)),{});
  assert.equal(await w.evaluate(async()=>Object.keys(await chrome.storage.session.get(null)).some(k=>k.startsWith('review:'))),false);
  fs.writeFileSync('skip.json',JSON.stringify({noSave:true,noPrompt:true,noBadge:true}));console.log('Price drop delivered no prompt, badge or local save');
 } finally {await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

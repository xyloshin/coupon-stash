// Exercise the packaged build in a disposable profile. Only intercepted example
// stores, fabricated codes, and an in-memory clipboard are used here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const browserName = process.argv[2];
const chromeBrowser = browserName === 'chrome';
const ext = path.resolve('packaged');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const result = {browser: browserName, carts: [], popup: []};

async function testCarts(browser, worker) {
  const cases = ['order', 'line', 'previous', 'late', 'missing', 'string-zero'];
  const jobs = [];
  await worker.evaluate(() => {
    globalThis.cartWrites = [];
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local') cartWrites.push(...Object.keys(changes));
    });
  });
  for (const test of cases) {
    const host = test + '.example', code = 'CHECK5', key = 'coupon:' + host + ':' + code;
    const page = await browser.newPage();
    const before = test === 'previous' ? {
      store:host, code, saved:Date.now()-86400000, confirmationId:'original',
      confirmations:3, money:{amount:7, currency:'USD'}
    } : undefined;
    if (before) await worker.evaluate(async (k,v) => {
      await chrome.storage.local.set({[k]:v});
      cartWrites = cartWrites.filter(x=>x!==k);
    }, key, before);
    let applied = false, reads = 0, baseline = 0;
    await page.setRequestInterception(true);
    page.on('request', req => {
      const route = new URL(req.url()).pathname;
      const respond = (body,contentType='text/html') => req.respond({body,contentType}).catch(()=>{});
      if (route === '/apply') { applied = true; return respond('ok','text/plain'); }
      if (route !== '/cart.js') return respond(
        '<script id="shopify-features" type="application/json">{}</script>' +
        '<form><label>Discount code<input></label><button>Apply</button></form>' +
        '<script>document.forms[0].onsubmit=e=>{e.preventDefault();fetch("/apply",{method:"POST"})}</script>');
      if (applied) reads++; else baseline++;
      const valid = applied && (test === 'missing' || (test === 'late' && reads >= 2));
      const app = {type:'discount_code',title:code,total_allocated_amount:500};
      const line = test === 'line';
      return respond(JSON.stringify({
        currency:'USD',original_total_price:10000,total_price:valid?9500:10000,
        total_discount:test==='missing'?undefined:valid?500:test==='string-zero'?'0':0,
        cart_level_discount_applications:applied&&!line?[app]:[],
        items:[{quantity:1,price:10000,line_level_discount_allocations:
          applied&&line?[{amount:500,discount_application:app}]:[]}],
        discount_codes:applied?[{code,applicable:true}]:[]
      }), 'application/json');
    });
    await page.goto('https://'+host+'/cart');
    await page.type('input',code,{delay:25});
    await sleep(225);
    assert(baseline>0,test);
    await page.click('button');
    jobs.push({page,test,key,before,reads:()=>reads});
  }
  // Observe the entire retry window, including transient writes.
  const started = Date.now();
  const expected = test => test==='late' ? 2 : test==='missing' ? 1 : 10;
  while (jobs.some(x=>x.reads()<expected(x.test)) && Date.now()-started < 40000) await sleep(200);
  await sleep(300);
  for (const {page,test,key,before,reads} of jobs) {
    assert(reads()>=expected(test),test+' post-apply reads '+reads());
    const {record,writes} = await worker.evaluate(async k=>({
      record:(await chrome.storage.local.get(k))[k],writes:cartWrites.filter(x=>x===k).length
    }),key);
    const valid = test==='late'||test==='missing';
    assert.equal(writes,Number(valid),test);
    if (valid) {
      assert.deepEqual(record.money,{amount:5,currency:'USD'});
      assert.equal(record.confirmations,1);
    } else assert.deepEqual(record,before,test);
    result.carts.push({test,reads:reads(),writes,previousPreserved:before?true:undefined});
    await page.close();
  }
}

async function testPopup(browser, worker, url) {
  const rows = {};
  for (const [code,store,day,confirmations] of [
    ['MOSS15','moss.example',13,1],['WELCOME10','moss.example',12,1],
    ['WEEKEND','linen.example',11,1],['EARLY10','moss.example',1,0]
  ]) rows['coupon:'+store+':'+code] = {code,store,saved:new Date(2026,11,day,12).getTime(),confirmations,confirmationId:code};
  const reset = () => worker.evaluate(async data=>{
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    await chrome.storage.local.set(data);
  },rows);
  await reset();
  const p = await browser.newPage();
  const errors = [];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(5000);
  await p.setViewport({width:390,height:600,deviceScaleFactor:2});
  await p.emulateTimezone('Asia/Singapore');
  await p.evaluateOnNewDocument(()=>{
    chrome.tabs.query=async()=>[{id:77}];
    chrome.tabs.sendMessage=async()=> 'moss.example';
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{
      if (window.deny) throw Error('denied');
      window.clip=value;
    }}});
  });
  const open = async()=>{
    await p.goto(url);
    await p.waitForSelector('#list li:nth-child(2) .copy');
  };
  const click = async s=>{await p.click(s);await p.mouse.move(1,1)};
  const labels = ()=>p.$$eval('li .copy',a=>a.map(el=>el.textContent));
  const shot = async name=>{
    const height=await p.evaluate(()=>Math.ceil(document.body.getBoundingClientRect().height));
    await p.screenshot({path:browserName+'-'+name+'.png',clip:{x:0,y:0,width:390,height:Math.min(height,600)}});
  };
  const first='#list li:first-child .copy', second='#list li:nth-child(2) .copy';
  await open();
  await click(first);await click(second);
  assert.deepEqual(await labels(),['Copy','Copied','Copy']);
  assert.equal(await p.evaluate(()=>window.clip),'WELCOME10');
  await shot('copy');
  await p.evaluate(()=>window.deny=true);
  await click(first);await click(second);
  assert.deepEqual(await labels(),['Copy','Selected','Copy']);
  assert.equal(await p.evaluate(()=>getSelection().toString()),'WELCOME10');
  assert.equal(await p.$$('.copy-hint:not([hidden])').then(a=>a.length),1);
  await shot('selection');
  await click('summary');await p.evaluate(()=>window.deny=false);
  await click('#older-list .copy');
  assert.deepEqual(await labels(),['Copy','Copy','Copied']);
  assert.equal(await p.evaluate(()=>getSelection().toString()),'');
  assert.equal(await p.$$('.copy-hint:not([hidden])').then(a=>a.length),0);
  result.popup.push('Repeated copy, denial, fallback, and earlier rows share one current result');

  await open();
  await p.evaluate(()=>{
    const write=navigator.clipboard.writeText;
    navigator.clipboard.writeText=v=>v==='MOSS15'?new Promise((_,reject)=>window.rejectOld=reject):write(v);
  });
  await click(first);await click(second);
  await p.evaluate(()=>window.rejectOld(Error('late denial')));
  assert.deepEqual(await labels(),['Copy','Copied','Copy']);
  assert.equal(await p.evaluate(()=>getSelection().toString()),'');
  result.popup.push('Late clipboard denial cannot override the next click');

  const filter=()=>p.evaluate(()=>[document.querySelector('#search').value,document.querySelectorAll('#list li').length]);
  await click('#toggle-search');await p.type('#search','weekend');
  assert.deepEqual(await filter(),['weekend',0]);
  await click('#all');assert.deepEqual(await filter(),['weekend',1]);
  await shot('scope');
  await click('#store');assert.deepEqual(await filter(),['weekend',0]);
  await p.keyboard.press('Escape');
  assert.deepEqual(await filter(),['',2]);
  assert(await p.$eval('#search-box',el=>el.hidden));
  assert.equal(await p.evaluate(()=>document.activeElement.id),'toggle-search');
  result.popup.push('Query survives both directions and Escape clears it from the tabs');

  await click('#toggle-search');await p.type('#search','10');
  assert.deepEqual(await filter(),['10',1]);
  assert(await p.$eval('#earlier',e=>e.open));
  await click('#toggle-search');assert(!await p.$eval('#earlier',e=>e.open));
  await click('summary');
  await click('#toggle-search');await p.type('#search','early');
  assert.deepEqual(await filter(),['early',0]);
  assert(await p.$eval('#earlier',e=>e.open));
  await shot('earlier');
  await p.keyboard.press('Escape');assert(await p.$eval('#earlier',e=>e.open));
  result.popup.push('Mixed and earlier-only matches expand, prior disclosure state restored');

  await open();await click('#edit');
  await p.evaluate(()=>{
    const send=chrome.runtime.sendMessage.bind(chrome.runtime);
    window.refuse=true;
    chrome.runtime.sendMessage=msg=>window.refuse?Promise.resolve(false):send(msg);
  });
  const rm='#list li:first-child .forget';
  const enter=()=>p.keyboard.press('Enter');
  await p.focus(rm);await enter();await enter();
  await p.waitForSelector('.remove-error:not([hidden])');
  assert.deepEqual(await p.$eval(rm,e=>[e.innerText,e.getAttribute('aria-label'),e===document.activeElement]),
    ['Remove','Remove MOSS15 from moss.example',true]);
  assert.match(await p.$eval('#announce',e=>e.innerText),/Could not remove MOSS15/);
  await shot('refusal');
  await p.evaluate(()=>window.refuse=false);await enter();
  assert.deepEqual(await p.$eval(rm,e=>[e.innerText,e.parentElement.querySelector('.prompt').innerText,e.dataset.ready]),['Remove','Remove saved code?','yes']);
  assert.deepEqual(await filter(),['',2]);
  await enter();
  await p.waitForFunction(()=>document.querySelectorAll('#list li').length===1&&document.activeElement.id==='toggle-search');
  assert.equal(await p.$eval('#list .code',e=>e.innerText),'WELCOME10');
  result.popup.push('Refusal restores an accurate focused action, retry confirms again, success restores focus');

  await click('#toggle-search');await p.type('#search','welcome');
  await click(rm);await click(rm);
  await p.waitForFunction(()=>document.activeElement.id==='search'&&!document.querySelector('#list li'));
  assert.deepEqual(await filter(),['welcome',0]);
  assert.deepEqual(await worker.evaluate(async()=>Object.keys(await chrome.storage.local.get(null)).sort()),
    ['coupon:linen.example:WEEKEND','coupon:moss.example:EARLY10']);
  result.popup.push('Last filtered removal retains search, other stores and earlier entries');
  assert.deepEqual(errors,[]);
}
(async()=>{
  const b=await puppeteer.launch({headless:true,pipe:true,
    executablePath:chromeBrowser?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    enableExtensions:chromeBrowser?[ext]:true,args:chromeBrowser?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
  try {
    const target=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'));
    const w=await target.worker();
    result.version=await w.evaluate(()=>chrome.runtime.getManifest().version);
    await testPopup(b,w,new URL('popup.html',target.url()).href);
    console.log(browserName,'popup tests passed');
    await testCarts(b,w);
    console.log(browserName,'cart tests passed');
    fs.writeFileSync('pre-ship-'+browserName+'.json',JSON.stringify(result,null,2));
  } finally { await require('./close.cjs')(b); }
})().catch(e=>{console.error(e);process.exitCode=1});

const puppeteer = require('puppeteer-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const wait = ms => new Promise(r => setTimeout(r, ms));
const ext = process.argv[2];
(async () => {
  const browser = await puppeteer.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',headless:true,pipe:true,enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext,'--disable-component-update','--no-first-run']});
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    let discount='1800', initial='', mixed=false, api=true, active=false, missingAPI=false;
    const row = 'coupon:health.example:QA10';
    page.on('request', r => {
      if (r.url().includes('wc/store')) {
        const coupons = active ? [{code:'qa10',totals:{total_discount:discount,total_discount_tax:'0',currency_code:'USD',currency_minor_unit:2}}] : [];
        return r.respond({status:missingAPI?503:200,contentType:'application/json',body:JSON.stringify({coupons})});
      }
      const markers = api ? '<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/">' : '';
      return r.respond({contentType:'text/html',body:markers+'<form onsubmit="event.preventDefault()"><label>Discount code '+(mixed?'or gift card':'')+'<input></label><button>Apply</button></form><p role="alert">'+initial+'</p><p id="total">100.00</p><aside></aside>'});
    });
    const visit=()=>page.goto('https://health.example/cart');
    await visit();
    const worker=await (await browser.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
    const read=()=>worker.evaluate(async k=>(await chrome.storage.local.get(k))[k],row);
    const act=async()=>{await visit();await page.type('input','QA10');if(api)await wait(150);await page.click('button');};
    const message=(msg,price='100.00')=>page.evaluate((m,p)=>{document.querySelector('[role=alert]').textContent=m;document.querySelector('#total').textContent=p;},msg,price);
    const tests=[];
    async function check(name,run){await run();tests.push(name);console.log('PASS',name);}
    await check('A success label alone with no comparable total is skipped',async()=>{await page.goto('https://health.example/cart');await page.$eval('#total',e=>e.remove());await page.type('input','QA10');await page.click('button');await page.$eval('[role=alert]',e=>e.textContent='QA10 applied');await wait(1500);assert.equal(await read(),undefined);});
    await check('A real checkout confirmation records a date and first success',async()=>{active=false;await act();active=true;await message('QA10 applied','90.00');await wait(1550);const v=await read();assert.equal(v.confirmations,1);assert.ok(v.saved>0 && v.firstVerified===v.saved);});
    await check('A competing coupon confirmation and simultaneous repricing cannot confirm this code',async()=>{
      await act();await message('Discount applied','80.00');await page.$eval('aside',el=>el.textContent='Coupon code OTHER applied');
      await wait(1500);assert.equal((await read()).confirmations,1);
    });
    const first = await read();
    await check('Reusing the code advances the date and count',async()=>{active=false;await act();active=true;await message('Discount code QA10 applied','90.00');await wait(1550);const v=await read();assert.equal(v.confirmations,2);assert.equal(v.firstVerified,first.saved);assert.ok(v.saved>first.saved);});
    const verified=await read();
    for(const msg of ['Minimum spend not met for QA10','QA10 is not valid for these items','QA10 is invalid','QA10 was not found','QA10 has been discontinued','QA10 is no longer active','QA10 cannot be applied because it does not exist','QA100 has expired','Your discount has expired','QA10 has expired for this cart only','Checkout service unavailable']) {
      await check('Preserves history on '+msg,async()=>{await act();await message(msg);await wait(1550);assert.deepEqual(await read(),verified);});
    }
    await check('An expiry notice visible before submission cannot retire the code',async()=>{initial='Coupon QA10 has expired.';await act();await wait(1500);assert.deepEqual(await read(),verified);initial='';});
    await check('A passing expiry message cannot delete the code',async()=>{await act();await message('QA10 has expired');await wait(350);await message('Checking cart');await wait(1400);assert.deepEqual(await read(),verified);});
    await check('An ambiguous tender rejection preserves the code',async()=>{mixed=true;await act();await message('QA10 has expired');await wait(1500);assert.deepEqual(await read(),verified);mixed=false;});
    await check('An expired code is removed only from its store',async()=>{
      await worker.evaluate(async v=>chrome.storage.local.set({'coupon:other.example:QA10':{...v,store:'other.example'}}),verified);
      active=false;await act();await message('Coupon "QA10" has expired.');await wait(2600);assert.equal(await read(),undefined);
      assert.ok(await worker.evaluate(async()=>Object.values(await chrome.storage.local.get(null)).some(x=>x.store==='other.example')));
    });
    await check('A retired code can return after a merchant reactivates it',async()=>{active=false;await act();active=true;await message('You saved 10% with QA10','90.00');await wait(1550);assert.equal((await read()).confirmations,1);});
    await check('An existing allocation cannot count as a new success',async()=>{api=true;active=true;await act();await wait(1600);assert.equal((await read()).confirmations,1);});
    await check('A storefront expiry contradicted by its cart cannot remove the code',async()=>{await act();await message('Coupon QA10 has expired.');await wait(2100);assert.equal((await read()).confirmations,1);});
    await check('An unavailable cart cannot substantiate a removal',async()=>{active=false;missingAPI=true;await act();await message('Coupon QA10 does not exist!');await wait(2100);assert.equal((await read()).confirmations,1);missingAPI=false;});
    await check('An allocated monetary saving is recorded for the exact coupon',async()=>{discount='725';await act();active=true;await message('Discount applied');await wait(2200);const v=await read();assert.deepEqual(v.money,{amount:7.25,currency:'USD'});assert.equal(v.confirmations,2);});
    await check('The popup shows the date, saving and count and separates unverified history',async()=>{
      await worker.evaluate(async()=>chrome.storage.local.set({'coupon:health.example:OLD':{store:'health.example',code:'OLD',saved:Date.now()}}));
      const opening=browser.waitForTarget(t=>t.url().endsWith('/popup.html'));await worker.evaluate(()=>chrome.action.openPopup());
      const popup=await (await opening).asPage();await popup.waitForSelector('#list .date');
      assert.equal(await popup.$eval('#list .date',e=>e.dateTime),new Date((await read()).saved).toISOString());
      assert.match(await popup.$eval('#list .current-saving',e=>e.innerText),/USD\s*7\.25/);
      assert.equal(await popup.$eval('#list .history',e=>e.innerText),'2nd successful use');
      assert.match(await popup.$eval('#list .previous-saving',e=>e.innerText),/Previous saving · USD\s*18\.00/);
      assert.equal(await popup.$eval('#earlier',e=>e.open),false);await popup.click('#earlier summary');
      assert.match(await popup.$eval('#older-list',e=>e.innerText),/OLD[\s\S]+Previously saved/);
      await popup.screenshot({path:'history.png'});await popup.close();await page.bringToFront();
    });
    await check('A nonexistence error is not proof of expiry',async()=>{active=false;await act();await message('Coupon code "QA10" does not exist!');await wait(2200);assert.equal((await read()).confirmations,2);});
    fs.writeFileSync('health.json',JSON.stringify(tests,null,2));
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

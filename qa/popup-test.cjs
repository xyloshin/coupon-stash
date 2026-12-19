const puppeteer = require('puppeteer-core');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const ext = path.resolve(process.argv[2] || 'extension');
  const browser = await puppeteer.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',headless:true,pipe:true,enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext,'--no-first-run','--disable-component-update']});
  try {
    const tab = await browser.newPage();
    await tab.setRequestInterception(true);
    let applied=false;
    tab.on('request', r => r.url().includes('/wc/store/') ? r.respond({contentType:'application/json',body:JSON.stringify({coupons:applied?[{code:'POCKET-DEMO',totals:{total_discount:'1000',total_discount_tax:'0',currency_code:'USD',currency_minor_unit:2}}]:[]})}) : r.respond({status:200,contentType:'text/html',body:'<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/"><div id="total">100.00</div><form onsubmit="event.preventDefault(); total.textContent=90; result.textContent=discount.value+\' applied successfully\'"><input name="discount" placeholder="Discount code"><button>Apply</button></form><p id="result" role="status"></p>'}));
    const visit = async url => {await tab.bringToFront(); await tab.goto(url);};
    await visit('https://127.0.0.1/checkout');
    await tab.type('input','POCKET-DEMO');await new Promise(r=>setTimeout(r,150));await tab.click('button');applied=true;
    const target = await browser.waitForTarget(t=>t.type()==='service_worker' && t.url().endsWith('/background.js'));
    const worker = await target.worker();
    const url = new URL('popup.html',target.url()).href;
    await worker.evaluate(async () => {
      for(let i=0;i<40;i++){
        const data=await chrome.storage.local.get(null);
        if(data['coupon:127.0.0.1:POCKET-DEMO']) {
          await chrome.storage.local.set({'coupon:127.0.0.1:POCKET-DEMO':{...data['coupon:127.0.0.1:POCKET-DEMO'],saved:new Date(2026,11,7,12).getTime()},'coupon:second.example:OTHER10':{store:'second.example',code:'OTHER10',confirmations:1,saved:Date.now()}});
          return;
        }
        await new Promise(r=>setTimeout(r,100));
      }
      throw Error('Capture did not persist');
    });
    async function open() {
      const ready=browser.waitForTarget(t=>t.url()===url,{timeout:6000});
      await worker.evaluate(()=>chrome.action.openPopup());
      const pt=await ready;
      const pop=await pt.asPage();
      await pop.waitForFunction(()=>document.querySelectorAll('#list li').length || document.querySelector('#empty')?.hidden===false);
      return pop;
    }
    let pop=await open();
    const codes=()=>pop.$$eval('.code',els=>els.map(el=>el.textContent));
    assert.deepEqual(await codes(),['POCKET-DEMO']);
    assert.equal(await pop.$eval('#store',el=>el.getAttribute('aria-pressed')),'true');
    await pop.screenshot({path:'popup.png',clip:{x:0,y:0,width:390,height:await pop.$eval('body',el=>el.offsetHeight)}});
    await pop.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{value:async text=>{window.testCopied=text;}}));
    await pop.click('.copy');await pop.waitForFunction(()=>window.testCopied==='POCKET-DEMO' && document.querySelector('.copy').textContent==='Copied');
    await pop.click('#all');assert.deepEqual(await codes(),['OTHER10','POCKET-DEMO']);
    await pop.click('#toggle-search');await pop.type('#search','second');assert.deepEqual(await codes(),['OTHER10']);
    await pop.type('#search','xxx');assert.deepEqual(await codes(),[]);
    await pop.keyboard.press('Escape');assert.equal(await pop.$eval('#search-box',el=>el.hidden),true);
    await pop.close();await visit('https://unmatched.example/');
    pop=await open();
    assert.deepEqual(await codes(),[]);assert.match(await pop.$eval('#empty',el=>el.textContent),/unmatched.example/);
    await pop.click('#all');assert.equal((await codes()).length,2);await pop.close();
    await visit('about:blank');pop=await open();
    assert.equal(await pop.$eval('#store',el=>el.disabled),true);assert.equal((await codes()).length,2);
    console.log('PASS actual Brave action popup: checkout capture, exact hostname, other store excluded, Copy payload and feedback (clipboard stub), All codes, search, Escape, unmatched hostname, inaccessible tab fallback.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

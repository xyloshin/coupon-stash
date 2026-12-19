const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const [extension, browserName, mode = 'candidate'] = process.argv.slice(2);
const baseline = mode === 'baseline';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const cartId = '01234567-89ab-4def-a012-3456789abcde';
const cases = baseline ? ['expired'] : [
  'native-rejection','legacy-expired','no-native-request','minimum','suffix','stale-native','changed-total','edited',
  'allocated-native','mixed-native','http-failure','wrong-native','undisplayed','stale-cleared','generic-alert',
  'expired', 'invalid', 'still-allocated', 'already-present', 'stale', 'hidden', 'reversed',
  'wrong-code', 'wrong-cart', 'currency', 'unavailable', 'mixed', 'gift',
  'does-not-exist', 'other-field', 'named-alert', 'ghost-removal'
];
async function run() {
  const isChrome = browserName === 'chrome';
  const ext = path.resolve(extension);
  const browser = await puppeteer.launch({
    executablePath: isChrome ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' :
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    headless: true, pipe: true, enableExtensions: isChrome ? [ext] : true,
    args: isChrome ? [] : ['--load-extension='+ext, '--disable-extensions-except='+ext]
  });
  const out = [];
  try {
    const worker = await (await browser.waitForTarget(t => t.url().endsWith('/background.js'))).worker();
    const version = await worker.evaluate(() => chrome.runtime.getManifest().version);
    await worker.evaluate(() => {
      globalThis.trace = [];
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local') for (const [key,change] of Object.entries(changes)) {
          if (key.startsWith('coupon:')) trace.push({key, op: change.newValue ? 'write':'delete', original:change.oldValue?.confirmationId, at:Date.now()});
        }
      });
    });
    for (const [index, name] of cases.entries()) {
      const page = await browser.newPage();
      const host = 'cart-'+index+'.example';
      const code = 'FRESH.'+index;
      const key = 'coupon:'+host+':'+code;
      const url = 'https://'+host+'/cart.php';
      let phase = 'earning', submitted = false, deadline = 0, reads = [];
      const expiredMessage = 'Coupon code '+code+' has expired';
      const native = index < cases.indexOf('expired');
      const declined = 'The coupon code '+code.toLowerCase()+' you entered is not valid.';
      const notice = {'legacy-expired':expiredMessage,minimum:'The coupon code '+code+' requires a minimum spend of $120.',
        suffix:declined+' For this customer group only.', 'wrong-native':declined.replace(' you','0 you')}[name] || declined;
      const applyPath = name==='no-native-request'?'/other-apply':'/remote/v1/apply-code';
      await page.setRequestInterception(true);
      page.on('request', async r => {
        const u = new URL(r.url());
        const respond = (body, contentType='text/html', status=200) =>
          r.respond({body, status, contentType}).catch(()=>{});
        if (u.origin !== 'https://'+host) return respond('', 'text/plain',404);
        if (u.pathname === applyPath && r.method() === 'POST') {
          if (r.postData() !== code) return respond('{}','application/json',400);
          submitted = true;
          if (phase === 'earning') {
            deadline = Date.now()+750;
            return respond(JSON.stringify({status:'success'}),'application/json');
          }
          if (Date.now() <= deadline) return respond('{}','application/json',409);
          const reason = {'invalid':'Coupon code '+code+' is invalid',
            'does-not-exist':'Coupon code '+code+' does not exist',
            'wrong-code':'Coupon code '+code+'0 has expired'}[name] || expiredMessage;
          return respond(JSON.stringify({status:'failed',message:native?notice:reason}),'application/json',name==='http-failure'?500:200);
        }
        if (u.pathname === '/api/storefront/carts') {
          const duringRetry = phase === 'retry';
          const positive = !duringRetry && submitted || duringRetry && (
            name==='already-present' || submitted && ['still-allocated','allocated-native'].includes(name));
          const cart = {currency:{code:duringRetry && submitted && name==='currency'?'CAD':'USD'},
            id:duringRetry && submitted && name==='wrong-cart'?cartId.replace('abcde','abcdf'):cartId,
            coupons:positive?[{code,discountedAmount:10}]:[],cartAmount:positive?90:duringRetry&&submitted&&name==="changed-total"?105:100};
          const status = duringRetry && submitted && name==='unavailable' ? 503 : 200;
          reads.push({phase,submitted,allocated:positive,status});
          return respond(JSON.stringify([cart]),'application/json',status);
        }
        if (u.pathname!=='/cart.php') return respond('', 'text/plain',404);
        const retry = phase === 'retry';
        const label = !retry?'Discount code':['mixed','mixed-native'].includes(name)?'Discount code or gift card':
          name==='gift'?'Gift card':'Discount code';
        const fieldName = retry && name==='other-field'?'promotion':'couponcode';
        const alert = retry && ['named-alert','generic-alert'].includes(name)?'role="alert"':native?'class="swal2-content"':'class="modal-content"';
        return respond('<section data-cart><div data-cart-content></div><div data-cart-totals></div></section>'+
          '<form method="post" class="coupon-form"><label>'+label+' <input name="'+fieldName+'"></label><button>Apply</button></form>'+
          '<div '+(native?'class="swal2-modal swal2-show"':'id="alert-modal"')+'><div '+alert+' id="message" '+(retry && ['hidden','undisplayed'].includes(name)?'hidden':'')+'>'+
          (retry && name==='stale'?expiredMessage:retry&&name==='stale-native'?declined:'')+'</div></div>'+
          '<script>document.forms[0].onsubmit=async e=>{e.preventDefault();const data=await (await fetch("'+applyPath+'",{method:"POST",body:document.querySelector("input").value})).json();document.querySelector("#message").textContent=data.message||"";'+
          (retry && name==='edited'?'document.querySelector("input").value="NEW";':retry && ['reversed','stale-cleared'].includes(name)?'setTimeout(()=>document.querySelector("#message").textContent="",260);':'')+
          '};</script>');
      });
      async function apply() {
        await page.goto(url);
        await page.type('input', code,{delay:22});
        await sleep(150);
        const response = page.waitForResponse(r=>r.url().endsWith(applyPath));
        await page.click('button');
        assert.equal((await response).status(),phase==='retry'&&name==='http-failure'?500:200);
      }
      const record = () => worker.evaluate(async k=>(await chrome.storage.local.get(k))[k]||null,key);
      if (name!=='ghost-removal') {
        await apply();
        for (let i=0;i<30 && !await record();i++) await sleep(125);
      } else deadline = Date.now()-1;
      const earned = await record();
      if (name!=='ghost-removal') {
        assert(earned?.firstVerified && earned?.saved && earned?.confirmations===1 && earned?.money?.amount===10,
          'Pre-expiry record absent or wrong: '+name);
      } else assert.equal(earned,null);
      await sleep(Math.max(0,deadline+50-Date.now()));
      phase='retry';submitted=false;
      await apply();
      const afterRetryAt = Date.now();
      await sleep(2700);
      const remaining = await record();
      const events = await worker.evaluate(k=>trace.filter(e=>e.key===k),key);
      const removed = events.filter(e=>e.op==='delete').length;
      const wantRemoval = ['expired','named-alert','legacy-expired'].includes(name) && !baseline;
      const ok = wantRemoval ? removed===1 && remaining===null && events.find(e=>e.op==='delete').original===earned.confirmationId :
        removed===0 && JSON.stringify(remaining)===JSON.stringify(earned);
      out.push({version,browser:browserName,name,fixture:'simulated BigCommerce Cornerstone',deadline,
        afterRetryAt,firstVerified:earned?.firstVerified,saved:earned?.saved,money:earned?.money,
        wasRemoved:removed===1,remaining:!!remaining,events,reads,ok});
      fs.writeFileSync(path.join(__dirname,'expiry-'+mode+'-'+browserName+'.json'),JSON.stringify(out,null,2));
      console.log(ok?'PASS':'FAIL',version,name,'deletions',removed);
      await page.close();
    }
    assert(out.every(r=>r.ok),'Unexpected results');
  } finally {await require('./close.cjs')(browser);}
}
run().catch(e=>{console.error(e);process.exitCode=1;});

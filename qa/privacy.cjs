// Intercept every page request. Only fictional storefronts and test values are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const puppeteer = require('puppeteer-core');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const channel = process.argv[2], ext = fs.realpathSync('packaged');
assert(['chrome', 'brave'].includes(channel));
const brave = channel === 'brave';
const mixed = 'Discount code or gift card';
const cases = [
  ['http', 'Coupon code', '', 'TEST-HTTP-12'],
  ['password', 'Coupon code', 'type="password"', 'TEST-SECRET-13'],
  ['otp', 'Coupon code', 'autocomplete="one-time-code"', '735228'],
  ['payment', 'Coupon code', 'autocomplete="cc-number"', 'TEST-CARD-15'],
  ['gift', 'Gift card', '', 'TEST-ONLY-16'],
  ['mixed-gift', mixed, '', 'TEST-TENDER-17'],
  ['mixed-rejected', mixed, '', 'TEST-REJECT-18'],
  ['mixed-coupon', mixed, '', 'TEST-WELCOME-19'],
  ['coupon', 'Coupon code', '', 'TEST-SAVE-20']
];

function cart(platform, code, credited, tender) {
  const items = [{id:111, quantity:1}], amount = credited ? 500 : 0;
  if (platform === 'woo') {
    const totals = {currency_code:'USD', currency_minor_unit:2,
      total_discount:String(amount), total_discount_tax:'0'};
    return {items, totals, coupons:credited ? [{code, totals}] : [],
      gift_cards:tender ? [{code, amount:500}] : []};
  }
  return {items, currency:'USD', token:'fake-cart?key=TEST-RAW-TOKEN',
    original_total_price:10000, total_price:10000 - amount, total_discount:amount,
    gift_cards:tender ? [{code, amount:500}] : [],
    cart_level_discount_applications:credited ?
      [{type:'discount_code', title:code, total_allocated_amount:amount}] : []};
}

async function check(browser, worker, platform, [name, label, attrs, sample]) {
  const code = name === 'otp' ? sample : platform.toUpperCase() + '-' + sample;
  const host = platform + '-' + name + '.example';
  const origin = (name === 'http' ? 'http://' : 'https://') + host;
  const woo = platform === 'woo', route = woo ? '/wp-json/wc/store/v1/cart' : '/cart.js';
  const markers = woo ? '<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/">' :
    '<script id="shopify-features"></script>';
  const html = markers + '<form><label>' + label + '<input ' + attrs +
    '></label><button type="button">Apply</button></form>';
  const wanted = name === 'coupon' || name === 'mixed-coupon';
  const blocked = !wanted && label !== mixed;
  const page = await browser.newPage();
  let applied = false, initial = 0, followup = 0, unexpected = 0;
  await page.setRequestInterception(true);
  page.on('request', r => {
    const respond = (body, contentType) => r.respond({body, contentType}).catch(() => {});
    if (r.method() === 'GET' && !JSON.stringify([r.url(), r.headers(), r.postData()]).includes(code)) {
      if (r.url() === origin + '/cart' && r.isNavigationRequest()) return respond(html, 'text/html');
      if (r.url() === origin + '/favicon.ico') return respond('', 'text/plain');
      if (r.url() === origin + route && !r.headers().referer) {
        if (applied) followup++; else initial++;
        const credit = applied && (wanted || name === 'http');
        return respond(JSON.stringify(cart(platform, code, credit, applied && name === 'mixed-gift')), 'application/json');
      }
    }
    unexpected++;
    return r.abort().catch(() => {});
  });
  // Watch keys and old/new values, including writes cleared before the final read.
  await worker.evaluate(({code, host, wanted, protect}) => {
    const audit = globalThis.audit = {leak:false, writes:0, saves:0};
    const key = 'coupon:' + host + ':' + code;
    const inspect = (data, area) => {
      const text = JSON.stringify(data, (_, v) => typeof v === 'number' ? null : v).toUpperCase();
      if (text.includes('TEST-RAW-TOKEN') || (text.includes(code) &&
          (!wanted || area === 'sync' || (area === 'session' && protect)))) audit.leak = true;
    };
    globalThis.inspectPrivacy = inspect;
    globalThis.listener = (changes, area) => {
      inspect(changes, area);
      // A previous tab's cleanup can still emit removals while this tab opens.
      audit.writes += Object.values(changes).filter(change => 'newValue' in change).length;
      if (area === 'local' && changes[key]?.newValue) audit.saves++;
    };
    chrome.storage.onChanged.addListener(globalThis.listener);
  }, {code, host, wanted, protect:label === mixed});
  await page.goto(origin + '/cart');
  assert.equal(page.url(), origin + '/cart');
  await page.type('input', code);
  await wait(200);
  applied = true;
  await page.click('button');
  await wait(blocked ? 350 : 1300);
  const audit = await worker.evaluate(async key => {
    for (const area of ['local','session','sync']) {
      globalThis.inspectPrivacy(await chrome.storage[area].get(null), area);
    }
    const row = (await chrome.storage.local.get(key))[key];
    chrome.storage.onChanged.removeListener(globalThis.listener);
    return {...globalThis.audit, saved:!!row, amount:row?.money?.amount};
  }, 'coupon:' + host + ':' + code);
  await page.close();
  const result = {platform, name, initial, followup, unexpected, ...audit};
  result.pass = !audit.leak && unexpected === 0 && audit.saved === wanted &&
    audit.saves === Number(wanted) && (!wanted || audit.amount === 5) &&
    (blocked ? initial + followup === 0 && audit.writes === 0 : initial > 0 && (!wanted || followup > 0));
  return result;
}

(async () => {
  const browser = await puppeteer.launch({headless:true, pipe:true,
    executablePath:brave ? '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' :
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    enableExtensions:brave ? true : [ext],
    args:['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND',
      ...(brave ? ['--load-extension=' + ext, '--disable-extensions-except=' + ext] : [])]});
  try {
    const worker = await (await browser.waitForTarget(t => t.url().endsWith('/background.js'))).worker();
    const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
    assert.equal(manifest.incognito, 'not_allowed');
    assert.deepEqual(manifest.content_scripts.map(s => s.matches), [['https://*/*']]);
    const rows = [];
    for (const platform of ['shopify','woo']) {
      for (const example of cases) rows.push(await check(browser, worker, platform, example));
    }
    fs.writeFileSync('privacy-' + channel + '.json', JSON.stringify({
      browser:channel, version:manifest.version, incognito:manifest.incognito, rows
    }, null, 2));
    assert.deepEqual(rows.filter(row => !row.pass), []);
    console.log(channel, rows.length, 'privacy checks passed');
  } finally { await require('./close.cjs')(browser); }
})().catch(err => { console.error(err); process.exitCode = 1; });

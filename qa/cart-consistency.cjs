// Exercise complete checkout attempts, including stale records and transient writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const wait = ms => new Promise(r => setTimeout(r, ms));
const channel = process.argv[2];
assert(['chrome','brave'].includes(channel));
const ext = path.resolve('packaged');
const code = 'POCKET5';
const scenarios = [
  ['shop-flat'], ['shop-missing-flat'], ['shop-too-small'], ['shop-overflow'],
  ['shop-late',5], ['shop-price-only',5], ['shop-free',5],
  ['woo-zero'], ['woo-too-small'], ['woo-duplicate'], ['woo-currency'],
  ['woo-scale'], ['woo-stacked'], ['woo-rounded',5.01], ['woo-plain',5],
  ['woo-late',5], ['woo-rest',5], ['woo-extra-query']
];
function cart(name, reads) {
  const active = reads > 0, late = name.endsWith('-late') && reads === 1;
  if (name.startsWith('shop-')) {
    const original = name==='shop-free'?500:10000;
    const reduction = !active || late || name.endsWith('-flat') ? 0 : name==='shop-too-small'?200:500;
    const allocation = name==='shop-overflow' ? Number.MAX_SAFE_INTEGER + 1 : 500;
    return {currency:'USD', items:[{quantity:1, price:original}],
      original_total_price:original, total_price:original-reduction,
      total_discount:['shop-missing-flat','shop-price-only'].includes(name)?undefined:active?500:0,
      cart_level_discount_applications:active?[{type:'discount_code',title:code,total_allocated_amount:allocation}]:[]};
  }
  const usd = {currency_code:'USD', currency_minor_unit:2};
  const coupon = {code,totals:{...usd,total_discount:'500',total_discount_tax:name==='woo-rounded'?'1':'0'}};
  const coupons = active?[coupon]:[];
  if(active && ['woo-duplicate','woo-stacked'].includes(name))
    coupons.push({...coupon,code:name==='woo-duplicate'?code.toLowerCase():'OTHER'});
  const totals = {...usd,total_discount:!active || late || name==='woo-zero'?'0':name==='woo-too-small'?'100':'500',
    total_discount_tax:'0'};
  if(active && name==='woo-currency') totals.currency_code='EUR';
  if(active && name==='woo-scale') totals.currency_minor_unit=3;
  return {coupons,totals:name==='woo-plain'?undefined:totals};
}
(async()=>{
  const chrome=channel==='chrome';
  const b=await puppeteer.launch({headless:true,pipe:true,
    executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
  try {
    const w=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
    const jobs=scenarios.map(([name,amount])=>{
      const store=name+'.example',key='coupon:'+store+':'+code;
      const before={code,store,saved:Date.now()-86400000,confirmations:3,confirmationId:'prior',money:{currency:'USD',amount:7}};
      return {name,store,key,amount,before,initial:0,posted:0,reads:0,unexpected:0};
    });
    await w.evaluate(async rows=>{
      await chrome.storage.local.set(Object.fromEntries(rows.map(j=>[j.key,j.before])));
      globalThis.changed=[];
      chrome.storage.onChanged.addListener((items,area)=>{if(area==='local')changed.push(...Object.keys(items))});
    },jobs);
    for (const j of jobs) {
      const p=await b.newPage(), shop=j.name.startsWith('shop-');
      const origin='https://'+j.store;
      const href=j.name==='woo-rest'?'/?rest_route=/':j.name==='woo-extra-query'?'/wp-json/?add-to-cart=42':'/wp-json/';
      const markers=shop?'<script id="shopify-features" type="application/json">{}</script>':
        '<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="'+href+'">';
      await p.setRequestInterception(true);
      p.on('request',r=>{
        const url=new URL(r.url());
        const reply=(body,contentType='text/html')=>r.respond({body,contentType}).catch(()=>{});
        if(url.origin===origin && url.pathname==='/apply' && r.method()==='POST'){j.posted++;return reply('ok','text/plain')}
        if(url.origin===origin && r.method()==='GET'){
          if(url.pathname==='/cart')return reply(markers+'<form><label>Coupon code<input></label><button>Apply</button></form><script>document.forms[0].onsubmit=e=>{e.preventDefault();fetch("/apply",{method:"POST"})}</script>');
          if(url.pathname==='/favicon.ico')return reply('');
          const rest=j.name==='woo-rest' && url.pathname==='/' && url.searchParams.get('rest_route')==='/wc/store/v1/cart' && [...url.searchParams].length===1;
          if(rest || (!url.search && url.pathname===(shop?'/cart.js':'/wp-json/wc/store/v1/cart'))){
            if(j.posted)j.reads++;else j.initial++;
            return reply(JSON.stringify(cart(j.name,j.reads)),'application/json');
          }
        }
        j.unexpected++;return r.abort().catch(()=>{});
      });
      await p.goto(origin+'/cart');await p.type('input',code,{delay:25});await wait(245);await p.click('button');
    }
    const start=Date.now();
    while(jobs.some(j=>j.name!=='woo-extra-query' && j.reads<(j.amount?(j.name.endsWith('-late')?2:1):10))&&Date.now()-start<24000)await wait(200);
    await wait(350);
    const {saved,writes}=await w.evaluate(async()=>({saved:await chrome.storage.local.get(null),writes:changed}));
    const rows=jobs.map(j=>{
      const item=saved[j.key], count=writes.filter(k=>k===j.key).length;
      const unchanged=require('node:util').isDeepStrictEqual(item,j.before);
      const valid=j.amount?count===1 && item?.money?.currency==='USD' && item.money.amount===j.amount &&
        item.confirmations===4 && item.store===j.store && item.code===code && item.saved>j.before.saved:count===0&&unchanged;
      const evidence=j.name==='woo-extra-query'?j.initial+j.reads===0:j.initial>0 && j.reads>=(j.name.endsWith('-late')?2:1);
      return {name:j.name,initial:j.initial,reads:j.reads,posted:j.posted,unexpected:j.unexpected,writes:count,unchanged,
        pass:!!(evidence&&valid&&j.unexpected===0&&j.posted===1)};
    });
    fs.writeFileSync('consistency-'+channel+'.json',JSON.stringify(rows,null,2));
    const failed=rows.filter(r=>!r.pass);
    console.log(channel,rows.length,'cart consistency cases, failures:',failed.map(r=>r.name));
    assert.equal(failed.length,0);
    assert.equal(Object.keys(saved).length,jobs.length);
    assert.equal(writes.length,scenarios.filter(([,amount])=>amount).length);
  }finally{await require('./close.cjs')(b)}
})().catch(e=>{console.error(e);process.exitCode=1});

// Intercept every request. Cart A and cart B deliberately use the same code
// and the same totals. Only cart identity, contents or currency differs.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {isDeepStrictEqual}=require('node:util'), pup=require('puppeteer-core');
const channel=process.argv[2], chromeBrowser=channel==='chrome', previous=process.argv[3]==='previous';
const ext=path.resolve(previous?'previous':'packaged'), wait=ms=>new Promise(r=>setTimeout(r,ms));
const code='STAY15', secret='private-test-value', raw='synthetic-cart-A';
const sentinels=[raw,'synthetic-cart-B',secret,'7318257463157','7318257463158','7318257463159'];
const cases=[
 ['shop-slow-unnamed','save'],['shop-slow-no-token','save'],['shop-slow-expiry','expire'],
 ['woo-slow-changed','save'],['shop-slow-changed','save'],['woo-slow','save','write'],['shop-slow','save','write'],['shop-replaced','save'],['shop-vanished','save'],['shop-currency','save'],['shop-different-items','save'],
 ['shop-new-cart','expire'],['shop-second','expire'],['shop-currency','decline'],['shop-reissue','expire'],
 ['shop-attached','expire'],['woo-different-items','save'],['woo-currency','save'],['woo-second','expire'],
 ['woo-new-cart','decline'],['shop-stable','save','write'],['shop-rotated-key','save','write'],
 ['woo-reordered','save','write'],['shop-stable','expire','delete'],['woo-stable','expire','delete'],
 ['shop-stable','decline','warn'],['woo-stable','decline','warn']
];
function body(j) {
 const active=j.reads>0, credit=active && j.kind==='save';
 const changed=active && (j.name.endsWith('slow-changed') || j.name.endsWith('different-items') || j.name.endsWith('new-cart') ||
   (j.name.endsWith('second')&&j.reads>=2));
 const currency=active&&j.name.endsWith('currency')?'SGD':'USD';
 const items=[{id:changed?7318257463158:7318257463157,quantity:1},{id:7318257463159,quantity:2}];
 if(j.name.startsWith('woo-')){
  if(active&&j.name.endsWith('reordered'))items.reverse();
  const totals={currency_code:currency,currency_minor_unit:2,total_discount:credit?'1500':'0',total_discount_tax:'0'};
  return {items,coupons:credit?[{code,totals}]:[],totals};
 }
 const token=j.name==='shop-slow-no-token'||(active&&j.name==='shop-vanished')?undefined:
  (active&&j.name==='shop-replaced'?'synthetic-cart-B':raw)+'?key='+secret+(active&&j.name==='shop-rotated-key'?'2':'1');
 const attached=!active&&j.name==='shop-attached';
 return {token,currency,items,original_total_price:10000,total_price:credit?8500:10000,total_discount:credit?1500:0,
   discount_codes:attached?[{code,applicable:true}]:[],cart_level_discount_applications:credit||attached?
    [{type:'discount_code',title:code,total_allocated_amount:credit?1500:0}]:[]};
}
(async()=>{
 const b=await pup.launch({headless:true,pipe:true,executablePath:chromeBrowser?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:chromeBrowser?[ext]:true,args:chromeBrowser?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
  const w=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
  const jobs=cases.map(([name,kind,want='keep'],i)=>{
   const store='test'+i+'.example',key='coupon:'+store+':'+code;
   return {name,kind,want,store,key,reads:0,initial:0,posted:0,before:{code,store,saved:Date.now()-86400000,confirmations:2,confirmationId:'first'}};
  });
  await w.evaluate(async (jobs,sentinels)=>{
   await chrome.storage.local.set(Object.fromEntries(jobs.map(j=>[j.key,j.before])));
   globalThis.changes=[];
   globalThis.storageAudit={session:0,local:0,leak:false};
   globalThis.auditRaw=record=>sentinels.some(v=>JSON.stringify(record).includes(v));
   chrome.storage.onChanged.addListener((delta,area)=>{
    if(area==='session'||area==='local')storageAudit[area]++;
    storageAudit.leak ||= auditRaw(delta);
    if(area==='local')for(const [key,v] of Object.entries(delta))changes.push([key,v.newValue?'write':'delete']);
   });
  },jobs,sentinels);
  for(const j of jobs){
   const p=await b.newPage(),shop=j.name.startsWith('shop-'),origin='https://'+j.store;
   const flags=shop?'<script id="shopify-features"></script>':'<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/">';
   const response=j.name==='shop-slow-unnamed'?'Cart updated':'Coupon STAY15 '+({save:'applied.',expire:'has expired.',decline:'is invalid.'}[j.kind]);
   const card=j.name==='shop-reissue'?'<div class="promo-code-item"><span x-ref="code_value">STAY15</span> New offer</div>':'';
   await p.setRequestInterception(true);
   p.on('request',async r=>{
    const u=new URL(r.url()), reply=(body,contentType='text/html')=>r.respond({body,contentType}).catch(()=>{});
    if(u.origin!==origin)return r.abort().catch(()=>{});
    if(u.pathname==='/cart')return reply(flags+card+'<form><label>Coupon<input name="couponcode"></label><button>Apply</button><p role="alert"></p></form><script>document.forms[0].onsubmit=async e=>{e.preventDefault();document.querySelector("p").textContent=await(await fetch("/apply",{method:"POST",body:document.querySelector("input").value})).text()}</script>');
    if(u.pathname==='/apply'&&r.method()==='POST'&&r.postData()===code){j.posted++;return reply(response,'text/plain')}
    if(u.pathname===(shop?'/cart.js':'/wp-json/wc/store/v1/cart')){
      if(j.posted)j.reads++;else j.initial++;
      const snapshot=JSON.stringify(body(j));
      if(j.name.includes('-slow')&&!j.posted)await wait(700);
      return reply(snapshot,'application/json');
    }
    return reply('','text/plain');
   });
   await p.goto(origin+'/cart');await p.type('input',code);await wait(180);await p.click('button');
  }
  await wait(3500);
  const {data,changes,leak,audit}=await w.evaluate(async()=>{
    const data=await chrome.storage.local.get(null);
    const session=await chrome.storage.session.get(null);
    return {data,changes,leak:storageAudit.leak||auditRaw([data,session]),audit:storageAudit};
  });
  assert.equal(leak,false);
  assert(audit.session>=jobs.length && audit.local>0,'Missing storage event coverage');
  const rows=jobs.map(j=>{
   const marker='failed:'+j.key, ops=changes.filter(([k])=>k===j.key||k===marker).map(([k,op])=>k===marker?'warn':op);
   const actual=ops.join(',')||'keep';
   const row=data[j.key];
   const correct=j.want==='delete'?!row:j.want==='write'?row?.confirmations===3&&row.money?.amount===15:isDeepStrictEqual(row,j.before);
   return {name:j.name,kind:j.kind,want:j.want,actual,reads:j.reads,initial:j.initial,posted:j.posted,
    pass:j.initial>0&&j.reads>0&&j.posted===1&&actual===j.want&&correct&&!!data[marker]===(j.want==='warn')};
  });
  const version=await w.evaluate(()=>chrome.runtime.getManifest().version);
  fs.writeFileSync('continuity-'+(previous?'previous-':'')+channel+'.json',JSON.stringify({version,leak,audit,rows},null,2));
  console.log(version,rows.filter(x=>x.pass).length,'of',rows.length);
  for(const r of rows)if(!r.pass)console.log(r.name,r.kind,r.actual,r.reads);
  if(!previous)assert(rows.every(x=>x.pass));
 } finally {await require('./close.cjs')(b)}
})().catch(e=>{console.error(e);process.exitCode=1});

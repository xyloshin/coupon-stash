// Real Apply clicks and store responses, intercepted on reserved example hosts.
// Measure intermediate writes so a delete followed by a new save cannot pass.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const pup = require('puppeteer-core');
const channel = process.argv[2], chrome = channel === 'chrome', ext = path.resolve('packaged');
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
const code='MOSS25';
const scenarios=['normal','expired','new-rejected','existing-rejected','persistent','corrected',
  'slow-retry','quick-retry','edited-retry','rejected-retry','late-retry'];
async function run(){
 const browser=await pup.launch({headless:true,pipe:true,
   executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
   enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
  const w=await(await browser.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
  const jobs=[];
  for(const platform of ['shopify','woo'])for(const mode of scenarios){
    const host=platform+'-'+mode+'.example',key='coupon:'+host+':'+code;
    const seed={store:host,code,confirmationId:'original',firstVerified:Date.now()-86400000,
       saved:Date.now()-3600000,confirmations:2,money:{currency:'USD',amount:12}};
    jobs.push({platform,mode,host,key,seed:mode==='new-rejected'?null:seed,posts:0,reads:0,delivered:false});
  }
  await w.evaluate(async fixtures=>{
    await chrome.storage.local.set(Object.fromEntries(fixtures.filter(j=>j.seed).map(j=>[j.key,j.seed])));
    globalThis.transitions=[];
    chrome.storage.onChanged.addListener((d,a)=>{
      if(a==='local')for(const [k,v] of Object.entries(d))if(k.startsWith('coupon:'))
        transitions.push([k,v.newValue?'write':'delete']);
    });
  },jobs);
  const currentID=host=>w.evaluate(async h=>Object.values(await chrome.storage.session.get(null))
    .find(x=>x.origin==='https://'+h)?.id,host);
  const expired='Coupon MOSS25 has expired.', invalid='Coupon MOSS25 is invalid.', success='Coupon MOSS25 applied.';
  for(const j of jobs){
    const page=j.page=await browser.newPage(), {host,mode}=j, shop=j.platform==='shopify';
    const url=j.url=shop?'/cart.js':'/wp-json/wc/store/v1/cart';
    const repeat=mode.endsWith('-retry');
    const markers=shop?'<script id="shopify-features"></script>':
      '<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/">';
    await page.setRequestInterception(true);
    page.on('request',async r=>{
      const u=new URL(r.url()),send=(body,contentType='text/html')=>r.respond({body,contentType}).catch(()=>{});
      if(u.origin!=='https://'+host)return r.abort().catch(()=>{});
      if(u.pathname==='/apply'&&r.method()==='POST'&&r.postData()===code){
        j.posts++;
        if(j.posts===1)j.start=Date.now();
        if(j.posts===2){
          j.retryAt=Date.now()-j.start;
          if(mode==='slow-retry'||mode==='edited-retry')await wait(1500);
          j.delivered=mode!=='rejected-retry';
          return send(j.delivered?success:invalid,'text/plain');
        }
        j.delivered=mode==='normal'||mode==='corrected'||mode==='persistent';
        return send(repeat||mode==='expired'?expired:mode==='normal'?success:invalid,'text/plain');
      }
      if(u.pathname===url){
        if(j.posts)j.reads++;
        const credit=j.delivered || mode.endsWith('-rejected')&&j.reads===1;
        const amount=credit?500:0;
        const items=[{id:123,quantity:1}];
        const totals={currency_code:'USD',currency_minor_unit:2,total_discount:String(amount),total_discount_tax:'0'};
        return send(JSON.stringify(shop?{items,currency:'USD',token:'same',original_total_price:10000,
          total_discount:amount,total_price:10000-amount,cart_level_discount_applications:credit?
           [{title:code,type:'discount_code',total_allocated_amount:amount}]:[]}:
          {items,totals,coupons:credit?[{code,totals}]:[]}),'application/json');
      }
      if(u.pathname!=='/cart')return send('');
      return send(markers+'<form><label>Coupon code<input></label><button>Apply</button></form><p role="alert"></p>'+
       '<script>document.forms[0].onsubmit=async e=>{e.preventDefault();const a=document.querySelector("p");'+
       'a.textContent=await(await fetch("/apply",{method:"POST",body:document.querySelector("input").value})).text();'+
       (mode==='corrected'?'setTimeout(()=>a.textContent="Coupon MOSS25 applied.",420);':'')+'}</script>');
    });
    await page.goto('https://'+host+'/cart');await page.type('input',code);await wait(200);await page.click('button');
    await page.waitForFunction(()=>document.querySelector('p').textContent!=='',{timeout:4000});
    if(repeat){
      await wait(mode==='late-retry'?1900:380);
      const old=await currentID(host);
      if(mode==='edited-retry'){await page.focus('input');await page.keyboard.press('Backspace');await page.type('input','5');await wait(180)}
      await page.click('button');await wait(100);
      const next=await currentID(host);
      j.distinct=!!next&&next!==old;
    }
  }
  await wait(3850);
  const {data,transitions}=await w.evaluate(async()=>({data:await chrome.storage.local.get(null),transitions}));
  const rows=[];
  for(const j of jobs){
    const {key,page,platform,mode,seed,posts,reads}=j;
    const record=data[key],events=transitions.filter(([k])=>k===key).map(([,op])=>op);
    const final=await page.evaluate(async url=>await(await fetch(url)).json(),j.url);
    const credit=platform==='shopify'?final.total_discount>0:!!final.coupons.length;
    const repeat=mode.endsWith('-retry');
    const save=['normal','corrected','quick-retry','slow-retry','edited-retry','late-retry'].includes(mode);
    const expected=mode==='expired'?['delete']:mode==='late-retry'?['delete','write']:save?['write']:[];
    const valid=save?record?.money?.amount===5&&record.confirmations===(mode==='late-retry'?1:3)&&
      !data['failed:'+key]&&(mode==='late-retry'||record.firstVerified===seed.firstVerified):
      mode==='expired'||!seed?!record:require('node:util').isDeepStrictEqual(record,seed);
    const pass=valid&&JSON.stringify(expected)===JSON.stringify(events)&&posts===(repeat?2:1)&&
      (!repeat||j.distinct)&&(mode!=='slow-retry'||j.retryAt<1200)&&
      credit===(save||mode==='persistent')&&(mode==='normal'||reads>=2);
    rows.push({platform,mode,posts,reads,events,credit,pass});
    if(!pass)console.error('Unexpected result',rows.at(-1),j.distinct);
  }
  fs.writeFileSync('checkout-decisions-'+channel+'.json',JSON.stringify(rows,null,2));
  assert(rows.every(r=>r.pass));console.log(channel,rows.length,'checkout decisions passed');
 } finally {await require('./close.cjs')(browser)}
}
run().catch(error=>{console.error(error);process.exitCode=1});

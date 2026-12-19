const puppeteer = require('puppeteer-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ext = process.argv[2];
const positive = ['cart-level discount, total only','line allocation, mixed field','locale cart drawer','delayed allocation'];
const negative = ['automatic discount with matching title','different coupon','gift card credit','zero allocation','eligible code without allocation','pre-existing allocation','malformed response','API unavailable','no baseline before submit','hosted checkout without evidence'];
const wait = ms => new Promise(r=>setTimeout(r,ms));
(async () => {
 const browser=await puppeteer.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',headless:true,pipe:true,enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext,'--disable-component-update','--no-first-run']});
 try {
  const p=await browser.newPage(),results=[];
  let fixture,post,reads=0,initialReads=0,code,endpoint;
  await p.setRequestInterception(true);
  p.on('request',async r=>{
    const u=new URL(r.url());
    if(u.pathname.endsWith('cart.js')){
      if(u.pathname!==endpoint||r.method()!=='GET')throw Error('Unexpected cart request');
      const after=post;
      if(after)reads++;else initialReads++;
      const c={items:[{line_level_discount_allocations:[]}],cart_level_discount_applications:[]};
      const app={type:'discount_code',title:code.toLowerCase(),total_allocated_amount:1000};
      if(fixture==='pre-existing allocation' || after){
        if(fixture==='automatic discount with matching title')app.type='automatic';
        if(fixture==='different coupon')app.title='OTHER';
        if(fixture==='zero allocation')app.total_allocated_amount=0;
        if(fixture==='line allocation, mixed field')c.items[0].line_level_discount_allocations.push({amount:1000,discount_application:app});
        else if(fixture==='eligible code without allocation')c.discount_codes=[{code,applicable:true}];
        else if(fixture!=='gift card credit' && !(fixture==='delayed allocation'&&reads<3))c.cart_level_discount_applications.push(app);
      }
      if(fixture==='no baseline before submit' && !after)await wait(1400);
      let body=JSON.stringify(c);
      if(fixture==='malformed response')body='{"items":null}';
      return r.respond({status:fixture==='API unavailable'?503:200,contentType:'application/json',body}).catch(()=>{});
    }
    if(u.pathname==='/submit'){post=true;return r.respond({status:200,body:'ok'});}
    const html='<script id="shopify-features" type="application/json">{}</script><form action="/fr-ca/cart/update"><label>'+(fixture==='line allocation, mixed field'||fixture==='gift card credit'?'Discount code or gift card':'Promo code')+'<input type="text"></label><button>Apply</button></form><p id="total">100.00</p><output></output><script>document.forms[0].onsubmit=async e=>{e.preventDefault();await fetch("/submit",{method:"POST"});document.querySelector("#total").textContent="90.00";}</script>';
    return r.respond({status:200,contentType:'text/html',body:html});
  });
  let w;
  for(const [i,s] of [...positive,...negative].entries()){
    fixture=s;post=false;reads=0;initialReads=0;code='SHOP'+i;endpoint=s==='locale cart drawer'?'/fr-ca/cart.js':'/cart.js';
    const page=s==='locale cart drawer'?'/products/shirt':s==='hosted checkout without evidence'?'/checkouts/abc':'/cart';
    await p.goto('https://fixture-'+i+'.example'+page);
    if(!w){
      w=await (await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'))).worker();
      await w.evaluate(()=>{globalThis.writes=[];chrome.storage.onChanged.addListener((c,a)=>{if(a==='local')for(const v of Object.values(c))if(v.newValue)globalThis.writes.push(v.newValue.code)})});
    }
    await p.focus('input');await p.type('input',code);
    if(s!=='no baseline before submit')await wait(150);
    await p.click('button');await p.waitForFunction(()=>document.querySelector('#total').textContent==='90.00');
    await wait(s==='delayed allocation'?3100:1700);
    if(s==='hosted checkout without evidence')assert.equal(initialReads+reads,0);
    const actual=await w.evaluate(async c=>({written:globalThis.writes.includes(c),saved:Object.values(await chrome.storage.local.get(null)).some(item=>item.code===c)}),code);
    assert.equal(actual.saved,positive.includes(s),s);assert.equal(actual.written,actual.saved,s);
    results.push({case:s,expected:positive.includes(s),...actual,cartReadsBefore:initialReads,cartReadsAfter:reads});console.log('PASS',s);
    fs.writeFileSync('shopify-results.json',JSON.stringify(results,null,2));
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

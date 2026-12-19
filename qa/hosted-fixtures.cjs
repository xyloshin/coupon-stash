const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const ext = path.resolve(process.argv[2] || 'packaged');
const chrome = process.env.QA_BROWSER === 'chrome';
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const code = 'TRY.15';
const origin = 'https://hosted-qa.example';
const start = new Date();
const day = start.toLocaleDateString('en-US',{timeZone:'UTC',year:'numeric',month:'long',day:'numeric'});
const midnight = Date.UTC(start.getUTCFullYear(),start.getUTCMonth(),start.getUTCDate()+1);
const sentence = 'On '+day+' from 12am-11:59PM UTC, enjoy 50% off on select styles with the coupon code '+code+'.';
(async()=>{
 const browser=await puppeteer.launch({executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',pipe:true,headless:true,enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try {
  const page=await browser.newPage();
  let mode='earn',posted=false,lookups=0;
  const rows=[];
  await page.setRequestInterception(true);
  page.on('request',async request=>{
    const url=new URL(request.url());
    const reply=(body,contentType='text/html',headers={})=>request.respond({body,contentType,headers}).catch(()=>{});
    if(url.origin!==origin) return reply('','text/javascript');
    if(url.pathname==='/submit') {posted=true;return reply('ok');}
    if(url.pathname==='/cart') return reply('<a href="/pages/promotional-terms">Promotions</a>');
    if(url.pathname==='/pages/promotional-terms') {
      lookups++;
      if(mode==='terms unavailable')return request.respond({status:404}).catch(()=>{});
      const lines=mode==='conflict'?[sentence,sentence.replace('11:59PM','5:30PM')]:[mode==='other terms'?sentence.replace(code,'SOMEOTHER'):sentence];
      return reply('<main><ul>'+lines.map(l=>'<li>'+l+'</li>').join('')+'</ul></main>');
    }
    if(url.pathname==='/cart.js'){
      const applied=posted&&['earn','slow success','background allocation','reactivated'].includes(mode);
      const duplicated=mode==='old allocation';
      const cart={items:[{line_level_discount_allocations:applied||duplicated?[{amount:1500,discount_application:{type:'discount_code',title:code}}]:[]}],cart_level_discount_applications:[],discount_codes:mode==='eligible zero'&&posted?[{code,applicable:true}]:[]};
      if (!posted && mode==='failed baseline') return request.respond({status:500});
      if (!posted && mode==='previously rejected') cart.discount_codes=[{code,applicable:false}];
      if (!posted && ['slow expired','slow success','previously rejected'].includes(mode)) await sleep(800);
      return reply(JSON.stringify(cart),'application/json',{date:new Date(mode==='future cutoff'?Date.now():midnight+60000).toUTCString()});
    }
    const invalid='Enter a valid discount code or gift card';
    const initial=mode==='stale error'?invalid:'';
    const show=mode==='restriction'?'This code is not valid for your cart':invalid;
    return reply('<meta name="serialized-checkoutLayout"><script src="https://cdn.shopify.com/cdn/shopifycloud/checkout-web/fixture.js"></script><form><label>Discount code or gift card<input name="reductions" '+(initial?'aria-invalid="true" aria-describedby="err"':'')+'></label><button>Apply</button><p id="err">'+initial+'</p></form><p role="status"></p><script>document.forms[0].onsubmit=async e=>{e.preventDefault();await fetch("/submit",{method:"POST"});const f=document.querySelector("input");if('+JSON.stringify(['earn','slow success','reactivated','old allocation','banner only'].includes(mode))+'){document.querySelector("[role=status]").textContent="Discount code "+f.value+" has been appliedUpdated total price: 15 US dollars"}else if('+JSON.stringify(mode!=='background allocation')+'){f.setAttribute("aria-invalid","true");f.setAttribute("aria-describedby","err");document.querySelector("#err").textContent='+JSON.stringify(show)+'}};</script>');
  });
  const visit=()=>page.goto(origin+'/checkouts/cn/fixture');
  await visit();
  const worker=await(await browser.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
  const get=()=>worker.evaluate(async key=>(await chrome.storage.local.get(key))[key]||null,'coupon:hosted-qa.example:'+code);
  const run=async name=>{
    posted=false;mode=name;lookups=0;await visit();await page.type('input',code,{delay:35});await sleep(180);await page.click('button');
    await sleep(2900);return {record:await get(),lookups};
  };
  for(const name of ['background allocation','banner only','old allocation']) {
    assert.equal((await run(name)).record,null,name);rows.push(name+' skipped');
  }
  const earned=(await run('earn')).record;
  assert.equal(earned?.confirmations,1);rows.push('checkout confirmation plus itemized merchant allocation saved');
  for(const name of ['future cutoff','stale error','restriction','terms unavailable','conflict','other terms','eligible zero']) {
    const r=await run(name);assert.deepEqual(r.record,earned,name);rows.push(name+' retained saved coupon');
    if(['stale error','restriction','eligible zero'].includes(name))assert.equal(r.lookups,0,name);
    else assert.equal(r.lookups,1,name);
  }
  assert.equal((await run('expired')).record,null);rows.push('expired retry removed the earned coupon');
  assert.equal((await run('reactivated')).record?.confirmations,1);rows.push('renewed checkout allocation saved');
  const renewed=await get();
  for(const name of ['failed baseline','previously rejected']) {
    const result=await run(name);assert.deepEqual(result.record,renewed,name);assert.equal(result.lookups,0);
    rows.push(name+' kept the prior record');
  }
  assert.equal((await run('slow expired')).record,null,'expired retry with delayed pre-submit cart read');
  rows.push('slow pre-submit cart response still permits a verified removal');
  assert.equal((await run('slow success')).record?.confirmations,1,'applied code after delayed baseline');
  rows.push('slow pre-submit cart response still requires a later allocation to save');
  await page.addScriptTag({path:path.join(ext,'shopify.js')});
  const parser=await page.evaluate(() => {
    const parse=(text,code='S.AVE')=>{let t=document.createElement('template');t.innerHTML='<main><ul><li>'+text+'</li></ul></main>';return datedOffer(t.content,code)};
    const sample='On December 9, 2026 from 9am-11:59PM PST, enjoy 50% off on select styles with the coupon code S.AVE.';
    return [parse(sample),...[
      sample.replace('11:59PM','13:59PM'),sample.replace('December 9','February 31'),sample.replace('PST','PT'),sample.replace('S.AVE','SxAVE'),
      sample.replace('9am','11pm').replace('11:59PM','1:59AM'),sample.replace('2026','26'),sample.replace('50%','0%'),sample.replace('11:59PM','11:61PM')].map(s=>parse(s))];
  });
  assert.equal(parser[0].start,Date.parse('2026-12-09T17:00:00Z'));assert.equal(parser[0].end,Date.parse('2026-12-10T08:00:00Z'));
  assert(parser.slice(1).every(p=>p===null));rows.push('9 schedule parsing checks passed');
  fs.writeFileSync('hosted-'+(chrome?'chrome':'brave')+'.json',JSON.stringify(rows,null,2));console.log(rows);
 } finally {await require('./close.cjs')(browser);}
})().catch(e=>{console.error(e);process.exitCode=1;});

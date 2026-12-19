// Every page, cart, Apply and asset request is intercepted before navigation.
const puppeteer = require('puppeteer-core');
const path = require('node:path'), fs = require('node:fs'), assert = require('node:assert/strict');
const [extension,browserName]=process.argv.slice(2);

const ext=path.resolve(extension);
const chrome=browserName==='chrome';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const end=Date.parse('2026-05-11T08:00:00Z'), day=86400000;
const cases=['after','at-end','before-end','missing-date','save-before','reissued','unknown',
  'other-store','changed-total','currency','new-cart','allocated','edited','stale','no-request',
  'failed-request','minimum','decline-cleared','unavailable','image-only','extended','newer-save',
  'structured','text','explicit','bad-date','local-time','unknown-timezone','missing-start',
  'recurring','another-code','no-proof','contradiction','active-explicit','explicit-http-error',
  'explicit-missing-request','outside-parent','daily-hours','late-offer','wrong-site','coupon-cap'];
(async()=>{
 const b=await puppeteer.launch({headless:true,pipe:true,executablePath:chrome?
   '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
   enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 const results=[];
 try{
 const w=await(await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'))).worker();
 await w.evaluate(()=>{globalThis.changes=[];chrome.storage.onChanged.addListener((delta,area)=>{
   if(area==='local')for(const [key,v] of Object.entries(delta))if(key.startsWith('coupon:'))globalThis.changes.push({key,...v});
 })});
 for(const name of cases){
  const p=await b.newPage(),store='checkout-'+name+'.example',base='https://'+store;
  const code='OFFER.'+Math.random().toString(36).slice(2,10).toUpperCase(),key='coupon:'+store+':'+code;
  const exact=name.startsWith('explicit')||name==='active-explicit';
  const submitted=exact?'Discount code '+code+' is expired.':'The coupon code '+code+' you entered is not valid.';
  const saved=name==='save-before'?end-day-1:name==='reissued'?end:end-day;
  const when=name==='before-end'?end-1000:name==='at-end'?end:end+day;
  const prior={code,store,saved,firstVerified:saved,confirmations:1,confirmationId:'old-'+name};
  const newer={...prior,saved:when,confirmationId:'later'};
  const terms='/promotional-terms/';
  const label=name==='unknown'?code+'X':code;
  const start=new Date(end-day).toISOString();
  const stop={ 'bad-date':'2026-04-31T08:00:00Z','local-time':'2026-05-11T08:00:00',
    'unknown-timezone':'2026-05-11T08:00:00-00:00','active-explicit':new Date(end+3*day).toISOString() }[name]||new Date(end).toISOString();
  const card=(until)=>'<div data-coupon-code="'+label+'" data-valid-from="'+(name==='missing-start'?'':start)+'" data-valid-until="'+until+'"></div>';
  let content=card(stop);
  if(name==='extended')content+=card(new Date(end+3*day).toISOString());
  if(['image-only','no-proof'].includes(name)||exact&&name!=='active-explicit')content=name==='image-only'?'<img src="/sale.png">':'';
  if(name==='text')content='<main><p>Coupon code '+code+' valid from '+start+' until 2026-05-11T01:00:00-07:00.</p></main>';
  if(['structured','recurring','another-code','outside-parent','daily-hours'].includes(name)){
   const offer={redemption_type:'COUPON',start_date:name==='outside-parent'?stop:start,end_date:new Date(end+3*day).toISOString(),
    codes:{code:name==='another-code'?code+'Z':code,schedule:{valid_from:start,valid_until:stop}}};
   if(name==='recurring'||name==='daily-hours'){offer.schedule={daily_end_time:'02:00:00',week_days:['Monday']};delete offer.codes.schedule}
   if(name==='daily-hours')delete offer.end_date;
   content='<script type="application/json">'+JSON.stringify({promotions:[offer]})+'</script>';
  }
  const embedded=['other-store','active-explicit','late-offer'].includes(name);
  const links=embedded?content:'<a href="'+(name==='wrong-site'?'https://foreign.example':base)+terms+'">Promotional terms</a>';
  let posted=false,lookups=0,reads=0;
  await p.setRequestInterception(true);
  p.on('request',async r=>{
   const u=new URL(r.url());
   const respond=(body,contentType='text/html',status=200,headers={})=>r.respond({body,contentType,status,headers}).catch(()=>{});
   if(u.origin!==base)return respond('','text/plain',404);
   if(u.pathname==='/cart.php')return respond(links+
    '<section data-cart><div data-cart-content></div><div data-cart-totals></div></section>'+
    '<form><label>Coupon<input name="couponcode"></label><button>Apply</button></form>'+
    '<div class="swal2-modal"><div class="swal2-content" id="notice">'+(name==='stale'?submitted:'')+'</div></div>'+
    '<script>document.forms[0].onsubmit=async e=>{e.preventDefault();const data=await (await fetch("'+
    (['no-request','explicit-missing-request'].includes(name)?'/other':'/remote/v1/apply-code')+'",{method:"POST",body:document.querySelector("input").value})).json();'+
    'document.querySelector("#notice").textContent=data.message;'+
    (name==='contradiction'?'document.body.insertAdjacentHTML("beforeend",\'<div role="alert">Coupon requires minimum spend</div>\');':'')+
    (name==='late-offer'?'setTimeout(()=>document.querySelector("[data-valid-until]").dataset.validUntil="2099-02-01T00:00:00Z",400);':'')+
    (name==='edited'?'document.querySelector("input").value="other";':'')+
    (name==='decline-cleared'?'setTimeout(()=>document.querySelector("#notice").textContent="",400);':'')+'}</script>');
   if(u.pathname==='/remote/v1/apply-code'||u.pathname==='/other'){
    posted=r.method()==='POST'&&r.postData()===code;
    return respond(JSON.stringify({message:name==='minimum'?'Coupon requires a minimum spend':name==='coupon-cap'?'Coupon usage limit reached':submitted}),'application/json',['failed-request','explicit-http-error'].includes(name)?500:200);
   }
   if(u.pathname==='/api/storefront/carts'){
    if(posted)reads++;
    const cart={id:'01234567-89ab-4def-a012-3456789abcd'+(posted&&name==='new-cart'?'a':'e'),
      currency:{code:posted&&name==='currency'?'CAD':'USD'},cartAmount:posted&&name==='changed-total'?110:100,
      coupons:posted&&name==='allocated'?[{code,discountedAmount:10}]:[]};
    return respond(JSON.stringify([cart]),'application/json',200,{date:name==='missing-date'?'invalid':new Date(when).toUTCString()});
   }
   if(u.pathname===terms){
    lookups++;
    if(name==='newer-save')await w.evaluate((key,row)=>chrome.storage.local.set({[key]:row}),key,newer);
    return respond(content,'text/html',name==='unavailable'?503:200);
   }
   return respond('','text/plain',404);
  });
  await w.evaluate(async(k,v)=>{await chrome.storage.local.set({[k]:v})},key,prior);
  await p.goto(base+'/cart.php');await p.type('input',code,{delay:25});await sleep(160);
  await w.evaluate(()=>{globalThis.changes=[]});
  await p.click('button');await sleep(2750);
  const obs=await w.evaluate(async k=>({row:(await chrome.storage.local.get(k))[k]||null,events:globalThis.changes}),key);
  const expected=['after','at-end','structured','text','explicit','other-store'].includes(name);
  const deletions=obs.events.filter(e=>!e.newValue);
  results.push({name,posted,reads,lookups,expected,removed:!obs.row,deletions:deletions.length});
  fs.writeFileSync('calendar-'+browserName+'.json',JSON.stringify(results,null,2));
  assert(posted,name);
  assert.deepEqual(obs.row,expected?null:name==='newer-save'?newer:prior,name);
  assert.deepEqual(deletions,expected?[{key,oldValue:prior}]:[],name);
  if(expected)assert(reads>=2);
  if(name==='newer-save')assert.equal(lookups,1);
  if(['minimum','wrong-site','other-store','explicit','no-request','coupon-cap'].includes(name))assert.equal(lookups,0);
  await p.close();console.log('PASS',name)
 }
 }finally{await require('./close.cjs')(b)}
})().catch(e=>{console.error(e);process.exitCode=1});

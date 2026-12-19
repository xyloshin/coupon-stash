// No checkout fixtures here have a platform marker. Inspect the exact requests
// made by the browser and the persisted result instead of a UI success string.
const pup=require('puppeteer-core'), assert=require('node:assert/strict'), fs=require('node:fs');
const ext=fs.realpathSync('packaged'), wait=ms=>new Promise(r=>setTimeout(r,ms));
const wc='/wp-json/wc/store/v1/cart', sh='/en/cart.js';
const browser=process.argv[2]||'brave', chrome=browser==='chrome';
const loc=wc+'?_locale=user';
const cases=[
 ['unobserved',[]],['foreign',['https://other.example'+wc]],['mutation route',[wc+'/apply-coupon']],
 ['query',[wc+'?extra=1']],['ambiguous',[wc,sh]],['failed initial read',[wc]],['existing allocation',[wc]],
 ['zero allocation',[wc]],['another coupon',[wc]],['automatic discount',[sh]],['gift field',[wc]],
 ['unrelated repricing',[wc]],['plain HTTP',[wc]],['API without markup',[wc],true],
 ['localized JS cart',[sh],true],
 ['locale',[loc],true],['locale with plain route',[wc,loc],true],['locale plus action',[loc+'&remove_coupon=GUARD']],
 ['locale plus extra',[loc+'&v=1']],['duplicate locale',[loc+'&_locale=user']],['wrong locale',[wc+'?_locale=admin']],
 ['encoded key',[wc+'?%5Flocale=user']],['Shopify locale',[sh+'?_locale=user']],['foreign locale',['https://other.example'+loc]],
 ['ambiguous locale',[loc,sh]],['locale mutation',[wc+'/apply-coupon?_locale=user']],['locale other',[loc]],
 ['locale zero',[loc]],['locale preattached',[loc]],['locale invalid totals',[loc]],['locale late rejection',[loc]],
 ['locale blocked',[loc]],['locale stale',[loc]],['locale HTTP',[loc]],['locale duplicate coupon',[loc]]
];
(async()=>{
 const b=await pup.launch({headless:true,pipe:true,executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
  const results=[];
  for (const [index,[name,requests,wanted=false]] of cases.entries()){
   const host='guard'+index+'.example',origin=(['plain HTTP','locale HTTP'].includes(name)?'http':'https')+'://'+host;
   const p=await b.newPage();await p.setRequestInterception(true);
   let submitted=false;const calls=[];
   p.on('request',r=>{
    const u=new URL(r.url()),headers={'Access-Control-Allow-Origin':'*','Timing-Allow-Origin':'*'};
    const answer=(body,type='text/html',status=200)=>r.respond({status,contentType:type,body,headers}).catch(()=>{});
    if(u.pathname==='/checkout')return answer('<form><label>'+(name==='gift field'?'Gift card':'Discount code')+'<input></label><button>Apply</button></form><p id="total">100.00</p><p role="status"></p><script>Promise.all('+JSON.stringify(requests)+'.map(x=>fetch(x))).then(()=>window.ready=true);document.forms[0].onsubmit=e=>{e.preventDefault();fetch("/submit",{method:"POST"}).then(()=>{total.textContent="90.00";document.querySelector("[role=status]").textContent="'+(name==='locale late rejection'?'GUARD is invalid':'GUARD applied successfully')+'"})}</script>');
    if(u.pathname==='/submit'){submitted=true;return answer('ok')}
    if(u.pathname==='/favicon.ico')return answer('', 'text/plain',404);
    calls.push([r.method(),u.origin+u.pathname+u.search]);
    const applied=submitted||['existing allocation','locale preattached'].includes(name);
    const code=['another coupon','locale other'].includes(name)?'OTHER':'GUARD';
    const totals={total_discount:['zero allocation','locale zero'].includes(name)?'0':'1000',total_discount_tax:'0',currency_code:'USD',currency_minor_unit:2};
    const data=u.pathname===sh?{items:[],cart_level_discount_applications:applied?[{type:name==='automatic discount'?'automatic':'discount_code',title:code,total_allocated_amount:1000}]:[]}:
        {coupons:applied&&name!=='unrelated repricing'?[{code,totals}]:[]};
    if(name==='locale invalid totals')data.totals={total_discount:'0'};
    if(name==='locale duplicate coupon'&&submitted)data.coupons.push({code,totals});
    if(name==='locale stale') data.items=[{id:submitted?2:1,quantity:1}];
    if(name==='locale blocked'&&!u.search)return answer('blocked','text/html',403);
    return answer(JSON.stringify(data),'application/json',name==='failed initial read'?503:200);
   });
   await p.goto(origin+'/checkout');await p.waitForFunction(()=>window.ready,{timeout:4500});
   const monitor=await (await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
   await monitor.evaluate(()=>{if(!globalThis.keysSeen){globalThis.keysSeen=[]; chrome.storage.onChanged.addListener((c,area)=>{if(area==='local')globalThis.keysSeen.push(...Object.keys(c).filter(k=>k.startsWith('coupon:')));});}});
   await p.type('input','GUARD');await wait(180);await p.click('button');await wait(1850);
   const w=await (await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
   const found=await w.evaluate(async k=>!!(await chrome.storage.local.get(k))[k],'coupon:'+host+':GUARD');
   const written=await monitor.evaluate(k=>globalThis.keysSeen.includes(k),'coupon:'+host+':GUARD');
   const ignore=!wanted && !['existing allocation','zero allocation','another coupon','automatic discount','unrelated repricing','locale other','locale zero','locale preattached','locale invalid totals','locale late rejection','locale blocked','locale stale','locale duplicate coupon'].includes(name);
   const ok=written===wanted && calls.slice(requests.length).every(([m,url])=>url===origin+wc||url===origin+sh) && found===wanted && (!ignore||calls.length===requests.length) && calls.every(([method,url])=>method==='GET'&&requests.map(x=>new URL(x,origin).href).concat([origin+wc]).includes(url));
   results.push({name,wanted,found,written,storeReads:requests.length,extensionReads:calls.length-requests.length,ok});
   fs.writeFileSync('discovery-'+browser+'.json',JSON.stringify(results,null,2));
   console.log(ok?'PASS':'FAIL',name,calls.length,found);
   await p.close();
  }
  assert(results.every(r=>r.ok));
 }finally{await require('./close.cjs')(b)}
})().catch(e=>{console.error(e);process.exitCode=1});

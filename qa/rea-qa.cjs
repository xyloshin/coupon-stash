const pup=require('puppeteer-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const ext=path.resolve(process.argv[2]||'packaged'),browser=process.env.QA_BROWSER||'brave',sleep=ms=>new Promise(r=>setTimeout(r,ms));
const id='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const cases=[
 ['BigCommerce cart allocation','bc','ok',true],['automatic promotion','bc','auto'],['gift certificate','bc','gift'],
 ['eligible zero','bc','zero'],['coupon face value disagrees with total','bc','delta'],['another coupon','bc','other'],
 ['cart replaced','bc','replacement'],['stale allocation','bc','stale'],['multiple carts','bc','multiple'],
 ['API unavailable','bc','unavailable'],['currency switched','bc','currency'],['ambiguous checkout with server receipt','generic','ok',true],
 ['identical UI with no matching receipt','generic','other'],['generic UI only','generic','missing'],
 ['late receipt at listed checkout','late','ok',true],['late wrong coupon','late','other'],['different cart after redirect','late','replacement'],
 ['unlisted checkout','late','unlisted'],['merchant denies cross-origin read','late','denied'],['no original cart id','late','noid'],
 ['HTTP cart with secure mirror is ignored','mirror','ok'],['HTTP entry with no secure canonical','mirror','nocanonical'],
 ['other host canonical','mirror','otherhost'],['secure mirror different cart','mirror','replacement'],['secure mirror refuses CORS','mirror','denied'],
 ['unidentified HTTP cart','mirror','noid'],['unrelated repricing on secure mirror','mirror','other']];
function table(row,total,cartId){return '<table aria-label="Cart summary" '+(cartId?'data-cart-id="'+cartId+'"':'')+'>'+(row?'<tr><th>Coupon code: '+row+'</th><td>-USD 10.00</td></tr>':'')+'<tr><th>Order total</th><td>USD '+total+'.00</td></tr></table>';}
(async()=>{
 const chrome=browser==='chrome';
 const b=await pup.launch(chrome?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',enableExtensions:[ext],headless:true,pipe:true}:{executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext],headless:true,pipe:true});
 try{
 const w=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
 await w.evaluate(()=>{globalThis.writes=[];chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local')for(const [k,v] of Object.entries(changes))if(k.startsWith('coupon:')&&v.newValue)globalThis.writes.push(k);});});
 const rows=[];
 for(const [name,type,mode,wanted=false] of cases){
  const p=await b.newPage(),index=rows.length,hostname='merchant-'+index+'.example',site=(type==='mirror'?'http':'https')+'://'+hostname,otherSite='https://register.example';
  const code='REA'+index,route=type==='bc'?'/cart.php':'/cart';
  let submitted=0,reads=0,sourceAfter=0,insecureReads=0,otherRequests=0;
  await p.setRequestInterception(true);
  p.on('request',async r=>{
   const u=new URL(r.url()),reply=(body,contentType='text/html',headers={},status=200)=>r.respond({body,contentType,headers,status}).catch(()=>{});
   const reqOrigin=r.headers().origin;
   const headers=reqOrigin && mode!=='denied'?{'Access-Control-Allow-Origin':reqOrigin,'Access-Control-Allow-Credentials':'true'}:{};
   if(u.pathname==='/apply'&&r.method()==='POST'){submitted=Date.now();return reply('ok');}
   if(u.hostname==='register.example') return reply(table(code,90,id)+'<p>Discount code applied</p>');
   if(u.hostname!==hostname){otherRequests++;return reply('', 'text/html',{},404);}
   const applied=Boolean(submitted) && (type!=='late'||Date.now()-submitted>450);
   if(u.pathname==='/api/storefront/carts'){
    reads++;const amount=applied && mode!=='zero'?10:0;
    const cart={id:applied&&mode==='replacement'?other:id,currency:{code:applied&&mode==='currency'?'CAD':'USD'},cartAmount:applied?(mode==='delta'?85:90):100,coupons:[],discounts:[]};
    if(mode==='stale'||applied&&!['auto','gift'].includes(mode))cart.coupons.push({code:mode==='other'?'OTHER':code,discountedAmount:mode==='stale'?10:amount});
    if(applied&&mode==='auto')cart.discounts=[{discountedAmount:10}];
    return reply(JSON.stringify(mode==='multiple'?[cart,cart]:[cart]),'application/json',headers,mode==='unavailable'?503:200);
   }
   if(u.pathname!==route)return reply('','text/plain',{},404);
   if(!r.isNavigationRequest()){
    reads++;if(applied)sourceAfter++;if(u.protocol==='http:')insecureReads++;
    const row=applied?(mode==='other'?'DIFFERENT':code):'';
    return reply(mode==='missing'?'<main>No itemized receipt</main>':table(row,applied?90:100,mode==='noid'?null:applied&&mode==='replacement'?other:id),'text/html',headers);
   }
   const marks=type==='bc'?'<section data-cart><div data-cart-content></div><div data-cart-totals></div></section>':'';
   const canon=type==='mirror'&&mode!=='nocanonical'?'<link rel="canonical" href="https://'+(mode==='otherhost'?'elsewhere.example':hostname)+'/cart">':'';
   const summary=type==='late'||type==='mirror'?table('',100,mode==='noid'?null:id):'';
   const checkoutLink=type==='late'&&mode!=='unlisted'?'<a href="'+otherSite+'/pay">Checkout</a>':'';
   return reply(canon+marks+summary+checkoutLink+'<form><label>Discount code or gift card<input></label><button>Apply</button></form><b id="total">100.00</b><p role="status"></p><script>document.forms[0].onsubmit=async e=>{e.preventDefault();await fetch("/apply",{method:"POST"});'+(type==='late'?'location.assign("'+otherSite+'/pay");':'document.querySelector("#total").textContent="90.00";document.querySelector("p").textContent="Code applied";')+'};</script>');
  });
  await p.goto(site+route);await p.type('input',code,{delay:30});await sleep(180);await p.click('button');await sleep(type==='late'?2600:1600);
  const key='coupon:'+hostname+':'+code;
  const result=await w.evaluate(async k=>({row:(await chrome.storage.local.get(k))[k]||null,wrote:globalThis.writes.includes(k)}),key);
  const ok=Boolean(result.row)===wanted && result.wrote===wanted && (!wanted||result.row.money?.amount===10) && !insecureReads&&!otherRequests && (type!=='mirror' || (submitted>0 && reads===0));
  rows.push({name,wanted,wrote:result.wrote,amount:result.row?.money?.amount||null,reads,insecureReads,otherRequests,ok});
  fs.writeFileSync('rea-'+browser+'.json',JSON.stringify(rows,null,2));console.log(ok?'PASS':'FAIL',name,result.wrote,reads);await p.close();
 }
 assert(rows.every(r=>r.ok));
 }finally{await require('./close.cjs')(b);}
})().catch(e=>{console.error(e.message);process.exitCode=1;});

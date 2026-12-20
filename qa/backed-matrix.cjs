const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');
const ext = path.resolve(process.argv[2]);
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const cases = [
  ['Trusted Apply, exact success','applied',true],
  ['Return key, exact success','applied',true,{enter:true}],
  ['Type then leave field, no confirmation','silent',false,{blur:true}],
  ['Apply then abandon cart before response','silent',false,{leave:true}],
  ['Invalid code rejected','invalid',false],
  ['Expired code rejected','expired',false],
  ['Minimum spend rejected','minimum',false],
  ['Different code in confirmation','wrong',false],
  ['Prefix collision SAVE1 versus SAVE10','wrong',false,{code:'SAVE1',other:'SAVE10'}],
  ['Receipt/order complete only','receipt',false],
  ['Payment failed after coupon applied','applied',true,{after:'Payment declined'}],
  ['Coupon removed after it worked','applied',true,{after:'Discount removed'}],
  ['Previously failed code subsequently accepted','retry',true],
  ['Pre-existing identical success, fresh attempt rejected','invalid',false,{stale:true}],
  ['Hidden confirmation element','hidden',false],
  ['Successful delayed calculation','applied',true,{delay:900}],
  ['Successful same-origin full-page redirect','redirect',true],
  ['Successful cross-origin checkout redirect','cross',true],
  ['Visible named coupon removal control','remove',true],
  ['WooCommerce classic English notice and remove control','woo',true],
  ['Generic success message, actual discount','generic',true],
  ['Total drops, no code-specific message','total',true],
  ['Accepted token chip with unlabeled ×','chip',true],
  ['Percentage-saving confirmation','percent',true],
  ['French success message, English field','french',true],
  ['French-only field and label','applied',true,{label:'Bon de réduction',name:'remise'}],
  ['Code containing a period','applied',true,{code:'HELLO.10'}],
  ['Single-character code','applied',true,{code:'X'}],
  ['Code with lowercase, underscore and hyphen','applied',true,{code:'new_10-off'}],
  ['Gift card field','applied',false,{label:'Gift card',name:'gift_card'}],
  ['Combined gift card or discount code field','applied',true,{label:'Discount code or gift card',name:'reductionCode'}],
  ['Password/security field','applied',false,{label:'Promo verification password',type:'password'}],
  ['12-digit numeric reference excluded','applied',false,{code:'123456789012'}],
  ['Checkout input in same-origin iframe','applied',true,{frame:true}],
  ['Checkout input inside open shadow root','applied',true,{shadow:true}],
  ['HTTPS checkout on alternate port','applied',true,{origin:'https://secure.example:8443'}],
  ['Local HTTPS checkout','applied',true,{origin:'https://127.0.0.1'}],
  ['Optimistic confirmation then store rejects','optimistic',false],
  ['Rejected coupon still has a remove control','badremove',false],
  ['Code entered and blurred, preview appears before Apply','preview',false,{blur:true}],
  ['One code applied twice on same store','applied',true,{repeat:true}],
];
async function main(){
 const browser=await puppeteer.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',headless:true,pipe:true,enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext,'--no-first-run','--disable-component-update']});
 try{
  const p=await browser.newPage();let config={};
  await p.setRequestInterception(true);
  let allocated='', submits=0;
  const catalog=new Set(['SAVE100', 'SAVE101', 'SAVE110', 'SAVE111', 'SAVE112', 'SAVE115', 'SAVE116', 'SAVE117', 'SAVE118', 'SAVE119', 'SAVE120', 'SAVE121', 'SAVE122', 'SAVE123', 'SAVE124', 'SAVE125', 'HELLO.10', 'X', 'new_10-off', 'SAVE130', 'SAVE133', 'SAVE134', 'SAVE135', 'SAVE136', 'SAVE140'].map(c=>c.toUpperCase()));
  function cartTable(){
    const row=allocated?'<tr><th>Discount code: '+allocated+'</th><td>-USD 10.00</td></tr>':'';
    return '<table aria-label="Cart summary">'+row+'<tr><th>Order total</th><td>USD '+(allocated?'90.00':'100.00')+'</td></tr></table>';
  }
  function checkout(){
   const c=config;
   const form='<form><label>'+c.label+' <input name="'+c.name+'" type="'+c.type+'"></label><button>Apply</button></form><span id="result" role="status"></span><aside id="detail"></aside><p id="total">100.00</p>';
   return '<!doctype html><meta charset="utf-8"><main></main><script>const c='+JSON.stringify(c)+';let root=document.querySelector("main");if(c.shadow)root=root.attachShadow({mode:"open"});root.innerHTML='+JSON.stringify(form)+';'+
   `const q=s=>root.querySelector(s),r=q('#result'),detail=q('#detail'),total=q('#total'), input=q('input'); let submissions=0;
   if(c.stale)r.textContent=c.code+' applied successfully';
   function remove(label){const b=document.createElement('a');b.setAttribute('role','button');b.setAttribute('aria-label',label);b.textContent='[Remove]';detail.append(b);}
   if(c.kind==='preview')input.addEventListener('change',()=>remove('Remove discount code '+input.value));
   q('form').onsubmit=async e=>{e.preventDefault();submissions++;const val=input.value;await fetch('/apply-coupon',{method:'POST',body:val});
    if(c.kind==='redirect'||c.kind==='cross'){location.href=(c.kind==='cross'?'https://hosted-pay.example':'')+'/result';return;}
    setTimeout(()=>{
      if(c.effective && !(c.kind==='retry'&&submissions===1))total.textContent='90.00';
      switch(c.kind){
       case 'applied':r.textContent=val+' applied successfully';break;
       case 'invalid':r.textContent='Invalid code '+val;break;
       case 'expired':r.textContent=val+' has expired';break;
       case 'minimum':r.textContent='Minimum spend not met for '+val;break;
       case 'wrong':r.textContent=(c.other||'UNRELATED')+' applied';break;
       case 'receipt':r.textContent='Order complete';break;
       case 'retry':r.textContent=submissions===1?'Invalid code':val+' redeemed';break;
       case 'hidden':r.hidden=true;r.textContent=val+' applied';break;
       case 'remove':remove('Remove discount code '+val);break;
       case 'woo':r.textContent='Coupon code applied successfully.';remove('Remove '+val+' coupon');break;
       case 'generic':r.textContent='Discount applied';break;
       case 'chip':detail.textContent=val+' ×';break;
       case 'percent':r.textContent='You saved 10% with '+val;break;
       case 'french':r.textContent='Le code '+val+' a été appliqué';break;
       case 'optimistic':r.textContent=val+' applied';setTimeout(()=>{r.textContent='Sorry, '+val+' is invalid';},450);break;
       case 'badremove':r.textContent=val+' is invalid';remove('Remove discount code '+val);break;
      }
    },c.delay||40);};</script>`;
  }
  p.on('request',async r=>{
   const u=new URL(r.url());let body='';
   if(u.pathname==='/apply-coupon' && r.method()==='POST'){
     submits++;const submitted=(r.postData()||'').toUpperCase();
     if(catalog.has(submitted) && !(config.kind==='retry' && submits===1)) allocated=submitted;
     return r.respond({body:'ok'});
   }
   if(u.pathname==='/result')body='<p role="status">'+config.code+' applied successfully</p><p id="total">90.00</p>';
   else if(config.frame && u.pathname!='/inner')body='<iframe src="/inner"></iframe>';
   else body=checkout();
   try{await r.respond({status:200,contentType:'text/html; charset=utf-8',body:cartTable()+body});}catch{}
  });
  config={code:'BOOT',label:'Promo code',type:'text',name:'promo'};
  await p.goto('https://boot.example/');
  const target=await browser.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'));
  const worker=await target.worker();
  await worker.evaluate(()=>{
     globalThis.qaWrites=[];
     chrome.storage.onChanged.addListener((changes,area)=>{
       if(area==='local')for(const [key,v] of Object.entries(changes))if(key.startsWith('coupon:') && v.newValue)globalThis.qaWrites.push(v.newValue.code.toUpperCase());
     });
   });
   const results=[];
  for(const [i,[name,kind,wanted,options={}]] of cases.entries()){
   allocated='';submits=0;config={code:'SAVE'+(100+i),label:'Promo code',name:'promo',type:'text',kind,effective:wanted,...options};
   const origin=options.origin || (options.protocol||'https:')+'//store'+i+'.example';
   const go=()=>p.goto(origin+'/cart',{waitUntil:'load'});
   await go();let scope=config.frame?p.frames().find(f=>f.parentFrame()):p;
   const selector=config.shadow?'pierce/input':'input';
   const button=config.shadow?'pierce/button':'button';
   await scope.type(selector,config.code);await sleep(180);
   if(config.blur)await scope.keyboard?.press('Tab');else if(config.enter)await p.keyboard.press('Enter');else await scope.click(button);
   if(config.leave)await p.goto('about:blank');
   await sleep((config.delay||0)+1650);
   if(kind==='retry'){await scope.click(button);await sleep(1580);}
   let verifiedTotal=null;
   if(wanted && !config.leave)verifiedTotal=await scope.$eval(config.shadow?'pierce/#total':'#total',el=>el.textContent);
   if(wanted && verifiedTotal!=='90.00')throw Error(name+': fixture did not apply');
   if(config.after){await p.evaluate(message=>{document.querySelector('#result').textContent=message;if(message==='Discount removed')document.querySelector('#total').textContent='100.00';},config.after);await sleep(300);}
   if(config.repeat){await go();await p.type('input',config.code.toLowerCase());await p.click('button');await sleep(1580);}
   const review=await worker.evaluate(async()=>Object.values(await chrome.storage.session.get(null)).find(r=>r.until && r.store));
   const all=await worker.evaluate(()=>chrome.storage.local.get(null));
   const saved=Object.entries(all).filter(([k,v])=>k.startsWith('coupon:')&&v.code.toUpperCase()===config.code.toUpperCase());
   const written=await worker.evaluate(code=>globalThis.qaWrites.includes(code.toUpperCase()),config.code);
   const actual=saved.length>0;
   results.push({name,wanted,actual,written,review:review?.code?.toUpperCase()===config.code.toUpperCase(),records:saved.length,fixtureTotal:verifiedTotal,pass:actual===wanted&&(wanted||!written)&&(!config.repeat||saved.length===1)});
   console.log(actual===wanted?'OK':'FINDING',name,actual?'saved':'skipped');
   fs.writeFileSync('backed-matrix.json',JSON.stringify(results,null,2));
  }
  console.log('Completed',results.length);
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

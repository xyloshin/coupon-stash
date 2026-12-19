const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');
const ext = path.resolve(process.argv[2]);
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const cases = [
  ['Unrelated price change after submitted code','unrelated',false],
  ['Gift card accepted in mixed field with neutral confirmation','tender',false,{label:'Discount or gift card',name:'reduction'}],
  ['Explicit discount accepted in mixed field','mixeddiscount',true,{label:'Discount or gift card',name:'reduction'}],
  ['Removal control alone, no change in price','remove',false],
  ['Gift card accepted in mixed field and identified as gift','giftpaid',false,{label:'Discount or gift card',name:'reduction'}],
  ['Optimistic total and named success reversed by late denial','rollback',false],
  ['Currently applied code on handoff belongs to original merchant','cross',true],
  ['Different coupon changes total while submitted code rejected','different',false],
  ['Neutral chip already on screen before unrelated repricing','oldchip',false],
  ['No-referrer cross-origin handoff','cross',false,{noRef:true}],
  ['Named success, total unchanged','applied',false],
  ['Real discount with changed currency, generic success','fx',false],
  ['Dotted code does not match a different literal code','literal',false,{code:'S.VE'}],

];
async function main(){
 const browser=await puppeteer.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',headless:true,pipe:true,enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext,'--no-first-run','--disable-component-update']});
 try{
  const p=await browser.newPage();let config={};
  await p.setRequestInterception(true);
  let allocated='', submits=0;
  const catalog=new Set(['SAVE102', 'SAVE106'].map(c=>c.toUpperCase()));
  function cartTable(){
    const row=allocated?'<tr><th>Discount code: '+allocated+'</th><td>-USD 10.00</td></tr>':'';
    return '<table aria-label="Cart summary">'+row+'<tr><th>Order total</th><td>USD '+(allocated?'90.00':'100.00')+'</td></tr></table>';
  }
  function checkout(){
   const c=config;
   const form='<form><label>'+c.label+' <input name="'+c.name+'" type="'+c.type+'"></label><button>Apply</button></form><span id="result" role="status"></span><aside id="detail"></aside><p id="total">100.00</p>';
   return '<!doctype html><meta charset="utf-8"><main></main><script>const c='+JSON.stringify(c)+';let root=document.querySelector("main");if(c.shadow)root=root.attachShadow({mode:"open"});root.innerHTML='+JSON.stringify(form)+';'+
   `const q=s=>root.querySelector(s),r=q('#result'),detail=q('#detail'),total=q('#total'), input=q('input'); let submissions=0;
   if(c.noRef){const meta=document.createElement('meta');meta.name='referrer';meta.content='no-referrer';document.head.append(meta);}
   if(c.kind==='oldchip')detail.textContent=c.code+' ×';
   if(c.stale)r.textContent=c.code+' applied successfully';
   function remove(label){const b=document.createElement('a');b.setAttribute('role','button');b.setAttribute('aria-label',label);b.textContent='[Remove]';detail.append(b);}
   if(c.kind==='preview')input.addEventListener('change',()=>remove('Remove discount code '+input.value));
   q('form').onsubmit=async e=>{e.preventDefault();submissions++;const val=input.value;await fetch('/apply-coupon',{method:'POST',body:val});
    if(c.kind==='redirect'||c.kind==='cross'){location.href=(c.kind==='cross'?'https://hosted-pay.example':'')+'/result';return;}
    setTimeout(()=>{
      if(c.effective && !(c.kind==='retry'&&submissions===1))total.textContent='90.00';
      switch(c.kind){
       case 'mixeddiscount':r.textContent='Discount code '+val+' applied';break;
       case 'giftpaid':total.textContent='90.00';r.textContent='Gift card '+val+' applied';break;
       case 'tender':total.textContent='90.00';r.textContent=val+' applied';break;
       case 'unrelated':case 'oldchip':total.textContent='90.00';break;
       case 'different':total.textContent='90.00';r.textContent='OTHER applied';break;
       case 'fx':total.textContent='€90.00';r.textContent='Discount applied';break;
       case 'literal':r.textContent='SXVE applied';total.textContent='90.00';break;
       case 'rollback':r.textContent=val+' applied';total.textContent='90.00';setTimeout(()=>{r.textContent=val+' is invalid';total.textContent='100.00';},650);break;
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
   if(kind==='cross' && wanted && saved.length && saved[0][1].store!==new URL(origin).hostname)throw Error('Incorrect merchant on hosted redirect');
   const written=await worker.evaluate(code=>globalThis.qaWrites.includes(code.toUpperCase()),config.code);
   const actual=saved.length>0;
   results.push({name,wanted,actual,written,review:review?.code?.toUpperCase()===config.code.toUpperCase(),records:saved.length,fixtureTotal:verifiedTotal,pass:actual===wanted&&(wanted||!written)&&(!config.repeat||saved.length===1)});
   console.log(actual===wanted?'OK':'FINDING',name,actual?'saved':'skipped');
   fs.writeFileSync('backed-extra.json',JSON.stringify(results,null,2));
  }
  console.log('Completed',results.length);
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

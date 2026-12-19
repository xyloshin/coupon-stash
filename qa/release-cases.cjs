const pup = require('puppeteer-core');
const fs = require('node:fs');
const ext = require('node:path').resolve(process.argv[2]);
const chrome = process.env.QA_BROWSER === 'chrome';
const wait = ms => new Promise(r=>setTimeout(r,ms));
const cases=[
 ['normal',true],['zero percent and incidental lower price',false],['currency changed',false],
 ['transparent status',false],['autocomplete one-time-code',false],['external form field',true],
 ['ARIA labelled field',true],['Turkish Apply and discount field',true],['button input outside form',true],
 ['late store rejection',false],['unrelated applied and pending chip',false],['rate-limited cart',false],
 ['no response',false]
];
(async()=>{
 const executablePath=chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
 const opts=chrome?{enableExtensions:[ext]}:{enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext]};
 const b=await pup.launch({headless:true,pipe:true,executablePath,...opts});
 try{
 const p=await b.newPage(); await p.setRequestInterception(true);let name='',reads=0,allocation='';
 p.on('request',r=>{
   if(new URL(r.url()).pathname.includes('/wc/store/'))return r.respond({contentType:'application/json',body:JSON.stringify({coupons:allocation?[{code:allocation,totals:{total_discount:'1000',total_discount_tax:'0',currency_code:'USD',currency_minor_unit:2}}]:[]})});
   if(new URL(r.url()).pathname==='/cart.js'){reads++;return r.respond({status:429,headers:{'Retry-After':'120'},contentType:'application/json',body:'{}'});}
   const fr=name==='external form field',aria=name==='ARIA labelled field',tr=name==='Turkish Apply and discount field';
   const single=name==='button input outside form';
   const input='<input type="text" '+(fr?'form="f" ':'')+(aria?'aria-labelledby="lab" ':('name="'+(tr?'indirim':'discount')+'" '))+(name==='autocomplete one-time-code'?'autocomplete="one-time-code" ':'')+'>';
   const button=single?'<input type="button" value="Apply">':'<button type="button">'+(tr?'Uygula':'Apply')+'</button>';
   const form=single?input+button:(fr?input:'')+'<form id="f">'+(!fr?input:'')+button+'</form>';
   return r.respond({contentType:'text/html; charset=utf-8',body:(name==='rate-limited cart'?'<script id="shopify-features" type="application/json">{}</script>':'<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/">')+'<main><span id="lab">Promo code</span>'+form+'</main><p id="total">USD 100.00</p><p role="status"></p><aside></aside>'});
 });
 await p.goto('https://boot.example/cart');const worker=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
 const results=[];
 for(const [i,[test,wanted]] of cases.entries()){
   name=test;reads=0;allocation='';const host='qa-'+i+'.example',code='SAVE'+i;
   await p.goto('https://'+host+'/cart');await p.type('input[type=text]',code);
   await p.evaluate((test,code)=>{
    if(test==='transparent status')document.querySelector('[role=status]').style.opacity='0';
    document.querySelector('button,input[type=button]').addEventListener('click',()=>{
     if(['no response','rate-limited cart'].includes(test))return;
     document.querySelector('#total').textContent=(test==='currency changed'?'EUR':'USD')+' 90.00';
     const status=document.querySelector('[role=status]');
     status.textContent=test==='zero percent and incidental lower price'?'You saved 0% with '+code:test==='unrelated applied and pending chip'?'OTHER applied':code+' applied';
     if(test==='unrelated applied and pending chip')document.querySelector('aside').textContent=code+' ×';
     if(test==='late store rejection')setTimeout(()=>{status.textContent=code+' is invalid';document.querySelector('#total').textContent='USD 100.00';},1950);
    });
   },test,code);
   await wait(150);await p.click('button,input[type=button]');if(wanted||test==='autocomplete one-time-code')allocation=code;await wait(test==='rate-limited cart'?3200:test==='late store rejection'?2500:1600);
   const result=await worker.evaluate(async ({host,code})=>({saved:!!(await chrome.storage.local.get('coupon:'+host+':'+code))['coupon:'+host+':'+code],attempt:Object.values(await chrome.storage.session.get(null)).some(v=>v.code===code)}),{host,code});
   const pass=result.saved===wanted && (test!=='autocomplete one-time-code'||!result.attempt) && (test!=='rate-limited cart'||reads===1);
   results.push({test,wanted,...result,cartReads:reads,pass});console.log(pass?'PASS':'FAIL',test,result,reads);
   fs.writeFileSync('release-'+(chrome?'chrome':'brave')+'.json',JSON.stringify(results,null,2));
 }
 if(results.some(x=>!x.pass)) process.exitCode=1;
 }finally{await require('./close.cjs')(b);}
})().catch(e=>{console.error(e);process.exitCode=1;});

const puppeteer=require('puppeteer-core');
const fs=require('node:fs'),assert=require('node:assert/strict');
const ext=process.argv[2];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await puppeteer.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext],pipe:true,headless:true});
 try{
 const p=await b.newPage();let applied=false,rejected=false,submitResult='positive',scheduleEnd=0,t=Date.now(),zero=false;
 const code='CYCLE20';const receipt=[];
 await p.setRequestInterception(true);
 p.on('request',r=>{
  const path=new URL(r.url()).pathname;
  if(path==='/apply'){applied=submitResult==='positive';rejected=submitResult==='negative';return r.respond({body:'ok'});}
  if(path==='/cart.js'){
   const allocations=applied?[{type:'discount_code',title:code,total_allocated_amount:zero?0:1200}]:[];
   return r.respond({contentType:'application/json',headers:{date:new Date(t).toUTCString()},body:JSON.stringify({items:[{line_level_discount_allocations:[]}],cart_level_discount_applications:allocations,discount_codes:applied||rejected?[{code,applicable:applied}]:[]})});
  }
  const d=new Date(scheduleEnd);
  const schedule={set_end_date:!!scheduleEnd,end_year:d.getUTCFullYear(),end_month:d.getUTCMonth()+1,end_day:d.getUTCDate(),end_hour:d.getUTCHours(),end_minute:d.getUTCMinutes(),timezone:0};
  return r.respond({contentType:'text/html',body:`<script type="application/json" id="shopify-features">{}</script><form><label>Discount<input></label><button>Apply</button></form><p role="status"></p><section class="promo-code-item" x-countdown-data='${JSON.stringify(schedule)}'><span x-ref="code_value">${code}</span></section><script>document.forms[0].onsubmit=async e=>{e.preventDefault();await fetch('/apply',{method:'POST'});document.querySelector('p').textContent='Cart updated'};</script>`});
 });
 const visit=()=>p.goto('https://cycle.example/cart');
 await visit();const w=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
 const get=()=>w.evaluate(async()=> (await chrome.storage.local.get('coupon:cycle.example:CYCLE20'))['coupon:cycle.example:CYCLE20']);
 async function submit(){
  await visit();await p.type('input',code);await sleep(130);await p.click('button');
  await p.waitForFunction(()=>document.querySelector('p').textContent==='Cart updated');await sleep(2500);
 }
 scheduleEnd=Math.ceil((Date.now()+300000)/60000)*60000;
 await submit();const initial=await get();assert.equal(initial.confirmations,1);receipt.push('Earned first save on positive Shopify allocation');
 applied=false;rejected=false;submitResult='negative';await submit();assert.deepEqual(await get(),initial);receipt.push('Rejection with a future offer deadline preserves the saved record');
 applied=false;rejected=false;t=scheduleEnd+60000;await submit();assert.equal(await get(),undefined);receipt.push('Same-code retry with new rejection and elapsed merchant deadline retires the earned save');
 applied=false;rejected=false;submitResult='positive';zero=true;await submit();assert.equal(await get(),undefined);receipt.push('Zero allocation after reactivation cannot resurrect retired record');
 zero=false;applied=false;rejected=false;await submit();assert.equal((await get()).confirmations,1);receipt.push('Reactivation with real allocation saves the code again');
 fs.writeFileSync('shopify-cycle.json',JSON.stringify(receipt,null,2));console.log(receipt);
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

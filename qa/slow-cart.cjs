const pup=require('puppeteer-core');
const fs=require('node:fs');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const ext=process.argv[2],b=await pup.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',headless:true,pipe:true,enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
 const run=async (test,expected)=>{
 const page=await b.newPage();let appliedAt=0,reads=0,release;const submitted=new Promise(ok=>{release=ok;});page.on('console',m=>{if(m.text().startsWith('decision'))console.log(m.text());});
 await page.setRequestInterception(true);
 page.on('request',async r=>{
  const route=new URL(r.url()).pathname;
  if(route==='/apply'){appliedAt=Date.now();release();return r.respond({body:'ok'});}
  if(route.endsWith('/wc/store/v1/cart')){
   const first=++reads===1;
   if(first&&test!=='slow allocation'&&test!=='existing baseline')await submitted;
   const has=test==='existing baseline'||(first && ['no matching receipt','fast submit'].includes(test))||(appliedAt && (test!=='slow allocation'||Date.now()-appliedAt>10000));
   return r.respond({contentType:'application/json',body:JSON.stringify({coupons:has?[{code:'QA10',totals:{total_discount:'1000',total_discount_tax:'0',currency_code:'USD',currency_minor_unit:2}}]:[]})}).catch(()=>{});
  }
  const visible=test!=='no matching receipt';
  return r.respond({contentType:'text/html',body:'<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/"><form><label>Coupon<input></label><button>Apply</button></form><div class="cart_totals"><p id="total">$100</p><p role="status"></p><div id="couponrow"></div></div><script>document.forms[0].onsubmit=async e=>{e.preventDefault();await fetch("/apply",{method:"POST"});document.querySelector("#total").textContent="$90";document.querySelector("[role=status]").textContent="Coupon code applied successfully.";if('+visible+')document.querySelector("#couponrow").innerHTML=\'<a class="woocommerce-remove-coupon" data-coupon="qa10">Remove</a>\'}</script>'});
 });
 await page.goto('https://'+test.replaceAll(' ','-')+'.example/cart');const worker=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
 await page.type('input','QA10');if(test==='existing baseline'||test==='slow allocation')await wait(150);await page.keyboard.press('Enter');
 let saved=false;
 const end=Date.now()+(test==='slow allocation'?17000:3400);
 while(Date.now()<end){saved=await worker.evaluate(async host=>!!(await chrome.storage.local.get('coupon:'+host+':QA10'))['coupon:'+host+':QA10'],new URL(page.url()).hostname);if(saved)break;await wait(200);}
 await page.close();return {test,expected,saved,reads,pass:saved===expected};
 };
 const result=await Promise.all([run('fast submit',true),run('no matching receipt',false),run('existing baseline',false),run('slow allocation',true)]);fs.writeFileSync(process.argv[3],JSON.stringify(result,null,2));console.log(result);if(result.some(x=>!x.pass))process.exitCode=1;
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

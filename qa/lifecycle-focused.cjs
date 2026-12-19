const puppeteer=require('puppeteer-core');
const path=require('node:path'), assert=require('node:assert/strict'),fs=require('node:fs');
const dir=fs.mkdtempSync(path.join(process.cwd(),'test-profile-'));
const ext=process.argv[2], sleep=ms=>new Promise(r=>setTimeout(r,ms));
const launch=()=>puppeteer.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',userDataDir:dir,pipe:true,protocolTimeout:12000,headless:true,enableExtensions:true,args:['--load-extension='+ext,'--disable-extensions-except='+ext,'--disable-component-update','--no-first-run']});
async function tab(browser,site){
 console.log('Opening '+site);const p=await browser.newPage();await p.setRequestInterception(true);
 let applied='';
 p.allocate=code=>{applied=code;};
 p.on('request',r=>r.url().includes('/wc/store/') ? r.respond({contentType:'application/json',body:JSON.stringify({coupons:applied?[{code:applied,totals:{total_discount:'100',total_discount_tax:'0',currency_code:'USD',currency_minor_unit:2}}]:[]})}):
 r.respond({contentType:'text/html',body:'<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/"><aside id="total">100.00</aside><label>Discount code <input name="promo"></label><button>Apply</button><p role="status"></p>'}));
 await p.goto('https://'+site+'/checkout');return p;
}
const getWorker=async b=>(await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'))).worker();
const data=w=>w.evaluate(()=>chrome.storage.local.get(null));
const act=async(p,code)=>{await p.bringToFront();await p.type('input',code);await sleep(150);await p.click('button');await sleep(250);};
const show=async(p,msg)=>{p.allocate(msg.split(' ')[0]);await p.bringToFront();await p.$eval('p',(el,text)=>{el.textContent=text;document.querySelector("#total").textContent="90.00";},msg);await sleep(1600);};
(async()=>{
 let b=await launch();const passed=[];
 try{
  const a=await tab(b,'same.example'),other=await tab(b,'same.example');let w=await getWorker(b);
  await act(a,'SPLIT10');await show(other,'SPLIT10 applied');
  assert.equal(Object.keys(await data(w)).length,0);passed.push('Confirmation in another tab does not complete a pending attempt');
  await show(a,'SPLIT10 applied');for(let i=0;i<25&&!(await data(w))['coupon:same.example:SPLIT10'];i++)await sleep(200);assert.equal((await data(w))['coupon:same.example:SPLIT10'].code,'SPLIT10');
  const sub=await tab(b,'sub.same.example');await act(sub,'SPLIT10');await show(sub,'SPLIT10 applied');
  assert.equal(Object.keys(await data(w)).length,2);passed.push('Same code on distinct hostnames produces two store records');
  await act(other,'LATE10');
  const aged=await w.evaluate(async()=>{
   const [key,value]=Object.entries(await chrome.storage.session.get(null)).find(([,v])=>v.code==='LATE10');
   await chrome.storage.session.set({[key]:{...value,time:Date.now()-125000}});return true;
  });assert.ok(aged);
  await show(other,'LATE10 applied');assert.equal((await data(w))['coupon:same.example:LATE10'],undefined);passed.push('125-second-old pending record rejected (timestamp aged in the isolated profile)');
  console.log('Test profile restart');await b.close();b=await launch();await tab(b,'same.example');w=await getWorker(b);
  assert.equal(Object.keys(await data(w)).length,2);passed.push('Saved collection survives a complete Brave restart');
  assert.equal(Object.keys(await w.evaluate(()=>chrome.storage.session.get(null))).length,0);passed.push('Unconfirmed session attempts are cleared on browser restart');
  fs.writeFileSync('lifecycle.json',JSON.stringify(passed,null,2));console.log(passed.join('\n'));
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

// Hold the first Apply response until a newer tab has rejected the same code
// and the user has dismissed that rejection through the real popup.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const pup=require('puppeteer-core');
const channel=process.argv[2],chromeBrowser=channel==='chrome',prior=process.argv[3]==='previous';
const ext=path.resolve(prior?'previous':'packaged'),wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await pup.launch({headless:true,pipe:true,executablePath:chromeBrowser?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:chromeBrowser?[ext]:true,args:chromeBrowser?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
  const target=await b.waitForTarget(t=>t.url().endsWith('/background.js')),w=await target.worker();
  const store='shop.example',code='RETRY10',key='coupon:'+store+':'+code;
  const read=()=>w.evaluate(()=>chrome.storage.local.get(null));
  const seed={store,code,saved:Date.now()-86400000,confirmationId:'first',confirmations:1,money:{amount:7,currency:'USD'}};
  await w.evaluate(async data=>{
   await chrome.storage.local.set(data);globalThis.events=[];
   chrome.storage.onChanged.addListener((d,area)=>{
    if(area==='local')for(const [k,v] of Object.entries(d))if(k.startsWith('coupon:'))events.push(v.newValue?'write':'delete')
   });
  },{[key]:seed});
  let release;
  const gate=new Promise(r=>{release=r});
  async function checkout(slow){
   const p=await b.newPage();await p.bringToFront();await p.setRequestInterception(true);
   let acknowledge;
   const posted=new Promise(resolve=>{acknowledge=resolve});
   p.on('request',async r=>{
    const url=new URL(r.url()),respond=(body,type='text/html')=>r.respond({body,contentType:type}).catch(()=>{});
    if(url.hostname!==store)return respond('','text/plain');
    if(url.pathname==='/apply'){
     acknowledge(r.postData());
     if(slow)await gate;
     return respond('Coupon RETRY10 '+(slow?'has expired.':'is invalid.'),'text/plain');
    }
    if(url.pathname.includes('/wc/store/'))return respond('{"coupons":[]}','application/json');
    return respond('<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/"><form><label>Coupon<input name="couponcode"></label><button>Apply</button><p role="alert"></p></form><script>document.forms[0].onsubmit=async e=>{e.preventDefault();document.querySelector("p").textContent=await(await fetch("/apply",{method:"POST",body:document.querySelector("input").value})).text()}</script>');
   });
   await p.goto('https://'+store+'/cart');
   await p.type('input',code);await wait(200);
   await p.click('button');
   assert.equal(await Promise.race([posted,wait(4500).then(()=>null)]),code,'The store received the submitted code');
   return p;
  }
  const slow=await checkout(true);
  await checkout(false);
  const popup=await b.newPage();await popup.bringToFront();
  await popup.goto(new URL('popup.html',target.url()).href);
  await popup.waitForSelector('.keep',{visible:true,timeout:6000});
  await popup.click('.keep');
  await popup.waitForSelector('.keep',{hidden:true,timeout:4000});
  assert.deepEqual(await read(),{[key]:seed});
  await slow.bringToFront();release();
  await slow.waitForFunction(()=>document.querySelector('p').textContent.includes('expired'),{timeout:5000});
  await wait(3700);
  const data=await read(),events=await w.evaluate(()=>globalThis.events);
  const result={version:await w.evaluate(()=>chrome.runtime.getManifest().version),channel,kept:!!data[key],events};
  console.log(result);
  assert.deepEqual(events,[]);
  assert.deepEqual(data,{[key]:seed});
  fs.writeFileSync('two-tabs-'+(prior?'previous-':'')+channel+'.json',JSON.stringify(result,null,2));
 } finally {await require('./close.cjs')(b)}
})().catch(e=>{console.error(e);process.exitCode=1});

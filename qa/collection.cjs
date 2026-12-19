// Controlled Shopify carts and the actual popup. Look for transient writes too.
const fs=require('node:fs'),assert=require('node:assert/strict'),pup=require('puppeteer-core'),path=require('node:path');
const name=process.argv[2], chrome=name==='chrome',ext=path.resolve('packaged');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const tests=[
 ['cart','TRY',20900,[],209],['split','USD',0,[299,201],5],
 ['mirrored','USD',500,[300,200],5],['conflict','USD',500,[300,201],null],
 ['zero decimals','JPY',100000,[],1000],['three decimals','KWD',1250,[],1.25],
 ['missing currency',undefined,2000,[],null],['unknown currency','ZZZ',500,[],null],
 ['other sale','EUR',550,[],5.5],['stale allocation','USD',900,[],false],
 ['duplicate status','USD',0,[600],false],['rejected','USD',0,[],false]
];
(async()=>{
 const b=await pup.launch({headless:true,pipe:true,executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 const results={browser:name,checks:[]};
 try{
  const t=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().endsWith('/background.js'));
  const w=await t.worker();
  await w.evaluate(()=>{globalThis.written=[];chrome.storage.onChanged.addListener((changes,area)=>{
   if(area==='local')for(const [key,v] of Object.entries(changes))if(v.newValue)globalThis.written.push(key)
  })});
  for(const [index,[title,currency,order,lines,expected]] of tests.entries()){
   const p=await b.newPage(),code='WIN'+(100+index),host='cart'+index+'.example',key='coupon:'+host+':'+code;
   let post=false;
   await p.setRequestInterception(true);
   p.on('request',r=>{
    const response=(body,contentType)=>r.respond({contentType,body}).catch(()=>{});
    const url=new URL(r.url());
    if(url.pathname==='/apply'){post=true;return response('ok','text/plain')}
    if(url.pathname==='/cart.js'){
     const app={type:'discount_code',title:code.toLowerCase(),total_allocated_amount:order};
     const cart={currency,items:[],cart_level_discount_applications:[],discount_codes:[]};
     if(post){
      if(order)cart.cart_level_discount_applications.push(app);
      if(title==='other sale')cart.cart_level_discount_applications.push({...app,type:'automatic',total_allocated_amount:1500});
      cart.items=lines.map(amount=>({line_level_discount_allocations:[{amount,discount_application:app}]}));
      cart.discount_codes=[{code,applicable:expected!==false}];
      if(title==='duplicate status')cart.discount_codes.push({code,applicable:true});
     }
     return response(JSON.stringify(cart),'application/json');
    }
    return response('<script id="shopify-features" type="application/json">{}</script><form><label>Discount code<input></label><button>Apply</button></form><script>document.forms[0].onsubmit=async e=>{e.preventDefault();await fetch("/apply",{method:"POST"})}</script>','text/html')
   });
   await p.goto('https://'+host+'/cart');await p.type('input',code,{delay:25});await wait(225);await p.click('button');await wait(1500);
   const {row,writes}=await w.evaluate(async k=>({row:(await chrome.storage.local.get(k))[k],writes:globalThis.written.filter(x=>x===k).length}),key);
   assert(post);assert.equal(writes,Number(expected!==false),title);assert.equal(Boolean(row),expected!==false,title);
   if(row)assert.deepEqual(row.money,expected===null?null:{currency,amount:expected},title);
   results.checks.push({title,writes,amount:row?.money?.amount??null});
   await p.close();
  }
  const popup=await b.newPage();await popup.setViewport({width:390,height:560});
  await popup.goto(new URL('popup.html',t.url()).href);await popup.waitForSelector('#list li');
  await popup.click('#toggle-search');await popup.type('#search','WIN100');
  assert.equal(await popup.$$eval('#list li',a=>a.length),1);
  assert.match(await popup.$eval('.savings',e=>e.innerText),/TRY\s*209/);
  assert(await popup.$eval('.forget',e=>e.hidden));
  await popup.click('#edit');await popup.click('.forget');
  assert.equal(await popup.$eval('.prompt',e=>e.innerText),'Remove saved code?');
  await popup.screenshot({path:'edit-'+name+'.png'});
  await popup.click('#edit');assert(await popup.$eval('.forget',e=>e.hidden));
  await popup.click('#edit');assert.equal(await popup.$eval('.forget',e=>e.textContent),'Remove');
  await popup.click('.forget');await popup.click('.forget');
  await popup.waitForFunction(()=>!document.querySelector('#list li'));
  const all=await w.evaluate(()=>chrome.storage.local.get(null));
  assert.equal(Object.keys(all).length,8);assert.equal(all['coupon:cart0.example:WIN100'],undefined);
  results.popup=true;
  console.log('Verified',name,results.checks.length,'allocations and popup removal');
 }finally{fs.writeFileSync('collection-'+name+'.json',JSON.stringify(results,null,2));await require('./close.cjs')(b)}
})().catch(err=>{console.error(err);process.exitCode=1});

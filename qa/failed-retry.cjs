// Exercise the real popup and checkout watcher with isolated, intercepted stores.
const pup=require('puppeteer-core'), fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const channel=process.argv[2], chromeBrowser=channel==='chrome', ext=path.resolve('packaged');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const cases=['woo','shopify','bigcommerce','used','invalid-field','wrong','temporary','busy','stale','transient','edited','nested','mixed','timeout','conflict','unknown','expired','success','no-code','restriction','late-credit','second-unavailable','shopify-zero','shopify-conflict','shopify-expired','bigcommerce-hidden','bigcommerce-success'];
const log=[];
const extraExpiry=cases.slice(cases.indexOf('late-credit'));
const deletions=new Set(['expired','shopify-expired']);
(async()=>{
 const b=await pup.launch({protocolTimeout:20000,headless:true,pipe:true,executablePath:chromeBrowser?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:chromeBrowser?[ext]:true,args:chromeBrowser?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
  const t=await b.waitForTarget(t=>t.url().endsWith('/background.js')),worker=await t.worker();
  const base='moss.example',code='WELCOME10',key='coupon:'+base+':'+code,marker='failed:'+key;
  const other='coupon:trail.example:'+code;
  const saved={code,store:base,confirmations:2,saved:Date.UTC(2026,11,12),confirmationId:'original',money:{amount:12,currency:'SGD'}};
  const peer={...saved,store:'trail.example',confirmationId:'peer'};
  const get=()=>worker.evaluate(()=>chrome.storage.local.get(null));
  const seed=async row=>worker.evaluate(async v=>{await chrome.storage.local.clear();await chrome.storage.session.clear();await chrome.storage.local.set(v);globalThis.changes=[]},row);
  await worker.evaluate(()=>chrome.storage.onChanged.addListener((delta,area)=>{
   if(area==='local')for(const [k,v] of Object.entries(delta))if(k.startsWith('coupon:'))globalThis.changes?.push([k,v.newValue?'write':'delete']);
  }));
  const page=await b.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  let mode,posted,reads;
  const invalid='Coupon code WELCOME10 is invalid.',expired='Coupon "WELCOME10" has expired.';
  const messages={used:'Discount code WELCOME10 has already been used.',wrong:'Coupon WELCOME100 has expired.',temporary:'Coupon WELCOME10 requires a minimum spend of $50.',restriction:'WELCOME10 is not valid for these items.',busy:expired,edited:expired,transient:expired,nested:'<span>'+expired+'</span> For this cart only.',mixed:expired,expired,conflict:expired,success:'WELCOME10 applied',unknown:'Please try again later.', 'invalid-field':'Invalid code'};
  await page.setRequestInterception(true);
  page.on('request',r=>{
   const u=new URL(r.url()),reply=(body,type='text/html',status=200)=>r.respond({body,contentType:type,status}).catch(()=>{});
   if(u.hostname!==base)return reply('','text/plain',404);
   if(u.pathname==='/remote/v1/apply-code'){
    posted=r.method()==='POST' && r.postData()===code;
    return reply(JSON.stringify({message:extraExpiry.includes(mode)?expired:messages[mode]||invalid}),'application/json');
   }
   if(u.pathname==='/api/storefront/carts'){reads++;return reply(JSON.stringify([{currency:{code:'SGD'},id:'01234567-89ab-4def-a012-3456789abcde',coupons:[],cartAmount:100}]),'application/json')}
   if(u.pathname==='/cart.js'){reads++;return reply(JSON.stringify({items:[],cart_level_discount_applications:posted&&mode==='shopify-zero'?[{type:'discount_code',title:code,total_allocated_amount:0}]:[],discount_codes:posted?[{code,applicable:false}]:[]}), 'application/json')}
   if(u.pathname.includes('wc/store')){
    reads++;
    const credit=posted && (mode==='success'||(mode==='late-credit'&&reads>=3));
    return reply(JSON.stringify({coupons:credit?[{code,totals:{total_discount:'800',total_discount_tax:'0',currency_code:'SGD',currency_minor_unit:2}}]:[]}), 'application/json',posted&&(mode==='timeout'||(mode==='second-unavailable'&&reads>=3))?503:200);
   }
   const flags=mode.startsWith('shopify')?'<script id="shopify-features"></script>':mode.startsWith('bigcommerce')?'<section data-cart><div data-cart-content></div><div data-cart-totals></div></section>':'<meta name="generator" content="WooCommerce"><link rel="https://api.w.org/" href="/wp-json/">';
   return reply(flags+'<form><label>Discount code'+(mode==='mixed'?' or gift card':'')+'<input name="couponcode"></label><button>Apply</button><p role="alert">'+(mode==='stale'?invalid:'')+'</p></form><p role="status"></p>');
  });
  const popup=await b.newPage();popup.on('pageerror',e=>errors.push(e.message));
  await popup.setViewport({width:390,height:600,deviceScaleFactor:2});
  await popup.evaluateOnNewDocument(()=>{if(location.protocol!=='chrome-extension:')return;chrome.tabs.query=async()=>[{id:1}];chrome.tabs.sendMessage=async()=>'moss.example'});
  const open=async()=>{await popup.bringToFront();await popup.goto('about:blank');await popup.goto(new URL('popup.html',t.url()).href);await popup.waitForSelector('.code',{timeout:4500})};
  const review=()=>popup.waitForSelector('.keep',{visible:true,timeout:4000});
  const clear=()=>popup.waitForFunction(()=>!document.querySelector('.keep:not([hidden])'),{timeout:4000});
  const shot=async name=>{
   await popup.mouse.move(1,1);
   const height=await popup.evaluate(()=>{
    for(const e of document.querySelectorAll('body,.removal,li,button'))if(e.scrollWidth>e.clientWidth+1)throw Error('overflow');
    return Math.ceil(document.body.getBoundingClientRect().height);
   });
   await popup.screenshot({path:'retry-'+channel+'-'+name+'.png',clip:{x:0,y:0,width:390,height}});
  };
  async function submit(name){
   await page.bringToFront();mode=name;posted=false;reads=0;
   await page.goto('https://'+base+(mode.startsWith('bigcommerce')?'/cart.php':'/cart'));
   await page.evaluate(name=>{
    const f=document.querySelector('form');
    f.onsubmit=async e=>{
     e.preventDefault();
     const response=await fetch('/remote/v1/apply-code',{method:'POST',body:f.querySelector('input').value});
     const {message}=await response.json();
     const a=document.querySelector('[role=alert]');a.innerHTML=message;
     if(name==='bigcommerce-hidden')a.innerHTML+='<span hidden>only on selected items</span>';
     if(name==='shopify-conflict')for(const year of [2025,2099]){
       const node=document.createElement('div');node.className='promo-code-item';node.setAttribute('x-countdown-data',JSON.stringify({set_end_date:true,end_year:year,end_month:1,end_day:1,end_hour:0,end_minute:0,timezone:0}));
       node.innerHTML='<span x-ref="code_value">WELCOME10</span>';document.body.append(node);
     }
     if(name==='bigcommerce-success')document.querySelector('[role=status]').textContent='Coupon applied.';
     if(name==='transient')setTimeout(()=>a.textContent='',200);
     if(name==='busy')f.setAttribute('aria-busy','true');
     if(name==='edited')f.querySelector('input').value='OTHER';
     if(name==='conflict')document.querySelector('[role=status]').textContent='Coupon requires minimum spend';
    };
   },name);
   await page.type('input',code);await wait(160);await page.click('button');await wait(extraExpiry.includes(name)?3100:2350);
   assert(posted&&reads>=2,name+' cart reads');
   if(deletions.has(name)||['late-credit','second-unavailable'].includes(name))assert(reads>=3,name+' second cart read');
  }
  for(const name of cases){
   await seed(name==='no-code'?{[other]:peer}:{[key]:saved,[other]:peer});
   await submit(name);
   const data=await get(),events=await worker.evaluate(()=>globalThis.changes);
   assert.deepEqual(data[other],peer);
   const flagged=['woo','shopify','bigcommerce','invalid-field','used'].includes(name);
   assert.equal(Boolean(data[marker]),flagged,name+' prompt');
   if(name==='success')assert.equal(data[key].confirmations,3);
   else assert.deepEqual(data[key],(deletions.has(name)||name==='no-code')?undefined:saved,name);
   assert.deepEqual(events,deletions.has(name)?[[key,'delete']]:name==='success'?[[key,'write']]:[],name);
   log.push({name,flagged,events,reads});console.log('PASS',name);
   if(name==='woo'){
    await open();await review();await shot('light');
    await popup.emulateMediaFeatures([{name:'prefers-color-scheme',value:'dark'}]);await shot('dark');
    await popup.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}]);
    await open();await review();
    await popup.click('.forget');await popup.waitForSelector('.prompt',{visible:true});await shot('confirm');
    assert.deepEqual((await get())[key],saved);await popup.click('.cancel');await review();
    await popup.focus('.keep');await popup.keyboard.press('Enter');await clear();
    assert.deepEqual(await get(),{[key]:saved,[other]:peer});
    await open();await clear();await submit('woo');await popup.bringToFront();await review();await submit('success');await popup.bringToFront();await clear();
    assert.equal((await get())[key].confirmations,3);assert.equal((await get())[marker],undefined);
   }
   if(name==='bigcommerce'){
    await open();await review();await popup.click('.forget');await popup.click('.forget');
    await popup.waitForSelector('#empty:not([hidden])',{timeout:4000});
    assert.deepEqual(await get(),{[other]:peer});
   }
  }
  assert.deepEqual(errors,[]);
  fs.writeFileSync('failed-retry-'+channel+'.json',JSON.stringify({log,keep:true,cancel:true,restored:true,manual:true},null,2));
 }finally{await require('./close.cjs')(b)}
})().catch(e=>{console.error(e);process.exitCode=1});

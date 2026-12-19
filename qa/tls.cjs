const http = require('node:http');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const puppeteer = require(process.env.PUPPETEER_MODULE || 'puppeteer-core');
const wait = n => new Promise(resolve=>setTimeout(resolve,n));
(async()=>{
 let active,submitted,appliedAt,merchantURL,checkoutURL;
 const tls={key:fs.readFileSync('test-server.key'),cert:fs.readFileSync('test-server.crt')};
 const pinned='--ignore-certificate-errors-spki-list='+fs.readFileSync('test-server.pin','utf8').trim();
 const tables=(coupon,total)=>'<table aria-label="Cart summary">'+(coupon?'<tr><th>Discount code: '+coupon+'</th><td>-USD 10.00</td></tr>':'')+'<tr><th>Order total</th><td>USD '+total+'.00</td></tr></table>';
 const merchant=require('node:https').createServer(tls,(req,res)=>{
   res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','text/html');
   if(req.url==='/start'&&req.method==='POST'){submitted=true;appliedAt=Date.now();res.end();return;}
   if(req.url!=='/cart'){res.writeHead(404).end();return;}
   const allocation=submitted&&active.valid&&Date.now()-appliedAt>=(active.delay||0)?active.code:submitted&&active.reprice?'OTHER10':'';
   const summary=tables(allocation,allocation?90:100);
   res.end(summary+'<form><label>Discount code <input></label><button>Apply</button></form><script>document.forms[0].onsubmit=async e=>{e.preventDefault();let child='+ (active.child?'window.open("about:blank","_blank")':'null')+';await fetch("/start",{method:"POST"});if(child)child.location.href='+JSON.stringify(checkoutURL)+';else location.assign('+JSON.stringify(checkoutURL)+');};</script>');
 });
 const checkout=require('node:https').createServer(tls,(req,res)=>{
   res.setHeader('Content-Type','text/html');res.end(tables(active.code,90)+'<p role="status">'+active.code+' applied</p><a href="'+merchantURL+'/cart">Return to cart</a>');
 });
 for(const srv of [merchant,checkout])await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));
 merchantURL='https://127.0.0.1:'+merchant.address().port;checkoutURL='https://localhost:'+checkout.address().port;
 const ext=process.argv[2], chrome=process.env.QA_BROWSER==='chrome';
 const b=await puppeteer.launch(chrome?{headless:true,pipe:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',enableExtensions:[ext],args:[pinned]}:{headless:true,pipe:true,executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:true,args:[pinned,'--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
 const worker=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
 await worker.evaluate(()=>{globalThis.log=[];chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local')for(const x of Object.values(changes))if(x.newValue)globalThis.log.push(x.newValue.code);});});
 const results=[];let i=0;
 for(const config of [{valid:true},{valid:false,reprice:true},{valid:true,child:true},{valid:false,reprice:true,child:true},{valid:true,child:true,delay:4000},{valid:false,child:true,delay:4000}]){
  active={...config,code:'TRIP'+(++i)};submitted=false;const p=await b.newPage();await p.goto(merchantURL+'/cart');await p.type('input',active.code);await wait(180);
  const nav=active.child?b.waitForTarget(t=>t.url()===checkoutURL+'/'):p.waitForNavigation();await p.click('button');const dest=await nav;
  const counter=()=>worker.evaluate(async code=>({writes:globalThis.log.filter(c=>c===code).length,row:(await chrome.storage.local.get('coupon:127.0.0.1:'+code))['coupon:127.0.0.1:'+code]||null}),active.code);
  await wait(active.delay?9500:1700);const away=await counter();
  const payment=active.child?await dest.page():p;
  if(!active.child){await Promise.all([p.waitForNavigation(),payment.click('a')]);}
  await wait(1400);const returned=await counter();
  results.push({valid:active.valid,delay:active.delay||0,newTab:!!active.child,whileAway:away.writes,afterReturn:returned.writes,amount:returned.row?.money?.amount||null});
  if(active.child)await payment.close();await p.close();
 }
 fs.writeFileSync('tls-handoff-'+(chrome?'chrome':'brave')+'.json',JSON.stringify(results,null,2));console.log(results);
 for(const r of results){if(!r.valid)assert.equal(r.whileAway,0);assert.equal(r.afterReturn,r.valid?1:0);assert.equal(r.amount,r.valid?10:null);}
 }finally{await require('./close.cjs')(b);merchant.close();checkout.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});

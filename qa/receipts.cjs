const https=require('node:https'),fs=require('node:fs'),assert=require('node:assert/strict');
const pup=require(process.env.PUPPETEER_MODULE||'puppeteer-core');
const configs=[
 ['definition list','yes'],['French definition list','yes'],['wrong code list','no'],['broken list','no'],['duplicate list','no'],['hidden list','no'],
 ['named success','yes'],['Enter submit','yes'],['no visible success','yes'],['French field','yes'],
 ['shadow input','yes'],['mixed field coupon','yes'],['same-origin result','yes'],['gift tender','no'],
 ['unrelated price change','no'],['zero coupon','no'],['other coupon','no'],['currency switch','no'],
 ['unrelated partial reduction','no'],['already applied','no'],['expired','no'],['optimistic rollback','no'],['ambiguous summaries','no'],
 ['missing server receipt','no'],['no checkout action','no'],['declared amount without lower total','no']
];
let test,submitted,code,seen;
function summary(which) {
 const prior=test==='already applied';
 const applied=(submitted||prior);
 const currency=applied&&test==='currency switch'?'EUR':'USD';
 const row=applied && !['gift tender','unrelated price change','expired','optimistic rollback','missing server receipt'].includes(test);
 const label=test==='other coupon'?'OTHER':code;
 const amount=test==='zero coupon'?'USD 0.00':'−'+currency+' 10.00';
 const total=applied && !['declared amount without lower total','expired','optimistic rollback'].includes(test)?(test==='unrelated partial reduction'?'96.00':'90.00'):'100.00';
 if(test.endsWith('list')){
   const fr=test.startsWith('French');
   const line='<dt>'+(fr?'Code de réduction':'Discount code')+': '+(test==='wrong code list'?'OTHER':label)+'</dt><dd'+(test==='hidden list'?' hidden':'')+'>'+amount+'</dd>';
   return '<dl aria-label="'+(fr?'Récapitulatif du panier':'Cart summary')+'">'+(row?line+(test==='duplicate list'?line:test==='broken list'?'<dt>Bad</dt>':''):'')+'<dt>Total</dt><dd>'+currency+' '+total+'</dd></dl>';
 }
 const table='<table aria-label="Cart summary">'+(row?'<tr><th>Coupon code: '+label+'</th><td>'+amount+'</td></tr>':'')+'<tr><th>Order total</th><td>'+currency+' '+total+'</td></tr></table>';
 return table+(test==='ambiguous summaries'&&submitted?table:'');
}
const tls={key:fs.readFileSync('test-server.key'),cert:fs.readFileSync('test-server.crt')};
const pinned='--ignore-certificate-errors-spki-list='+fs.readFileSync('test-server.pin','utf8').trim();
const server=https.createServer(tls,(req,res)=>{
 const path=new URL(req.url,'https://localhost').pathname;
 res.setHeader('Cache-Control','no-store');
 if(req.method==='POST'&&path==='/apply'){submitted=true;res.end('ok');return;}
 if(req.method!=='GET'){res.writeHead(405).end();return;}
 if(!['/cart','/result'].includes(path)){res.writeHead(404).end();return;}
 seen.push(path);res.setHeader('Content-Type','text/html;charset=utf-8');
 const input='<form><label>'+(test==='mixed field coupon'||test==='gift tender'?'Discount code or gift card':test==='French field'?'Bon de réduction':'Promo code')+' <input></label><button>Apply</button></form>';
 res.end('<meta charset=utf-8>'+summary()+'<main></main><p role="status"></p><script>const root='+ (test==='shadow input'?'document.querySelector("main").attachShadow({mode:"open"})':'document.querySelector("main")')+';root.innerHTML='+JSON.stringify(input)+';root.querySelector("form").onsubmit=async e=>{e.preventDefault();await fetch("/apply",{method:"POST"});'+(test==='same-origin result'?'location.assign("/result");':'')+'document.querySelector("p").textContent='+JSON.stringify(test==='no visible success'?'':code+' applied successfully')+';};</script>');
});
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const base='https://127.0.0.1:'+server.address().port;
 const ext=require('node:path').resolve(process.argv[2]), chrome=process.env.QA_BROWSER==='chrome';
 const b=await pup.launch(chrome?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,pipe:true,enableExtensions:[ext],args:[pinned]}:{executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',headless:true,pipe:true,enableExtensions:true,args:[pinned,'--load-extension='+ext,'--disable-extensions-except='+ext]});
 try {
 const page=await b.newPage();const workerTarget=await b.waitForTarget(t=>t.url().endsWith('/background.js'));
 const w=await workerTarget.worker();await w.evaluate(()=>{globalThis.writes=[];chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local')for(const change of Object.values(changes))if(change.newValue)globalThis.writes.push(change.newValue.code);});});
 const results=[];let i=0;
 for(const [name,expected] of configs){
  test=name;submitted=false;seen=[];code='QA'+(++i);await page.goto(base+'/cart');

  const input=name==='shadow input'?'pierce/input':'input',button=name==='shadow input'?'pierce/button':'button';
  await page.type(input,code);await new Promise(ok=>setTimeout(ok,200));
  if(name!=='no checkout action'){if(name==='Enter submit')await page.keyboard.press('Enter');else await page.click(button);}
  await new Promise(ok=>setTimeout(ok,1400));
  const item=await w.evaluate(async code=>({row:(await chrome.storage.local.get('coupon:127.0.0.1:'+code))['coupon:127.0.0.1:'+code],written:globalThis.writes.includes(code)}),code);
  const pass=item.written===(expected==='yes') && (expected==='no'?!item.row:item.row?.money?.amount===10);
  results.push({test,expected,written:item.written,amount:item.row?.money||null,cartDocumentReads:seen.filter(p=>p==='/cart').length,pass});
  console.log(pass?'PASS':'FAIL',name,item.written);fs.writeFileSync('receipts-'+(chrome?'chrome':'brave')+'.json',JSON.stringify(results,null,2));
 }
 assert.ok(results.every(row=>row.pass));
 }finally{await require('./close.cjs')(b);server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;server.close();});

const fs=require('node:fs'),https=require('node:https'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const puppeteer=require(process.env.PUPPETEER_MODULE||'puppeteer-core');
let reason='coupon',mixed=false,posted=false;
const page=()=>'<form><label>'+(mixed?'Discount code or gift card':'Discount code')+'<input></label><button>Apply</button></form><p role=status></p><p id=total>100.00</p><script>document.forms[0].onsubmit=async e=>{e.preventDefault();let r=await (await fetch("/apply",{method:"POST",body:document.querySelector("input").value})).json();document.querySelector("#total").textContent=r.total;document.querySelector("p").textContent=r.message;};</script>';
const tls={key:fs.readFileSync('test-server.key'),cert:fs.readFileSync('test-server.crt')};
const pinned='--ignore-certificate-errors-spki-list='+fs.readFileSync('test-server.pin','utf8').trim();
const server=https.createServer(tls,(req,res)=>{
 if(req.url==='/apply'&&req.method==='POST'){posted=true;const discount=reason==='coupon'?10:0,other=reason==='coupon'?0:10;res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({total:(100-discount-other).toFixed(2),message:mixed?'SAVE10 applied':''}));}
 else res.writeHead(200,{'Content-Type':'text/html'}).end(page());
});
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const url='https://127.0.0.1:'+server.address().port+'/cart',ext=require('node:path').resolve(process.argv[2]);
 const b=await puppeteer.launch({executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',pipe:true,headless:true,enableExtensions:true,args:[pinned,'--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{const p=await b.newPage();let w;const rows=[];
 for(const pair of [false,true])for(const kind of ['coupon',pair?'gift card':'unrelated repricing']){
  reason=kind;mixed=pair;posted=false;await p.goto(url);if(!w)w=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
  const response=p.waitForResponse(r=>r.url().endsWith('/apply'));
  await p.type('input','SAVE10');await p.click('button');const bytes=await (await response).text();
  await p.waitForFunction(()=>document.querySelector('#total').textContent==='90.00');
  const html=await p.content(),saved=await w.evaluate(()=>chrome.storage.local.get(null));
  assert.ok(posted);assert.equal(Object.keys(saved).length,0);
  rows.push({field:pair?'mixed':'coupon',reason,discount:kind==='coupon'?10:0,merchantResponse:bytes,htmlSHA256:createHash('sha256').update(html).digest('hex'),saved:false});
 }
 for(const i of [0,2]){assert.equal(rows[i].merchantResponse,rows[i+1].merchantResponse);assert.equal(rows[i].htmlSHA256,rows[i+1].htmlSHA256);}
 fs.writeFileSync('ambiguous.json',JSON.stringify(rows,null,2));console.log('Two pairs had identical cart replies and rendered documents, with different underlying coupon allocations.');
 }finally{await b.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;server.close();});

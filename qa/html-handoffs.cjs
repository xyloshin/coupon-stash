// A store can return the coupon allocation only on a fresh HTML /cart GET
// and redirect without exposing any originating cart ID at the destination.
const pup=require('puppeteer-core'),fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const channel=process.argv[2],chrome=channel==='chrome',ext=path.resolve('packaged');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const b=await pup.launch({headless:true,pipe:true,executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try {
  const p=await b.newPage(),w=await(await b.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
  await w.evaluate(()=>{globalThis.htmlCartWrites=[];chrome.storage.onChanged.addListener((d,a)=>{
   if(a==='local')for(const k of Object.keys(d))if(k.startsWith('coupon:'))globalThis.htmlCartWrites.push(k);
  })});
  const rows=[];
  let host,code,match,posts,allocation,reads;
  await p.setRequestInterception(true);
  p.on('request',r=>{
   const u=new URL(r.url());
   const reply=body=>r.respond({body,contentType:'text/html'}).catch(()=>{});
   if(u.hostname===host&&u.pathname==='/apply'&&r.method()==='POST'&&r.postData()===code){
    posts++;allocation=match?code:'DIFFERENT';return reply('ok');
   }
   if(u.hostname===host&&u.pathname==='/cart'&&r.method()==='GET'){
    if(!r.isNavigationRequest())reads++;
    const row=allocation?'<tr><th>Discount code: '+allocation+'</th><td>-USD 10.00</td></tr>':'';
    return reply('<table aria-label="Cart summary">'+row+'<tr><th>Order total</th><td>USD '+(allocation?'90.00':'100.00')+'</td></tr></table>'+
      '<form><label>Promo code<input name="promo"></label><button>Apply</button></form><p id="total">100.00</p>'+
      '<script>document.forms[0].onsubmit=async e=>{e.preventDefault();await fetch("/apply",{method:"POST",body:document.querySelector("input").value});location.href="https://hosted-pay.example/result"}</script>');
   }
   if(u.hostname==='hosted-pay.example'&&u.pathname==='/result')
    return reply('<p role="status">'+code+' applied successfully</p><p id="total">90.00</p>');
   return r.abort().catch(()=>{});
  });
  for(let i=0;i<48;i++){
   host='merchant'+i+'.example';code='FAST'+i;match=i%2===0;posts=0;reads=0;allocation='';
   await p.goto('https://'+host+'/cart');await p.type('input',code);await wait(180);
   await Promise.all([p.waitForNavigation({waitUntil:'load',timeout:8000}),p.click('button')]);
   assert.equal(p.url(),'https://hosted-pay.example/result');await wait(600);
   const key='coupon:'+host+':'+code;
   const data=await w.evaluate(async k=>({record:(await chrome.storage.local.get(k))[k],
     events:globalThis.htmlCartWrites.filter(s=>s.endsWith(':'+k.split(':').pop()))}),key);
   const pass=posts===1&&reads>=2&&reads<=5&&(match?
     data.events.length===1&&data.events[0]===key&&data.record?.money?.amount===10&&data.record?.store===host:
     data.events.length===0&&!data.record);
   rows.push({host,code,match,posts,reads,events:data.events,pass});
   fs.writeFileSync('html-handoffs-'+channel+'.json',JSON.stringify(rows,null,2));
  }
  console.log(channel,rows.filter(r=>r.pass).length,'of',rows.length);assert(rows.every(r=>r.pass));
 }finally{await require('./close.cjs')(b)}
})().catch(e=>{console.error(e);process.exitCode=1});

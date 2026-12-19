const puppeteer=require('puppeteer-core'),fs=require('fs'),assert=require('assert/strict'),path=require('path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const cases=[
 ['valid',500,9500,500,true],
 ['no-total',null,9500,500,true],
 ['zero',0,10000,500,false],
 ['text-zero','0',10000,500,false],
 ['decimal-text-zero','0.00',10000,500,false],
 ['negative-total',-500,10000,500,false],
 ['exceeds-entire-discount',100,9900,500,false],
 ['exceeds-prior-unchanged',100,9900,500,false],
 ['smaller-than-total',800,9200,500,true],
 ['no-allocation',500,9500,0,false],
 ['stacked',800,9200,500,true],
 ['stacked-overspend',600,9400,500,false],
 ['mirror',500,9500,500,true],
 ['eligible-false',500,9500,500,false]
];
async function run(channel,dir){
 const ext=path.resolve(dir),chrome=channel==='chrome';
 const browser=await puppeteer.launch({headless:true,pipe:true,executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try{
 const w=await(await browser.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
 const version=await w.evaluate(()=>chrome.runtime.getManifest().version);
 const previous={confirmationId:'existing',store:'case7.example',code:'WIN5',confirmations:2,saved:Date.now()-3600000,money:{currency:'USD',amount:7}};
 await w.evaluate(d=>chrome.storage.local.set({'coupon:case7.example:WIN5':d}),previous);
 await w.evaluate(()=>{globalThis.log=[];chrome.storage.onChanged.addListener((c,area)=>{if(area==='local')log.push(...Object.keys(c))})});
 const jobs=[];
 for(const [idx,[name,total,price,allocation,expected]] of cases.entries()){
  const page=await browser.newPage(),host='case'+idx+'.example',code='WIN5';
  let posted=0,reads=0,initial=0;
  await page.setRequestInterception(true);
  page.on('request',r=>{
   const u=new URL(r.url());
   const respond=(body,contentType='text/html')=>r.respond({body,contentType}).catch(()=>{});
   if(u.pathname==='/apply'){posted++;return respond('ok','text/plain')}
   if(u.pathname==='/cart.js'){
    if(posted)reads++;else initial++;
    const old=name==='exceeds-prior-unchanged',other=old?100:(name==='smaller-than-total'&&posted?300:0);
    const apps=other?[{title:'Store sale',type:'automatic',total_allocated_amount:other}]:[];
    if(posted&&allocation)apps.push({title:code,type:'discount_code',total_allocated_amount:allocation});
    if(posted&&name.startsWith('stacked'))apps.push({title:'ALSO3',type:'discount_code',total_allocated_amount:300});
    const item={quantity:1,price:10000};
    if(posted&&name==='mirror')item.line_level_discount_allocations=[{amount:500,discount_application:apps[0]}];
    return respond(JSON.stringify({items:[item],currency:'USD',original_total_price:10000,
      total_price:posted?price:10000-other,total_discount:posted?total??undefined:other,cart_level_discount_applications:apps,discount_codes:posted?[{code,applicable:name!=='eligible-false'}]:[]}), 'application/json')
   }
   return respond('<script id="shopify-features" type="application/json">{}</script><form><label>Coupon code<input></label><button>Apply</button></form><script>document.forms[0].onsubmit=e=>{e.preventDefault();fetch("/apply",{method:"POST"})}</script>');
  });
  await page.goto('https://'+host+'/cart');await page.type('input',code,{delay:25});await wait(240);await page.click('button');
  jobs.push({page,key:'coupon:'+host+':'+code,info:()=>({name,total,price,allocation,expected,initial,posted,reads})});
 }
 await wait(20000);
 const rows=[];
 for(const job of jobs){
  const data=job.info();
  const {record,writes}=await w.evaluate(async k=>({record:(await chrome.storage.local.get(k))[k]||null,writes:log.filter(x=>x===k).length}),job.key);
  const initialRow=data.name==='exceeds-prior-unchanged'?previous:null;
  const preserved=initialRow?require('node:util').isDeepStrictEqual(record,initialRow):record===null;
  const pass=data.expected?writes===1&&record?.money?.amount===5:writes===0&&preserved;
  assert(data.initial>0&&data.posted===1&&data.reads>0);
  rows.push({...data,pass,writes,amount:record?.money?.amount??null,confirmations:record?.confirmations??0,preserved});
 }
 fs.writeFileSync('stress-'+channel+'-'+version+'.json',JSON.stringify(rows,null,2));
 console.log(channel,version,rows.filter(r=>!r.pass).map(r=>r.name));
 assert(rows.every(r=>r.pass),channel+' failed Shopify conflict regression');
 }finally{await require('./close.cjs')(browser)}
}
(async()=>{for(const c of ['chrome','brave'])for(const d of ['packaged'])await run(c,d)})().catch(e=>{console.error(e);process.exitCode=1});

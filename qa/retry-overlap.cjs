// Force the second allocation to beat the replacement of a stale rejection.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const puppeteer=require('puppeteer-core');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const channel=process.argv[2],chrome=channel==='chrome',ext=path.resolve('packaged');
const cases=['accepted','slow','persistent','cleared','other-code','other-notice','rollback','edited'];
(async()=>{
 const browser=await puppeteer.launch({headless:true,pipe:true,
   executablePath:chrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
   enableExtensions:chrome?[ext]:true,args:chrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
 try {
  const worker=await(await browser.waitForTarget(t=>t.url().endsWith('/background.js'))).worker();
  await worker.evaluate(()=>{
    globalThis.events=[];
    chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local')events.push(...Object.keys(changes))});
  });
  const jobs=[];
  for (const name of cases) {
   const page=await browser.newPage(),host='retry-'+name+'.example',code='RETRY5';
   const job={name,host,code,posts:0,reads:0};jobs.push(job);
   await page.setRequestInterception(true);
   page.on('request',req=>{
    const respond=(body,contentType='text/html')=>req.respond({body,contentType}).catch(()=>{});
    const route=new URL(req.url()).pathname;
    if(route==='/apply'){job.posts++;return respond(String(job.posts),'text/plain')}
    if(route==='/wp-json/wc/store/v1/cart'){
     const retry=job.posts===2;
     if(retry)job.reads++;
     const allocated=retry && (name!=='rollback'||job.reads<=2);
     return respond(JSON.stringify({coupons:allocated?[{code:name==='other-code'?'OTHER':code,
       totals:{currency_code:'USD',currency_minor_unit:2,total_discount:'500',total_discount_tax:'0'}}]:[]}),'application/json');
    }
    return respond(`<form><label>Coupon code<input></label><button>Apply</button></form><span role="status"></span>
     <script>const field=document.querySelector('input'),statusBox=document.querySelector('span');
     fetch('/wp-json/wc/store/v1/cart').then(r=>r.json()).then(()=>window.ready=true);
     document.forms[0].onsubmit=async e=>{
      e.preventDefault();const count=await(await fetch('/apply',{method:'POST'})).text();
      if(count==='1'){statusBox.textContent='Invalid code';return}
      const variant=${JSON.stringify(name)};
      setTimeout(()=>{
       if(variant==='edited')field.value='OTHER';
       statusBox.textContent=variant==='persistent'?'Invalid code':variant==='cleared'?'':variant==='other-notice'?'OTHER redeemed':'RETRY5 redeemed';
      },variant==='slow'?450:220);
     }</script>`);
   });
   await page.goto('https://'+host+'/cart');await page.waitForFunction(()=>window.ready,{timeout:4000});
   await page.type('input',code,{delay:20});await wait(200);await page.click('button');
   await wait(1300);
   assert.equal(await page.$eval('span',el=>el.textContent),'Invalid code');
   await page.click('button');
   console.log('Retried',name);
  }
  await wait(2550);
  const result=await worker.evaluate(async()=>({saved:await chrome.storage.local.get(null),writes:events}));
  const rows=jobs.map(({name,host,code,posts,reads})=>{
   const key='coupon:'+host+':'+code,item=result.saved[key],writes=result.writes.filter(k=>k===key).length;
   const wanted=['accepted','slow'].includes(name);
   return {name,posts,reads,writes,pass:posts===2&&reads>=1&&writes===Number(wanted)&&
     (wanted?item?.money?.amount===5&&item.confirmations===1&&Boolean(item.saved):!item)};
  });
  fs.writeFileSync('retry-overlap-'+channel+'.json',JSON.stringify(rows,null,2));
  console.log(rows);assert(rows.every(x=>x.pass));assert.equal(result.writes.length,2);
 }finally{await require('./close.cjs')(browser)}
})().catch(e=>{console.error(e);process.exitCode=1});

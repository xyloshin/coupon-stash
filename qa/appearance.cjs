// Controlled browser appearance and interaction checks against the extracted ZIP.
// Uses synthetic local records and mocks the active store and the clipboard.
const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const ext = path.resolve('packaged');
const name = process.argv[2];
assert(['brave','chrome'].includes(name));
const isChrome = name==='chrome';
const folder = path.resolve('appearance-'+name);
fs.mkdirSync(folder,{recursive:true});
const seed = {};
for(const [code,day,count,amount,store='moss.example'] of [
  ['MOSS15',13,3,18],['WELCOME10',10,1],['TAKE5',4,1,5],
  ['EARLY10',2,0],['CAMP20',8,2,21,'trail.example']
]) {
  seed['coupon:'+store+':'+code] = {
    store,code,confirmations:count,confirmationId:'test-'+day,saved:Date.UTC(2026,11,day),
    money:amount?{amount,currency:'SGD'}:null
  };
}

async function run() {
  const browser=await puppeteer.launch({headless:true,pipe:true,
    executablePath:isChrome?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    enableExtensions:isChrome?[ext]:true,
    args:isChrome?[]:['--load-extension='+ext,'--disable-extensions-except='+ext]});
  try {
    const target=await browser.waitForTarget(t=>t.url().endsWith('/background.js'));
    const w=await target.worker();
    const p=await browser.newPage();
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(6000);
    await p.setViewport({width:390,height:600,deviceScaleFactor:2});
    await p.emulateTimezone('Asia/Singapore');
    await p.evaluateOnNewDocument(()=>{
      if(location.protocol!=='chrome-extension:') return;
      chrome.tabs.query=async()=>[{id:1}];
      chrome.tabs.sendMessage=async()=>location.hash.slice(1)||'moss.example';
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{
        if(window.deny)throw Error('denied');
        window.copied=v;
      }}});
    });
    const url=new URL('popup.html',target.url()).href;
    for(const theme of ['light','dark']){
      const metrics={};
      await p.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme}]);
      await w.evaluate(async()=>{await chrome.storage.local.clear();await chrome.storage.session.clear()});
      await p.goto('about:blank');
      await p.goto(url);
      await p.waitForSelector('#empty:not([hidden])');
      const click=s=>p.click(s);
      async function snap(key){
        await p.mouse.move(1,1);
        await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
        const dims=await p.evaluate(()=>{
          const main=document.querySelector('main'),box=main.getBoundingClientRect();
          const rows=[...document.querySelectorAll('#list li')].map(el=>el.getBoundingClientRect());
          return {
            height:Math.ceil(document.body.getBoundingClientRect().height),width:document.body.scrollWidth,
            complete:rows.filter(r=>r.top>=box.top-.1&&r.bottom<=box.bottom+.1).length,
            overflow:[...document.querySelectorAll('li,.details,.headline,.savings,.reuse,.current-saving,.previous-saving,.meta,.code,nav,header,main,footer,#problem,.removal,button')].filter(el=>el.scrollWidth>el.clientWidth+1).length,
            background:getComputedStyle(document.documentElement).backgroundColor
          };
        });
        assert(dims.height<=600&&dims.width===390&&dims.overflow===0,JSON.stringify({key,dims}));
        metrics[key]=dims;
        await p.screenshot({path:path.join(folder,theme+'-'+key+'.png'),clip:{x:0,y:0,width:390,height:dims.height}});
      }
      await snap('empty');
      // Keep a two-row fixture that matches the selected branding preview.
      assert.equal(await p.title(),'Coupon Stash');
      assert.equal(await w.evaluate(()=>chrome.action.getTitle({})),'Coupon Stash');
      const preview=Object.fromEntries(Object.entries(seed).filter(([,r])=>['MOSS15','WELCOME10'].includes(r.code))
        .map(([k,r])=>[k,{...r,saved:Date.UTC(2026,11,r.code==='MOSS15'?14:12,3),
          money:r.money?{amount:18.5,currency:'SGD'}:null}]));
      await w.evaluate(d=>chrome.storage.local.set(d),preview);
      await p.waitForSelector('#list li:nth-child(2)');
      assert(await p.$eval('h1',el=>{
        const img=el.querySelector('img');
        return el.textContent==='Coupon Stash' && img.naturalWidth===128 && img.width===28 &&
          el.getBoundingClientRect().right < document.querySelector('#edit').getBoundingClientRect().left;
      }));
      await snap('brand');
      assert.equal(metrics.brand.height,314);
      await w.evaluate(d=>chrome.storage.local.set(d),seed);
      await p.waitForSelector('#list li:nth-child(3)');
      await snap('saved');
      assert.equal(metrics.saved.complete,3);
      assert.equal(await p.$eval('#store',el=>el.innerText),'moss.example');
      assert.equal(await p.$eval('#list li:nth-child(2) .history',el=>el.textContent),'');
      const tags = () => p.$$eval('li .savings',els=>els.map(el=>[
        el.closest('li').querySelector('.code').innerText,el.innerText.replace(/\s+/g,' ')
      ]));
      assert.deepEqual(await tags(),[['MOSS15','Saved SGD 18.00'],['TAKE5','Saved SGD 5.00']]);
      assert.equal(await p.$eval('#list .history',el=>el.innerText),'Worked 3 times');
      assert(await p.$$eval('.savings',els=>els.every(el=>{
        const row=el.closest('li');
        const tag=el.getBoundingClientRect();
        const code=row.querySelector('.code').getBoundingClientRect();
        return tag.left>code.right && tag.top<code.bottom && tag.right<row.querySelector('.copy').getBoundingClientRect().left;
      })));
      await click('#list .copy');
      await snap('copied');
      assert.equal(await p.evaluate(()=>window.copied),'MOSS15');
      const couponKey='coupon:moss.example:MOSS15';
      const readCoupon=()=>w.evaluate(async key=>(await chrome.storage.local.get(key))[key],couponKey);
      assert.deepEqual(await readCoupon(),seed[couponKey]);
      const reuse={...seed[couponKey],confirmationId:'fourth',saved:Date.now(),confirmations:4,
        money:{amount:12,currency:'SGD'},previousMoney:seed[couponKey].money};
      const update=record=>w.evaluate((key,row)=>chrome.storage.local.set({[key]:row}),couponKey,record);
      await update(reuse);
      await p.waitForSelector('.reuse:not([hidden])');
      const receipt=()=>p.$eval('.reuse',e=>e.innerText.replace(/\s+/g,' '));
      assert.equal(await receipt(),'Applied at checkout SGD 12.00 off Today 4th successful use Previous saving · SGD 18.00');
      await snap('reuse');
      await click('#list .copy');
      assert.deepEqual(await readCoupon(),reuse);
      assert.equal(await p.$eval('.history',e=>e.textContent),'4th successful use');
      await update({...reuse,money:null,previousMoney:{amount:1234,currency:'JPY'},confirmations:11});
      await p.waitForFunction(()=>document.querySelector('.history').textContent==='11th successful use');
      assert.match(await receipt(),/Previous saving · JPY 1,234/);
      assert(!/ off/.test(await receipt()));
      await update({...reuse,previousMoney:null,confirmations:22});
      await p.waitForFunction(()=>document.querySelector('.history').textContent==='22nd successful use');
      assert(!/Previous saving/.test(await receipt()));
      await update(seed[couponKey]);
      await p.waitForFunction(()=>document.querySelector('.history').textContent==='Worked 3 times');
      await p.evaluate(()=>window.deny=true);
      await click('#list li:nth-child(2) .copy');
      assert.equal(await p.evaluate(()=>getSelection().toString()),'WELCOME10');
      await snap('selected');
      await click('#toggle-search');
      await p.type('#search','camp');
      await snap('miss');
      await click('#broaden');
      assert.equal(await p.$eval('#search',el=>el.value),'camp');
      assert.equal(await p.$eval('#list .code',el=>el.innerText),'CAMP20');
      assert.deepEqual(await tags(),[['CAMP20','Saved SGD 21.00']]);
      await snap('match');
      await p.type('#search','xyz');
      assert.equal(await p.$eval('#broaden',el=>el.hidden),true);
      await snap('none');
      await click('#store');
      await p.keyboard.press('Escape');
      await click('#toggle-search');
      await p.type('#search','early');
      assert(await p.$eval('#earlier',el=>el.open));
      assert(await p.$eval('#empty',el=>el.hidden));
      await snap('earlier');
      await p.keyboard.press('Escape');
      await click('#all');
      await snap('all');
      await click('#store');
      await click('#edit');
      await click('#list .forget');
      await snap('remove');
      await click('#list .cancel');
      assert(await p.$eval('#list .forget',el=>el.textContent==='Remove'&&el===document.activeElement));
      assert.deepEqual(await w.evaluate(()=>chrome.storage.local.get(null)),seed);
      await click('#edit');
      await w.evaluate(()=>chrome.storage.session.set({storageProblem:true}));
      await p.waitForSelector('#problem:not([hidden])');
      await snap('storage');
      await p.evaluate(()=>document.querySelector('main').scrollTop=900);
      await snap('storage-bottom');
      await w.evaluate(()=>chrome.storage.session.clear());
      await p.waitForSelector('#problem[hidden]');
      await p.evaluate(()=>document.querySelector('main').scrollTop=0);
      const host='a-very-long-store-name-for-the-layout-test.example';
      const longCode={code:'MIDSEASON-EXTRA-LONG-CODE-2026',saved:Date.UTC(2026,11,13,4),store:'moss.example',confirmations:12,money:{amount:1234.56,currency:'SGD'}};
      await w.evaluate(d=>chrome.storage.local.set(d),{
        ['coupon:moss.example:'+longCode.code]:longCode,
        ['coupon:'+host+':WIN']:{...longCode,code:'WIN',store:host}
      });
      await p.waitForSelector('#list li:nth-child(4)');
      await snap('long');
      assert(await p.$eval('#list .savings',el=>el.getBoundingClientRect().top>=el.parentNode.querySelector('.code').getBoundingClientRect().bottom));
      await p.goto('about:blank');
      await p.goto(url+'#'+host);
      await p.waitForSelector('#list li');
      assert(await p.$eval('#list .domain',el=>el.offsetHeight>0));
      await snap('host');
      // Reject legacy, malformed, missing and non-positive amounts. A recheck
      // with unknown savings must clear a previously displayed value.
      const cases=[
        ['LEGACY',0,10,'USD'],['STRING','2',12,'USD'],['NONE',1,null,'USD'],
        ['NEGATIVE',1,-3,'USD'],['ZERO',1,0,'USD'],['BAD',1,20,'ZZZ'],
        ['INVALID',1,'10','SGD'],['TINY',1,0.0000001,'SGD'],
        ['YEN',2,1200,'JPY'],['DINAR',1,1.125,'KWD'],['SMALL',1,0.002,'USD']
      ];
      const rows=Object.fromEntries(cases.map(([code,confirmations,amount,currency],i)=>[
        'coupon:'+host+':'+code,{code,store:host,confirmations,saved:Date.now()+i,money:{amount,currency}}
      ]));
      rows['coupon:'+host+':WIN']={...longCode,code:'WIN',store:host,money:null};
      await w.evaluate(data=>chrome.storage.local.set(data),rows);
      await p.waitForFunction(n=>document.querySelectorAll('li').length===n,{},cases.length+1);
      assert.deepEqual(Object.fromEntries(await tags()),{
        YEN:'Saved JPY 1,200', DINAR:'Saved KWD 1.125', SMALL:'Saved USD 0.002'
      });
      metrics.saved.savingsCases=cases.length+1;
      // One saved code with an update waiting in session storage.
      await p.goto('about:blank');
      const key='coupon:moss.example:WELCOME10';
      await w.evaluate(async (key,row)=>{
        await chrome.storage.local.clear();
        await chrome.storage.local.set({[key]:row});
        await chrome.storage.session.set({storageProblem:true,['pending:'+key]:{
          ...row,confirmationId:'pending',saved:row.saved+60000
        }});
      },key,preview[key]);
      await p.goto(url);
      await p.waitForSelector('#problem:not([hidden])');
      await click('.forget');
      await snap('pending-removal');
      assert(await p.evaluate(()=>{
        const box=s=>document.querySelector(s).getBoundingClientRect();
        const message=box('#problem p'),retry=box('#retry');
        const remove=box('.forget'),cancel=box('.cancel'),prompt=box('.prompt');
        return message.right<retry.left && retry.top>=message.top && retry.bottom<=message.bottom &&
          prompt.right<cancel.left && cancel.right<remove.left && remove.top===cancel.top &&
          remove.bottom<box('footer').top && document.querySelector('#problem-title').innerText==='1 unsaved update' &&
          document.querySelector('.prompt').innerText==='Remove saved and pending copies?' &&
          document.querySelector('.forget').innerText==='Remove';
      }));
      await p.setViewport({width:320,height:600,deviceScaleFactor:2});
      const sizeStyle=await p.addStyleTag({content:'body {width:100%}'});
      await p.evaluate(()=>{
        const sizes=[...document.querySelectorAll('body *')].map(e=>[e,parseFloat(getComputedStyle(e).fontSize)]);
        for(const [e,size] of sizes){e.style.fontSize=size*1.25+'px';e.style.lineHeight=1.4}
      });
      const height=await p.evaluate(()=>{
        const box=s=>document.querySelector(s).getBoundingClientRect();
        if(box('#problem p').right>box('#retry').left || box('.prompt').bottom>box('.cancel').top ||
           box('.cancel').right>box('.forget').left || box('.forget').bottom>box('footer').top ||
           [...document.querySelectorAll('body,main,nav,header,button,#problem,.removal')].some(e=>
             e.scrollWidth>e.clientWidth+1 || e.scrollHeight>e.clientHeight+1))throw Error('Narrow layout overlap');
        return Math.ceil(box('body').height);
      });
      await p.screenshot({path:path.join(folder,theme+'-stress.png'),clip:{x:0,y:0,width:320,height}});
      await sizeStyle.evaluate(e=>e.remove());
      await p.setViewport({width:390,height:600,deviceScaleFactor:2});
      await click('.cancel');
      assert(await p.$eval('.forget',el=>el===document.activeElement&&el.textContent==='Remove'));
      assert(await p.$eval('.prompt',el=>el.hidden));
      await w.evaluate(()=>chrome.storage.session.set({'pending:coupon:moss.example:NEW10':{code:'NEW10'}}));
      await p.waitForFunction(()=>document.querySelector('#problem-title').innerText==='2 unsaved updates');
      assert.deepEqual(errors,[]);
      fs.writeFileSync(path.join(folder,theme+'.json'),JSON.stringify(metrics,null,2));
      console.log(name,theme,metrics.saved,Object.keys(metrics).length,'states');
    }
  } finally {await require('./close.cjs')(browser)}
}
run().catch(e=>{console.error(e);process.exitCode=1});

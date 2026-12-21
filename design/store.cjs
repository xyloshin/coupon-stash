// Run in a clean release workspace with packaged/ and appearance-chrome/ from QA.
// Set DEST to the output directory for the store graphics.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer-core');
const asset = file => 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
const manifest = JSON.parse(fs.readFileSync('packaged/manifest.json'));
assert.equal(manifest.name,'Coupon Stash');
const logo = asset('packaged/'+manifest.icons['128']);
const output = path.resolve(process.env.DEST);
const store = path.join(output,'store');
fs.mkdirSync(store,{recursive:true});
const bg='#F8F1E7', fg='#372319', accent='#087345';
const shots = [
 ['01-savings','saved','Keep the codes<br>that <em>worked.</em>','Coupon Stash saves a code when a supported store confirms your discount.'],
 ['02-search','match','Search by<br><em>store or code.</em>','Type a few letters to find a match across all your saved codes.'],
 ['03-copy','copied','Copy a code<br>and <em>try it again.</em>','Check when it last worked and how much you saved. Copy it in one click.'],
 ['04-reuse','reuse','It worked <em>again.</em>','Compare today’s discount with your previous saving.']
];
(async()=>{
 const browser=await puppeteer.launch({headless:true,pipe:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--disable-background-networking','--disable-component-update']});
 try {
  const p=await browser.newPage();
  await p.setOfflineMode(true);
  await p.setViewport({width:1280,height:800,deviceScaleFactor:1});
  for(const [id,key,title,description] of shots){
   const src=asset('appearance-chrome/light-'+key+'.png');
   await p.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;padding:0 76px 0 84px;height:800px;display:flex;justify-content:space-between;align-items:center;background:${bg};color:${fg};font:26px/1.42 system-ui,sans-serif}
    main{width:532px}header{display:flex;align-items:center;gap:12px;font:700 30px "Avenir Next",Arial,sans-serif;letter-spacing:-1px}
    header img{width:45px}h1{font-size:70px;line-height:1.07;font-weight:750;letter-spacing:-.045em;margin:44px 0 24px}
    em{font-style:normal;color:${accent}}p{max-width:462px;margin:0;letter-spacing:-.4px;opacity:.9;text-wrap:pretty}
    #popup{width:${key==="reuse"?506:560}px;height:auto;border-radius:16px;box-shadow:0 24px 52px -14px #24150434,0 2px 6px #2415040c,0 0 0 1px #8a74673d}
    </style><main><header><img src="${logo}" alt="">${manifest.name}</header><h1>${title}</h1><p>${description}</p></main><img id="popup" src="${src}" alt="Coupon Stash example"></html>`);
   await p.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode()))});
   assert(await p.evaluate(()=>{
    const shot=document.querySelector('#popup'),r=shot.getBoundingClientRect(),main=document.querySelector('main');
    return document.body.scrollWidth===1280&&document.body.scrollHeight===800&&r.top>=48&&r.bottom<=752&&
      main.getBoundingClientRect().right+20<r.left&&document.querySelector('h1').offsetHeight<=160&&
      Math.abs(r.width/r.height-shot.naturalWidth/shot.naturalHeight)<0.001;
   }),id);
   const buf=Buffer.from(await p.screenshot({path:path.join(store,id+'.png')}));
   assert.deepEqual([buf.readUInt32BE(16),buf.readUInt32BE(20),buf[24],buf[25]],[1280,800,8,2]);
   console.log(id,buf.length);
  }
  // Reuse the first screenshot's headline and the original wallet vector.
  const wallet='data:image/svg+xml;base64,'+fs.readFileSync(path.join(__dirname,'../design/chestnut.svg')).toString('base64');
  await p.setViewport({width:440,height:280});
  await p.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;width:440px;height:280px;display:flex;flex-direction:column;justify-content:center;padding:0 40px;background:${bg};color:${fg}}
    header{display:flex;align-items:center;gap:12px;font:700 31px "Avenir Next",Arial,sans-serif;letter-spacing:-1px}
    h1{font:750 53px/1.04 system-ui,sans-serif;letter-spacing:-.045em;margin:24px 0 0}em{font-style:normal;color:${accent}}
    </style><header><img src="${wallet}" width="48" height="48" alt="">${manifest.name}</header><h1>${shots[0][2]}</h1></html>`);
  await p.evaluate(async()=>{await document.fonts.ready;await document.images[0].decode()});
  assert(await p.evaluate(()=>{
    const h=document.querySelector('h1'),top=document.querySelector('header').getBoundingClientRect().top;
    return document.body.scrollWidth===440 && h.scrollWidth<=360 && h.offsetHeight<=112 &&
      top>=30 && h.getBoundingClientRect().bottom<=250;
  }),'Promo tile overflow');
  const tile=Buffer.from(await p.screenshot({path:path.join(store,'promo-440x280.png')}));
  assert.deepEqual([tile.readUInt32BE(16),tile.readUInt32BE(20),tile[24],tile[25]],[440,280,8,2]);
  await p.setViewport({width:128,height:128});
  await p.setContent(`<!doctype html><body style="margin:16px;background:transparent"><img src="${logo}" width="96" height="96">`);
  await p.evaluate(()=>document.images[0].decode());
  await p.screenshot({path:path.join(store,'icon-128.png'),omitBackground:true});
  await p.setViewport({width:640,height:400*shots.length});
  await p.setContent('<!doctype html><style>body{margin:0}img{display:block;width:640px;height:400px}</style>'+shots.map(([id])=>'<img src="'+asset(path.join(store,id+'.png'))+'">').join(''));
  await p.evaluate(()=>Promise.all([...document.images].map(i=>i.decode())));
  await p.screenshot({path:path.join(output,'Store-preview.png')});
 }finally{await require('../qa/close.cjs')(browser)}
})().catch(e=>{console.error(e);process.exitCode=1});

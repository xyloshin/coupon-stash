from pathlib import Path
import json,hashlib,subprocess,sys,os
from concurrent.futures import ThreadPoolExecutor
root=Path(__file__).resolve().parent
original=Path(sys.argv[1]).resolve()
extension=Path(sys.argv[2]).resolve()
def replace(text,a,b):
 assert text.count(a)==1,a
 return text.replace(a,b)
def run(which,reason):
 directory=root/(which+'-'+reason)
 directory.mkdir(exist_ok=True)
 s=(original/(which+'.cjs')).read_text()
 s=replace(s,'const cases = [',"""const hash=s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
 const reason=process.env.ACCOUNTING_MODE;
 let network=[],ledger=[],screens=[];
 async function snap(scope){
   screens.push(await scope.evaluate(()=>{
     const root=document.querySelector('main')?.shadowRoot||document;
     const rendered=(root.querySelector('main')||root.body||root).textContent;
     return {
       html:document.documentElement.outerHTML,
       shadow:document.querySelector('main')?.shadowRoot?.innerHTML||null,
       fields:[...root.querySelectorAll('input')].map(el=>[el.type,el.name,el.value]),
       status:root.querySelector('[role=status]')?.innerText,
       details:root.querySelector('#detail')?.innerHTML,
       total:root.querySelector('#total')?.innerText,
       source:location.href
     };
   }).then(snapshot=>({...snapshot,html:hash(snapshot.html),shadow:snapshot.shadow&&hash(snapshot.shadow)})));
 }
 const cases = [""")
 s=replace(s,"onsubmit=e=>{e.preventDefault();submissions++;const val=input.value;","""onsubmit=async e=>{e.preventDefault();submissions++;const val=input.value;
   const amount=(await (await fetch('/apply',{method:'POST',body:val})).json()).total;""")
 s=replace(s,"if(c.effective && !(c.kind==='retry'&&submissions===1))total.textContent='90.00';","total.textContent=amount;")
 s=replace(s,"const u=new URL(r.url());let body='';","""const u=new URL(r.url());let body='',type='text/html; charset=utf-8';""")
 s=replace(s,"if(u.pathname==='/result')body='<p role=\"status\">'+config.code+' applied successfully</p><p id=\"total\">90.00</p>';","""if(u.pathname==='/apply'&&r.method()==='POST') {
      const amount=config.kind==='retry'&&!ledger.length?0:10;
      const coupon=reason==='coupon'?amount:0;
      const other=reason==='repricing'?amount:0;
      ledger.push({submitted:r.postData(),coupon,other});
      body=JSON.stringify({total:(100-coupon-other).toFixed(2)});
      type='application/json';
    }else if(u.pathname==='/result') {
      const entry=ledger.at(-1);
      if(!entry)throw Error('Unexpected navigation without a submission');
      body='<p role="status">'+config.code+' applied successfully</p><p id="total">'+(100-entry.coupon-entry.other).toFixed(2)+'</p>';
    }""")
 s=replace(s,"try{await r.respond({status:200,contentType:'text/html; charset=utf-8',body});}catch{}","""if(['document','fetch','xhr'].includes(r.resourceType())){
       network.push([r.method(),r.url(),r.postData()||'',200,type,hash(body)]);
     }
     try{await r.respond({status:200,contentType:type,body});}catch{}""")
 s=replace(s,"config={code:'SAVE'+(100+i)","if(!wanted)continue; network=[];ledger=[];screens=[];config={code:'SAVE'+(100+i)")
 s=replace(s,"await scope.type(selector,config.code);","await snap(scope);await scope.type(selector,config.code);")
 s=replace(s,"if(kind==='retry'){await scope.click(button);await sleep(1580);}","await snap(scope);if(kind==='retry'){await scope.click(button);await sleep(1580);await snap(scope);}")
 s=replace(s,"const all=await worker.evaluate", "await snap(scope);const all=await worker.evaluate")
 s=replace(s,'results.push({name,wanted,actual,written,review:review?.code?.toUpperCase()===config.code.toUpperCase(),records:saved.length,fixtureTotal:verifiedTotal,pass:actual===wanted&&(wanted||!written)&&(!config.repeat||saved.length===1)});',"""if(!ledger.some(entry=>entry.coupon+entry.other===10))throw Error('No recorded price change');
     results.push({name,code:config.code,ledger:[...ledger],network:[...network],screens:[...screens],actual,written,fixtureTotal:verifiedTotal});""")
 (directory/'paired.cjs').write_text(s)
 with open(directory/'run.log','w') as log:
  res=subprocess.run(['node','paired.cjs',str(extension)],cwd=directory,env={**os.environ,'ACCOUNTING_MODE':reason},stdout=log,stderr=log)
 return (which,reason,res.returncode)
jobs=[(which,reason) for which in ['matrix','extra'] for reason in ['coupon','repricing']]
if '--compare-only' not in sys.argv:
 with ThreadPoolExecutor(max_workers=2) as pool:
  for result in pool.map(lambda args:run(*args),jobs):
   print(*result,flush=True)
   if result[2]:sys.exit(1)
rows=[]
for which in ['matrix','extra']:
 a=json.loads((root/(which+'-coupon')/(which+'.json')).read_text());b=json.loads((root/(which+'-repricing')/(which+'.json')).read_text())
 assert len(a)==len(b)
 for x,y in zip(a,b):
  assert x['name']==y['name']
  ar=lambda r:sorted(set(tuple(z) for z in r['network']))
  primary=lambda r:[z for z in r['network'] if z[0]=='POST' or z[1].endswith('/result')]
  result=dict(name=x['name'],code=x['code'],positiveCouponAmount=x['ledger'][-1]['coupon'],negativeCouponAmount=y['ledger'][-1]['coupon'],
    positiveTotal=x['fixtureTotal'],negativeTotal=y['fixtureTotal'],sameDOM=x['screens']==y['screens'],sameDistinctMerchantResponses=ar(x)==ar(y),
    sameSubmissionAndResultSequence=primary(x)==primary(y),sameFullRequestSequence=x['network']==y['network'],positiveWritten=x['written'],negativeWritten=y['written'])
  rows.append(result)
(root/'comparison.json').write_text(json.dumps(rows,indent=2))
print('pairs',len(rows),{k:sum(r[k] for r in rows) for k in ['sameDOM','sameDistinctMerchantResponses','sameSubmissionAndResultSequence','sameFullRequestSequence','positiveWritten','negativeWritten']})
assert len(rows)==27 and all(r['positiveCouponAmount']==10 and r['negativeCouponAmount']==0 and r['positiveTotal']==r['negativeTotal']=='90.00' and r['sameDOM'] and r['sameDistinctMerchantResponses'] and r['sameSubmissionAndResultSequence'] and not r['negativeWritten'] for r in rows)

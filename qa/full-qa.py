from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import json, os, subprocess, sys
work=Path(__file__).resolve().parent

out=work/'final-qa'
extension=str(work/'packaged')
jobs=[
 ('hosted','brave'),('hosted','chrome'),('shopify-test','brave'),('shopify-cycle','brave'),
 ('receipts','brave'),('receipts','chrome'),('tls','brave'),('tls','chrome'),
 ('release-cases','brave'),('release-cases','chrome'),('health','brave'),('provisional','brave'),('ambiguous','brave'),
 ('matrix','brave'),('extra','brave'),('backed-matrix','brave'),('backed-extra','brave'),('ordering','brave'),
 ('schedule-test','brave'),('slow-cart','brave'),('popup-test','brave'),('lifecycle-focused','brave')]
def run(job):
 name,browser=job
 log=out/(name+'-'+browser+'.log')
 filename=('hosted-fixtures' if name=='hosted' else name)+'.cjs'
 harness=work/filename
 args=['node',str(harness),extension]+([str(out/'slow-cart.json')] if name=='slow-cart' else [])
 env=dict(os.environ,QA_BROWSER=browser)
 with log.open('w') as fp:
  try:
   p=subprocess.run(args,cwd=out,stdout=fp,stderr=fp,timeout=420,env=env)
   code=p.returncode
  except subprocess.TimeoutExpired: code=124
 print(name,browser,code,flush=True)
 return [name,browser,code]
if __name__=='__main__':
 out.mkdir(exist_ok=True)
 for suffix in ('key','crt','pin'):
  dest=out/('test-server.'+suffix)
  if not dest.exists():dest.symlink_to(work/dest.name)
 with ThreadPoolExecutor(max_workers=3) as pool:
  results=list(pool.map(run,jobs))
 (out/'suite-exits.json').write_text(json.dumps(results,indent=2))
 sys.exit(any(r[2]!=0 for r in results))

"""Gate on observed browser storage. A harness exit code alone is insufficient."""
from pathlib import Path
import csv, json, hashlib, re, struct, subprocess, sys, zipfile
if not __debug__: raise RuntimeError('Run without Python optimization')
load=lambda name: json.loads(Path(name+'.json').read_text())
def check_pre_ship(browser):
 report=load('pre-ship-'+browser)
 assert report['version']=='0.5.10' and report['browser']==browser
 assert len(report['popup'])==len(set(report['popup']))==6
 cases={row['test']:row for row in report['carts']}
 assert len(report['carts'])==6 and set(cases)=={'order','line','previous','late','missing','string-zero'}
 assert cases['previous']['previousPreserved'] is True
 for name,row in cases.items():
  assert row['writes']==int(name in ('late','missing')),row
  assert row['reads']>={'late':2,'missing':1}.get(name,10),row

def check_privacy(browser):
 report=load('privacy-'+browser)
 assert report['browser']==browser and report['version']=='0.5.10' and report['incognito']=='not_allowed'
 rows=report['rows']
 blocked={'http','password','otp','payment','gift'}
 allowed={'coupon','mixed-coupon'}
 names=blocked|allowed|{'mixed-gift','mixed-rejected'}
 assert len(rows)==18 and {(r['platform'],r['name']) for r in rows}=={
  (platform,name) for platform in ('shopify','woo') for name in names}
 for r in rows:
  assert r['pass'] and not r['leak'] and r['unexpected']==0,r
  assert r['saved']==(r['name'] in allowed) and r['saves']==int(r['saved']),r
  if r['saved']: assert r['amount']==5,r
  if r['name'] in blocked: assert r['initial']==r['followup']==r['writes']==0,r
  else: assert r['initial']>0 and r['followup']>0,r

def check_appearance(browser):
 folder=Path('appearance-'+browser)
 states={'reuse','brand','saved','empty','copied','selected','miss','match','none','earlier','all','remove','storage','storage-bottom','long','host','pending-removal'}
 backgrounds=set()
 for theme in ['light','dark']:
  screens=load(str(folder/theme))
  assert set(screens)==states and screens['saved']['complete']==3
  assert screens['saved']['savingsCases']==12
  backgrounds.add(screens['saved']['background'])
  for key,dims in screens.items():
   assert dims['width']==390 and 0<dims['height']<=600 and dims['overflow']==0
   image=(folder/(theme+'-'+key+'.png')).read_bytes()
   assert struct.unpack('>II',image[16:24])==(780,2*dims['height'])
 assert len(backgrounds)==2

def check_consistency(browser):
 rows=load('consistency-'+browser)
 accepted={'shop-late','shop-price-only','shop-free','woo-rounded','woo-plain','woo-late','woo-rest'}
 rejected={'shop-flat','shop-missing-flat','shop-too-small','shop-overflow','woo-zero','woo-too-small',
           'woo-duplicate','woo-currency','woo-scale','woo-stacked','woo-extra-query'}
 assert len(rows)==len(accepted|rejected) and {r['name'] for r in rows}==accepted|rejected
 for row in rows:
  name=row['name']
  assert row['pass'] and row['posted']==1 and row['unexpected']==0,row
  assert row['writes']==int(name in accepted) and row['unchanged']==(name in rejected),row
  if name=='woo-extra-query':
   assert row['reads']==row['initial']==0,row
  else:
   minimum=10 if name in rejected else 2 if name.endswith('-late') else 1
   assert row['initial']>0 and row['reads']>=minimum,row

def check():
 jobs=load('final-qa/suite-exits')
 assert len(jobs)==len({(suite,browser) for suite,browser,_ in jobs})==22 and all(n==0 for _,_,n in jobs),jobs
 assert len(load('final-qa/lifecycle'))==5 and len(load('final-qa/shopify-cycle'))==5
 slow=load('final-qa/slow-cart')
 assert len(slow)==4 and all(x['pass'] and x['expected']==x['saved'] for x in slow)
 assert {x['test'] for x in slow if x['saved']}=={'fast submit','slow allocation'}
 ambiguous=load('final-qa/ambiguous')
 assert len(ambiguous)==4 and not any(x['saved'] for x in ambiguous)
 provisional=load('final-qa/provisional')
 assert len(provisional)==1 and provisional[0]['pass'] and not provisional[0]['saved'] and not provisional[0]['events']
 a=load('final-qa/matrix')+load('final-qa/extra')
 b=load('final-qa/backed-matrix')+load('final-qa/backed-extra')
 p=load('paired/comparison')
 u=load('observed-coupon-matrix')+load('observed-coupon-extra')
 controls=load('observed-other-matrix')+load('observed-other-extra')
 assert len(a)==len(b)==len({x['name'] for x in a})==54 and len(p)==len(u)==len({x['name'] for x in u})==27
 assert {x['name'] for x in p}=={x['name'] for x in u}=={x['name'] for x in a if x['wanted']}
 assert all(z['sameDOM'] and z['sameDistinctMerchantResponses'] and z['sameSubmissionAndResultSequence']
   and z['positiveCouponAmount']==10 and z['negativeCouponAmount']==0 and
   not z['negativeWritten'] and not z['positiveWritten'] for z in p)
 assert len(controls)==27 and all(x['name']==y['name'] for x,y in zip(u,controls))
 assert all(x['actual'] and x['written'] and x['records']==1 and x['reads']>=2 for x in u), [x['name'] for x in u if not x['actual']]
 assert all(not x['actual'] and not x['written'] and x['reads']>=2 for x in controls)
 assert all(not x['review'] for x in a+b+u+controls)
 for folder in ('rerun1/', 'rerun2/'):
  for mode,expected in [('coupon',True),('other',False)]:
   samples=sum((load(folder+'observed-'+mode+'-'+part) for part in ('matrix','extra')),[])
   assert [(x['name'],x['endpoint']) for x in samples]==[(x['name'],x['endpoint']) for x in u]
   assert all(x['mode']==mode and x['reads']>=2 and x['pass'] and x['actual']==x['written']==expected and
     x['records']==int(expected) and not x['review'] for x in samples), [x for x in samples if not x['pass']]
 for mode,expected in [('coupon',True),('other',False)]:
  samples=sum((load('locale/observed-'+mode+'-'+part) for part in ('matrix','extra')),[])
  assert len(samples)==27 and {x['name'] for x in samples}=={x['name'] for x in u}
  assert all(x['endpoint']=='/wp-json/wc/store/v1/cart' and x['reads']>=2 and x['pass'] and x['mode']==mode and
    x['written']==x['actual']==expected and x['records']==int(expected) and not x['review'] for x in samples)
 for part,route in [('extra','/wp-json/wc/store/v1/cart'), ('matrix','/api/storefront/carts')]:
  for mode in ('coupon','other'):
   rows=load('repeats-'+mode+'-'+part)
   assert [x['rep'] for x in rows]==list(range(36))
   for x in rows:
    expected=mode=='coupon'
    assert x['mode']==mode and x['endpoint']==route and x['fixtureTotal']=='90.00' and x['reads']>=2,x
    assert x['pass'] and not x['review'] and x['written']==x['actual']==expected and x['records']==int(expected),x
 for browser in ('brave','chrome'):
  assert load('two-tabs-'+browser)==dict(version='0.5.10',channel=browser,kept=True,events=[])
  continuity=load('continuity-'+browser)
  assert continuity['version']=='0.5.10' and not continuity['leak']
  audit=continuity['audit']
  assert not audit['leak'] and audit['local']>0 and audit['session']>=27
  attempts=continuity['rows']
  assert len(attempts)==len({(r['name'],r['kind']) for r in attempts})==27
  assert all(r['pass'] and r['actual']==r['want'] and r['initial']>=1 and r['reads']>=1 and r['posted']==1 for r in attempts)
  assert {k:sum(r['actual']==k for r in attempts) for k in ['keep','delete','write','warn']}==dict(keep=18,delete=2,write=5,warn=2)
  failed=load('failed-retry-'+browser)
  assert all(failed[k] for k in ('keep','cancel','restored','manual'))
  retries=failed['log']
  assert len(retries)==len({x['name'] for x in retries})==27
  assert {'late-credit','second-unavailable','shopify-conflict','shopify-zero','shopify-expired','expired',
          'bigcommerce-hidden','bigcommerce-success'} <= {x['name'] for x in retries}
  assert {x['name'] for x in retries if x['flagged']}=={'woo','shopify','bigcommerce','used','invalid-field'}
  for row in retries:
   if row['name'] in ('expired','shopify-expired','late-credit','second-unavailable'): assert row['reads']>=3
   action={'expired':'delete','shopify-expired':'delete','success':'write'}.get(row['name'])
   assert row['events']==([['coupon:moss.example:WELCOME10',action]] if action else []),row
  handoffs=load('html-handoffs-'+browser)
  assert len(handoffs)==len({r['host'] for r in handoffs})==48
  for i,r in enumerate(handoffs):
   assert r['pass'] and r['posts']==1 and 2<=r['reads']<=5 and r['match']==(i%2==0),r
   assert r['events']==(['coupon:'+r['host']+':'+r['code']] if r['match'] else [])
  decisions=load('checkout-decisions-'+browser)
  expected={'normal':['write'],'expired':['delete'],'new-rejected':[],'existing-rejected':[],
    'persistent':[],'corrected':['write'],'slow-retry':['write'],'quick-retry':['write'],
    'edited-retry':['write'],'rejected-retry':[],'late-retry':['delete','write']}
  assert len(decisions)==22
  assert {(r['mode'],r['platform']) for r in decisions}=={(m,p) for m in expected for p in ['woo','shopify']}
  for row in decisions:
   assert row['pass'] and row['events']==expected[row['mode']],row
   assert row['posts']==(2 if row['mode'].endswith('-retry') else 1)
   if row['mode']!='normal':assert row['reads']>=2
  check_consistency(browser)
  overlap=load('retry-overlap-'+browser)
  assert len(overlap)==8 and {x['name'] for x in overlap}=={
    'accepted','slow','persistent','cleared','other-code','other-notice','rollback','edited'}
  for row in overlap:
   positive=row['name'] in ('accepted','slow')
   assert row['pass'] and row['posts']==2 and row['writes']==int(positive) and row['reads']>=(3 if positive else 1),row
  check_pre_ship(browser)
  check_privacy(browser)
  stress=load('stress-'+browser+'-0.5.10')
  assert len(stress)==14 and all(row['pass'] for row in stress),stress
  assert {r['name'] for r in stress if r['writes']==1}=={'valid','no-total','smaller-than-total','stacked','mirror'}
  assert {r['name'] for r in stress if r['writes']==0 and r['preserved']}=={'exceeds-prior-unchanged','zero','text-zero','decimal-text-zero','negative-total','exceeds-entire-discount','no-allocation','eligible-false','stacked-overspend'}
  check_appearance(browser)
  calendar=load('calendar-'+browser)
  assert len(calendar)==len({x['name'] for x in calendar})==41
  assert {x['name'] for x in calendar if x['removed']}=={'after','at-end','other-store','structured','text','explicit'}
  assert all(x['posted'] and x['removed']==x['expected'] and x['deletions']==int(x['expected']) and
    (not x['removed'] or x['reads']>=2) for x in calendar)
  assert load('pending-popup-'+browser)==dict(removed=True,otherIntact=True,warningCleared=True,noResurrection=True)
  collection=load('collection-'+browser)
  assert collection['popup'] and len(collection['checks'])==12
  assert [row['amount'] for row in collection['checks']]==[209,5,5,None,1000,1.25,None,None,5.5,None,None,None]
  assert [row['writes'] for row in collection['checks']]==[1]*9+[0]*3
 assert len(load('recovery'))==24
 assert load('parallel-retries')==dict(traces=1536,expectedDeletes=592,preserved=944,withRestart=768,tiedStarts=768)
 for browser in ('chrome','brave'):
  guards=load('discovery-'+browser)
  assert len(guards)==len({x['name'] for x in guards})==35
  assert all(x['ok'] and x['found']==x['written']==x['wanted'] for x in guards)
  assert {x['name'] for x in guards if x['found']}=={'API without markup','localized JS cart','locale','locale with plain route'}
 assert all(x['records']==0 for x in controls)
 assert load('skip')==dict(noSave=True,noPrompt=True,noBadge=True)
 assert all(x['name']==y['name'] and x['wanted']==y['wanted'] for x,y in zip(a,b))

 assert sum(x['wanted'] for x in a)==27 and not any(x['written'] or x['actual'] for x in a)
 assert all(not x['written'] and not x['actual'] for x in a+b if not x['wanted'])
 assert all(not x['review'] for x in b if x['actual']), 'Verified entries must not request manual confirmation'
 assert all(x['pass'] for x in b), [x['name'] for x in b if not x['pass']]
 with open('capture.csv','w',newline='') as f:
  w=csv.writer(f)
  observed={x['name']:x for x in u}
  w.writerow(['Scenario','Expected valid','Original automatic save','Original receipt variant','Additional evidence source','Additional evidence save','Unrelated allocation saved'])
  for x,y in zip(a,b):
   item=observed.get(x['name'],{})
   w.writerow([x['name'],x['wanted'],x['actual'],y['actual'],item.get('endpoint',''),item.get('actual',''),False if item else ''])
 for browser in ['brave','chrome']:
  assert len(load('upgrade-'+browser)['tests'])>=12 and 'error' not in load('upgrade-'+browser)
  assert 'Re-upgrade kept the full collection' in load('upgrade-'+browser)['tests']
  assert load('upgrade-'+browser)['scale']['rows']==1001
  quota=load('quota-'+browser)
  assert quota['recoveredUses']==3 and quota['feedback'] and len(quota['tests'])==6 and 'error' not in quota
  for name,n in [('receipts',26),('release',13)]:
   results=load('final-qa/'+name+'-'+browser)
   assert len(results)==n and all(x['pass'] for x in results)
  assert len(set(load('final-qa/hosted-'+browser)))==18
  tls=load('final-qa/tls-handoff-'+browser)
  assert len(tls)==6 and {(r['delay'],r['newTab'],r['valid']) for r in tls}=={
    (delay,tab,ok) for delay,tab in [(0,False),(0,True),(4000,True)] for ok in (True,False)}
  assert all(r['whileAway']==r['afterReturn']==int(r['valid']) and r['amount']==(10 if r['valid'] else None) for r in tls)
 for prefix,tag in [('', 'brave'),('','chrome')]+([('cft/','chrome')] if Path('cft').is_dir() else []):
  e=load(prefix+'expiry-candidate-'+tag)
  assert len(e)==32 and all(x['ok'] and x['version']=='0.5.10' for x in e)
  assert {x['name'] for x in e if x['wasRemoved']}=={'legacy-expired','named-alert','expired'}
  assert sum(x['remaining'] for x in e)==28
  r=load(prefix+'rea-'+tag)
  assert len(r)==27 and all(x['ok'] for x in r)
  assert all(x['reads']==0 and not x['wrote'] for x in r[-7:])
 assert len(load('final-qa/shopify-results'))==14 and all(x['saved']==x['expected']==x['written'] for x in load('final-qa/shopify-results'))
 assert len(load('final-qa/ordering'))==8 and len(load('final-qa/health'))==26
 print('PASS for supported receipts and automatic-only operation. Unitemized controls skipped: 27/27. HTTPS receipts: 27/27. Separate enriched experiments: 27/27 in each of three runs. Redirects 72/72. Zero unrelated writes.')
def package():
 archive=Path('Coupon-Stash.zip')
 sha=lambda b:hashlib.sha256(b).hexdigest()
 z=zipfile.ZipFile(archive)
 assert z.testzip()==None and len(set(z.namelist()))==len(z.namelist())==16
 files={k:z.read(k) for k in z.namelist()}
 assert all(re.fullmatch(r'[a-z0-9_-]+\.(?:html|css|js|json|png)',n) for n in files)
 assert all(info.external_attr >> 16 == 0o100644 and not info.flag_bits & 1 for info in z.infolist())
 for folder in ['packaged','extension']:
  assert all(f.is_file() and not f.is_symlink() for f in Path(folder).iterdir())
  assert files=={f.name:f.read_bytes() for f in Path(folder).iterdir()}
 m=json.loads(files['manifest.json'])
 assert m['manifest_version']==3 and m['version']=='0.5.10' and m['permissions']==['storage']
 assert m['name']==m['action']['default_title']=='Coupon Stash'
 assert m['icons']==m['action']['default_icon']
 assert set(files)=={'manifest.json',*m['icons'].values(),*m['content_scripts'][0]['js'],m['background']['service_worker'],m['action']['default_popup'],'popup.css','popup.js'}
 for x,name in m['icons'].items():assert struct.unpack('>II',files[name][16:24])==(int(x),int(x))
 for k,v in files.items():
  if k.endswith('.js'):subprocess.run(['node','--check','packaged/'+k],check=True)
  if not k.endswith('.png'):
   assert not re.search(rb'-----BEGIN [^\n]+PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{28}|sk-[A-Za-z0-9_-]{25,}|AKIA[A-Z0-9]{16}|/Users/|/private/tmp/|[\w.-]+@[\w.]+\.[a-z]{2,}|\beval\(|new Function\(|<script[^>]+src=["\x27]https?://',v)
 prev=Path('previous')
 previous=json.loads((prev/'manifest.json').read_text())
 assert previous['version']=='0.5.9'
 assert m['incognito']=='not_allowed'
 assert m['content_scripts']==[dict(previous['content_scripts'][0],matches=['https://*/*'])]
 assert m==dict(previous,version='0.5.10')
 assert all(m[k]==previous[k] for k in ('permissions','background'))
 digest=sha(archive.read_bytes())
 if Path('integrity.json').exists():
  assert load('integrity')['zipSHA256']==digest,'Archive changed after initial verification'
 for folder in ('rerun1','rerun2','locale'):
  if Path(folder).exists():
   assert files=={f.name:f.read_bytes() for f in (Path(folder)/'packaged').iterdir()},folder
 result={'version':m['version'],'zipSHA256':digest,'bytes':archive.stat().st_size,'fileHashes':{k:sha(v)for k,v in files.items()},'changed':sorted(k for k in files if files[k]!=(prev/k).read_bytes()),'matchesSource':True,'unchangedPermissions':True,'httpsOnly':True,'incognitoDisabled':True,'syntaxChecks':sum(k.endswith('.js')for k in files),'basicPatternScan':'no matches','iconSizesVerified':True}
 Path('integrity.json').write_text(json.dumps(result,indent=2))
 print(digest)
if __name__=='__main__':
 package()
 if '--package-only' not in sys.argv: check()

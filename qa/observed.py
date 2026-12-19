"""Additional experiments only. Preserve the original unitemized and matched-pair tests."""
from pathlib import Path
import os,sys,subprocess,json
root=Path(__file__).resolve().parent
for part in ('matrix','extra'):
 s=(root/('backed-'+part+'.cjs')).read_text()
 i=s.index('  function cartTable()')
 j=s.index('  function checkout()',i)
 s=s[:i]+'''  const mode = process.env.LEDGER;
  const endpoints=['/wp-json/wc/store/v1/cart','/en/cart.js','/api/storefront/carts'];
  let endpoint='',reads=0,merchant='';
  function cartTable(){
    if(config.protocol==='http:') {
      // An independent HTTPS cart mirror is needed on public HTTP. Never
      // present an HTTP response itself as trustworthy discount evidence.
      const cartId='00000000-0000-4000-8000-000000000005';
      return '<link rel="canonical" href="https://'+merchant+'/cart"><table aria-label="Cart summary" data-cart-id="'+cartId+'"><tr><th>Total</th><td>USD 100.00</td></tr></table>';
    }
    return '<script>fetch('+JSON.stringify(endpoint)+').then(r=>r.json()).then(()=>window.cartReady=true)</script>';
  }
  function serverCart(){
    const usd={currency_code:'USD',currency_minor_unit:2};
    const code = allocated && (mode==='coupon'?allocated:'UNRELATED99');
    if(endpoint===endpoints[0])return {coupons:code?[{code,totals:{...usd,total_discount:'1000',total_discount_tax:'0'}}]:[]};
    if(endpoint===endpoints[1])return {items:[],cart_level_discount_applications:code?[{type:'discount_code',title:code,total_allocated_amount:1000}]:[]};
    return [{id:'00000000-0000-4000-8000-000000000005',cartAmount:code?90:100,currency:{code:'USD'},coupons:code?[{code,discountedAmount:10}]:[]}];
  }
''' +s[j:]
 s=s.replace("if(u.pathname==='/apply-coupon'", """if(config.protocol==='http:' && u.protocol==='https:' && u.hostname===merchant && u.pathname==='/cart'){
     reads++;
     const label=mode==='coupon'?allocated:'UNRELATED99';
     const line=allocated?'<tr><th>Discount code: '+label+'</th><td>-USD 10.00</td></tr>':'';
     const body='<table aria-label="Cart summary" data-cart-id="00000000-0000-4000-8000-000000000005">'+line+'<tr><th>Total</th><td>USD '+(allocated?'90.00':'100.00')+'</td></tr></table>';
     return r.respond({contentType:'text/html',body,headers:{'Access-Control-Allow-Origin':'http://'+merchant,'Access-Control-Allow-Credentials':'true'}});
   }
   if(u.pathname===endpoint){
     if(r.method()!=='GET') throw Error('Cart endpoint mutated');
     reads++;
     return r.respond({contentType:'application/json',body:JSON.stringify(serverCart())});
   }
   if(u.pathname==='/apply-coupon'""")
 s=s.replace("allocated='';submits=0;config=", "if(!wanted)continue; reads=0; endpoint=options.protocol?'secure HTML mirror':endpoints[i%3];merchant='store'+i+'.example'; allocated='';submits=0;config=")
 s=s.replace("  config={code:'BOOT'", "  endpoint=endpoints[0];config={code:'BOOT'")
 s=s.replace("   const go=()=>p.goto(origin+'/cart',{waitUntil:'load'});", """   const go=async()=>{await p.goto(origin+'/cart',{waitUntil:'load'});if(!config.protocol)await p.waitForFunction(()=>window.cartReady,{timeout:3500});};""")
 s=s.replace('results.push({name,wanted,actual,written,','results.push({name,mode,endpoint,reads,wanted:mode==="coupon",actual,written,')
 s=s.replace("fs.writeFileSync('backed-"+part+".json'", "fs.writeFileSync('observed-'+mode+'-"+part+".json'")
 s=s.replace("try{await r.respond({status:200,contentType:'text/html; charset=utf-8',body:cartTable()+body});}", """try{await r.respond({status:200,contentType:'text/html; charset=utf-8',body:(u.pathname==='/result'?'':cartTable())+body});}""")
 s=s.replace('pass:actual===wanted&&(wanted||!written)', 'pass:actual===(mode==="coupon")&&(mode==="coupon"||!written)')
 s=s.replace("actual===wanted?'OK':'FINDING'","actual===(mode==='coupon')?'OK':'FINDING'")
 s=s.replace('(!config.repeat||saved.length===1)', '(saved.length===(mode==="coupon"?1:0))')
 if sys.argv[1:]==['--locale']:
  # The storefront itself loads a localized Woo cart. Validate attribution
  # using the clean cart. The public HTTP fixture has no eligible Woo route.
  s=s.replace("JSON.stringify(endpoint)","JSON.stringify(endpoint+'?_locale=user')")
  s=s.replace('endpoints[i%3]','endpoints[0]').replace('if(!wanted)continue;','if(!wanted||options.protocol)continue;')
  s=s.replace("if(r.method()!=='GET')", "if(u.search && (reads!==0 || u.search!=='?_locale=user') && !config.repeat && !config.frame)throw Error('query replayed'); if(r.method()!=='GET')")
 target=root/('observed-'+part+'.cjs')
 target.write_text(s)
 for mode in (['coupon','other'] if sys.argv[1:]==['--locale'] else sys.argv[1:] or ['coupon','other']):
  subprocess.run(['node',str(target),str(root/'packaged')],cwd=root,env={**os.environ,'LEDGER':mode},check=True)

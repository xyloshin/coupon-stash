const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const path = require('node:path');
function store() {
  const data={};
  return {
    full:false,
    async get(key) {return structuredClone(key==null?data:{[key]:data[key]});},
    async set(values) {
      if (this.full) throw new Error('Quota exceeded');
      Object.assign(data,structuredClone(values));
    },
    async remove(key) {for (const k of [].concat(key)) delete data[k];}
  };
}
(async()=>{
 const results=[], local=store(), session=store();
 let listener,now=20000;
 const runtime={getURL:part=>'chrome-extension://extension/'+part,onMessage:{addListener(fn){listener=fn;}}};
 const ctx=vm.createContext({importScripts(){},chrome:{storage:{local,session},tabs:{onRemoved:{addListener(){}}},runtime},URL,Date:{now:()=>now}});
 for(const f of ['rules.js','background.js'])vm.runInContext(fs.readFileSync(path.join(process.argv[2],f),'utf8'),ctx);
 const merchant={url:'https://store.example/cart',documentId:'a',tab:{id:1},frameId:0};
 const key='coupon:store.example:TEST10', retry='pending:'+key;
 const val=async()=> (await local.get(key))[key];
 const send=(id,type,extra={},sender=merchant)=>new Promise(resolve=>{now++;listener({id,type,code:'TEST10',cartConfirmed:type==='confirmed',...extra},sender,resolve)});
 const ui=(type,extra={})=>send('ui',type,extra,{url:runtime.getURL('popup.html')});
 async function earn(id){await send(id,'attempt');await send(id,'confirmed');}
 // Verify the worker rejects disallowed contexts independently of manifest injection.
 await beginPrivacyCheck();
 async function beginPrivacyCheck(){
   const invalid=[
     {...merchant,url:'http://store.example/cart'},
     {...merchant,url:'http://127.0.0.1/cart'},
     {...merchant,tab:{id:1,incognito:true}}
   ];
   for (const sender of invalid){
     await send('private','attempt',{},sender);
     await send('private','confirmed',{},sender);
     assert.deepEqual(await session.get(null),{});
     assert.deepEqual(await local.get(null),{});
   }
   await send('valid','attempt');
   const active=await session.get(null);
   assert(active['attempt:1:0']);
   for (const sender of invalid){
     await send('valid','confirmed',{},sender);
     assert.deepEqual(await session.get(null),active);
     assert.deepEqual(await local.get(null),{});
   }
   await send('valid','supersede');
   results.push('HTTP and private tabs cannot initiate or confirm a save');
 }
 await earn('first');
 const initial=await val();assert.equal(initial.confirmations,1);
 local.full=true;await earn('pending');assert.equal((await session.get(retry))[retry].confirmationId,'pending');
 await send('expiry','attempt');await send('expiry','retired',{proof:'expired'});
 local.full=false;await ui('retry');assert.equal(await val(),undefined);
 assert.equal((await session.get(retry))[retry],undefined);
 results.push('Expiry cancels the queued save before retry');
 local.full=true;await earn('old');local.full=false;await earn('new');await ui('retry');
 const newer=await val();assert.equal(newer.confirmationId,'new');assert.equal(newer.confirmations,2);
 results.push('A stale queued write cannot overwrite a later confirmation');
 await send('new','forget',{key,saved:newer.saved});assert.deepEqual(await val(),newer);
 await ui('forget',{key,id:initial.confirmationId,saved:initial.saved});assert.deepEqual(await val(),newer);
 results.push('A content-script message and a stale popup cannot remove a later save');
 await send('check','attempt');await send('check','retired',{proof:'expired'},{...merchant,documentId:'other'});
 assert.deepEqual(await val(),newer);
 await send('check','retired',{proof:'schedule',offerEnd:now+3000,serverTime:now});assert.deepEqual(await val(),newer);
 results.push('Different document and unelapsed deadline preserve the exact entry');
 await ui('forget',{key,id:newer.confirmationId,saved:newer.saved});assert.equal(await val(),undefined);
 results.push('Explicit popup removal targets only the displayed revision');
 await send('temp','attempt',{dedicated:true});await send('temp','review');
 assert.equal(await ui('keep',{id:'temp',tabId:1}),false);assert.equal(await val(),undefined);
 results.push('The old review and keep messages cannot create a coupon');
 await earn('again');
 const edit=await val();
 await send('delayed','attempt');
 const other={...merchant,tab:{id:2},url:'https://other.example/cart'};
 await send('other','attempt',{},other);
 assert.equal(await ui('forget',{key,id:edit.confirmationId,saved:edit.saved}),true);
 await send('delayed','confirmed');
 assert.equal(await val(),undefined);
 await send('other','confirmed',{},other);
 assert.equal((await local.get('coupon:other.example:TEST10'))['coupon:other.example:TEST10'].confirmationId,'other');
 results.push('A delayed checkout cannot undo removal or cancel another store');
 await earn('fresh');const base=await val();
 assert.equal(base.confirmations,1);
 results.push('A fresh successful submission can earn the removed code again');
 local.full=true;await earn('queued');
 const queued=(await session.get(retry))[retry];
 const displayed={key,id:base.confirmationId,saved:base.saved};
 assert.equal(await ui('forget',displayed),false);
 assert.deepEqual(await val(),base);assert.deepEqual((await session.get(retry))[retry],queued);
 results.push('A stale popup cannot delete an unseen queued confirmation');
 assert.equal(await ui('forget',{...displayed,pendingId:queued.confirmationId,pendingSaved:queued.saved}),true);
 local.full=false;await ui('retry');
 assert.equal(await val(),undefined);assert.equal((await session.get(retry))[retry],undefined);
 assert.equal((await session.get('storageProblem')).storageProblem,undefined);
 results.push('Removing a displayed pending update prevents resurrection after retry');
 const marker='failed:'+key;
 await earn('verified');
 const original=await val(),revision={key,id:original.confirmationId,saved:original.saved};
 await send('denied','attempt',{dedicated:true});
 await send('denied','declined',{}, {...merchant,documentId:'unrelated'});
 assert.equal((await local.get(marker))[marker],undefined);
 await send('denied','declined');
 const marked=(await local.get(marker))[marker];assert.equal(marked.attempt,'denied');
 assert.deepEqual(await val(),original);
 assert.equal(await ui('forget',revision),false);
 await send('next','attempt',{dedicated:true});await send('next','declined');
 assert.equal(await ui('keep',{...revision,failureId:marked.attempt}),false);
 assert.equal(await ui('forget',{...revision,failureId:marked.attempt}),false);
 assert.equal(await ui('keep',{...revision,failureId:'next'}),true);
 await send('next','declined');
 assert.equal((await local.get(marker))[marker],undefined);assert.deepEqual(await val(),original);
 results.push('Keep, duplicate failures and stale popup actions respect the exact failed retry');
 await send('inflight','attempt',{dedicated:true});
 await send('later','attempt',{}, {...merchant,tab:{id:3}});await send('later','confirmed',{}, {...merchant,tab:{id:3}});
 await send('inflight','declined');
 assert.equal((await local.get(marker))[marker],undefined);assert.equal((await val()).confirmationId,'later');
 results.push('Late failure cannot put a warning on a newer success');
 local.full=true;
 await send('full','attempt',{dedicated:true});await send('full','declined');
 assert.equal((await local.get(marker))[marker],undefined);assert.equal((await val()).confirmationId,'later');
 assert.equal((await session.get(retry))[retry],undefined);assert.equal((await session.get('storageProblem')).storageProblem,undefined);
 results.push('A full disk cannot convert a failed retry into a pending coupon');
 local.full=false;
 const concurrent={...merchant,tab:{id:4}};
 const beforeOverlap=await val();
 const begin=(id,tab=merchant)=>send(id,'attempt',{dedicated:true},tab);
 await begin('older');await begin('newer',concurrent);
 await send('older','retired',{proof:'expired'});
 assert.deepEqual(await val(),beforeOverlap);
 results.push('Older expiry cannot delete under an in-flight retry');
 await send('older','declined');
 assert.equal((await local.get(marker))[marker],undefined);
 results.push('Older decline cannot flag an in-flight retry');
 await send('newer','declined',{},concurrent);
 assert.equal(await ui('keep',{key,id:beforeOverlap.confirmationId,saved:beforeOverlap.saved,failureId:'newer'}),true);
 await send('older','retired',{proof:'expired'});
 assert.deepEqual(await val(),beforeOverlap);
 results.push('Keep survives a delayed expiry from another tab');
 await send('newer','retired',{proof:'expired'},concurrent);
 assert.deepEqual(await val(),beforeOverlap);
 results.push('A warned attempt cannot change its mind and delete after Keep');
 await begin('late');await begin('closed',concurrent);await session.remove('attempt:4:0');
 await send('late','retired',{proof:'schedule',offerEnd:now-1,serverTime:now});
 assert.deepEqual(await val(),beforeOverlap);
 results.push('Closing the latest tab cannot reactivate an older deadline');
 await send('late','confirmed');
 assert.equal((await val()).confirmationId,'late');
 results.push('A genuine delayed credit remains eligible for saving');
 await begin('freshExpiry');await begin('otherStore',other);
 await send('freshExpiry','retired',{proof:'expired'});
 assert.equal(await val(),undefined);
 assert.equal((await local.get('coupon:other.example:TEST10'))['coupon:other.example:TEST10'].confirmationId,'other');
 results.push('Fresh expiry remains possible and another store is independent');
 await earn('stored');
 const stored=await val();
 local.full=true;
 for(let n=1;n<=3;n++){
   const id='queued-use-'+n;
   await begin(id);
   await send(id,'confirmed',{money:{amount:n,currency:'USD'}});
   await send(id,'confirmed');
   const pending=(await session.get(retry))[retry];
   assert.equal(pending.confirmations,n+1);
   assert.equal(pending.firstVerified,stored.firstVerified);
   assert.equal(pending.money.amount,n);
   assert.deepEqual(pending.previousMoney,n===1?null:{amount:n-1,currency:'USD'});
   await ui('retry');
   assert.deepEqual((await session.get(retry))[retry],pending);
   assert.deepEqual(await val(),stored);
 }
 const allUses=(await session.get(retry))[retry];
 local.full=false;await ui('retry');await ui('retry');
 assert.equal(allUses.confirmations,4);assert.deepEqual(await val(),allUses);
 assert.equal((await session.get(retry))[retry],undefined);
 results.push('A stored use plus three queued uses recover once each, with the latest amount');
 await begin('delayed-credit',concurrent);
 local.full=true;await earn('newer-credit');
 await send('delayed-credit','confirmed',{},concurrent);
 assert.equal((await session.get(retry))[retry].confirmationId,'newer-credit');
 local.full=false;await earn('latest-credit');await ui('retry');
 assert.equal((await val()).confirmations,6);
 assert.equal((await val()).confirmationId,'latest-credit');
 assert.equal((await val()).firstVerified,stored.firstVerified);
 results.push('Stale approvals cannot replace newer pending history and a fresh use extends it');
 const preserved=await val();
 await begin('expired-while-editing');
 await send('expired-while-editing','supersede');
 await send('expired-while-editing','retired',{proof:'expired'});
 assert.deepEqual(await val(),preserved);
 await begin('unrelated-document');
 await send('unrelated-document','supersede',{}, {...merchant,documentId:'different'});
 await send('unrelated-document','retired',{proof:'expired'});
 assert.equal(await val(),undefined);
 results.push('Only an exact same-document supersession cancels a pending expiry');
 fs.writeFileSync('recovery.json',JSON.stringify(results,null,2));console.log(results);
})().catch(err=>{console.error(err);process.exitCode=1;});

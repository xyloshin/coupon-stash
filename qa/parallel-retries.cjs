// Exhaust every response order for three overlapping submissions. Check
// intermediate writes too, so a later save cannot mask a transient deletion.
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const assert = require('node:assert/strict');
const scripts = ['rules.js','background.js'].map(f=>new vm.Script(
  fs.readFileSync(path.join(process.argv[2],f),'utf8'),{filename:f}));
const orders = ['123','132','213','231','312','321'];
const outcomes = ['confirmed','declined','expired','schedule'];
const key = 'coupon:shop.example:WIN10', marker = 'failed:'+key;
const original = {store:'shop.example',code:'WIN10',saved:100,confirmationId:'seed',confirmations:1};
const peer = {...original,store:'other.example'};
const other = 'coupon:other.example:WIN10';
function area(data={}) {
  return {
    data,
    async get(k){return structuredClone(k===null?data:{[k]:data[k]})},
    async set(v){Object.assign(data,structuredClone(v))},
    async remove(k){for(const id of [].concat(k))delete data[id]}
  };
}
async function check(order,actions,restart,tied) {
  const local=area({[key]:original,[other]:peer}),session=area();
  let listener,clock=1000;
  function boot(){
    const runtime={onMessage:{addListener(fn){listener=fn}}};
    const chrome={runtime,storage:{local,session},tabs:{onRemoved:{addListener(){}}}};
    const ctx=vm.createContext({chrome,URL,importScripts(){},Date:{now:()=>clock}});
    for(const script of scripts)script.runInContext(ctx);
  }
  boot();
  function send(i,action){
    const expiry=action==='expired'||action==='schedule';
    const msg={type:expiry?'retired':action,id:String(i),code:i===2?'win10':'WIN10',
      dedicated:true,cartConfirmed:action==='confirmed'};
    if(expiry)msg.proof=action;
    if(action==='schedule')Object.assign(msg,{offerEnd:900,serverTime:1100});
    const sender={url:'https://shop.example/cart',documentId:'p'+i,frameId:0,tab:{id:i}};
    return new Promise(resolve=>listener(msg,sender,resolve));
  }
  for(const i of [1,2,3]){if(!tied)clock++;await send(i,'attempt')}
  if(restart)boot();
  let credit=false,deleted=false,latest=false;
  for(const n of order){
    clock++;
    const i=Number(n),action=actions[i-1];
    if(!deleted && action==='confirmed')credit=true;
    if(i===3){
      latest=true;
      if(!credit && ['expired','schedule'].includes(action))deleted=true;
    }
    await send(i,action);
    assert.deepEqual(local.data[other],peer);
    assert.equal(!local.data[key],deleted);
    if(credit)assert(local.data[key]?.confirmations>1);
    if(!deleted&&!credit)assert.deepEqual(local.data[key],original);
    assert.equal(local.data[marker]?.attempt,latest&&!credit&&actions[2]==='declined'?'3':undefined);
  }
  return deleted;
}
(async()=>{
 const result={traces:0,expectedDeletes:0,preserved:0,withRestart:0,tiedStarts:0};
 for(const order of orders)for(const a of outcomes)for(const b of outcomes)for(const c of outcomes)
 for(const restart of [false,true])for(const tied of [false,true]){
   try{
     const deleted=await check(order,[a,b,c],restart,tied);
     result.traces++;result[deleted?'expectedDeletes':'preserved']++;
     result.withRestart+=Number(restart);result.tiedStarts+=Number(tied);
   }catch(error){console.error({order,a,b,c,restart,tied});throw error}
 }
 fs.writeFileSync('parallel-retries.json',JSON.stringify(result,null,2));console.log(result);
})().catch(err=>{console.error(err);process.exitCode=1});

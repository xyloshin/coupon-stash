const {readFileSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const results = [];
function store() {
  const data = new Map();
  return {
    async get(key) { return structuredClone(key == null ? Object.fromEntries(data) : {[key]:data.get(key)}); },
    async set(items) { for(const [key,item] of Object.entries(items)) data.set(key,structuredClone(item)); },
    async remove(keys) { for(const key of [].concat(keys)) data.delete(key); }
  };
}
(async()=>{
  const ext = process.argv[2];
  const storage = {local:store(),session:store()};
  let listener, time = 5000;
  const context = vm.createContext({URL,Date:{now:()=>time},importScripts:()=>{},chrome:{storage,runtime:{onMessage:{addListener:fn=>listener=fn}},tabs:{onRemoved:{addListener:()=>{}}}}});
  for (const file of ['rules.js','background.js']) vm.runInContext(readFileSync(join(ext,file),'utf8'),context);
  const key = 'coupon:shop.example:SAVE';
  const value = async()=>(await storage.local.get(key))[key];
  const send = (tab,id,type,extra={}) => new Promise(res=>listener({id,type,cartConfirmed:type==='confirmed',code:'SAVE',...extra}, {url:'https://shop.example/cart',frameId:0,tab:{id:tab},documentId:'page'+tab},res));
  const start = (tab,id) => {time++;return send(tab,id,'attempt');};
  await start(1,'older');await start(2,'newer');await send(2,'newer','confirmed');await send(1,'older','retired',{proof:'expired'});
  assert.equal((await value()).confirmationId,'newer');results.push('An earlier attempt cannot retire a more recently verified coupon');
  await start(1,'still-pending');await start(2,'retiring');await send(2,'retiring','retired',{proof:'expired'});await send(1,'still-pending','confirmed');
  assert.equal(await value(),undefined);results.push('A delayed confirmation from an earlier tab cannot resurrect a retired coupon');
  await start(1,'valid');await send(1,'valid','confirmed');const saved=await value();
  await start(2,'unknown');await send(2,'unknown','retired');assert.deepEqual(await value(),saved);results.push('Unproven retirement rejected');
  await start(2,'future');await send(2,'future','retired',{proof:'schedule',offerEnd:time+1000,serverTime:time});
  assert.deepEqual(await value(),saved);results.push('Future scheduled end cannot delete an entry');
  // An optimistic label lacks a cart allocation. It must never write in the first place.
  await start(2,'optimistic');await send(2,'optimistic','confirmed',{cartConfirmed:false});
  assert.deepEqual(await value(),saved);
  await send(2,'optimistic','rejected');
  assert.deepEqual(await value(),saved);results.push('An optimistic label then a decline preserves the prior success count and date');
  await start(2,'reused');await send(2,'reused','retired',{proof:'schedule',serverTime:time,offerEnd:saved.saved-1000});assert.deepEqual(await value(),saved);
  results.push('A more recent verified use protects a reissued code against an older offer deadline');
  await start(2,'verified');await send(2,'verified','confirmed');
  const latest=await value();assert.equal(latest.confirmations,2);
  await send(2,'verified','rejected');await send(2,'verified','retired',{proof:'invalid'});
  assert.deepEqual(await value(),latest);
  results.push('A generic rejection cannot undo a verified repeat use');
  await start(2,'fresh');await send(2,'fresh','confirmed',{code:'SAVE'});
  const fresh=await value();assert.equal(fresh.confirmations,3);
  await send(2,'fresh','retired',{proof:'expired'});assert.deepEqual(await value(),fresh);
  results.push('An attempt that already succeeded cannot expire its own save');
  console.log(results);writeFileSync('ordering.json',JSON.stringify(results,null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});

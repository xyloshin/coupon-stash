// Exercise the release worker across restarts with isolated, in-memory storage.
// No browser, account or live merchant is involved.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const root = path.resolve(process.argv[2] || 'packaged');
const scripts = ['rules.js', 'background.js'].map(name =>
  new vm.Script(fs.readFileSync(path.join(root, name), 'utf8'), {filename:name}));
const code = 'TEST-MIXED-21';
const key = 'coupon:store.example:' + code;
const merchant = {url:'https://store.example/cart', frameId:0, tab:{id:3}, documentId:'cart'};
const checkout = {...merchant, url:'https://checkout.example/pay', documentId:'pay'};
const popup = {url:'chrome-extension://test/popup.html'};
const baseline = {checkoutOrigin:'https://checkout.example', receiptTotal:{cartKey:'synthetic'},
  receiptURL:'https://store.example/cart'};
const absent = values => assert(!JSON.stringify(values).toUpperCase().includes(code),
  'Mixed-field value exposed before confirmation or during handoff');
function area() {
  const data = {}, history = [];
  return {
    data, history,
    async get(k) {return structuredClone(k == null ? data : {[k]:data[k]});},
    async set(changes) {
      history.push(structuredClone(changes));
      Object.assign(data, structuredClone(changes));
    },
    async remove(keys) {for (const k of [].concat(keys)) delete data[k];}
  };
}
const local = area(), session = area();
let now = 10000, listener;
function restart() {
  const chrome = {
    storage:{local,session},
    tabs:{onRemoved:{addListener(){}}},
    runtime:{getURL:name=>'chrome-extension://test/'+name,onMessage:{addListener(fn){listener=fn;}}}
  };
  const ctx = vm.createContext({chrome, URL, TextEncoder, crypto, importScripts(){}, Date:{now:()=>now}});
  for (const script of scripts) script.runInContext(ctx);
}
function send(sender,type,id,extra={}) {
  now++;
  return new Promise(resolve => listener({type,id,...extra},sender,resolve));
}
const submit = (id, options={}) => send(merchant,'attempt',id,{mixed:true,code,baseline,...options});
const resume = sender => send(sender,'resume',null,{referrerOrigin:'https://store.example'});
const confirm = (sender,id,value) => send(sender,'confirmed',id,{code:value,cartConfirmed:true});
(async()=>{
  restart();
  await submit('first');
  const before = await session.get(null);
  assert(before['attempt:3:0']);
  absent(session.history);
  restart();
  assert.deepEqual(await session.get(null),before);
  const returned = await resume({...merchant,documentId:'second'});
  assert(returned && returned.id==='first');
  absent(returned);
  await confirm(merchant,'first','UNRELATED');
  assert.deepEqual(local.history,[]);
  absent(session.history);
  await submit('second');
  assert.notEqual(session.data['attempt:3:0'].digest, before['attempt:3:0'].digest);
  restart();
  assert.equal(await resume({...checkout,url:'https://other.example/pay'}),null);
  const transfer = await resume(checkout);
  assert(transfer && transfer.handoff && transfer.id==='second');
  absent(transfer);
  absent(session.history);
  await confirm(checkout,'second','OTHER');
  assert.deepEqual(local.history,[]);
  await confirm(checkout,'second',code);
  assert.equal(local.data[key]?.confirmations,1);
  assert.equal(local.data[key].store,'store.example');
  absent(session.history);
  await submit('third');
  restart();
  const row = local.data[key];
  assert.equal(await send(popup,'forget',row.confirmationId,{key,saved:row.saved}),true);
  assert.equal(session.data['attempt:3:0'],undefined);
  await confirm(merchant,'third',code);
  assert.equal(local.data[key],undefined);
  absent(session.history);

  // A handoff from a coupon-only field must also omit the original input.
  await submit('fourth',{mixed:false});
  const direct = await resume(checkout);
  assert(direct && direct.handoff);
  absent(direct);
  console.log('Mixed-field privacy, worker restart, checkout handoff and removal checks passed');
})().catch(error=>{console.error(error);process.exitCode=1;});

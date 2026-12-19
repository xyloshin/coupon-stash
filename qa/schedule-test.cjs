const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const source=fs.readFileSync(path.join(process.argv[2],'shopify.js'),'utf8');
const schedule={set_end_date:true,end_year:2026,end_month:4,end_day:1,end_hour:0,end_minute:0,timezone:-4};
const card=(code,values)=>({querySelectorAll:()=>[{textContent:code}],getAttribute:()=>JSON.stringify(values)});
const end=Date.UTC(2026,3,1,4), good=card('SAVE',schedule);
const cases=[
 ['Merchant timezone determines end instant',[good],end],
 ['Date belongs to a different code',[card('SAVE20',schedule)],null],
 ['No enabled expiry',[card('SAVE',{...schedule,set_end_date:false})],null],
 ['Calendar date is impossible',[card('SAVE',{...schedule,end_month:2,end_day:30})],null],
 ['Unknown time zone',[card('SAVE',{...schedule,timezone:null})],null],
 ['Conflicting end dates',[good,card('SAVE',{...schedule,end_day:3})],null],
 ['A current unbounded offer overrides an old one',[good,card('SAVE',{...schedule,set_end_date:false})],null],
 ['Identical responsive copies',[good,good],end]
];
for (const [name,cards,expected] of cases) {
 const context=vm.createContext({document:{querySelectorAll:()=>cards}});
 assert.equal(vm.runInContext(source+'\npublishedCouponEnd("SAVE")',context),expected,name);
}
console.log(cases.length,'schedule cases passed');

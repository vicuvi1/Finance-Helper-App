import test from 'node:test';
import assert from 'node:assert/strict';
import { spendingGroups } from '../js/repdata.js';
import { defaultState, report } from '../js/model.js';

const expense=(id,date,amount,extra={})=>({id,date,amount,account:'card',currency:'MDL',category:'food',type:'expense',...extra});
const sample=()=>[
  expense('a','2028-02-29',301,{currency:'USD',base:601,splits:[{amount:100,category:'food'},{amount:201,category:'fun'}]}),
  expense('r','2028-02-29',250,{type:'income',refund:true}),
  expense('x','2028-02-28',500,{reconcile:true}),
  expense('z','2028-02-27',100,{type:'transfer'}),
  expense('l','2028-02-27',100,{loan:'id'}),
  expense('n','2028-02-27',100,{notSpending:true}),
  expense('b','2028-02-28',99,{account:'wallet'})
];
test('explorer reconciles split foreign purchases, refunds and excluded records with Reports',()=>{
  const s=defaultState(); s.tx=sample();
  const r=report(s,'2028-02-01','2028-02-29');
  for(const by of ['category','account','weekday']) {
    const result=spendingGroups(r.list,by);
    assert.deepEqual([result.purchases,result.refunds,result.net,result.count],[700,250,r.expense,3]);
    assert.equal(result.groups.reduce((sum,g)=>sum+g.net,0),450);
  }
  const result=spendingGroups(r.list.filter(t=>t.account==='card'),'category');
  assert.equal(result.groups.find(g=>g.id==='food').net,-50);
  assert.equal(result.groups.find(g=>g.id==='fun').net,401);
  assert.equal(spendingGroups([],'account').net,0);
});

import { comparisonDates, compareSpending, shopChanges } from '../js/repdata.js';
test('shop drivers count receipts once, round once and reconcile net changes to the ban',()=>{
  const dates={from:'2028-03-01',to:'2028-03-01',priorFrom:'2028-02-29',priorTo:'2028-02-29'};
  const old=(id,n)=>expense(id,dates.priorFrom,n);
  const now=(id,n)=>expense(id,dates.from,n);
  const refund=t=>({...t,type:'income',refund:true});
  const first=lines=>shopChanges(compareSpending(lines,dates,'shop'))[0];
  const row=first([old('a',50),old('b',51),refund(old('r',30)),
    {...now('split',10),base:20},{...now('split',15),base:30},
    now('c',40),now('d',45),now('e',50),refund(now('s',12))]);
  assert.deepEqual(row.previous.receipts,{count:2,average:51});
  assert.deepEqual(row.current.receipts,{count:4,average:46});
  assert.deepEqual(row.effects,{count:101,size:-17,refunds:18});
  assert.equal(row.effects.count+row.effects.size+row.effects.refunds,row.delta);
  const same=first([old('a',100),now('b',40),now('c',60)]);
  assert.deepEqual(same.effects,{count:100,size:-100,refunds:0});
  const noSales=first([old('a',100),refund(now('r',200))]);
  assert.deepEqual(noSales.current.receipts,{count:0,average:null});
  assert.deepEqual(noSales.effects,{count:null,size:null,refunds:-200});
  assert.equal(first([refund(old('r',30)),now('b',40)]).effects.size,null);
});
test('shop changes reconcile both periods, including prior-only shops, refunds and offsetting changes',()=>{
  const dates={from:'2028-03-01',to:'2028-03-01',priorFrom:'2028-02-29',priorTo:'2028-02-29'};
  const prior=(id,n,note)=>expense(id,dates.priorFrom,n,{note});
  const now=(id,n,note,extra)=>expense(id,dates.from,n,{note,...extra});
  const refund={type:'income',refund:true};
  const lines=[prior('p',301,'Market'),prior('q',90,'Old'),prior('r',50,'Equal'),
    now('a',301,'market #food'),now('b',100,'Market',refund),now('c',80,'New'),
    now('d',60,'Equal'),now('e',10,'Equal',refund),now('f',20,'',refund)];
  const comparison=compareSpending(lines,dates,'shop');
  const rows=shopChanges(comparison);
  assert.deepEqual(rows.map(x=>[x.id,x.delta,x.purchases,x.refunds]),[
    ['market',-100,0,100],['old',-90,-90,0],['new',80,80,0],['',-20,0,20],['equal',0,10,10]
  ]);
  assert.equal(rows.reduce((sum,x)=>sum+x.delta,0),comparison.delta);
  assert.equal(rows[0].previous.lines[0].id,'p');
  assert.equal(rows[0].current.count,2);
  assert.deepEqual(shopChanges(compareSpending(lines.slice(3),dates,'shop')),[]);
});
test('shops match tags and case without combining numbered branches or losing unnamed receipts',()=>{
  const s=defaultState();
  s.tx=[
    {...sample()[0],note:' Piața   1 #food'},
    {...sample()[1],note:'PIAȚA 1'},
    expense('other','2028-02-29',999,{note:'Piața 2'}),
    expense('blank','2028-02-29',11,{note:'#home'}),
    expense('none','2028-02-29',12),
    expense('prior','2028-02-28',400,{note:'piața 1 #old'})
  ];
  const lines=report(s,'2028-02-28','2028-02-29').list;
  const data=spendingGroups(lines,'shop');
  assert.deepEqual(data.groups.map(g=>[g.id,g.net,g.count]),[
    ['piața 2',999,1],['piața 1',751,3],['',23,2]
  ]);
  const match=compareSpending(lines,{from:'2028-02-29',to:'2028-02-29',priorFrom:'2028-02-28',priorTo:'2028-02-28'},'shop','piața 1');
  assert.deepEqual([match.current.net,match.current.count,match.delta],[351,2,-49]);
  assert.equal(spendingStory(match.current,match).peak.amount,601);
});
test('matched calendar dates handle leap years, shorter months, open periods and custom ranges',()=>{
  const dates=(from,to,today,months)=>comparisonDates({from,to,months},today);
  assert.deepEqual(dates('2028-03-01','2028-03-31','2028-03-31',1),
    {from:'2028-03-01',to:'2028-03-29',priorFrom:'2028-02-01',priorTo:'2028-02-29',days:29});
  assert.equal(dates('2028-01-01','2028-03-31','2028-01-08',3).priorTo,'2027-10-08');
  assert.equal(dates('2028-01-01','2028-12-31','2028-12-31',12).days,365);
  assert.deepEqual(dates('2028-02-27','2028-03-05','2028-03-01',0),
    {from:'2028-02-27',to:'2028-03-01',priorFrom:'2028-02-23',priorTo:'2028-02-26',days:4});
  assert.equal(dates('2028-03-01','2028-03-31','2028-02-29',1),null);
});

test('missing records, zero net and negative net are distinct and future records stay out',()=>{
  const dates=comparisonDates({from:'2028-03-01',to:'2028-03-31',months:1},'2028-03-02');
  const lines=[expense('a','2028-03-02',200),expense('b','2028-03-03',500)];
  const compare=()=>compareSpending(lines,dates,'category','food');
  assert.equal(compare().delta,null);
  lines.push(expense('x','2028-02-01',100),expense('y','2028-02-02',100,{type:'income',refund:true}));
  assert.equal(compare().delta,200);
  assert.equal(compare().percent,null);
  lines.push(expense('z','2028-02-02',50,{type:'income',refund:true}));
  assert.equal(compare().delta,250);
  assert.equal(compare().percent,null);
  assert.equal(compareSpending(lines,dates,'account','wallet').delta,null);
});

test('weekday alignment uses whole non-overlapping weeks',()=>{
  const d=comparisonDates({from:'2028-03-01',to:'2028-03-31',weekdays:true},'2028-03-08');
  assert.deepEqual([d.days,d.priorFrom,d.priorTo],[8,'2028-02-16','2028-02-23']);
});

import { spendingTrend } from '../js/repdata.js';
test('trend preserves refunds, zero days, leap day and split receipt links',()=>{
  const r=report({...defaultState(),tx:sample()},'2028-02-27','2028-03-01');
  const data=spendingGroups(r.list);
  const rows=spendingTrend(data,'2028-02-27','2028-03-01');
  assert.deepEqual(rows.map(x=>x.net),[0,99,351,0]);
  assert.equal(rows[2].lines.filter(t=>t.id==='a').length,2);
  assert.equal(spendingTrend(spendingGroups(data.groups.find(g=>g.id==='food').lines),'2028-02-29','2028-02-29')[0].net,-50);
  for(const [from,to] of [['2028-02-01','2028-04-12'],['2027-12-31','2028-12-31'],['2020-01-01','2028-12-31']]) {
    const buckets=spendingTrend(data,from,to);
    assert.equal(buckets.reduce((s,b)=>s+b.net,0),data.net);
    assert.equal(buckets[0].from,from);
    assert.equal(buckets.at(-1).to,to);
  }
});

import { spendingStory } from '../js/repdata.js';
test('offline explanation includes disappearing categories and separates refunds from purchase changes',()=>{
  const lines=[expense('before','2028-02-02',400),expense('a','2028-03-01',100,{category:'fun'}),
    expense('b','2028-03-01',200,{type:'income',refund:true,category:'fun'})];
  const dates=comparisonDates({from:'2028-03-01',to:'2028-03-31',months:1},'2028-03-02');
  const c=compareSpending(lines,dates,'account');
  const result=spendingStory(c.current,c);
  assert.deepEqual(result.drivers,[{id:'food',delta:-400},{id:'fun',delta:-100}]);
  assert.equal(result.purchaseChange,-300);
  assert.equal(result.refundChange,200);
  assert.deepEqual(result.peak,{date:'2028-03-01',amount:100});
  assert.equal(spendingStory(c.current,null).drivers.length,0);
  assert.equal(spendingStory(spendingGroups([]),null).peak,null);
  assert.doesNotMatch(JSON.stringify(result),/before|note/);
});

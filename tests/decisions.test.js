import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { spendingChanges } from '../js/decisions.js';

test('completed months cross years, net refunds and exclude transfers',()=>{
  const s=defaultState();
  s.settings.emergency={essential:['food']};
  s.tx=[['2027-12','expense',100],['2028-01','expense',201],['2028-01','income',1,true],['2028-01','transfer',500],['2028-02','expense',500]].map(([m,type,amount,refund])=>({date:m+'-01',type,amount,refund,category:'food'}));
  const c=spendingChanges(s,'2028-02-29');
  assert.equal(c.essential,200);
  assert.equal(c.rises[0].delta,100);
  assert.equal(c.small,201);
  assert.equal(c.netChange,-100);
});

import { stressPlan } from '../js/decisions.js';
test('income pause excludes old pay but keeps new income and the purchase',()=>{
  const s=defaultState();
  s.recurring=[{id:'a',start:'2028-02-29',every:'month',type:'income',amount:50000,account:'card',currency:'MDL'}];
  const before=JSON.stringify(s);
  const result=stressPlan(s,'2028-02-28',{pause:1,extra:10001,price:30001,date:'2028-02-29',rate:0});
  assert.equal(result.trial.points[1].total,-30001);
  assert.equal(result.trial.points[2].total,-20000);
  assert.equal(JSON.stringify(s),before);
});
test('MDL stress revalues USD and EUR independently',()=>{
  const s=defaultState();
  s.rates={usd:{MDL:20,EUR:0.8}};
  s.settings.accounts.push({id:'u',currency:'USD',start:100},{id:'e',currency:'EUR',start:100});
  const {trial}=stressPlan(s,'2028-01-01',{usd:10,eur:-10});
  assert.equal(trial.points[0].total,4450);
});

import {runReadTool} from '../js/ai.js';
test('coach uses main currency and explains lower savings despite higher earnings',()=>{
  const s=defaultState();
  s.tx=['2028-01','2028-02'].flatMap((m,i)=>['income','expense'].map(type=>({date:m+'-01',type,amount:type==='income'?10000+i*1000:2000+i*2500,category:'food',account:'card'})));
  const {comparison:c}=runReadTool(s,'decision_review',{},'2028-03-01');
  assert.equal(c.income_delta,'10');
  assert.equal(c.net_delta,'-15');
});

import {monthCalendar} from '../js/moneycal.js';
test('calendar daily spend deducts refunds like Reports',()=>{
  const s=defaultState();
  s.tx=[{type:'expense',date:'2028-02-29',amount:101},{type:'income',refund:true,date:'2028-02-29',amount:100}];
  assert.equal(monthCalendar(s,'2028-03-01','2028-02').days.at(-1).spent,1);
});

import {calendarOptions} from '../js/moneycal.js';
test('a delayed bill still counts on its new date',()=>{
  const s=defaultState();
  s.recurring=[{id:'r',type:'expense',currency:'MDL',amount:101,start:'2028-02-29',every:'once',account:'card'}];
  const p=calendarOptions(s,'2028-02-28','2028-02-29',[{amount:101}]);
  assert.equal(p.low,-101);
  assert.equal(p.delayed[0],-101);
  assert.equal(p.price,0);
});

import {indicators} from '../js/decisions.js';
test('health excludes empty months and keeps debts in original currencies',()=>{
  const s=defaultState();
  s.settings.debts=[{currency:'USD',balance:5000,payment:100},{currency:'MDL',balance:10,payment:1}];
  s.tx=[{type:'expense',date:'2028-02-29',amount:101}];
  const h=indicators(s,'2028-03-01');
  assert.equal(h.net,-101);
  assert.equal(h.months,1);
  assert.deepEqual(h.debts,{USD:5000,MDL:10});
});

import {inboxItems} from '../js/inbox.js';
test('late income uses its changed date and amount and never logs money',()=>{
  const s=defaultState();
  s.recurring=[{id:'r',type:'income',currency:'MDL',amount:101,start:'2028-02-29',every:'once',account:'card',overrides:{'2028-02-29':{date:'2028-03-01',amount:211}}}];
  const missing=t=>inboxItems(s,t).find(x=>x.kind==='missing');
  assert.equal(missing('2028-03-01'),undefined);
  assert.equal(missing('2028-03-02').amount,211);
  assert.equal(s.tx.length,0);
});

test('all money reflects the full price even when automatic savings change',()=>{
  const s=defaultState();
  const {before,after}=stressPlan(s,'2028-01-01',{price:9901});
  assert.equal(before.total-after.total,9901);
});

import { purchaseDates } from '../js/planmath.js';

test('automatic dates include leap payday and preserve the floor even if income arrives late',()=>{
  const s=defaultState();
  s.recurring=[{id:'pay',type:'income',account:'card',currency:'MDL',amount:10001,every:'once',start:'2028-02-29'}];
  const before=JSON.stringify(s);
  const dates=purchaseDates(s,'2028-02-28',10000,1);
  assert.equal(dates.normal.date,'2028-02-29');
  assert.equal(dates.cautious.date,'2028-03-07');
  assert.equal(dates.cautious.low,1);
  assert.equal(purchaseDates(s,'2028-02-28',10001,1).normal,null);
  assert.equal(JSON.stringify(s),before);
});
test('a future bill and at least 30 days of follow-up constrain the purchase',()=>{
  const s=defaultState();
  s.settings.accounts.find(a=>a.id==='card').start=10000;
  s.recurring=[{id:'rent',type:'expense',amount:1,account:'card',currency:'MDL',start:'2028-12-31',every:'once'}];
  assert.equal(purchaseDates(s,'2028-01-01',10000,0).normal,null);
  assert.equal(purchaseDates(s,'2028-01-01',9999,0).normal.low,0);
});

import { lifestyleTrend } from '../js/decisions.js';
function sixMonths(recent) {
  const s=defaultState();
  s.settings.emergency={essential:['food']};
  s.tx=['2027-10','2027-11','2027-12','2028-01','2028-02','2028-03'].flatMap((m,i)=>
    [['income','work',i<3?10000:12000],['expense','food',1000],['expense','fun',i<3?2000:recent[i-3]]]
      .map(([type,category,amount])=>({type,category,amount,date:m+'-01',account:'card',currency:'MDL'})));
  return s;
}
test('persistent optional spending growth consumes more of a raise',()=>{
  const s=sixMonths([3501,3601,3701]);
  s.tx.push({date:'2028-04-01',type:'expense',amount:900000,category:'fun'});
  const r=lifestyleTrend(s,'2028-04-30');
  assert.equal(r.flag,true);
  assert.equal(r.monthly,1601);
  assert.equal(r.newer.income,12000);
  assert.equal(r.older.spend,2000);
});
test('one spike, proportional growth, incomplete history and missing categories are not lifestyle signals',()=>{
  const read=s=>lifestyleTrend(s,'2028-04-01');
  assert.equal(read(sixMonths([2000,99999,2000])).flag,false);
  assert.equal(read(sixMonths([2400,2400,2400])).flag,false);
  const s=sixMonths([3500,3500,3500]);
  s.settings.emergency={};
  assert.equal(read(s).flag,false);
  s.tx.shift();
  assert.equal(read(s),null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultState} from '../js/model.js';
import {phoneHomeData} from '../js/phonehome.js';

test('phone bills use the changed date and amount, including across leap day',()=>{
  const s=defaultState();
  s.recurring=[
    {id:'p',account:'card',type:'income',amount:300000,start:'2028-03-02',every:'month',currency:'MDL'},
    {id:'b',account:'card',type:'expense',amount:10000,start:'2028-03-05',every:'once',currency:'MDL',
      overrides:{'2028-03-05':{date:'2028-02-29',amount:7031}}}];
  const [bill]=phoneHomeData(s,'2028-02-27').today.bills;
  assert.equal(bill?.on,'2028-02-29');
  assert.equal(bill.amount,7031);
});

import {dailyComparison} from '../js/planmath.js';
import {runReadTool} from '../js/ai.js';
import {safeToSpend} from '../js/safespend.js';
test('Home, Plan and coach reconcile the floor and paid expenses',()=>{
  const s=defaultState(),today='2028-02-28';
  s.settings.accounts.find(a=>a.id==='card').start=30001;
  s.settings.moneyFloor=10000;
  s.recurring=[{id:'p',account:'card',type:'income',currency:'MDL',amount:120000,start:'2028-03-01',every:'month'}];
  s.tx=[{type:'expense',amount:501,date:today,account:'card',currency:'MDL',category:'food'}];
  const r=dailyComparison(s,today);
  assert.equal(r.available,safeToSpend(s,today).leftToday);
  assert.equal(r.cycle.perDay,9700);
  assert.equal(r.floor,10000);
  const coach=runReadTool(s,'explain_spending',{},today);
  assert.equal(Number(coach.plan_per_day)*100,r.cycle.perDay);
  assert.equal(Number(coach.available_today)*100,r.available);
});
test('negative cash never creates a positive allowance',()=>{
  const s=defaultState();
  s.settings.accounts.find(a=>a.id==='card').start=-100;
  const r=dailyComparison(s,'2028-02-29');
  assert.equal(r.available,0);
  assert.equal(r.cycle.perDay,0);
});

import {monthProgress} from '../js/decisions.js';
test('monthly comparison stops at equal days across leap February and excludes future records',()=>{
  const s=defaultState();
  s.tx=['02-29','03-29','03-30','03-31'].map((day,i)=>({date:'2028-'+day,amount:100+i,type:'income',category:'work'}));
  const p=monthProgress(s,'2028-03-30');
  assert.equal(p.days,29);
  assert.equal(p.change,1);
  assert.equal(p.net,203);
  assert.deepEqual([p.income,p.expense],[203,0]);
});

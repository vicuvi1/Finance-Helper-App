import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmarks, patternDays, payDates, payComparison, sliceTotals, zoomDates } from '../js/explore.js';
import { defaultState } from '../js/model.js';

const expense=(date,amount,extra={})=>({type:'expense',date,id:date,amount,...extra});
test('matched history uses the shortest elapsed window, never fabricates missing months',()=>{
  const lines=[expense('2028-03-30',700),expense('2028-03-29',300),expense('2028-02-29',150),expense('2028-01-01',151),expense('2027-12-31',900)];
  const b=benchmarks(lines,'2028-03-31',3);
  assert.equal(b.days,29);
  assert.equal(b.baseline,null);
  lines.push(expense('2027-12-28',151));
  assert.deepEqual(benchmarks(lines,'2028-03-31',3),{days:29,baseline:151,current:300,months:3,source:null});
  assert.equal(benchmarks(lines,'2028-03-31','best').source,'2028-02');
  assert.equal(benchmarks(lines,'2028-03-31','year').baseline,null);
});
test('scheduled pay respects overrides, duplicate dates, leap day and skips',()=>{
  const s=defaultState();
  s.recurring=[{id:'a',type:'income',pay:true,every:'month',start:'2027-12-31',day:31,amount:100,overrides:{'2028-01-31':{date:'2028-02-02'},'2028-03-31':{skip:true}}}];
  assert.deepEqual(payDates(s,'2028-01-01','2028-04-02'),['2028-02-02','2028-02-29']);
});
test('patterns distinguish refunds from purchases and avoid double-counting selected days',()=>{
  const lines=[expense('2028-03-01',50,{base:100}),expense('2028-03-01',45),expense('2028-03-02',200,{type:'income',refund:true}),expense('2028-03-03',500,{type:'transfer'})];
  const days=patternDays(lines,'2028-03-01','2028-03-03',['2028-03-01']);
  assert.deepEqual(days.map(d=>d.net),[145,-200,0]);
  assert.equal(days[0].pay,true);
  assert.equal(sliceTotals(lines,['2028-03-01','2028-03-01','2028-03-02']).net,-55);
  assert.equal(sliceTotals(lines,['2028-03-01']).count,1);
});
test('zoom stays inside the visible period across leap day',()=>{
  assert.deepEqual(zoomDates('2028-02-27','2028-03-01','2028-03-01'),{from:'2028-02-29',to:'2028-03-01'});
});
test('payday windows limit both samples to the shorter cycle and preserve refunds',()=>{
  const dates=['2028-02-29','2028-03-01','2028-03-31'];
  const lines=[expense(dates[0],500),expense(dates[1],120,{type:'income',refund:true}),expense('2028-03-02',90)];
  assert.deepEqual(payComparison(lines,dates,'2028-03-19'),{
    days:1,before:dates[0],start:dates[1],current:-120,baseline:500
  });
  assert.equal(payComparison(lines,dates,dates[0]),null);
});

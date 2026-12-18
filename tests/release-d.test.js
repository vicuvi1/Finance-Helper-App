import test from 'node:test';
import assert from 'node:assert/strict';
import {payCalendar} from '../js/planmath.js';

const sample = () => ({
  start:10000,
  points:['2028-02-28','2028-02-29','2028-03-01','2028-03-02'].map((date,i)=>({date,value:[10000,11500,0,-1][i]})),
  events:[
    {date:'2028-02-29',kind:'salary',amount:2000},
    {date:'2028-02-29',kind:'income',income:true,amount:1000},
    {date:'2028-02-29',kind:'save',amount:-1000},
    {date:'2028-02-29',kind:'bill',amount:-500},
    {date:'2028-03-01',kind:'bill',amount:-11500},
  ],
});

test('pay calendar combines same-day pay, bills and savings once and preserves absolute day indexes',()=>{
  const t=sample();
  const feb=payCalendar(t,'2028-02',0);
  assert.equal(feb.length,2);
  assert.deepEqual(feb[1],{i:1,date:'2028-02-29',value:11500,pay:3000,estimated:false,bills:500,saved:1000,below:false});
  const march=payCalendar(t,'2028-03',0);
  assert.deepEqual(march.map(d=>[d.i,d.below]),[[2,false],[3,true]]);
  assert.deepEqual(payCalendar(t,'2028-04',0),[]);
});

import { shortfallWindows } from '../js/planmath.js';
test('a run below the floor has one peak gap and ends at exact recovery',()=>{
  const t=sample();
  t.points=t.points.map((p,i)=>({...p,value:[-1,0,100,99][i]}));
  const windows=shortfallWindows(t,100);
  assert.deepEqual(windows.map(w=>[w.start,w.end,w.low,w.gap,w.recovery,w.negative]),
    [[0,1,0,101,2,1],[3,3,3,1,null,0]]);
  assert.equal(shortfallWindows(t,0).length,1);
  assert.deepEqual(shortfallWindows({points:[]},0),[]);
});

import { scenarioStats } from '../js/planmath.js';
test('what-if statistics use the selected window and do not add up repeated shortfalls',()=>{
  const a=[-500,200,0,-99],b=[999,-3,-3,400];
  assert.deepEqual(scenarioStats(a,b,0,1,2),{low:1,bottom:-3,end:-3,change:-3,below:2,first:1,gap:3});
  assert.deepEqual(scenarioStats(a,a,0,1,2),{low:2,bottom:0,end:0,change:0,below:0,first:-1,gap:0});
});

import { forecastReview } from '../js/monthcheck.js';
import { defaultState } from '../js/model.js';
test('review lists partial forecasts but only scores complete prior months',()=>{
  const s=defaultState();
  s.netWorth=[{date:'2028-01-31',total:10000},{date:'2028-02-29',total:0}];
  s.settings.forecastLog=['2028-01','2028-02','2028-03'].map((month,i)=>({
    month,from:month+(i===0?'-15':'-01'),end:i===0?0:500,income:0,spent:0
  }));
  const review=forecastReview(s,'2028-03-19');
  assert.deepEqual(review.checks.map(c=>c.month),['2028-01','2028-02']);
  assert.equal(review.meanMiss,500);
  assert.equal(review.complete,1);
  assert.equal(forecastReview(s,'2028-02-10').meanMiss,null);
});

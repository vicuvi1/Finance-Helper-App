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

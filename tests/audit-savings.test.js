import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultState} from '../js/model.js';
import {timeline,saveRateOf} from '../js/timeline.js';
const day='2024-02-29';
const rule={id:'p',type:'income',pay:true,currency:'MDL',amount:101,account:'card',start:'2024-03-31',every:'once'};

test('exactly 29 percent kept stays at 29 percent',()=>{
  const s=defaultState();
  s.tx=['income','expense'].map((type,i)=>({type,amount:i?7100:10000,base:i?7100:10000,date:'2024-01-15',category:i?'food':'work',account:'card'}));
  assert.equal(saveRateOf(s,day).rate,.29);
});

test('payday savings take whole hundreds, even when cash is plentiful',()=>{
  const s=defaultState();
  s.settings.jars.find(j=>j.savings).pct=50;
  s.tx=[{type:'income',date:'2024-01-10',amount:100000,base:100000,category:'work',account:'card'}];
  s.recurring=[{...rule,start:day,amount:30000}];
  assert.equal(timeline(s,day,{days:0}).events.find(e=>e.kind==='save')?.amount,-10000);
});

test('zero and negative balances never fund a savings move',()=>{
  for(const start of [0,-1]){
    const s=defaultState();
    s.settings.accounts.find(a=>a.id==='card').start=start-100000;
    s.tx=['2024-01-10',day].map(date=>({date,type:'income',amount:50000,base:50000,account:'card',category:'work'}));
    const t=timeline(s,day,{days:0});
    assert.equal(t.events.filter(x=>x.kind==='save').length,0);
    assert.equal(t.belowZero,start<0?day:null);
  }
});

test('a 199.99 lei savings target cannot round up to a 200 lei transfer', () => {
  const s = defaultState();
  s.settings.jars.find(j => j.savings).pct = 50;
  s.tx = ['2024-01-20', day].map(date => ({ type: 'income', date, base: 39998, amount: 39998, category: 'work', account: 'card' }));
  const t = timeline(s, day, { days: 0 });
  assert.equal(t.events.find(e => e.kind === 'save').amount, -10000);
  assert.equal(t.points[0].bad, t.end);
  assert.equal(t.points[0].total, t.start);
  assert.equal(timeline(s, day, { days: 0, keep: t.start - 9999 }).events.length, 0);
});

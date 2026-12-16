import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultState} from '../js/model.js';
import {presetRows,payPreview,payRows,payPlanFrom,nextPaydays} from '../js/payplan.js';
import {salaryDates} from '../js/payyourself.js';
const day='2024-02-29';
const rule={id:'p',type:'income',pay:true,currency:'MDL',amount:101,account:'card',start:'2024-03-31',every:'once'};

test('two paydays share an odd number of bani',()=>{
  const rows=presetRows('twice',rule,day);
  assert.equal(payPreview(rows,day,x=>x).monthly,101);
});

test('biweekly preview keeps the original weekday after years',()=>{
  const row={...rule,every:'2weeks',start:'2020-01-02'};
  assert.equal(payPreview([row],day,x=>x).next[0]?.date,'2024-03-07');
});

test('resaving a monthly rule keeps a delayed February payday',()=>{
  const s=defaultState();
  s.recurring=[{...rule,start:day,every:'custom',unit:'month',dom:31,n:1,overrides:{[day]:{date:'2024-03-03'}}}];
  const now='2024-03-01';
  s.recurring=payPlanFrom(s,payRows(s,now),now,{now:1}).recurring;
  assert.equal(nextPaydays(s,now)[0].date,'2024-03-03');
});

test('split salary totals match the monthly amount even after a stale split',()=>{
  const p={amount:101,days:[30,31],amounts:[80,40]};
  const dates=salaryDates(p,day,day);
  assert.deepEqual(dates.map(x=>x.date),[day,day]);
  assert.equal(dates.reduce((a,x)=>a+x.amount,0),101);
});

test('month-end clamping restores the intended dates in March',()=>{
  for(const d of [29,30,31]){
    const s=defaultState();
    s.recurring=payPlanFrom(s,[{...rule,every:'month',day:d}],'2024-02-01',{uid:()=> 'test',now:1}).recurring;
    assert.deepEqual(nextPaydays(s,'2024-02-01',2).map(x=>x.date),[day,'2024-03-'+d]);
  }
});

test('resaving pay keeps weekly income weekly',()=>{
  const s={settings:{},recurring:[{...rule,every:'week',start:day}]};
  s.recurring=payPlanFrom(s,payRows(s,day),day,{now:1}).recurring;
  assert.equal(nextPaydays(s,day)[0]?.date,'2024-03-07');
});

test('resaving twice-monthly pay preserves skips',()=>{
  const s={settings:{},recurring:[{...rule,every:'twice',start:day,days:[30,31],overrides:{'2024-03-30':{skip:true}}}]};
  let seq=0;
  s.recurring=payPlanFrom(s,payRows(s,day),day,{now:1,uid:()=>String(++seq)}).recurring;
  assert.equal(nextPaydays(s,day)[0].date,'2024-03-31');
});
test('a linked payment stays paid after splitting a twice-monthly rule', () => {
  const s = { settings: {}, recurring: [{ ...rule, every: 'twice', start: day, days: [1, 15] }], tx: [{ recurring: 'p', recurDate: '2024-03-01' }] };
  let seq = 0;
  s.recurring = payPlanFrom(s, payRows(s, day), day, { now: 1, uid: () => String(++seq) }).recurring;
  assert.equal(nextPaydays(s, day)[0].date, '2024-03-15');
});

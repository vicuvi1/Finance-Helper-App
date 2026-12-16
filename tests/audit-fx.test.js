import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultState} from '../js/model.js';
import {withFee,feeCost} from '../js/fees.js';
import {timeline,saveRateOf} from '../js/timeline.js';
import {safeToSpend} from '../js/safespend.js';
const day='2024-02-29';
const rule={id:'p',type:'income',pay:true,currency:'MDL',amount:101,account:'card',start:'2024-03-31',every:'once'};

test('cost matches rounded income for a half-ban fee',()=>{
  const s=defaultState();
  s.settings.fees={fx:1};
  const r={...rule,currency:'USD',every:'month',amount:50};
  assert.equal(feeCost(s,[r],x=>x).perYear,(50-withFee(50,.01))*12);
});

test('annual charges incur one fee per year',()=>{
  const s=defaultState();
  s.settings.fees={fx:1};
  assert.equal(feeCost(s,[{...rule,currency:'USD',every:'year',amount:10000}],x=>x).perYear,100);
});

test('safe spending reserves the same converted bill as Plan',()=>{
  const s=defaultState();
  s.rates={usd:{MDL:18}};
  s.settings.fees={fx:1};
  s.recurring=[{...rule,type:'expense',currency:'USD',amount:10000,start:day}];
  assert.equal(safeToSpend(s,day).billsTotal,-timeline(s,day,{days:1}).events[0].amount);
});

test('MDL pay into USD rounds in the receiving account',()=>{
  const s=defaultState();
  s.rates={usd:{MDL:18}};
  s.settings.accounts.find(a=>a.id==='card').currency='USD';
  s.settings.fees={fx:1};
  s.recurring=[{...rule,start:day,amount:10010}];
  assert.equal(timeline(s,day,{days:0}).events[0].amount,550*18);
});

test('round exactly half a ban up on a bill',()=>assert.equal(withFee(100,.015,false),102));

test('the calendar includes the conversion fee in a foreign bill', async () => {
  const { monthCalendar } = await import('../js/moneycal.js');
  const s = defaultState();
  s.rates = { usd: { MDL: 18 } };
  s.settings.fees = { fx: 1 };
  s.recurring = [{ ...rule, type: 'expense', currency: 'USD', amount: 10000, start: day }];
  assert.equal(monthCalendar(s, day, '2024-02').bills.left, 181800);
});
test('fee cost is rounded in the receiving currency before returning to MDL', () => {
  const s = defaultState();
  s.settings.accounts.find(a => a.id === 'card').currency = 'USD';
  s.settings.fees = { fx: 1 };
  s.rates = { usd: { MDL: 18 } };
  const cost = feeCost(s, [{ ...rule, amount: 10010, every: 'month' }], (c, cur) => cur === 'USD' ? c * 18 : c);
  assert.equal(cost.perMonth, 108);
});

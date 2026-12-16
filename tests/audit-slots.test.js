import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultState} from '../js/model.js';
import {dueItems,upcomingItems,makeTx,recId,markDone} from '../js/recurring.js';
const day='2024-02-29';
const rule={id:'p',type:'income',pay:true,currency:'MDL',amount:101,account:'card',start:'2024-03-31',every:'once'};

test('a payday brought forward into a short window appears once',()=>{
  const s={recurring:[{...rule,overrides:{[rule.start]:{date:'2024-03-01',amount:55}}}]};
  assert.deepEqual(upcomingItems(s,day,1).map(x=>x.amount),[55]);
});

test('moving a payment by more than two months keeps it due',()=>{
  const s={recurring:[{...rule,start:'2024-06-01',overrides:{'2024-06-01':{date:day}}}]};
  assert.equal(dueItems(s,day).length,1);
});

test('two parts on a single date log the full total once under the shared id', () => {
  const r = { ...rule, every: 'twice', start: day, days: [30, 31] };
  const s = { recurring: [r] };
  const items = dueItems(s, day);
  const records = items.map(x => makeTx(r, x.date, { id: recId(r, x.date), now: 1 }));
  s.tx = [...new Map(records.map(t => [t.id, t])).values()];
  assert.equal(s.tx.reduce((a, t) => a + t.amount, 0), 202);
  assert.equal(dueItems(s, day).length, 0);
});

test('a delayed payment survives logging the following slot first', () => {
  const r = { ...rule, every: 'month', start: '2024-01-31', overrides: { '2024-01-31': { date: '2024-03-02' } } };
  const s = { recurring: [r], tx: [makeTx(r, day, { id: recId(r, day), now: 1 })] };
  markDone(r, day, 1);
  assert.deepEqual(upcomingItems(s, day, 3).map(x => x.on), ['2024-03-02']);
});
test('the calendar includes pay moved from a later month', async () => {
  const { monthCalendar } = await import('../js/moneycal.js');
  const s = defaultState();
  s.recurring = [{ ...rule, start: '2024-06-01', overrides: { '2024-06-01': { date: day } } }];
  assert.equal(monthCalendar(s, day, '2024-02').days.at(-1).income.length, 1);
});
test('an account amount already converted for both parts is not doubled again', () => {
  const r = { ...rule, every: 'twice', start: day, days: [30, 31] };
  assert.equal(makeTx(r, day, { id: 't', now: 1, accountAmount: 3600 }).amount, 3600);
});

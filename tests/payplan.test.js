import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { payRows, payPlanFrom, payParts, nextPaydays, payRules, nextOnDay, cleanRow } from '../js/payplan.js';
import { dueItems, upcomingItems, effective, cleanOverride, withOverride, makeTx, occurrences } from '../js/recurring.js';
import { usualIncome } from '../js/forecast.js';
import { timeline } from '../js/timeline.js';
import { regularCandidates } from '../js/recurring.js';

const TODAY = '2026-12-06';
let n = 0;
const uid = () => `p${++n}`;
const base = () => {
  const s = defaultState();
  s.settings.currency = 'MDL';
  return s;
};
const acc = (s) => s.settings.accounts[0].id;

test('two paydays with different amounts become two monthly rules', () => {
  const s = base();
  const rows = [
    { name: 'Salary', amount: 2000000, currency: 'MDL', account: acc(s), every: 'month', day: 1 },
    { name: 'Salary', amount: 3000000, currency: 'MDL', account: acc(s), every: 'month', day: 15 },
  ];
  const r = payPlanFrom(s, rows, TODAY, { now: 1, uid });
  assert.deepEqual(r.errors, []);
  s.recurring = r.recurring;
  const pay = payRules(s);
  assert.equal(pay.length, 2);
  assert.ok(pay.every((x) => x.pay && x.type === 'income'));
  const next = nextPaydays(s, TODAY, 3);
  assert.deepEqual(next.map((x) => [x.date, x.amount]), [['2026-12-15', 3000000], ['2027-01-01', 2000000], ['2027-01-15', 3000000]]);
  const parts = payParts(s, TODAY);
  assert.deepEqual(parts.map((p) => p.when), ['on the 1st', 'on the 15th']);
});

test('saving again edits in place and deleting a row removes the rule', () => {
  const s = base();
  s.recurring = payPlanFrom(s, [
    { name: 'A', amount: 100000, currency: 'MDL', account: acc(s), every: 'month', day: 5 },
    { name: 'B', amount: 200000, currency: 'MDL', account: acc(s), every: 'month', day: 20 },
  ], TODAY, { now: 1, uid }).recurring;
  const rows = payRows(s, TODAY);
  const idA = rows.find((r) => r.name === 'A').id;
  const out = payPlanFrom(s, [{ ...rows.find((r) => r.name === 'A'), amount: 150000 }], TODAY, { now: 2, uid });
  assert.equal(out.removed.length, 1);
  assert.equal(out.recurring.length, 1);
  assert.equal(out.recurring[0].id, idA);
  assert.equal(out.recurring[0].amount, 150000);
});

test('the last day of the month and every 2 weeks', () => {
  const s = base();
  s.recurring = payPlanFrom(s, [
    { name: 'End', amount: 100000, currency: 'MDL', account: acc(s), every: 'month', day: 31 },
    { name: 'Gig', amount: 50000, currency: 'MDL', account: acc(s), every: '2weeks', start: '2026-12-11' },
  ], TODAY, { now: 1, uid }).recurring;
  const end = s.recurring.find((r) => r.note === 'End');
  assert.deepEqual(occurrences(end, '2026-12-01', '2027-03-31'), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
  const gig = s.recurring.find((r) => r.note === 'Gig');
  assert.deepEqual(occurrences(gig, TODAY, '2027-01-10'), ['2026-12-11', '2026-12-25', '2027-01-08']);
  assert.equal(payParts(s, TODAY).find((p) => p.name === 'End').when, 'on the last day');
});

test('a row without an amount is refused', () => {
  assert.ok(cleanRow({ amount: 0, every: 'month', day: 1 }, TODAY).error);
  assert.ok(cleanRow({ amount: 100, every: 'once' }, TODAY).error);
  assert.equal(nextOnDay(TODAY, 6), TODAY);
  assert.equal(nextOnDay(TODAY, 5), '2027-01-05');
});

test('one payday changed by hand: new day and amount, or skipped', () => {
  const s = base();
  s.recurring = payPlanFrom(s, [{ name: 'Salary', amount: 2000000, currency: 'MDL', account: acc(s), every: 'month', day: 15 }], TODAY, { now: 1, uid }).recurring;
  let r = s.recurring[0];
  const o = cleanOverride(r, '2026-12-15', { on: '2026-12-18', amount: 2500000 });
  r = withOverride(r, '2026-12-15', o, { now: 2 });
  s.recurring = [r];
  assert.deepEqual(effective(r, '2026-12-15'), { date: '2026-12-15', on: '2026-12-18', amount: 2500000, changed: true });
  const up = upcomingItems(s, TODAY, 40);
  assert.deepEqual(up.map((x) => [x.on, x.amount]), [['2026-12-18', 2500000], ['2027-01-15', 2000000]]);
  // the forecast counts it on the new day
  const t = timeline(s, TODAY, { days: 40, save: false });
  const ev = t.events.filter((e) => e.income);
  assert.equal(ev[0].date, '2026-12-18');
  assert.equal(ev[0].amount, 2500000);
  // logged: the record has the new amount and day, and the scheduled date's id
  const tx = makeTx(r, '2026-12-15', { id: 'rec-x' });
  assert.equal(tx.amount, 2500000);
  assert.equal(tx.date, '2026-12-18');
  // not due on the 16th (moved to the 18th), due on the 18th
  assert.equal(dueItems(s, '2026-12-16').length, 0);
  assert.equal(dueItems(s, '2026-12-18').length, 1);
  // skip
  s.recurring = [withOverride(r, '2027-01-15', { skip: true }, { now: 3 })];
  assert.deepEqual(upcomingItems(s, TODAY, 80).map((x) => x.on), ['2026-12-18', '2027-02-15']);
  // clearing: same as the rule → no override
  assert.equal(cleanOverride(r, '2026-12-15', { on: '2026-12-15', amount: 2000000 }), null);
});

test('"Only count income I enter": no guess and no income suggestions', () => {
  const s = base();
  const a = acc(s);
  for (const m of ['2026-09', '2026-10', '2026-11']) s.tx.push({ id: `i${m}`, type: 'income', amount: 5000000, currency: 'MDL', rate: 1, base: 5000000, date: `${m}-17`, account: a, category: 'work', note: 'Client' });
  assert.ok(usualIncome(s, TODAY));
  s.settings.incomeManual = true;
  assert.equal(usualIncome(s, TODAY), null);
  assert.equal(regularCandidates(s, TODAY).filter((c) => c.type === 'income').length, 0);
  const t = timeline(s, TODAY, { days: 60 });
  assert.equal(t.events.filter((e) => e.amount > 0).length, 0);
});

test('Pay yourself twice a month with your own split', async () => {
  const { partAmount } = await import('../js/payyourself.js');
  assert.equal(partAmount({ amount: 5000000, days: [1, 15] }, 0), 2500000);
  assert.equal(partAmount({ amount: 5000000, days: [1, 15], amounts: [2000000, 3000000] }, 0), 2000000);
  assert.equal(partAmount({ amount: 5000000, days: [1, 15], amounts: [2000000, 3000000] }, 1), 3000000);
  assert.equal(partAmount({ amount: 5000000, day: 1, amounts: [2000000, 3000000] }, 0), 5000000);
});

test('pay sheet help: quick starts and the live summary (USD paid twice a month)', async () => {
  const { presetRows, payPreview } = await import('../js/payplan.js');
  const twice = presetRows('twice', { name: 'Salary', currency: 'USD', account: 'card', amount: 240000 }, '2026-12-06');
  assert.deepEqual(twice.map((r) => [r.day, r.amount, r.currency]), [[1, 120000, 'USD'], [15, 120000, 'USD']]);
  assert.equal(presetRows('2weeks', { currency: 'MDL' }, '2026-12-06')[0].every, '2weeks');
  const toBase = (c, cur) => (cur === 'USD' ? c * 17 : cur === 'MDL' ? c : null);
  const p = payPreview(twice, '2026-12-06', toBase, 3);
  assert.equal(p.monthly, 240000 * 17);
  assert.deepEqual(p.next.map((x) => x.date), ['2026-12-15', '2027-01-01', '2027-01-15']);
  const two = payPreview([{ amount: 100000, currency: 'MDL', every: '2weeks', start: '2026-12-04' }], '2026-12-06', toBase, 2);
  assert.equal(two.monthly, Math.round((100000 * 26) / 12));
  assert.deepEqual(two.next.map((x) => x.date), ['2026-12-18', '2027-01-01']);
  assert.equal(payPreview([{ amount: 5000, currency: 'GBP', every: 'month', day: 1 }], '2026-12-06', toBase).missing, true);
});

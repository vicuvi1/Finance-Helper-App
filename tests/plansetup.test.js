// Plan → "Set up your plan": the five answers, what the app uses now, and "Looks right".
// Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { planSetup, confirmSetup, FRESH_DAYS } from '../js/plansetup.js';
import { applyFloor } from '../js/planmath.js';
import { addDays } from '../js/dates.js';

let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
const TODAY = '2026-12-06';
const step = (s, id) => s.steps.find((x) => x.id === id);

function someone() {
  const s = defaultState();
  s.settings.jars.find((j) => j.savings).pct = 70;
  s.settings.accounts.find((a) => a.id === 'card').start = 500000;
  for (let d = 0; d < 90; d++) s.tx.push(tx(addDays('2026-09-01', d), 'expense', 10000));
  for (const m of ['2026-09', '2026-10', '2026-11']) s.tx.push(tx(`${m}-17`, 'income', 2000000));
  return s;
}

test('a new setup: five steps in order, nothing confirmed, plain sentences', () => {
  const s = planSetup(someone(), TODAY);
  assert.deepEqual(s.steps.map((x) => x.id), ['balances', 'spend', 'pay', 'savings', 'floor']);
  assert.deepEqual(s.steps.map((x) => x.n), [1, 2, 3, 4, 5]);
  assert.equal(s.done, 0);
  assert.equal(s.complete, false);
  assert.match(step(s, 'balances').now, /Never compared/);
  assert.match(step(s, 'spend').now, /^The app guessed: /);
  assert.match(step(s, 'pay').now, /guesses from past months/);
  assert.match(step(s, 'floor').now, /Not chosen/);
  for (const x of s.steps) assert.ok(x.title.endsWith('?') && x.why.length > 10, x.id);
});

test('savings: uses what you really kept when it is below the plan', () => {
  const s = someone();
  for (let d = 0; d < 90; d++) s.tx.push(tx(addDays('2026-09-01', d), 'expense', 40000)); // 500 lei a day: kept ≈ 25%, plan 70%
  const now = step(planSetup(s, TODAY), 'savings').now;
  assert.match(now, /Your plan says 70%/);
  assert.match(now, /lately you kept/);
  s.settings.pay = { on: true };
  assert.equal(step(planSetup(s, TODAY), 'savings').done, true);
});

test('balances: done only when every spending account was compared within a week', () => {
  const s = someone();
  s.settings.spendFrom = ['card'];
  s.settings.checkupLast = { card: addDays(TODAY, -(FRESH_DAYS + 8)) };
  const b = step(planSetup(s, TODAY), 'balances');
  assert.match(b.now, /15 days ago/);
  assert.equal(b.done, false);
  s.settings.checkupLast = { card: addDays(TODAY, -2) };
  assert.equal(step(planSetup(s, TODAY), 'balances').done, true);
});

test('balances: several accounts, one never compared, is not done', () => {
  const s = someone();
  s.settings.spendFrom = s.settings.accounts.filter((a) => !a.archived).slice(0, 2).map((a) => a.id);
  s.settings.checkupLast = { [s.settings.spendFrom[0]]: TODAY };
  const b = step(planSetup(s, TODAY), 'balances');
  assert.equal(b.done, false);
  assert.match(b.now, /1 of 2 never compared/);
});

test('Looks right: keeps the guessed accounts as your pick and confirms savings', () => {
  const s = someone();
  assert.equal(confirmSetup(s, 'spend', TODAY, 5), true);
  assert.ok(Array.isArray(s.settings.spendFrom) && s.settings.spendFrom.length > 0);
  assert.match(step(planSetup(s, TODAY), 'spend').now, /\(your choice\)/);
  assert.equal(confirmSetup(s, 'savings', TODAY, 6), true);
  assert.equal(s.settings.planSetup.savings, 6);
  assert.equal(s.settings.updatedAt, 6);
  assert.equal(confirmSetup(s, 'pay', TODAY), false);
});

test('floor: picking None still counts as answered', () => {
  const s = someone();
  applyFloor(s, TODAY, { kind: 'none' });
  const f = step(planSetup(s, TODAY), 'floor');
  assert.equal(f.done, true);
  assert.match(f.now, /only when you would go below zero/);
  applyFloor(s, TODAY, { kind: 'custom', amount: 300000 });
  assert.match(step(planSetup(s, TODAY), 'floor').now, /Your own amount: .*3/);
});

test('all five answered: complete', () => {
  const s = someone();
  s.settings.checkupLast = Object.fromEntries(s.settings.accounts.map((a) => [a.id, TODAY]));
  confirmSetup(s, 'spend', TODAY);
  confirmSetup(s, 'savings', TODAY);
  applyFloor(s, TODAY, { kind: '2weeks' });
  s.recurring = [{ id: 'p1', type: 'income', amount: 2000000, currency: 'MDL', every: 'custom', unit: 'month', dom: 17, n: 1, start: '2026-12-17', pay: true, note: 'Salary', category: 'work', account: 'card', createdAt: 1, updatedAt: 1 }];
  const r = planSetup(s, TODAY);
  assert.equal(step(r, 'pay').done, true, step(r, 'pay').now);
  assert.equal(r.complete, true);
});

test('sealed data: no steps', () => {
  assert.deepEqual(planSetup({ _sealed: true }, TODAY).steps, []);
});

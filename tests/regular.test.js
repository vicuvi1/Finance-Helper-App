import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regularCandidates, ruleFrom } from '../js/recurring.js';
import { defaultState } from '../js/model.js';

const tx = (type, date, amount, extra = {}) => ({ id: `${type}-${date}-${amount}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'home', account: 'card', note: '', ...extra });

function state() {
  const s = defaultState();
  // A client paying different amounts with different notes, around the 5th.
  s.tx.push(tx('income', '2026-08-05', 2000000, { note: 'Project A' }), tx('income', '2026-09-07', 2400000, { note: 'Invoice 12' }), tx('income', '2026-10-05', 2200000, { note: 'Project A' }));
  // Rent, the same note every month.
  for (const m of ['08', '09', '10', '11']) s.tx.push(tx('expense', `2026-${m}-25`, 450000, { note: 'Rent' }));
  return s;
}

test('finds a varying salary by category and a bill by note', () => {
  const c = regularCandidates(state(), '2026-11-10');
  assert.equal(c.length, 2);
  const [inc, rent] = c; // incomes first
  assert.deepEqual([inc.type, inc.category, inc.amount, inc.day, inc.start, inc.note], ['income', 'work', 2200000, 5, '2026-12-05', 'Project A']);
  assert.deepEqual([rent.type, rent.note, rent.amount, rent.start], ['expense', 'Rent', 450000, '2026-11-25']);
});

test('skips what is already a rule, hidden, or not regular enough', () => {
  const s = state();
  s.recurring = [{ id: 'r', type: 'income', category: 'work', amount: 2200000, every: 'month', start: '2026-12-05' }];
  s.settings.regularHidden = { 'n|expense|rent': true };
  assert.equal(regularCandidates(s, '2026-11-10').length, 0);
  const t = state();
  t.tx = t.tx.filter((x) => !(x.type === 'income' && x.date < '2026-10-01')); // one month only
  assert.equal(regularCandidates(t, '2026-11-10').filter((x) => x.type === 'income').length, 0);
});

test('ruleFrom makes a monthly rule on the usual day', () => {
  const [inc] = regularCandidates(state(), '2026-11-10');
  const r = ruleFrom(inc, { id: 'x', now: 1, amount: 2300000 });
  assert.deepEqual([r.every, r.start, r.amount, r.type, r.lastDone], ['month', '2026-12-05', 2300000, 'income', null]);
});

test('Home suggests confirming a regular income only while none is set up', async () => {
  const { nextSteps } = await import('../js/nextsteps.js');
  const s = state();
  assert.ok(nextSteps(s, '2026-11-10', { max: 10 }).some((x) => x.id === 'regular:confirm'));
  s.recurring = [{ id: 'r', type: 'income', category: 'work', amount: 2200000, currency: 'MDL', account: 'card', every: 'month', start: '2026-12-05' }];
  assert.ok(!nextSteps(s, '2026-11-10', { max: 10 }).some((x) => x.id === 'regular:confirm'));
});

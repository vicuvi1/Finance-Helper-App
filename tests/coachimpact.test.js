// "Before → after" for coach proposals (js/coachimpact.js). Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import * as AI from '../js/ai.js';
import * as I from '../js/coachimpact.js';

const TODAY = '2026-12-06';
const tx = (id, type, amount, date, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'food', date, createdAt: 1, updatedAt: 1, ...extra });
function made() {
  const s = defaultState();
  for (const m of ['09', '10', '11']) s.tx.push(tx(`i${m}`, 'income', 2000000, `2026-${m}-05`), tx(`f${m}`, 'expense', 600000, `2026-${m}-12`));
  s.tx.push(tx('i12', 'income', 2000000, '2026-12-05'));
  return s;
}
const apply = (s, p) => AI.applyProposal(s, p, 1767000000000);
const check = (s, name, input) => AI.checkProposal(s, name, input, { today: TODAY });

test('snapshot: the five numbers come from the app', () => {
  const s = made();
  const a = I.snapshot(s, TODAY);
  assert.equal(typeof a.safe, 'number');
  assert.ok(a.low && /^\d{4}-\d{2}-\d{2}$/.test(a.low.date));
  assert.equal(typeof a.in12, 'number');
  assert.equal(typeof a.free, 'number');
});

test('a big spending today: the lowest point and 12 months go down, the real state stays', () => {
  const s = made();
  const before = JSON.stringify(s);
  const chk = check(s, 'propose_add_record', { type: 'expense', date: TODAY, amount: 5000, category: 'Food', reason: 'x' });
  const r = I.impactOf(s, chk, TODAY, apply);
  assert.equal(r.ok, true);
  assert.equal(JSON.stringify(s), before, 'nothing changes in the real state');
  const low = r.rows.find((x) => x.id === 'low');
  assert.ok(low && low.delta <= -500000, 'at least the 5 000 itself');
  assert.equal(low.good, false);
  assert.ok(r.rows.find((x) => x.id === 'in12').delta < 0);
  assert.match(I.impactText(r.rows), /lowest point −\d/);
});

test('a spending limit lower than the money allows: Safe to spend follows it', () => {
  const s = made();
  const chk = check(s, 'propose_spending_limit', { amount: 3000 });
  const r = I.impactOf(s, chk, TODAY, apply);
  const safe = r.rows.find((x) => x.id === 'safe');
  assert.ok(safe, 'Safe to spend changes');
  assert.ok(safe.after < safe.before);
  assert.match(I.impactParts(r.rows)[0].text, /^Safe to spend .+ → .+\/day$/);
});

test('remembering a note changes no number: no chips', () => {
  const s = made();
  const chk = check(s, 'propose_remember', { note: 'Made-up note', reason: 'x' });
  const r = I.impactOf(s, chk, TODAY, apply);
  assert.equal(r.ok, true);
  assert.equal(r.changed, false);
  assert.equal(I.impactText(r.rows), '');
});

test('a proposal that fails to apply says why, and reuses the given before', () => {
  const s = made();
  const before = I.snapshot(s, TODAY);
  const r = I.impactOf(s, { name: 'propose_delete_record', id: 'nope' }, TODAY, apply, { before });
  assert.equal(r.ok, false);
  assert.match(r.error, /gone/);
  assert.equal(r.before, before);
});

test('goal: a money goal moves sooner with more income, in months', () => {
  const s = made();
  s.settings.wealthGoal = { amount: 30000000, date: '2028-12', updatedAt: 1 };
  // The salary is a regular income already (else a first income rule replaces the usual-income estimate).
  apply(s, check(s, 'propose_recurring', { type: 'income', name: 'Made-up salary', amount: 20000, category: 'Work', start: '2027-01-05' }).proposal);
  const chk = check(s, 'propose_recurring', { type: 'income', name: 'Made-up side job', amount: 10000, category: 'Side jobs', start: '2026-12-20' });
  assert.equal(chk.ok, true, chk.error);
  const r = I.impactOf(s, chk, TODAY, apply);
  const g = r.rows.find((x) => x.id === 'goal');
  assert.ok(g, 'the goal date moves');
  assert.ok(g.months > 0 && g.good);
  assert.match(I.impactText(r.rows), /money goal \d+ months? sooner/);
});

test('compare and words: unchanged numbers are left out, a new goal date says when', () => {
  const b = { safe: 0, low: { value: 100000, date: '2027-01-04' }, in12: 500000, goal: null, free: 1000 };
  const a = { safe: 41200, low: { value: 900000, date: '2027-01-04' }, in12: 500050, goal: { name: 'Car', key: '2027-06' }, free: 1000 };
  const rows = I.compareSnapshots(b, a);
  assert.deepEqual(rows.map((r) => r.id), ['safe', 'low', 'goal']);
  assert.equal(I.impactText(rows), 'Safe to spend 0 → 412/day · lowest point +8k (4 Jan) · goal by Jun 2027');
  const later = I.compareSnapshots({ ...b, goal: { name: 'Car', key: '2027-06' } }, { ...b, goal: { name: 'Car', key: '2027-08' } });
  assert.equal(I.impactText(later), 'goal 2 months later');
  assert.equal(I.impactText(rows, { hidden: true }), 'Safe to spend ↑ · lowest point ↑ · goal by Jun 2027', 'amounts hidden: no figures');
});

test('short money and the cache', () => {
  assert.equal(I.shortMoney(45000), '450');
  assert.equal(I.shortMoney(820000), '8.2k');
  assert.equal(I.shortMoney(-1200000), '−12k');
  assert.equal(I.shortMoney(250000000), '2.5M');
  const c = I.impactCache(2);
  let n = 0;
  assert.equal(c('a', () => ++n), 1);
  assert.equal(c('a', () => ++n), 1);
  c('b', () => ++n); c('c', () => ++n);
  assert.equal(c('a', () => ++n), 4, 'the oldest went');
});

// Plan against what happened, goals on the way, this period against the last (js/planreal.js). Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { planVsActual, goalsOnLine, paceCompare } from '../js/planreal.js';

let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });

test('planVsActual: finished months with a remembered forecast, latest first, and how often the plan held', () => {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  s.tx.push(tx('2026-09-05', 'income', 2000000), tx('2026-09-10', 'expense', 1500000)); // ends at 15 000
  s.tx.push(tx('2026-10-05', 'income', 2000000), tx('2026-10-10', 'expense', 1900000)); // ends at 16 000
  s.settings.forecastLog = [
    { month: '2026-09', from: '2026-09-01', end: 1400000, income: 2000000, spent: 1600000, at: 1 }, // ended 1 000 above
    { month: '2026-10', from: '2026-10-01', end: 2000000, income: 2000000, spent: 1500000, at: 1 }, // ended 4 000 below
    { month: '2026-11', from: '2026-11-01', end: 2100000, income: 2000000, spent: 1500000, at: 1 }, // still running
  ];
  const p = planVsActual(s, '2026-11-15', { f: (c) => `${c / 100}` });
  assert.deepEqual(p.rows.map((r) => r.month), ['2026-10', '2026-09']);
  assert.equal(p.rows[0].diff.end, -400000);
  assert.equal(p.rows[0].diff.spent, 400000);
  assert.equal(p.rows[1].diff.end, 100000);
  assert.equal(p.count, 2);
  assert.equal(p.held, 1);
  assert.equal(p.spendMiss, 150000); // (+4 000 − 1 000) / 2
  assert.equal(p.incomeMiss, 0);
  assert.match(p.rows[0].words, /below plan/);
  assert.equal(planVsActual(defaultState(), '2026-11-15'), null);
});

test('goalsOnLine: open goals with how far, when at your pace, and what a date needs', () => {
  const s = defaultState();
  s.goals = [
    { id: 'g1', name: 'Trip', emoji: '✈️', target: 1000000, account: 'manual', saved: 400000, history: [{ date: '2026-10-01', amount: 300000 }], deadline: '2027-05-01', doneAt: null },
    { id: 'g2', name: 'Done one', target: 100, account: 'manual', saved: 100, doneAt: '2026-01-01' },
  ];
  const rows = goalsOnLine(s, '2026-11-15');
  assert.equal(rows.length, 1);
  const g = rows[0];
  assert.equal(g.name, 'Trip');
  assert.equal(g.remaining, 600000);
  assert.equal(g.ratio, 0.4);
  assert.equal(g.pace, 100000); // 3 000 over the last 90 days
  assert.equal(g.eta, '2027-05');
  assert.equal(g.deadline, '2027-05');
  assert.equal(g.perMonth, 100000);
  assert.equal(g.onTrack, true);
});

test('paceCompare: spending added up by day, this period against the one before', () => {
  const s = defaultState();
  s.tx.push(tx('2026-10-02', 'expense', 10000), tx('2026-10-20', 'expense', 50000), tx('2026-10-31', 'expense', 5000));
  s.tx.push(tx('2026-11-01', 'expense', 20000), tx('2026-11-03', 'expense', 30000), tx('2026-11-03', 'income', 999900));
  const p = paceCompare(s, '2026-11-01', '2026-11-30', '2026-11-10');
  assert.equal(p.days, 30);
  assert.equal(p.upTo, 10);
  assert.deepEqual(p.prev, { from: '2026-10-02', to: '2026-10-31' });
  assert.deepEqual(p.now.slice(0, 4), [20000, 20000, 50000, 50000]);
  assert.equal(p.spent, 50000);
  assert.equal(p.sameDay, 10000); // by its 10th day the earlier period had only the first 100
  assert.equal(p.diff, 40000);
  assert.equal(p.prevTotal, 65000);
  assert.equal(p.before.length, 30);
  // A period that is over is compared whole; nothing spent in either: nothing to show.
  assert.equal(paceCompare(s, '2026-10-02', '2026-10-31', '2026-11-10').upTo, 30);
  assert.equal(paceCompare(defaultState(), '2026-11-01', '2026-11-30', '2026-11-10'), null);
});

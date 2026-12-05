import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netWorthStory, MILESTONES } from '../js/nwstory.js';

const K = 100; // cents in a unit
const nw = (opening, totals, from = '2026-01') => {
  const [y, m] = from.split('-').map(Number);
  return { opening: opening * K, months: totals.map((t, i) => ({ key: `${y + Math.floor((m - 1 + i) / 12)}-${String(((m - 1 + i) % 12) + 1).padStart(2, '0')}`, total: t * K })) };
};
const sr = (rows) => ({ months: rows.map(([key, inc, out]) => ({ key, income: inc * K, spending: out * K })) });

test('a month\'s change splits into kept from income and other changes', () => {
  const s = netWorthStory(nw(1000, [3000, 2500, 12000]), sr([['2026-01', 5000, 3000], ['2026-02', 4000, 4500], ['2026-03', 6000, 1000]]), '2026-03-20');
  assert.deepEqual(s.months.map((m) => [m.change / K, m.kept / K, m.other / K]), [[2000, 2000, 0], [-500, -500, 0], [9500, 5000, 4500]]);
  assert.equal(s.year.change, 11000 * K);
  assert.equal(s.year.kept, 6500 * K);
  assert.equal(s.year.other, 4500 * K);
  assert.equal(s.best.key, '2026-03');
  assert.equal(s.worst.key, '2026-02');
  assert.equal(s.streak, 1);
  assert.equal(s.months.at(-1).running, true);
});

test('round numbers passed, turning positive, and the next one at your pace', () => {
  const s = netWorthStory(nw(-8000, [-5000, -1000, 2000, 6000, 11000]), sr([
    ['2026-01', 4000, 1000], ['2026-02', 5000, 1000], ['2026-03', 4000, 1000], ['2026-04', 5000, 1000], ['2026-05', 6000, 1000]]), '2026-05-10');
  assert.equal(s.positiveSince, '2026-03');
  assert.deepEqual(s.passed.map((p) => [p.amount / K, p.key]), [[10000, '2026-05'], [5000, '2026-04'], [2500, '2026-04'], [1000, '2026-03']]);
  assert.equal(s.streak, 5);
  assert.equal(s.pace, 3500 * K); // the 4 full months (May is running)
  assert.deepEqual(s.next, { amount: 25000 * K, months: 4, key: '2026-09' });
});

test('a total that dips below a round number counts from when it came back; no pace, no date', () => {
  const s = netWorthStory(nw(0, [1200, 800, 1500]), sr([]), '2026-03-01');
  assert.deepEqual(s.passed.map((p) => p.key), ['2026-03']);
  assert.equal(s.pace, 0);
  assert.deepEqual(s.next, { amount: 2500 * K, months: null, key: null });
  assert.equal(s.positiveSince, null);
  assert.ok(MILESTONES.includes(100000 * K));
});

test('the year starts at last December', () => {
  const s = netWorthStory(nw(0, [500, 900, 1400], '2025-11'), sr([]), '2026-01-15');
  assert.equal(s.year.start, 900 * K);
  assert.equal(s.year.change, 500 * K);
});

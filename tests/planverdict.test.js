import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planVerdict as raw, balanceAge, usualMiss, staleNote, freshRange } from '../js/planverdict.js';
import { defaultState } from '../js/model.js';

// formatMoney uses non-breaking spaces; compare with plain ones.
const planVerdict = (...a) => { const v = raw(...a); return v && { ...v, text: v.text.replace(/\s/g, ' ') }; };

// A made-up 90-day forecast: only the fields planVerdict reads.
const fc = (low, { start = 500000, end = 600000, last = '2027-03-06' } = {}) => ({
  start, end, low, daily: 10000, days: 90, events: [],
  points: [{ date: '2026-12-06', value: start }, { date: last, value: end }],
});

test('fine: names the month the forecast reaches and the lowest point', () => {
  const v = planVerdict(fc({ date: '2027-01-04', value: 312345 }));
  assert.equal(v.tone, 'ok');
  assert.equal(v.text, "You're fine until March: your money stays above 3 100 MDL.");
});

test('under zero with enough savings: move what is needed, rounded up to 100 lei', () => {
  const v = planVerdict(fc({ date: '2027-02-04', value: -123456 }), { savings: 5000000 });
  assert.equal(v.tone, 'bad');
  assert.equal(v.text, 'Money gets tight around 4 Feb: move 1 300 MDL from savings before then.');
});

test('under zero: the safety floor is added to what to move', () => {
  const v = planVerdict(fc({ date: '2027-02-04', value: -100000 }), { savings: 5000000, floor: 200000 });
  assert.match(v.text, /move 3 000 MDL from savings/);
});

test('under zero, not enough savings: move what there is, spend less for the rest', () => {
  const v = planVerdict(fc({ date: '2027-02-04', value: -300000 }), { savings: 100050 });
  assert.equal(v.text, 'Money gets tight around 4 Feb: move 1 000 MDL from savings and spend about 2 000 MDL less before then.');
});

test('under zero, no savings: spend less', () => {
  const v = planVerdict(fc({ date: '2027-02-04', value: -300000 }));
  assert.match(v.text, /spend about 3 000 MDL less before then/);
});

test('above zero but under the safety floor: a warning, not an alarm', () => {
  const v = planVerdict(fc({ date: '2027-01-10', value: 150000 }), { floor: 200000 });
  assert.equal(v.tone, 'warn');
  assert.match(v.text, /^Money gets thin around 10 Jan: about 1 500 MDL left, under the 2 000 MDL you like to keep\.$/);
});

test('nothing to say without money or plans', () => {
  assert.equal(planVerdict(null), null);
  assert.equal(planVerdict({ start: 0, end: 0, low: { date: '2026-12-06', value: 0 }, daily: 0, events: [], points: [{ date: '2026-12-06', value: 0 }] }), null);
});

// ---------- Freshness: how old the balances are ----------

test('balances last checked a week or more ago: a note under the verdict', () => {
  const ok = { date: '2027-01-04', value: 312345 };
  assert.equal(planVerdict(fc(ok), { checked: 3 }).sub, undefined);
  assert.equal(planVerdict(fc(ok), { checked: 12 }).sub, 'balances last checked 12 days ago');
  assert.equal(staleNote(null), '');
  assert.equal(planVerdict(null, { checked: 12 }), null);
});

test('balanceAge: the oldest check among the spending accounts', () => {
  const s = defaultState();
  s.tx = [];
  s.settings.spendFrom = ['card', 'wallet'];
  assert.equal(balanceAge(s, '2026-12-06'), null);
  s.settings.checkupLast = { card: '2026-12-01', safe: '2026-01-01' }; // savings don't count
  s.reconciliations = [{ id: 'p', account: 'wallet', date: '2026-11-24', real: 0, app: 0, diff: 0 }];
  const a = balanceAge(s, '2026-12-06');
  assert.ok(a);
  assert.equal(a.account, 'wallet');
  assert.equal(a.days, 12);
  assert.equal(usualMiss(s, '2026-12-06'), 0);
  s.settings.realityHistory = [
    { id: 'h1', date: '2026-11-24', updatedAt: 1, rows: [{ account: 'wallet', base: 30000 }] },
    { id: 'h2', date: '2026-11-10', updatedAt: 1, rows: [{ account: 'wallet', base: -10000 }] },
  ];
  assert.equal(usualMiss(s, '2026-12-06'), 20000);
});

test('freshRange widens the likely range with age, never moves the line', () => {
  const f = { daily: 10000, points: [{ date: '2026-12-06', value: 100, low: 100, high: 100 }, { date: '2026-12-07', value: 90, low: 80, high: 100 }] };
  assert.equal(freshRange(f, 3).fresh, 0);
  const w = freshRange(f, 20, 5000);
  assert.equal(w.fresh, 10000 * 20 * 0.1 + 5000);
  assert.deepEqual(w.points[1], { date: '2026-12-07', value: 90, low: 80 - 25000, high: 100 + 25000 });
  assert.equal(freshRange(f, 500).fresh, 10000 * 60 * 0.1); // capped at 60 days
  assert.equal(f.points[1].low, 80); // the original is untouched
});

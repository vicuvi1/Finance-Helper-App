import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planVerdict as raw } from '../js/planverdict.js';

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

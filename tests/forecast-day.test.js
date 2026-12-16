import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { timeline } from '../js/timeline.js';
import { forecastDay } from '../js/planmath.js';

test('day details reconcile transfers and everyday spending in both views', () => {
  const date = '2028-02-29';
  const t = { start: 100, other: 10, points: [{ date, value: 60, total: 110 },
    { date: '2028-03-01', value: -5, total: 45 }],
    events: [{ date, kind: 'save', amount: -40, all: 0 }] };
  assert.equal(forecastDay(t, 0).opening, 100);
  assert.equal(forecastDay(t, 0, true).opening, 110);
  assert.equal(forecastDay(t, 0, true).rows.length, 0);
  assert.equal(forecastDay(t, 1).rows[0].amount, -65);
  assert.equal(forecastDay(t, 1).closing, -5);
});

test('a purchase preview affects the chosen day, keeps the floor and leaves records untouched', () => {
  const s = defaultState();
  const before = JSON.stringify(s);
  const opts = { days: 365, purchase: { date: '2028-02-29', amount: 12345 } };
  const t = timeline(s, '2028-02-28', opts);
  assert.equal(t.points[0].value, t.start);
  assert.equal(t.points[1].value, t.start - 12345);
  assert.equal(t.points.at(-1).total, t.start + t.other - 12345);
  assert.equal(JSON.stringify(s), before);
});

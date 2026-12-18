// A forecast that misses the same way month after month (js/monthcheck.js forecastBias). Made-up numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { forecastBias } from '../js/monthcheck.js';
import { nextSteps } from '../js/nextsteps.js';

let n = 0;
const tx = (date, type, amount) => ({ id: `b${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1 });
const snap = (month, income, spent) => ({ month, from: `${month}-01`, end: 0, income, spent, at: 1 });
const f = (c) => `${c / 100}`;

// Planned 20 000 in and 8 000 out each month; what really happened is given per month.
function make(real) {
  const s = defaultState();
  s.settings.forecastLog = real.map(([m]) => snap(m, 2000000, 800000));
  for (const [m, inc, out] of real) { s.tx.push(tx(`${m}-05`, 'income', inc)); s.tx.push(tx(`${m}-10`, 'expense', out)); }
  return s;
}

test('income short three months running: one finding, average shortfall, whole lei', () => {
  const s = make([['2026-08', 1800000, 800000], ['2026-09', 1750000, 790000], ['2026-10', 1810000, 810000]]);
  const b = forecastBias(s, '2026-11-03', f);
  assert.equal(b.length, 1);
  assert.equal(b[0].kind, 'income');
  assert.deepEqual(b[0].months, ['2026-08', '2026-09', '2026-10']);
  assert.equal(b[0].avg, 213300); // (200 000 + 250 000 + 190 000) / 3, whole lei
  assert.ok(Number.isInteger(b[0].avg / 100));
  assert.match(b[0].words, /3 months running, about 2133 a month/);
});

test('spending over by a clear amount every month', () => {
  const s = make([['2026-09', 2000000, 1000000], ['2026-10', 2000000, 950000]]);
  const b = forecastBias(s, '2026-11-20', f);
  assert.deepEqual(b.map((x) => x.kind), ['spend']);
  assert.equal(b[0].avg, 175000);
});

test('one good month breaks the streak; small misses and a single month say nothing', () => {
  assert.deepEqual(forecastBias(make([['2026-08', 1800000, 800000], ['2026-09', 2000000, 800000], ['2026-10', 1800000, 800000]]), '2026-11-03'), []);
  assert.deepEqual(forecastBias(make([['2026-09', 1990000, 820000], ['2026-10', 1985000, 830000]]), '2026-11-03'), [], 'under 500 lei / 5% is noise');
  assert.deepEqual(forecastBias(make([['2026-10', 1000000, 2000000]]), '2026-11-03'), [], 'one month is not a pattern');
  assert.deepEqual(forecastBias(defaultState(), '2026-11-03'), []);
});

test('the running month is never judged', () => {
  const s = make([['2026-10', 1800000, 800000], ['2026-11', 1800000, 800000]]);
  assert.deepEqual(forecastBias(s, '2026-11-20'), [], 'only October is finished');
});

test('Home offers one step to fix it', () => {
  const s = make([['2026-08', 1800000, 800000], ['2026-09', 1750000, 790000], ['2026-10', 1810000, 810000]]);
  const day = '2026-11-12';
  // Steps that need doing come first (up to 3); put the others off with "Later" to reach it.
  const hidden = {};
  for (let i = 0; i < 6; i++) for (const x of nextSteps(s, day, { hidden })) if (!x.id.startsWith('bias:')) hidden[x.id] = day;
  const step = nextSteps(s, day, { hidden }).find((x) => x.id.startsWith('bias:'));
  assert.ok(step, 'a bias step is shown');
  assert.equal(step.id, 'bias:income:2026-10');
  assert.equal(step.act, 'pay-open');
});

test('gaps and partial months cannot establish consecutive monthly misses',()=>{
  const gap=make([['2026-08',1000000,800000],['2026-10',1000000,800000]]);
  assert.deepEqual(forecastBias(gap,'2026-11-03'),[]);
  const partial=make([['2026-09',1000000,800000],['2026-10',1000000,800000]]);
  partial.settings.forecastLog[1].from='2026-10-15';
  assert.deepEqual(forecastBias(partial,'2026-11-03'),[]);
});

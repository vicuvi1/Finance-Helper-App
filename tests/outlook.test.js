// How sure the forecast is, what moves it, the runway and rising prices (js/outlook.js). Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { addDays } from '../js/dates.js';
import { seeded, spendDays, odds, oddsWords, drivers, runway, priceRise } from '../js/outlook.js';

const TODAY = '2026-11-15';
let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `o${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
const rule = (id, type, amount, start, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'home', note: id, every: 'month', start, ...extra });
// 100 lei most days, 900 every tenth day; rent 3 000 on the 20th, pay 12 000 on the 5th.
function state(start) {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = start;
  let spent = 0;
  for (let d = 0; d < 90; d++) { const a = d % 10 === 0 ? 90000 : 10000; spent += a; s.tx.push(tx(addDays(TODAY, -d), 'expense', a)); }
  s.settings.accounts.find((a) => a.id === 'card').start = start + spent; // so `start` is what is on the card today
  s.recurring = [rule('rent', 'expense', 300000, '2026-11-20'), rule('pay', 'income', 1200000, '2026-12-05')];
  return s;
}

test('the dice are seeded: the same day gives the same answer', () => {
  const a = seeded('x'); const b = seeded('x'); const c = seeded('y');
  const xs = [a(), a(), a()];
  assert.deepEqual(xs, [b(), b(), b()]);
  assert.notDeepEqual(xs, [c(), c(), c()]);
  assert.ok(xs.every((v) => v >= 0 && v < 1));
  const s = state(2000000);
  assert.deepEqual(odds(s, TODAY), odds(s, TODAY));
  assert.equal(spendDays(s, TODAY).length, 90);
  assert.equal(odds(defaultState(), TODAY), null);
});

test('odds: plenty of money stays above the floor, a thin margin often does not', () => {
  const rich = odds(state(5000000), TODAY, { days: 60, floor: 100000 });
  assert.equal(rich.stay, 1);
  assert.equal(rich.zero, 0);
  assert.equal(rich.worst, null);
  assert.ok(rich.end.p10 <= rich.end.p50 && rich.end.p50 <= rich.end.p90);
  assert.ok(Math.abs(rich.end.p50 - rich.plan.end) < 400000); // the middle future is near the one forecast
  assert.equal(rich.parts.spending, true);
  assert.equal(rich.parts.rates, false);
  // The plan's lowest point sits only a little above the floor: many futures go under it.
  const base = odds(state(5000000), TODAY, { days: 60, floor: 0 });
  const thin = odds(state(5000000), TODAY, { days: 60, floor: base.plan.low - 30000 });
  assert.ok(thin.stay > 0.05 && thin.stay < 0.95, `stay ${thin.stay}`);
  assert.ok(thin.worst && thin.worst.share > 0);
  assert.equal(thin.zero, 0);
  // A higher floor can only make it harder.
  const tighter = odds(state(5000000), TODAY, { days: 60, floor: base.plan.low + 200000 });
  assert.ok(tighter.stay <= thin.stay);
});

test('oddsWords: shares in plain words', () => {
  assert.equal(oddsWords(1), 'almost certain');
  assert.equal(oddsWords(0.9), '9 in 10');
  assert.equal(oddsWords(0.75), '3 in 4');
  assert.equal(oddsWords(0.5), 'about even');
  assert.equal(oddsWords(0.25), '1 in 4');
  assert.equal(oddsWords(0.1), '1 in 10');
  assert.equal(oddsWords(0), 'almost never');
});

test('drivers: what the year depends on, biggest first', () => {
  const s = state(5000000);
  s.recurring.push(rule('usd', 'income', 100000, '2026-12-20', { currency: 'USD' }));
  s.rates = { ...(s.rates || {}), base: 'MDL', USD: 17.5, MDL: 1, date: TODAY };
  const d = drivers(s, TODAY, { f: (c) => `${Math.round(c / 100)}` });
  assert.ok(d.length >= 3);
  assert.ok(d.every((x, i) => !i || d[i - 1].impact >= x.impact));
  const ids = d.map((x) => x.id);
  assert.ok(ids.includes('everyday'));
  assert.ok(ids.includes('income'));
  assert.ok(ids.includes('bill'));
  const rent = d.find((x) => x.id === 'bill').impact; // 10% of the rent in view (12 or 13 payments)
  assert.ok(rent === 12 * 30000 || rent === 13 * 30000, `rent ${rent}`);
  assert.match(d.find((x) => x.id === 'everyday').words, /10% more on everyday things/);
});

test('runway: how long all your money lasts with no income', () => {
  const s = state(5000000);
  const r = runway(s, TODAY);
  // About 180 lei a day everyday + 3 000 rent a month ≈ 8 500 a month: 50 000 lasts about 6 months.
  assert.ok(r.burn > 700000 && r.burn < 1000000, `burn ${r.burn}`);
  assert.ok(r.months > 5 && r.months < 7.5, `months ${r.months}`);
  assert.equal(r.money, 5000000);
  assert.equal(r.more, false);
  assert.match(r.until, /^2027-0[4-7]/);
  const none = runway(defaultState(), TODAY);
  assert.equal(none.months, null);
});

test('priceRise: the line is lowered by what dearer months add up to', () => {
  const pts = Array.from({ length: 25 }, (_, i) => ({ key: `m${i}`, value: 1000000, low: 900000, high: 1100000 }));
  assert.equal(priceRise(pts, 500000, 0), pts);
  const up = priceRise(pts, 500000, 10);
  assert.equal(up[0].value, 1000000);
  assert.ok(up[12].value < up[6].value && up[24].value < up[12].value);
  // After a year a month costs 10% more: 500 lei on 5 000; the 12 months before it cost less than that each.
  const year = 1000000 - up[12].value;
  assert.ok(year > 200000 && year < 12 * 50000, `year ${year}`);
  assert.equal(up[12].high - up[12].value, 100000);
});

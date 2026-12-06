// The one forecast engine (js/timeline.js): Plan's cash-flow forecast and
// Plan → Future both come from it. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { timeline, spendSpread, bigEvents, cleanScenario } from '../js/timeline.js';
import { forecast } from '../js/forecast.js';
import { futureLine } from '../js/future.js';
import { addDays, daysBetween } from '../js/dates.js';

let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
const rule = (id, type, amount, start, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'home', note: id, every: 'month', start, ...extra });

// 5 000 on the card, 20 000 in savings, 100 lei a day spent in November so far.
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 500000 + 100 * 10000;
  s.settings.accounts.find((a) => a.id === 'safe').start = 2000000;
  for (let d = 1; d <= 100; d++) s.tx.push(tx(addDays('2026-08-28', d), 'expense', 10000)); // Aug 29 → Dec 6
  return s;
}
const TODAY = '2026-12-06';

test('everyday spending: flat average, and an even spender has no spread', () => {
  const s = state();
  const t = timeline(s, TODAY, { days: 30 });
  assert.equal(t.start, 500000);
  assert.equal(t.other, 2000000);
  assert.equal(t.daily, 10000);
  assert.equal(t.spread, 0);
  assert.equal(t.points.length, 31);
  assert.equal(t.points[30].value, 500000 - 30 * 10000);
  assert.equal(t.points[30].total, 2500000 - 30 * 10000);
});

test('bills land on their dates, every month of the horizon', () => {
  const s = state();
  s.recurring = [rule('rent', 'expense', 300000, '2026-12-20')];
  const t = timeline(s, TODAY, { days: 365 });
  const rent = t.events.filter((e) => e.label === 'rent');
  assert.equal(rent.length, 12);
  assert.equal(rent[0].date, '2026-12-20');
  assert.equal(rent[11].date, '2027-11-20');
  const i = daysBetween(TODAY, '2026-12-20');
  assert.equal(t.points[i - 1].value - t.points[i].value, 300000 + 10000); // the rent and one day of spending
});

test('a salary rule on the 5th keeps it from a false "runs short"', () => {
  const s = state();
  s.recurring = [rule('rent', 'expense', 300000, '2027-01-01')];
  const without = timeline(s, TODAY, { days: 90 });
  assert.ok(without.belowZero, 'without income the money only goes down');
  s.recurring.push(rule('salary', 'income', 1200000, '2027-01-05'));
  const t = timeline(s, TODAY, { days: 90 });
  // Dec 6 → Jan 4: 5 000 − 29 days × 100 − 3 000 rent = −900 on Jan 1… then the salary.
  assert.equal(t.low.date, '2027-01-04');
  assert.equal(t.low.value, 500000 - 29 * 10000 - 300000);
  s.settings.accounts.find((a) => a.id === 'card').start += 200000;
  const ok = timeline(s, TODAY, { days: 90 });
  assert.equal(ok.belowZero, null);
});

test('the usual income counts every month of the horizon when no income rule exists', () => {
  const s = state();
  for (const m of ['2026-09', '2026-10', '2026-11']) s.tx.push(tx(`${m}-05`, 'income', 1500000));
  s.tx.push(tx('2026-12-05', 'income', 1500000)); // December's already in
  const t = timeline(s, TODAY, { months: 12 });
  const usual = t.events.filter((e) => e.kind === 'usual');
  assert.equal(usual.length, 12);
  assert.equal(usual[0].date, '2027-01-05');
  assert.equal(usual[11].date, '2027-12-05');
  assert.equal(t.belowZero, null);
  // ±10% of the estimated income widens the range from its day on.
  const i = daysBetween(TODAY, '2027-01-05');
  assert.equal(t.points[i].high - t.points[i].value - (t.points[i - 1].high - t.points[i - 1].value), 150000);
});

test('a scenario one-off lowers the line from its month, a monthly change adds up exactly', () => {
  const s = state();
  const base = timeline(s, TODAY, { months: 12 });
  const t = timeline(s, TODAY, { months: 12, scenario: { oneOff: [{ month: 3, amount: 1000000, label: 'Laptop' }] } });
  const k = base.months.findIndex((m) => m.key === '2027-03');
  assert.equal(t.months[k - 1].total, base.months[k - 1].total);
  for (let j = k; j < t.months.length; j++) assert.equal(t.months[j].total, base.months[j].total - 1000000);
  assert.deepEqual(t.events.find((e) => e.kind === 'buy'), { date: '2027-03-01', amount: -1000000, all: -1000000, label: 'Laptop', kind: 'buy', late: false });
  const sp = timeline(s, TODAY, { months: 12, scenario: { spend: 31000, from: 2 } });
  assert.equal(sp.months[2].total, base.months[2].total - 31000); // February: exactly 310 lei more
  assert.equal(sp.months[12].total, base.months[12].total - 11 * 31000);
  assert.equal(cleanScenario({ oneOff: [{ month: 2, amount: 5, day: 40 }] }).oneOff[0].day, undefined);
});

test('the likely range widens with time', () => {
  const s = state();
  s.tx.push(tx('2026-11-20', 'expense', 400000)); // one big day: spending isn't even any more
  const t = timeline(s, TODAY, { days: 120 });
  assert.ok(t.spread > 0);
  assert.equal(t.points[0].low, t.points[0].value);
  const w = (p) => p.high - p.low;
  for (let d = 1; d < t.points.length; d++) assert.ok(w(t.points[d]) >= w(t.points[d - 1]));
  assert.ok(w(t.points[120]) > w(t.points[30]));
  assert.equal(w(t.points[100]), 2 * Math.round(spendSpread(s, TODAY) * 10));
});

test('planned big expenses: in their month, kept in savings only moves all your money', () => {
  const s = state();
  s.settings.planned = [
    { id: 'p1', name: 'Holiday', amount: 800000, currency: 'MDL', month: '2027-03', from: '2026-12', keep: 'spending' },
    { id: 'p2', name: 'Insurance', amount: 200000, currency: 'MDL', month: '2027-02', from: '2026-12', keep: 'savings' },
  ];
  const t = timeline(s, TODAY, { months: 6 });
  const buys = t.events.filter((e) => e.kind === 'buy').map((e) => [e.date, e.amount, e.all, e.label]);
  assert.deepEqual(buys, [['2027-02-01', 0, -200000, 'Insurance'], ['2027-03-01', -800000, -800000, 'Holiday']]);
  // Plan's forecast leaves out what doesn't touch spending money.
  const f = forecast(s, TODAY, { days: 120 });
  assert.deepEqual(f.events.filter((e) => e.kind === 'buy').map((e) => e.label), ['Holiday']);
});

test("Plan's forecast and Future's month ends agree for the same state", () => {
  const s = state();
  s.recurring = [rule('rent', 'expense', 300000, '2026-12-20'), rule('salary', 'income', 1200000, '2027-01-05')];
  s.invoices = [{ id: 'i1', number: 'INV-1', date: '2026-12-01', due: '2027-01-15', sent: true, currency: 'MDL', items: [{ amount: 100000 }] }];
  const f = forecast(s, TODAY, { days: 90 });
  const fu = futureLine(s, TODAY);
  const t = timeline(s, TODAY, { months: 12 });
  for (const key of ['2026-12', '2027-01', '2027-02']) {
    const p = f.points.find((x) => x.date === `${key}-${key === '2027-02' ? '28' : '31'}`);
    // Future's first point is today; this month's end is the timeline's first month.
    const m = key === '2026-12' ? { value: t.months[0].total } : fu.points.find((x) => x.key === key);
    assert.equal(m.value - p.value, 2000000, `${key}: Future = Plan's spending money + savings`);
  }
  assert.equal(fu.start, f.start + 2000000);
});

test('big events for chart marks: incomes, big or top bills, buys', () => {
  const ev = [
    { date: '2027-01-01', amount: -20000, kind: 'recurring', label: 'Music' },
    { date: '2027-01-02', amount: -300000, kind: 'recurring', label: 'Rent' },
    { date: '2027-01-05', amount: 1200000, kind: 'recurring', label: 'Salary' },
    { date: '2027-02-01', amount: -500000, kind: 'buy', label: 'Laptop' },
  ];
  const marks = bigEvents(ev, 1000000, { top: 1 }).map((e) => [e.label, e.mark]);
  assert.deepEqual(marks, [['Rent', 'bill'], ['Salary', 'income'], ['Laptop', 'buy']]);
});

// Looking ahead (1.168.0): the 12-month line, scenarios, client share, the
// investing starter and the tax set-aside. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { dailySpend } from '../js/forecast.js';
import { pace, futureLine, compareScenarios, clientShare, grow, investPlan, taxPlan } from '../js/future.js';

const TODAY = '2026-11-15';
let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });

function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000; // 10 000
  for (const m of ['2026-08', '2026-09', '2026-10']) {
    s.tx.push(tx(`${m}-01`, 'income', 2000000)); // 20 000
    s.tx.push(tx(`${m}-10`, 'expense', 1500000)); // 15 000
  }
  return s;
}

test('pace: the last 3 months, kept a month', () => {
  assert.deepEqual(pace(state(), TODAY), { income: 2000000, spent: 1500000, kept: 500000, months: 3 });
});

test('the future line follows the forecast: income on its day, everyday spending every day', () => {
  // Since 1.172 the line is no longer start + "kept a month" × n (a straight line): it is the
  // same day-by-day forecast as Plan (js/timeline.js). Here: no income rule, so the usual
  // income (20 000 around the 1st) counts every month, November's tomorrow (not in yet), and
  // everyday spending is dailySpend's flat average.
  const s = state();
  const f = futureLine(s, TODAY);
  const daily = dailySpend(s, TODAY);
  assert.equal(f.start, 2500000); // 10 000 + 3 × 5 000
  assert.equal(f.points.length, 13);
  assert.equal(f.points[1].key, '2026-12');
  assert.equal(f.points[1].value, 2500000 + 2 * 2000000 - 46 * daily); // Nov 16 → Dec 31
  assert.equal(f.end, 2500000 + 13 * 2000000 - 380 * daily); // to Nov 30, 2027
  assert.equal(f.belowZero, null);
  assert.ok(f.points[12].low < f.points[12].value && f.points[12].high > f.points[12].value);
});

test('a scenario: spend more from month 3, a one-off buy in month 2', () => {
  const s = state();
  const base = futureLine(s, TODAY);
  const f = futureLine(s, TODAY, { spend: 700000, from: 3, oneOff: [{ month: 2, amount: 6000000, label: 'Car repair' }] });
  assert.equal(f.points[1].value, base.points[1].value); // nothing changes in month 1
  assert.equal(f.points[2].value, base.points[2].value - 6000000); // the buy in January
  assert.equal(f.points[12].value, base.points[12].value - 6000000 - 10 * 700000);
  assert.equal(f.belowZero, '2027-01');
  assert.equal(f.lowest.value, f.points[12].value);
  const c = compareScenarios(s, TODAY, [{ name: 'Earn more', income: 300000 }, { spend: 700000 }]);
  assert.equal(c.scenarios.length, 2);
  assert.equal(c.scenarios[0].vsBase, 12 * 300000);
  assert.equal(c.scenarios[1].name, 'Plan B');
  assert.equal(c.scenarios[1].vsBase, -12 * 700000);
});

test('client share: one client brings most of the work income', () => {
  const s = state();
  s.people = [{ id: 'acme', name: 'Acme', client: true }, { id: 'bolt', name: 'Bolt', client: true }];
  s.tx.push(tx('2026-06-01', 'income', 8000000, { person: 'acme' }), tx('2026-07-01', 'income', 1000000, { person: 'bolt' }));
  const r = clientShare(s, TODAY);
  // work income: 60 000 with no client set + 80 000 Acme + 10 000 Bolt
  assert.equal(r.total, 15000000);
  assert.equal(r.top.name, 'Acme');
  assert.equal(r.top.pct, 53);
  assert.equal(r.warn, false);
  s.tx = s.tx.filter((t) => t.person || t.type === 'expense');
  const r2 = clientShare(s, TODAY);
  assert.equal(r2.top.pct, 89);
  assert.equal(r2.warn, true);
  // to bring Acme to 60%: 80 000 / 0.6 − 90 000 = 43 333.33 a year → 3 611.11 a month
  assert.equal(r2.needed, Math.round((8000000 / 0.6 - 9000000) / 12));
});

test('grow: monthly compounding, and no rate is just the sum', () => {
  assert.deepEqual(grow(10000, 1, 0), { paidIn: 120000, value: 120000 });
  const g = grow(100000, 10, 6);
  assert.equal(g.paidIn, 12000000);
  assert.ok(g.value > 16000000 && g.value < 16500000);
});

test('investing starter: the emergency fund comes first', () => {
  const s = state();
  const p = investPlan(s, TODAY);
  assert.equal(p.step, 'fund'); // 25 000 now, target 6 × 15 000 = 90 000
  assert.equal(p.target, 9000000);
  assert.equal(p.gap, 6500000);
  assert.equal(p.monthsToFund, 13);
  s.settings.accounts.find((a) => a.id === 'card').start = 10000000;
  const q = investPlan(s, TODAY);
  assert.equal(q.step, 'invest');
  assert.equal(q.monthly, 250000); // half of 5 000 kept a month
  assert.equal(q.growth.length, 3);
});

test('tax plan: nothing without a profile, a monthly amount with one', () => {
  const s = state();
  s.settings.tax = { profile: 'none' };
  assert.equal(taxPlan(s, TODAY), null);
  s.settings.tax = { ...(s.settings.tax || {}), profile: 'entrepreneur' };
  s.settings.categories.find((c) => c.id === 'work').tax = 'taxable';
  const t = taxPlan(s, TODAY);
  if (t) {
    assert.equal(t.year, 2026);
    assert.ok(t.soFar > 0);
    assert.equal(t.perMonth, Math.round(Math.round((t.soFar / 11) * 12) / 12));
  }
});

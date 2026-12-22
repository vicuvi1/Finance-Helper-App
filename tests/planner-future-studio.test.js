// Unit tests for v1.217 Plan & Future Studio pure math:
// monthlyCashflowBreakdown, accountFundingReadiness, billConcentration,
// projectDetailed, step end dates (until), comparePlansMatrix, and lifeplan yearlySummary.
// Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { timeline } from '../js/timeline.js';
import { monthlyCashflowBreakdown, accountFundingReadiness, billConcentration } from '../js/planmath.js';
import { projectDetailed, FUTURE_SPANS } from '../js/future.js';
import { cleanEvent, offsets, toScenario } from '../js/lifeevents.js';
import { addPlan, addStep, comparePlans, comparePlansMatrix, PLAN_SPANS } from '../js/plans.js';
import { addGoal, project, yearlySummary, PLANNER_PRESETS } from '../js/lifeplan.js';

const TODAY = '2026-11-15';
let seq = 0;
const tx = (date, type, amount, extra = {}) => ({
  id: `pf-${++seq}`, type, amount, currency: 'MDL', rate: 1, base: amount,
  date, category: type === 'income' ? 'work' : 'food', account: 'card',
  note: '', createdAt: 1, updatedAt: 1, ...extra,
});

function baseState() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 2000000; // 20 000 MDL
  s.settings.accounts.push({ id: 'eurcard', name: 'EUR Card', kind: 'card', currency: 'EUR', start: 20000, color: '#6aa7ff' }); // 200 EUR
  s.rates = { usd: { MDL: 18, EUR: 0.9 } };
  for (const m of ['2026-08', '2026-09', '2026-10']) {
    s.tx.push(tx(`${m}-01`, 'income', 3000000)); // 30 000 MDL
    s.tx.push(tx(`${m}-10`, 'expense', 1500000)); // 15 000 MDL
  }
  s.recurring.push(
    { id: 'r-pay', type: 'income', amount: 3000000, currency: 'MDL', account: 'card', category: 'work', note: 'Salary', every: 'month', start: '2026-12-01', updatedAt: 1 },
    { id: 'r-rent', type: 'expense', amount: 900000, currency: 'MDL', account: 'card', category: 'home', note: 'Rent', every: 'month', start: '2026-11-20', updatedAt: 1 },
    { id: 'r-cloud', type: 'expense', amount: 35000, currency: 'EUR', account: 'eurcard', category: 'work', note: 'Cloud EUR', every: 'month', start: '2026-11-25', updatedAt: 1 }, // 350 EUR > 200 EUR balance!
  );
  return s;
}

test('monthlyCashflowBreakdown reconciles opening + income - bills - buys - everyday - saved === closing', () => {
  const s = baseState();
  const t = timeline(s, TODAY, { days: 90, keep: 500000 });
  const rows = monthlyCashflowBreakdown(t, { floor: 500000, all: false });
  assert.ok(rows.length >= 3);
  for (const r of rows) {
    assert.equal(r.opening + r.income - r.bills - r.buys - r.everyday - r.saved, r.closing);
    assert.equal(r.net, r.closing - r.opening);
    assert.ok(r.low.date >= `${r.key}-01`);
    assert.ok(r.endIdx >= r.startIdx);
  }
  // Consecutive months connect smoothly.
  for (let i = 1; i < rows.length; i++) {
    assert.equal(rows[i].opening, rows[i - 1].closing);
  }
});

test('accountFundingReadiness flags short accounts with exact shortfall and date in account currency', () => {
  const s = baseState();
  const list = accountFundingReadiness(s, TODAY, { days: 30 });
  assert.equal(list.length, 2);
  // Short account sorts first.
  const eur = list[0];
  assert.equal(eur.id, 'eurcard');
  assert.equal(eur.currency, 'EUR');
  assert.equal(eur.status, 'short');
  assert.equal(eur.shortfall, 15000); // 200 EUR - 350 EUR = -150 EUR
  assert.equal(eur.firstShortDate, '2026-11-25');
  const card = list[1];
  assert.equal(card.id, 'card');
  assert.equal(card.status, 'ok');
  assert.equal(card.shortfall, 0);
});

test('billConcentration computes fixed-cost ratio and identifies heaviest bill week', () => {
  const s = baseState();
  const c = billConcentration(s, TODAY, { days: 30 });
  assert.equal(c.monthlyIncome, 3000000);
  assert.ok(c.monthlyBills > 900000);
  assert.ok(c.ratio > 0.3 && c.ratio < 0.7);
  assert.equal(c.weeks.length, 4);
  assert.ok(c.heaviest && ['w3', 'w4'].includes(c.heaviest.id));
});

test('projectDetailed supports 1Y..20Y spans, compounding of invested surplus, inflation deflation, and FI tracking', () => {
  assert.deepEqual(FUTURE_SPANS, [1, 3, 5, 10, 20]);
  const s = baseState();
  const p1 = projectDetailed(s, TODAY, { years: 1, ratePct: 6, inflationPct: 0, investSharePct: 0 });
  assert.equal(p1.rows.length, 12);
  assert.equal(p1.points.length, 13);

  const p10Plain = projectDetailed(s, TODAY, { years: 10, ratePct: 0, inflationPct: 0, investSharePct: 0 });
  const p10Grow = projectDetailed(s, TODAY, { years: 10, ratePct: 8, inflationPct: 5, investSharePct: 80 });
  assert.equal(p10Grow.rows.length, 10);
  assert.ok(p10Grow.summary.totalGrowth > 0, 'investing 80% of surplus at 8% earns positive growth');
  assert.ok(p10Grow.summary.end > p10Plain.summary.end);
  assert.ok(p10Grow.summary.realEnd < p10Grow.summary.end, '5% inflation deflates real purchasing power');
  assert.ok(p10Grow.summary.inflationDrag > 0);
  assert.ok(p10Grow.summary.fiTarget > 0);
  assert.ok(p10Grow.summary.freedomEnd > p10Grow.summary.freedomNow);

  const p20 = projectDetailed(s, TODAY, { years: 20, ratePct: 6, inflationPct: 3, investSharePct: 50 });
  assert.equal(p20.rows.length, 20);
  assert.equal(p20.points.length, 241);
});

test('step end dates (until) stop monthly effects accurately within 12M, at 12M, and beyond 12M + breakEven in comparePlansMatrix', () => {
  assert.deepEqual(PLAN_SPANS, [1, 3, 5, 10]);
  const s = baseState();
  const ev = cleanEvent({ id: 'e1', kind: 'client', from: '2027-01', until: '2027-03', monthly: 500000 }, TODAY);
  assert.equal(ev.until, '2027-03');
  assert.equal(offsets(ev, TODAY).until, 4); // Jan=2, Feb=3, Mar=4
  // Invalid until (< from) is dropped cleanly.
  assert.equal(cleanEvent({ id: 'e2', from: '2027-05', until: '2027-02', monthly: 100000 }, TODAY).until, undefined);

  const sc = toScenario([ev], TODAY);
  // Ended in month 4, so ongoing rate at month 12 is 0 and total net impact is +15,000 MDL.
  assert.equal(sc.income, 0);
  assert.equal(sc.spend, 0);
  const netOnce = sc.oneOff.reduce((a, o) => a - o.amount, 0);
  assert.equal(netOnce, 3 * 500000);

  // Saved plan with upfront cost (-10,000) + fixed 14-month contract (+2,000/mo from Dec 2026 through Jan 2028)
  const p = addPlan(s, { name: 'Contract' }, { id: 'p1', now: 1, today: TODAY });
  addStep(s, p.id, { kind: 'client', name: '14-mo contract', from: '2026-12', until: '2028-01', monthly: 200000, oneOff: 1000000, oneOffMonth: '2026-12' }, { id: 'st1', now: 1, today: TODAY });
  const c3 = comparePlans(s, TODAY, { years: 3 });
  assert.equal(c3.rows[0].vsBase, 14 * 200000 - 1000000);
  assert.ok(c3.rows[0].breakEven, 'breaks even once monthly income recovers upfront cost');

  const mx = comparePlansMatrix(s, TODAY, { years: 5, goalAmount: 10000000 });
  assert.equal(mx.years, 5);
  assert.deepEqual(mx.checkpoints.map((x) => x.label), ['1Y', '2Y', '3Y', '5Y']);
  assert.ok(mx.rows[0].goalReach);
});

test('lifeplan project includes realMoney/income/spending/returns and yearlySummary aggregates by year', () => {
  const s = baseState();
  addGoal(s, { name: 'Car', amount: 10000000, month: '2028-06' }, { id: 'g1', now: 1 });
  const p = project(s, TODAY, { money: 2000000, income: 3000000, spending: 1500000, prices: 5, raise: 3, ret: 6, keep: 3 });
  assert.ok(p.months.length >= 30);
  const last = p.months.at(-1);
  assert.ok(last.realMoney < last.money, 'inflation makes realMoney lower than nominal money');
  const yr = yearlySummary(p);
  assert.ok(yr.length >= 3);
  const carYr = yr.find((r) => r.year === '2028');
  assert.ok(carYr && carYr.goalNames.includes('Car') && carYr.goalSpend > 10000000);
  assert.ok(PLANNER_PRESETS.length >= 4);
});

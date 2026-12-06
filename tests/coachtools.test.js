// The coach's deeper READ tools (js/coachtools.js): simulate, solve, stress test, deep dive,
// subscriptions, explain a change, exchange rates and tax. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { futureLine } from '../js/future.js';
import { timeline } from '../js/timeline.js';
import { addMonths } from '../js/dates.js';
import * as T from '../js/coachtools.js';
import * as AI from '../js/ai.js';

const TODAY = '2026-11-15';
let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: n, updatedAt: n, ...extra });

// 10 000 on the card, then three months of 20 000 in and 15 000 out (5 000 kept a month).
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  for (const m of ['2026-08', '2026-09', '2026-10']) {
    s.tx.push(tx(`${m}-01`, 'income', 2000000, { note: 'Made-up pay' }));
    s.tx.push(tx(`${m}-10`, 'expense', 1500000, { note: 'Made-up shop' }));
  }
  return s;
}

// ---------- simulate ----------

test('simulate: no changes is the forecast as it is (futureLine)', () => {
  const s = state();
  const r = T.simulate(s, TODAY, []);
  const f = futureLine(s, TODAY);
  assert.deepEqual(r.months.map((p) => p.value), f.points.map((p) => p.value));
  assert.equal(r.end.diff, 0);
  assert.equal(r.belowZero.all, null);
  assert.match(r.summary, /never goes under zero/);
});

test('simulate: one change gives exactly what the forecast gives with that scenario', () => {
  const s = state();
  const key = '2026-11';
  // Earn 3 000 more from next month.
  const a = T.simulate(s, TODAY, [{ kind: 'income', amount: 300000, from: addMonths(key, 1) }]);
  const fa = futureLine(s, TODAY, { income: 300000, from: 1 });
  assert.deepEqual(a.months.map((p) => p.value), fa.points.map((p) => p.value));
  // Spend 7 000 more from month 3 (spread over the days, the same rounding as timeline.js).
  const b = T.simulate(s, TODAY, [{ kind: 'spend', amount: 700000, from: addMonths(key, 3) }]);
  const fb = futureLine(s, TODAY, { spend: 700000, from: 3 });
  assert.deepEqual(b.months.map((p) => p.value), fb.points.map((p) => p.value));
  // Day by day too: spending money's lowest point matches timeline's.
  const tb = timeline(s, TODAY, { months: 12, scenario: { spend: 700000, from: 3 }, save: false }); // the coach's what-ifs keep the savings moves out
  assert.deepEqual(b.lowestSpending, { date: tb.low.date, value: tb.low.value });
  // A one-off in month 2 on the 1st.
  const c = T.simulate(s, TODAY, [{ kind: 'oneoff', amount: 6000000, from: addMonths(key, 2), label: 'Made-up car' }]);
  const fc = futureLine(s, TODAY, { oneOff: [{ month: 2, amount: 6000000 }] });
  assert.deepEqual(c.months.map((p) => p.value), fc.points.map((p) => p.value));
  assert.equal(c.belowZero.all, fc.belowZero);
});

test('simulate: several changes add up; a change can last a few months; lose_income defaults to the usual income', () => {
  const s = state();
  const base = T.simulate(s, TODAY, []);
  const both = T.simulate(s, TODAY, [{ kind: 'bill', amount: 200000, from: '2026-12', day: 5 }, { kind: 'income', amount: 500000, from: '2027-01', months: 2 }]);
  const bill = T.simulate(s, TODAY, [{ kind: 'bill', amount: 200000, from: '2026-12', day: 5 }]);
  const inc = T.simulate(s, TODAY, [{ kind: 'income', amount: 500000, from: '2027-01', months: 2 }]);
  both.months.forEach((p, i) => assert.equal(p.value - base.months[i].value, (bill.months[i].value - base.months[i].value) + (inc.months[i].value - base.months[i].value)));
  assert.equal(inc.at12.diff, 1000000); // two months of +5 000, then it stops
  assert.equal(bill.at12.diff, -12 * 200000); // Dec 2026 … Nov 2027
  const lose = T.simulate(s, TODAY, [{ kind: 'lose_income', from: '2026-12', months: 3 }]);
  assert.equal(lose.changes[0].amount, 2000000); // the usual income (no income rule)
  assert.equal(lose.at12.diff, -6000000);
  assert.equal(T.simulate(s, TODAY, [{ kind: 'nonsense', amount: 5 }, { kind: 'income', amount: 0 }]).changes.length, 0);
});

test('simulate: this month counts from tomorrow; spending only for the days left', () => {
  const s = state();
  const r = T.simulate(s, TODAY, [{ kind: 'spend', amount: 300000, from: '2026-01' }]); // earlier = this month
  assert.equal(r.changes[0].from, '2026-11');
  assert.equal(T.changesBy(r.changes, TODAY, '2026-11-30'), -150000); // 15 of 30 days
  assert.equal(T.changesBy([{ kind: 'oneoff', amount: 1000, from: '2026-11', day: 3 }], TODAY, '2026-11-16'), -1000); // the 3rd has gone: tomorrow
  assert.equal(T.changesBy([{ kind: 'oneoff', amount: 1000, from: '2026-11', day: 3 }], TODAY, TODAY), 0);
});

test('simulate: longer than a year uses the 10-year line; the money goal moves', () => {
  const s = state();
  s.settings.wealthGoal = { amount: 15000000, date: '2028-12' };
  const base = T.simulate(s, TODAY, [], { months: 36 });
  assert.equal(base.months.length, 37);
  assert.equal(base.months.at(-1).key, '2029-11');
  const more = T.simulate(s, TODAY, [{ kind: 'spend', amount: 200000, from: '2026-12' }], { months: 36 });
  assert.ok(more.end.diff < 0);
  assert.ok(more.goal.withChanges.reach > base.goal.asNow.reach);
  assert.ok(more.goal.monthsLater > 0);
  assert.match(more.summary, /later/);
});

// ---------- solve ----------

test('solve max_monthly_spend: the biggest whole hundred that still works', () => {
  const s = state();
  const q = { kind: 'max_monthly_spend', amount: 10000000, by: '2027-11' };
  const r = T.solve(s, TODAY, q);
  assert.ok(r.possible);
  assert.equal(r.extraPerMonth % 10000, 0);
  const at = (x) => T.simulate(s, TODAY, [{ kind: 'spend', amount: x, from: '2026-12' }]).months.find((p) => p.key === '2027-11').value;
  assert.ok(at(r.extraPerMonth) >= 10000000);
  assert.ok(at(r.extraPerMonth + 10000) < 10000000);
  assert.equal(r.monthlySpend, 1500000 + r.extraPerMonth);
  // A goal out of reach: must spend less (negative).
  const hard = T.solve(s, TODAY, { kind: 'max_monthly_spend', amount: 16000000, by: '2027-11' });
  assert.ok(hard.extraPerMonth < 0);
  assert.match(hard.summary, /less/);
  // Deterministic.
  assert.deepEqual(T.solve(s, TODAY, q), r);
});

test('solve best_month and monthly_saving_needed and target_date', () => {
  const s = state();
  const b = T.solve(s, TODAY, { kind: 'best_month', amount: 4000000 });
  assert.equal(b.months.length, 13);
  assert.ok(b.months.every((x) => x.lowest <= b.best.lowest));
  assert.equal(b.months[0].spendingRunsOut !== null, true); // 40 000 tomorrow is more than the card has
  assert.equal(b.firstSafe.key, '2026-12');

  const m = T.solve(s, TODAY, { kind: 'monthly_saving_needed', amount: 15000000, by: '2027-11' });
  const at = (x) => T.simulate(s, TODAY, [{ kind: 'spend', amount: -x, from: '2026-12' }]).months.find((p) => p.key === '2027-11').value;
  assert.ok(at(m.extraPerMonth) >= 15000000);
  assert.ok(at(m.extraPerMonth - 10000) < 15000000);
  assert.equal(m.potPerMonth, 1250000);
  assert.equal(T.solve(s, TODAY, { kind: 'monthly_saving_needed', amount: 100000, by: '2027-11' }).extraPerMonth, 0);
  assert.ok(T.solve(s, TODAY, { kind: 'monthly_saving_needed', amount: 100000 }).error);

  const t = T.solve(s, TODAY, { kind: 'target_date', amount: 20000000 });
  const line = T.simulate(s, TODAY, [], { months: 120 }).months;
  assert.equal(t.reach, line.find((p) => p.value >= 20000000).key);
  assert.equal(T.solve(s, TODAY, { kind: 'target_date', amount: 100 }).monthsAway, 0);
  assert.ok(T.solve(s, TODAY, { kind: 'nope' }).error);
});

test('searchMax: whole steps, null when even the smallest fails', () => {
  assert.equal(T.searchMax((x) => x <= 123456, 0, 1000000), 120000);
  assert.equal(T.searchMax(() => false, 0, 100000), null);
  assert.equal(T.searchMax(() => true, 0, 100000), 100000);
});

// ---------- stress test ----------

test('stress test: lose the biggest client, the dollar falls, a surprise cost', () => {
  const s = state();
  s.people = [{ id: 'acme', name: 'Made-up Acme', client: true }];
  s.tx.forEach((t) => { if (t.type === 'income') t.person = 'acme'; });
  s.settings.accounts.push({ id: 'usd', name: 'Dollar card', kind: 'card', currency: 'USD', start: 50000, archived: false });
  s.rates = { usd: { MDL: 18 }, history: {} };
  s.tx.push(tx('2026-10-20', 'income', 10000, { currency: 'USD', rate: 18, base: 180000, account: 'usd', category: 'side' }));
  const r = T.stressTest(s, TODAY, { lose_client: { months: 3 }, usd_drop_pct: 10, surprise_cost: 1000000 });
  const lc = r.scenario.find((x) => x.what === 'lose_client');
  assert.equal(lc.name, 'Made-up Acme');
  assert.equal(lc.perMonth, 2000000); // 60 000 over the 3 months that had income
  const usd = r.scenario.find((x) => x.what === 'usd_drop');
  assert.equal(usd.usdIncomePerMonth, 60000); // 1 800 over 3 months
  assert.equal(usd.lostPerMonth, 6000);
  assert.equal(usd.heldLoses, 108000); // (500 + 100) USD × 18 × 10%
  assert.ok(r.lowest.value < 0);
  assert.ok(r.suggestions.some((x) => /a month less/.test(x)));
  assert.ok(r.suggestions.some((x) => /safety/.test(x)));
  assert.ok(r.lastsMonths != null);
  // As now: fine.
  const calm = T.stressTest(state(), TODAY, {});
  assert.equal(calm.lastsMonths, null);
  assert.match(calm.suggestions[0], /stay above zero/);
});

// ---------- deep dive ----------

test('deep dive: usual month, spikes, top places, weekdays, budget', () => {
  const s = defaultState();
  for (const m of ['06', '07', '08', '09', '10']) s.tx.push(tx(`2026-${m}-02`, 'expense', 100000, { note: 'Made-up Market' }));
  s.tx.push(tx('2026-09-12', 'expense', 300000, { note: 'Made-up Bistro' }));
  s.tx.push(tx('2026-11-03', 'expense', 50000, { note: 'Made-up Market' }));
  s.tx.push(tx('2026-11-04', 'expense', 99000, { category: 'fun', note: 'Cinema' }));
  s.settings.categories.find((c) => c.id === 'food').budget = 200000;
  const r = T.deepDive(s, TODAY, { category: 'food' });
  assert.equal(r.category, 'Food');
  assert.equal(r.records, 7);
  assert.equal(r.usual, 100000);
  assert.deepEqual(r.spikes.map((x) => x.key), ['2026-09']);
  assert.equal(r.spikes[0].biggest.note, 'Made-up Bistro');
  assert.equal(r.topPlaces[0].name, 'Made-up Market');
  assert.equal(r.topPlaces[0].total, 550000);
  assert.equal(r.byWeekday.reduce((a, w) => a + w.total, 0), r.total);
  assert.deepEqual(r.budget, { perMonth: 200000, thisMonth: 50000, left: 150000, pct: 25 });
  assert.equal(r.thisMonth.projected, Math.round((50000 / 15) * 30));
  const shop = T.deepDive(s, TODAY, { text: 'bistro' });
  assert.equal(shop.total, 300000);
  assert.ok(T.deepDive(s, TODAY, { category: 'no such thing' }).error);
});

// ---------- subscriptions ----------

test('subscriptions: cost a year, a price rise, one maybe forgotten', () => {
  const s = defaultState();
  const rule = (id, amount, extra) => ({ id, createdAt: 1, updatedAt: 1, type: 'expense', amount, currency: 'MDL', account: 'card', category: 'subscriptions', note: id, every: 'month', start: '2026-05-01', lastDone: '2026-11-01', auto: false, paused: false, ...extra });
  s.recurring = [rule('Made-up Stream', 18000), rule('Made-up Gym', 50000, { lastDone: '2026-07-01' })];
  s.tx.push(tx('2026-10-01', 'expense', 15000, { recurring: 'Made-up Stream', category: 'subscriptions' }), tx('2026-11-01', 'expense', 18000, { recurring: 'Made-up Stream', category: 'subscriptions' }));
  const r = T.subscriptionsReport(s, TODAY);
  assert.equal(r.count, 2);
  assert.equal(r.yearly, (18000 + 50000) * 12);
  assert.equal(r.list[0].name, 'Made-up Gym'); // biggest first
  const stream = r.list.find((x) => x.name === 'Made-up Stream');
  assert.deepEqual(stream.priceRise, { from: 15000, to: 18000, date: '2026-11-01', pct: 20 });
  assert.equal(stream.lastPaid, '2026-11-01');
  assert.deepEqual(r.maybeForgotten, ['Made-up Gym']);
  assert.match(r.summary, /Price went up: Made-up Stream/);
});

// ---------- explain a change ----------

test('explain change: income, spending, exchange rates, money that left, corrections', () => {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  s.settings.accounts.push({ id: 'usd', name: 'Dollar card', kind: 'card', currency: 'USD', start: 100000, archived: false });
  s.rates = { usd: { MDL: 18 }, history: { '2026-10-31': { MDL: 17 }, '2026-11-15': { MDL: 18 } } };
  s.tx.push(
    tx('2026-10-10', 'income', 999999), // before the window (same days last month)
    tx('2026-11-05', 'income', 500000),
    tx('2026-11-07', 'expense', 120000),
    tx('2026-11-08', 'expense', 30000, { category: 'transport' }),
    { id: 'out', type: 'transfer', amount: 30000, currency: 'MDL', from: 'card', to: 'gone', date: '2026-11-09', createdAt: 1, updatedAt: 1 },
    tx('2026-11-10', 'income', 5000, { reconcile: true, category: 'other-in' }),
  );
  const r = T.explainChange(s, TODAY, { from: '2026-10-31', to: TODAY });
  assert.equal(r.change, r.after - r.before);
  const part = (w) => r.parts.find((x) => x.what.startsWith(w))?.amount || 0;
  assert.equal(part('Income'), 500000);
  assert.equal(part('Spending'), -150000);
  assert.equal(part('Exchange'), 100000); // 1 000 USD from 17 to 18
  assert.equal(part('Transfers out'), -30000);
  assert.equal(part('Corrections'), 5000);
  assert.equal(r.parts.reduce((a, x) => a + x.amount, 0), r.change);
  assert.equal(r.topCategories[0].name, 'Food');
  assert.equal(r.sameDaysLastMonth.income, 999999);
  assert.match(r.summary, /Income \+5 000 MDL/);
});

// ---------- exchange rates ----------

test('fx impact: what dollar moves did this year, and if it falls 10%', () => {
  const s = defaultState();
  s.settings.accounts.push({ id: 'usd', name: 'Dollar card', kind: 'card', currency: 'USD', start: 0, archived: false });
  s.rates = { usd: { MDL: 18 }, history: { '2026-01-01': { MDL: 17.5 }, '2026-11-15': { MDL: 18 } } };
  s.tx.push(tx('2026-02-10', 'income', 100000, { currency: 'USD', rate: 17, base: 1700000, account: 'usd' }));
  s.tx.push(tx('2026-10-10', 'income', 100000, { currency: 'USD', rate: 18.5, base: 1850000, account: 'usd' }));
  s.tx.push(tx('2026-10-11', 'income', 450000)); // lei
  const r = T.fxImpact(s, TODAY);
  assert.equal(r.records, 2);
  assert.equal(r.incomeIn, 200000);
  assert.equal(r.got, 3550000);
  assert.equal(r.atYearStartRate, 3500000);
  assert.equal(r.ratesGaveYou, 50000);
  assert.equal(r.rate.changePct, 2.9);
  assert.equal(r.shareOfIncomePct, 89);
  assert.equal(r.ifDrop.incomePerMonth, Math.round(Math.round(100000 / 3) * 18));
  assert.equal(r.ifDrop.lossPerMonth, Math.round(r.ifDrop.incomePerMonth / 10));
  assert.equal(r.ifDrop.heldIn, 200000 * 18);
  assert.ok(T.fxImpact(s, TODAY, { currency: 'MDL' }).error);
});

// ---------- tax ----------

test('tax: nothing without a profile; with one, a share of each payment and the next deadline', () => {
  const s = state();
  assert.equal(T.taxReport(s, TODAY).set, false);
  s.settings.tax = { ...(s.settings.tax || {}), profile: 'entrepreneur' };
  s.settings.categories.find((c) => c.id === 'work').tax = 'taxable';
  const r = T.taxReport(s, TODAY);
  assert.equal(r.set, true);
  assert.equal(r.taxableIncome, 6000000);
  assert.ok(r.taxSoFar > 0);
  assert.equal(r.recentPayments.length, 3);
  assert.equal(r.recentPayments[0].setAside, Math.round(2000000 * (r.taxSoFar / r.taxableIncome)));
  assert.equal(r.setAsidePct, Math.round((r.taxSoFar / r.taxableIncome) * 1000) / 10);
  if (r.nextDeadline) assert.ok(r.nextDeadline.date >= TODAY);
});

// ---------- the AI side ----------

test('the coach tools are in the TOOLS list, run through runReadTool, in whole units', () => {
  const s = state();
  for (const t of T.COACH_TOOLS) {
    assert.ok(AI.TOOLS.some((x) => x.name === t.name && x.kind === 'read'), t.name);
    assert.ok(t.description.length > 40);
  }
  const r = AI.runReadTool(s, 'simulate', { changes: [{ kind: 'income', amount: 3000, from: '2026-12' }] }, TODAY);
  assert.equal(r.changes[0].amount, 3000);
  assert.equal(r.in_12_months.difference, 36000);
  assert.equal(typeof r.summary, 'string');
  const sol = AI.runReadTool(s, 'solve', { kind: 'target_date', amount: 200000 }, TODAY);
  assert.equal(sol.amount, 200000);
  for (const name of ['stress_test', 'deep_dive', 'subscriptions', 'explain_change', 'fx_impact', 'tax']) {
    const out = AI.runReadTool(s, name, name === 'deep_dive' ? { category: 'Food' } : {}, TODAY);
    assert.ok(out && !String(out.error || '').startsWith('unknown tool'), name);
    assert.doesNotThrow(() => JSON.stringify(out));
  }
  assert.equal(AI.stepLabel('stress_test'), 'Testing the bad cases');
  assert.equal(T.money(-123456789), '−1 234 568 MDL');
});

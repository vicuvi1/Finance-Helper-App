// Looking ahead (1.168.0): the 12-month line, scenarios, client share, the
// investing starter and the tax set-aside. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { dailySpend } from '../js/forecast.js';
import { pace, futureLine, compareScenarios, clientShare, grow, investPlan, taxPlan, extendLine, longCompare, milestones, roundStep, layerPoints, cleanGoal, goalProgress, readyPlans, inWords, aboutWords, milestoneBadge, milestoneLabel, milestoneSentence, nextMilestone } from '../js/future.js';
import { grownTo } from '../js/freedom.js';
import { addMonths } from '../js/dates.js';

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

// ---- Longer spans, milestones, layers, a goal, ready-made plans ----

const line = (values, start = '2026-12') => ({ points: values.map((v, i) => ({ key: addMonths(start, i), value: v, low: v, high: v })) });

test('extendLine: 12 months as they are, then the pace a month; growth on invested money', () => {
  const l = line(Array.from({ length: 13 }, (_, i) => 100000000 + i * 1000000)); // 1M + 10k a month
  const flat = extendLine(l, { years: 1 });
  assert.equal(flat.points.length, 13);
  assert.equal(flat.end, 112000000);
  const e = extendLine(l, { years: 3, perMonth: 2000000 });
  assert.equal(e.points.length, 37);
  assert.equal(e.points[12].value, 112000000);
  assert.equal(e.points[36].value, 112000000 + 24 * 2000000);
  assert.equal(e.points[36].key, '2029-12');
  // the range widens the further it looks
  const w = (p) => p.high - p.low;
  assert.ok(w(e.points[36]) > w(e.points[24]) && w(e.points[24]) > 0);
  // invested money grows at the example rate, from month 1 (as Your long view)
  const g = extendLine(l, { years: 10, perMonth: 0, invested: 10000000, ratePct: 6 });
  assert.equal(g.points[120].growth, grownTo(10000000, 0, 6, 120) - 10000000);
  assert.equal(g.points[120].value, 112000000 + g.points[120].growth);
});

test('longCompare: 1 year is the forecast, longer spans carry on at your pace (+ a plan)', () => {
  const s = state();
  const one = longCompare(s, TODAY, [{ income: 100000 }], { years: 1 });
  const base = futureLine(s, TODAY);
  assert.equal(one.base.end, base.end);
  assert.equal(one.base.points.length, 13);
  assert.equal(one.far.points.length, 121);
  const three = longCompare(s, TODAY, [{ income: 100000 }], { years: 3 });
  assert.equal(three.base.points.length, 37);
  assert.equal(three.base.end, base.end + 24 * 500000); // kept 5 000 a month, nothing invested
  assert.equal(three.scenarios[0].vsBase, 12 * 100000 + 24 * 100000);
  assert.equal(longCompare(s, TODAY, [], { years: 7 }).years, 1); // unknown span: 1 year
});

test('milestones: the next round numbers and when the line gets there', () => {
  assert.equal(roundStep(101000000), 50000000); // 1,01M: steps of 500k
  assert.equal(roundStep(30000000), 10000000); // 300k: steps of 100k
  assert.equal(roundStep(0), 1000000); // at least 10 000
  const l = line(Array.from({ length: 25 }, (_, i) => 101000000 + i * 4000000));
  const m = milestones(l.points);
  assert.deepEqual(m.map((x) => x.amount), [150000000, 200000000, 250000000]);
  assert.equal(m[0].key, addMonths('2026-12', 13)); // 1,01M + 13 × 40k ≥ 1,5M
  assert.equal(m[0].i, 13);
  assert.equal(m[1].key, null);
  assert.equal(milestones(l.points, { count: 1, step: 10000000 })[0].amount, 110000000);
  // a longer span climbs further: bigger steps (a third of the climb, rounded down)
  assert.deepEqual(milestones([{ key: '2026-12', value: 9000000 }], { upTo: 264000000 }).map((x) => x.amount), [50000000, 100000000, 150000000]);
});

test('layerPoints: business, safety and goals held, invest grows, spending takes the rest', () => {
  const pts = [{ key: '2026-12', value: 1000, growth: 0 }, { key: '2027-01', value: 1200, growth: 10 }];
  const rows = layerPoints(pts, { spending: 400, safety: 300, goals: 100, invest: 150, business: 50 });
  assert.deepEqual(rows[0], { key: '2026-12', safety: 300, goals: 100, invest: 150, business: 50, spending: 400 });
  assert.equal(rows[1].invest, 160);
  assert.equal(rows[1].spending, 1200 - 300 - 100 - 160 - 50);
});

test('goal on the line: ahead, behind, on track, never, done', () => {
  const l = line(Array.from({ length: 61 }, (_, i) => 100000000 + i * 2000000)).points; // +20k a month from 1M
  assert.equal(cleanGoal({ amount: 0, date: '2030-01' }), null);
  assert.equal(cleanGoal({ amount: 5, date: 'soon' }), null);
  assert.deepEqual(cleanGoal({ amount: 200000000, date: '2030-06-01', updatedAt: 5 }), { amount: 200000000, date: '2030-06', updatedAt: 5 });
  const reach = addMonths('2026-12', 50); // 2M after 50 months
  assert.deepEqual(goalProgress(l, { amount: 200000000, date: addMonths(reach, 4) }), { status: 'ahead', months: 4, reach, away: 50, at: l[54].value, perMonth: 0 });
  const b = goalProgress(l, { amount: 200000000, date: addMonths(reach, -2) });
  assert.equal(b.status, 'behind');
  assert.equal(b.months, 2);
  assert.equal(b.perMonth, Math.ceil((200000000 - l[48].value) / 48 / 10000) * 10000);
  assert.equal(goalProgress(l, { amount: 200000000, date: reach }).status, 'on');
  assert.equal(aboutWords(goalProgress(l, { amount: 200000000, date: reach }).away), 'in about 4 years 2 months');
  assert.equal(goalProgress(l, { amount: 900000000, date: '2030-01' }).status, 'never');
  assert.equal(goalProgress(l, { amount: 50000000, date: '2030-01' }).status, 'done');
});

test('ready-made plans: a car in euros with rates, a raise and spending less from your pace', () => {
  const s = state();
  const plain = readyPlans(s, TODAY);
  assert.deepEqual(plain.map((p) => p.id), ['car', 'flat', 'raise', 'less', 'trip']);
  assert.equal(plain[0].scenario.oneOff[0].amount, 15000000); // no rates: 150 000
  const withRates = readyPlans(s, TODAY, { usd: { MDL: 17.5, EUR: 0.9 } });
  assert.equal(withRates[0].label, 'Buy a car (15 000 €)');
  assert.equal(withRates[0].scenario.oneOff[0].amount, Math.round(((1500000 / 0.9) * 17.5) / 100000) * 100000);
  assert.equal(plain.find((p) => p.id === 'raise').scenario.income, 400000); // 20% of 20 000
  assert.equal(plain.find((p) => p.id === 'less').scenario.spend, -150000); // 10% of 15 000
  const c = compareScenarios(s, TODAY, [plain.find((p) => p.id === 'trip').scenario]);
  assert.equal(c.scenarios[0].vsBase, -3000000);
});

test('inWords says how long until, in plain words', () => {
  assert.equal(inWords(0), 'this month');
  assert.equal(inWords(1), 'in 1 month');
  assert.equal(inWords(5), 'in 5 months');
  assert.equal(inWords(12), 'in 1 year');
  assert.equal(inWords(16), 'in 1 year 4 months');
  assert.equal(inWords(36), 'in 3 years');
  assert.equal(inWords(16, { short: true }), 'in 1 yr 4 mo');
  assert.equal(inWords(null), null);
  assert.equal(milestones([{ key: '2026-12', value: 100 }, { key: '2027-01', value: 300 }], { step: 200, count: 1 })[0].months, 1);
});

test('milestone words: a badge, the hover card, one sentence, and the next round number', () => {
  const k = (n) => `${n / 100000}k`;
  const kc = (n) => `${k(n)} MDL`;
  const ms = [
    { amount: 25000000, key: '2027-01', i: 1, months: 1 },
    { amount: 50000000, key: '2027-04', i: 4, months: 4 },
    { amount: 75000000, key: '2028-08', i: 20, months: 20 },
  ];
  assert.equal(aboutWords(1), 'in about 1 month');
  assert.equal(aboutWords(0), 'this month');
  assert.equal(milestoneBadge(ms[0], k), '250k · in 1 mo');
  assert.equal(milestoneBadge(ms[2], k), '750k · in 1 yr 8 mo');
  assert.equal(milestoneBadge({ amount: 1, key: null, months: null }, k), null);
  assert.equal(milestoneLabel(ms[0], kc), '250k MDL in about 1 month, January 2027');
  assert.equal(milestoneSentence(ms, { money: kc, moneyShort: k }),
    '250k MDL in about 1 month (January 2027), then 500k in 4 months (April), then 750k in 1 year 8 months (August 2028).');
  assert.equal(milestoneSentence(ms.slice(0, 1), { money: kc }), '250k MDL in about 1 month (January 2027) at your pace.');
  assert.equal(milestoneSentence([{ amount: 25000000, key: null, months: null }], { money: kc }), '250k MDL: not within 10 years at your pace.');
  assert.equal(milestoneSentence([], { money: kc }), '');
  // nextMilestone: the first round number of This year's line, with months from now
  const nm = nextMilestone(state(), TODAY);
  assert.ok(nm && nm.amount > 0 && nm.months >= 0 && nm.key, JSON.stringify(nm));
  assert.equal(nextMilestone(defaultState(), TODAY), null, 'no pace yet: nothing to say');
});

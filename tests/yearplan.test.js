// The year and life view (Plan → This year): year so far against a plan, the long
// view and the freedom number, plan vs what happened. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { futureLine, pace } from '../js/future.js';
import { yearSoFar, yearWords, longView, planVsActual, taxRow, spendByCategory, targetVerdict, cleanTarget, barScale } from '../js/yearplan.js';

const TODAY = '2026-11-15';
let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
const f = (c) => `${c / 100} MDL`;

// 2025: 18 000 in and 14 000 out every month. 2026 (Jan–Oct): 20 000 in, 15 000 out; November: income in, 6 000 spent so far.
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  for (let m = 1; m <= 12; m++) {
    const k = `2025-${String(m).padStart(2, '0')}`;
    s.tx.push(tx(`${k}-01`, 'income', 1800000), tx(`${k}-10`, 'expense', 1400000));
  }
  for (let m = 1; m <= 10; m++) {
    const k = `2026-${String(m).padStart(2, '0')}`;
    s.tx.push(tx(`${k}-01`, 'income', 2000000), tx(`${k}-10`, 'expense', 1200000), tx(`${k}-12`, 'expense', 300000, { category: 'fun' }));
  }
  s.tx.push(tx('2026-11-01', 'income', 2000000), tx('2026-11-05', 'expense', 600000));
  return s;
}

test('year so far: months, totals and where it ends at your pace', () => {
  const s = state();
  const y = yearSoFar(s, TODAY);
  assert.equal(y.year, 2026);
  assert.equal(y.months.length, 11);
  assert.equal(y.earned, 11 * 2000000);
  assert.equal(y.spent, 10 * 1500000 + 600000);
  assert.equal(y.kept, y.earned - y.spent);
  assert.ok(Math.abs(y.rate - y.kept / y.earned) < 1e-9);
  // Pace: 20 000 in, 15 000 out a month. November's income is in; half of November (15 of 30 days) left, then December.
  assert.deepEqual(pace(s, TODAY), { income: 2000000, spent: 1500000, kept: 500000, months: 3 });
  assert.equal(y.end.earned, 12 * 2000000);
  assert.equal(y.end.spent, y.spent + 750000 + 1500000);
  assert.equal(y.end.kept, y.end.earned - y.end.spent);
  assert.deepEqual(y.lastYear, { earned: 12 * 1800000, spent: 12 * 1400000, kept: 12 * 400000, rate: 400000 / 1800000 });
  assert.equal(y.vsLastYear, y.end.kept - 12 * 400000);
  // No budgets: last year's spending is the plan.
  assert.equal(y.plan.kind, 'lastYear');
  assert.equal(y.plan.yearly, 12 * 1400000);
  assert.equal(y.plan.diff, 12 * 1400000 - y.end.spent);
  assert.equal(y.tax, null);
  const words = yearWords(y, f);
  assert.match(words, /^At this pace 2026 ends with .* kept, .* more than 2025\./);
  // Without a target, last year is only a comparison: never an "over".
  assert.match(words, /Spending is 10500 MDL more than last year\./);
  assert.doesNotMatch(words, /over/);
});

test('year so far: category budgets × 12 are the plan, only those categories compared', () => {
  const s = state();
  s.settings.categories.find((c) => c.id === 'food').budget = 1300000; // 13 000 a month
  const y = yearSoFar(s, TODAY);
  assert.equal(y.plan.kind, 'budget');
  assert.equal(y.plan.cats, 1);
  assert.equal(y.plan.yearly, 12 * 1300000);
  assert.equal(y.plan.soFar, 10 * 1200000 + 600000);
  // Food's pace: Aug–Oct 12 000 a month, for half of November and December.
  assert.equal(y.plan.end, y.plan.soFar + 1.5 * 1200000);
  assert.equal(y.plan.diff, 12 * 1300000 - y.plan.end);
  assert.match(yearWords(y, f), /under your budgets \(1 category\)/);
});

test('year so far: an empty year says so', () => {
  const y = yearSoFar(defaultState(), TODAY);
  assert.equal(y.earned, 0);
  assert.equal(y.plan, null);
  assert.equal(yearWords(y, f), 'Nothing logged this year yet.');
});

test('tax row: the year estimate and what to set aside by the next deadline', () => {
  const s = state();
  assert.equal(taxRow(s, TODAY), null);
  s.settings.tax = { profile: 'individual', updatedAt: 1 };
  const t = taxRow(s, TODAY);
  if (t) {
    assert.ok(t.estimate >= t.soFar);
    if (t.next) assert.equal(t.byDeadline, Number(t.next.date.slice(0, 4)) > 2026 ? t.estimate : t.soFar);
  }
});

test('long view: year 1 is the forecast, then your pace; only invested money grows', () => {
  const s = state();
  const v = longView(s, TODAY, { ratePct: 5 });
  const y1 = futureLine(s, TODAY).end;
  assert.equal(v.points.length, 11);
  assert.equal(v.points[0].value, v.now);
  assert.equal(v.at[1], y1);
  assert.equal(v.invested, 0);
  assert.equal(v.perMonth, 500000);
  assert.equal(v.at[5], y1 + 4 * 12 * 500000);
  assert.equal(v.at[10], y1 + 9 * 12 * 500000);
  // The starter line: half of what you keep (rounded to 50 lei) invested from year 2, so it ends higher.
  assert.equal(v.monthlyInvest, 250000);
  assert.equal(v.starter[1].value, v.points[1].value);
  assert.ok(v.starter[10].value > v.points[10].value);

  // Crypto counts as invested and grows at the example rate.
  s.settings.accounts.push({ id: 'cx', name: 'Made-up coins', kind: 'crypto', currency: 'MDL', start: 10000000 });
  const w = longView(s, TODAY, { ratePct: 5 });
  assert.equal(w.invested, 10000000);
  assert.ok(w.at[10] - y1 - 9 * 12 * 500000 > 6000000, 'ten years at 5% adds over 60 000 to 100 000');
});

test('freedom number: safety money + free over a month of spending, and when 12 months comes', () => {
  const s = state();
  const v = longView(s, TODAY);
  const fr = v.freedom;
  assert.ok(fr.monthly > 0);
  assert.ok(Math.abs(fr.months - fr.cushion / fr.monthly) < 1e-9);
  assert.equal(fr.target, 12);
  if (fr.reach.months) {
    assert.ok(fr.reach.months >= Math.ceil((12 * fr.monthly - fr.cushion) / 500000) - 1);
    assert.match(fr.reach.key, /^\d{4}-\d{2}$/);
  }
  // Spending more than comes in: never.
  const t = state();
  for (const m of ['2026-08', '2026-09', '2026-10']) t.tx.push(tx(`${m}-20`, 'expense', 2000000));
  const r = longView(t, TODAY).freedom.reach;
  assert.ok(r.never || r.reached);
});

test('plan vs what happened: only with a plan; budgets give planned kept and the surprise', () => {
  const s = state();
  assert.equal(planVsActual(s, 2026, TODAY), null);
  s.settings.categories.find((c) => c.id === 'food').budget = 1000000; // planned 10 000, spent 12 000 a month
  const p = planVsActual(s, 2026, TODAY);
  assert.equal(p.kind, 'budget');
  assert.equal(p.months, 11);
  assert.equal(p.kept, 11 * 2000000 - (10 * 1500000 + 600000));
  const food = spendByCategory(s, '2026-01-01', TODAY).get('food');
  assert.equal(p.plannedKept, p.income - (p.spent - food + 11 * 1000000));
  assert.equal(p.surprise.id, 'fun'); // 3 000 a month against nothing last year
  assert.equal(p.surprise.expected, 0);
  assert.ok(p.surprise.diff > 0);
});

test('plan vs what happened: plans tried on Future use the pace at the start of the year', () => {
  const s = state();
  s.meta.scenarios = [{ name: 'Made-up plan', income: 100000 }];
  const p = planVsActual(s, 2026, '2027-01-10');
  assert.equal(p.kind, 'pace');
  assert.equal(p.months, 12);
  assert.equal(p.plannedKept, 400000 * 12); // 2025's pace: 18 000 in, 14 000 out
  assert.ok(p.surprise);
});

test('yearly target: none = a neutral comparison with last year', () => {
  const y = yearSoFar(state(), TODAY);
  assert.equal(y.target, null);
  const v = targetVerdict(y, f);
  assert.equal(v.kind, 'none');
  assert.equal(v.status, null);
  assert.equal(v.text, '10500 MDL more spending than last year · you still keep 26%');
});

test('yearly target: keep a share of what comes in', () => {
  const s = state();
  // At your pace: 240 000 in, 178 500 out → keeping 25.6%.
  s.settings.yearTarget = { kind: 'rate', value: 20 };
  let y = yearSoFar(s, TODAY);
  assert.deepEqual(y.target, { kind: 'rate', value: 20 });
  let v = targetVerdict(y, f);
  assert.equal(v.status, 'on');
  assert.equal(v.room, 24000000 * 0.8 - 17850000);
  assert.equal(v.text, 'On track. At your pace you keep 26% of what comes in this year; your aim is 20%. That leaves about 13500 MDL of room.');
  assert.match(yearWords(y, f), /On track for your aim \(keep 20%\)\.$/);
  s.settings.yearTarget = { kind: 'rate', value: 28 };
  y = yearSoFar(s, TODAY);
  v = targetVerdict(y, f);
  assert.equal(v.status, 'close');
  assert.equal(v.gap, 17850000 - 24000000 * 0.72);
  assert.match(v.text, /^A bit behind\. .* About 2850 MDL less spending a month until December gets you there\.$/);
  s.settings.yearTarget = { kind: 'rate', value: 40 };
  assert.equal(targetVerdict(yearSoFar(s, TODAY), f).status, 'behind');
  assert.equal(targetVerdict(yearSoFar(s, TODAY), f).label, 'Behind for now');
});

test('yearly target: a spending cap for the year', () => {
  const s = state();
  s.settings.yearTarget = { kind: 'spend', value: 18000000 };
  let v = targetVerdict(yearSoFar(s, TODAY), f);
  assert.equal(v.status, 'on');
  assert.equal(v.text, 'On track. At your pace you spend 178500 MDL this year, against your cap of 180000 MDL (1500 MDL to spare).');
  assert.ok(v.meter.pace > 0.99 && v.meter.pace <= 1);
  s.settings.yearTarget = { kind: 'spend', value: 17500000 };
  v = targetVerdict(yearSoFar(s, TODAY), f);
  assert.equal(v.status, 'close');
  assert.equal(v.gap, 350000);
  s.settings.yearTarget = { kind: 'spend', value: 15000000 };
  assert.equal(targetVerdict(yearSoFar(s, TODAY), f).status, 'behind');
  // Junk is no target.
  for (const bad of [null, {}, { kind: 'rate', value: 0 }, { kind: 'rate', value: 120 }, { kind: 'spend', value: -5 }, { kind: 'x', value: 5 }]) assert.equal(cleanTarget(bad), null);
});

test('bar scale: one huge month does not flatten the rest', () => {
  const earned = [...Array(11).fill(2000000), 10000000];
  const spent = Array(12).fill(500000);
  assert.deepEqual(barScale([earned, spent]), { max: 3200000, capped: true });
  assert.deepEqual(barScale([Array(12).fill(2000000), spent]), { max: 2000000, capped: false });
  assert.deepEqual(barScale([[-300000, 400000, 500000, 450000, 5000000]]), { max: 720000, capped: true });
  assert.deepEqual(barScale([[100, 9000]]), { max: 9000, capped: false }, 'too few months to call one unusual');
  assert.deepEqual(barScale([[0, 0]]), { max: 1, capped: false });
});

// The year and life view (Plan → This year, #future). Pure and tested
// (tests/yearplan.test.js); js/screens/thisyear.js shows it.
//
//   yearSoFar    this calendar year month by month (earned, spent, kept, savings
//                rate, the personal side like Home), where it ends at your pace
//                (what happened so far + the pace of the last months for the rest),
//                against a yearly plan: your category budgets × 12 when you set
//                some (only those categories are compared), else last year's
//                spending. Plus the tax row (js/future.js taxPlan).
//   longView     all your money in 1, 5 and 10 years: year 1 is the forecast
//                (js/timeline.js through futureLine), after that what you keep a
//                month at your pace. Only money already invested grows, at an
//                example rate (never advice). A second line: the same, if half of
//                what you keep went into investing (the Investing starter).
//                And the freedom number: how many months your safety money plus
//                "free to plan with" (js/layers.js) would carry your spending,
//                and when it reaches 12 months at your pace.
//   planVsActual for the year story: what you planned to keep (budgets, else the
//                pace at the start of the year when you tried plans) against what
//                you kept, and the category that surprised you most.
// Money in bani, main currency. Dates 'YYYY-MM-DD', months 'YYYY-MM'.

import * as M from './model.js';
import { addMonths, monthKey, daysInMonth } from './dates.js';
import { linesOf } from './splits.js';
import { countsAsSpending, signed } from './catshare.js';
import { pace, futureLine, taxPlan, grow, investPlan } from './future.js';
import { moneyLayers } from './layers.js';
import { monthsTo, grownTo } from './freedom.js';

const pad = (n) => String(n).padStart(2, '0');
const monthsOf = (year, upTo = 12) => Array.from({ length: upTo }, (_, i) => `${year}-${pad(i + 1)}`);
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);

/** Expense categories with a monthly budget (category.budget). */
export const budgetedCategories = (state) => (state.settings.categories || []).filter((c) => c.type === 'expense' && c.budget > 0);

/** Spending per category between two dates (split records per line, refunds lower it). Map id → bani. */
export function spendByCategory(state, from, to) {
  const by = new Map();
  for (const t of linesOf(state)) {
    if (t.date < from || t.date > to || !countsAsSpending(t)) continue;
    by.set(t.category, (by.get(t.category) || 0) + signed(t, M.B(t)));
  }
  return by;
}

function monthRows(state, keys) {
  return keys.map((key) => {
    const p = M.personalMonth(state, key);
    return { key, income: p.personalIncome, spent: p.personalSpent, kept: p.kept, rate: p.rate };
  });
}

function totals(rows) {
  const earned = sum(rows, (r) => r.income);
  const spent = sum(rows, (r) => r.spent);
  return { earned, spent, kept: earned - spent, rate: earned > 0 ? (earned - spent) / earned : null };
}

/**
 * The tax row: the estimate for the whole year, put aside a month, and how much
 * should be set aside by the next deadline (the whole year when the deadline is
 * next year's filing, else the tax so far). null without a tax profile.
 */
export function taxRow(state, today) {
  const profile = state.settings.tax?.profile;
  if (!profile || profile === 'none') return null; // only once you picked your tax situation (like Home's step)
  const t = taxPlan(state, today);
  if (!t) return null;
  const byDeadline = t.next ? (Number(t.next.date.slice(0, 4)) > t.year ? t.yearGuess : t.soFar) : t.soFar;
  return { year: t.year, estimate: t.yearGuess, soFar: t.soFar, perMonth: t.perMonth, byDeadline, next: t.next };
}

/**
 * This calendar year so far and where it ends at your pace.
 * { year, months: [{ key, income, spent, kept, rate }], earned, spent, kept, rate,
 *   end: { earned, spent, kept, rate }, monthsLeft, pace,
 *   lastYear: { earned, spent, kept, rate } | null, vsLastYear (end.kept − lastYear.kept) | null,
 *   plan: { kind: 'budget' | 'lastYear', yearly, soFar, end, diff (+ = under the plan), cats } | null,
 *   tax: taxRow | null }
 */
export function yearSoFar(state, today) {
  const year = Number(today.slice(0, 4));
  const key = monthKey(today);
  const curMonth = Number(today.slice(5, 7));
  const months = monthRows(state, monthsOf(year, curMonth));
  const now = totals(months);
  const lastRows = monthRows(state, monthsOf(year - 1));
  const lastYear = lastRows.some((r) => r.income || r.spent) ? totals(lastRows) : null;

  // The rest of the year at your pace: the rest of this month (income that hasn't
  // come in yet, spending for the days left), then each month after it.
  const p = pace(state, today);
  const dim = daysInMonth(key);
  const day = Number(today.slice(8, 10));
  const restOfMonth = (dim - day) / dim;
  const after = 12 - curMonth;
  const cur = months.at(-1);
  const restIncome = Math.max(0, p.income - cur.income) + p.income * after;
  const restSpent = Math.round(p.spent * restOfMonth) + p.spent * after;
  const endEarned = now.earned + restIncome;
  const endSpent = now.spent + restSpent;
  const end = { earned: endEarned, spent: endSpent, kept: endEarned - endSpent, rate: endEarned > 0 ? (endEarned - endSpent) / endEarned : null };

  let plan = null;
  const cats = budgetedCategories(state);
  if (cats.length) {
    const monthly = sum(cats, (c) => c.budget);
    const by = spendByCategory(state, `${year}-01-01`, today);
    const soFar = sum(cats, (c) => by.get(c.id) || 0);
    // Their pace: the last 3 full months, each category on its own (model.averageSpend).
    const perMonth = sum(cats, (c) => M.averageSpend(state, c.id, key, 3));
    const endCats = soFar + Math.round(perMonth * (restOfMonth + after));
    plan = { kind: 'budget', yearly: monthly * 12, monthly, soFar, end: endCats, diff: monthly * 12 - endCats, cats: cats.length };
  } else if (lastYear && lastYear.spent > 0) {
    plan = { kind: 'lastYear', yearly: lastYear.spent, soFar: now.spent, end: end.spent, diff: lastYear.spent - end.spent, cats: 0 };
  }

  return {
    year, months, ...now, end, monthsLeft: Math.round((restOfMonth + after) * 10) / 10, pace: p,
    lastYear, vsLastYear: lastYear ? end.kept - lastYear.kept : null,
    plan, tax: taxRow(state, today),
  };
}

/** The year in one or two plain sentences. `f` formats bani. */
export function yearWords(y, f) {
  if (!y.months.some((m) => m.income || m.spent) && !y.pace.months && !y.pace.partial) return 'Nothing logged this year yet.';
  const kept = y.end.kept >= 0 ? `${f(y.end.kept)} kept` : `${f(-y.end.kept)} more spent than came in`;
  let out = `At this pace ${y.year} ends with ${kept}`;
  if (y.vsLastYear != null) {
    const d = y.vsLastYear;
    out += Math.abs(d) < 100000 ? `, about the same as ${y.year - 1}.` : `, ${f(Math.abs(d))} ${d > 0 ? 'more' : 'less'} than ${y.year - 1}.`;
  } else out += '.';
  if (y.plan) {
    const what = y.plan.kind === 'budget' ? `your budgets (${y.plan.cats} categor${y.plan.cats === 1 ? 'y' : 'ies'})` : `last year's spending`;
    out += y.plan.diff >= 0 ? ` Spending stays ${f(y.plan.diff)} under ${what}.` : ` Spending goes ${f(-y.plan.diff)} over ${what}.`;
  }
  return out;
}

/**
 * All your money in 1, 5 and 10 years, and the freedom number.
 * { now, perMonth, invested, ratePct, monthlyInvest,
 *   points: [{ year, value }] (0..10), starter: [{ year, value }] (0..10, half of what you keep invested from year 2),
 *   at: { 1, 5, 10 }, freedom: { cushion, monthly, months, target, reach: { months, key } | { reached } | { never } | null } }
 */
export function longView(state, today, { ratePct = 6, years = 10, target = 12 } = {}) { // 6%: the same example rate as the Investing starter
  const now = M.totalBalance(state).total;
  const y1 = futureLine(state, today).end;
  const p = pace(state, today);
  const L = moneyLayers(state, today);
  const layer = (id) => Math.max(0, L.layers.find((l) => l.id === id)?.amount || 0);
  const invested = layer('invest');
  const perMonth = p.kept;
  const growth = (n) => grownTo(invested, 0, ratePct, n * 12) - invested; // the invested money only
  const value = (n) => (n === 0 ? now : y1 + perMonth * 12 * (n - 1) + growth(n));
  const points = Array.from({ length: years + 1 }, (_, n) => ({ year: n, value: value(n) }));
  // The example: from year 2 on, half of what you keep goes into investing every month.
  const monthlyInvest = investPlan(state, today).monthly;
  const starter = points.map(({ year, value: v }) => ({ year, value: year <= 1 || !monthlyInvest ? v : v - monthlyInvest * 12 * (year - 1) + grow(monthlyInvest, year - 1, ratePct).value }));

  // Freedom: safety money + free to plan with, over a month of spending.
  const monthly = L.monthly > 0 ? L.monthly : Math.max(0, p.spent);
  const cushion = layer('safety') + Math.max(0, L.free || 0);
  const months = monthly > 0 ? cushion / monthly : null;
  let reach = null;
  if (monthly > 0) {
    const goal = target * monthly;
    if (cushion >= goal) reach = { reached: true };
    else if (!(perMonth > 0)) reach = { never: true };
    else {
      const m = monthsTo(cushion, goal, perMonth, 0);
      reach = m == null ? { never: true } : { months: m, key: addMonths(monthKey(today), m) };
    }
  }
  return {
    now, perMonth, invested, ratePct, monthlyInvest, points, starter,
    at: { 1: value(1), 5: value(Math.min(5, years)), 10: value(years) },
    freedom: { cushion, monthly, months, target, reach },
    known: !!(p.months || p.partial),
  };
}

/**
 * Plan vs what happened, for the year story. Only when a plan existed: category
 * budgets, plans tried on Future (meta.scenarios) or `extraPlans` (e.g. life events).
 * { year, months, income, spent, kept, plannedKept | null, kind: 'budget' | 'pace' | null,
 *   surprise: { id, name, emoji, actual, expected, diff } | null } | null
 */
export function planVsActual(state, year, today, { extraPlans = 0 } = {}) {
  const cats = budgetedCategories(state);
  const tried = Array.isArray(state.meta?.scenarios) && state.meta.scenarios.length > 0;
  if (!cats.length && !tried && !(extraPlans > 0)) return null;
  const end = `${year}-12-31`;
  const to = end < today ? end : today;
  if (to < `${year}-01-01`) return null;
  const n = Number(to.slice(5, 7));
  const rows = monthRows(state, monthsOf(year, n));
  const t = totals(rows);
  if (!t.earned && !t.spent) return null;
  const by = spendByCategory(state, `${year}-01-01`, to);
  const last = spendByCategory(state, `${year - 1}-01-01`, `${year - 1}-12-31`);

  let plannedKept = null;
  let kind = null;
  if (cats.length) {
    // Planned: the budgeted categories at their budget, everything else as it was.
    const actualCats = sum(cats, (c) => by.get(c.id) || 0);
    plannedKept = t.earned - (t.spent - actualCats + sum(cats, (c) => c.budget) * n);
    kind = 'budget';
  } else {
    const start = pace(state, `${year}-01-01`);
    if (start.months) { plannedKept = start.kept * n; kind = 'pace'; }
  }

  // The biggest surprise: furthest from its budget, else from last year's (scaled to the months).
  let surprise = null;
  const ids = new Set([...by.keys(), ...cats.map((c) => c.id)]);
  for (const id of ids) {
    const c = M.category(state, id);
    if (!c || c.type !== 'expense') continue;
    const actual = by.get(id) || 0;
    const expected = c.budget > 0 ? c.budget * n : last.size ? Math.round(((last.get(id) || 0) * n) / 12) : null; // new this year = expected 0
    if (expected == null) continue;
    const diff = actual - expected;
    if (Math.abs(diff) < 50000) continue; // under 500 lei a year isn't a surprise
    if (!surprise || Math.abs(diff) > Math.abs(surprise.diff)) surprise = { id, name: c.name, emoji: c.emoji || '', actual, expected, diff };
  }
  if (plannedKept == null && !surprise) return null;
  return { year, months: n, income: t.earned, spent: t.spent, kept: t.kept, plannedKept, kind, surprise };
}

// Looking ahead (pure, tested in tests/future.test.js). Plan → Future shows it.
//   futureLine   all your money month by month for the next 12 months, at the pace
//                of the last 3 months (income − spending), with optional changes
//                (a scenario): earn more/less, spend more/less, one-off buys.
//   compareScenarios  the base line and up to two scenarios side by side.
//   clientShare  how much of your work income comes from one client (last 12 months),
//                and what a second client would need to bring to make it safer.
//   investPlan   an investing starter: emergency fund first, then a monthly amount,
//                and what it could grow to (an example rate, never advice).
//   taxPlan      this year's tax so far (js/tax.js estimate), the monthly amount to put
//                aside for it, and the next deadline.
// Money in bani, main currency. Months are 'YYYY-MM'.

import * as M from './model.js';
import { addMonths, monthKey, daysBetween, daysInMonth } from './dates.js';
import { countsAsIncome } from './catshare.js';
import { taxYear } from './tax.js';

const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, x) => a + x, 0) / xs.length) : 0);

/** The pace of the last 3 full months that had records: income, spending, kept a month. */
export function pace(state, today) {
  const key = monthKey(today);
  const months = [1, 2, 3].map((n) => M.personalMonth(state, addMonths(key, -n))).filter((p) => p.personalIncome || p.personalSpent);
  if (!months.length) {
    // No full month yet: this month so far, its spending stretched to the whole month.
    const now = M.personalMonth(state, key);
    const day = Number(today.slice(8, 10));
    const days = daysInMonth(key);
    if (!now.personalIncome && !now.personalSpent) return { income: 0, spent: 0, kept: 0, months: 0, partial: false };
    const spent = Math.round((now.personalSpent / day) * days);
    return { income: now.personalIncome, spent, kept: now.personalIncome - spent, months: 0, partial: true };
  }
  const income = avg(months.map((p) => p.personalIncome));
  const spent = avg(months.map((p) => p.personalSpent));
  return { income, spent, kept: income - spent, months: months.length };
}

const cleanScenario = (s = {}) => ({
  name: String(s.name || '').slice(0, 40),
  income: Math.round(Number(s.income) || 0), // + or − a month
  spend: Math.round(Number(s.spend) || 0), // + or − a month
  from: Math.max(1, Math.min(12, Math.round(Number(s.from) || 1))), // the change starts in month n (1 = next month)
  oneOff: (Array.isArray(s.oneOff) ? s.oneOff : []).slice(0, 6)
    .map((o) => ({ month: Math.max(1, Math.min(12, Math.round(Number(o.month) || 1))), amount: Math.round(Number(o.amount) || 0), label: String(o.label || '').slice(0, 40) }))
    .filter((o) => o.amount),
});

/**
 * All your money at the end of each of the next `months` months.
 * { start, perMonth, points: [{ key, value }], end, lowest: { key, value }, belowZero: key | null }
 */
export function futureLine(state, today, scenario = {}, { months = 12, basePace = null } = {}) {
  const s = cleanScenario(scenario);
  const p = basePace || pace(state, today);
  const start = M.totalBalance(state).total;
  const key = monthKey(today);
  const points = [{ key, value: start }];
  let v = start;
  let lowest = { key, value: start };
  let belowZero = null;
  for (let i = 1; i <= months; i++) {
    const k = addMonths(key, i);
    const on = i >= s.from;
    v += p.kept + (on ? s.income - s.spend : 0);
    for (const o of s.oneOff) if (o.month === i) v -= o.amount;
    points.push({ key: k, value: v });
    if (v < lowest.value) lowest = { key: k, value: v };
    if (v < 0 && !belowZero) belowZero = k;
  }
  return { name: s.name, start, perMonth: p.kept + s.income - s.spend, points, end: v, lowest, belowZero, scenario: s };
}

/** The base line and each scenario, with the difference at the end. */
export function compareScenarios(state, today, scenarios = [], opts = {}) {
  const basePace = pace(state, today);
  const base = futureLine(state, today, { name: 'As now' }, { ...opts, basePace });
  const rest = scenarios.slice(0, 2).map((s, i) => {
    const line = futureLine(state, today, { name: s?.name || `Plan ${String.fromCharCode(65 + i)}`, ...s }, { ...opts, basePace });
    return { ...line, vsBase: line.end - base.end };
  });
  return { pace: basePace, base, scenarios: rest };
}

/**
 * Work income per client over the last 12 months (records with a client as their person).
 * { total, rows: [{ id, name, amount, pct }], top, warn, needed (a month, from a 2nd client, to bring the top under 60%) }
 */
export function clientShare(state, today, { warnAt = 70, safeAt = 60 } = {}) {
  const from = `${addMonths(monthKey(today), -11)}-01`;
  const clients = new Map((state.people || []).filter((p) => p.client).map((p) => [p.id, p]));
  const by = new Map();
  let total = 0;
  for (const t of state.tx) {
    if (t.date < from || t.date > today || !countsAsIncome(t)) continue;
    const isWork = clients.has(t.person) || M.isWorkIncome(state, t.category);
    if (!isWork) continue;
    const id = clients.has(t.person) ? t.person : '';
    const v = M.B(t);
    total += v;
    by.set(id, (by.get(id) || 0) + v);
  }
  const rows = [...by.entries()].map(([id, amount]) => ({ id, name: id ? clients.get(id).name : 'No client set', amount, pct: total ? Math.round((amount / total) * 100) : 0 }))
    .sort((a, b) => b.amount - a.amount);
  const named = rows.filter((r) => r.id);
  const top = named[0] || null;
  const warn = !!top && total > 0 && top.pct >= warnAt;
  const needed = warn ? Math.max(0, Math.round((top.amount / (safeAt / 100) - total) / 12)) : 0;
  return { total, rows, top, warn, needed, clients: named.length };
}

/** What `monthly` saved every month for `years` years could grow to at `ratePct` a year (monthly compounding). */
export function grow(monthly, years, ratePct) {
  const n = Math.round(years * 12);
  const r = ratePct / 100 / 12;
  if (!r) return { paidIn: monthly * n, value: monthly * n };
  const value = Math.round(monthly * ((Math.pow(1 + r, n) - 1) / r));
  return { paidIn: monthly * n, value };
}

/**
 * The investing starter: three steps in order.
 *  1. An emergency fund (6 months of spending, model.emergencyTarget) in savings first.
 *  2. A monthly amount: half of what you keep a month (never below 0), rounded to 50.
 *  3. What it could become in 5, 10 and 20 years at an example 6% a year (not advice).
 */
export function investPlan(state, today, { ratePct = 6 } = {}) {
  const p = pace(state, today);
  const have = M.totalBalance(state).total;
  const target = M.emergencyTarget(state, today) || 0;
  const fundOk = target > 0 ? have >= target : false;
  const monthly = Math.max(0, Math.floor(p.kept / 2 / 5000) * 5000);
  const step = !p.months && !p.partial ? 'records' : !fundOk ? 'fund' : monthly > 0 ? 'invest' : 'keep';
  return {
    step, pace: p, have, target, fundOk, gap: Math.max(0, target - have),
    monthsToFund: !fundOk && p.kept > 0 ? Math.ceil((target - have) / p.kept) : null,
    monthly, ratePct,
    growth: [5, 10, 20].map((y) => ({ years: y, ...grow(monthly, y, ratePct) })),
  };
}

/**
 * Taxes for the year so far: the estimate from js/tax.js, what that means a month,
 * how much to put aside each month from now, and the next deadline.
 * null when no tax profile is set.
 */
export function taxPlan(state, today) {
  const year = Number(today.slice(0, 4));
  const ty = taxYear(state, year);
  if (!ty.estimate) return null;
  const monthsGone = Number(today.slice(5, 7));
  const soFar = ty.estimate.tax;
  const yearGuess = Math.round((soFar / monthsGone) * 12);
  const perMonth = Math.round(yearGuess / 12);
  const next = ty.deadlines.filter((d) => d.date && d.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0]
    || deadlinesNext(state, year + 1, today);
  return {
    year, soFar, yearGuess, perMonth, profile: ty.profile.id,
    next: next ? { ...next, days: daysBetween(today, next.date) } : null,
    monthly: ty.deadlines.filter((d) => !d.date).map((d) => d.label),
  };
}

function deadlinesNext(state, year, today) {
  const ty = taxYear(state, year);
  return ty.deadlines.filter((d) => d.date && d.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
}

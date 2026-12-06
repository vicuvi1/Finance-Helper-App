// One forecast for the whole app: your money day by day for up to about a year
// (to the end of the 12th month ahead). Plan's cash-flow forecast
// (forecast.js) and Plan → Future (future.js) both read it, so they never
// disagree. Pure and tested (tests/timeline.test.js).
//
//   start   spending money now (cards and cash you live from, spendingIds)
//   other   the rest of your money (savings, crypto, business…), held flat
//   events  what changes it on a known day:
//             recurring bills and incomes from Plan, on their dates (late ones today)
//             unpaid invoices on their due date (overdue ones a week out)
//             your usual income (an estimate) every month when no income rule exists
//             planned big expenses (Plan → Planned) in their month
//             a "what if" plan (Future): earn/spend more or less a month, one-off buys
//   daily   everyday spending a day (dailySpend: the last 90 days, flat)
//   range   low/high: how far the line could drift. Everyday spending varies from
//           day to day (the spread of the last 90 days' daily totals); over n days
//           that adds up to about spread × √n either way. Estimated incomes
//           (kind 'usual') count ±10%. Bills and income rules are taken as exact.
//
// timeline(state, today, { days, months, scenario }) →
//   { start, other, daily, spread, usual, end, events: [{ date, amount, all, label, kind, late }],
//     points: [{ date, value, low, high, total }], low: { date, value },
//     months: [{ key, value, total, low, high }], belowZero }
// `amount` changes spending money, `all` changes all your money (they differ for a
// planned buy kept in savings). points are spending money; `total` adds `other`.
// months: the end of this month and each month ahead inside the horizon;
// low/high there are for all your money. Money in bani, main currency.

import { accountBalances, totalBalance, knownRates, B } from './model.js';
import { dueItems, occurrences, paidIds, recId } from './recurring.js';
import { invoiceStatus, invoiceTotal } from './invoices.js';
import { plannedList, planStatus } from './planned.js';
import { addDays, daysBetween, monthKey, addMonths, daysInMonth } from './dates.js';
import { convert } from './fx.js';
import { countsAsSpending, signed } from './catshare.js';
import { spendingIds, dailySpend, usualIncome } from './forecast.js';

export const MAX_DAYS = 400; // the end of the 12th month ahead is at most ~396 days away

const onDay = (k, day) => `${k}-${String(Math.min(day, daysInMonth(k))).padStart(2, '0')}`;
const lastDay = (k) => onDay(k, 31);

/** A "what if" plan, cleaned: monthly income/spend change from month n (1 = next month), one-offs. */
export const cleanScenario = (s = {}) => ({
  name: String(s.name || '').slice(0, 40),
  income: Math.round(Number(s.income) || 0), // + or − a month
  spend: Math.round(Number(s.spend) || 0), // + or − a month
  from: Math.max(1, Math.min(12, Math.round(Number(s.from) || 1))), // the change starts in month n (1 = next month)
  oneOff: (Array.isArray(s.oneOff) ? s.oneOff : []).slice(0, 6)
    .map((o) => {
      const day = Math.round(Number(o.day) || 0);
      return { month: Math.max(1, Math.min(12, Math.round(Number(o.month) || 1))), amount: Math.round(Number(o.amount) || 0), label: String(o.label || '').slice(0, 40), ...(day >= 1 && day <= 31 ? { day } : {}) };
    })
    .filter((o) => o.amount),
});

/** How much everyday spending varies from day to day (standard deviation of the daily totals), same days as dailySpend. */
export function spendSpread(state, today, window = 90) {
  const since = addDays(today, -window + 1);
  const list = state.tx.filter((t) => countsAsSpending(t) && !t.recurring && t.date >= since && t.date <= today);
  if (!list.length) return 0;
  const first = list.reduce((m, t) => (t.date < m ? t.date : m), today);
  const span = Math.max(14, daysBetween(first, today) + 1);
  const by = new Map();
  for (const t of list) by.set(t.date, (by.get(t.date) || 0) + signed(t, B(t)));
  const mean = [...by.values()].reduce((a, x) => a + x, 0) / span;
  let sq = [...by.values()].reduce((a, x) => a + (x - mean) ** 2, 0);
  sq += (span - by.size) * mean * mean; // the days with nothing spent
  return Math.round(Math.sqrt(sq / span));
}

export function timeline(state, today, { days = 365, months = null, scenario = null } = {}) {
  const key = monthKey(today);
  if (months != null) days = daysBetween(today, lastDay(addMonths(key, months)));
  days = Math.max(0, Math.min(MAX_DAYS, Math.round(days)));
  const end = addDays(today, days);
  const base = state.settings.currency;
  // The same rates as Safe to spend and the account totals (live, else the newest known ones),
  // so a dollar card doesn't count as 0 on a device whose rate download failed.
  const rates = knownRates(state);
  const toBase = (c, cur) => (cur === base ? c : convert(c, cur, base, rates));
  const bal = accountBalances(state);
  const spend = spendingIds(state, today);
  const start = state.settings.accounts.filter((a) => spend.has(a.id)).reduce((a, acc) => a + (toBase(bal[acc.id] || 0, acc.currency) || 0), 0);
  const other = totalBalance(state).total - start;
  const events = [];
  const add = (e) => events.push({ all: e.amount, late: false, ...e });

  // Recurring rules: what is due and not logged yet (today), then every date ahead.
  const ahead = [];
  const paid = paidIds(state); // paid ahead, or logged another way and linked (js/billmatch.js)
  for (const rule of (state.recurring || []).filter((r) => !r.paused)) {
    const from = addDays(rule.lastDone && rule.lastDone > today ? rule.lastDone : today, 1);
    for (const date of occurrences(rule, from, end, 1000)) if (!paid.has(recId(rule, date))) ahead.push({ rule, date });
  }
  ahead.sort((a, b) => a.date.localeCompare(b.date) || (a.rule.note || '').localeCompare(b.rule.note || ''));
  for (const { rule, date } of [...dueItems(state, today), ...ahead]) {
    const v = toBase(rule.amount, rule.currency);
    if (v == null) continue;
    const amount = rule.type === 'income' ? v : -v;
    add({ date: date < today ? today : date, amount, all: rule.type === 'transfer' ? 0 : amount, label: rule.note || 'Recurring', kind: 'recurring', every: rule.every, late: date < today });
  }
  for (const inv of state.invoices || []) {
    const st = invoiceStatus(inv, today);
    if (st !== 'sent' && st !== 'overdue') continue;
    const v = toBase(invoiceTotal(inv), inv.currency);
    if (v == null) continue;
    const date = st === 'overdue' ? addDays(today, 7) : inv.due || addDays(today, 14);
    if (date <= end) add({ date, amount: v, label: `Invoice ${inv.number}`, kind: 'invoice', late: st === 'overdue' });
  }
  const usual = usualIncome(state, today);
  if (usual) {
    // This month: only what hasn't come in yet (most of it already arrived = nothing).
    const left = usual.gotThisMonth >= usual.amount * 0.7 ? 0 : usual.amount - usual.gotThisMonth;
    if (left > 0) {
      const d = onDay(key, usual.day);
      const date = d > today ? d : addDays(today, 1);
      if (date <= end) add({ date, amount: left, label: 'Usual income (estimate)', kind: 'usual' });
    }
    for (let n = 1; onDay(addMonths(key, n), usual.day) <= end; n++) {
      add({ date: onDay(addMonths(key, n), usual.day), amount: usual.amount, label: 'Usual income (estimate)', kind: 'usual' });
    }
  }
  // Planned big expenses in their month (on the 1st; this month's unpaid ones today).
  for (const p of plannedList(state)) {
    if (!p || !/^\d{4}-\d{2}$/.test(p.month || '')) continue;
    const st = planStatus(state, p, today);
    if (st.done || !(st.amountBase > 0)) continue;
    const first = `${p.month}-01`;
    const date = first < today ? today : first;
    if (date > end) continue;
    const kept = (p.keep || 'spending') === 'spending';
    add({ date, amount: kept ? -st.amountBase : 0, all: -st.amountBase, label: p.name || 'Planned expense', kind: 'buy' });
  }
  // A "what if" plan: monthly income change on the 1st, one-offs on their day (else the 1st).
  const s = scenario ? cleanScenario(scenario) : null;
  if (s) {
    for (let i = s.from; s.income && `${addMonths(key, i)}-01` <= end; i++) {
      add({ date: `${addMonths(key, i)}-01`, amount: s.income, label: s.income > 0 ? 'Earn more (plan)' : 'Earn less (plan)', kind: 'scenario' });
    }
    for (const o of s.oneOff) {
      const date = onDay(addMonths(key, o.month), o.day || 1);
      if (date <= end) add({ date, amount: -o.amount, label: o.label || 'One-off buy', kind: 'buy' });
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date));

  const daily = dailySpend(state, today);
  const spread = spendSpread(state, today);
  // A monthly spending change, spread over the month's days so the month adds up exactly.
  const extra = (date) => {
    if (!s || !s.spend) return 0;
    const k = monthKey(date);
    if (k < addMonths(key, s.from)) return 0;
    const dim = daysInMonth(k);
    const d = Number(date.slice(8, 10));
    return Math.round((s.spend * d) / dim) - Math.round((s.spend * (d - 1)) / dim);
  };
  const points = [];
  const monthsOut = [];
  let v = start;
  let all = start + other;
  let usualSoFar = 0;
  let low = { date: today, value: start };
  let belowZero = null;
  let j = 0;
  for (let d = 0; d <= days; d++) {
    const date = addDays(today, d);
    if (d > 0) { const x = daily + extra(date); v -= x; all -= x; }
    for (; j < events.length && events[j].date <= date; j++) {
      const e = events[j];
      v += e.amount;
      all += e.all;
      if (e.kind === 'usual') usualSoFar += e.amount;
    }
    const drift = Math.round(spread * Math.sqrt(d) + usualSoFar * 0.1);
    points.push({ date, value: v, low: v - drift, high: v + drift, total: all });
    if (v < low.value) low = { date, value: v };
    if (v < 0 && !belowZero) belowZero = date;
    if (date === lastDay(monthKey(date))) monthsOut.push({ key: monthKey(date), value: v, total: all, low: all - drift, high: all + drift });
  }
  return { start, other, daily, spread, usual, end: v, events, points, low, months: monthsOut, belowZero };
}

/**
 * The big things worth a mark on a chart: incomes, bills of at least a tenth of
 * your spending money (or the 5 biggest), planned and one-off buys.
 * Each event gets `mark`: 'income' | 'bill' | 'buy' | 'event'.
 */
export function bigEvents(events, start, { top = 5 } = {}) {
  const bills = events.filter((e) => e.kind === 'recurring' && e.amount < 0).sort((a, b) => a.amount - b.amount);
  const topBills = new Set(bills.slice(0, top));
  const tenth = Math.abs(start) / 10;
  return events.filter((e) => {
    if (e.kind === 'buy') return true;
    if (e.amount > 0) return true;
    if (e.kind === 'recurring' && e.amount < 0) return topBills.has(e) || -e.amount >= tenth;
    return e.kind === 'scenario';
  }).map((e) => ({ ...e, mark: e.kind === 'buy' ? 'buy' : e.amount > 0 ? 'income' : e.kind === 'recurring' ? 'bill' : 'event' }));
}

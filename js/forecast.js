// Cash-flow forecast: spending money (cards and cash, not savings or
// crypto) day by day for the next weeks, from recurring bills and income,
// unpaid invoices and your usual day-to-day spending. Pure and tested.

import { accountBalances, isBillCategory, isWorkCost, payOn, knownRates, B } from './model.js';
import { dueItems, upcomingItems } from './recurring.js';
import { invoiceStatus, invoiceTotal } from './invoices.js';
import { addDays, daysBetween, monthKey, addMonths, daysInMonth } from './dates.js';
import { convert } from './fx.js';
import { countsAsSpending, countsAsIncome, signed } from './catshare.js';
import { linesOf } from './splits.js';

export const isLiquid = (a) => !a.archived && !a.savings && a.kind !== 'savings' && a.kind !== 'crypto';

// Where your everyday spending came from over the last 60 days: account ids
// with their share, biggest first.
export function spentFrom(state, today, window = 60) {
  const since = addDays(today, -window + 1);
  const by = new Map();
  let total = 0;
  for (const t of linesOf(state)) { // a split record per line: bills and work costs apart
    if (!countsAsSpending(t) || t.recurring || t.date < since || t.date > today) continue;
    if (isBillCategory(state, t.category) || isWorkCost(state, t.category)) continue;
    by.set(t.account, (by.get(t.account) || 0) + signed(t, B(t)));
    total += signed(t, B(t));
  }
  return [...by.entries()].map(([id, amount]) => ({ id, amount, share: total ? amount / total : 0 })).sort((a, b) => b.amount - a.amount);
}

// Spending money: the accounts you live from. Your own pick
// (settings.spendFrom) when you made one. Otherwise cards and cash that aren't
// savings, crypto or business (work money), plus any account a fifth or more
// of your everyday spending comes from (a wallet marked as savings, say).
// With Pay yourself on, never the buffer.
export function spendingIds(state, today = null) {
  const accs = state.settings.accounts.filter((a) => !a.archived);
  const pick = Array.isArray(state.settings.spendFrom) && state.settings.spendFrom.length ? state.settings.spendFrom : null;
  const ids = new Set(pick
    ? accs.filter((a) => pick.includes(a.id)).map((a) => a.id)
    : accs.filter((a) => isLiquid(a) && a.kind !== 'business').map((a) => a.id));
  if (!pick && today) {
    for (const x of spentFrom(state, today)) {
      const a = accs.find((y) => y.id === x.id);
      if (a && a.kind !== 'crypto' && x.share >= 0.2) ids.add(a.id);
    }
  }
  if (payOn(state)) ids.delete(state.settings.pay.buffer);
  return ids;
}

// Everyday spending per day over the last `window` days, leaving out what
// recurring items already cover and loans.
export function dailySpend(state, today, window = 90) {
  const since = addDays(today, -window + 1);
  const list = state.tx.filter((t) => countsAsSpending(t) && !t.recurring && t.date >= since && t.date <= today);
  if (!list.length) return 0;
  const first = list.reduce((m, t) => (t.date < m ? t.date : m), today);
  const span = Math.max(14, daysBetween(first, today) + 1);
  return Math.round(list.reduce((a, t) => a + signed(t, B(t)), 0) / span);
}

// Your usual income when no regular income is set up in Plan: the average of
// the last 3 full months that had income, on the day it usually arrives (the
// median day of each month's biggest income). Without it the forecast only
// ever goes down and warns "money runs short" for someone who is fine.
// null when there's a regular income rule, Pay yourself is on, or no history.
export function usualIncome(state, today) {
  if ((state.recurring || []).some((r) => r.type === 'income' && !r.paused && r.every !== 'once')) return null;
  if (state.settings.pay?.on) return null;
  const key = monthKey(today);
  const months = [];
  for (let n = 1; n <= 3; n++) {
    const k = addMonths(key, -n);
    const list = state.tx.filter((t) => countsAsIncome(t) && !t.recurring && monthKey(t.date) === k);
    if (!list.length) continue;
    const big = list.reduce((m, t) => (B(t) > B(m) ? t : m), list[0]);
    months.push({ total: list.reduce((a, t) => a + B(t), 0), day: Number(big.date.slice(8, 10)) });
  }
  if (!months.length) return null;
  const amount = Math.round(months.reduce((a, m) => a + m.total, 0) / months.length);
  const days = months.map((m) => m.day).sort((a, b) => a - b);
  const day = days[Math.floor(days.length / 2)];
  const got = state.tx.filter((t) => countsAsIncome(t) && monthKey(t.date) === key && t.date <= today).reduce((a, t) => a + B(t), 0);
  return amount > 0 ? { amount, day, months: months.length, gotThisMonth: got } : null;
}

const onDay = (k, day) => `${k}-${String(Math.min(day, daysInMonth(k))).padStart(2, '0')}`;

export function forecast(state, today, { days = 60 } = {}) {
  const base = state.settings.currency;
  // The same rates as Safe to spend and the account totals (live, else the newest known ones),
  // so a dollar card doesn't count as 0 here on a device whose rate download failed.
  const rates = knownRates(state);
  const toBase = (c, cur) => (cur === base ? c : convert(c, cur, base, rates));
  const bal = accountBalances(state);
  const spend = spendingIds(state, today);
  const start = state.settings.accounts.filter((a) => spend.has(a.id)).reduce((a, acc) => a + (toBase(bal[acc.id] || 0, acc.currency) || 0), 0);
  const end = addDays(today, days);
  const events = [];
  for (const { rule, date } of [...dueItems(state, today), ...upcomingItems(state, today, days)]) {
    const v = toBase(rule.amount, rule.currency);
    if (v == null) continue;
    events.push({ date: date < today ? today : date, amount: rule.type === 'income' ? v : -v, label: rule.note || 'Recurring', kind: 'recurring', late: date < today });
  }
  for (const inv of state.invoices || []) {
    const st = invoiceStatus(inv, today);
    if (st !== 'sent' && st !== 'overdue') continue;
    const v = toBase(invoiceTotal(inv), inv.currency);
    if (v == null) continue;
    const date = st === 'overdue' ? addDays(today, 7) : inv.due || addDays(today, 14);
    if (date <= end) events.push({ date, amount: v, label: `Invoice ${inv.number}`, kind: 'invoice', late: st === 'overdue' });
  }
  const usual = usualIncome(state, today);
  if (usual) {
    // This month: only what hasn't come in yet (most of it already arrived = nothing).
    const key = monthKey(today);
    const left = usual.gotThisMonth >= usual.amount * 0.7 ? 0 : usual.amount - usual.gotThisMonth;
    if (left > 0) {
      const d = onDay(key, usual.day);
      events.push({ date: d > today ? d : addDays(today, 1), amount: left, label: 'Usual income (estimate)', kind: 'usual', late: false });
    }
    for (let n = 1; onDay(addMonths(key, n), usual.day) <= end; n++) {
      events.push({ date: onDay(addMonths(key, n), usual.day), amount: usual.amount, label: 'Usual income (estimate)', kind: 'usual', late: false });
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date));
  const daily = dailySpend(state, today);
  const points = [];
  let v = start;
  let low = { date: today, value: start };
  for (let d = 0; d <= days; d++) {
    const date = addDays(today, d);
    if (d > 0) v -= daily;
    for (const e of events) if (e.date === date) v += e.amount;
    points.push({ date, value: v });
    if (v < low.value) low = { date, value: v };
  }
  const income = events.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
  const bills = events.filter((e) => e.amount < 0).reduce((a, e) => a - e.amount, 0);
  return { start, end: v, low, daily, events, points, income, bills, days, usual };
}

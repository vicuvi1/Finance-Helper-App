// Cash-flow forecast: spending money (cards and cash, not savings or
// crypto) day by day for the next weeks, from recurring bills and income,
// unpaid invoices and your usual day-to-day spending. Pure and tested.

import { isBillCategory, isWorkCost, payOn, B } from './model.js';
import { addDays, daysBetween, monthKey, addMonths } from './dates.js';
import { timeline } from './timeline.js';
import { countsAsSpending, countsAsIncome, signed } from './catshare.js';
import { linesOf } from './splits.js';
import { twoPartDays } from './recurring.js';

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
// When it usually comes in two parts a month (recurring.js twoPartDays: two groups of days
// at least 10 days apart in most months), `days` = [a, b] and `day` = a: the forecast then
// counts half on each day.
// → { amount, day, days?, months, gotThisMonth } | null
export function usualIncome(state, today) {
  if (state.settings?.incomeManual) return null; // "Only count income I enter" (Plan → Your pay)
  if ((state.recurring || []).some((r) => r.type === 'income' && !r.paused && r.every !== 'once' && !(r.end && r.end < today))) return null; // an ended rule is not a regular income
  if (payOn(state)) return null;
  const key = monthKey(today);
  const months = [];
  for (let n = 1; n <= 3; n++) {
    const k = addMonths(key, -n);
    const list = state.tx.filter((t) => countsAsIncome(t) && !t.recurring && monthKey(t.date) === k);
    if (!list.length) continue;
    const big = list.reduce((m, t) => (B(t) > B(m) ? t : m), list[0]);
    months.push({ total: list.reduce((a, t) => a + B(t), 0), day: Number(big.date.slice(8, 10)), parts: list.map((t) => ({ day: Number(t.date.slice(8, 10)), amount: B(t) })) });
  }
  if (!months.length) return null;
  const amount = Math.round(months.reduce((a, m) => a + m.total, 0) / months.length);
  const days = months.map((m) => m.day).sort((a, b) => a - b);
  const day = days[Math.floor(days.length / 2)];
  const got = state.tx.filter((t) => countsAsIncome(t) && monthKey(t.date) === key && t.date <= today).reduce((a, t) => a + B(t), 0);
  if (!(amount > 0)) return null;
  const two = twoPartDays(months.map((m) => m.parts));
  return two ? { amount, day: two[0], days: two, months: months.length, gotThisMonth: got } : { amount, day, months: months.length, gotThisMonth: got };
}

// The next `days` days of spending money. The numbers come from the one
// forecast engine (timeline.js), so Plan and Future always agree. `save: false` leaves
// out the savings moves on payday (timeline's option). bills don't count the savings
// moves; `saved` is their total.
export function forecast(state, today, { days = 60, save = null } = {}) {
  const t = timeline(state, today, { days, save });
  const events = t.events.filter((e) => e.amount); // a planned buy kept in savings doesn't touch spending money
  const income = events.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
  const bills = events.filter((e) => e.amount < 0 && e.kind !== 'save').reduce((a, e) => a - e.amount, 0);
  const saved = events.filter((e) => e.kind === 'save').reduce((a, e) => a - e.amount, 0);
  return { start: t.start, end: t.end, low: t.low, daily: t.daily, events, points: t.points, income, bills, saved, saveRate: t.saveRate, days, usual: t.usual, belowZero: t.belowZero };
}

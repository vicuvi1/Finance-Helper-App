// "Safe to spend today": the money on cards and in cash, minus the bills due
// before your next income and what this month's savings plan still needs,
// spread over the days until that income (or the end of the month).
// With a monthly spending limit (settings.limit = { on, amount }), each day
// also gets no more than what's left of the limit over the days left in the
// month: today's share is the smaller of the two.
// Pure and tested; Home and the Telegram bot show it.

import { accountBalances, personalMonth, savingsJar, isBillCategory, isWorkCost, payOn, knownRates, B } from './model.js';
import { plannedHeld } from './planned.js';
import { payStatus } from './payyourself.js';
import { dueItems, upcomingItems } from './recurring.js';
import { spendingIds, usualIncome } from './forecast.js';
import { daysBetween, monthKey, addMonths, addDays, daysInMonth } from './dates.js';
import { ruleValue } from './fees.js';
import { convert } from './fx.js';
import { countsAsSpending, signed } from './catshare.js';
import { linesOf } from './splits.js';

const lei = (c) => Math.floor(c / 100) * 100; // whole lei, rounded down: never promise more

// Everyday spending: what a daily share and a spending limit are about. Not
// bills (rent, internet), repeating payments, loans or work costs, and not
// what is no spending at all (a reward bought with points, a reconciliation
// adjustment: catshare.js countsAsSpending, the same rule as the Money hub).
export const isEveryday = (state, t) => countsAsSpending(t) && !t.recurring
  && !isBillCategory(state, t.category) && !isWorkCost(state, t.category);
export const everydaySpent = (state, from, to) => linesOf(state) // a split record counts per line (bills / work costs apart)
  .filter((t) => t.date >= from && t.date <= to && isEveryday(state, t)).reduce((a, t) => a + signed(t, B(t)), 0);

export const limitOn = (state) => !!(state.settings.limit?.on && state.settings.limit.amount > 0);

// This month against your spending limit: spent so far, what's left, and the
// fair share per day for the days left (today included).
export function limitStatus(state, today) {
  if (!limitOn(state)) return null;
  const amount = state.settings.limit.amount;
  const key = monthKey(today);
  const daysLeft = daysInMonth(key) - Number(today.slice(8)) + 1;
  const before = everydaySpent(state, `${key}-01`, addDays(today, -1));
  const spentToday = everydaySpent(state, today, today);
  const leftBefore = amount - before;
  const perDay = leftBefore > 0 ? lei(leftBefore / daysLeft) : 0;
  const spent = before + spentToday;
  return { amount, spent, left: amount - spent, perDay, daysLeft, ratio: spent / amount,
    // Where the month is heading at today's pace (from the 3rd on).
    projected: Number(today.slice(8)) >= 3 ? Math.round((spent / Number(today.slice(8))) * daysInMonth(key) / 100) * 100 : null };
}

// A limit to suggest: your usual everyday spending a month (the last 3 full
// months that had any), in whole hundreds of lei.
export function suggestLimit(state, today) {
  const key = monthKey(today);
  const months = [1, 2, 3].map((n) => addMonths(key, -n))
    .map((k) => everydaySpent(state, `${k}-01`, `${k}-${String(daysInMonth(k)).padStart(2, '0')}`)).filter((v) => v > 0);
  if (!months.length) return 0;
  return Math.round(months.reduce((a, v) => a + v, 0) / months.length / 10000) * 10000;
}

export function safeToSpend(state, today) {
  const base = state.settings.currency;
  // The same rates as the account totals (live, else the newest known ones),
  // so a dollar card never counts as 0 here while it counts in "All my money".
  const rates = knownRates(state);
  const toBase = (c, cur) => (!cur || cur === base ? c : convert(c, cur, base, rates));
  // Paying yourself a salary: the buffer isn't spending money, and payday is
  // your salary day.
  const pay = payOn(state) ? payStatus(state, today) : null;
  const spendIds = spendingIds(state, today);
  const spendable = (a) => spendIds.has(a.id);
  const accs = state.settings.accounts;
  const liquidIds = new Set(accs.filter(spendable).map((a) => a.id));
  // Money on hand today: records dated later (logged ahead) are not here yet.
  const bal = accountBalances(state, today);
  // Each spending account in your currency (for the "How?" breakdown); liquid is their sum.
  const parts = accs.filter(spendable).map((acc) => ({ id: acc.id, name: acc.name || acc.id, currency: acc.currency || base, amount: toBase(bal[acc.id] || 0, acc.currency) || 0 }));
  const liquid = parts.reduce((a, x) => a + x.amount, 0);

  // Next income: your next salary, or the next recurring income after today,
  // else the 1st of next month.
  const ahead = upcomingItems(state, today, 45);
  // A payday is a real income: one you marked as your pay, else one at least a third of the
  // biggest income coming. Bank interest or a small refund never ends the stretch you budget for.
  const incomes = ahead.filter((x) => x.rule.type === 'income');
  const worth = (x) => ruleValue(state, x.rule, x.amount ?? x.rule.amount, rates) || 0;
  const marked = incomes.filter((x) => x.rule.pay);
  const top = Math.max(0, ...incomes.map(worth));
  const paydays = marked.length ? marked : incomes.filter((x) => worth(x) * 3 >= top);
  const inc = pay ? null : paydays[0];
  // No income rule: the day your income usually comes (forecast.js usualIncome), else the 1st.
  // Never a stretch of a few days only: in the last week before that day the stretch runs to the
  // one after, or the last days of a month would be offered almost everything.
  const guessed = () => {
    const u = usualIncome(state, today);
    const dom = (k, d) => `${k}-${String(Math.min(d, daysInMonth(k))).padStart(2, '0')}`;
    const days = u ? (u.days?.length ? u.days : [u.day]) : [1];
    const cands = [0, 1, 2].flatMap((n) => days.map((d) => dom(addMonths(monthKey(today), n), d))).filter((d) => d > today).sort();
    return cands.find((d) => daysBetween(today, d) >= 7) || cands[0];
  };
  const payday = pay ? pay.next : inc ? (inc.on || inc.date) : guessed();
  const days = Math.max(1, daysBetween(today, payday));

  // Bills still to pay before then (late ones too).
  // Only what leaves your spending money: a bill paid from a business or savings account, or a
  // move between two accounts of the same kind, takes nothing from it.
  const leaves = (r) => (r.type === 'transfer' ? liquidIds.has(r.from) && !liquidIds.has(r.to) : !r.account || liquidIds.has(r.account));
  const bills = [...dueItems(state, today), ...ahead.filter((x) => (x.on || x.date) < payday)]
    .filter((x) => x.rule.type !== 'income' && leaves(x.rule))
    .map((x) => ({ label: x.rule.note || 'Bill', date: x.on || x.date, amount: ruleValue(state, x.rule, x.amount ?? x.rule.amount, rates) || 0 }));
  const billsTotal = bills.reduce((a, b) => a + b.amount, 0);

  // This month's savings plan, minus what already went to savings accounts.
  const key = monthKey(today);
  const jar = savingsJar(state);
  const income = personalMonth(state, key).personalIncome; // what came in for you, not for the work
  const plan = jar?.savings ? Math.round((income * jar.pct) / 10000) * 100 : 0;
  let moved = 0;
  for (const t of state.tx) {
    if (t.type !== 'transfer' || monthKey(t.date) !== key || t.date > today) continue;
    const v = B(t);
    if (liquidIds.has(t.from) && !liquidIds.has(t.to)) moved += v;
    else if (!liquidIds.has(t.from) && liquidIds.has(t.to)) moved -= v;
  }
  // Income that landed outside your spending money (a business or savings account) is set aside
  // already: only what you then move to your card comes back out of it.
  for (const t of state.tx) {
    if (t.type !== 'income' || t.loan || t.notIncome || monthKey(t.date) !== key || t.date > today) continue;
    if (t.account && !liquidIds.has(t.account)) moved += B(t);
  }
  // With a salary, saving happens in the buffer (what stays after the salary),
  // so the salary itself is money to live on.
  const savingsLeft = pay ? 0 : Math.max(0, plan - moved);

  // Today's everyday spending counts against today's share, not the pool.
  // Bills paid today (rent, internet…) are not today's spending: they already
  // left your balance, so they shrink every day's share a little instead.
  const spentToday = everydaySpent(state, today, today);
  // Planned big expenses (js/planned.js): what should be put aside by now stays out of today's money.
  const planned = plannedHeld(state, today);
  const pool = liquid + spentToday - billsTotal - savingsLeft - planned;
  const moneyPerDay = pool > 0 ? lei(pool / days) : 0;
  // Spent more than today's share: what each day after today gets instead.
  let tomorrow = days > 1 && pool - spentToday > 0 ? lei((pool - spentToday) / (days - 1)) : 0;
  // Your spending limit, when it is the tighter of the two.
  const limit = limitStatus(state, today);
  const byLimit = !!limit && limit.perDay < moneyPerDay;
  const perDay = byLimit ? limit.perDay : moneyPerDay;
  if (limit) {
    const lt = limit.daysLeft > 1 && limit.left > 0 ? lei(limit.left / (limit.daysLeft - 1)) : 0;
    tomorrow = Math.min(tomorrow, lt);
  }
  const leftToday = perDay - spentToday;
  // When the pool is empty only because this month's savings are not moved yet:
  // the bills are covered, and this is what a day would get by saving less.
  const ifSaveLess = pool <= 0 && savingsLeft > 0 && pool + savingsLeft > 0 ? lei((pool + savingsLeft) / days) : 0;
  return {
    liquid, parts, bills, billsTotal, plan, moved, savingsLeft, planned, spentToday, pool, perDay, leftToday, tomorrow,
    payday, days, paydayFrom: pay ? 'salary' : inc ? inc.rule.note || 'Income' : null,
    short: pool <= 0 ? -pool : 0, moneyPerDay, limit, byLimit,
    billsCovered: pool + savingsLeft > 0, ifSaveLess,
  };
}

// One line for the bot: "🟢 Safe to spend today: 295 MDL left (of 340)".
export function safeLine(state, today, fmt) {
  const s = safeToSpend(state, today);
  if (s.pool <= 0 && s.billsCovered) return `🟡 Bills are covered. Savings come first until ${shortDay(s.payday)}: ${fmt(s.savingsLeft)} of this month's plan is not moved yet.`;
  if (s.pool <= 0) return `🔴 Nothing safe to spend until ${shortDay(s.payday)}: bills and savings need ${fmt(s.short)} more.`;
  if (s.limit && s.limit.left <= 0 && s.leftToday <= 0) return `🔴 Your ${fmt(s.limit.amount)} limit for the month is used up${s.limit.left < 0 ? ` (${fmt(-s.limit.left)} over)` : ''}.`;
  if (s.leftToday >= 0) return `${s.leftToday >= s.perDay / 4 ? '🟢' : '🟡'} Safe to spend today: <b>${fmt(s.leftToday)}</b> left (of ${fmt(s.perDay)})`;
  return `🟠 ${fmt(-s.leftToday)} over today's ${fmt(s.perDay)}. From tomorrow: ${fmt(s.tomorrow)} a day until ${shortDay(s.payday)}.`;
}

export const shortDay = (iso) => `${Number(iso.slice(8))} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(iso.slice(5, 7)) - 1]}`;

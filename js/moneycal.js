// The money calendar: one month, day by day. For each day: what was spent,
// the bills due (recurring payments), the income expected (a salary, a
// client's monthly invoice), big one-off buys, and for days still to come a
// running "money left" line: today's cards and cash, minus bills, plus income.
// A future day where that line is under the safety floor (settings.moneyFloor,
// default 0) is "tight". Days with no spending record are no-spend days.
// Pure and read only; js/screens/calendar.js shows it.
//   settings.moneyFloor  cents, the money you want to keep (default 0)

import { B, knownRates } from './model.js';
import { spendingIds } from './forecast.js';
import { safeToSpend, isEveryday } from './safespend.js';
import { dueItems, upcomingItems, slots, paidIds, recId, effective } from './recurring.js';
import { countsAsSpending, signed } from './catshare.js';
import { linesOf } from './splits.js';
import { invoiceStatus } from './invoices.js';
import { ruleValue } from './fees.js';
import { addDays, addMonths, daysBetween, daysInMonth, monthKey } from './dates.js';

const pad = (n) => String(n).padStart(2, '0');

// A one-off buy is "big" from this much (main currency, in cents).
export const BIG_BUY = 100000;

export const floorOf = (state) => Math.max(0, Math.round(Number(state.settings?.moneyFloor) || 0));

const baseConverter = (state) => {
  const rates = knownRates(state);
  return (amount, rule) => ruleValue(state, rule, amount, rates) ?? 0;
};

// What came in and went out on each day after today, up to `to`, and the
// money left at the end of each day. Cards and cash only; everyday spending
// is not guessed, only bills, income and records logged ahead.
export function moneyLine(state, today, to) {
  const toBase = baseConverter(state);
  const out = new Map();
  const days = daysBetween(today, to);
  if (days < 1) return out;
  const sf = safeToSpend(state, today);
  // Late items (due before today, never logged) are money still to move: the last 31 days only,
  // and not a rule with 3 or more payments never logged (most likely cancelled, not owed).
  let left = sf.liquid;
  const due = dueItems(state, today);
  const missed = new Map();
  for (const x of due) missed.set(x.rule.id, (missed.get(x.rule.id) || 0) + 1);
  const since = addDays(today, -31);
  for (const x of due) {
    if (missed.get(x.rule.id) >= 3 || (x.on || x.date) < since) continue;
    const v = toBase(x.amount ?? x.rule.amount, x.rule);
    if (x.rule.type === 'income') left += v; else if (x.rule.type === 'expense') left -= v;
  }
  const step = new Map();
  const at = (d) => { if (!step.has(d)) step.set(d, { in: 0, out: 0 }); return step.get(d); };
  for (const x of upcomingItems(state, today, days)) {
    const v = toBase(x.amount ?? x.rule.amount, x.rule);
    const d = x.on || x.date;
    if (x.rule.type === 'income') at(d).in += v; else if (x.rule.type === 'expense') at(d).out += v;
  }
  // Records logged ahead: only those on your cards and cash (a future move into savings isn't spending money).
  const mine = spendingIds(state, today);
  for (const t of state.tx) {
    if (t.date <= today || t.date > to || t.notIncome || t.notSpending) continue;
    if (t.account && !mine.has(t.account)) continue;
    if (t.type === 'income') at(t.date).in += B(t); else if (t.type === 'expense') at(t.date).out += B(t);
  }
  out.set(today, { left, in: 0, out: 0 });
  for (let i = 1; i <= days; i++) {
    const d = addDays(today, i);
    const s = step.get(d) || { in: 0, out: 0 };
    left += s.in - s.out;
    out.set(d, { left, in: s.in, out: s.out });
  }
  return out;
}

// Days of a month with no spending record, up to (not including) today.
// Days before the first record you ever logged are not counted. Same
// "counts as spending" rule as the Money hub spending card.
export function noSpendDays(state, key, today, { upTo = null } = {}) {
  const n = daysInMonth(key);
  const first = state.tx.reduce((m, t) => (!m || t.date < m ? t.date : m), '');
  if (!first) return { count: 0, counted: 0, dates: [] };
  const spend = new Set(state.tx.filter(countsAsSpending).map((t) => t.date));
  const dates = [];
  let counted = 0;
  for (let i = 1; i <= (upTo ? Math.min(n, upTo) : n); i++) {
    const d = `${key}-${pad(i)}`;
    if (d >= today || d < first) continue;
    counted++;
    if (!spend.has(d)) dates.push(d);
  }
  return { count: dates.length, counted, dates };
}

export function monthCalendar(state, today, key) {
  const floor = floorOf(state);
  const toBase = baseConverter(state);
  const n = daysInMonth(key);
  const first = `${key}-01`;
  const last = `${key}-${pad(n)}`;
  const days = [];
  const byDate = new Map();
  for (let i = 1; i <= n; i++) {
    const date = `${key}-${pad(i)}`;
    const day = { date, future: date > today, today: date === today, spent: 0, records: [], bills: [], income: [], big: [], ahead: [], noSpend: false, left: null, tight: false };
    days.push(day);
    byDate.set(date, day);
  }
  for (const t of state.tx) {
    const day = byDate.get(t.date);
    if (!day) continue;
    day.records.push(t);
    if (day.future) { if (t.type === 'income' || t.type === 'expense') day.ahead.push(t); continue; }
    if (countsAsSpending(t)) day.spent += signed(t, B(t));
    if (isEveryday(state, t) && B(t) >= BIG_BUY) day.big.push(t);
  }
  const paid = paidIds(state); // logged another way and linked to the rule counts as paid too
  for (const rule of (state.recurring || []).filter((r) => !r.paused)) {
    if (rule.type !== 'income' && rule.type !== 'expense') continue;
    for (const slot of slots(rule, first, last)) {
      const e = effective(rule, slot); // a date changed by hand shows on its new day, with its new amount
      if (!e || !byDate.has(e.on)) continue;
      const date = e.on;
      const done = (!!rule.lastDone && slot <= rule.lastDone) || paid.has(recId(rule, slot));
      const item = { rule, date, slot, label: rule.note || (rule.type === 'income' ? 'Income' : 'Bill'), amount: toBase(e.amount, rule), done, changed: e.changed, status: done ? 'paid' : date < today ? 'late' : 'due' };
      byDate.get(date)[rule.type === 'income' ? 'income' : 'bills'].push(item);
    }
  }
  // Money left, from today on.
  const line = last > today ? moneyLine(state, today, last) : new Map();
  for (const day of days) {
    const p = line.get(day.date);
    if (!p || day.today) continue;
    day.left = p.left;
    day.tight = p.left < floor;
  }
  const ns = noSpendDays(state, key, today);
  const set = new Set(ns.dates);
  for (const day of days) day.noSpend = set.has(day.date);
  // Last month, over the same days when this month isn't over.
  const upTo = key === monthKey(today) ? Number(today.slice(8)) - 1 : null;
  const prev = noSpendDays(state, addMonths(key, -1), today, { upTo });
  // Bills of the month: paid, still to pay, late (due before today, not logged).
  const billList = days.flatMap((d) => d.bills).sort((a, b) => a.date.localeCompare(b.date));
  const sum = (st) => billList.filter((b) => b.status === st).reduce((a, b) => a + b.amount, 0);
  const bills = { list: billList, paid: sum('paid'), due: sum('due'), late: sum('late'), left: sum('due') + sum('late'), lateCount: billList.filter((b) => b.status === 'late').length };
  return {
    key, days, floor, bills,
    noSpend: ns.count, counted: ns.counted, prev: { count: prev.count, counted: prev.counted, upTo },
    spent: days.reduce((a, d) => a + d.spent, 0),
    tightDays: days.filter((d) => d.tight).length,
    endLeft: line.get(last)?.left ?? null,
  };
}

/**
 * A colour for each day of a month, for the small calendar on Plan:
 * { 'YYYY-MM-DD': 'under' | 'near' | 'over' | 'none' | 'event' | '' }.
 * Past days (and today once something is spent) by everyday spending (safespend.js isEveryday)
 * against the daily share `daily` (bani): 'under' up to 90% of it, 'near' up to 110%, 'over'
 * above; 'none' = nothing spent (today with nothing spent yet: '', the day isn't over).
 * Days to come: 'event' when a bill or income is expected (a rule, a record logged ahead, an
 * invoice due), else ''.
 */
export function dayColors(state, key, today, daily) {
  const n = daysInMonth(key);
  const spent = new Map();
  for (const t of linesOf(state)) {
    if (!t.date?.startsWith(key) || t.date > today || !isEveryday(state, t)) continue;
    spent.set(t.date, (spent.get(t.date) || 0) + signed(t, B(t)));
  }
  const events = new Set();
  const first = `${key}-01`;
  const last = `${key}-${pad(n)}`;
  const paid = paidIds(state);
  for (const rule of (state.recurring || []).filter((r) => !r.paused && (r.type === 'income' || r.type === 'expense'))) {
    for (const date of slots(rule, first, last)) {
      const e = effective(rule, date);
      if (e && e.on >= first && e.on <= last && !paid.has(recId(rule, date))) events.add(e.on);
    }
  }
  for (const t of state.tx) if (t.date > today && t.date <= last && (t.type === 'income' || t.type === 'expense')) events.add(t.date);
  for (const inv of state.invoices || []) {
    const st = invoiceStatus(inv, today);
    if ((st === 'sent' || st === 'overdue') && inv.due) events.add(inv.due);
  }
  const out = {};
  for (let i = 1; i <= n; i++) {
    const date = `${key}-${pad(i)}`;
    if (date > today) { out[date] = events.has(date) ? 'event' : ''; continue; }
    const s = spent.get(date) || 0;
    if (s <= 0) { out[date] = date === today ? '' : 'none'; continue; }
    const share = Math.max(0, Number(daily) || 0);
    out[date] = !share || s > share * 1.1 ? 'over' : s > share * 0.9 ? 'near' : 'under';
  }
  return out;
}

const nthWord = (d) => `${d}${[11, 12, 13].includes(d % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] || 'th')}`;

/**
 * The calendar's no-spend line, from monthCalendar(): "3 no-spend days · last month: 2 by the 6th".
 * None yet reads "Something spent every day so far" (not "0 no-spend days").
 */
export function noSpendWords(m, today) {
  if (!m.counted) return m.key > monthKey(today) ? 'No-spend days show once the month starts' : 'No-spend days show once you log spending';
  const cmp = m.prev.counted ? ` · last month: ${m.prev.count}${m.prev.upTo ? ` by the ${nthWord(m.prev.upTo)}` : ''}` : '';
  const head = m.noSpend ? `${m.noSpend} no-spend day${m.noSpend === 1 ? '' : 's'}` : `Something spent every day${m.key === monthKey(today) ? ' so far' : ''}`;
  return `${head}${cmp}`;
}

// Hold all other scheduled amounts constant. A delayed bill changes the
// balance from the original day through the day before the new date.
export function calendarOptions(state,today,date,bills) {
  const end = addDays(date,30);
  const line = [...moneyLine(state,today,end)].filter(([d])=>d>=date);
  const later = addDays(date,7);
  const low = amount => Math.min(...line.map(([d,p])=>p.left+(d<later?amount:0)));
  const price = Math.max(0,low(0)-floorOf(state));
  return { price, later, low:low(0), delayed:bills.map(b=>low(b.amount)) };
}

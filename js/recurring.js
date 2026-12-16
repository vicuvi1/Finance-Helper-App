// Recurring payments and income (rent, subscriptions, salary, a client's
// monthly invoice). A rule says what, how much and how often, from a first
// date; the app lists what is due and coming up, and can log it for you.
// Pure and tested; js/screens/plan.js shows it.

import { addMonths, addDays, daysInMonth, monthKey } from './dates.js';
import { touch } from './model.js';
import { countsAsIncome } from './catshare.js';

export const FREQS = [
  { id: 'once', label: 'Just once (scheduled)', short: 'once' },
  { id: 'week', label: 'Every week', short: 'weekly' },
  { id: '2weeks', label: 'Every 2 weeks', short: 'every 2 weeks' },
  { id: 'twice', label: 'Twice a month (e.g. 1st and 15th)', short: 'twice a month' },
  { id: 'month', label: 'Every month', short: 'monthly' },
  { id: '3months', label: 'Every 3 months', short: 'quarterly' },
  { id: 'year', label: 'Every year', short: 'yearly' },
  { id: 'custom', label: 'Custom: every N days, weeks, months or years', short: 'custom' },
];
export const UNITS = [
  { id: 'day', one: 'day', many: 'days' },
  { id: 'week', one: 'week', many: 'weeks' },
  { id: 'month', one: 'month', many: 'months' },
  { id: 'year', one: 'year', many: 'years' },
];
const LEGACY = { week: ['week', 1], '2weeks': ['week', 2], month: ['month', 1], '3months': ['month', 3], year: ['year', 1] };
const pad = (n) => String(n).padStart(2, '0');
const clampN = (n) => Math.max(1, Math.min(999, Math.round(Number(n)) || 1));

const ordinal = (d) => `${d}${d % 100 >= 11 && d % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] || 'th'}`;

/** The two days of a twice-a-month rule: 1–31, sorted, two different days (default [1, 15]). */
export function twiceDays(days) {
  const ok = Array.isArray(days) ? days.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 31) : [];
  const uniq = [...new Set(ok)].sort((a, b) => a - b).slice(0, 2);
  return uniq.length === 2 ? uniq : [1, 15];
}

// How a rule repeats: { unit: day|week|month|year|twice, n, dom, days? } (null for "once").
// The old ids (week, 2weeks, month, 3months, year) still work; "custom" reads
// rule.n and rule.unit, and rule.dom (a day of the month, 1-31) for months and years.
// "twice" (twice a month) reads rule.days = [d1, d2] (twiceDays).
export function spec(rule) {
  if (rule.every === 'once') return null;
  if (rule.every === 'twice') return { unit: 'twice', n: 1, dom: null, days: twiceDays(rule.days) };
  if (rule.every === 'custom') {
    const unit = UNITS.some((u) => u.id === rule.unit) ? rule.unit : 'month';
    const dom = (unit === 'month' || unit === 'year') && Number.isInteger(rule.dom) && rule.dom >= 1 && rule.dom <= 31 ? rule.dom : null;
    return { unit, n: clampN(rule.n), dom };
  }
  const [unit, n] = LEGACY[rule.every] || ['month', 1];
  return { unit, n, dom: null };
}

// "Every 2 weeks", "Every month on the 5th", for lists.
export function describe(rule) {
  if (rule.every === 'once') return 'Just once';
  const s = spec(rule);
  if (s.unit === 'twice') return `Twice a month on the ${ordinal(s.days[0])} and ${ordinal(s.days[1])}`;
  const u = UNITS.find((x) => x.id === s.unit);
  const nth = ordinal;
  const base = s.n === 1 ? `Every ${u.one}` : `Every ${s.n} ${u.many}`;
  return s.dom ? `${base} on the ${nth(s.dom)}` : base;
}

// The first date of a rule: its start (a day-of-month rule moves it to the
// first such day on or after the start).
function anchor(rule, s) {
  if (!s.dom || (s.unit !== 'month' && s.unit !== 'year')) return rule.start;
  const key = monthKey(rule.start);
  const d = `${key}-${pad(Math.min(s.dom, daysInMonth(key)))}`;
  return d >= rule.start ? d : `${addMonths(key, 1)}-${pad(Math.min(s.dom, daysInMonth(addMonths(key, 1))))}`;
}

// The n-th date of a rule (0 = its start). Month and year rules keep the
// start's day (or the chosen day of the month), moved to the month's last day
// when it is shorter (31st -> 30 Apr, 28 Feb; 29 Feb -> 28 Feb, and back to 29
// Feb in the next leap year, because every date is worked out from the start).
// Twice a month: the dates on/after the start, alternating between the two days (each
// clamped to a short month's last day; two days that clamp to the same date are both kept).
export function nth(rule, n) {
  const s = spec(rule);
  if (!s) return rule.start;
  if (s.unit === 'twice') {
    const k0 = monthKey(rule.start);
    const on = (k, d) => `${k}-${pad(Math.min(d, daysInMonth(k)))}`;
    const skip = s.days.filter((d) => on(k0, d) < rule.start).length; // the days of the first month before the start
    const m = skip + n;
    const key = addMonths(k0, Math.floor(m / 2));
    return on(key, s.days[m % 2]);
  }
  const first = anchor(rule, s);
  if (s.unit === 'day') return addDays(first, s.n * n);
  if (s.unit === 'week') return addDays(first, 7 * s.n * n);
  const key = addMonths(monthKey(first), (s.unit === 'year' ? 12 : 1) * s.n * n);
  return `${key}-${pad(Math.min(s.dom || Number(first.slice(8, 10)), daysInMonth(key)))}`;
}

// The id of the record a rule makes for one date: the same on every device, so a
// date is never added twice (sync keeps one record per id).
export const recId = (rule, date) => `rec-${rule.id}-${date}`;

// One date of a rule changed by hand ("this time on the 3rd, 25 000", or "skip this one"):
// rule.overrides = { 'YYYY-MM-DD' (the scheduled date): { date?, amount? } | { skip: true } }.
// The scheduled date stays the date's identity (its record id, paid or not); `on` is the day it
// really comes and `amount` how much (in the rule's currency).
export function overrideOf(rule, date) {
  const o = rule?.overrides?.[date];
  return o && typeof o === 'object' ? o : null;
}
// A short month can put both parts under the same record id. Log their sum once.
function scheduledAmount(rule, date) {
  if (rule.every !== 'twice') return rule.amount;
  const last = daysInMonth(monthKey(date));
  return Number(date.slice(8)) === last && twiceDays(rule.days)[0] >= last ? 2 * rule.amount : rule.amount;
}
export function effective(rule, date) {
  const o = overrideOf(rule, date);
  if (o?.skip) return null;
  const on = typeof o?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : date;
  const amount = Number.isInteger(o?.amount) && o.amount > 0 ? o.amount : scheduledAmount(rule, date);
  return { date, on, amount, changed: !!o };
}
/** A cleaned override for one date, or null to clear it (pure; the caller saves it on the rule). */
export function cleanOverride(rule, date, { on = null, amount = null, skip = false } = {}) {
  if (skip) return { skip: true };
  const o = {};
  if (on && /^\d{4}-\d{2}-\d{2}$/.test(on) && on !== date) o.date = on;
  if (Number.isInteger(amount) && amount > 0 && amount !== scheduledAmount(rule, date)) o.amount = amount;
  return Object.keys(o).length ? o : null;
}
/** The rule with one date's override set (or cleared with null), old overrides before `keepFrom` dropped. */
export function withOverride(rule, date, o, { keepFrom = null, now = Date.now() } = {}) {
  const next = { ...(rule.overrides || {}) };
  if (o) next[date] = o; else delete next[date];
  if (keepFrom) for (const k of Object.keys(next)) if (k < keepFrom) delete next[k];
  const out = touch({ ...rule }, now);
  if (Object.keys(next).length) out.overrides = next; else delete out.overrides;
  return out;
}

// Dates of a rule between from and to (inclusive). Dates skipped by hand are left out.
export function occurrences(rule, from, to, max = 1000) {
  const out = [];
  for (let n = 0; n < 5000 && out.length < max; n++) {
    if (rule.every === 'once' && n > 0) break;
    const d = nth(rule, n);
    if (d > to || (rule.end && d > rule.end)) break;
    if (d >= from && d !== out.at(-1) && !overrideOf(rule, d)?.skip) out.push(d);
  }
  return out;
}

export const nextDate = (rule, after) => occurrences(rule, addDays(after, 1), '9999-12-31', 1)[0] || null;

const active = (state) => (state.recurring || []).filter((r) => !r.paused);

/**
 * The rule dates already paid, as record ids (`rec-<rule>-<date>`): a record the rule made,
 * or any record linked to a date of the rule (`tx.recurring` + `tx.recurDate`: rent typed by
 * hand, from the phone, the bot or a statement, linked by js/billmatch.js).
 */
export function paidIds(state) {
  const have = new Set();
  for (const r of state.recurring || []) {
    for (const [date, o] of Object.entries(r.overrides || {})) if (o?.done) have.add(recId(r, date));
  }
  for (const t of state.tx || []) {
    if (!t) continue;
    have.add(t.id);
    if (t.recurring && t.recurDate) have.add(`rec-${t.recurring}-${t.recurDate}`);
  }
  return have;
}
/** Is this date of the rule already paid (see paidIds)? `have` = paidIds(state), for loops. */
export const isPaid = (state, rule, date, have = paidIds(state)) => have.has(recId(rule, date));
const sortItems = (a, b) => (a.on || a.date).localeCompare(b.on || b.date) || (a.rule.note || '').localeCompare(b.rule.note || '');

// Include slots moved across either edge, even if the original date is months away.
export function slots(rule, from, to) {
  let first = from, last = to;
  for (const [slot, change] of Object.entries(rule.overrides || {})) {
    if (!change?.date || change.date < from || change.date > to) continue;
    if (slot < first) first = slot;
    if (slot > last) last = slot;
  }
  return occurrences(rule, first, last, 5000);
}

// Dates up to today that were neither logged nor skipped.
export function dueItems(state, today) {
  const out = [];
  const have = paidIds(state);
  for (const rule of active(state)) {
    for (const date of slots(rule, '0000-01-01', today)) {
      if (rule.lastDone && date <= rule.lastDone) continue;
      // Another device may have logged it already (its lastDone not here yet), or a record
      // logged another way is linked to it: never offer it again.
      if (have.has(recId(rule, date))) continue;
      const e = effective(rule, date);
      if (!e || e.on > today) continue; // moved to a later day by hand: not due yet
      out.push({ rule, date, on: e.on, amount: e.amount });
    }
  }
  return out.sort(sortItems);
}

// What comes in the next `days` days (after today), less what was paid ahead (paidIds).
export function upcomingItems(state, today, days = 30) {
  const out = [];
  const to = addDays(today, days);
  const have = paidIds(state);
  for (const rule of active(state)) {
    const from = addDays(today, 1);
    for (const date of slots(rule, from, to)) {
      if (have.has(recId(rule, date))) continue;
      if (rule.lastDone && date <= rule.lastDone) continue;
      const e = effective(rule, date);
      if (!e || e.on <= today || e.on > to) continue; // due now (dueItems) or moved past the window
      out.push({ rule, date, on: e.on, amount: e.amount });
    }
  }
  return out.sort(sortItems);
}

// The record a rule makes for one date. `rate` converts the rule's currency
// to the main one (1 when it is the main currency).
export function makeTx(rule, date, { id, now = Date.now(), rate = 1, accountAmount } = {}) {
  const e = effective(rule, date);
  const amount = accountAmount ?? e?.amount ?? rule.amount;
  const tx = {
    id,
    createdAt: now,
    updatedAt: now,
    type: rule.type,
    amount,
    currency: rule.currency,
    rate,
    base: Math.round(amount * (rate || 1)),
    date: e ? e.on : date,
    category: rule.category,
    account: rule.account,
    note: rule.note || '',
    recurring: rule.id,
  };
  if (rule.person) tx.person = rule.person;
  if (rule.sub) tx.sub = rule.sub; // its subcategory (Subscriptions › Tech / AI…)
  return tx;
}

// Logs (or skips) every due date of a rule up to `date`.
export function markDone(rule, date, now = Date.now()) {
  // A later slot can be due first. Advancing lastDone would erase the intervening payments.
  const on = effective(rule, date)?.on || date;
  const from = rule.lastDone ? addDays(rule.lastDone, 1) : rule.start;
  if (on !== date || rule.overrides) {
    const gap = occurrences(rule, from, date, 5000).some(d =>
      d < date && !overrideOf(rule, d)?.done && effective(rule, d)?.on > on);
    if (gap) {
      rule.overrides = { ...rule.overrides, [date]: { ...overrideOf(rule, date), done: true } };
      return touch(rule, now);
    }
  }
  if (!rule.lastDone || date > rule.lastDone) rule.lastDone = date;
  return touch(rule, now);
}

// Monthly cost of a rule (weekly x 52/12 etc.), for totals.
export function perMonth(rule) {
  if (rule.every === 'once') return 0; // a one-off isn't a regular cost
  const sp = spec(rule);
  const f = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12, twice: 2 }[sp.unit] / sp.n;
  return Math.round(rule.amount * f);
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Things that look regular in the log: the same note and type in at least 3
// of the last 4 months, about once a month, for a similar amount (so
// "groceries" twenty times a month is not a bill), and not a rule yet.
export function suggestions(state, today, { months = 4, min = 3 } = {}) {
  const thisMonth = monthKey(today);
  const firstMonth = addMonths(thisMonth, -(months - 1));
  const have = new Set((state.recurring || []).map((r) => `${r.type}|${norm(r.note)}`));
  const groups = new Map();
  for (const t of state.tx) {
    if (t.type === 'transfer' || t.loan || t.recurring || !norm(t.note)) continue;
    const m = monthKey(t.date);
    if (m < firstMonth || m > thisMonth) continue;
    const k = `${t.type}|${norm(t.note)}`;
    if (have.has(k)) continue;
    if (!groups.has(k)) groups.set(k, { months: new Set(), last: t, count: 0, lo: Infinity, hi: 0 });
    const g = groups.get(k);
    g.months.add(m);
    g.count++;
    g.lo = Math.min(g.lo, t.amount);
    g.hi = Math.max(g.hi, t.amount);
    if (t.date > g.last.date) g.last = t;
  }
  return [...groups.values()]
    .filter((g) => g.months.size >= min && g.count <= g.months.size * 1.5 && g.hi <= g.lo * 1.5)
    .map((g) => ({ tx: g.last, months: g.months.size }))
    .sort((a, b) => b.tx.amount - a.tx.amount);
}

// "Confirm what's regular" (Plan, and a Home step): everything in the log that looks
// like a monthly income or bill and isn't a rule yet, ready to become one with a tick.
//   1. the same note about once a month (suggestions above), and
//   2. income in one category in at least 3 of the last 4 months (a salary or a client
//      whose notes and amounts change), so the forecast knows when money comes in.
// Each: { key, type, note, category, account, currency, amount, day, start, months }.
// amount = the usual monthly amount (median), start = the next date on the usual day.
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const onDayOf = (key, day) => `${key}-${pad(Math.min(day, daysInMonth(key)))}`;
const nextOnDay = (today, day) => { const d = onDayOf(monthKey(today), day); return d > today ? d : onDayOf(addMonths(monthKey(today), 1), day); };
const mostCommon = (xs) => { const c = new Map(); for (const x of xs) c.set(x, (c.get(x) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1])[0]?.[0]; };

/**
 * Does income usually come in two parts a month (a salary on the 1st and the 15th, say)?
 * `months` = one list per month of { day, amount }. A month is "in two parts" when its days
 * split, at their biggest gap, into two groups at least 10 days apart, each with at least a
 * quarter of the month's total. Two parts in most months (more than half, and at least 2)
 * → [a, b]: each part's usual day (the median day of each group's biggest record); else null.
 */
export function twoPartDays(months) {
  const firsts = [];
  const seconds = [];
  let n = 0;
  const biggest = (xs) => xs.reduce((m, x) => (x.amount > m.amount ? x : m), xs[0]);
  const sum = (xs) => xs.reduce((a, x) => a + x.amount, 0);
  for (const list of months || []) {
    if (!list?.length) continue;
    n++;
    const xs = [...list].sort((a, b) => a.day - b.day);
    let gap = 0;
    let at = -1;
    for (let i = 1; i < xs.length; i++) if (xs[i].day - xs[i - 1].day > gap) { gap = xs[i].day - xs[i - 1].day; at = i; }
    if (gap < 10) continue;
    const a = xs.slice(0, at);
    const b = xs.slice(at);
    const total = sum(xs);
    if (sum(a) < total * 0.25 || sum(b) < total * 0.25) continue;
    firsts.push(biggest(a).day);
    seconds.push(biggest(b).day);
  }
  if (firsts.length < 2 || firsts.length * 2 <= n) return null;
  const a = median(firsts);
  const b = median(seconds);
  return a < b ? [a, b] : null;
}
/** The next date (after today) of a twice-a-month pair of days. */
const nextOfDays = (today, days) => days.map((d) => nextOnDay(today, d)).sort()[0];

export function regularCandidates(state, today, { months = 4, min = 3 } = {}) {
  const hidden = state.settings?.regularHidden || {};
  const out = suggestions(state, today, { months, min }).map(({ tx, months: m }) => {
    const day = Number(tx.date.slice(8, 10));
    return { key: `n|${tx.type}|${norm(tx.note)}`, type: tx.type, note: tx.note, category: tx.category, account: tx.account, currency: tx.currency, amount: tx.amount, day, start: nextOnDay(today, day), months: m };
  });
  const thisMonth = monthKey(today);
  const firstMonth = addMonths(thisMonth, -(months - 1));
  const ruled = new Set((state.recurring || []).filter((r) => r.type === 'income' && !r.paused && r.every !== 'once').map((r) => r.category));
  const noted = new Set(out.filter((c) => c.type === 'income').map((c) => c.category));
  const byCat = new Map();
  for (const t of state.tx) {
    if (!countsAsIncome(t) || t.recurring || !t.category) continue;
    const m = monthKey(t.date);
    if (m < firstMonth || m > thisMonth || t.date > today) continue;
    if (!byCat.has(t.category)) byCat.set(t.category, []);
    byCat.get(t.category).push(t);
  }
  for (const [cat, list] of byCat) {
    if (ruled.has(cat) || noted.has(cat)) continue;
    const cur = list[0].currency;
    if (list.some((t) => t.currency !== cur)) continue; // mixed currencies: leave it to the owner
    const perMonth = new Map();
    for (const t of list) { const m = monthKey(t.date); if (!perMonth.has(m)) perMonth.set(m, []); perMonth.get(m).push(t); }
    if (perMonth.size < min) continue;
    const full = [...perMonth].filter(([m]) => m !== thisMonth); // this month may be half in
    const totals = (full.length ? full : [...perMonth]).map(([, xs]) => xs.reduce((a, t) => a + t.amount, 0));
    const day = median([...perMonth.values()].map((xs) => Number(xs.reduce((b, t) => (t.amount > b.amount ? t : b)).date.slice(8, 10))));
    const notes = list.map((t) => String(t.note || '').trim()).filter(Boolean);
    const c = { key: `c|income|${cat}`, type: 'income', note: mostCommon(notes) || '', category: cat, account: mostCommon(list.map((t) => t.account)), currency: cur, amount: median(totals), day, start: nextOnDay(today, day), months: perMonth.size };
    // Paid in two parts a month: a twice-a-month rule for the typical part (half the month).
    const two = twoPartDays((full.length >= 2 ? full : [...perMonth]).map(([, xs]) => xs.map((t) => ({ day: Number(t.date.slice(8, 10)), amount: t.amount }))));
    if (two) Object.assign(c, { every: 'twice', days: two, day: two[0], amount: Math.round(c.amount / 2), start: nextOfDays(today, two) });
    out.push(c);
  }
  const manual = !!state.settings?.incomeManual; // you type your income yourself: suggest bills only
  return out.filter((c) => !hidden[c.key] && c.amount > 0 && !(manual && c.type === 'income'))
    .sort((a, b) => (a.type === b.type ? b.amount - a.amount : a.type === 'income' ? -1 : 1));
}

/** A rule from a candidate (the owner ticked it): monthly, or twice a month when the candidate says so. */
export function ruleFrom(c, { id, now = Date.now(), amount = c.amount } = {}) {
  const every = c.every === 'twice' ? 'twice' : 'month';
  return { id, createdAt: now, updatedAt: now, type: c.type, amount, currency: c.currency, account: c.account, category: c.category, note: c.note, every, ...(every === 'twice' ? { days: twiceDays(c.days) } : {}), start: c.start, lastDone: null, auto: false, paused: false };
}

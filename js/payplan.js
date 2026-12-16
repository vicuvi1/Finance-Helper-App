// "Your pay": when you get paid and how much, typed by you, counted by the forecast.
// Each payday is an ordinary recurring income rule marked `pay: true` (one rule per
// row, so the 1st and the 15th can have different amounts). Pure and tested
// (tests/payplan.test.js); the sheet is js/screens/paysheet.js.
//
// A row: { id, name, amount (bani, its currency), currency, account, category,
//          every: 'month' | '2weeks' | 'once', day (1–31; 31 = the last day), start ('YYYY-MM-DD') }

import { addDays, daysBetween, addMonths, daysInMonth, monthKey } from './dates.js';
import { touch } from './model.js';
import { upcomingItems, twiceDays, spec, paidIds } from './recurring.js';

const pad = (n) => String(n).padStart(2, '0');
const onDay = (key, day) => `${key}-${pad(Math.min(day, daysInMonth(key)))}`;
/** The next date on day `day` of a month, today included. */
export const nextOnDay = (today, day) => {
  const d = onDay(monthKey(today), day);
  return d >= today ? d : onDay(addMonths(monthKey(today), 1), day);
};
export const EVERY = [
  { id: 'month', label: 'Every month' },
  { id: '2weeks', label: 'Every 2 weeks' },
  { id: 'once', label: 'Only once' },
];
const isPayRule = (r) => r && r.type === 'income' && !r.paused && !(r.every === 'once' && r.lastDone);

/** The rules that are your pay: marked `pay`, or, before you ever saved Your pay, every repeating income. */
export function payRules(state) {
  const all = (state.recurring || []).filter(isPayRule);
  const marked = all.filter((r) => r.pay);
  return marked.length || state.settings?.incomeManual ? marked : all.filter((r) => r.every !== 'once');
}

// Leave schedules the sheet cannot represent (e.g. weekly) in Recurring.
const editable = (r) => {
  const s = spec(r);
  return !s || s.unit === 'twice' || (s.unit === 'month' && s.n === 1) || (s.unit === 'week' && s.n === 2);
};

/** Rows for the sheet from your pay rules. A twice-a-month rule becomes two rows (one rule each once saved). */
export function payRows(state, today) {
  const out = [];
  for (const r of payRules(state).filter(editable)) {
    const base = { name: r.note || '', amount: r.amount, currency: r.currency, account: r.account, category: r.category };
    if (r.every === 'twice') {
      twiceDays(r.days).forEach((d, i) => out.push({ ...base, id: `${r.id}#${i}`, every: 'month', day: d, start: nextOnDay(today, d) }));
      continue;
    }
    const s = spec(r);
    const every = r.every === 'once' ? 'once' : s && s.unit === 'week' && s.n === 2 ? '2weeks' : 'month';
    const day = s?.dom || Number(String(r.start).slice(8, 10)) || 1;
    out.push({ ...base, id: r.id, every, day, start: r.start });
  }
  return out.sort((a, b) => (a.every === 'month' && b.every === 'month' ? a.day - b.day : String(a.start).localeCompare(String(b.start))));
}

/** A row checked and cleaned, or { error }. */
export function cleanRow(row, today) {
  const amount = Math.round(Number(row.amount) || 0);
  if (!(amount > 0)) return { error: 'Type how much you get paid' };
  const every = EVERY.some((e) => e.id === row.every) ? row.every : 'month';
  const day = Math.max(1, Math.min(31, Math.round(Number(row.day) || 0) || 1));
  const start = /^\d{4}-\d{2}-\d{2}$/.test(row.start || '') ? row.start : null;
  if (every !== 'month' && !start) return { error: 'Pick the date' };
  return { ...row, amount, every, day, start: every === 'month' ? nextOnDay(today, day) : start, name: String(row.name || '').trim().slice(0, 60) };
}

/**
 * The new list of recurring rules from the sheet's rows: pay rules are updated in place (same id),
 * new rows become new rules, pay rules without a row are removed (their ids in `removed`, for
 * tombstones). Other rules are kept as they are. → { recurring, removed, errors }
 */
export function payPlanFrom(state, rows, today, { now = Date.now(), uid = () => Math.random().toString(36).slice(2) } = {}) {
  const errors = [];
  const clean = rows.map((r, i) => { const c = cleanRow(r, today); if (c.error) errors.push({ i, error: c.error }); return c; });
  if (errors.length) return { recurring: state.recurring || [], removed: [], errors };
  const old = payRules(state).filter(editable);
  const byId = new Map((state.recurring || []).map((r) => [r.id, r]));
  const kept = new Set();
  const made = [];
  const paid = paidIds(state);
  for (const c of clean) {
    const prev = byId.get(c.id);
    const pair = !prev && byId.get(String(c.id).replace(/#[01]$/, ''));
    const id = prev ? prev.id : uid();
    kept.add(id);
    const when = c.every === 'month' ? { every: 'custom', unit: 'month', n: 1, dom: c.day, start: c.start }
      : c.every === '2weeks' ? { every: '2weeks', start: c.start } : { every: 'once', start: c.start };
    // Keep the original slots (including delayed pay) when the monthly schedule hasn't changed.
    const oldSpec = prev && spec(prev);
    const monthly = c.every === 'month' && oldSpec?.unit === 'month' && oldSpec.n === 1 &&
      (oldSpec.dom || Number(prev.start.slice(8))) === c.day;
    if (monthly) when.start = prev.start;
    const same = monthly || prev && prev.start === when.start && prev.every === when.every && (prev.dom || null) === (when.dom || null);
    const rule = {
      ...(prev || { createdAt: now, auto: false, paused: false }),
      id, type: 'income', pay: true, amount: c.amount, currency: c.currency, account: c.account,
      category: c.category || prev?.category, note: c.name || prev?.note || 'Pay', ...when,
      lastDone: same ? prev.lastDone || null : null,
    };
    if (when.every !== 'custom') { delete rule.unit; delete rule.n; delete rule.dom; }
    delete rule.days;
    if (pair?.every === 'twice' && c.every === 'month' && twiceDays(pair.days)[Number(c.id.slice(-1))] === c.day) {
      rule.start = pair.start;
      rule.lastDone = pair.lastDone;
      rule.auto = pair.auto;
      if (pair.end) rule.end = pair.end;
      // The new ids no longer match payments linked to the original rule.
      const overrides = { ...pair.overrides };
      const prefix = 'rec-' + pair.id + '-';
      for (const id of paid) {
        if (typeof id === 'string' && id.startsWith(prefix) && id.length === prefix.length + 10)
          overrides[id.slice(prefix.length)] = { skip: true };
      }
      for (const slot of Object.keys(overrides)) if (onDay(monthKey(slot), c.day) !== slot) delete overrides[slot];
      if (Object.keys(overrides).length) rule.overrides = overrides;
    }
    made.push(touch(rule, now));
  }
  const removed = old.map((r) => r.id).filter((id) => !kept.has(id));
  const drop = new Set([...removed, ...kept]);
  const recurring = [...(state.recurring || []).filter((r) => !drop.has(r.id)), ...made];
  return { recurring, removed, errors };
}

/** "20 000 on the 1st and 30 000 on the 15th" style parts: [{ amount, currency, when }]. */
export function payParts(state, today) {
  const ord = (d) => (d >= 31 ? 'last day' : `${d}${d % 100 >= 11 && d % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] || 'th'}`);
  return payRows(state, today).map((r) => ({
    amount: r.amount, currency: r.currency, name: r.name,
    when: r.every === 'month' ? (r.day >= 31 ? 'on the last day' : `on the ${ord(r.day)}`) : r.every === '2weeks' ? `every 2 weeks from ${r.start}` : `on ${r.start}`,
  }));
}

/** The next n paydays: [{ date, amount, currency, name, rule, slot }] (dates changed by hand included). */
export function nextPaydays(state, today, n = 3) {
  const ids = new Set(payRules(state).map((r) => r.id));
  return upcomingItems(state, today, 120).filter((x) => ids.has(x.rule.id)).slice(0, n)
    .map((x) => ({ date: x.on || x.date, slot: x.date, amount: x.amount ?? x.rule.amount, currency: x.rule.currency, name: x.rule.note || 'Pay', rule: x.rule.id }));
}

// ---------- The sheet's live help (js/screens/paysheet.js) ----------

/** Quick starts: once a month, twice a month (the 1st and the 15th), every 2 weeks. */
export const PRESETS = [
  { id: 'month', label: 'Once a month' },
  { id: 'twice', label: 'Twice a month' },
  { id: '2weeks', label: 'Every 2 weeks' },
];

/** Rows for a quick start. `base` = { name, currency, account, amount? (bani, a month) }. */
export function presetRows(kind, base, today) {
  const one = { name: base.name || 'Salary', currency: base.currency, account: base.account };
  const half = base.amount > 0 ? Math.round(base.amount / 2) : null;
  if (kind === 'twice') return [{ ...one, every: 'month', day: 1, start: today, amount: half }, { ...one, every: 'month', day: 15, start: today, amount: half == null ? null : base.amount - half }];
  if (kind === '2weeks') return [{ ...one, every: '2weeks', day: 1, start: today, amount: half }];
  return [{ ...one, every: 'month', day: 1, start: today, amount: base.amount > 0 ? base.amount : null }];
}

/**
 * What the typed rows add up to: { monthly (main currency, bani; 2 weeks = 26/12 a month, once
 * not counted), next: [{ date, amount, currency, name }] (the next `n` paydays), missing: true when
 * a currency has no rate }. Rows: { amount (bani), currency, every, day, start, name }.
 * `toBase(cents, currency)` → bani in the main currency or null.
 */
export function payPreview(rows, today, toBase, n = 4) {
  let monthly = 0;
  let missing = false;
  const next = [];
  for (const r of rows) {
    if (!(r.amount > 0)) continue;
    const v = toBase(r.amount, r.currency);
    if (v == null) missing = true;
    if (r.every === 'month') {
      monthly += v || 0;
      let key = monthKey(today);
      for (let i = 0; i < n + 1; i++) {
        const d = onDay(key, Number(r.day) || 1);
        if (d >= today) next.push({ date: d, amount: r.amount, currency: r.currency, name: r.name });
        key = addMonths(key, 1);
      }
    } else if (r.every === '2weeks' && /^\d{4}-\d{2}-\d{2}$/.test(r.start || '')) {
      monthly += Math.round(((v || 0) * 26) / 12);
      let d = addDays(r.start, 14 * Math.max(0, Math.ceil(daysBetween(r.start, today) / 14)));
      for (let i = 0; i < n; i++) {
        next.push({ date: d, amount: r.amount, currency: r.currency, name: r.name });
        d = addDays(d, 14);
      }
    } else if (r.every === 'once' && r.start >= today) {
      next.push({ date: r.start, amount: r.amount, currency: r.currency, name: r.name });
    }
  }
  next.sort((a, b) => a.date.localeCompare(b.date));
  return { monthly, missing, next: next.slice(0, n) };
}


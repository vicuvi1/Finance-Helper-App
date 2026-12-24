// What the Log table knows from your own records (pure, tested: tests/logsmart.test.js):
// how a note you start usually ends, with its usual amount, category and account.
import { addDays } from './dates.js';

const norm = (s) => String(s ?? '').trim().toLowerCase();
const usable = (t) => (t.type === 'expense' || t.type === 'income') && !t.loan && !t.reconcile && !t.refund && !t.deleted && norm(t.note);

/** The value met most often; the newest wins a tie. `rows` newest first. */
function usual(rows, pick) {
  const n = new Map();
  let best = null;
  for (const r of rows) {
    const v = pick(r);
    if (v == null || v === '') continue;
    const c = (n.get(v) || 0) + 1;
    n.set(v, c);
    if (!best || c > n.get(best)) best = v;
  }
  return best;
}

const newestFirst = (a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0);

/**
 * "lin" → your usual record that starts so: the note, and its usual amount, category and account.
 * Needs two letters and a note you logged at least twice in the last year.
 * @returns {{ note, rest, type, amount, currency, category, account, count } | null}
 */
export function complete(state, typed, { today, days = 365 } = {}) {
  const p = norm(typed);
  if (p.length < 2 || /(^|\s)[\d+−-]/.test(p)) return null; // a number: that is the smart line
  const since = today ? addDays(today, -days) : '';
  const groups = new Map();
  for (const t of state.tx || []) {
    if (!usable(t) || t.date < since || (today && t.date > today)) continue;
    const k = norm(t.note);
    if (!k.startsWith(p) || k === p) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  let best = null;
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    rows.sort(newestFirst);
    if (!best || rows.length > best.length || (rows.length === best.length && newestFirst(rows[0], best[0]) < 0)) best = rows;
  }
  if (!best) return null;
  const last = best[0];
  const type = usual(best, (t) => t.type);
  const same = best.filter((t) => t.type === type);
  const account = usual(same, (t) => t.account);
  const inAcc = same.filter((t) => t.account === account);
  const note = String(last.note).trim();
  return {
    note,
    rest: note.slice(String(typed).trim().length),
    type,
    amount: usual(inAcc, (t) => t.amount),
    currency: inAcc[0].currency,
    category: usual(same, (t) => t.category),
    account,
    count: best.length,
  };
}

/**
 * Likely now: what you usually log on this weekday (the last 8 weeks), at about this hour when
 * the records say when they were entered. Nothing you already logged today.
 * @returns {{ note, type, amount, currency, category, account, approx, count }[]}
 */
export function likelyNow(state, { today, hour = null, n = 3, weeks = 8 } = {}) {
  if (!today) return [];
  const days = new Set(Array.from({ length: weeks }, (_, i) => addDays(today, -7 * (i + 1))));
  const done = new Set((state.tx || []).filter((t) => t.date === today && usable(t)).map((t) => norm(t.note)));
  const groups = new Map();
  for (const t of state.tx || []) {
    if (!usable(t) || !days.has(t.date)) continue;
    const k = norm(t.note);
    if (done.has(k)) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  // Entered on the day itself: the hour it was typed is the hour it happened, near enough.
  const hourOf = (t) => {
    if (!t.createdAt) return null;
    const d = new Date(t.createdAt);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return iso === t.date ? d.getHours() : null;
  };
  const out = [];
  for (const rows of groups.values()) {
    const dates = new Set(rows.map((t) => t.date));
    if (dates.size < 2) continue;
    if (hour != null) {
      const hs = rows.map(hourOf).filter((h) => h != null);
      // Known hours, and none within three of now: it belongs to another part of the day.
      if (hs.length >= 2 && !hs.some((h) => Math.abs(h - hour) <= 3)) continue;
    }
    rows.sort(newestFirst);
    const type = usual(rows, (t) => t.type);
    const same = rows.filter((t) => t.type === type);
    const account = usual(same, (t) => t.account);
    const inAcc = same.filter((t) => t.account === account);
    const amount = usual(inAcc, (t) => t.amount);
    out.push({
      note: String(rows[0].note).trim(), type, amount, currency: inAcc[0].currency, category: usual(same, (t) => t.category), account,
      approx: inAcc.some((t) => t.amount !== amount), count: dates.size,
    });
  }
  return out.sort((a, b) => b.count - a.count || a.note.localeCompare(b.note)).slice(0, n);
}

/** The account you pay this note with: the one used most in its last five records (twice at least). */
export function usualAccount(state, note, type = 'expense') {
  const k = norm(note);
  if (!k) return null;
  const rows = (state.tx || []).filter((t) => usable(t) && t.type === type && norm(t.note) === k).sort(newestFirst).slice(0, 5);
  const n = new Map();
  for (const t of rows) n.set(t.account, (n.get(t.account) || 0) + 1);
  let best = null;
  for (const [a, c] of n) if (c >= 2 && (!best || c > n.get(best))) best = a;
  return best && (state.settings?.accounts || []).some((a) => a.id === best && !a.archived) ? best : null;
}

/**
 * "coffee 35, taxi 60; linella 412" or several pasted lines → one text per record.
 * A comma splits only when both sides hold a number ("1,5" and "milk, bread 40" stay whole).
 */
export function splitMany(text) {
  const out = [];
  for (const line of String(text ?? '').split(/[\n;]+/)) {
    let cur = '';
    for (const part of line.split(/,\s+/)) {
      if (cur && /\d/.test(cur) && /\d/.test(part)) { out.push(cur.trim()); cur = part; }
      else cur = cur ? `${cur}, ${part}` : part;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

// ---------- Your own shortcuts: "k" → coffee, 35, Cash, Food (settings.rowShortcuts, synced by id) ----------

/** A shortcut's word: lower case, no spaces, 1–12 letters or digits (never only digits: that is an amount). */
export function cleanKey(key) {
  const k = norm(key).replace(/\s+/g, '').slice(0, 12);
  return k && !/^[\d.,+−-]+$/.test(k) && /^[\p{L}\p{N}_-]+$/u.test(k) ? k : '';
}
export const shortcuts = (state) => (Array.isArray(state.settings?.rowShortcuts) ? state.settings.rowShortcuts : []);

/** The shortcut whose word is exactly what was typed, when its account and category still exist. */
export function shortcutFor(state, typed) {
  const k = norm(typed);
  if (!k) return null;
  const s = shortcuts(state).find((x) => x.key === k);
  if (!s) return null;
  const acc = (state.settings.accounts || []).find((a) => a.id === s.account && !a.archived);
  return acc ? { ...s, currency: acc.currency || state.settings.currency } : null;
}

/** Saves `key` for a record like `t` (a word used before is replaced). Returns the shortcut, or null for a bad word. */
export function addShortcut(state, key, t, now = Date.now()) {
  const k = cleanKey(key);
  if (!k || !t || (t.type !== 'expense' && t.type !== 'income')) return null;
  const sc = { id: `sc${now.toString(36)}`, key: k, type: t.type, note: String(t.note || '').trim(), amount: t.amount, account: t.account, category: t.category, updatedAt: now };
  state.settings.rowShortcuts = [...shortcuts(state).filter((x) => x.key !== k), sc];
  return sc;
}

export function removeShortcut(state, id) {
  state.settings.rowShortcuts = shortcuts(state).filter((x) => x.id !== id);
}

/** Your most used categories of a type in the last `days` (most used first), ids only. */
export function topCategories(state, type = 'expense', { today, n = 9, days = 90 } = {}) {
  const since = today ? addDays(today, -days) : '';
  const count = new Map();
  for (const t of state.tx || []) {
    if (t.type !== type || !t.category || t.deleted || t.date < since) continue;
    count.set(t.category, (count.get(t.category) || 0) + 1);
  }
  const live = new Set((state.settings?.categories || []).filter((c) => c.type === type && !c.archived).map((c) => c.id));
  return [...count.entries()].filter(([id]) => live.has(id)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([id]) => id);
}

/** Records like `t` (same note and type) that are still in another category; split ones are left alone. */
export function similarOthers(state, t) {
  const k = norm(t?.note);
  if (!k || !t.category || t.type === 'transfer') return [];
  return (state.tx || []).filter((x) => x.id !== t.id && x.type === t.type && !x.splits && !x.loan && norm(x.note) === k && x.category !== t.category);
}

/** Gives those records `t`'s category. Returns how many changed. */
export function sameForOthers(state, t, now = Date.now()) {
  const list = similarOthers(state, t);
  for (const x of list) { x.category = t.category; delete x.sub; delete x.catBy; x.updatedAt = now; }
  return list.length;
}

// ---------- The month at a glance (Log table) ----------
import { countsAsSpending, signed } from './catshare.js';
import { daysInMonth, addMonths } from './dates.js';
import { B } from './model.js';

/** One entry per day of `month` up to `today`: what was spent that day (refunds taken off, never below 0). */
export function dayBars(state, month, today) {
  const last = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  const end = today && today < last ? today : last;
  const by = new Map();
  for (const t of state.tx || []) {
    if (!String(t.date).startsWith(month) || !countsAsSpending(t)) continue;
    by.set(t.date, (by.get(t.date) || 0) + signed(t, B(t)));
  }
  const out = [];
  for (let d = `${month}-01`; d <= end; d = addDays(d, 1)) out.push({ date: d, spent: Math.max(0, by.get(d) || 0) });
  return out;
}

/** "By the 24th last month you had spent 6 120. Now 5 480.": spending up to the same day number. Null without last month. */
export function paceVsLast(state, today) {
  const day = Number(today.slice(8));
  const cur = today.slice(0, 7);
  const prev = addMonths(cur, -1);
  const upTo = (m) => { const max = Math.min(day, daysInMonth(m)); let s = 0; for (const t of state.tx || []) if (String(t.date).startsWith(m) && Number(t.date.slice(8)) <= max && countsAsSpending(t)) s += signed(t, B(t)); return s; };
  const last = upTo(prev);
  if (!(last > 0)) return null;
  return { day, last, now: upTo(cur) };
}

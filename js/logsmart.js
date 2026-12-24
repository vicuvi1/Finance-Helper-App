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

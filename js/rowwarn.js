// Log table: a quiet mark on a row that looks wrong (pure, tested: tests/rowwarn.test.js).
//   dupe   looks like another record of the same days (the one duplicate rule, js/dupes.js)
//   high   at least twice what you usually pay for this note (three earlier records or more)
//   nocat  "Other" with no note, or a category that no longer exists
// "It's right" stamps the record (warnOk, and notDupe for a pair) so it is not asked again.
import { findDuplicates, markNotDuplicate } from './dupes.js';
import { checkReason } from './logcheck.js';
import { B } from './model.js';

const norm = (s) => String(s ?? '').trim().toLowerCase();
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** @returns {Map<string, { kind: 'dupe'|'high'|'nocat', other?: string, usual?: number }>} for the records of `list`. */
export function rowWarnings(state, list) {
  const out = new Map();
  const ids = new Set(list.map((t) => t.id));
  for (const g of findDuplicates(state)) {
    for (const t of g.records) {
      if (!ids.has(t.id) || t.id === g.keep) continue; // the mark goes on the copy, not on the one to keep
      out.set(t.id, { kind: 'dupe', other: g.keep, group: g.records.map((r) => r.id) });
    }
  }
  const byNote = new Map();
  for (const t of state.tx || []) {
    if (t.type !== 'expense' || t.loan || t.refund || !norm(t.note)) continue;
    const k = norm(t.note);
    if (!byNote.has(k)) byNote.set(k, []);
    byNote.get(k).push(t);
  }
  for (const t of list) {
    if (out.has(t.id) || t.warnOk || t.type === 'transfer') continue;
    const why = checkReason(state, t);
    if (why === 'nocat' || why === 'blank') { out.set(t.id, { kind: 'nocat' }); continue; }
    if (t.type !== 'expense' || t.loan || t.refund) continue;
    const others = (byNote.get(norm(t.note)) || []).filter((x) => x.id !== t.id);
    if (others.length < 3) continue;
    const usual = median(others.map((x) => B(x)));
    if (usual > 0 && B(t) >= usual * 2) out.set(t.id, { kind: 'high', usual });
  }
  return out;
}

/** "It's right": this record (and its look-alikes) is not marked again. Returns how many were stamped. */
export function acceptWarning(state, id, w, now = Date.now()) {
  if (w?.kind === 'dupe') return markNotDuplicate(state, w.group || [id], now);
  const t = (state.tx || []).find((x) => x.id === id);
  if (!t || t.warnOk) return 0;
  t.warnOk = true;
  t.updatedAt = now;
  return 1;
}

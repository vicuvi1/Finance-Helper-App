// Change many records at once (pure, tested). The Log's selection bar picks the
// records; this applies one change to all of them. The caller commits once, so
// one Undo (history.js) puts every record back exactly as it was.

import { touch, category, removeTx } from './model.js';
import { canHaveSource, setTxSource, sourceById, NONE } from './incomesources.js';

// kind: 'note' ({mode, text}) | 'category' | 'date' | 'account' | 'source' (an income source id, or NONE to clear it; Earned records only). `rateFor(cur)` gives a rate when a
// record moves to an account in another currency. Transfers are skipped for
// category and account changes. Returns { changed, skipped }.
export function applyBulk(state, ids, kind, value, { rateFor = () => null, now = Date.now() } = {}) {
  const set = new Set(ids);
  let changed = 0;
  let skipped = 0;
  if (kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { changed, skipped };
  for (const t of state.tx) {
    if (!set.has(t.id)) continue;
    if (kind === 'note') {
      // value = { mode: 'set' | 'add' | 'clear', text }: any record type, #tags in the text work as usual.
      const next = noteAfter(t.note, value);
      if (next == null || next === (t.note || '')) continue;
      if (next) t.note = next; else delete t.note;
      touch(t, now);
      changed++;
      continue;
    }
    if (kind === 'source') {
      if (value !== NONE && !sourceById(state, value)) return { changed, skipped };
      if (!canHaveSource(t)) { skipped++; continue; }
      if (setTxSource(t, value === NONE ? null : value, now)) changed++;
      continue;
    }
    if (kind === 'date') t.date = value;
    else if (kind === 'income' || kind === 'spending') {
      // "Count as income / spending": yes puts the record back in the totals, no leaves it out.
      const type = kind === 'income' ? 'income' : 'expense';
      if (t.type !== type || t.loan || t.reconcile || t.refund) { skipped++; continue; }
      const field = kind === 'income' ? 'notIncome' : 'notSpending';
      if (value === 'no') { if (t[field]) continue; t[field] = true; } else { if (!t[field]) continue; delete t[field]; }
    } else if (t.type === 'transfer') { skipped++; continue; }
    else if (kind === 'category') {
      // A split record keeps its lines' categories (open it to change them).
      if (category(state, value)?.type !== t.type || t.splits) { skipped++; continue; }
      t.category = value;
    } else if (kind === 'account') {
      if (!moveToAccount(state, t, value, { rateFor })) { skipped++; continue; }
    } else continue;
    touch(t, now);
    changed++;
  }
  return { changed, skipped };
}

/**
 * Puts one income or spending record on another account. An account in another currency
 * gets the record converted into its own currency (balances add `amount` as the account's
 * money): the value in the main currency stays what it was, the amount as it was typed is
 * kept in `orig` (as on the record sheet), and one typed in the new account's currency goes
 * back to exactly that. `rateFor(cur)` = the main-currency price of one unit of `cur`.
 * Returns false (nothing changed) when no rate is known or the account doesn't exist.
 */
export function moveToAccount(state, t, accountId, { rateFor = () => null } = {}) {
  const acc = state.settings.accounts.find((a) => a.id === accountId);
  if (!acc || !t || t.type === 'transfer') return false;
  const base = state.settings.currency;
  const cur = acc.currency || base;
  const from = t.currency || base;
  if (from === cur) { t.account = accountId; return true; }
  const value = Number.isInteger(t.base) ? t.base : from === base ? t.amount : t.rate > 0 ? Math.round(t.amount * t.rate) : null;
  if (value == null) return false;
  let amount;
  let rate;
  if (t.orig?.currency === cur && Number.isInteger(t.orig.amount)) {
    amount = t.orig.amount;
    rate = cur === base ? 1 : amount ? value / amount : null;
    delete t.orig;
  } else {
    rate = cur === base ? 1 : rateFor(cur);
    if (!(rate > 0)) return false;
    amount = cur === base ? value : Math.round(value / rate);
    if (!t.orig) t.orig = { amount: t.amount, currency: from, rate: t.amount ? Math.round((amount / t.amount) * 10000) / 10000 : 1 };
  }
  t.account = accountId;
  t.amount = amount;
  t.currency = cur;
  t.rate = rate > 0 ? Math.round(rate * 10000) / 10000 : 1;
  t.base = cur === base ? amount : value;
  return true;
}

// A record's note after a bulk note change, or null for a bad change.
export function noteAfter(note, value) {
  const cur = String(note || '');
  const text = String(value?.text || '').trim().slice(0, 500);
  if (value?.mode === 'clear') return '';
  if (!text) return null;
  if (value?.mode === 'add') return cur.includes(text) ? cur : (cur ? `${cur} ${text}` : text);
  if (value?.mode === 'set') return text;
  return null;
}

// How many of the selected records a change would touch (for the confirm text).
export function countApplicable(state, ids, kind, value) {
  const set = new Set(ids);
  if (kind === 'note') return state.tx.filter((t) => set.has(t.id) && noteAfter(t.note, value) != null && noteAfter(t.note, value) !== (t.note || '')).length;
  if (kind === 'source') {
    return state.tx.filter((t) => set.has(t.id) && canHaveSource(t) && (value === NONE ? !!t.incomeSource : t.incomeSource !== value)).length;
  }
  if (kind === 'income' || kind === 'spending') {
    const type = kind === 'income' ? 'income' : 'expense';
    const field = kind === 'income' ? 'notIncome' : 'notSpending';
    return state.tx.filter((t) => set.has(t.id) && t.type === type && !t.loan && !t.reconcile && !t.refund && (value === 'no' ? !t[field] : !!t[field])).length;
  }
  return state.tx.filter((t) => set.has(t.id) && (kind === 'date' || (t.type !== 'transfer' && (kind !== 'category' || (category(state, value)?.type === t.type && !t.splits))))).length;
}

export function deleteMany(state, ids, now = Date.now()) {
  let n = 0;
  for (const id of ids) if (state.tx.some((t) => t.id === id)) { removeTx(state, id, now); n++; }
  return n;
}

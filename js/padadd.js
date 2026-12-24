// The phone's number pad (pure, tests/padadd.test.js): what it offers and the record it makes.
// Used by the app on a phone (js/screens/padadd.js) and by the Android pad behind the widget's + and
// the quick settings tile (api/capture.mjs q=pad and op 'add', android/…/QuickAddActivity.java).
//   pressKey(text, key)   the amount as typed on the pad: "120+45,5" (android/…/Pad.java does the same)
//   padChoices(state)     your most used categories, your accounts, the things you log again and again
//   padRecord(state, …)   the record; the money rules are Quick add's (js/quickadd.js)

import * as M from './model.js';
import { evalAmount } from './money.js';
import { addDays, isValidISO } from './dates.js';
import { parseQuick } from './quickadd.js';

export const PAD_KEYS = ['1', '2', '3', 'del', '4', '5', '6', '+', '7', '8', '9', ',', '0', '00'];
const MAX_WHOLE = 8; // digits before the comma

/** The amount text after a key: digits, '00', ',', '+', 'del', 'clear'. What makes no sense changes nothing. */
export function pressKey(text, key) {
  const t = String(text || '');
  if (key === 'clear') return '';
  if (key === 'del') return t.slice(0, -1);
  const last = t.slice(t.lastIndexOf('+') + 1); // the number being typed
  if (key === '+') return !t || t.endsWith('+') ? t : t.endsWith(',') ? `${t.slice(0, -1)}+` : `${t}+`;
  if (key === ',') return last.includes(',') ? t : `${t}${last ? '' : '0'},`;
  if (!/^\d{1,2}$/.test(key)) return t;
  let out = t;
  for (const d of key) {
    const n = out.slice(out.lastIndexOf('+') + 1);
    const [whole, cents] = n.split(',');
    if (cents !== undefined) { if (cents.length < 2) out += d; continue; }
    if (n === '0') { out = out.slice(0, -1) + d; continue; } // "0" then "5" is 5
    if (n === '' && key === '00') return out;
    if (whole.length < MAX_WHOLE) out += d;
  }
  return out;
}

/** Its value in bani (0 while there is none). */
export const padValue = (text) => evalAmount(String(text || '').replace(/[+,]+$/, '')) || 0;

/** Your categories of a type, the most used of the last 90 days first (the order stays put from day to day). */
function categoriesFor(state, today, type) {
  const since = addDays(today, -90);
  const used = {};
  for (const t of state.tx || []) if (t.type === type && t.date >= since && !t.loan) used[t.category] = (used[t.category] || 0) + 1;
  return (state.settings.categories || []).filter((c) => (c.type || 'expense') === type && !c.archived)
    .map((c, i) => ({ c, i })).sort((a, b) => (used[b.c.id] || 0) - (used[a.c.id] || 0) || a.i - b.i)
    // `account`: where this category is usually paid from, so the card follows the category.
    .map(({ c }) => ({ id: c.id, name: c.name, emoji: c.emoji || '', account: M.defaultAccount(state, type, c.id) || '' }));
}

/** What the pad offers: { expense, income: {categories, account}, accounts, repeats }. */
export function padChoices(state, today) {
  const base = state.settings.currency || 'MDL';
  const accounts = M.activeAccounts(state).filter((a) => a.kind !== 'crypto').map((a) => ({ id: a.id, name: a.name, currency: a.currency || base }));
  const cat = (id) => (state.settings.categories || []).find((c) => c.id === id);
  const side = (type) => ({ categories: categoriesFor(state, today, type), account: M.defaultAccount(state, type) || '' });
  return {
    currency: base,
    expense: side('expense'),
    income: side('income'),
    accounts,
    repeats: M.quickPicks(state, today, 12)
      .filter((p) => (p.type === 'expense' || p.type === 'income') && p.amount > 0 && accounts.some((a) => a.id === p.account))
      .map((p) => ({ type: p.type, amount: p.amount, currency: p.currency || base, category: p.category || '', account: p.account, note: p.note || '', name: p.note || cat(p.category)?.name || 'Other', emoji: cat(p.category)?.emoji || '' })),
  };
}

/**
 * The record for what was typed or tapped: { ok, tx } or { ok: false, why }. `amount` in bani of
 * `currency` (the account's unless given); `back`: how many days ago (0 to 60); nothing picked is
 * read from the note, else Other.
 */
export function padRecord(state, input = {}, { today, now = Date.now(), id = M.uid(), source = null } = {}) {
  const amount = Math.round(Number(input.amount));
  if (!(amount > 0) || amount > 1e12) return { ok: false, why: 'Type an amount first.' };
  const income = input.type === 'income';
  const acc = M.activeAccounts(state).find((a) => a.id === input.account);
  const back = Math.min(60, Math.max(0, Math.round(Number(input.back)) || 0));
  const day = isValidISO(input.date) ? input.date : addDays(today, -back);
  const cur = /^[A-Z]{3,5}$/.test(String(input.currency || '')) ? input.currency : acc?.currency || null;
  const r = parseQuick(state, `${income ? '+' : ''}${(amount / 100).toFixed(2)}`, {
    today: day, catOverride: input.category || null, accountId: acc?.id || null, currency: cur, note: String(input.note || '').trim().slice(0, 80),
  });
  if (!r.ok) return { ok: false, why: r.missing || 'Not saved.' };
  return { ok: true, tx: { id, createdAt: now, updatedAt: now, ...r.tx, ...(source ? { source } : {}) } };
}

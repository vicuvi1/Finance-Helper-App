// Data doctor: records whose numbers can't be right, each with a one-tap fix. Shown in To check
// (js/inbox.js, group "Numbers to fix") and as a reason in Log → To check (js/logcheck.js).
// Pure and tested (tests/doctor.test.js). Every fix is a normal edit (Undo, Change history, sync).
//   noaccount    its account no longer exists: left out of every balance but still counted as
//                spending. Fix: move it to an account (converted if that one's currency differs).
//   currency     in another currency than its account (balances add the amount as the account's
//                money). Fix: convert it into the account's currency at that day's rate.
//   fxtransfer   a move between accounts in different currencies without the amount that arrived
//                (the receiving account gets the same number in its own money). Fix: fill it in
//                at that day's rate.
//   selftransfer a move from an account to itself. Fix: delete it.
//   onetoone     another currency counted 1:1 in the main one (10 EUR as 10 MDL, js/reprice.js).
//                Fix: price it at that day's rate.
//   future       dated more than 60 days ahead and not from a repeating rule: a typo in the year?
//                Fix: open it, or "It's right" (`doctorOk`).
// Plus one item about the exchange rates themselves when they are stale and you use another
// currency (rateItem): "Rates are N days old: refresh".

import { activeAccounts, removeTx, touch } from './model.js';
import { addDays } from './dates.js';
import { rateOnDay } from './fx.js';
import { countedOneToOne, repriceRows, applyReprice } from './reprice.js';
import { moveToAccount } from './bulk.js';
import { rateStatus } from './ratedate.js';

export const FUTURE_DAYS = 60;
export const KINDS = ['noaccount', 'currency', 'fxtransfer', 'selftransfer', 'onetoone', 'future'];
export const KIND_TITLE = {
  noaccount: 'Its account no longer exists',
  currency: 'Another currency than its account',
  fxtransfer: 'Move between currencies without the amount that arrived',
  selftransfer: 'Moved from an account to itself',
  onetoone: 'Counted 1:1 in your main currency',
  future: `Dated more than ${FUTURE_DAYS} days ahead`,
};

const accMap = (state) => new Map((state.settings?.accounts || []).map((a) => [a.id, a]));
const curOf = (state, a) => a?.currency || state.settings?.currency || 'MDL';
const okd = (t, kind) => Array.isArray(t.doctorOk) && t.doctorOk.includes(kind);

/** What is wrong with one record: a list of kinds (most serious first), [] when nothing. */
export function recordIssues(state, t, today = null, accs = accMap(state)) {
  if (!t || !t.date) return [];
  const base = state.settings?.currency || 'MDL';
  const out = [];
  if (t.type === 'transfer') {
    const from = accs.get(t.from);
    const to = accs.get(t.to);
    if ((t.from && !from) || (t.to && !to)) out.push('noaccount');
    if (t.from && t.from === t.to) out.push('selftransfer');
    else if (from && to && curOf(state, from) !== curOf(state, to) && !Number.isInteger(t.toAmount)) out.push('fxtransfer');
  } else if (t.type === 'income' || t.type === 'expense') {
    const acc = accs.get(t.account);
    if (!acc) out.push('noaccount');
    else if ((t.currency || base) !== curOf(state, acc)) out.push('currency');
    if (countedOneToOne(t, base)) out.push('onetoone');
  }
  if (today && t.date > addDays(today, FUTURE_DAYS) && !t.recurring && !t.planned && !okd(t, 'future')) out.push('future');
  return out;
}

/** The account a record without one would go to: an active one in its currency, else the first. */
export function suggestAccount(state, t) {
  const accs = activeAccounts(state).filter((a) => a.kind !== 'crypto');
  const cur = t.currency || state.settings.currency;
  return (accs.find((a) => curOf(state, a) === cur) || accs[0])?.id || null;
}

/** Stale rates while you use another currency: { days, date } or null. */
export function rateItem(state, today) {
  const base = state.settings?.currency || 'MDL';
  const st = rateStatus(state.rates, today);
  if (!st.stale) return null;
  const from = addDays(today, -30);
  const foreign = activeAccounts(state).some((a) => curOf(state, a) !== base && a.kind !== 'crypto')
    || (state.tx || []).some((t) => t.date >= from && t.date <= today && t.currency && t.currency !== base);
  return foreign ? { days: st.days, date: st.date } : null;
}

/** Every record with something wrong: [{ tx, kind, kinds }], newest first, one entry per record. */
export function doctorIssues(state, today) {
  if (!state || state._sealed) return [];
  const accs = accMap(state);
  const out = [];
  for (const t of state.tx || []) {
    const kinds = recordIssues(state, t, today, accs);
    if (kinds.length) out.push({ tx: t, kind: kinds[0], kinds });
  }
  return out.sort((a, b) => (b.tx.date || '').localeCompare(a.tx.date || ''));
}

/** The rate of `cur` in the main currency on a record's day, rounded like the app's rates. */
const dayRate = (state, cur, date) => {
  const r = rateOnDay(state, cur, date);
  return r > 0 ? Math.round(r * 10000) / 10000 : null;
};

/** The amount a move between currencies delivers, at that day's rates (null without a rate). */
export function arrivedAmount(state, t) {
  const accs = accMap(state);
  const fromCur = t.currency || curOf(state, accs.get(t.from));
  const toCur = curOf(state, accs.get(t.to));
  const a = dayRate(state, fromCur, t.date);
  const b = dayRate(state, toCur, t.date);
  return a && b ? Math.round((t.amount * a) / b) : null;
}

/**
 * Applies a fix. `action`: 'move' (noaccount; patch.account), 'convert' (currency), 'arrive'
 * (fxtransfer), 'delete' (selftransfer), 'reprice' (onetoone), 'okay' (future). Returns
 * { ok, tx?, removed?, text }.
 */
export function applyFix(state, txId, kind, action, { patch = {}, now = Date.now() } = {}) {
  const no = (text = '') => ({ ok: false, text });
  const t = (state.tx || []).find((x) => x.id === txId);
  if (!t) return no();
  const rateFor = (c) => dayRate(state, c, t.date);
  if (kind === 'noaccount' && action === 'move') {
    const target = patch.account || suggestAccount(state, t);
    const accs = accMap(state);
    if (!accs.has(target)) return no('Pick an account');
    if (t.type === 'transfer') {
      const from = accs.has(t.from) ? t.from : target;
      const to = accs.has(t.to) ? t.to : target;
      if (from === to) return no('That would move money to the same account');
      t.from = from;
      t.to = to;
    } else if (!moveToAccount(state, t, target, { rateFor })) return no('No exchange rate for that account yet (Accounts → Rates)');
    touch(t, now);
    return { ok: true, tx: t, text: 'Moved: it counts in that balance again' };
  }
  if (kind === 'currency' && action === 'convert') {
    // A record also counted 1:1 is priced first, so its value isn't converted from a wrong number.
    if (countedOneToOne(t, state.settings.currency)) {
      const r = rateFor(t.currency);
      if (!r) return no(`No ${t.currency} rate for that day yet (Accounts → Rates)`);
      t.rate = r;
      t.base = Math.round(t.amount * r);
    }
    if (!moveToAccount(state, t, t.account, { rateFor })) return no('No exchange rate for that day yet (Accounts → Rates)');
    touch(t, now);
    return { ok: true, tx: t, text: 'Converted into the account\'s currency' };
  }
  if (kind === 'fxtransfer' && action === 'arrive') {
    const v = arrivedAmount(state, t);
    if (!(v > 0)) return no('No exchange rate for that day yet (Accounts → Rates)');
    t.toAmount = v;
    touch(t, now);
    return { ok: true, tx: t, text: 'Filled in what arrived' };
  }
  if (kind === 'selftransfer' && action === 'delete') {
    const r = removeTx(state, t.id, now);
    return { ok: !!r, removed: r ? [r] : [], text: 'Deleted' };
  }
  if (kind === 'onetoone' && action === 'reprice') {
    const rows = repriceRows(state).filter((r) => r.id === t.id);
    if (!rows.length) return no(`No ${t.currency} rate for that day yet (Accounts → Rates)`);
    return applyReprice(state, rows, now) ? { ok: true, tx: t, text: 'Priced at that day\'s rate' } : no();
  }
  if (kind === 'future' && action === 'okay') {
    t.doctorOk = [...new Set([...(t.doctorOk || []), 'future'])];
    touch(t, now);
    return { ok: true, tx: t, text: 'Kept as it is' };
  }
  return no();
}

/** The fix button for a kind: { id, label } (the record can always be opened with Edit too). */
export function fixAction(state, item) {
  const t = item.tx;
  if (item.kind === 'noaccount') return { id: 'move', label: 'Move it' };
  if (item.kind === 'currency') return { id: 'convert', label: `Convert to ${curOf(state, accMap(state).get(t.account))}` };
  if (item.kind === 'fxtransfer') return { id: 'arrive', label: 'Fill in at that day\'s rate' };
  if (item.kind === 'selftransfer') return { id: 'delete', label: 'Delete it' };
  if (item.kind === 'onetoone') return { id: 'reprice', label: 'Price it at that day\'s rate' };
  if (item.kind === 'future') return { id: 'okay', label: 'It\'s right' };
  return null;
}

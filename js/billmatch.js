// Bills logged any way, linked to their monthly rule (pure, tested: tests/billmatch.test.js).
// The rent typed by hand, sent from the phone or the bot, or brought in from a statement is
// the same payment as the rule's date: once linked (`tx.recurring` = rule id, `tx.recurDate` =
// the rule's date), recurring.js paidIds counts that date as paid, so Safe to spend, the
// forecast and the calendar never count it a second time.
//   billMatches(state, today)  every record that looks like a rule date, with `sure` when the
//                              match is certain (same account, the exact amount, a similar
//                              category or note, the only record near the only free date).
//   autoLink(state, today)     links the sure ones (a normal edit: touch, Undo, sync).
//   linkBill / declineBill     "Is this your Rent for May?" Yes / No in To check.

import { addDays, daysBetween, monthKey } from './dates.js';
import { occurrences, paidIds, recId, dueItems, markDone } from './recurring.js';
import { touch } from './model.js';

export const NEAR_DAYS = 5;
export const LOOK_BACK = 60;
export const AMOUNT_SLACK = 0.1; // within 10% for bills whose amount moves (utilities)

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9а-я ]+/g, ' ').replace(/\s+/g, ' ').trim();
// Words every bank line has: they say nothing about which bill it is.
const COMMON = new Set(['plata', 'payment', 'card', 'transfer', 'pentru', 'from', 'the', 'and', 'srl', 'made', 'оплата', 'платеж', 'mdl', 'pos', 'achitare']);
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length >= 3 && !COMMON.has(w)));

/** Do two notes share a word (3 letters or more), or does one contain the other? */
export function notesAlike(a, b) {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if ((x.includes(y) && words(y).size) || (y.includes(x) && words(x).size)) return true;
  const wy = words(y);
  return [...words(x)].some((w) => wy.has(w));
}

// Records that can be a bill payment: income or expense, not made by a rule, not a correction.
const candidate = (t) => t && (t.type === 'expense' || t.type === 'income') && !t.recurring && !t.loan
  && !t.adjustment && !t.checkup && !t.reconcile && !t.cashCount && !t.cashCheck && !t.splitOf && t.amount > 0;

/** How well a record fits a rule: null when it can't be that rule, else { exact, account, alike }. */
export function fit(state, rule, t) {
  if (!rule || rule.paused || rule.type !== t.type) return null;
  if ((t.billNo || []).includes(rule.id)) return null; // you said "No" once
  if ((rule.currency || state.settings.currency) !== (t.currency || state.settings.currency)) return null;
  const fallback = state.settings?.capture?.account || null;
  const sameAcc = !rule.account || t.account === rule.account;
  if (!sameAcc && !(fallback && t.account === fallback)) return null;
  const exact = t.amount === rule.amount;
  if (!exact && Math.abs(t.amount - rule.amount) > rule.amount * AMOUNT_SLACK) return null;
  const alike = (!!rule.category && t.category === rule.category) || notesAlike(t.note, rule.note);
  if (!alike && !exact) return null; // a similar amount alone is a guess too far
  return { exact, account: sameAcc, alike };
}

/**
 * Records of the last LOOK_BACK days (and up to NEAR_DAYS ahead) that look like a free date of
 * a monthly rule. [{ tx, rule, date, sure }], newest first; each record and each rule date once.
 */
export function billMatches(state, today, { days = NEAR_DAYS } = {}) {
  const rules = (state.recurring || []).filter((r) => !r.paused && (r.type === 'expense' || r.type === 'income'));
  if (!rules.length) return [];
  const have = paidIds(state);
  const from = addDays(today, -LOOK_BACK);
  const list = (state.tx || []).filter((t) => candidate(t) && t.date >= from && t.date <= addDays(today, days));
  const pairs = [];
  for (const t of list) {
    for (const rule of rules) {
      const f = fit(state, rule, t);
      if (!f) continue;
      for (const date of occurrences(rule, addDays(t.date, -days), addDays(t.date, days), 4)) {
        if (have.has(recId(rule, date))) continue;
        if (rule.lastDone && date <= rule.lastDone) continue; // logged or skipped already
        pairs.push({ tx: t, rule, date, f, gap: Math.abs(daysBetween(t.date, date)) });
      }
    }
  }
  // Best pairs first: exact amount, same account, alike, closest date.
  const score = (p) => (p.f.exact ? 4 : 0) + (p.f.account ? 2 : 0) + (p.f.alike ? 1 : 0);
  pairs.sort((a, b) => score(b) - score(a) || a.gap - b.gap || b.tx.date.localeCompare(a.tx.date));
  const byTx = new Map();
  const byDate = new Map();
  for (const p of pairs) {
    byTx.set(p.tx.id, (byTx.get(p.tx.id) || 0) + 1);
    const k = recId(p.rule, p.date);
    byDate.set(k, (byDate.get(k) || 0) + 1);
  }
  const usedTx = new Set();
  const usedDate = new Set();
  const out = [];
  for (const p of pairs) {
    const k = recId(p.rule, p.date);
    if (usedTx.has(p.tx.id) || usedDate.has(k)) continue;
    usedTx.add(p.tx.id);
    usedDate.add(k);
    const sure = p.f.exact && p.f.account && p.f.alike && byTx.get(p.tx.id) === 1 && byDate.get(k) === 1;
    out.push({ tx: p.tx, rule: p.rule, date: p.date, sure });
  }
  return out.sort((a, b) => b.tx.date.localeCompare(a.tx.date));
}

/**
 * Links a record to one date of a rule. The rule's "done up to" moves on only when no earlier
 * date is still open (an unpaid April stays due when May's rent is linked).
 */
export function linkBill(state, txId, ruleId, date, now = Date.now()) {
  const t = (state.tx || []).find((x) => x.id === txId);
  const rule = (state.recurring || []).find((r) => r.id === ruleId);
  if (!t || !rule || t.recurring) return null;
  t.recurring = rule.id;
  t.recurDate = date;
  touch(t, now);
  const earlier = dueItems({ ...state, recurring: [rule] }, addDays(date, -1));
  if (!earlier.length) markDone(rule, date, now);
  return t;
}

/** "No, it isn't": this record is never offered for that rule again. */
export function declineBill(state, txId, ruleId, now = Date.now()) {
  const t = (state.tx || []).find((x) => x.id === txId);
  if (!t) return null;
  t.billNo = [...new Set([...(t.billNo || []), ruleId])];
  touch(t, now);
  return t;
}

/** Links every sure match. Returns the linked records. */
export function autoLink(state, today, now = Date.now()) {
  if (!state || state._sealed) return [];
  const out = [];
  for (const m of billMatches(state, today)) if (m.sure && linkBill(state, m.tx.id, m.rule.id, m.date, now)) out.push(m.tx);
  return out;
}

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "Is this your Rent for May?" */
export const billQuestion = (m) => `Is this your ${m.rule.note || (m.rule.type === 'income' ? 'regular income' : 'monthly bill')} for ${MONTH[Number(monthKey(m.date).slice(5, 7)) - 1]}?`;

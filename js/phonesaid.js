// What the Android app's notifications say and do after a payment (pure, tests/phonesaid.test.js;
// api/capture.mjs calls it, android/…/Saved.java and Alerts.java show it).
//   savedNote(state, tx, today)   "✅ 120 MDL · Linella" / "Food · 295 MDL left today", a budget
//                                 this payment just took to 80% or over, and what "Change" offers
//   payBill(state, …)             "Paid" under a bill: the same record Plan's "Log" makes; a payment
//                                 already in your records is linked instead of added a second time
//   undoSaved / changeSaved       only records that came from the phone, in the last days: the
//                                 phone's link can't touch anything else
// The functions change the state they are given; the caller saves it.

import { formatMoney } from './money.js';
import { addDays, monthKey } from './dates.js';
import { activeAccounts, budgetAlert, knownRates, removeTx, touch } from './model.js';
import { safeToSpend, safeLine, limitStatus, isEveryday } from './safespend.js';
import { warningsOn } from './budgetwarn.js';
import { convert, rateToBase } from './fx.js';
import { dueItems, effective, isPaid, markDone, occurrences, overrideOf, recId } from './recurring.js';
import { billMatches, linkBill } from './billmatch.js';
import { ruleTx } from './ruletx.js';
import { choicesFor } from './phonepay.js';

export const EDIT_DAYS = 7; // how long Undo and Change work from the phone
const DAY = 86400000;
const plain = (s) => String(s || '').replace(/<[^>]+>/g, '');

/** The budget (category, subcategory or monthly limit) this payment took over 80% or 100%: { id, level, text } or null. */
export function crossed(state, tx, today) {
  if (tx.type !== 'expense' || monthKey(tx.date) !== monthKey(today) || !warningsOn(state)) return null;
  const key = monthKey(today);
  const b = budgetAlert(state, tx);
  if (b) {
    // The same id as the hourly alert (js/phonealerts.js), so the phone doesn't say it twice.
    const cat = state.settings.categories.find((c) => c.id === tx.category);
    const own = cat && (b.text.startsWith(`${cat.name} is over`) || b.text.startsWith(`${cat.name}: `));
    return { id: `budget:${own ? cat.id : tx.sub}:${key}:${b.level === 'over' ? 'over' : '80'}`, ...b };
  }
  const l = isEveryday(state, tx) ? limitStatus(state, today) : null;
  if (!l) return null;
  const before = l.spent - (tx.base ?? tx.amount);
  const fmt = (c) => formatMoney(c, state.settings.currency, { reveal: true });
  if (before <= l.amount && l.spent > l.amount) return { id: `limit:${key}:over`, level: 'over', text: `Over your ${fmt(l.amount)} limit for the month, by ${fmt(-l.left)}.` };
  if (before < l.amount * 0.8 && l.spent >= l.amount * 0.8) return { id: `limit:${key}:80`, level: 'near', text: `${Math.round(l.ratio * 100)}% of your monthly limit used. ${fmt(l.left)} left for ${l.daysLeft} day${l.daysLeft === 1 ? '' : 's'}.` };
  return null;
}

/** "295 MDL left today", or the whole Safe to spend line when there is nothing left. */
function leftToday(state, today) {
  const fmt = (c) => formatMoney(c, state.settings.currency || 'MDL', { reveal: true });
  try {
    const s = safeToSpend(state, today);
    return s.pool > 0 && s.leftToday >= 0 && !(s.limit && s.limit.left <= 0) ? `${fmt(s.leftToday)} left today` : plain(safeLine(state, today, fmt));
  } catch { return ''; }
}

export function savedNote(state, tx, today) {
  const nameOf = (id) => (state.settings.accounts || []).find((a) => a.id === id)?.name || '';
  const cat = (state.settings.categories || []).find((c) => c.id === tx.category);
  const amount = `${tx.type === 'income' ? '+' : ''}${formatMoney(tx.amount, tx.currency, { reveal: true })}`;
  const move = tx.type === 'transfer';
  const what = move ? `${nameOf(tx.from)} → ${nameOf(tx.to)}` : cat ? `${cat.emoji ? `${cat.emoji} ` : ''}${cat.name}` : 'Other';
  const left = leftToday(state, today);
  const pick = move ? { categories: [], accounts: [] } : choicesFor(state, tx);
  return {
    id: tx.id,
    title: `✅ ${amount} · ${tx.note || what}`,
    body: [what, left].filter(Boolean).join(' · '),
    big: [[what, move ? '' : nameOf(tx.account)].filter(Boolean).join(' · '), left].filter(Boolean).join('\n'),
    warn: crossed(state, tx, today),
    undo: true,
    change: !move,
    kind: tx.type, amount: tx.amount, currency: tx.currency, note: tx.note || '', category: tx.category || '', account: tx.account || '', ...pick,
  };
}

// ---------- Undo and Change ----------

/** A record the phone may still take back or change: it made it (payment, quick add, bill paid), at most EDIT_DAYS ago. */
export function fromPhone(state, id, now = Date.now()) {
  const t = (state.tx || []).find((x) => x.id === id);
  if (!t || now - (t.createdAt || 0) > EDIT_DAYS * DAY) return null;
  return /^(ph|qa)-/.test(t.id) || t.source === 'phone-bill' ? t : null;
}

export function undoSaved(state, id, now = Date.now()) {
  const t = fromPhone(state, id, now);
  if (!t) return { ok: false, text: state.deleted?.[id] ? 'Already removed.' : 'Not removed: open the app to change this one.' };
  removeTx(state, id, now);
  // A bill marked paid by mistake is due again.
  const rule = t.source === 'phone-bill' ? (state.recurring || []).find((r) => r.id === t.recurring) : null;
  if (rule) {
    const o = overrideOf(rule, t.recurDate);
    if (o?.done) {
      const { done, ...rest } = o;
      rule.overrides = { ...rule.overrides, [t.recurDate]: rest };
      if (!Object.keys(rest).length) delete rule.overrides[t.recurDate];
      touch(rule, now);
    } else if (rule.lastDone === t.recurDate) {
      if (t.doneBefore) rule.lastDone = t.doneBefore; else delete rule.lastDone;
      touch(rule, now);
    }
  }
  return { ok: true, tx: t, text: `↩️ Removed: ${formatMoney(t.amount, t.currency, { reveal: true })} · ${t.note || ''}` };
}

/** Another category, card, amount or note, picked on the phone. */
export function changeSaved(state, id, input = {}, now = Date.now()) {
  const t = fromPhone(state, id, now);
  if (!t || t.type === 'transfer') return { ok: false, text: state.deleted?.[id] ? 'That record was removed.' : 'Not changed: open the app to change this one.' };
  const base = state.settings.currency;
  const next = { ...t };
  const cat = (state.settings.categories || []).find((c) => c.id === input.category && (c.type || 'expense') === t.type);
  if (cat && cat.id !== t.category) { next.category = cat.id; next.catBy = 'you'; delete next.sub; }
  const note = String(input.note || '').trim().slice(0, 80);
  if (note) next.note = note;
  const typed = Math.round(Number(input.amount_set));
  if (typed > 0 && typed !== t.amount) { next.amount = typed; delete next.orig; }
  const acc = activeAccounts(state).find((a) => a.id === input.account && a.id !== t.account);
  if (acc) {
    const cur = acc.currency || base;
    if (cur !== t.currency) {
      const rates = knownRates(state);
      const same = next.orig?.currency === cur;
      const amount = same ? next.orig.amount : convert(next.amount, t.currency, cur, rates);
      const rate = rateToBase({ ...state, rates }, cur);
      if (!(amount > 0) || !(rate > 0)) return { ok: false, text: `Not changed: no exchange rate for ${acc.name} yet.` };
      if (same) delete next.orig;
      else if (!next.orig) next.orig = { amount: next.amount, currency: t.currency, rate: Math.round((amount / next.amount) * 10000) / 10000 };
      Object.assign(next, { amount, currency: cur, rate });
    }
    next.account = acc.id;
  }
  next.base = Math.round(next.amount * (next.rate || 1));
  delete next.review; // you looked at it
  next.confirmedAt = now;
  touch(next, now);
  state.tx[state.tx.indexOf(t)] = next;
  return { ok: true, tx: next };
}

// ---------- Paid ----------

/** Can "Paid" save this date from here (a real rule, an exchange rate when it needs one)? */
export function canPay(state, rule, date) {
  if (!rule || !(state.recurring || []).includes(rule) || (rule.type !== 'expense' && rule.type !== 'income')) return false;
  return !!ruleTx(state, rule, date, 'x', { rates: knownRates(state) });
}

/**
 * "Paid" (or "It arrived") under a bill, for one date of its rule. { ok, tx, linked } or { ok: false, text }.
 * `day` = the day you tapped: a bill paid ahead is on that day, not in the future.
 */
export function payBill(state, ruleId, date, { now = Date.now(), today, day = today } = {}) {
  const rule = (state.recurring || []).find((r) => r.id === ruleId && !r.paused);
  if (!rule || !/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || !occurrences(rule, date, date, 1).length) return { ok: false, text: 'That bill is no longer in your plan.' };
  if (isPaid(state, rule, date) || (rule.lastDone && date <= rule.lastDone)) return { ok: false, text: `${rule.note || 'This bill'} is already marked as paid.` };
  const found = billMatches({ ...state, recurring: [rule] }, today).find((m) => m.date === date && (m.sure || m.tx.amount === (effective(rule, date)?.amount ?? rule.amount)));
  if (found) return { ok: true, linked: true, tx: linkBill(state, found.tx.id, rule.id, date, now) };
  const id = recId(rule, date);
  const tx = ruleTx(state, rule, date, id, { now, rates: knownRates(state) });
  if (!tx) return { ok: false, text: 'No exchange rate yet: log this one in the app.' };
  Object.assign(tx, { recurDate: date, source: 'phone-bill' }, rule.lastDone ? { doneBefore: rule.lastDone } : {});
  if (day && tx.date > day) tx.date = day;
  // Taken back before and paid again: newer than that deletion on every device.
  if (state.deleted?.[id]) { tx.updatedAt = Math.max(now, state.deleted[id]) + 1; delete state.deleted[id]; }
  // An earlier date still open stays open (js/billmatch.js linkBill does the same).
  const earlier = dueItems({ ...state, recurring: [rule] }, addDays(date, -1)).length;
  state.tx.push(tx);
  if (!earlier) markDone(rule, date, now);
  return { ok: true, tx };
}

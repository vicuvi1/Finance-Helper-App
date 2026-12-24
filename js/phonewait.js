// Payments the Android app caught and you haven't answered yet ("save it?" swiped away, or never
// tapped). They are on the phone, not in your records: To check lists them first, with Save and
// Ignore. The phone hands them over through window.FHAndroid.waiting(). Pure and tested
// (tests/phonewait.test.js); js/screens/tocheck.js draws them.

import { paymentPreview, paymentRecord } from './phonepay.js';
import { toISO } from './dates.js';

const dayOf = (ms) => toISO(new Date(ms));

/** What the phone gave (JSON text) → [{id, text, at}], newest first. Anything odd is left out. */
export function readWaiting(json) {
  let list = [];
  try { list = JSON.parse(json || '[]'); } catch { return []; }
  return (Array.isArray(list) ? list : []).filter((x) => x && x.id && typeof x.text === 'string')
    .map((x) => ({ id: String(x.id), text: x.text.slice(0, 1500), at: Number(x.at) || 0 }))
    .sort((a, b) => b.at - a.at);
}

/** Each waiting payment with what it would be saved as: {…, p} (js/phonepay.js) or {…, why}. */
export function waitingRows(state, list, { now = Date.now(), today }) {
  return list.map((x) => {
    const p = paymentPreview(state, { text: x.text, at: x.at }, { now, today, dayOf });
    return p.ok ? { ...x, date: p.tx.date, p } : { ...x, date: x.at ? dayOf(x.at) : today, why: p.why || 'Could not read it.' };
  });
}

/** Saves one, with the category and card you picked → {ok, tx?} or {ok: false, why}. The same payment is never added twice. */
export function saveWaiting(state, x, { category, account, now = Date.now(), today } = {}) {
  const r = paymentRecord(state, { text: x.text, at: x.at, confirm: true, category, account }, { now, today, dayOf });
  if (!r.ok) return { ok: false, already: /^Already/.test(r.why || ''), why: r.why };
  state.tx.push(r.tx);
  return { ok: true, tx: r.tx };
}

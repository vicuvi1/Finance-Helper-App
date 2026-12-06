// Money moved between your own accounts but logged as two records: spent on A and money in
// on B, the same amount (after the exchange) within a day. Each pair is a To check item
// "Make this one transfer?": Yes replaces the two with one transfer (notes kept), a normal
// edit (Undo, Change history, sync: the two go with deletion markers). Pure, tested
// (tests/movepairs.test.js).

import { addDays, daysBetween } from './dates.js';
import { B, removeTx, touch, uid } from './model.js';

export const PAIR_DAYS = 1;
export const LOOK_BACK = 60;
export const FX_SLACK = 0.02; // different currencies: the two values in MDL within 2%
export const MIN_BASE = 10000; // 100 MDL: smaller equal amounts meet by chance too often

const plain = (t) => t && (t.type === 'expense' || t.type === 'income') && t.amount > 0 && t.account && !t.recurring && !t.loan
  && !t.adjustment && !t.checkup && !t.reconcile && !t.cashCount && !t.splitOf && !t.refund && !t.notPair;

/** Do these two amounts say the same money moved? */
export function sameMoney(out, inn) {
  if ((out.currency || '') === (inn.currency || '')) return out.amount === inn.amount;
  const a = B(out);
  const b = B(inn);
  return a > 0 && b > 0 && Math.abs(a - b) <= Math.max(a, b) * FX_SLACK;
}

/** Pairs [{ out, in }] of the last LOOK_BACK days, closest first; each record in one pair at most. */
export function movePairs(state, today) {
  const from = addDays(today, -LOOK_BACK);
  const list = (state.tx || []).filter((t) => plain(t) && B(t) >= MIN_BASE && t.date >= from && t.date <= today);
  const outs = list.filter((t) => t.type === 'expense');
  const ins = list.filter((t) => t.type === 'income');
  const pairs = [];
  for (const o of outs) {
    for (const i of ins) {
      if (i.account === o.account || Math.abs(daysBetween(o.date, i.date)) > PAIR_DAYS || !sameMoney(o, i)) continue;
      pairs.push({ out: o, in: i, gap: Math.abs(daysBetween(o.date, i.date)) });
    }
  }
  pairs.sort((a, b) => a.gap - b.gap || b.out.date.localeCompare(a.out.date));
  const used = new Set();
  const outList = [];
  for (const p of pairs) {
    if (used.has(p.out.id) || used.has(p.in.id)) continue;
    used.add(p.out.id);
    used.add(p.in.id);
    outList.push({ out: p.out, in: p.in });
  }
  return outList.sort((a, b) => b.out.date.localeCompare(a.out.date));
}

const joinNotes = (a, b) => {
  const x = String(a || '').trim();
  const y = String(b || '').trim();
  if (!x || x === y) return y;
  if (!y) return x;
  return `${x} · ${y}`;
};

/** Replaces the pair with one transfer from A to B. Returns { tx, removed } or null. */
export function makeTransfer(state, outId, inId, { id = uid(), now = Date.now() } = {}) {
  const o = (state.tx || []).find((t) => t.id === outId);
  const i = (state.tx || []).find((t) => t.id === inId);
  if (!o || !i || o.type !== 'expense' || i.type !== 'income') return null;
  const tx = {
    id, createdAt: now, updatedAt: now, type: 'transfer', amount: o.amount, currency: o.currency, rate: o.rate ?? 1, base: B(o),
    date: o.date, from: o.account, to: i.account, note: joinNotes(o.note, i.note),
    ...(o.currency !== i.currency ? { toAmount: i.amount } : {}),
  };
  const removed = [removeTx(state, o.id, now), removeTx(state, i.id, now)].filter(Boolean);
  state.tx.push(tx);
  return { tx, removed };
}

/** "No, two real records": neither record is offered as half of a move again (syncs with them). */
export function keepApart(state, outId, inId, now = Date.now()) {
  let n = 0;
  for (const t of state.tx || []) if (t.id === outId || t.id === inId) { t.notPair = true; touch(t, now); n++; }
  return n;
}

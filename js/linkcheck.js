// To check's "Link and tidy" group (pure, tested: tests/linkcheck.test.js). Three kinds, each
// one tap and a normal edit (Undo, Change history, sync):
//   bill   a record that may be a monthly rule's date (js/billmatch.js): "Is this your Rent for
//          May?" Yes links it (paid, never counted twice), No never asks again for that rule.
//   move   spent on one account + the same money in on another within a day (js/movepairs.js):
//          "Make this one transfer?" Yes replaces the two with one transfer, No keeps them.
//   rise   a monthly payment that got dearer while the rule still says the old amount
//          (js/smartwarn.js priceRises): "Update to 199 MDL" or "Keep".

import { formatMoney } from './money.js';
import { account as accOf } from './model.js';
import { billMatches, billQuestion, linkBill, declineBill } from './billmatch.js';
import { movePairs, makeTransfer, keepApart } from './movepairs.js';
import { priceRises, updateRuleAmount, keepRuleAmount } from './smartwarn.js';

const accName = (state, id) => accOf(state, id)?.name || '';
const A = (id, label, extra = {}) => ({ id, label, ...extra });
const signed = (t) => (t.type === 'income' ? t.amount : -t.amount);

/** The group's items, in the inbox's item shape. */
export function linkItems(state, today) {
  if (!state || state._sealed) return [];
  const out = [];
  for (const m of billMatches(state, today)) {
    if (m.sure) continue; // linked by itself (autoLink) at the next save
    const t = m.tx;
    out.push({ id: `bill:${t.id}:${m.rule.id}:${m.date}`, kind: 'bill', group: 'links', date: t.date, txId: t.id, ruleId: m.rule.id, ruleDate: m.date,
      title: billQuestion(m),
      detail: [`"${t.note || 'no note'}"`, accName(state, t.account), `the rule says ${formatMoney(m.rule.amount, m.rule.currency)}`].filter(Boolean).join(' · '),
      amount: signed(t), currency: t.currency,
      actions: [A('link', 'Yes, it is', { primary: true }), A('nolink', 'No')] });
  }
  for (const p of movePairs(state, today)) {
    out.push({ id: `move:${p.out.id}:${p.in.id}`, kind: 'move', group: 'links', date: p.out.date, outId: p.out.id, inId: p.in.id,
      title: 'Make this one transfer?',
      detail: `${accName(state, p.out.account)} → ${accName(state, p.in.account)} · "${p.out.note || 'no note'}" and "${p.in.note || 'no note'}"`,
      amount: p.out.amount, currency: p.out.currency, transfer: true,
      actions: [A('merge', 'Make it one transfer', { primary: true }), A('apart', 'No, two records')] });
  }
  for (const r of priceRises(state, today)) {
    if (!r.stale) continue;
    out.push({ id: `rise:${r.rule.id}:${r.date}`, kind: 'rise', group: 'links', date: r.date, ruleId: r.rule.id, to: r.to,
      title: `${r.name} went up`,
      detail: `Last paid ${formatMoney(r.to, r.currency)}, the monthly payment still says ${formatMoney(r.rule.amount, r.currency)}`,
      amount: -r.to, currency: r.currency,
      actions: [A('update', `Update to ${formatMoney(r.to, r.currency)}`, { primary: true }), A('keep', 'Keep as it is')] });
  }
  return out;
}

/** Does one action. Returns { ok, tx?, removed?, text } like inbox.js applyAction. */
export function applyLinkAction(state, item, action, { now = Date.now(), id } = {}) {
  const no = { ok: false, text: '' };
  if (!item) return no;
  if (item.kind === 'bill') {
    if (action === 'link') { const t = linkBill(state, item.txId, item.ruleId, item.ruleDate, now); return t ? { ok: true, tx: t, text: 'Linked: counted once ✓' } : no; }
    if (action === 'nolink') { const t = declineBill(state, item.txId, item.ruleId, now); return t ? { ok: true, tx: t, text: 'Not asked again' } : no; }
    return no;
  }
  if (item.kind === 'move') {
    if (action === 'merge') { const r = makeTransfer(state, item.outId, item.inId, { now, ...(id ? { id } : {}) }); return r ? { ok: true, tx: r.tx, removed: r.removed, text: 'One transfer now ✓' } : no; }
    if (action === 'apart') return { ok: keepApart(state, item.outId, item.inId, now) > 0, text: 'Kept as two records' };
    return no;
  }
  if (item.kind === 'rise') {
    if (action === 'update') return { ok: !!updateRuleAmount(state, item.ruleId, item.to, now), text: 'Monthly payment updated ✓' };
    if (action === 'keep') { const r = (state.recurring || []).find((x) => x.id === item.ruleId); return { ok: !!keepRuleAmount(state, item.ruleId, item.date, now), text: r ? 'Kept as it is' : '' }; }
    return no;
  }
  return no;
}

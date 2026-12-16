import test from 'node:test';
import assert from 'node:assert/strict';
import * as AI from '../js/ai.js';
import { bundleBalances } from '../js/coachplus.js';
import { correctionText, editProposal, withField } from '../js/coachedit.js';
import { defaultState, normalizeState } from '../js/model.js';

const DAY = '2026-12-16';
function made() {
  const s = normalizeState(defaultState());
  s.settings.accounts = [
    { id: 'usd', name: 'USD card', currency: 'USD', kind: 'card', start: 480000 },
    { id: 'mdl', name: 'MDL card', currency: 'MDL', kind: 'card', start: 100000 },
    { id: 'eur', name: 'EUR cash', currency: 'EUR', kind: 'cash', start: 0 },
  ];
  return s;
}
const rateOf = (c) => ({ USD: 17, EUR: 19.5 }[c] || null);

test('balances before and after a bundle, worked out on a copy', () => {
  const s = made();
  const a = AI.checkProposal(s, 'propose_move_money', { from: 'USD card', to: 'MDL card', amount: 4800, received: 81600, date: DAY, reason: 'r' }, { rateOf });
  const b = AI.checkProposal(s, 'propose_move_money', { from: 'MDL card', to: 'EUR cash', amount: 87750, received: 4500, date: DAY, reason: 'r' }, { rateOf });
  const rows = bundleBalances(s, [a, b], AI.applyProposal);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual([by.usd.before, by.usd.after], [480000, 0]);
  assert.deepEqual([by.mdl.before, by.mdl.after], [100000, 100000 + 8160000 - 8775000]);
  assert.deepEqual([by.eur.before, by.eur.after, by.eur.currency], [0, 450000, 'EUR']);
  assert.equal(s.tx.length, 0, 'the real data is untouched');
  assert.deepEqual(bundleBalances(s, [], AI.applyProposal), []);
});

test('the amount that arrived is edited as money, and the coach hears what changed', () => {
  const s = made();
  assert.equal(withField({ received: 100 }, 'received', 812345).received, 8123.45);
  const chk = AI.checkProposal(s, 'propose_move_money', { from: 'USD card', to: 'MDL card', amount: 4800, date: DAY, reason: 'r' }, { rateOf });
  assert.equal(chk.proposal.estimated, true);
  const entry = { id: 'p1', title: chk.title, lines: chk.lines, proposal: chk.proposal };
  const ed = editProposal(s, entry, 'received', 8100000, AI.checkProposal, { rateOf });
  assert.ok(ed.ok, ed.error);
  assert.equal(ed.entry.proposal.tx.toAmount, 8100000);
  assert.equal(ed.entry.proposal.estimated, undefined, 'a typed amount is no estimate');
  const again = editProposal(s, ed.entry, 'to', 'EUR cash', AI.checkProposal, { rateOf });
  assert.ok(again.ok, again.error);
  const words = correctionText(again.entry);
  assert.match(words, /amount that arrived: 81600 → 81000/);
  assert.match(words, /to: MDL card → EUR cash/);
  assert.equal(correctionText(entry), '');
});

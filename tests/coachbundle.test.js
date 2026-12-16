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

import { quickRecords, fixArrived, markChecked } from '../js/coachplus.js';
import { parseQuick } from '../js/telegram.js';
import { accountBalances } from '../js/model.js';

test('simple records are read without the AI; questions and stories are not', () => {
  const s = made();
  const r = quickRecords('cafea 35, taxi 60 and linella 412', s, parseQuick);
  assert.deepEqual(r.map((f) => [f.amount, f.note]), [[3500, 'cafea'], [6000, 'taxi'], [41200, 'linella']]);
  assert.equal(quickRecords('kebab 120+45 ieri', s, parseQuick)[0].amount, 16500);
  assert.equal(quickRecords('kebab 120 ieri', s, parseQuick)[0].daysAgo, 1);
  for (const q of ['how much on taxi this month?', 'am convertit 4800 usd in lei', 'Top-up was 300', 'iphone 15 1200', 'taxi', 'cât am cheltuit pe taxi', 'eu azi am scos 4500 euro din bancomat si am platit 100 de lei comision'])
    assert.equal(quickRecords(q, s, parseQuick), null, q);
});

test('a balance check turns the estimated exchange into the exact one', () => {
  const s = made();
  const c = AI.checkProposal(s, 'propose_move_money', { from: 'USD card', to: 'MDL card', amount: 100, date: DAY, reason: 'r' }, { rateOf });
  const r = AI.applyProposal(s, c.proposal, 5);
  const t = s.tx.find((x) => x.id === r.txId);
  assert.equal(t.toAmount, 170000);
  // The bank shows 2 680 lei on the MDL card (1 000 before + 1 680 that really arrived).
  const fix = fixArrived(s, t.id, 268000, 9);
  assert.deepEqual([fix.ok, fix.changed, fix.before, fix.after], [true, true, 170000, 168000]);
  assert.equal(accountBalances(s).mdl, 268000);
  assert.equal(t.updatedAt, 9);
  assert.equal(fixArrived(s, t.id, 268000).changed, false);
  assert.equal(fixArrived(s, t.id, 0).ok, false, 'never less than nothing arrived');
  markChecked(s, 'mdl', DAY);
  assert.equal(s.settings.checkupLast.mdl, DAY);
});

test('"that was wrong": the coach finds what it did and can fix the amount that arrived', () => {
  const s = made();
  const c = AI.checkProposal(s, 'propose_move_money', { from: 'USD card', to: 'MDL card', amount: 100, received: 1700, date: DAY, reason: 'r' }, { rateOf });
  const id = AI.applyProposal(s, c.proposal, Date.parse(`${DAY}T10:00:00Z`)).txId;
  s.tx.push({ id: 'mine', type: 'expense', amount: 500, date: DAY, category: 'other', account: 'mdl', createdAt: 1, updatedAt: 1 });
  const got = AI.runReadTool(s, 'my_recent_changes', {}, DAY);
  assert.deepEqual(got.records.map((x) => x.id), [id]);
  assert.equal(got.records[0].arrived, '1700');
  assert.equal(got.records[0].how, 'added by you');
  const e = AI.checkProposal(s, 'propose_edit_record', { id, received: 1690, reason: 'the bank gave 1 690' }, { rateOf });
  assert.ok(e.ok, e.error);
  assert.match(e.lines.join(' '), /Arrived: 1700 → 1690 MDL/);
  AI.applyProposal(s, e.proposal, 20);
  assert.equal(s.tx.find((x) => x.id === id).toAmount, 169000);
  assert.equal(AI.checkProposal(s, 'propose_edit_record', { id: 'mine', received: 5, reason: 'r' }).ok, false);
  assert.match(AI.runReadTool(s, 'my_recent_changes', { days: 1 }, '2027-01-30').note, /find_records/);
});

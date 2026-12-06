// Editing a coach proposal before Accept (js/coachedit.js) and the answer layout (js/coachlook.js). Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import * as AI from '../js/ai.js';
import * as E from '../js/coachedit.js';
import * as L from '../js/coachlook.js';

const TODAY = '2026-12-06';
const opts = { today: TODAY };
const entryOf = (s, name, input) => {
  const chk = AI.checkProposal(s, name, input, opts);
  assert.equal(chk.ok, true, chk.error);
  return { id: 'p1', turn: 1, title: chk.title, lines: chk.lines, reason: chk.proposal.reason, proposal: chk.proposal };
};

test('a new record: amount, date, category and account; editing re-checks and keeps id and turn', () => {
  const s = defaultState();
  const e = entryOf(s, 'propose_add_record', { type: 'expense', date: TODAY, amount: 250, category: 'Food', account: 'Card', note: 'Made-up shop', reason: 'x' });
  const f = E.editFields(s, e);
  assert.deepEqual(f.map((x) => x.key), ['amount', 'date', 'category', 'account']);
  assert.equal(f[0].value, 25000);
  assert.ok(f[2].options.includes('Food') && !f[2].options.includes('Work'), 'spending categories only');
  const r = E.editProposal(s, e, 'amount', 40000, AI.checkProposal, opts);
  assert.equal(r.ok, true);
  assert.equal(r.entry.id, 'p1');
  assert.equal(r.entry.turn, 1);
  assert.equal(r.entry.proposal.tx.amount, 40000);
  assert.equal(r.entry.edited, true);
  assert.match(r.entry.title, /400/);
  const r2 = E.editProposal(s, r.entry, 'category', 'Transport', AI.checkProposal, opts);
  assert.equal(r2.entry.proposal.tx.category, 'transport');
  assert.equal(r2.entry.proposal.tx.amount, 40000, 'the earlier edit stays');
});

test('bad edits say why and change nothing', () => {
  const s = defaultState();
  const e = entryOf(s, 'propose_add_record', { type: 'expense', date: TODAY, amount: 250, category: 'Food' });
  assert.equal(E.editProposal(s, e, 'amount', 0, AI.checkProposal, opts).ok, false);
  const bad = E.editProposal(s, e, 'date', '2026-13-45', AI.checkProposal, opts);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /date/);
});

test('an edit to a record shows only the fields it changes', () => {
  const s = defaultState();
  s.tx.push({ id: 't1', type: 'expense', amount: 10000, currency: 'MDL', account: 'card', category: 'food', date: '2026-12-01', note: 'Made-up', createdAt: 1, updatedAt: 1 });
  const e = entryOf(s, 'propose_edit_record', { id: 't1', amount: 120 });
  assert.deepEqual(E.editFields(s, e).map((x) => x.key), ['amount']);
  const r = E.editProposal(s, e, 'amount', 15000, AI.checkProposal, opts);
  assert.equal(r.entry.proposal.patch.amount, 15000);
});

test('limits, budgets and planned buys get a slider; zero turns a limit off', () => {
  const s = defaultState();
  const lim = entryOf(s, 'propose_spending_limit', { amount: 8000 });
  const f = E.editFields(s, lim);
  assert.deepEqual(f[0].slider, { min: 0, max: 1600000, step: 50000 });
  const off = E.editProposal(s, lim, 'amount', 0, AI.checkProposal, opts);
  assert.equal(off.ok, true);
  assert.match(off.entry.title, /off/);
  const buy = entryOf(s, 'propose_planned_buy', { name: 'Made-up bike', amount: 9000, month: '2027-03' });
  assert.deepEqual(E.editFields(s, buy).map((x) => x.key), ['amount', 'month']);
  assert.ok(E.editFields(s, buy)[0].slider);
  const later = E.editProposal(s, buy, 'month', '2027-05', AI.checkProposal, opts);
  assert.equal(later.entry.proposal.plan.month, '2027-05');
  // A record has no slider.
  const rec = entryOf(s, 'propose_add_record', { type: 'expense', date: TODAY, amount: 250, category: 'Food' });
  assert.ok(!E.editFields(s, rec).some((x) => x.slider));
});

test('a regular income: one day can change; two days a month keep their days', () => {
  const s = defaultState();
  const one = entryOf(s, 'propose_recurring', { type: 'income', name: 'Made-up salary', amount: 7500, category: 'Work', start: '2026-12-15' });
  const f = E.editFields(s, one);
  assert.deepEqual(f.map((x) => x.key), ['amount', 'day', 'category', 'account']);
  assert.equal(f[1].value, 15);
  const moved = E.editProposal(s, one, 'day', 1, AI.checkProposal, opts);
  assert.equal(moved.ok, true, moved.error);
  assert.equal(moved.entry.proposal.rules[0].start.slice(8), '01');
  const two = entryOf(s, 'propose_recurring', { type: 'income', name: 'Made-up pay', amount: 7500, category: 'Work', days: [1, 15] });
  assert.deepEqual(E.editFields(s, two).map((x) => x.key), ['amount', 'category', 'account']);
  const more = E.editProposal(s, two, 'amount', 800000, AI.checkProposal, opts);
  assert.equal(more.entry.proposal.rules.length, 2);
  assert.ok(more.entry.proposal.rules.every((r) => r.amount === 800000));
});

test('the stored input wins over working it out', () => {
  const s = defaultState();
  const e = { ...entryOf(s, 'propose_move_money', { from: 'Card', to: 'Safe', amount: 1000, date: TODAY }), input: { from: 'Card', to: 'Safe', amount: 1000, date: TODAY, note: 'kept' } };
  assert.equal(E.inputOf(s, e).note, 'kept');
  assert.deepEqual(E.editFields(s, e).map((x) => x.key), ['amount', 'date', 'from', 'to']);
  const same = E.editProposal(s, e, 'to', 'Card', AI.checkProposal, opts);
  assert.equal(same.ok, false, 'from and to the same account');
  const wallet = E.editProposal(s, e, 'from', 'Wallet', AI.checkProposal, opts);
  assert.equal(wallet.ok, true, wallet.error);
  assert.equal(wallet.entry.proposal.tx.from, 'wallet');
});

test('slider range: a nice step and room above', () => {
  assert.deepEqual(E.sliderRange(300000), { min: 0, max: 600000, step: 20000 });
  assert.deepEqual(E.sliderRange(-50000, { signed: true }), { min: -100000, max: 100000, step: 5000 });
});

test('decision card: long answers split into verdict and why; short ones stay', () => {
  const long = `**You can afford it, but not this week.**\n\n${'Your card is low until payday on the 15th. '.repeat(12)}\n\n- Wait 9 days`;
  const d = L.decisionParts(long);
  assert.equal(d.verdict, 'You can afford it, but not this week.');
  assert.match(d.rest, /^Your card is low/);
  assert.match(d.rest, /- Wait 9 days$/);
  assert.equal(L.decisionParts('Yes. Short reply.'), null);
  const plain = `Spending is up 1.5 times on weekends. ${'More words here about it. '.repeat(20)}`;
  const p = L.decisionParts(plain);
  assert.equal(p.verdict, 'Spending is up 1.5 times on weekends.');
  assert.match(p.rest, /^More words/);
  const pre = L.decisionParts(`Let me look at your month first.\n\n${long}`);
  assert.equal(pre.verdict, 'You can afford it, but not this week.', 'the "let me look" line is no verdict');
  assert.equal(L.decisionParts(`### Heading\n\n${'x '.repeat(300)}`), null, 'a heading is no verdict');
});

test('rewrite chips: five, each a follow-up about the last answer', () => {
  assert.deepEqual(L.REWRITES.map((r) => r.label), ['Shorter', 'Simpler', 'More numbers', 'In Romanian', 'As a checklist']);
  assert.ok(L.REWRITES.every((r) => /last answer/.test(r.prompt)));
  assert.equal(L.rewriteOf('romanian').label, 'In Romanian');
  assert.equal(L.rewriteOf('nope'), null);
});

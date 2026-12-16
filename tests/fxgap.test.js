import test from 'node:test';
import assert from 'node:assert/strict';
import { fxGaps } from '../js/fxgap.js';
import { defaultState, normalizeState } from '../js/model.js';

const DAY = '2026-12-16';
// Made-up accounts: dollars on one card, lei on another, euro cash. 1 USD = 18.5 MDL, 1 EUR = 19.6 MDL.
function made() {
  const s = normalizeState(defaultState());
  s.settings.currency = 'MDL';
  s.settings.accounts = [
    { id: 'usd', name: 'Dollar card', currency: 'USD', kind: 'card', start: 480000 },
    { id: 'mdl', name: 'Lei card', currency: 'MDL', kind: 'card', start: 30000 },
    { id: 'eur', name: 'Euro cash', currency: 'EUR', kind: 'cash', start: 0 },
    { id: 'safe', name: 'Safe', currency: 'MDL', kind: 'savings', start: 5000000 },
  ];
  s.rates = { usd: { MDL: 18.5, EUR: 18.5 / 19.6 }, history: {} };
  s.tx = [];
  return s;
}
const withdraw = (s, date = DAY) => s.tx.push({ id: 'w', type: 'transfer', from: 'mdl', to: 'eur', amount: 8820000, toAmount: 450000, currency: 'MDL', rate: 1, base: 8820000, date, createdAt: 1, updatedAt: 1 });

test('a logged withdrawal without the exchange before it is found, with the dollars that cover it', () => {
  const s = made();
  withdraw(s);
  const [g] = fxGaps(s, DAY);
  assert.equal(g.account, 'mdl');
  assert.equal(g.deficit, 8820000 - 30000);
  assert.equal(g.from, 'usd');
  assert.equal(g.all, true, 'all the dollars were changed');
  assert.equal(g.amount, 480000);
  assert.equal(g.received, 8880000);
  assert.equal(g.since, DAY);
});

test('once the exchange is logged, nothing is missing', () => {
  const s = made();
  withdraw(s);
  s.tx.push({ id: 'x', type: 'transfer', from: 'usd', to: 'mdl', amount: 480000, toAmount: 8870000, currency: 'USD', rate: 18.5, base: 8880000, date: DAY, createdAt: 2, updatedAt: 2 });
  assert.deepEqual(fxGaps(s, DAY), []);
});

test('much more money abroad: only what covers the gap, in whole units', () => {
  const s = made();
  s.settings.accounts[0].start = 5000000; // 50 000 USD
  withdraw(s);
  const [g] = fxGaps(s, DAY);
  assert.equal(g.all, false);
  assert.equal(g.amount % 100, 0);
  assert.ok(g.received >= g.deficit && g.received - g.deficit < 1900, 'just enough');
});

test('no alarm for small gaps, old negatives, the same currency or money that would not cover it', () => {
  const s = made();
  s.tx.push({ id: 'e', type: 'expense', account: 'mdl', amount: 35000, currency: 'MDL', rate: 1, base: 35000, category: 'other', date: DAY, createdAt: 1, updatedAt: 1 });
  assert.deepEqual(fxGaps(s, DAY), [], '50 lei below zero is not a missing exchange');
  s.tx.push({ id: 'e2', type: 'expense', account: 'mdl', amount: 60000, currency: 'MDL', rate: 1, base: 60000, category: 'other', date: DAY, createdAt: 1, updatedAt: 1 });
  assert.deepEqual(fxGaps(s, DAY), [], '650 lei below zero is not one either');
  const old = made();
  withdraw(old, '2026-10-01');
  assert.deepEqual(fxGaps(old, DAY), [], 'below zero for months: something else');
  const poor = made();
  poor.settings.accounts[0].start = 10000; // 100 USD only
  withdraw(poor);
  assert.deepEqual(fxGaps(poor, DAY), []);
});

import { nextSteps } from '../js/nextsteps.js';
import { knownGaps } from '../js/coachbrain.js';

test('Home shows it as a step with one tap, and the coach knows about it', () => {
  const s = made();
  withdraw(s);
  const step = nextSteps(s, DAY, { all: true }).find((x) => x.id.startsWith('fxgap:'));
  assert.ok(step, 'a Home step');
  assert.equal(step.act, 'coach-fx-gap');
  assert.deepEqual(step.data, { acc: 'mdl', from: 'usd' });
  assert.match(step.title, /Lei card is at −.*an exchange may be missing/);
  const gap = knownGaps(s, DAY).find((x) => x.id === 'fx-gap:mdl');
  assert.match(gap.text, /exchange USD → MDL is probably missing/);
  assert.match(gap.fix, /propose_move_money from "Dollar card" to "Lei card"/);
});

test('euros that just came from an exchange are not offered to cover another card', () => {
  const s = made();
  s.settings.accounts[0].start = 0; // no dollars
  s.settings.accounts.push({ id: 'virt', name: 'Virtual card', currency: 'MDL', kind: 'virtual', start: 0 });
  // A proper exchange lei → euro cash, then the virtual card spends 3 000 lei it doesn't have.
  s.tx.push({ id: 'x', type: 'transfer', from: 'safe', to: 'eur', amount: 980000, toAmount: 50000, currency: 'MDL', rate: 1, base: 980000, date: DAY, createdAt: 1, updatedAt: 1 });
  s.tx.push({ id: 'e', type: 'expense', account: 'virt', amount: 300000, currency: 'MDL', rate: 1, base: 300000, category: 'other', date: DAY, createdAt: 1, updatedAt: 1 });
  assert.deepEqual(fxGaps(s, DAY), []);
});

import { autoFixGaps, autoId } from '../js/fxgap.js';
import { accountBalances } from '../js/model.js';

test('the app adds the clear missing exchange itself, once, and never after Undo', () => {
  const s = made();
  withdraw(s);
  const [one] = autoFixGaps(s, DAY, 7);
  assert.equal(one.tx.id, 'fxfix-mdl-2026-12-16');
  assert.deepEqual([one.tx.from, one.tx.to, one.tx.amount, one.tx.toAmount, one.tx.currency, one.tx.date], ['usd', 'mdl', 480000, 8880000, 'USD', DAY]);
  assert.match(one.tx.note, /estimated: check with the bank/);
  assert.equal(accountBalances(s).usd, 0);
  assert.ok(accountBalances(s).mdl > 0, 'the lei card is back above zero');
  assert.deepEqual(autoFixGaps(s, DAY), [], 'nothing left to add');
  // Undo (a deletion marker) on any device: never added again.
  const again = made();
  withdraw(again);
  again.deleted = { [autoId({ account: 'mdl', since: DAY })]: 9 };
  assert.deepEqual(autoFixGaps(again, DAY), []);
  // Added once on this device, then removed some other way: not again either.
  s.tx = s.tx.filter((t) => t.id !== one.tx.id);
  assert.deepEqual(autoFixGaps(s, DAY), []);
});

test('only the clear case, and only around this release', () => {
  const s = made();
  s.settings.accounts[0].start = 5000000; // far more dollars than the gap: which part? The owner decides (Home step)
  withdraw(s);
  assert.deepEqual(autoFixGaps(s, DAY), []);
  const late = made();
  withdraw(late, '2027-02-01');
  assert.deepEqual(autoFixGaps(late, '2027-02-01'), [], 'after mid-January only the Home step');
});

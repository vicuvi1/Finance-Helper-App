// Colour rules for the Log table. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addRule, removeRule, rulesOf, lookOf, fits } from '../js/rowrules.js';

test('colour rules: the first rule that fits gives the look', () => {
  const s = { settings: {} };
  assert.equal(addRule(s, { when: 'over', value: 0, look: 'bold' }), null);
  assert.equal(addRule(s, { when: 'note', value: ' ', look: 'bold' }), null);
  assert.equal(addRule(s, { when: 'over', value: 100000, look: 'pink' }), null);
  addRule(s, { when: 'over', value: 100000, look: 'bold' }, 1);
  addRule(s, { when: 'account', value: 'cash', look: 'green' }, 2);
  addRule(s, { when: 'note', value: 'Acme', look: 'purple' }, 3);
  const rules = rulesOf(s);
  const t = (o) => ({ type: 'expense', amount: 1000, base: 1000, account: 'card', note: '', ...o });
  assert.equal(lookOf(t({ base: 250000, amount: 250000, account: 'cash' }), rules), 'bold', 'the first rule wins');
  assert.equal(lookOf(t({ account: 'cash' }), rules), 'green');
  assert.equal(lookOf(t({ note: 'invoice ACME ltd' }), rules), 'purple');
  assert.equal(lookOf(t({}), rules), '');
  assert.equal(fits({ type: 'transfer', from: 'card', to: 'cash', amount: 1, base: 1 }, rules[1]), true, 'a move into the account counts');
  removeRule(s, rules[0].id);
  assert.equal(rulesOf(s).length, 2);
});

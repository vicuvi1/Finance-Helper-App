// Filter from the column title. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, choices, toggle, isOn, passes } from '../js/colfilter.js';

const state = { settings: { categories: [{ id: 'food', name: 'Food', emoji: '🍔' }, { id: 'bus', name: 'Transport' }], accounts: [{ id: 'cash', name: 'Cash' }, { id: 'card', name: 'Card' }] }, people: [{ id: 'p1', name: 'Ana' }] };
const t = (id, o) => ({ id, type: 'expense', amount: 1000, base: 1000, category: 'food', account: 'cash', ...o });
const list = [t('a'), t('b', { category: 'bus', base: 50000, amount: 50000 }), t('c', { account: 'card', person: 'p1' }), { id: 'm', type: 'transfer', amount: 2000, base: 2000, from: 'cash', to: 'card' }];

test('choices: the values in the rows, with counts', () => {
  assert.deepEqual(choices(state, list, 'category').map((c) => [c.label, c.count]), [['🍔 Food', 2], ['Moves', 1], ['Transport', 1]]);
  assert.deepEqual(choices(state, list, 'account').map((c) => [c.value, c.count]), [['cash', 3], ['card', 2]]);
  assert.deepEqual(choices(state, list, 'person').map((c) => c.label), ['Nobody', 'Ana']);
});

test('toggle and apply: ticked values of a column, columns together, amounts', () => {
  let f = toggle(null, 'category', 'food');
  assert.deepEqual(apply(list, f).map((x) => x.id), ['a', 'c']);
  f = toggle(f, 'account', 'card');
  assert.deepEqual(apply(list, f).map((x) => x.id), ['c']);
  f = toggle(toggle(f, 'category', 'food'), 'account', 'card');
  assert.equal(isOn(f), false);
  assert.equal(apply(list, f).length, 4);
  assert.deepEqual(apply(list, { account: ['card'] }).map((x) => x.id), ['c', 'm'], 'a move counts for both its accounts');
  assert.deepEqual(apply(list, { min: 2000 }).map((x) => x.id), ['b', 'm']);
  assert.equal(passes(list[1], { max: 40000 }), false);
});

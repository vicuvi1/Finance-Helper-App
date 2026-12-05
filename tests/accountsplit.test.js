// Where your money is (js/accountsplit.js). All data made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { moneySplit, groupOf } from '../js/accountsplit.js';

const v = (id, inBase, extra = {}) => ({ account: { id, name: id, kind: 'card', currency: 'MDL', ...extra }, own: inBase, inBase });

test('each account goes in one group', () => {
  const spend = new Set(['cash', 'card']);
  assert.equal(groupOf({ id: 'cash', kind: 'cash' }, spend), 'spending');
  assert.equal(groupOf({ id: 'safe', kind: 'cash', savings: true }, spend), 'savings');
  assert.equal(groupOf({ id: 'card', kind: 'savings' }, spend), 'savings', 'savings wins even if it is spent from');
  assert.equal(groupOf({ id: 'b', kind: 'crypto' }, spend), 'crypto');
  assert.equal(groupOf({ id: 'biz', kind: 'business' }, spend), 'business');
  assert.equal(groupOf({ id: 'x', kind: 'card' }, spend), 'other');
});

test('totals, shares of the positive money, archived and missing rates left out', () => {
  const spend = new Set(['cash', 'card']);
  const r = moneySplit([
    v('cash', 10000, { kind: 'cash' }), v('card', -2000), v('safe', 30000, { savings: true }),
    v('coins', 40000, { kind: 'crypto' }), v('old', 99999, { archived: true }), v('eur', null, { currency: 'EUR', savings: true }),
  ], spend);
  assert.equal(r.total, 78000);
  assert.deepEqual(r.groups.map((g) => g.id), ['spending', 'savings', 'crypto']);
  const g = Object.fromEntries(r.groups.map((x) => [x.id, x]));
  assert.equal(g.spending.total, 8000);
  assert.equal(g.savings.accounts.length, 2, 'an account without a rate is still listed in its group');
  assert.equal(r.missing.length, 1);
  assert.ok(Math.abs(g.spending.share + g.savings.share + g.crypto.share - 1) < 1e-9);
  assert.equal(g.crypto.share, 40000 / 78000);
});

test('a group below zero has no share of the bar', () => {
  const r = moneySplit([v('card', -5000), v('safe', 10000, { savings: true })], new Set(['card']));
  const g = Object.fromEntries(r.groups.map((x) => [x.id, x]));
  assert.equal(g.spending.total, -5000);
  assert.equal(g.spending.share, 0);
  assert.equal(g.savings.share, 1);
});

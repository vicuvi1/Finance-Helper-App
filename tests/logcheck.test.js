// Log → "To check". Made-up records only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReason, toCheckIn } from '../js/logcheck.js';
import { defaultState } from '../js/model.js';

const tx = (extra) => ({ id: Math.random().toString(36), type: 'expense', amount: 1000, currency: 'MDL', rate: 1, base: 1000, date: '2026-12-05', category: 'food', account: 'card', note: 'lunch', ...extra });

test('a normal record needs nothing; transfers never', () => {
  const s = defaultState();
  assert.equal(checkReason(s, tx()), null);
  assert.equal(checkReason(s, tx({ type: 'transfer', category: undefined, review: true })), null);
});

test('recorded by itself, a category that is gone, "Other" with no note', () => {
  const s = defaultState();
  assert.equal(checkReason(s, tx({ review: true })), 'review');
  assert.equal(checkReason(s, tx({ category: 'gone-cat' })), 'nocat');
  assert.equal(checkReason(s, tx({ category: 'other', note: '' })), 'blank');
  assert.equal(checkReason(s, tx({ category: 'other', note: 'a gift' })), null);
  const list = [tx(), tx({ review: true }), tx({ category: 'other', note: ' ' })];
  assert.equal(toCheckIn(s, list).length, 2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { likelyDuplicate } from '../js/dupes.js';

const tx = (o) => ({ id: o.id, type: 'expense', amount: 4500, currency: 'MDL', account: 'cash', date: '2026-03-10', note: 'Made-up Cafe', createdAt: 1, ...o });
const state = (list) => ({ tx: list });

test('likelyDuplicate: same amount, a day apart, similar note', () => {
  const s = state([tx({ id: 'a' })]);
  assert.equal(likelyDuplicate(s, tx({ id: 'new', date: '2026-03-11', note: 'made-up cafe latte' }))?.id, 'a');
  assert.equal(likelyDuplicate(s, tx({ id: 'new', date: '2026-03-09', account: 'card' }))?.id, 'a', 'another account is fine when the notes match');
});

test('likelyDuplicate: different amount, day, type or note is not a duplicate', () => {
  const s = state([tx({ id: 'a' })]);
  assert.equal(likelyDuplicate(s, tx({ id: 'n', amount: 4600 })), null);
  assert.equal(likelyDuplicate(s, tx({ id: 'n', date: '2026-03-12' })), null);
  assert.equal(likelyDuplicate(s, tx({ id: 'n', type: 'income' })), null);
  assert.equal(likelyDuplicate(s, tx({ id: 'n', note: 'Taxi home' })), null);
  assert.equal(likelyDuplicate(s, tx({ id: 'n', currency: 'USD' })), null);
  assert.equal(likelyDuplicate(s, { ...tx({ id: 'n' }), type: 'transfer' }), null);
});

test('likelyDuplicate: a missing note needs the same account on the same day', () => {
  const s = state([tx({ id: 'a', note: '' })]);
  assert.equal(likelyDuplicate(s, tx({ id: 'n', note: '' }))?.id, 'a');
  assert.equal(likelyDuplicate(s, tx({ id: 'n', note: 'coffee' }))?.id, 'a');
  assert.equal(likelyDuplicate(s, tx({ id: 'n', note: '', date: '2026-03-11' })), null, 'daily coffee without a note is not flagged');
  assert.equal(likelyDuplicate(s, tx({ id: 'n', note: '', account: 'card' })), null);
});

test('likelyDuplicate: skips records marked not a duplicate, split parts and itself; newest first', () => {
  assert.equal(likelyDuplicate(state([tx({ id: 'a', notDupe: true })]), tx({ id: 'n' })), null);
  assert.equal(likelyDuplicate(state([tx({ id: 'a', splitOf: 'x' })]), tx({ id: 'n' })), null);
  assert.equal(likelyDuplicate(state([tx({ id: 'a' })]), tx({ id: 'a' })), null);
  assert.equal(likelyDuplicate(state([tx({ id: 'a' })]), tx({ id: 'n' }), { ignoreId: 'a' }), null);
  assert.equal(likelyDuplicate(state([tx({ id: 'a', createdAt: 1 }), tx({ id: 'b', createdAt: 5 })]), tx({ id: 'n' }))?.id, 'b');
});

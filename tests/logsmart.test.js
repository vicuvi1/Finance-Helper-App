// What the Log table learns from your own records. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { complete } from '../js/logsmart.js';

const tx = (id, date, note, amount, o = {}) => ({ id, type: 'expense', date, note, amount, currency: 'MDL', category: 'food', account: 'card', createdAt: Number(id.replace(/\D/g, '')) || 0, ...o });
const state = () => ({ tx: [
  tx('t1', '2026-05-02', 'Linella', 18000),
  tx('t2', '2026-05-09', 'linella', 18000),
  tx('t3', '2026-05-16', 'Linella', 41200, { account: 'cash' }),
  tx('t4', '2026-05-20', 'Linella', 18000),
  tx('t5', '2026-05-21', 'lidl', 9000),
  tx('t6', '2026-05-22', 'lift repair', 50000, { category: 'home' }),
  tx('t7', '2026-05-23', 'lift repair', 50000, { category: 'home' }),
  tx('t8', '2024-01-01', 'library', 100), tx('t9', '2024-01-02', 'library', 100),
] });

test('complete: the note you log most that starts so, with its usual amount, category and account', () => {
  const c = complete(state(), 'lin', { today: '2026-05-25' });
  assert.equal(c.note, 'Linella');
  assert.equal(c.rest, 'ella');
  assert.equal(c.amount, 18000);
  assert.equal(c.account, 'card');
  assert.equal(c.category, 'food');
  assert.equal(c.count, 4);
});

test('complete: two letters at least, a note logged twice, the last year only, never a finished word', () => {
  const s = state();
  assert.equal(complete(s, 'l', { today: '2026-05-25' }), null);
  assert.equal(complete(s, 'lid', { today: '2026-05-25' }), null, 'logged once');
  assert.equal(complete(s, 'lib', { today: '2026-05-25' }), null, 'too long ago');
  assert.equal(complete(s, 'linella', { today: '2026-05-25' }), null, 'nothing left to finish');
  assert.equal(complete(s, 'li', { today: '2026-05-25' }).note, 'Linella', 'the most logged of "li…"');
  assert.equal(complete(s, 'lif', { today: '2026-05-25' }).category, 'home');
  assert.equal(complete(s, '12 li', { today: '2026-05-25' }), null, 'a line with a number is the smart line');
});

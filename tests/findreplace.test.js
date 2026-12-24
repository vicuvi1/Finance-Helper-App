// Find and replace in the Log. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, normalizeState } from '../js/model.js';
import { find, apply, replaceNote } from '../js/findreplace.js';

const mk = () => {
  const s = normalizeState(defaultState());
  const [a1, a2] = s.settings.accounts.map((a) => a.id);
  const ex = s.settings.categories.filter((c) => c.type === 'expense').map((c) => c.id);
  const t = (id, date, note, o = {}) => ({ id, type: 'expense', date, note, amount: 1000, currency: 'MDL', rate: 1, base: 1000, account: a1, category: ex[0], createdAt: 1, updatedAt: 1, ...o });
  s.tx = [t('a', '2026-05-01', 'Linela market'), t('b', '2026-04-02', 'linela'), t('c', '2026-05-03', 'bus'), t('d', '2026-05-04', 'tea', { category: ex[1] }),
    { id: 'm', type: 'transfer', date: '2026-05-05', note: 'linela', amount: 1, from: a1, to: a2, currency: 'MDL', rate: 1, base: 1 }];
  return { s, a1, a2, ex };
};

test('notes: every spelling is replaced, in one month or all', () => {
  const { s } = mk();
  assert.equal(replaceNote('LINELA  market', 'linela', 'Linella'), 'Linella market');
  assert.deepEqual(find(s, { field: 'note', find: 'linela', to: 'Linella', month: '2026-05' }).map((m) => m.t.id), ['m', 'a']);
  assert.equal(find(s, { field: 'note', find: 'linela', to: 'Linella' }).length, 3);
  assert.deepEqual(apply(s, { field: 'note', find: 'linela', to: 'Linella' }, { now: 77 }), { changed: 3, skipped: 0 });
  assert.equal(s.tx[0].note, 'Linella market');
  assert.equal(s.tx[0].updatedAt, 77);
  assert.equal(s.tx[2].note, 'bus');
  assert.equal(find(s, { field: 'note', find: '', to: 'x' }).length, 0);
});

test('categories and accounts: only records that can take it', () => {
  const { s, a1, a2, ex } = mk();
  const inc = s.settings.categories.find((c) => c.type === 'income').id;
  assert.equal(find(s, { field: 'category', find: ex[0], to: inc }).length, 0, 'a spent record never gets an income category');
  assert.equal(apply(s, { field: 'category', find: ex[0], to: ex[1], month: '2026-05' }).changed, 2);
  assert.equal(s.tx.find((t) => t.id === 'b').category, ex[0], 'April is left alone');
  const r = apply(s, { field: 'account', find: a1, to: a2 });
  assert.equal(r.changed + r.skipped, 4);
  assert.equal(s.tx.find((t) => t.id === 'm').from, a1, 'a move is not touched');
});

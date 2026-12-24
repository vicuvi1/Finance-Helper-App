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

test('export and import keep an exchange and a refund; totals count a refund as less spending', async () => {
  const I = await import('../js/importer.js');
  const S = await import('../js/search.js');
  const M = await import('../js/model.js');
  const mkS = () => { const s = M.defaultState(); s.settings.accounts = [{ id: 'card', name: 'Card', kind: 'card', currency: 'MDL', start: 0 }, { id: 'usd', name: 'Dollars', kind: 'card', currency: 'USD', start: 0 }]; return s; };
  const s = mkS();
  s.tx = [
    { id: 'a', type: 'expense', amount: 20000, currency: 'MDL', rate: 1, base: 20000, account: 'card', category: 'food', date: '2026-11-05', note: 'shop' },
    { id: 'r', type: 'income', refund: true, amount: 5000, currency: 'MDL', rate: 1, base: 5000, account: 'card', category: 'food', date: '2026-11-06', note: 'refund' },
    { id: 'm', type: 'transfer', amount: 175000, currency: 'MDL', rate: 1, base: 175000, toAmount: 10000, from: 'card', to: 'usd', date: '2026-11-07', note: 'buy usd' },
  ];
  const s2 = mkS();
  s2.tx = I.importRows(I.exportRows(s), s2).tx;
  assert.deepEqual(M.accountBalances(s2), M.accountBalances(s), 'the dollars that arrived are the same after a round trip');
  assert.equal(s2.tx.find((t) => t.note === 'refund').refund, true);
  assert.equal(s2.tx.find((t) => t.note === 'refund').category, 'food');
  assert.equal(I.overviewSheet(s, 2026).rows[11][2].v, 150, 'Excel: 200 spent, 50 back');
  assert.deepEqual((({ spent, earned }) => ({ spent, earned }))(S.searchSummary(s.tx, M.B)), { spent: 15000, earned: 0 });
});

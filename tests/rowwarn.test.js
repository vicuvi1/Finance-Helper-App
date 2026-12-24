// The quiet mark on a Log table row. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, normalizeState } from '../js/model.js';
import { rowWarnings, acceptWarning } from '../js/rowwarn.js';

const mk = () => {
  const s = normalizeState(defaultState());
  const acc = s.settings.accounts[0].id;
  const t = (id, date, note, amount, o = {}) => ({ id, type: 'expense', date, note, amount, currency: 'MDL', rate: 1, base: amount, account: acc, category: 'food', createdAt: 1, updatedAt: 1, ...o });
  s.tx = [
    t('p1', '2026-05-01', 'pharmacy', 20000), t('p2', '2026-05-08', 'pharmacy', 22000), t('p3', '2026-05-15', 'pharmacy', 21000),
    t('p4', '2026-05-22', 'pharmacy', 210000),
    t('d1', '2026-05-20', 'taxi', 6000), t('d2', '2026-05-20', 'taxi', 6000),
    t('o1', '2026-05-21', '', 500, { category: 'other' }),
    t('ok', '2026-05-21', 'bread', 1200),
  ];
  return s;
};

test('rowWarnings: twice the same, far above usual, no category', () => {
  const s = mk();
  const w = rowWarnings(s, s.tx);
  assert.equal(w.get('p4').kind, 'high');
  assert.equal(w.get('p4').usual, 21000);
  assert.equal(w.has('p1'), false);
  const dupes = ['d1', 'd2'].filter((id) => w.get(id)?.kind === 'dupe');
  assert.equal(dupes.length, 1, 'the mark is on the copy only');
  assert.equal(w.get('o1').kind, 'nocat');
  assert.equal(w.has('ok'), false);
});

test("acceptWarning: \"It's right\" is remembered", () => {
  const s = mk();
  let w = rowWarnings(s, s.tx);
  assert.equal(acceptWarning(s, 'p4', w.get('p4'), 5000), 1);
  const copy = ['d1', 'd2'].find((id) => w.has(id));
  assert.equal(acceptWarning(s, copy, w.get(copy), 5000), 2);
  w = rowWarnings(s, s.tx);
  assert.equal(w.has('p4'), false);
  assert.equal(w.has('d1') || w.has('d2'), false);
  assert.equal(normalizeState(s).tx.find((t) => t.id === 'p4').warnOk, true, 'the stamp survives a reload');
});

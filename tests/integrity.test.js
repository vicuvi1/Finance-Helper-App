// The data check (js/integrity.js) and the items kept aside when data can't be read (model.js). Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, normalizeState, SCHEMA_VERSION } from '../js/model.js';
import { dataCheck, fixData, quarantineFile } from '../js/integrity.js';

let n = 0;
const tx = (extra = {}) => ({ id: `i${++n}`, date: '2026-12-01', type: 'expense', amount: 1000, currency: 'MDL', account: 'card', category: 'food', note: 'made-up', createdAt: 1, updatedAt: 1, ...extra });

test('a clean state has nothing to report', () => {
  const s = defaultState();
  s.tx.push(tx(), tx({ type: 'income', category: 'work' }));
  assert.deepEqual(dataCheck(s), []);
  assert.deepEqual(dataCheck({ _sealed: true }), []);
});

test('broken links are found and fixed, each fix touches only what it fixes', () => {
  const s = defaultState();
  s.people = [{ id: 'p1', name: 'Made-up friend', updatedAt: 1 }];
  s.settings.subcats = [{ id: 'sub-food', parent: 'food', name: 'Lunch' }];
  const fine = tx({ person: 'p1', sub: 'sub-food' });
  const a = tx({ category: 'gone-cat', sub: 'sub-food' });
  const b = tx({ type: 'income', category: 'gone-in' });
  const c = tx({ person: 'gone-person' });
  const d = tx({ sub: 'gone-sub' });
  const e = tx({ category: 'transport', sub: 'sub-food' }); // a subcategory of another category
  const t1 = { ...tx(), id: 'dup', updatedAt: 5, note: 'older' };
  const t2 = { ...tx(), id: 'dup', updatedAt: 9, note: 'newer' };
  const z = tx();
  s.deleted[z.id] = 3;
  const m = tx({ type: 'transfer', category: undefined, to: 'gone-account' });
  s.tx.push(fine, a, b, c, d, e, t1, t2, z, m);
  s.goalAllocations = [{ id: 'ga1', goalId: 'no-goal', amount: 500, currency: 'MDL', date: '2026-12-01', updatedAt: 1 }];
  s.recurring = [{ id: 'r1', type: 'expense', amount: 100, account: 'gone-acc', category: 'food', start: '2026-12-01', every: 'month' }];
  const by = Object.fromEntries(dataCheck(s).map((x) => [x.id, x]));
  assert.equal(by.missingCategory.count, 2);
  assert.equal(by.missingPerson.count, 1);
  assert.equal(by.missingSub.count, 3); // gone-sub, sub-food under transport, and a's (its category is gone)
  assert.equal(by.twice.count, 1);
  assert.equal(by.deletedLive.count, 1);
  assert.equal(by.missingTo.count, 1);
  assert.equal(by.missingTo.fix, null);
  assert.equal(by.orphanMoney.count, 1);
  assert.equal(by.orphanRepeating.count, 1);

  assert.equal(fixData(s, 'missingCategory', 100), 2);
  assert.equal(a.category, 'other');
  assert.equal(a.sub, undefined);
  assert.equal(b.category, 'other-in');
  assert.equal(a.updatedAt, 100);
  assert.equal(fine.updatedAt, 1, 'records without the problem are not touched');
  assert.equal(fixData(s, 'missingPerson', 101), 1);
  assert.equal(c.person, undefined);
  assert.equal(fixData(s, 'missingSub', 102), 2);
  assert.equal(fine.sub, 'sub-food');
  assert.equal(fixData(s, 'twice', 103), 1);
  assert.deepEqual(s.tx.filter((t) => t.id === 'dup').map((t) => t.note), ['newer']);
  assert.equal(fixData(s, 'deletedLive', 104), 1);
  assert.equal(s.deleted[z.id], undefined);
  assert.equal(fixData(s, 'orphanMoney', 105), 1);
  assert.equal(s.goalAllocations.length, 0);
  assert.ok(s.deleted.ga1, 'the removal travels to other devices');
  assert.deepEqual(dataCheck(s).map((x) => x.id).sort(), ['missingTo', 'orphanRepeating'], 'only the ones without a safe fix are left');
});

test('items that cannot be read are kept aside on this device, once each, not dropped', () => {
  const raw = { version: SCHEMA_VERSION, tx: [tx(), { id: 'bad', type: 'expense', amount: -5, date: '2026-12-01' }, { id: 7 }, null, 'junk'], people: [{ id: 'x' }], settings: {} };
  const s = normalizeState(raw);
  assert.equal(s.tx.length, 1);
  assert.deepEqual(s.meta.quarantine.map((q) => q.kind), ['record', 'record', 'person']);
  assert.equal(s.meta.quarantine[0].item.id, 'bad');
  // Loading again does not add them twice.
  const again = normalizeState({ ...raw, meta: s.meta });
  assert.equal(again.meta.quarantine.length, 3);
  assert.equal(dataCheck(again).find((x) => x.id === 'quarantine').count, 3);
  assert.match(quarantineFile(again), /"unreadable-items"/);
  assert.equal(quarantineFile(defaultState()), '');
  // Clean data adds nothing.
  assert.equal(normalizeState({ version: SCHEMA_VERSION, tx: [tx()], settings: {} }).meta.quarantine, undefined);
});

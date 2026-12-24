// A copy merged from another device must not be stamped as changed on this one (app.js
// replaceState moves the base first). Three devices, made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, normalizeState } from '../js/model.js';
import { mergeStates, toCloud } from '../js/sync.js';
import { settingsBase, stampSettings } from '../js/settingstamp.js';
import { recordsBase, stampRecords } from '../js/fieldstamp.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const mk = () => {
  const s = normalizeState(defaultState());
  s.settings.priceRise = 3;
  s.settings.wishlist = [{ id: 'w1', name: 'Bike', updatedAt: 1 }];
  return s;
};
const base = (s) => ({ s: settingsBase(s), r: recordsBase(s) });
const persist = (st, b, now) => { b.s = stampSettings(st, b.s, now); b.r = stampRecords(st, b.r, now); };
// What app.js replaceState does: the base moves to the merged copy, then the save.
const receive = (st, b, now) => { b.s = settingsBase(st); b.r = recordsBase(st); persist(st, b, now); };

test('a newer change made offline wins over an older one that travelled through a third device', () => {
  let A = mk(); const B = clone(A); const C = clone(A);
  const bA = base(A); const bB = base(B); const bC = base(C);
  B.settings.priceRise = 5; persist(B, bB, 1000);                       // B, at 1000
  B.settings.wishlist[0].name = 'Bike v2'; B.settings.wishlist[0].updatedAt = 1500; persist(B, bB, 1500);
  let server = toCloud(B, 'b', 1500);
  C.settings.priceRise = 9; C.settings.wishlist = []; persist(C, bC, 2000); // C offline, at 2000: newer
  A = mergeStates(A, server).state; receive(A, bA, 3000);                // A only receives, at 3000
  assert.ok(!((A.settings.changedAt || {}).priceRise >= 3000), 'receiving is not changing');
  A.settings.planFloor = 'm1'; persist(A, bA, 3100);                     // A edits something else
  server = toCloud(mergeStates(normalizeState(clone(server.data)), toCloud(A, 'a', 3100)).state, 's', 3100);
  const fin = mergeStates(C, server).state;                              // C comes online
  assert.equal(fin.settings.priceRise, 9, "C's newer value stays");
  assert.deepEqual(fin.settings.wishlist, [], 'the item C deleted does not come back');
});

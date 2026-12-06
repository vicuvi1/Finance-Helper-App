// Sync that never loses an edit: per-field times on records (js/fieldstamp.js) and the
// field-by-field merge in js/sync.js. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, removeTx, touch } from '../js/model.js';
import { mergeStates, toCloud } from '../js/sync.js';
import { recordsBase, stampRecords, mergeFields, fieldMergeable } from '../js/fieldstamp.js';

const tx = (id, o = {}) => ({ id, type: 'expense', amount: 10000, base: 10000, currency: 'MDL', rate: 1, date: '2026-12-01', account: 'wallet', category: 'food', note: 'Made-up shop', createdAt: 1, updatedAt: 1, ...o });
const clone = (x) => JSON.parse(JSON.stringify(x));

// Two devices with the same record, both "started" (a base to stamp against).
function twoDevices() {
  const pc = defaultState();
  pc.tx.push(tx('a'));
  const phone = clone(pc);
  return { pc, phone, pcBase: recordsBase(pc), phoneBase: recordsBase(phone) };
}

test('stamping: only the fields that changed get a time; new records none', () => {
  const s = defaultState();
  s.tx.push(tx('a'));
  const base = recordsBase(s);
  s.tx[0].note = 'Made-up bakery';
  touch(s.tx[0], 50);
  s.tx.push(tx('b'));
  const next = stampRecords(s, base, 60);
  assert.deepEqual(s.tx[0]._f, { note: 50 });
  assert.equal(s.tx[1]._f, undefined);
  // An edit that forgot touch() gets the save's time.
  delete s.tx[0].sub;
  s.tx[0].category = 'home';
  stampRecords(s, next, 70);
  assert.deepEqual(s.tx[0]._f, { note: 50, category: 70 });
  // A removed field is a change too.
  const b2 = recordsBase(s);
  delete s.tx[0].category;
  stampRecords(s, b2, 80);
  assert.equal(s.tx[0]._f.category, 80);
  // No base (start, locked): nothing stamped.
  assert.equal(stampRecords({ _sealed: true }, b2), null);
  assert.ok(stampRecords(s, null).tx instanceof Map);
});

test('two devices edit different fields of one record → both edits are kept', () => {
  const { pc, phone, pcBase, phoneBase } = twoDevices();
  pc.tx[0].category = 'home';
  touch(pc.tx[0], 100);
  stampRecords(pc, pcBase, 100);
  phone.tx[0].note = 'Made-up rent, December';
  touch(phone.tx[0], 200);
  stampRecords(phone, phoneBase, 200);
  const onPc = mergeStates(pc, toCloud(phone, 'phone')).state;
  const onPhone = mergeStates(phone, toCloud(pc, 'pc')).state;
  for (const s of [onPc, onPhone]) {
    assert.equal(s.tx[0].category, 'home');
    assert.equal(s.tx[0].note, 'Made-up rent, December');
    assert.equal(s.tx[0].updatedAt, 200);
    assert.deepEqual(s.tx[0]._f, { category: 100, note: 200 });
  }
  // Both devices end up with the same data, and syncing again changes nothing.
  const again = mergeStates(onPc, toCloud(onPhone, 'phone'));
  assert.equal(again.pullChanged, false);
  assert.equal(again.pushNeeded, false);
});

test('the same field edited on both → the later edit wins, the same on both devices', () => {
  const { pc, phone, pcBase, phoneBase } = twoDevices();
  pc.tx[0].amount = 12000;
  touch(pc.tx[0], 300);
  stampRecords(pc, pcBase, 300);
  phone.tx[0].amount = 15000;
  phone.tx[0].note = 'Made-up market';
  touch(phone.tx[0], 250);
  stampRecords(phone, phoneBase, 250);
  const onPc = mergeStates(pc, toCloud(phone, 'phone')).state.tx[0];
  const onPhone = mergeStates(phone, toCloud(pc, 'pc')).state.tx[0];
  assert.equal(onPc.amount, 12000);
  assert.equal(onPc.note, 'Made-up market');
  assert.deepEqual(onPc, onPhone);
});

test('a deletion wins over an older edit, on both devices', () => {
  const { pc, phone, phoneBase } = twoDevices();
  phone.tx[0].note = 'Made-up edit';
  touch(phone.tx[0], 100);
  stampRecords(phone, phoneBase, 100);
  removeTx(pc, 'a', 200);
  const onPc = mergeStates(pc, toCloud(phone, 'phone')).state;
  assert.equal(onPc.tx.length, 0);
  const onPhone = mergeStates(phone, toCloud(pc, 'pc')).state;
  assert.equal(onPhone.tx.length, 0);
  assert.equal(onPhone.deleted.a, 200);
});

test('without per-field times on both sides: the newer copy wins, as before', () => {
  const { pc, phone, phoneBase } = twoDevices();
  pc.tx[0].category = 'home';
  touch(pc.tx[0], 100); // an older app version: no stamp
  phone.tx[0].note = 'Made-up note';
  touch(phone.tx[0], 200);
  stampRecords(phone, phoneBase, 200);
  assert.ok(!fieldMergeable(pc.tx[0], phone.tx[0]));
  const onPc = mergeStates(pc, toCloud(phone, 'phone')).state.tx[0];
  assert.equal(onPc.note, 'Made-up note');
  assert.equal(onPc.category, 'food'); // the newer copy, whole
  // Old devices keep `_f` as one more field: the copy still loads and merges.
  const old = clone(phone);
  delete old.tx[0]._f;
  assert.equal(mergeStates(old, toCloud(phone, 'phone')).state.tx[0].note, 'Made-up note');
});

test('an older device changed a field without stamping: equal stamps go to the newer copy', () => {
  const a = { ...tx('a'), note: 'Made-up old', _f: { note: 10 }, updatedAt: 10 };
  const b = { ...tx('a'), note: 'Made-up typed on an old device', _f: { note: 10 }, updatedAt: 30 };
  assert.equal(mergeFields(a, b).note, 'Made-up typed on an old device');
  assert.equal(mergeFields(b, a).note, 'Made-up typed on an old device');
  // Fully tied: the same pick both ways.
  const c = { ...tx('a'), note: 'x', _f: {}, updatedAt: 5 };
  const d = { ...tx('a'), note: 'y', _f: {}, updatedAt: 5 };
  assert.equal(mergeFields(c, d).note, mergeFields(d, c).note);
  const e = { ...tx('a'), _f: {}, updatedAt: 5 };
  const g = { ...tx('a'), sub: 'x', _f: { sub: 6 }, updatedAt: 6 };
  assert.equal(mergeFields(e, g).sub, 'x');
  assert.equal(mergeFields(g, { ...e, _f: { sub: 7 }, updatedAt: 7 }).sub, undefined); // removed later
});

test('repeating rules are stamped and merged field by field too', () => {
  const pc = defaultState();
  pc.recurring = [{ id: 'r', type: 'expense', amount: 500000, currency: 'MDL', note: 'Made-up Rent', every: 'month', start: '2026-10-05', updatedAt: 1, createdAt: 1 }];
  const phone = clone(pc);
  const b1 = recordsBase(pc);
  const b2 = recordsBase(phone);
  pc.recurring[0].amount = 520000; pc.recurring[0].updatedAt = 10; stampRecords(pc, b1, 10);
  phone.recurring[0].lastDone = '2026-12-05'; phone.recurring[0].updatedAt = 20; stampRecords(phone, b2, 20);
  const r = mergeStates(pc, toCloud(phone, 'phone')).state.recurring[0];
  assert.equal(r.amount, 520000);
  assert.equal(r.lastDone, '2026-12-05');
});

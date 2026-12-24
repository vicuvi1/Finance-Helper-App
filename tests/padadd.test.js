// The phone's number pad: keys, what it offers, the record it makes. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pressKey, padValue, padChoices, padRecord } from '../js/padadd.js';
import { defaultState, normalizeState } from '../js/model.js';

const today = '2026-12-20';
const now = Date.UTC(2026, 11, 20, 12);
const type = (keys) => keys.split(' ').reduce(pressKey, '');

// The same table is in android/…/PadTest.java: both pads must type alike.
const TABLE = [
  ['1 2 0', '120', 12000], ['0 5', '5', 500], [', 5', '0,5', 50], ['1 2 , 5 0 9', '12,50', 1250], ['1 , ,', '1,', 100],
  ['+ 5', '5', 500], ['1 2 0 + + 4 5', '120+45', 16500], ['1 , + 2', '1+2', 300], ['1 2 0 +', '120+', 12000], ['0 0', '0', 0], ['00', '', 0],
  ['5 00', '500', 50000], ['1 + 00', '1+', 100], ['1 , 00', '1,00', 100], ['1 2 3 4 5 6 7 8 9', '12345678', 1234567800],
  ['1 2 del', '1', 100], ['del', '', 0], ['1 2 clear', '', 0], ['1 + 0 7', '1+7', 800], ['x', '', 0],
];
test('keys', () => { for (const [keys, text, bani] of TABLE) { assert.equal(type(keys), text, keys); assert.equal(padValue(type(keys)), bani, keys); } });

const make = (more = {}) => {
  const s = defaultState();
  s.settings.accounts = [
    { id: 'cash', name: 'Wallet', kind: 'cash', currency: 'MDL', start: 50000 },
    { id: 'visa', name: 'Made-up Visa', kind: 'card', currency: 'MDL', start: 2000000 },
    { id: 'eur', name: 'Made-up Euro', kind: 'card', currency: 'EUR', start: 50000 },
    { id: 'btc', name: 'Made-up coin', kind: 'crypto', currency: 'MDL', start: 0 }];
  s.rates = { usd: { MDL: 18, EUR: 0.9 }, fetchedAt: now };
  Object.assign(s, more);
  return normalizeState(s);
};
const cats = (s, t = 'expense') => s.settings.categories.filter((c) => c.type === t).map((c) => c.id);
const rec = (id, o) => ({ id, type: 'expense', date: '2026-12-10', amount: 3500, currency: 'MDL', rate: 1, base: 3500, account: 'cash', category: 'food', note: '', createdAt: 1, updatedAt: 1, ...o });

test('the pad offers your most used categories with their usual card, and what you log again and again', () => {
  const s0 = make();
  const [a, b] = cats(s0).slice(-2);
  const s = make({ tx: [
    rec('1', { category: b, account: 'visa', note: 'Made-up tea' }), rec('2', { category: b, account: 'visa', note: 'Made-up tea', date: '2026-12-11' }), rec('3', { category: a }),
    rec('4', { category: a, date: '2026-01-02' }), rec('5', { category: a, date: '2026-01-03' }), rec('6', { category: a, date: '2026-01-04' }),
  ] });
  const p = padChoices(s, today);
  assert.deepEqual(p.expense.categories.slice(0, 2).map((c) => [c.id, c.account]), [[b, 'visa'], [a, 'cash']], 'old ones do not count');
  assert.equal(p.expense.categories.length, cats(s).length, 'all of them, for More');
  assert.deepEqual(p.accounts.map((x) => x.id), ['cash', 'visa', 'eur']);
  assert.deepEqual(p.repeats.map((r) => [r.name, r.amount, r.account, r.category]), [['Made-up tea', 3500, 'visa', b]]);
  s.settings.accounts.find((x) => x.id === 'visa').archived = true;
  assert.equal(padChoices(s, today).repeats.length, 0, 'its card is gone');
  assert.ok(padChoices(make(), today).expense.categories.length, 'a new user has something to tap');
});

test('the record: what you picked is kept, nothing is guessed over it', () => {
  const s = make();
  const c = cats(s)[3];
  const t = padRecord(s, { amount: 12050, category: c, account: 'visa', note: ' taxi 45 yesterday ', back: 1 }, { today, now, id: 'qa-1', source: 'phone-quick' }).tx;
  assert.deepEqual([t.id, t.type, t.amount, t.base, t.currency, t.account, t.category, t.date, t.note, t.source, t.catBy], ['qa-1', 'expense', 12050, 12050, 'MDL', 'visa', c, '2026-12-19', 'taxi 45 yesterday', 'phone-quick', undefined]);
  const inc = padRecord(s, { type: 'income', amount: 500000, category: cats(s, 'income')[0] }, { today, now }).tx;
  assert.deepEqual([inc.type, inc.category, inc.date], ['income', cats(s, 'income')[0], today]);
  const none = padRecord(s, { amount: 100 }, { today, now }).tx;
  assert.deepEqual([none.category, none.catBy, none.note], ['other', 'auto', '']);
});

test('the record: another currency, and odd input', () => {
  const s = make();
  const e = padRecord(s, { amount: 1000, account: 'eur' }, { today, now }).tx;
  assert.deepEqual([e.currency, e.amount, e.base, e.orig], ['EUR', 1000, 20000, undefined], 'typed in the card\'s own currency');
  const x = padRecord(s, { amount: 1000, currency: 'EUR', account: 'cash' }, { today, now }).tx;
  assert.deepEqual([x.currency, x.amount, x.orig.currency], ['MDL', 20000, 'EUR']);
  assert.equal(padRecord(s, { amount: 1000, currency: 'GBP', account: 'cash' }, { today, now }).ok, false, 'no rate');
  for (const amount of [0, -5, 'abc', undefined, 1e15]) assert.equal(padRecord(s, { amount }, { today, now }).ok, false, String(amount));
  const odd = padRecord(s, { amount: 100, category: 'nope', account: 'nope', back: -4, date: 'bad' }, { today, now }).tx;
  assert.deepEqual([odd.category, odd.account, odd.date], ['other', 'cash', today]);
});

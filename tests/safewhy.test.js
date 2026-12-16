import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeToSpend } from '../js/safespend.js';
import { safeSteps } from '../js/safewhy.js';
import { defaultState } from '../js/model.js';

// Made-up numbers only.
const tx = (date, type, amount, extra = {}) => ({ id: `${date}-${type}-${amount}-${Math.random()}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', ...extra });

function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  s.tx.push(tx('2026-10-01', 'income', 2000000));
  s.recurring = [
    { id: 'net', type: 'expense', amount: 15000, currency: 'MDL', account: 'card', category: 'home', note: 'internet', every: 'month', start: '2026-09-14', lastDone: '2026-09-14' },
    { id: 'pay', type: 'income', amount: 2000000, currency: 'MDL', account: 'card', category: 'work', note: 'retainer', every: 'month', start: '2026-09-20', lastDone: '2026-10-01' },
  ];
  return s;
}

const check = (s, day) => {
  const sf = safeToSpend(s, day);
  const w = safeSteps(sf);
  assert.equal(w.pool, sf.pool, 'the lines add up to the pool');
  assert.equal(w.moneyShare, sf.moneyPerDay, 'pool ÷ days is the money share');
  assert.equal(w.perDay, sf.perDay);
  assert.equal(w.left, w.perDay - w.spentToday);
  assert.equal(w.add[0].list.reduce((a, x) => a + x.amount, 0), sf.liquid, 'accounts add up to spending money');
  for (const x of w.add) assert.ok(Number.isInteger(x.amount), 'bani stay integers');
  return { sf, w };
};

test('the lines add up to Safe to spend: accounts, bills, savings', () => {
  const s = state();
  s.tx.push(tx('2026-10-02', 'transfer', 400000, { from: 'card', to: 'safe' }));
  const { w } = check(s, '2026-10-12');
  assert.deepEqual(w.add.map((x) => x.id), ['accounts', 'bills', 'save']);
  assert.equal(w.add.find((x) => x.id === 'bills').list[0].label, 'internet');
  assert.match(w.words, /until 2026-10-20/);
});

test('spending today is added back, then taken from today\'s share', () => {
  const s = state();
  s.tx.push(tx('2026-10-12', 'expense', 12345));
  const { w } = check(s, '2026-10-12');
  assert.equal(w.add.find((x) => x.id === 'today').amount, 12345);
  assert.equal(w.left, w.perDay - 12345);
});

test('a limit tighter than the money says so', () => {
  const s = state();
  s.settings.limit = { on: true, amount: 100000 };
  const { w } = check(s, '2026-10-12');
  assert.equal(w.byLimit, true);
  assert.match(w.words, /limit/);
});

test('nothing left: no daily share, said plainly', () => {
  const s = state();
  s.settings.accounts.find((a) => a.id === 'card').start = -3000000;
  const { w } = check(s, '2026-10-12');
  assert.ok(w.pool <= 0);
  assert.equal(w.perDay, 0);
  assert.match(w.words, /nothing is left/);
});

test('no result, no steps', () => assert.equal(safeSteps(null), null));

// Money by what it's for (js/layers.js). All data made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { moneyLayers, roleOf, guessRole, roleRows, setRoles } from '../js/layers.js';

const tx = (date, type, amount, extra = {}) => ({ id: `${date}-${type}-${amount}-${Math.random()}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', ...extra });
const acc = (s, id) => s.settings.accounts.find((a) => a.id === id);

// Default accounts: wallet (cash), safe (savings), card. 10 000 MDL a month spent (food) for 3 months.
function state() {
  const s = defaultState();
  acc(s, 'card').start = 2000000; // 20 000
  acc(s, 'safe').start = 3000000; // 30 000
  for (const m of ['2026-07', '2026-08', '2026-09']) s.tx.push(tx(`${m}-10`, 'expense', 1000000));
  s.tx.push(tx('2026-07-01', 'income', 3000000));
  s.tx.push(tx('2026-08-01', 'income', 3000000));
  s.tx.push(tx('2026-09-01', 'income', 3000000));
  return s;
}

test('roles are guessed from what the app knows', () => {
  const s = state();
  s.settings.accounts.push(
    { id: 'btc', name: 'Coins', kind: 'crypto', currency: 'MDL', start: 0, holdings: [] },
    { id: 'biz', name: 'Firm', kind: 'business', currency: 'MDL', start: 0, holdings: [] },
    { id: 'car', name: 'Car fund', kind: 'card', currency: 'MDL', start: 0, holdings: [] },
  );
  s.goals = [{ id: 'g1', name: 'Car', account: 'car', target: 100000 }];
  assert.equal(roleOf(s, acc(s, 'card')), 'spending');
  assert.equal(roleOf(s, acc(s, 'wallet')), 'spending');
  assert.equal(roleOf(s, acc(s, 'safe')), 'safety');
  assert.equal(roleOf(s, acc(s, 'btc')), 'invest');
  assert.equal(roleOf(s, acc(s, 'biz')), 'business');
  assert.equal(roleOf(s, acc(s, 'car')), 'goal');
  assert.match(guessRole(s, acc(s, 'car')).why, /Car/);
  // The Pay-yourself buffer is safety, even a card.
  s.settings.pay = { on: true, buffer: 'wallet', to: 'card', amount: 100000, day: 1 };
  assert.equal(roleOf(s, acc(s, 'wallet')), 'safety');
  // The owner's pick wins.
  acc(s, 'safe').role = 'goal';
  assert.equal(roleOf(s, acc(s, 'safe')), 'goal');
  acc(s, 'safe').role = 'nonsense';
  assert.equal(roleOf(s, acc(s, 'safe')), 'safety');
});

test('setRoles saves only changes, touches them, and "auto" clears the pick', () => {
  const s = state();
  const n = setRoles(s, { card: 'spending', safe: 'goal', wallet: 'auto' }, 5000);
  assert.equal(n, 2, 'card had no pick: picking its guess still counts as a pick');
  assert.equal(acc(s, 'safe').role, 'goal');
  assert.equal(acc(s, 'safe').updatedAt, 5000);
  assert.equal(acc(s, 'wallet').updatedAt, undefined, 'unchanged: not touched');
  assert.equal(setRoles(s, { safe: 'goal' }, 6000), 0);
  assert.equal(setRoles(s, { safe: 'auto' }, 7000), 1);
  assert.equal(acc(s, 'safe').role, null);
  assert.equal(acc(s, 'safe').updatedAt, 7000);
});

test('roleRows says which accounts Safe to spend counts', () => {
  const s = state();
  const rows = roleRows(s, '2026-10-12');
  const r = Object.fromEntries(rows.map((x) => [x.id, x]));
  assert.equal(r.card.safeToSpend, true);
  assert.equal(r.safe.safeToSpend, false);
  assert.equal(r.safe.role, 'safety');
  assert.equal(r.safe.picked, false);
});

test('layers add up to the total; safety covers months of spending; free explains itself', () => {
  const s = state();
  const today = '2026-10-12';
  const L = moneyLayers(s, today);
  const by = Object.fromEntries(L.layers.map((l) => [l.id, l]));
  // card: 20 000 + 90 000 income - 30 000 spent = 80 000; safe 30 000.
  assert.equal(L.total, 11000000);
  assert.equal(by.spending.amount, 8000000);
  assert.equal(by.safety.amount, 3000000);
  assert.equal(L.layers.reduce((a, l) => a + l.amount, 0), L.total);
  assert.deepEqual(L.layers.map((l) => l.id), ['spending', 'safety', 'goals', 'invest', 'business']);
  // 10 000 a month → target 60 000, safety covers 3 months.
  assert.equal(L.monthly, 1000000);
  assert.equal(L.safetyTarget, 6000000);
  assert.equal(L.safetyMonths, 3);
  assert.equal(L.safetyShort, 3000000);
  // Free = total − needed − safety target (kept 30 000 + short 30 000) − goals (none).
  assert.ok(L.free > 0);
  assert.equal(L.free, L.total - L.needed - 6000000);
  assert.equal(L.parts[0].amount, L.total);
  assert.equal(L.parts.reduce((a, p) => a + p.amount, 0), L.free);
  assert.ok(L.parts.some((p) => p.id === 'safetyShort' && p.amount === -3000000));
  assert.ok(L.parts.every((p, i) => i === 0 || p.amount < 0), 'only what is taken away is listed after the total');
});

test('goals: goal accounts, reserved and hand-added money are set aside; free never below zero', () => {
  const s = state();
  s.settings.accounts.push({ id: 'trip', name: 'Trip', kind: 'card', currency: 'MDL', start: 500000, holdings: [] });
  s.goals = [
    { id: 'g1', name: 'Trip', account: 'trip', target: 1000000 },
    { id: 'g2', name: 'Bike', account: 'manual', saved: 300000, target: 200000 }, // capped at its target
    { id: 'g3', name: 'Old', account: 'manual', saved: 900000, target: 900000, doneAt: 1 }, // reached: not counted
    { id: 'g4', name: 'Emergency fund', account: 'manual', saved: 700000, target: 700000, emergency: true }, // safety
  ];
  const L = moneyLayers(s, '2026-10-12');
  assert.equal(L.layers.find((l) => l.id === 'goals').amount, 500000);
  assert.equal(L.goalsSetAside, 500000 + 200000);
  // Nothing much left: free stays at 0.
  acc(s, 'card').start = -9000000;
  const poor = moneyLayers(s, '2026-10-12');
  assert.equal(poor.free, 0);
});

test('business and crypto are not free to plan with; foreign money is converted', () => {
  const s = state();
  s.rates = { date: '2026-10-12', usd: { MDL: 17, EUR: 0.9 } };
  s.settings.accounts.push(
    { id: 'biz', name: 'Firm', kind: 'business', currency: 'MDL', start: 4000000, holdings: [] },
    { id: 'usd', name: 'Dollars', kind: 'card', currency: 'USD', start: 10000, holdings: [], role: 'invest' },
  );
  const L = moneyLayers(s, '2026-10-12');
  const by = Object.fromEntries(L.layers.map((l) => [l.id, l]));
  assert.equal(by.business.amount, 4000000);
  assert.equal(by.invest.amount, 170000, '100 USD at 17 = 1 700 MDL');
  assert.equal(L.total, 11000000 + 4000000 + 170000);
  assert.ok(L.parts.some((p) => p.id === 'business' && p.amount === -4000000));
  assert.ok(L.parts.some((p) => p.id === 'invest' && p.amount === -170000));
});

test('no history: no safety target, months unknown', () => {
  const s = defaultState();
  const L = moneyLayers(s, '2026-10-12');
  assert.equal(L.safetyTarget, 0);
  assert.equal(L.safetyMonths, null);
  assert.equal(L.free, 0);
});

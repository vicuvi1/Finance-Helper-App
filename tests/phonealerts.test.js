import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneAlerts } from '../js/phonealerts.js';
import { defaultState } from '../js/model.js';

test('phone alerts: a bill due tomorrow and a budget at 80%, with ids that stay the same', () => {
  const s = defaultState();
  const acc = s.settings.accounts[0].id;
  const food = s.settings.categories.find((c) => c.type === 'expense');
  food.budget = 100000;
  s.tx.push({ id: 'a', date: '2026-11-10', type: 'expense', amount: 85000, currency: 'MDL', account: acc, category: food.id, note: 'made-up', createdAt: 1, updatedAt: 1 });
  s.tx.push({ id: 'in', date: '2026-11-01', type: 'income', amount: 5000000, currency: 'MDL', account: acc, category: 'other-in', note: 'made-up', createdAt: 1, updatedAt: 1 });
  s.recurring = [{ id: 'rent', type: 'expense', amount: 300000, currency: 'MDL', account: acc, category: 'other', note: 'Made-up rent', every: 'month', start: '2026-11-23', lastDone: '2026-11-22', auto: false, paused: false, updatedAt: 1 }];
  const a = phoneAlerts(s, '2026-11-22');
  const ids = a.map((x) => x.id);
  assert.ok(ids.includes('bill:rent:2026-11-23:soon'), ids.join());
  assert.ok(ids.some((x) => x.startsWith(`budget:${food.id}:2026-11:80`)));
  assert.match(a.find((x) => x.id.startsWith('bill:')).title, /due tomorrow/);
  assert.deepEqual(phoneAlerts(s, '2026-11-22').map((x) => x.id), ids, 'same ids when asked again');
});

test('phone alerts: "money gets tight" with what to move from savings, shown once (same id)', () => {
  const s = defaultState();
  // 2 000 on the card, 20 000 in Safe, 100 lei a day of made-up spending, rent 1 500 on the 10th.
  s.settings.accounts.find((a) => a.id === 'card').start = 200000 + 100 * 10000;
  s.settings.accounts.find((a) => a.id === 'safe').start = 2000000;
  for (let d = 0; d < 100; d++) {
    const date = new Date(Date.UTC(2026, 7, 30 + d)).toISOString().slice(0, 10);
    s.tx.push({ id: `x${d}`, date, type: 'expense', amount: 10000, currency: 'MDL', rate: 1, base: 10000, account: 'card', category: 'food', note: '', createdAt: 1, updatedAt: 1 });
  }
  s.recurring = [
    { id: 'rent', type: 'expense', amount: 150000, currency: 'MDL', account: 'card', category: 'home', note: 'Made-up rent', every: 'month', start: '2026-12-10', updatedAt: 1 },
    { id: 'pay', type: 'income', amount: 1200000, currency: 'MDL', account: 'card', category: 'work', note: 'Made-up salary', every: 'month', start: '2026-12-15', updatedAt: 1 },
  ];
  const a = phoneAlerts(s, '2026-12-07');
  const t = a.find((x) => x.id === 'tight:2026-12-10');
  assert.ok(t, a.map((x) => x.id).join());
  assert.equal(t.title, 'Money gets tight on the 10th');
  assert.match(t.body.replace(/\s/g, ' '), /^Move 700 MDL from Safe on the 8th\./);
  assert.ok(!a.some((x) => x.id.startsWith('low:')), 'one warning, not two');
  assert.ok(phoneAlerts(s, '2026-12-07').some((x) => x.id === t.id), 'same id when asked again');
});

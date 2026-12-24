// Payments caught by the Android app and not answered yet, shown in To check. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readWaiting, waitingRows, saveWaiting } from '../js/phonewait.js';
import { defaultState, normalizeState } from '../js/model.js';

const today = '2026-12-20';
const now = new Date(2026, 11, 20, 12).getTime();
const state = () => {
  const s = defaultState();
  s.settings.accounts = [{ id: 'visa', name: 'Made-up Visa', kind: 'card', currency: 'MDL', last4: '4821', start: 0 }, { id: 'wallet', name: 'Wallet', kind: 'cash', currency: 'MDL', start: 0 }];
  return normalizeState(s);
};
const pay = { id: 'a', text: 'Plata 120,50 MDL la Made-up Shop, card *4821', at: now - 26 * 3600000 };

test('the list from the phone: newest first, odd things left out', () => {
  assert.deepEqual(readWaiting(JSON.stringify([pay, { id: 'b', text: 'x', at: now }, null, { id: 'c' }])).map((x) => x.id), ['b', 'a']);
  for (const bad of [undefined, '', '{', '{}', 'null']) assert.deepEqual(readWaiting(bad), []);
});

test('each one shows what it would be saved as, on its own day; an advert says why not', () => {
  const s = state();
  const [a, b, c] = waitingRows(s, [pay, { id: 'b', text: 'Oferta! Cashback pana la 500 MDL', at: now }, { id: 'c', text: 'Retragere 500 MDL, card *4821', at: now }], { now, today });
  assert.deepEqual([a.p.note, a.p.amount, a.p.account, a.date], ['Made-up Shop', 12050, 'visa', '2026-12-19']);
  assert.equal(b.p, undefined);
  assert.match(b.why, /advert/);
  assert.equal(c.p.kind, 'transfer');
  assert.equal(s.tx.length, 0, 'looking saves nothing');
});

test('Save keeps what you picked, once, even if the notification saved it too', () => {
  const s = state();
  const cat = s.settings.categories.filter((c) => c.type === 'expense').at(-1).id;
  const r = saveWaiting(s, pay, { category: cat, account: 'wallet', now, today });
  assert.equal(r.ok, true);
  assert.deepEqual([r.tx.category, r.tx.account, r.tx.date, r.tx.review], [cat, 'wallet', '2026-12-19', undefined]);
  const again = saveWaiting(s, pay, { category: cat, now, today });
  assert.deepEqual([again.ok, again.already, s.tx.length], [false, true, 1]);
});

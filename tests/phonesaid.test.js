// The Android app's notifications: after a payment, Undo, Change, Paid. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { savedNote, crossed, undoSaved, changeSaved, payBill, canPay } from '../js/phonesaid.js';
import { phoneAlerts } from '../js/phonealerts.js';
import { defaultState, normalizeState } from '../js/model.js';
import { dueItems, upcomingItems } from '../js/recurring.js';
import { paymentRecord } from '../js/phonepay.js';

const today = '2026-12-20';
const now = Date.UTC(2026, 11, 20, 12);
const n = (s) => String(s).replace(/\s/g, ' ');
const rule = (o = {}) => ({ id: 'rent', type: 'expense', amount: 300000, currency: 'MDL', account: 'visa', category: 'home', note: 'Made-up rent', every: 'month', start: '2026-12-21', updatedAt: 1, ...o });
const make = (more = {}) => {
  const s = defaultState();
  s.settings.accounts = [
    { id: 'visa', name: 'Made-up Visa', kind: 'card', currency: 'MDL', start: 2000000, last4: '4821' },
    { id: 'eur', name: 'Made-up Euro', kind: 'card', currency: 'EUR', start: 50000 },
    { id: 'cash', name: 'Wallet', kind: 'cash', currency: 'MDL', start: 50000 }];
  s.rates = { usd: { MDL: 18, EUR: 0.9 }, fetchedAt: now };
  Object.assign(s, more);
  return normalizeState(s);
};
const pay = (s, text = 'Plata 120,00 MDL la MADE-UP FOOD MARKET, card *4821', extra = {}) => {
  const r = paymentRecord(s, { text, at: now, ...extra }, { now, today, dayOf: () => today });
  assert.ok(r.ok, r.why);
  s.tx.push(r.tx);
  return r.tx;
};

test('after a payment: the amount and shop, the category, what is left today, and what Change offers', () => {
  const s = make();
  const t = pay(s);
  const x = savedNote(s, t, today);
  assert.match(n(x.title), /^✅ 120 MDL · Made-Up Food Market$/i);
  assert.match(n(x.body), /left today$/);
  assert.match(x.big, /Made-up Visa/);
  assert.equal(x.warn, null);
  assert.ok(x.undo && x.change && x.categories.length > 1 && x.accounts.length === 3);
  const move = pay(s, 'Retragere numerar 300 MDL ATM, card *4821');
  const m = savedNote(s, move, today);
  assert.match(m.body, /Made-up Visa → Wallet/);
  assert.equal(m.change, false, 'a move is only undone');
});

test('a budget warning comes with the payment that crosses it, once, with the hourly alert\'s id', () => {
  const s = make();
  const t0 = pay(s);
  const c = s.settings.categories.find((x) => x.id === t0.category);
  c.budget = 20000;
  assert.equal(crossed(s, t0, today), null, '60%');
  const t1 = pay(s, 'Plata 50,00 MDL la MADE-UP FOOD MARKET, card *4821', { confirm: true, category: c.id });
  const w = crossed(s, t1, today);
  assert.equal(w.level, 'near');
  assert.equal(w.id, `budget:${c.id}:2026-12:80`);
  assert.ok(phoneAlerts(s, today).some((a) => a.id === w.id && a.open === 'budgets'));
  const t2 = pay(s, 'Plata 5,00 MDL la MADE-UP FOOD MARKET, card *4821', { confirm: true, category: c.id });
  assert.equal(crossed(s, t2, today), null, 'said once');
  const t3 = pay(s, 'Plata 40,00 MDL la MADE-UP FOOD MARKET, card *4821', { confirm: true, category: c.id });
  assert.equal(crossed(s, t3, today).level, 'over');
  s.settings.budgetWarn = false;
  assert.equal(crossed(s, t3, today), null, 'warnings off');
});

test('the monthly limit warns too', () => {
  const s = make();
  s.settings.limit = { on: true, amount: 10000 };
  const t = pay(s);
  const w = crossed(s, t, today);
  assert.equal(w.id, 'limit:2026-12:over');
  assert.match(n(w.text), /Over your 100 MDL limit for the month, by 20 MDL/);
});

test('Undo and Change reach only what this phone saved lately', () => {
  const s = make();
  s.tx.push({ id: 'mine', type: 'expense', date: today, amount: 5000, currency: 'MDL', rate: 1, base: 5000, account: 'visa', category: 'food', note: 'typed', createdAt: now, updatedAt: now });
  assert.equal(undoSaved(s, 'mine', now).ok, false);
  assert.equal(changeSaved(s, 'mine', { note: 'x' }, now).ok, false);
  const t = pay(s);
  assert.equal(undoSaved(s, t.id, now + 8 * 86400000).ok, false, 'a week later: in the app');
  assert.equal(undoSaved(s, t.id, now + 1000).ok, true);
  assert.ok(s.deleted[t.id] && !s.tx.some((x) => x.id === t.id));
  assert.equal(undoSaved(s, t.id, now + 2000).text, 'Already removed.');
  assert.equal(paymentRecord(s, { text: 'Plata 120,00 MDL la MADE-UP FOOD MARKET, card *4821', at: now }, { now, today, dayOf: () => today }).ok, false, 'the queue sending it again brings nothing back');
});

test('Change: category, amount and note; a card in another currency converts', () => {
  const s = make();
  const t = pay(s);
  const other = s.settings.categories.find((c) => c.type === 'expense' && c.id !== t.category).id;
  const a = changeSaved(s, t.id, { category: other, amount_set: 9000, note: 'Made-up lunch', account: 'visa' }, now + 1).tx;
  assert.deepEqual([a.category, a.amount, a.base, a.note, a.review, a.catBy], [other, 9000, 9000, 'Made-up lunch', undefined, 'you']);
  const e = changeSaved(s, t.id, { account: 'eur' }, now + 2).tx;
  assert.deepEqual([e.currency, e.amount, e.base, e.orig.amount, e.orig.currency], ['EUR', 450, 9000, 9000, 'MDL']);
  const back = changeSaved(s, t.id, { account: 'cash' }, now + 3).tx;
  assert.deepEqual([back.currency, back.amount, back.base, back.orig], ['MDL', 9000, 9000, undefined]);
  assert.equal(changeSaved(s, t.id, { category: 'nope', amount_set: -5 }, now + 4).tx.amount, 9000, 'odd input changes nothing');
  assert.equal(s.tx.length, 1);
});

test('Paid: the bill is recorded once, today when paid ahead; Undo makes it due again', () => {
  const s = make({ recurring: [rule({ lastDone: '2026-11-21', start: '2026-11-21' })] });
  const a = phoneAlerts(s, today).find((x) => x.bill);
  assert.deepEqual([a.bill, a.pay, a.open], [{ rule: 'rent', date: '2026-12-21' }, 'Paid', 'plan']);
  const r = payBill(s, 'rent', '2026-12-21', { now, today });
  assert.deepEqual([r.tx.id, r.tx.date, r.tx.amount, r.tx.account, r.tx.recurring], ['rec-rent-2026-12-21', today, 300000, 'visa', 'rent']);
  assert.equal(s.recurring[0].lastDone, '2026-12-21');
  assert.match(payBill(s, 'rent', '2026-12-21', { now, today }).text, /already marked as paid/);
  assert.equal(s.tx.length, 1);
  assert.ok(!phoneAlerts(s, today).some((x) => x.bill));
  assert.equal(undoSaved(s, r.tx.id, now + 1000).ok, true);
  assert.equal(s.recurring[0].lastDone, '2026-11-21');
  assert.equal(upcomingItems(s, today, 3).length, 1, 'due again');
  const again = payBill(s, 'rent', '2026-12-21', { now: now + 500, today });
  assert.ok(again.tx.updatedAt > now + 1000 && !s.deleted[again.tx.id], 'newer than the deletion on every device');
});

test('Paid: an earlier unpaid month stays due; one already in your records is linked, not added twice', () => {
  const s = make({ recurring: [rule({ start: '2026-11-19' })] });
  assert.equal(dueItems(s, today).length, 2);
  assert.ok(payBill(s, 'rent', '2026-12-19', { now, today }).ok);
  assert.deepEqual(dueItems(s, today).map((x) => x.date), ['2026-11-19']);
  const b = make({ recurring: [rule({ start: '2026-12-19' })] });
  const t = pay(b, 'Plata 3000,00 MDL la MADE-UP RENT, card *4821', { confirm: true, category: 'home' });
  const r = payBill(b, 'rent', '2026-12-19', { now, today });
  assert.equal(r.linked, true);
  assert.deepEqual([b.tx.length, b.tx[0].id, b.tx[0].recurDate], [1, t.id, '2026-12-19']);
});

test('Paid: another currency converts; without a rate, or for something that is not a bill, there is no button', () => {
  const s = make({ recurring: [rule({ amount: 1000, currency: 'EUR', note: 'Made-up music' })] });
  const r = payBill(s, 'rent', '2026-12-21', { now, today });
  assert.deepEqual([r.tx.currency, r.tx.amount, r.tx.orig.currency], ['MDL', 20000, 'EUR']);
  const no = make({ recurring: [rule({ amount: 1000, currency: 'GBP' })] });
  assert.equal(canPay(no, no.recurring[0], '2026-12-21'), false);
  assert.ok(phoneAlerts(no, today).every((x) => !x.bill));
  assert.equal(payBill(s, 'gone', '2026-12-21', { now, today }).ok, false);
  assert.equal(payBill(s, 'rent', '2026-12-22', { now, today }).ok, false, 'not a date of the bill');
});

test('your pay: "It arrived" on the day, not before', () => {
  const s = make({ recurring: [rule({ id: 'pay', type: 'income', category: s0().income, amount: 1500000, note: 'Made-up pay', start: '2026-12-20' })] });
  const a = phoneAlerts(s, today).find((x) => x.bill);
  assert.equal(a.pay, 'It arrived');
  assert.equal(payBill(s, 'pay', '2026-12-20', { now, today }).tx.type, 'income');
  assert.ok(!phoneAlerts(make({ recurring: [rule({ id: 'pay', type: 'income', amount: 1500000, start: '2026-12-21' })] }), today).some((x) => x.bill));
});
function s0() { return { income: defaultState().settings.categories.find((c) => c.type === 'income').id }; }

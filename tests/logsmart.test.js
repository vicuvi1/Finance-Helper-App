// What the Log table learns from your own records. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { complete } from '../js/logsmart.js';

const tx = (id, date, note, amount, o = {}) => ({ id, type: 'expense', date, note, amount, currency: 'MDL', category: 'food', account: 'card', createdAt: Number(id.replace(/\D/g, '')) || 0, ...o });
const state = () => ({ tx: [
  tx('t1', '2026-05-02', 'Linella', 18000),
  tx('t2', '2026-05-09', 'linella', 18000),
  tx('t3', '2026-05-16', 'Linella', 41200, { account: 'cash' }),
  tx('t4', '2026-05-20', 'Linella', 18000),
  tx('t5', '2026-05-21', 'lidl', 9000),
  tx('t6', '2026-05-22', 'lift repair', 50000, { category: 'home' }),
  tx('t7', '2026-05-23', 'lift repair', 50000, { category: 'home' }),
  tx('t8', '2024-01-01', 'library', 100), tx('t9', '2024-01-02', 'library', 100),
] });

test('complete: the note you log most that starts so, with its usual amount, category and account', () => {
  const c = complete(state(), 'lin', { today: '2026-05-25' });
  assert.equal(c.note, 'Linella');
  assert.equal(c.rest, 'ella');
  assert.equal(c.amount, 18000);
  assert.equal(c.account, 'card');
  assert.equal(c.category, 'food');
  assert.equal(c.count, 4);
});

test('complete: two letters at least, a note logged twice, the last year only, never a finished word', () => {
  const s = state();
  assert.equal(complete(s, 'l', { today: '2026-05-25' }), null);
  assert.equal(complete(s, 'lid', { today: '2026-05-25' }), null, 'logged once');
  assert.equal(complete(s, 'lib', { today: '2026-05-25' }), null, 'too long ago');
  assert.equal(complete(s, 'linella', { today: '2026-05-25' }), null, 'nothing left to finish');
  assert.equal(complete(s, 'li', { today: '2026-05-25' }).note, 'Linella', 'the most logged of "li…"');
  assert.equal(complete(s, 'lif', { today: '2026-05-25' }).category, 'home');
  assert.equal(complete(s, '12 li', { today: '2026-05-25' }), null, 'a line with a number is the smart line');
});

import { likelyNow, usualAccount } from '../js/logsmart.js';

test('likelyNow: what you log on this weekday, not what is already logged today', () => {
  // 2026-05-25 is a Monday.
  const s = { tx: [
    tx('a1', '2026-05-18', 'bus', 600), tx('a2', '2026-05-11', 'bus', 600), tx('a3', '2026-05-04', 'bus', 600),
    tx('b1', '2026-05-18', 'lunch', 9000), tx('b2', '2026-05-11', 'lunch', 8500),
    tx('c1', '2026-05-18', 'cinema', 12000),
    tx('d1', '2026-05-19', 'gym', 30000), tx('d2', '2026-05-12', 'gym', 30000),
    tx('e1', '2026-05-18', 'coffee', 3500), tx('e2', '2026-05-11', 'coffee', 3500), tx('e3', '2026-05-25', 'Coffee', 3500),
  ] };
  const l = likelyNow(s, { today: '2026-05-25' });
  assert.deepEqual(l.map((x) => x.note), ['bus', 'lunch']);
  assert.equal(l[0].amount, 600);
  assert.equal(l[0].approx, false);
  assert.equal(l[1].approx, true, 'lunch costs about the same, not exactly');
});

test('likelyNow: a morning habit is not offered in the evening when the records say when', () => {
  const at = (date, h) => new Date(`${date}T${String(h).padStart(2, '0')}:10:00`).getTime();
  const s = { tx: [
    tx('a1', '2026-05-18', 'bus', 600, { createdAt: at('2026-05-18', 8) }), tx('a2', '2026-05-11', 'bus', 600, { createdAt: at('2026-05-11', 9) }),
  ] };
  assert.equal(likelyNow(s, { today: '2026-05-25', hour: 8 }).length, 1);
  assert.equal(likelyNow(s, { today: '2026-05-25', hour: 20 }).length, 0);
});

test('usualAccount: the account you pay this shop with', () => {
  const s = { settings: { accounts: [{ id: 'card' }, { id: 'cash' }, { id: 'old', archived: true }] }, tx: [
    tx('t1', '2026-05-02', 'Linella', 100), tx('t2', '2026-05-09', 'linella', 100, { account: 'cash' }), tx('t3', '2026-05-16', 'Linella', 100),
    tx('t4', '2026-05-17', 'kiosk', 100, { account: 'cash' }),
    tx('t5', '2026-05-17', 'bakery', 100, { account: 'old' }), tx('t6', '2026-05-18', 'bakery', 100, { account: 'old' }),
  ] };
  assert.equal(usualAccount(s, ' LINELLA '), 'card');
  assert.equal(usualAccount(s, 'kiosk'), null, 'once is not a habit');
  assert.equal(usualAccount(s, 'bakery'), null, 'an archived account is never offered');
  assert.equal(usualAccount(s, ''), null);
});

import { splitMany } from '../js/logsmart.js';

test('splitMany: several records in one line or several lines', () => {
  assert.deepEqual(splitMany('coffee 35, taxi 60, linella 412'), ['coffee 35', 'taxi 60', 'linella 412']);
  assert.deepEqual(splitMany('coffee 35\ntaxi 60\n\n'), ['coffee 35', 'taxi 60']);
  assert.deepEqual(splitMany('35 coffee; 60 taxi'), ['35 coffee', '60 taxi']);
  assert.deepEqual(splitMany('milk, bread 40'), ['milk, bread 40'], 'a comma inside one note');
  assert.deepEqual(splitMany('1,5 tea'), ['1,5 tea'], 'a decimal comma');
  assert.deepEqual(splitMany('45 coffee'), ['45 coffee']);
});

import { readAmount } from '../js/quickadd.js';

test('readAmount: an amount box that may name a currency', () => {
  assert.deepEqual(readAmount('20 usd'), { amount: 2000, currency: 'USD' });
  assert.deepEqual(readAmount('15€'), { amount: 1500, currency: 'EUR' });
  assert.deepEqual(readAmount('$45.50'), { amount: 4550, currency: 'USD' });
  assert.deepEqual(readAmount('eur 12'), { amount: 1200, currency: 'EUR' });
  assert.deepEqual(readAmount('120+45'), { amount: 16500, currency: null });
  assert.deepEqual(readAmount('300 lei'), { amount: 30000, currency: 'MDL' });
  assert.equal(readAmount('abc'), null);
  assert.equal(readAmount(''), null);
});

import { cleanKey, shortcutFor, addShortcut, removeShortcut, shortcuts } from '../js/logsmart.js';

test('your own shortcuts: a word of yours stands for a whole record', () => {
  const s = { settings: { currency: 'MDL', accounts: [{ id: 'cash', currency: 'MDL' }, { id: 'old', archived: true }] }, tx: [] };
  assert.equal(cleanKey(' K '), 'k');
  assert.equal(cleanKey('35'), '', 'a number is an amount, never a shortcut');
  assert.equal(cleanKey('my word'), 'myword');
  assert.equal(cleanKey('a,b'), '');
  const rec = { type: 'expense', note: 'coffee', amount: 3500, account: 'cash', category: 'food' };
  const a = addShortcut(s, 'K', rec, 1000);
  assert.equal(a.key, 'k');
  assert.equal(shortcutFor(s, 'k ').note, 'coffee');
  assert.equal(shortcutFor(s, 'ko'), null, 'only the whole word');
  addShortcut(s, 'k', { ...rec, amount: 4000 }, 2000);
  assert.equal(shortcuts(s).length, 1, 'the same word is replaced');
  assert.equal(shortcutFor(s, 'k').amount, 4000);
  addShortcut(s, 'x', { ...rec, account: 'old' }, 3000);
  assert.equal(shortcutFor(s, 'x'), null, 'its account is archived');
  assert.equal(addShortcut(s, 'm', { type: 'transfer' }, 4000), null);
  removeShortcut(s, shortcuts(s).find((x) => x.key === 'k').id);
  assert.equal(shortcutFor(s, 'k'), null);
});

import { topCategories } from '../js/logsmart.js';
import { readDay } from '../js/quickadd.js';

test('topCategories: the most used of a type, live ones only', () => {
  const s = { settings: { categories: [{ id: 'food', type: 'expense' }, { id: 'bus', type: 'expense' }, { id: 'old', type: 'expense', archived: true }, { id: 'work', type: 'income' }] }, tx: [
    tx('a', '2026-05-01', 'x', 1, { category: 'bus' }), tx('b', '2026-05-02', 'x', 1, { category: 'bus' }), tx('c', '2026-05-02', 'x', 1),
    tx('d', '2026-05-03', 'x', 1, { category: 'old' }), tx('e', '2026-05-03', 'x', 1, { category: 'old' }), tx('f', '2026-05-03', 'x', 1, { category: 'old' }),
    tx('g', '2026-05-03', 'x', 1, { type: 'income', category: 'work' }), tx('h', '2025-01-03', 'x', 1), tx('i', '2025-01-03', 'x', 1),
  ] };
  assert.deepEqual(topCategories(s, 'expense', { today: '2026-05-25' }), ['bus', 'food']);
  assert.deepEqual(topCategories(s, 'income', { today: '2026-05-25' }), ['work']);
});

test('readDay: a date box in plain words', () => {
  const o = { today: '2026-05-25', base: '2026-05-10' }; // today is a Monday
  assert.equal(readDay('12', o), '2026-05-12');
  assert.equal(readDay('31', { ...o, base: '2026-04-10' }), null, 'April has 30 days');
  assert.equal(readDay('3.4', o), '2026-04-03');
  assert.equal(readDay('2026-01-07', o), '2026-01-07');
  assert.equal(readDay('7/1/2026', o), '2026-01-07');
  assert.equal(readDay('yesterday', o), '2026-05-24');
  assert.equal(readDay('today', o), '2026-05-25');
  assert.equal(readDay('fri', o), '2026-05-22');
  assert.equal(readDay('coffee', o), null);
  assert.equal(readDay('', o), null);
});

import { similarOthers, sameForOthers } from '../js/logsmart.js';

test('"Do the same for the others": records with the same note take the new category', () => {
  const s = { tx: [
    tx('a', '2026-05-01', 'Linella', 100, { category: 'home' }),
    tx('b', '2026-05-02', 'linella ', 100, { category: 'other', sub: 's1' }), tx('c', '2026-05-03', 'LINELLA', 100, { category: 'other' }),
    tx('d', '2026-05-04', 'linella', 100, { category: 'home' }), tx('e', '2026-05-05', 'linella', 100, { category: 'other', splits: [{}] }),
    tx('f', '2026-05-06', 'lidl', 100, { category: 'other' }), tx('g', '2026-05-06', 'linella', 100, { type: 'income', category: 'other-in' }),
  ] };
  assert.deepEqual(similarOthers(s, s.tx[0]).map((x) => x.id), ['b', 'c']);
  assert.equal(sameForOthers(s, s.tx[0], 9000), 2);
  assert.equal(s.tx[1].category, 'home');
  assert.equal(s.tx[1].sub, undefined, 'a subcategory of the old category is dropped');
  assert.equal(s.tx[4].category, 'other', 'a split record keeps its lines');
  assert.equal(similarOthers(s, s.tx[0]).length, 0);
});

import { dayBars, paceVsLast } from '../js/logsmart.js';

test('dayBars and paceVsLast: the month at a glance', () => {
  const s = { tx: [
    tx('a', '2026-05-01', 'x', 1000, { base: 1000 }), tx('b', '2026-05-01', 'x', 500, { base: 500 }), tx('c', '2026-05-03', 'x', 9000, { base: 9000 }),
    tx('d', '2026-05-03', 'salary', 500000, { type: 'income', base: 500000 }),
    tx('e', '2026-04-02', 'x', 7000, { base: 7000 }), tx('f', '2026-04-20', 'x', 3000, { base: 3000 }),
  ] };
  const bars = dayBars(s, '2026-05', '2026-05-04');
  assert.deepEqual(bars.map((b) => b.spent), [1500, 0, 9000, 0]);
  assert.equal(dayBars(s, '2026-04', '2026-05-04').length, 30, 'a past month shows every day');
  assert.deepEqual(paceVsLast(s, '2026-05-04'), { day: 4, last: 7000, now: 10500 });
  assert.equal(paceVsLast({ tx: [] }, '2026-05-04'), null);
});

import { parseQuick as pq } from '../js/quickadd.js';
import { defaultState as ds, normalizeState as ns } from '../js/model.js';

test('quick add reads "150 sun cream" as a note and "1 200 rent" as one amount', () => {
  const s = ns(ds());
  const a = pq(s, '150 sun cream', { today: '2026-12-24' });
  assert.equal(a.ok, true);
  assert.equal(a.tx.note, 'sun cream');
  assert.equal(a.tx.date, '2026-12-24');
  assert.equal(pq(s, '150 cream sun', { today: '2026-12-24' }).tx.date, '2026-12-20', 'a weekday as the last word is still a day');
  assert.equal(pq(s, '150 cream on sun', { today: '2026-12-24' }).tx.date, '2026-12-20');
  assert.equal(pq(s, '150 sunday market cream', { today: '2026-12-24' }).tx.date, '2026-12-20', 'spelled long, it is a day anywhere');
  const b = pq(s, '1 200 rent', { today: '2026-12-24' });
  assert.equal(b.ok, true);
  assert.equal(b.tx.amount, 120000);
  assert.equal(b.tx.note, 'rent');
  assert.equal(pq(s, '12 500,50 car', { today: '2026-12-24' }).tx.amount, 1250050);
});

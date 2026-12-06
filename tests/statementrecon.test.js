// A statement's closing balance against the app (js/bank.js closingBalance, js/reconcile.js
// statementCheck / statementText). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { guessMapping, parseStatement, closingBalance, FIELDS } from '../js/bank.js';
import { statementCheck, statementText, reconsOf } from '../js/reconcile.js';
import { lastChecked } from '../js/lastcheck.js';

const fmt = (c) => `${c / 100} MDL`;

function fresh() {
  const s = defaultState();
  s.tx = [];
  s.meta = {};
  return s;
}

test('the balance column is found (CSV and the PDF reader\'s rows) but never taken as the amount', () => {
  assert.ok(FIELDS.some((f) => f.id === 'balance'));
  const g = guessMapping([['Data', 'Descriere', 'Suma', 'Sold']]);
  assert.deepEqual(g.map, { date: 0, desc: 1, amount: 2, balance: 3 });
  const pdf = guessMapping([['Date', 'Description', 'Amount', 'Amount 2', 'Balance', 'Currency']]);
  assert.equal(pdf.map.balance, 4);
  assert.equal(pdf.map.amount, 2);
});

test('closing balance: the last day\'s row, oldest-first or newest-first', () => {
  assert.equal(closingBalance([]), null);
  assert.deepEqual(closingBalance([{ date: '2026-11-01', balance: 100 }, { date: '2026-11-30', balance: 50 }, { date: '2026-11-30', balance: 40 }]), { date: '2026-11-30', balance: 40 });
  assert.deepEqual(closingBalance([{ date: '2026-11-30', balance: 40 }, { date: '2026-11-30', balance: 50 }, { date: '2026-11-01', balance: 100 }]), { date: '2026-11-30', balance: 40 });
});

test('parseStatement returns the closing balance; matching the app saves a point', () => {
  const s = fresh();
  s.tx.push({ id: 'start', createdAt: 1, updatedAt: 1, type: 'income', amount: 100000, currency: 'MDL', rate: 1, base: 100000, date: '2026-10-31', account: 'card', category: 'other-in', note: 'Made-up start' });
  const rows = [['Data', 'Descriere', 'Suma', 'Sold'], ['02.11.2026', 'Made-up Shop', '-150,00', '850,00'], ['05.11.2026', 'Made-up Cafe', '-50,00', '800,00']];
  const res = parseStatement(rows, guessMapping(rows), s, { account: 'card' });
  assert.deepEqual(res.closing, { date: '2026-11-05', balance: 80000 });
  s.tx.push(...res.tx);
  const r = statementCheck(s, 'card', res.closing, { now: 10, id: 'pt' });
  assert.equal(r.diff, 0);
  assert.equal(statementText(r, fmt), 'Matches the bank ✓');
  assert.equal(reconsOf(s, 'card').length, 1);
  assert.equal(lastChecked(s, 'card'), '2026-11-05');
  // The same statement again: no second point.
  statementCheck(s, 'card', res.closing, { now: 11 });
  assert.equal(reconsOf(s, 'card').length, 1);
});

test('off by an amount: the record logged twice is named', () => {
  const s = fresh();
  const t = (id, amount, date, note) => ({ id, createdAt: 1, updatedAt: 1, type: 'expense', amount, currency: 'MDL', rate: 1, base: amount, date, account: 'card', category: 'food', note });
  s.tx.push({ ...t('in', 100000, '2026-11-01', 'Made-up pay'), type: 'income', category: 'other-in' });
  s.tx.push(t('a', 12000, '2026-11-03', 'Made-up Shop'), t('b', 12000, '2026-11-03', 'Made-up Shop'));
  const r = statementCheck(s, 'card', { date: '2026-11-05', balance: 88000 }, { now: 5 });
  assert.equal(r.diff, 12000); // the bank has 120 more: one shop record is a repeat
  assert.deepEqual(r.suspects.map((x) => x.id).sort(), ['a', 'b']); // either one is the repeat
  assert.equal(statementText(r, fmt), 'Off by 120 MDL: maybe these 2 records');
  assert.equal(statementText({ diff: 300, suspects: [{}], missing: [] }, fmt), 'Off by 3 MDL: maybe this record');
  assert.equal(statementText({ diff: -500, suspects: [], missing: [] }, fmt), 'Off by 5 MDL: open Reconcile to find it');
  assert.equal(statementText({ diff: -500, suspects: [{}, {}], missing: [] }, fmt), 'Off by 5 MDL: maybe these 2 records');
  assert.equal(statementCheck(s, 'card', null), null);
  assert.equal(statementCheck(s, 'nope', { date: '2026-11-05', balance: 1 }), null);
});

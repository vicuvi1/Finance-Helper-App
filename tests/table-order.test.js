// Tests for Log Table toggleable column order (Amount left vs classic Amount right). Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';
import { tableColumns, tableHTML } from '../js/logviews.js';

const headerCols = (html) => [...html.matchAll(/<th[^>]*><button[^>]*data-col="([^"]+)"/g)].map((m) => m[1]);
const rowCellClasses = (html, id) => {
  const m = html.match(new RegExp(`<tr data-id="${id}"[\\s\\S]*?<\\/tr>`));
  assert.ok(m, `row ${id} rendered`);
  return [...m[0].matchAll(/<td class="([^"]+)"/g)].map((x) => x[1]);
};

test('tableColumns() places Amount on the left and Category/Note on the right when amountFirst is true', () => {
  assert.deepEqual(
    tableColumns({ who: false, amountFirst: true }).map((c) => c.id),
    ['date', 'amount', 'type', 'account', 'category', 'note'],
  );
  assert.deepEqual(
    tableColumns({ who: true, amountFirst: true }).map((c) => c.id),
    ['date', 'amount', 'type', 'account', 'person', 'category', 'note'],
  );
  assert.deepEqual(
    tableColumns({ who: false, amountFirst: false }).map((c) => c.id),
    ['date', 'type', 'category', 'note', 'account', 'amount'],
  );
});

test('tableHTML() aligns headers, cells, and Move from/to direction in both column orders', () => {
  const s = M.defaultState();
  const list = [
    { id: 'e1', type: 'expense', amount: 12000, currency: 'MDL', rate: 1, base: 12000, date: '2026-05-10', category: 'food', account: 'card', note: 'Lunch' },
    { id: 'm1', type: 'transfer', amount: 50000, currency: 'MDL', rate: 1, base: 50000, date: '2026-05-10', from: 'card', to: 'wallet', note: 'ATM' },
  ];

  const left = tableHTML(s, list, { sort: { col: 'date', dir: -1 }, fmt: (c) => String(c), amountFirst: true });
  assert.ok(left.includes('class="grid amount-first by-day"'));
  assert.deepEqual(headerCols(left), ['date', 'amount', 'type', 'account', 'category', 'note']);
  assert.deepEqual(rowCellClasses(left, 'e1'), ['selc', 'c-date', 'c-amt', 'c-type', 'c-acc', 'c-cat', 'c-note', 'c-del']);
  const moveLeft = left.match(/<tr data-id="m1"[\s\S]*?<\/tr>/)[0];
  assert.ok(moveLeft.indexOf('data-col="from"') < moveLeft.indexOf('data-col="to"'), 'Move row reads from -> to left to right');

  const right = tableHTML(s, list, { sort: { col: 'date', dir: -1 }, fmt: (c) => String(c), amountFirst: false });
  assert.ok(right.includes('class="grid by-day"'));
  assert.deepEqual(headerCols(right), ['date', 'type', 'category', 'note', 'account', 'amount']);
  assert.deepEqual(rowCellClasses(right, 'e1'), ['selc', 'c-date', 'c-type', 'c-cat', 'c-note', 'c-acc', 'c-amt', 'c-del']);
  const moveRight = right.match(/<tr data-id="m1"[\s\S]*?<\/tr>/)[0];
  assert.ok(moveRight.indexOf('data-col="from"') < moveRight.indexOf('data-col="to"'), 'Classic Move row also reads from -> to');
});

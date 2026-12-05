// Log → Sheet: today first, the days ahead folded away, an empty row on top of today. Made-up records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetDays, sheetOrder, sheetHTML, monthTabs } from '../js/sheetview.js';
import { defaultState } from '../js/model.js';

const tx = (date, note, createdAt, type = 'expense') => ({ id: note, type, amount: 1000, currency: 'MDL', rate: 1, base: 1000, date, category: 'food', account: 'card', note, createdAt });

function state() {
  const s = defaultState();
  s.tx.push(tx('2026-12-02', 'bread', 1), tx('2026-12-05', 'coffee', 2), tx('2026-12-05', 'lunch', 3), tx('2026-12-05', 'tip', 4, 'income'));
  return s;
}

test('newest first: today on top, then the days before; the days ahead fold away', () => {
  const days = sheetDays(state(), '2026-12', new Set(), { newestFirst: true, today: '2026-12-05' });
  const { shown, hidden } = sheetOrder(days, '2026-12-05');
  assert.deepEqual(shown.map((d) => d.day), [5, 4, 3, 2, 1]);
  assert.equal(hidden, 26);
  assert.equal(sheetOrder(days, '2026-12-05', true).shown.length, 31);
  // A past month: the 30th first. A month all ahead: from the 1st.
  assert.equal(sheetOrder(sheetDays(state(), '2026-11', new Set(), { newestFirst: true }), '2026-12-05').shown[0].day, 30);
  assert.equal(sheetOrder(sheetDays(state(), '2027-01', new Set(), { newestFirst: true }), '2026-12-05').shown[0].day, 1);
});

test("today: an empty row on top to type the next one, then the newest record", () => {
  const days = sheetDays(state(), '2026-12', new Set(), { newestFirst: true, today: '2026-12-05' });
  const today = days.find((d) => d.day === 5);
  assert.equal(today.top, 1);
  assert.equal(today.rows, 3);
  assert.deepEqual(today.exp.map((t) => t.note), ['lunch', 'coffee']);
  // Another day gets the empty row only after + (extra).
  assert.equal(days.find((d) => d.day === 2).top, 0);
  assert.equal(sheetDays(state(), '2026-12', new Set(['2026-12-02']), { newestFirst: true, today: '2026-12-05' }).find((d) => d.day === 2).top, 1);
});

test('the sheet: first row is today, totals count the whole month, one row unfolds the days ahead', () => {
  const s = state();
  s.tx.push(tx('2026-12-20', 'planned', 5));
  const html = sheetHTML(s, '2026-12', { today: '2026-12-05', fmt: (c) => String(c / 100), tabs: monthTabs(s, '2026-12', '2026-12-05') });
  const firstDay = html.match(/<tr class="[^"]*" data-date="([\d-]+)"/)[1];
  assert.equal(firstDay, '2026-12-05');
  assert.match(html, /Show the 26 days ahead/);
  assert.match(html, /-40<\/b>/); // spent: bread, coffee, lunch and the planned one on the 20th
  assert.doesNotMatch(html, /data-date="2026-12-20"/);
});

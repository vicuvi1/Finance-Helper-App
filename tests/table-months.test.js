// Log Table: the months before follow as you scroll, and rows stay light until they are near
// the screen. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';
import { tableHTML } from '../js/logviews.js';

const state = () => {
  const s = M.defaultState();
  const cat = s.settings.categories.find((c) => c.type === 'expense').id;
  const acc = s.settings.accounts[0].id;
  s.tx = [
    { id: 'a', type: 'expense', date: '2026-05-10', amount: 1200, category: cat, account: acc, note: 'bread' },
    { id: 'b', type: 'expense', date: '2026-04-28', amount: 900, category: cat, account: acc, note: 'bus' },
    { id: 'c', type: 'expense', date: '2026-02-03', amount: 500, category: cat, account: acc, note: 'tea' },
  ];
  return s;
};
const opts = { sort: { col: 'date', dir: -1 }, fmt: (c) => String(c), selected: new Set(), month: '2026-05' };

test('earlier months follow the month you are in, each under a line with its name', () => {
  const s = state();
  const html = tableHTML(s, [s.tx[0]], {
    ...opts,
    older: [{ month: '2026-04', label: 'April 2026', list: [s.tx[1]], totals: 'spent 9' }],
    more: { month: '2026-02', label: 'February 2026' },
  });
  const at = (x) => html.indexOf(x);
  assert.ok(at('data-id="a"') > 0 && at('data-month="2026-04"') > at('data-id="a"'), 'April starts after May\'s rows');
  assert.ok(at('data-id="b"') > at('data-month="2026-04"'), 'its records come under its line');
  assert.match(html, /April 2026<\/b><span class="mr-totals">spent 9/);
  assert.ok(at('data-more="2026-02"') > at('data-id="b"'), 'the next month to bring in is last');
  assert.match(html, /Show February 2026/);
  assert.doesNotMatch(html, /data-id="c"/);
});

test('without earlier months the table is as before', () => {
  const s = state();
  const html = tableHTML(s, [s.tx[0]], opts);
  assert.doesNotMatch(html, /month-row|more-row|data-lazy/);
});

test('lazy rows carry only the chosen option; the new row keeps every choice', () => {
  const s = state();
  const count = (h) => (h.match(/<option/g) || []).length;
  const full = tableHTML(s, [s.tx[0]], opts);
  const lazy = tableHTML(s, [s.tx[0]], { ...opts, lazy: true });
  assert.ok(count(lazy) < count(full) / 2, `${count(lazy)} options instead of ${count(full)}`);
  const row = lazy.match(/<tr data-id="a"[\s\S]*?<\/tr>/)[0];
  assert.match(row, /data-col="category" aria-label="Category" data-lazy>/);
  assert.match(row, new RegExp(`<option value="${s.tx[0].category}" selected>`), 'the chosen category still shows');
  assert.match(row, new RegExp(`<option value="${s.tx[0].account}" selected>`), 'and the account');
});

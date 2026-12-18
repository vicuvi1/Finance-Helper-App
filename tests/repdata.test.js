// Reports' extra charts: the numbers (js/repdata.js) and that the drawings hold them
// (js/flowcharts.js). Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { yearHeat, categoryTrends, waterfallSteps } from '../js/repdata.js';
import { moneyFlowChart, waterfallHTML, heatYearHTML, trendCardsHTML } from '../js/flowcharts.js';

let n = 0;
const spend = (date, amount, category = 'food') => ({ id: `r${++n}`, type: 'expense', amount, currency: 'MDL', rate: 1, base: amount, date, category, account: 'card', note: '', createdAt: 1, updatedAt: 1 });
const fmt = (c) => `${Math.round(c / 100)}`;

test('yearHeat: every day of the year once, Monday first, levels by quarters, days ahead marked', () => {
  const s = defaultState();
  s.tx.push(spend('2026-03-02', 10000), spend('2026-03-02', 5000), spend('2026-03-03', 2000), spend('2026-06-10', 90000), spend('2026-06-11', 30000), spend('2025-12-31', 77700));
  const h = yearHeat(s, 2026, '2026-06-30');
  const days = h.weeks.flat().filter(Boolean);
  assert.equal(days.length, 365);
  assert.equal(h.weeks[0].findIndex(Boolean), 3); // 1 Jan 2026 is a Thursday
  assert.equal(h.days, 4);
  assert.equal(h.total, 137000);
  assert.deepEqual(h.busiest, { date: '2026-06-10', amount: 90000 });
  const at = (d) => days.find((x) => x.date === d);
  assert.equal(at('2026-03-02').amount, 15000);
  assert.equal(at('2026-03-03').level, 1);
  assert.equal(at('2026-06-10').level, 4);
  assert.equal(at('2026-01-05').level, 0);
  assert.equal(at('2026-07-01').level, -1); // not here yet
  assert.match(heatYearHTML(h, fmt), /data-act="day" data-date="2026-06-10"/);
  assert.equal(heatYearHTML({ weeks: [] }, fmt), '');
});

test('categoryTrends: biggest first, 12 months each, last month against the three before', () => {
  const s = defaultState();
  for (const [m, a] of [['2026-07', 100000], ['2026-08', 100000], ['2026-09', 100000], ['2026-10', 150000], ['2026-11', 20000]]) s.tx.push(spend(`${m}-05`, a, 'food'));
  s.tx.push(spend('2026-10-07', 40000, 'transport'));
  const rows = categoryTrends(s, '2026-11-15');
  assert.deepEqual(rows.map((r) => r.id), ['food', 'transport']);
  assert.equal(rows[0].months.length, 12);
  assert.equal(rows[0].months.at(-1).key, '2026-11');
  assert.equal(rows[0].last, 150000);
  assert.equal(rows[0].change, 0.5);
  assert.equal(rows[1].change, null);
  const html = trendCardsHTML(rows.map((r) => ({ ...r, name: r.id, color: 'var(--c1)' })), fmt);
  assert.match(html, /data-act="rep-cat" data-cat="food"/);
  assert.match(html, /▲ 50%/);
});

test('waterfallSteps: came in, the big categories, the rest as one, what was kept (or short)', () => {
  const rows = [['food', 300], ['rent', 200], ['fun', 100], ['bus', 50]].map(([id, amount]) => ({ id, name: id, amount }));
  const st = waterfallSteps(1000, rows, { top: 2 });
  assert.deepEqual(st.map((x) => [x.kind, x.label, x.value]), [['start', 'Came in', 1000], ['out', 'food', -300], ['out', 'rent', -200], ['out', 'Everything else', -150], ['end', 'Kept', 350]]);
  assert.equal(st.reduce((a, x) => (x.kind === 'out' ? a + x.value : a), st[0].value), st.at(-1).value);
  assert.equal(waterfallSteps(100, rows).at(-1).label, 'Short');
  const html = waterfallHTML(st, fmt);
  assert.equal((html.match(/class="wf-col/g) || []).length, 5);
  assert.equal(waterfallHTML([st[0]], fmt), '');
});

test('moneyFlowChart: sources left, categories and Kept right, no flow without money', () => {
  const data = { income: 100000, expense: 60000, sources: [{ id: 'work', name: 'Work', amount: 100000 }], categories: [{ id: 'food', name: 'Food', amount: 45000 }, { id: 'bus', name: 'Bus', amount: 15000 }] };
  const html = moneyFlowChart(data, fmt);
  assert.match(html, /class="chart money-flow"/);
  assert.match(html, /data-cat="food" data-type="expense"/);
  assert.match(html, /Kept/);
  assert.equal((html.match(/class="mf-ribbon"/g) || []).length, 4);
  // More went out than came in: the gap comes from savings, nothing is "kept".
  const over = moneyFlowChart({ ...data, income: 30000, sources: [{ id: 'work', name: 'Work', amount: 30000 }] }, fmt);
  assert.match(over, /From savings/);
  assert.doesNotMatch(over, /mf-kept/);
  assert.match(moneyFlowChart({ income: 0, expense: 0 }, fmt), /No cash flow recorded/);
});

test('small flow shares display below one percent and names stay plain text', () => {
  const html = moneyFlowChart({income:50000,expense:1,categories:[{id:'fee',name:'<fee>',amount:1}]},String);
  assert.match(html,/&lt;fee&gt;: 1 · &lt;1% of total/);
  assert.doesNotMatch(html,/<fee>/);
});

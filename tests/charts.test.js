import test from 'node:test';
import assert from 'node:assert/strict';
import { lineChart, multiLineChart, noteChartWidth, sankeyChart, bindSankeyHover } from '../js/charts.js';

test('history charts distinguish rebuilt segments and expose exact dates to keyboard users', () => {
  const html = lineChart([
    { label: 'Aug', date: '2026-08-31', value: 100, snap: false },
    { label: 'Sep', date: '2026-09-25', value: 200, snap: true },
    { label: 'Oct', date: '2026-10-13', value: 300, snap: true },
  ], (v) => `${v} MDL`, { label: 'Net worth over time' });
  assert.equal((html.match(/stroke-dasharray:5 4/g) || []).length, 1);
  assert.equal((html.match(/class="chart-point" tabindex="0"/g) || []).length, 3);
  assert.match(html, /25 Sep 2026: 200 MDL · Actual balance/);
  assert.match(html, /aria-label="Net worth over time"/);
});

test('history charts escape tooltip text and accept one point or no history', () => {
  assert.equal(lineChart([], String), '');
  const html = lineChart([{ label: '<test>', value: 0 }], () => '<value>');
  assert.match(html, /&lt;test&gt;: &lt;value&gt;/);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test('sankeyChart generates 3-stage Smart Jars flow diagram with ribbons and nodes', () => {
  const data = {
    income: 2000000,
    expense: 800000,
    sources: [
      { id: 'work', name: 'Work Salary', amount: 1600000, color: 'var(--c1)' },
      { id: 'freelance', name: 'Freelance & Side', amount: 400000, color: 'var(--c2)' },
    ],
    jars: [
      { id: 'savings', name: 'Deposit (safe)', emoji: '🏦', pct: 70, savings: true },
      { id: 'living', name: 'Food & transport', emoji: '🍔', pct: 10 },
      { id: 'growth', name: 'Investing & growth', emoji: '📈', pct: 10 },
      { id: 'care', name: 'Hygiene & cosmetics', emoji: '🧴', pct: 10 },
    ],
    categories: [
      { id: 'food', name: 'Food & Dining', amount: 500000, jarId: 'living', color: 'var(--c3)' },
      { id: 'transport', name: 'Transport & Gas', amount: 150000, jarId: 'living', color: 'var(--c4)' },
      { id: 'books', name: 'Books & Courses', amount: 150000, jarId: 'growth', color: 'var(--c5)' },
    ],
  };

  const html = sankeyChart(data, (v) => `${Math.round(v / 100)} MDL`, { mode: 'jars' });
  assert.match(html, /<svg class="chart sankey-chart"/);
  assert.match(html, /SMART JARS/);
  assert.match(html, /Work Salary/);
  assert.match(html, /Deposit \(safe\)/);
  assert.match(html, /Kept in Safe/);
  assert.match(html, /class="sankey-ribbon"/);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test('sankeyChart generates 2-stage Direct flow when mode is direct', () => {
  const data = {
    income: 1000000,
    expense: 400000,
    sources: [{ id: 'salary', name: 'Salary', amount: 1000000 }],
    categories: [{ id: 'rent', name: 'Rent', amount: 400000 }],
  };

  const html = sankeyChart(data, (v) => `${v}`, { mode: 'direct' });
  assert.match(html, /INFLOWS/);
  assert.match(html, /OUTFLOWS &amp; SAVINGS/);
  assert.match(html, /Salary/);
  assert.match(html, /Rent/);
  assert.match(html, /Kept in Safe/);
  assert.doesNotMatch(html, /SMART JARS/);
});

test('sankeyChart handles deficit gracefully with reserves node', () => {
  const data = {
    income: 500000,
    expense: 900000,
    sources: [{ id: 'salary', name: 'Salary', amount: 500000 }],
    categories: [{ id: 'emergency', name: 'Emergency Repair', amount: 900000 }],
  };

  const html = sankeyChart(data, (v) => `${v}`);
  assert.match(html, /Reserves \/ Deficit/);
  assert.match(html, /Emergency Repair/);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test('sankeyChart handles empty cash flow without throwing', () => {
  assert.match(sankeyChart({ income: 0, expense: 0 }, String), /No cash flow recorded/);
  assert.match(sankeyChart(null, String), /No cash flow recorded/);
  assert.equal(typeof bindSankeyHover, 'function');
});

test('sankeyChart escapes XSS and special characters in node names', () => {
  const data = {
    income: 100000,
    expense: 0,
    sources: [{ id: 'xss', name: '<script>alert(1)</script>', amount: 100000 }],
  };
  const html = sankeyChart(data, String);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('reports screen embeds interactive cash flow sankey flowchart', async () => {
  const { ctx } = await import('../js/ctx.js');
  const { defaultState } = await import('../js/model.js');
  const ReportsScreen = await import('../js/screens/reports.js');
  ctx.state = defaultState();
  ctx.ui = ctx.ui || {};
  ctx.money = (v) => `${v}`;
  ctx.countUp = (v) => `${v}`;
  ctx.catColor = () => 'var(--c1)';
  ctx.dot = () => '';
  ctx.tipCard = () => '';
  const overview = ReportsScreen.view();
  assert.match(overview,/rep-row-visuals/);
  assert.match(overview,/data-view="charts"/);
  assert.doesNotMatch(overview,/rep-sankey-card/);
  ctx.ui.reportView='charts';
  const charts = ReportsScreen.view();
  assert.match(charts,/rep-sankey-card/);
  assert.doesNotMatch(charts,/rep-row-tables/);
  ctx.ui.reportView='details';
  assert.match(ReportsScreen.view(),/rep-row-tables/);
  ctx.ui.reportView='all';
  const viewHtml = ReportsScreen.view();
  delete ctx.ui.reportView;
  assert.match(viewHtml, /rep-sankey-card/);
  assert.match(viewHtml, /Where it came from, where it went/);
  assert.match(viewHtml, /rep-sankey-mode/);
  assert.match(viewHtml, /rep-kpi-grid/);
  assert.match(viewHtml, /rep-row-visuals/);
  assert.match(viewHtml, /rep-row-tables/);
});

test('reports screen handles deficit cleanly without negative savings percentages', async () => {
  const { ctx } = await import('../js/ctx.js');
  const { defaultState } = await import('../js/model.js');
  const ReportsScreen = await import('../js/screens/reports.js');
  const st = defaultState();
  // Earn 200, spend 800 -> deficit of 600
  // Today as the app sees it (local), not UTC: on the 1st just after midnight UTC is still last month.
  const { todayISO } = await import('../js/dates.js');
  const d = todayISO();
  st.tx = [
    { id: 't1', date: d, amount: 20000, type: 'income', category: 'work', account: 'wallet' },
    { id: 't2', date: d, amount: 80000, type: 'expense', category: 'food', account: 'wallet' },
  ];
  ctx.state = st;
  ctx.ui = ctx.ui || {};
  ctx.money = (v) => `${Math.round(v / 100)} MDL`;
  ctx.countUp = (v) => `${Math.round(v / 100)} MDL`;
  ctx.catColor = () => 'var(--c1)';
  ctx.dot = () => '';
  ctx.tipCard = () => '';
  ctx.txRow = (t) => `<div class="tx">${t.id}</div>`;
  const viewHtml = ReportsScreen.view();
  // Should NOT show negative percentage like -300%
  assert.doesNotMatch(viewHtml, /-300%/);
  // A deficit notice, the deficit class and one plain sentence on top
  assert.match(viewHtml, /Deficit: 600 MDL/);
  assert.match(viewHtml, /rep-kpi-card deficit/);
  assert.match(viewHtml, /Spent more than earned/);
  assert.match(viewHtml, /You spent <b class="expense">600 MDL<\/b> more than came in/);
});

// ---- Line charts that read like a plan: band, split (forecast), markers, hover card ----
const money = (v) => `${v} MDL`;
const days = (vals) => vals.map((value, i) => ({ label: `${i + 1} Dec`, date: `2026-12-${String(i + 1).padStart(2, '0')}`, value }));
const count = (html, re) => (html.match(re) || []).length;

test('lineChart without options still draws: line, gradient, last value, hover per point, data-fit', () => {
  const html = lineChart(days([100, 200, 150, 300]), money);
  assert.match(html, /<svg class="chart line-chart" /);
  assert.match(html, /data-fit="Savings over time"/);
  assert.match(html, /linearGradient/);
  assert.match(html, /class="lc-last"[^>]*>300 MDL</);
  assert.equal(count(html, /class="chart-point" tabindex="0"/g), 4);
  assert.equal(count(html, /class="point-card"/g), 4);
  assert.doesNotMatch(html, /stroke-dasharray|lc-band|lc-marker|lc-today|point-tip/);
  assert.doesNotMatch(html, /NaN|Infinity|undefined/);
});

test('the measured width is used and data-fit keeps the label as the key', () => {
  noteChartWidth('Fit me', 900);
  const html = lineChart(days([1, 2, 3]), money, { label: 'Fit me' });
  assert.match(html, /viewBox="0 0 900 /);
  assert.match(html, /data-fit="Fit me"/);
  const multi = multiLineChart([{ name: 'A', color: 'var(--gold)', points: days([1, 2]) }], money, { label: 'Fit me' });
  assert.match(multi, /viewBox="0 0 900 /);
  assert.match(multi, /data-fit="Fit me"/);
});

test('band draws a soft range behind the line, widens the scale and shows "likely" in the card', () => {
  const band = [null, { low: 150, high: 260 }, { low: 100, high: 2000 }, { low: 250, high: 380 }];
  const html = lineChart(days([100, 200, 150, 300]), money, { band });
  assert.equal(count(html, /<path class="lc-band" d="M[^"]+Z"/g), 1);
  assert.match(html, /Likely 100 MDL – 2000 MDL/);
  assert.match(html, /aria-label="3 Dec 2026: 150 MDL · likely 100 MDL – 2000 MDL"/);
  // the scale reaches the band's high (2000), not only the line's 300
  const withAxis = lineChart(days([100, 200, 150, 300]), money, { band, axis: (v) => `${v}` });
  assert.match(withAxis, /class="lc-axis"[^>]*>2000</);
  // a band of one point only draws nothing
  assert.doesNotMatch(lineChart(days([1, 2, 3]), money, { band: [null, { low: 1, high: 2 }, null] }), /lc-band/);
});

test('split: solid up to today, dashed after it, a Today tick; split 0 is all forecast', () => {
  const html = lineChart(days([100, 200, 150, 300, 250]), money, { split: 2 });
  const lines = html.match(/<path class="lc-line[^"]*"[^>]*>/g);
  assert.equal(lines.length, 2);
  assert.doesNotMatch(lines[0], /dasharray/);
  assert.match(lines[1], /lc-fc/);
  assert.match(lines[1], /stroke-dasharray:5 4/);
  assert.match(html, /class="lc-today"[^>]*>Today</);
  assert.match(html, /class="lc-future"/);
  assert.match(html, /aria-label="4 Dec 2026: 300 MDL · Estimated"/);
  assert.match(html, /aria-label="2 Dec 2026: 200 MDL"/);

  const all = lineChart(days([1, 2, 3]), money, { split: 0 });
  assert.equal(count(all, /<path class="lc-line[^"]*"/g), 1);
  assert.match(all, /lc-fc[^>]*stroke-dasharray:5 4/);
  assert.doesNotMatch(all, /lc-today|lc-future/);
  // points marked snap: false are still dashed without a split
  const est = lineChart([{ label: 'a', value: 1, snap: false }, { label: 'b', value: 2 }, { label: 'c', value: 3 }], money);
  assert.equal(count(est, /stroke-dasharray:5 4/g), 1);
});

test('markers: a dot per point coloured by kind, same point merged, at most 8 drawn, labels in the card', () => {
  const pts = days(Array.from({ length: 20 }, (_, i) => 1000 + i * 10));
  const markers = [
    { i: 2, label: 'Salary', kind: 'income' },
    { i: 5, label: 'Rent', kind: 'bill' },
    { i: 5, label: 'Internet', kind: 'bill' },
    { i: 7, label: 'New phone', kind: 'buy' },
    { i: 99, label: 'Out of range', kind: 'bill' },
    ...Array.from({ length: 10 }, (_, k) => ({ i: 9 + k, label: `Trip ${k}`, kind: 'event' })),
  ];
  const html = lineChart(pts, money, { markers, color: 'var(--income)' });
  const dots = html.match(/<(?:circle|rect) class="lc-marker"[^>]*>/g);
  assert.equal(dots.length, 8);
  assert.equal(dots.filter(d=>d.startsWith('<rect')).length,2);
  assert.match(html, /<title>Rent · Internet<\/title>/);
  assert.match(html, /class="lc-marker"[^>]*fill:var\(--expense\)/);
  assert.match(html, /<title>Salary<\/title>/);
  assert.doesNotMatch(html, /Out of range/);
  // the merged point's card lists both, and the screen-reader text too
  assert.match(html, /aria-label="6 Dec 2026: 1050 MDL · Rent · Internet"/);
  assert.match(html, /class="pc-note"[^>]*>Rent</);
  // a marker that is not drawn (more than 8) still shows in its hover card
  assert.match(html, /class="pc-note"[^>]*>Trip 9</);
});

test('multiLineChart: per-series band, split dashes every plain line, markers on the first line, a row per series', () => {
  const series = [
    { name: 'As now', color: 'var(--gold)', points: days([10, 20, 30, 40]), band: [null, null, { low: 25, high: 35 }, { low: 30, high: 55 }] },
    { name: 'Plan A', color: 'var(--income)', points: days([10, 25, 45, 70]), dash: true },
  ];
  const html = multiLineChart(series, money, { split: 1, markers: [{ i: 3, label: 'Car paid off', kind: 'event' }], axis: String });
  assert.match(html, /class="chart line-chart multi-line"/);
  assert.equal(count(html, /class="lc-band"/g), 1);
  assert.match(html, /class="lc-today"/);
  assert.equal(count(html, /stroke-dasharray:6 5/g), 1); // Plan A stays one dashed line
  assert.equal(count(html, /lc-fc[^>]*stroke-dasharray:5 4/g), 1); // As now after today
  assert.equal(count(html, /class="lc-marker"/g), 1);
  assert.match(html, /class="pc-name"[^>]*>As now<\/text><text class="pc-value"[^>]*>40 MDL</);
  assert.match(html, /aria-label="4 Dec 2026: As now 40 MDL \(likely 30 MDL – 55 MDL\) · Plan A 70 MDL · Car paid off"/);
  // the old call shape still works
  const old = multiLineChart([{ name: 'A', color: 'var(--gold)', points: days([5, 6, 7]) }], money, { label: 'Your money' });
  assert.match(old, /data-fit="Your money"/);
  assert.doesNotMatch(old, /stroke-dasharray|lc-today|NaN/);
  assert.equal(multiLineChart([], money), '');
});

test('zero line when the values cross zero; nothing breaks with one point or all-equal values', () => {
  const neg = lineChart(days([500, -300, 200]), money, { axis: String });
  assert.equal(count(neg, /class="lc-zero"/g), 1);
  assert.doesNotMatch(lineChart(days([5, 6]), money), /lc-zero/);

  for (const html of [
    lineChart(days([700]), money, { split: 0, band: [{ low: 600, high: 800 }], markers: [{ i: 0, label: 'Only', kind: 'income' }] }),
    lineChart(days([0, 0, 0]), money, { split: 1 }),
    lineChart(days([42, 42, 42, 42]), money, { axis: String }),
    multiLineChart([{ name: 'A', color: 'var(--gold)', points: days([3]) }], money, { split: 0 }),
    multiLineChart([{ name: 'A', color: 'var(--gold)', points: days([9, 9]) }, { name: 'B', color: 'var(--income)', points: days([9, 9]) }], money),
  ]) {
    assert.match(html, /<svg class="chart line-chart/);
    assert.match(html, /class="chart-point"/);
    assert.doesNotMatch(html, /NaN|Infinity|undefined/);
  }
});

test('the hover card stays inside the chart, also for the last point and long text', () => {
  noteChartWidth('Narrow', 300);
  const html = lineChart(days([1, 2, 3, 4, 5]), (v) => `${v} MDL and a very long tail of text`, { label: 'Narrow', markers: [{ i: 4, label: 'Something with a long name here', kind: 'bill' }] });
  for (const m of html.matchAll(/<rect class="pc-bg" x="([\d.-]+)" y="[\d.]+" width="([\d.]+)"/g)) {
    const x = Number(m[1]);
    const w = Number(m[2]);
    assert.ok(x >= 0 && x + w <= 300, `card at ${x}+${w} is outside 300`);
  }
});



test('multiLineChart: auto scale starts near a line far above zero, a target line, stacked areas, year ticks', () => {
  const axisVals = (html) => [...html.matchAll(/class="lc-axis"[^>]*>([^<]+)</g)].map((m) => Number(m[1]));
  const high = multiLineChart([{ name: 'A', color: 'var(--gold)', points: days([1000, 1020, 1050, 1100]) }], money, { axis: String, zero: 'auto' });
  assert.ok(Math.min(...axisVals(high)) >= 900, 'the scale does not start at 0');
  const plain = multiLineChart([{ name: 'A', color: 'var(--gold)', points: days([1000, 1020, 1050, 1100]) }], money, { axis: String });
  assert.equal(Math.min(...axisVals(plain)), 0);
  const near = multiLineChart([{ name: 'A', color: 'var(--gold)', points: days([100, 400, 900]) }], money, { axis: String, zero: 'auto' });
  assert.equal(Math.min(...axisVals(near)), 0, 'keeps 0 when the line comes near it');

  const goal = multiLineChart([{ name: 'A', color: 'var(--gold)', points: days([10, 20, 30]) }], money, { target: { value: 40, label: 'Goal 40' }, markers: [{ i: 2, label: 'Goal month', kind: 'goal' }] });
  assert.match(goal, /class="lc-target"/);
  assert.match(goal, />Goal 40</);
  assert.match(goal, /lc-m-goal/);

  const st = multiLineChart([
    { name: 'Safety', color: 'var(--c1)', points: days([100, 100, 100]) },
    { name: 'Spending', color: 'var(--income)', points: days([50, 60, 70]) },
  ], money, { stack: true });
  assert.equal(count(st, /class="lc-stack"/g), 2);
  assert.match(st, /aria-label="[^"]*Safety 100 MDL · Spending 70 MDL"/); // each layer's own value
  assert.match(st, /class="pc-name"[^>]*>All<\/text><text class="pc-value"[^>]*>170 MDL</);

  const pts = Array.from({ length: 37 }, (_, i) => ({ label: `m${i}`, value: i, tick: i % 12 === 1 ? `Y${i}` : i % 3 === 1 ? `q${i}` : '', major: i % 12 === 1 }));
  const ticks = multiLineChart([{ name: 'A', color: 'var(--gold)', points: pts }], money);
  const xs = [...ticks.matchAll(/class="lc-x"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.ok(xs.length >= 2 && xs.every((t) => /^[Yq]\d+$/.test(t)), xs.join());
});

test('milestone badges: "in X" pills above the rings, staggered when close, only the next one on a narrow chart', () => {
  const vals = Array.from({ length: 13 }, (_, i) => 1000 + i * 100);
  const series = [{ name: 'As now', color: 'var(--gold)', points: days(vals) }];
  const markers = [
    { i: 2, label: '1.2k MDL in about 2 months, February 2027', badge: '1.2k · in 2 mo', kind: 'milestone' },
    { i: 3, label: '1.3k MDL in about 3 months, March 2027', badge: '1.3k · in 3 mo', kind: 'milestone' },
    { i: 9, label: '1.9k MDL in about 9 months, September 2027', badge: '1.9k · in 9 mo', kind: 'milestone' },
    { i: 5, label: 'Car', badge: 'not a milestone', kind: 'event' },
  ];
  noteChartWidth('Badges wide', 900);
  const wide = multiLineChart(series, money, { label: 'Badges wide', markers });
  assert.equal(count(wide, /class="lc-badge"/g), 3, 'one per milestone, none for other kinds');
  assert.match(wide, /class="lc-badge-t"[^>]*>1\.2k · in 2 mo</);
  assert.doesNotMatch(wide, /not a milestone/);
  assert.match(wide, /1\.2k MDL in about 2 months, February 2027/, 'full words in the hover card');
  // Boxes never overlap and stay inside the chart.
  const boxes = [...wide.matchAll(/class="lc-badge-bg" x="([\d.]+)" y="([\d.]+)" width="(\d+)" height="(\d+)"/g)].map((m) => m.slice(1).map(Number));
  assert.equal(boxes.length, 3);
  for (const [x, y, w, h] of boxes) assert.ok(x >= 0 && y >= 0 && x + w <= 900, `${x},${y},${w},${h}`);
  for (let a = 0; a < boxes.length; a++) {
    for (let b = a + 1; b < boxes.length; b++) {
      const [x1, y1, w1, h1] = boxes[a];
      const [x2, y2, w2, h2] = boxes[b];
      assert.ok(x1 + w1 <= x2 || x2 + w2 <= x1 || y1 + h1 <= y2 || y2 + h2 <= y1, 'no two badges overlap');
    }
  }
  noteChartWidth('Badges narrow', 360);
  const narrow = multiLineChart(series, money, { label: 'Badges narrow', markers });
  assert.equal(count(narrow, /class="lc-badge"/g), 1);
  assert.match(narrow, /1\.2k · in 2 mo/);
  assert.doesNotMatch(narrow, /class="lc-badge-t"[^>]*>1\.9k/);
  assert.doesNotMatch(wide + narrow, /NaN|undefined/);
});

// lineChart extras (yAxis, today, floor, lowest, extra, bad, estimate/save markers). Made-up numbers.
const xDays = (n, start = 1) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.UTC(2026, 11, start + i)).toISOString().slice(0, 10);
  return { label: d.slice(5), date: d, value: 2000000 - i * 40000 + (i >= 20 ? 1500000 : 0) };
});
const xFmt = (v, o) => (o?.compact ? `${Math.round(v / 100000)}k` : `${Math.round(v / 100)} MDL`);
const norm = (s) => s.replace(/lc\d+/g, 'lcN');
const tickLabels = (html) => [...html.matchAll(/class="lc-axis ch-tick"[^>]*>([^<]+)</g)].map((m) => m[1]);

test('lineChart without the new options draws no new elements, and empty options change nothing', () => {
  const pts = xDays(30);
  const opts = { label: 'Extras old', band: pts.map((p) => ({ low: p.value - 1000, high: p.value + 1000 })), split: 0, markers: [{ i: 3, label: 'Salary', kind: 'income' }] };
  const plain = lineChart(pts, xFmt, opts);
  assert.doesNotMatch(plain, /ch-(tick|today|floor|low|extra|bad|legend|chip)|lc-m-(estimate|save)/);
  assert.ok(plain.endsWith('</svg>'));
  const empty = lineChart(pts, xFmt, { ...opts, yAxis: false, today: null, floor: null, lowest: false, extra: [], bad: null });
  assert.equal(norm(empty), norm(plain));
});

test('lineChart yAxis puts compact amount ticks on the grid', () => {
  const ticks = tickLabels(lineChart(xDays(30), xFmt, { label: 'Extras ticks', yAxis: true }));
  assert.ok(ticks.length >= 3 && ticks.length <= 5, ticks.join());
  assert.ok(ticks.every((t) => /^\d+k$/.test(t)), ticks.join());
  assert.ok(ticks.includes('0k'));
});

test('lineChart today, floor and lowest point', () => {
  const html = lineChart(xDays(30), xFmt, { label: 'Extras floor', today: '2026-12-06', floor: { value: 1200000 }, lowest: true, lowestNote: '2 days before payday' });
  assert.match(html, /class="ch-today-line"/);
  assert.match(html, /class="ch-today-t"[^>]*>Today</);
  assert.match(html, /class="ch-floor"/);
  assert.match(html, /class="ch-floor-zone"/);
  assert.match(html, /class="ch-floor-t"[^>]*>Floor 12k</);
  // lowest is 20 Dec (index 19): 2 000 000 − 19 × 40 000 = 1 240 000
  assert.match(html, /class="ch-low-t"[^>]*>12400 MDL · 20 Dec · 2 days before payday</);
  assert.match(html, /class="ch-low" data-i="19"/);
  // the pill stays inside the chart
  const [, x, w] = html.match(/class="ch-low-bg" x="([\d.]+)" y="[\d.]+" width="(\d+)"/);
  const W = Number(html.match(/viewBox="0 0 (\d+)/)[1]);
  assert.ok(Number(x) >= 2 && Number(x) + Number(w) <= W - 2);
  assert.match(lineChart(xDays(30), xFmt, { label: 'Extras floor2', floor: { value: 1200000, label: 'Keep 12k' } }), />Keep 12k</);
  // no dates: Today at the first point; a date after all the points: no Today line
  assert.match(lineChart([{ label: 'a', value: 1 }, { label: 'b', value: 2 }], xFmt, { label: 'Extras t2', today: '2026-12-06' }), /class="ch-today-line" x1="4.0"/);
  assert.doesNotMatch(lineChart(xDays(5), xFmt, { label: 'Extras t3', today: '2027-05-01' }), /ch-today/);
});

test('lineChart extra lines and the bad case: drawn, in the scale, in the legend and the hover card', () => {
  const pts = xDays(30);
  const html = lineChart(pts, xFmt, {
    label: 'Extras lines',
    yAxis: true,
    extra: [
      { points: pts.map((p) => p.value + 6000000), label: 'If I skip the trip', color: 'var(--income)', dash: true },
      { points: pts.map((p) => ({ value: p.value - 100000 })), label: 'Last forecast', faint: true },
    ],
    bad: pts.map((p) => p.value - 300000),
  });
  assert.equal((html.match(/class="ch-extra/g) || []).length, 2);
  assert.match(html, /class="ch-extra ch-faint"/);
  assert.match(html, /class="ch-bad"/);
  assert.match(html, /stroke-dasharray:1\.5 3\.5/);
  assert.match(html, /<\/svg><div class="ch-legend">.*If I skip the trip.*Last forecast.*Bad case.*<\/div>$/);
  assert.match(html, /class="pc-name"[^>]*>If I skip the trip</);
  assert.match(html, /aria-label="1 Dec 2026: 20000 MDL · If I skip the trip 80000 MDL · Last forecast 19000 MDL · Bad case 17000 MDL"/);
  // the extra line is in the scale: a tick at or above 80k
  assert.ok(tickLabels(html).some((t) => parseInt(t, 10) >= 80), tickLabels(html).join());
  assert.doesNotMatch(html, /NaN|Infinity|undefined/);
  // points carrying `bad`
  assert.match(lineChart(pts.map((p) => ({ ...p, bad: p.value - 200000 })), xFmt, { label: 'Extras bad' }), /class="ch-bad"/);
});

test('lineChart estimate and save markers next to a confirmed income', () => {
  const html = lineChart(xDays(30), xFmt, { label: 'Extras marks', markers: [
    { i: 2, label: 'Salary', kind: 'income' }, { i: 10, label: 'Salary (expected)', kind: 'estimate' }, { i: 15, label: 'To savings', kind: 'save' },
  ] });
  assert.match(html, /class="lc-marker"[^>]*style="fill:var\(--income\)"><title>Salary</);
  assert.match(html, /class="lc-marker lc-m-estimate"[^>]*style="fill:var\(--surface\);stroke:var\(--income\)"/);
  assert.match(html, /class="lc-marker lc-m-save"><title>To savings<\/title>.*class="lc-save-arrow"/);
});

import { chartChanges } from '../js/charts.js';
import { isMoneyHidden, setMoneyHidden } from '../js/money.js';

test('compare exact endpoints without dividing by zero or inventing missing amounts', () => {
  assert.deepEqual(chartChanges([0,-50,201,null],[1,20,0,21]),[1,70,-201,null]);
  assert.deepEqual(chartChanges([99,21],[99,null]),[0,null]);
});

test('comparison uses each stacked component and keeps hidden figures private', () => {
  const chart = () => multiLineChart(['A','B'].map((name,i)=>({name,points:[{label:'Now',value:12345+i}]})),String,{stack:true});
  const hidden = isMoneyHidden();
  setMoneyHidden(false);
  assert.match(chart(), /data-values="\[12345,12346\]"/);
  setMoneyHidden(true);
  try { assert.doesNotMatch(chart(), /data-values=/); }
  finally { setMoneyHidden(hidden); }
});

import { rangeExtremes } from '../js/charts.js';

test('range extrema include both endpoints, accept backwards selection and skip gaps', () => {
  const rows = [[-100,5],[0,null],[200,null],[-1,null],[500,10]];
  assert.deepEqual(rangeExtremes(rows,3,1,0),{low:3,high:2});
  assert.deepEqual(rangeExtremes(rows,1,3,1),null);
  assert.deepEqual(rangeExtremes(rows,1,1,0),{low:1,high:1});
});

test('reserves covering a shortfall are not an income category', () => {
  const html = sankeyChart({income:0,expense:101,categories:[{id:'x',name:'Lunch',amount:101}]},String);
  assert.match(html,/data-node-id="_reserves"/);
  assert.doesNotMatch(html,/data-cat="_reserves"/);
});

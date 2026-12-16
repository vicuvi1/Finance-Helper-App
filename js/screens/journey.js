// Past & future (#journey, first under Insights in the sidebar): how you did so far,
// where you are heading if you go on like this, and three sliders to try a change.
// Top to bottom: one sentence, one chart (solid = the last 12 months, dashed = ahead,
// a second line with your change), the sliders, this year so far, then links to the
// details (Reports, You over time, Plan) and to the bigger plans on Plan → This year.
// Numbers: js/journey.js. Trying a change is kept only on this page until you leave
// the app: it changes no record. Styles: css/journey.css (loaded once, below).

import { ctx, esc } from '../ctx.js';
import { formatMoney } from '../money.js';
import { todayISO, monthLabel, addMonths, monthKey } from '../dates.js';
import { lineChart } from '../charts.js';
import { SPANS } from '../future.js';
import { journey, journeyWords, sliderRange, isChanged } from '../journey.js';

const jr = { change: { income: 0, spend: 0, buy: 0, buyIn: 3 }, years: 1 };

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById('jr-css')) return;
  const link = document.createElement('link');
  link.id = 'jr-css';
  link.rel = 'stylesheet';
  link.href = 'css/journey.css';
  document.head.appendChild(link);
}

const cur = () => ctx.state.settings.currency;
// Whole units: the bani belong on single records.
const money = (c, o) => formatMoney(Math.round(c / 100) * 100, cur(), o);
const short = (c) => formatMoney(Math.round(c / 100) * 100, cur(), { compact: true });
const signedMoney = (c) => `${c > 0 ? '+' : c < 0 ? '−' : ''}${money(Math.abs(c))}`;
const spanWords = (y) => (y === 1 ? '1 year' : `${y} years`);

// The slider's own words while it moves (before it is let go).
function sliderText(kind, v) {
  if (kind === 'buy') return v ? money(v) : 'None';
  if (!v) return 'As now';
  const word = kind === 'income' ? (v > 0 ? 'more' : 'less') : (v > 0 ? 'more' : 'less');
  return `${money(Math.abs(v))} ${word} a month`;
}

// The top of the page: one figure (where the line ends), how far that is from today,
// and three small facts. The sentence stays for screen readers.
function heroHTML(j, w) {
  const gain = j.end - j.now;
  const k = j.pace.kept;
  const hasPace = j.pace.months || j.pace.partial;
  const since = j.from ? j.now - j.from.value : null;
  const stat = (label, value, cls = '') => `<div class="jr-stat"><span>${esc(label)}</span><b class="${cls}">${esc(value)}</b></div>`;
  return `<div class="jr-hero">
    <div class="jr-head">
      <span class="jr-eyebrow">If you go on like this · by ${esc(monthLabel(j.endKey))}</span>
      <div class="jr-big" aria-hidden="true">${esc(money(j.end))}</div>
      <span class="jr-delta ${gain >= 0 ? 'up' : 'down'}">${gain >= 0 ? '▲' : '▼'} ${esc(money(Math.abs(gain)))} ${gain >= 0 ? 'more' : 'less'} than today</span>
      <p class="sr-only">${esc(w.ahead)}</p>
    </div>
    <div class="jr-stats">
      ${stat('Today', money(j.now))}
      ${hasPace ? stat(k >= 0 ? 'You keep a month' : 'Short a month', money(Math.abs(k)), k >= 0 ? 'income' : 'expense') : ''}
      ${since == null ? '' : stat(`Since ${monthLabel(j.from.key, true)}`, signedMoney(since), since >= 0 ? 'income' : 'expense')}
    </div>
  </div>`;
}

function chartHTML(j) {
  const past = j.past.map((p) => ({ label: monthLabel(p.key, true), value: p.value }));
  const ahead = j.ahead.map((p) => ({ label: monthLabel(p.key, true), value: p.value }));
  const points = [...past, ...ahead];
  const band = [...past.map(() => null), ...j.ahead.map((p, i) => (i && Number.isFinite(p.low) ? { low: p.low, high: p.high } : null))];
  const extra = j.changed ? [{ points: [...j.past.map((p) => p.value), ...j.changed.map((p) => p.value)], label: 'With your change', color: 'var(--income)', dash: false }] : null;
  const opts = { label: 'Past and future', split: past.length, band, extra, yAxis: true, axis: short };
  return `<div class="jr-live" data-jr-live="chart"><div class="jr-chart" data-testid="jr-chart">${lineChart(points, (v) => money(v), { ...opts, width: 1200, height: 340 })}</div>
    <div class="jr-legend muted small"><span><i class="solid"></i>So far</span><span><i class="dash"></i>If you go on like this</span></div></div>`;
}

function slider(kind, label, min, max, step, value) {
  return `<label class="jr-slider">
    <span class="jr-sl-h"><span>${esc(label)}</span><b data-jr-out="${kind}">${esc(sliderText(kind, value))}</b></span>
    <input type="range" data-jr="${kind}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${esc(label)}" data-testid="jr-${kind}">
  </label>`;
}

function changeHTML(j, today) {
  const r = sliderRange(j.pace);
  const c = j.change;
  const buyMax = Math.max(5000000, Math.ceil(Math.abs(j.now) / 100000) * 100000);
  const key = monthKey(today);
  const months = Array.from({ length: 12 }, (_, k) => k + 1).map((m) => `<option value="${m}"${m === c.buyIn ? ' selected' : ''}>${esc(monthLabel(addMonths(key, m)))}</option>`).join('');
  return `<div class="jr-change" data-testid="jr-change">
    <div class="jr-h"><h2>Change it and see</h2>${isChanged(c) ? '<button type="button" class="card-link" data-act="jr-reset" data-testid="jr-reset">Back to as now</button>' : ''}</div>
    <div class="jr-sliders">
      ${slider('income', 'Earn', -r.income, r.income, r.step, c.income)}
      ${slider('spend', 'Spend', -r.spend, r.spend, r.step, c.spend)}
      <div class="jr-buy">
        ${slider('buy', 'One big buy', 0, buyMax, 100000, c.buy)}
        <label class="jr-in"><span>In</span><select data-jr="buyIn" aria-label="When">${months}</select></label>
      </div>
    </div>
    ${resultHTML(j)}
  </div>`;
}

function resultHTML(j) {
  const w = journeyWords(j, money);
  return `<div class="jr-result ${j.endChanged == null ? 'off' : j.diff >= 0 ? 'up' : 'down'}" data-testid="jr-result">
      ${j.endChanged == null
        ? '<span class="muted">Move a slider: a green line shows where you end up instead.</span>'
        : `<span><small>In ${esc(spanWords(j.years))}</small><b>${esc(money(j.endChanged))}</b></span>
           <span><small>Than going on like this</small><b class="${j.diff >= 0 ? 'income' : 'expense'}">${esc(signedMoney(j.diff))}</b></span>
           <p class="small">${esc(w.changed)}</p>`}
    </div>`;
}

function yearHTML(j) {
  const y = j.year;
  const tile = (k, v, cls = '') => `<div class="jr-tile"><span class="k">${esc(k)}</span><b class="${cls}">${esc(v)}</b></div>`;
  const max = Math.max(1, ...y.months.flatMap((m) => [m.income, m.spent]));
  const bars = y.months.map((m) => `<div class="jr-bar" title="${esc(`${monthLabel(m.key)}: earned ${money(m.income)}, spent ${money(m.spent)}`)}"><div class="jr-bar-in"><i class="in" style="height:${((m.income / max) * 100).toFixed(1)}%"></i><i class="out" style="height:${((m.spent / max) * 100).toFixed(1)}%"></i></div><span>${esc(monthLabel(m.key, true).slice(0, 3))}</span></div>`).join('');
  const any = y.months.some((m) => m.income || m.spent);
  return `<section class="card jr-year${any ? '' : ' flat'}" data-testid="jr-year">
    <div class="jr-h"><h2>${y.year} so far</h2><button type="button" class="card-link" data-go="reports">See it by category →</button></div>
    <div class="jr-year-in">
      <div class="jr-tiles">
        ${tile('Earned', money(y.earned), 'income')}
        ${tile('Spent', money(y.spent), 'expense')}
        ${tile('Kept', money(y.kept), y.kept >= 0 ? 'income' : 'expense')}
        ${tile('Savings rate', y.rate == null ? '–' : `${Math.round(y.rate * 100)}%`)}
      </div>
      ${any ? `<div class="jr-yr-chart"><div class="jr-bars" role="img" aria-label="Earned and spent each month">${bars}</div><div class="jr-legend muted small"><span><i class="b-in"></i>Earned</span><span><i class="b-out"></i>Spent</span></div></div>` : ''}
    </div>
  </section>`;
}

const MORE = [
  ['life-events', 'Life events', 'A move, a baby, a new job: what they do to the line', '🧭'],
  ['big-plans', 'Big plans', 'Planned big expenses, the future planner, debts', '🏔️'],
  ['wishlist', 'Planned buys', 'Things you want to buy and when you can', '🛍️'],
  ['fu-invest', 'Investing starter', 'Safety first, then a monthly amount', '🌱'],
];
const linkIn = (icon, title, sub) => `<i class="jr-ic" aria-hidden="true">${icon}</i><span class="jr-lt"><b>${esc(title)}</b><span>${esc(sub)}</span></span><i class="jr-arrow" aria-hidden="true">→</i>`;

function linksHTML() {
  const go = (tab, title, sub, icon) => `<a class="jr-link" href="#${tab}">${linkIn(icon, title, sub)}</a>`;
  return `<section class="jr-more" data-testid="jr-more">
    <h2>Go deeper</h2>
    <div class="jr-links">
      ${go('reports', 'Reports', 'Any period, where the money went, export', '📊')}
      ${go('longview', 'You over time', 'Net worth month by month, per account', '📈')}
      ${go('plan', 'Plan · next 90 days', 'Bills, paydays, safe to spend', '🗓️')}
    </div>
    <h2>More plans</h2>
    <div class="jr-links">${MORE.map(([id, title, sub, icon]) => `<button type="button" class="jr-link" data-act="jr-more" data-id="${id}">${linkIn(icon, title, sub)}</button>`).join('')}</div>
  </section>`;
}

export function view() {
  ensureStyles();
  const today = todayISO();
  const j = journey(ctx.state, today, { change: jr.change, years: jr.years });
  const w = journeyWords(j, money);
  const hasData = ctx.state.tx.some((t) => t && !t.deleted);
  return `<header class="top"><div><h1>Past &amp; future</h1><div class="sub">How you did so far, where you are heading, and what a change would do · trying changes no record</div></div>
    <div class="seg jr-span" role="group" aria-label="How far ahead" style="grid-template-columns:repeat(${SPANS.length},1fr)">${SPANS.map((y) => `<button type="button" data-act="jr-span" data-y="${y}" aria-pressed="${y === j.years}" data-testid="jr-span-${y}">${esc(spanWords(y))}</button>`).join('')}</div></header>
  <section class="card jr-main" data-testid="jr-main">
    ${heroHTML(j, w)}
    ${hasData ? chartHTML(j) : '<div class="empty"><b>Nothing logged yet</b>Add your first records and your line starts here.</div>'}
    ${changeHTML(j, today)}
    <details class="jr-how"><summary>How this is worked out</summary>
      <p class="muted small">${esc(w.past)} ${esc(w.year)}</p>
      <p class="muted small">The first 12 months are the same forecast as Plan: your regular bills and income on their dates and your everyday spending. After that, your pace of the last 3 months. The shaded area is the likely range.</p>
    </details>
  </section>
  ${yearHTML(j)}
  ${linksHTML()}`;
}

export function onClick(act, el) {
  if (act === 'jr-span') { jr.years = Number(el.dataset.y) || 1; ctx.render(); return true; }
  if (act === 'jr-reset') { jr.change = { income: 0, spend: 0, buy: 0, buyIn: jr.change.buyIn }; ctx.render(); return true; }
  if (act === 'jr-more') {
    const id = el.dataset.id;
    location.hash = '#future';
    setTimeout(() => document.querySelector(`[data-testid="${id}"]`)?.scrollIntoView({ block: 'start' }), 350);
    return true;
  }
  return false;
}

// While a slider moves, the line and the result follow it: only those two parts are
// drawn again (once a frame), so the slider keeps its grip. Let go: the whole page.
let frame = 0;
function redrawLive() {
  frame = 0;
  if (typeof document === 'undefined') return;
  const chart = document.querySelector('[data-jr-live="chart"]');
  const result = document.querySelector('[data-testid="jr-result"]');
  if (!chart && !result) return;
  const j = journey(ctx.state, todayISO(), { change: jr.change, years: jr.years });
  if (chart) chart.outerHTML = chartHTML(j);
  if (result) result.outerHTML = resultHTML(j);
}

export function onInput(el) {
  const k = el.dataset?.jr;
  if (!k || k === 'buyIn') return false;
  const v = Number(el.value) || 0;
  const out = document.querySelector(`[data-jr-out="${k}"]`);
  if (out) out.textContent = sliderText(k, v);
  jr.change = { ...jr.change, [k]: v };
  if (!frame) frame = (globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16)))(redrawLive);
  return true;
}

export function onChange(el) {
  const k = el.dataset?.jr;
  if (!k) return false;
  jr.change = { ...jr.change, [k]: Number(el.value) || 0 };
  ctx.render();
  return true;
}

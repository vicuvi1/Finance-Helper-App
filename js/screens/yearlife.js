// Plan → This year (#future): "Year so far" (this calendar year against a yearly
// plan, where it ends at your pace, the tax row) and "Your long view" (all your
// money in 1, 5 and 10 years, the freedom number, a link to You over time).
// Numbers: js/yearplan.js (pure, tested). Nothing here changes a record.

import { ctx, esc } from '../ctx.js';
import { formatMoney } from '../money.js';
import { todayISO, monthLabel } from '../dates.js';
import { multiLineChart } from '../charts.js';
import { yearSoFar, yearWords, longView } from '../yearplan.js';
import { monthsText } from '../longview.js';

const cur = () => ctx.state.settings.currency;
const lei = (c) => formatMoney(Math.round(c / 100) * 100, cur());
const short = (c) => formatMoney(Math.round(c / 100) * 100, cur(), { compact: true });
const dayLabel = (iso) => `${Number(iso.slice(8, 10))} ${monthLabel(iso.slice(0, 7))}`;

function monthBars(y) {
  const months = Array.from({ length: 12 }, (_, i) => `${y.year}-${String(i + 1).padStart(2, '0')}`);
  const p = y.pace;
  const rows = months.map((key) => y.months.find((m) => m.key === key) || { key, income: p.income, spent: p.spent, ahead: true });
  const max = Math.max(1, ...rows.map((r) => Math.max(r.income, r.spent)));
  const h = (v) => `${((Math.max(0, v) / max) * 100).toFixed(1)}%`;
  return `<div class="yl-bars" role="img" aria-label="Earned and spent each month of ${y.year}; the months ahead at your pace">
    ${rows.map((r) => `<span class="${r.ahead ? 'ahead' : ''}" title="${esc(monthLabel(r.key))}${r.ahead ? ' (at your pace)' : ''}: ${esc(lei(r.income))} in, ${esc(lei(r.spent))} out"><i class="in" style="--h:${h(r.income)}"></i><i class="out" style="--h:${h(r.spent)}"></i><em>${esc(monthLabel(r.key).slice(0, 1))}</em></span>`).join('')}
  </div>
  <div class="yl-key"><span><i class="in"></i>Earned</span><span><i class="out"></i>Spent</span><span><i class="ahead"></i>Months ahead: at your pace</span></div>`;
}

function planRow(y) {
  const pl = y.plan;
  if (!pl) return '<p class="muted small">Set a monthly budget on a few categories (Plan → Budgets) and this year gets a plan to compare with.</p>';
  const what = pl.kind === 'budget' ? `Your budgets × 12 (${pl.cats} categor${pl.cats === 1 ? 'y' : 'ies'})` : `Last year's spending (no budgets set)`;
  const pct = pl.yearly > 0 ? Math.min(100, (pl.end / pl.yearly) * 100) : 0;
  const so = pl.yearly > 0 ? Math.min(100, (pl.soFar / pl.yearly) * 100) : 0;
  const over = pl.diff < 0;
  return `<div class="yl-plan${over ? ' over' : ''}" data-testid="yl-plan">
    <div class="yl-plan-h"><span>${esc(what)}</span><b>${esc(lei(pl.yearly))}</b></div>
    <div class="yl-meter" role="img" aria-label="Spent so far ${Math.round(so)}% of the plan, ${Math.round(pct)}% by the end of the year at your pace"><i class="so" style="--w:${so.toFixed(1)}%"></i><i class="pace" style="--w:${pct.toFixed(1)}%"></i></div>
    <p class="small">${esc(lei(pl.soFar))} so far · at your pace ${esc(lei(pl.end))} by 31 December · <b class="${over ? 'expense' : 'income'}">${over ? `${esc(lei(-pl.diff))} over` : `${esc(lei(pl.diff))} under`}</b></p>
  </div>`;
}

function taxLine(t) {
  if (!t) return '';
  const when = t.next ? ` by ${esc(dayLabel(t.next.date))} (${esc(t.next.label)})` : '';
  return `<p class="yl-tax" data-testid="yl-tax"><span aria-hidden="true">🧾</span> <span>Tax: <b>${esc(lei(t.estimate))}</b> estimated for ${t.year}, <b>${esc(lei(t.byDeadline))}</b> to set aside${when}. About ${esc(lei(t.perMonth))} a month. <a href="#taxes">Taxes</a></span></p>`;
}

export function yearHTML(today = todayISO()) {
  const y = yearSoFar(ctx.state, today);
  const rate = y.rate == null ? '–' : `${Math.round(y.rate * 100)}%`;
  return `<section class="ty-sec" id="year-so-far" data-testid="year-so-far">
    <div class="ty-h"><h2>Year so far</h2><span class="muted small">${y.year}, January to today</span></div>
    <div class="card yl-year">
      <div class="yl-stats">
        <span><small>Earned</small><b>${esc(short(y.earned))}</b></span>
        <span><small>Spent</small><b>${esc(short(y.spent))}</b></span>
        <span><small>Kept</small><b class="${y.kept < 0 ? 'expense' : ''}">${y.kept < 0 ? '−' : ''}${esc(short(Math.abs(y.kept)))}</b></span>
        <span><small>Savings rate</small><b>${esc(rate)}</b></span>
      </div>
      <p class="yl-words" data-testid="yl-words">${esc(yearWords(y, lei))}</p>
      ${monthBars(y)}
      ${planRow(y)}
      ${taxLine(y.tax)}
    </div>
  </section>`;
}

function freedomHTML(fr) {
  if (!(fr.monthly > 0)) return '<div class="yl-free"><b>Freedom number</b><p class="muted small">Log a month of spending to see how long your money would last without income.</p></div>';
  const n = monthsText(fr.months);
  const r = fr.reach;
  const reach = r?.reached ? `You are past ${fr.target} months already.`
    : r?.never ? `At your pace it doesn't grow: keep a little each month to get to ${fr.target} months.`
    : r?.months ? `At your pace you reach ${fr.target} months in <b>${esc(monthLabel(r.key))}</b> (about ${r.months} month${r.months === 1 ? '' : 's'}).` : '';
  const fill = Math.min(100, (fr.months / fr.target) * 100);
  return `<div class="yl-free" data-testid="yl-freedom">
    <div class="yl-free-h"><span><small>Freedom number</small><b>${esc(n)} month${n === '1' ? '' : 's'}</b></span><small>without any income</small></div>
    <div class="yl-meter" role="img" aria-label="${esc(n)} of ${fr.target} months"><i class="so" style="--w:${fill.toFixed(1)}%"></i></div>
    <p class="small">Your safety money and what is free to plan with (${esc(lei(fr.cushion))}) would cover ${esc(n)} months of spending at ${esc(lei(fr.monthly))} a month. ${reach}</p>
  </div>`;
}

export function longHTML(today = todayISO()) {
  const v = longView(ctx.state, today);
  if (!v.known) {
    return `<section class="ty-sec" id="long-view" data-testid="long-view">
      <div class="ty-h"><h2>Your long view</h2><a class="muted small" href="#longview">You over time →</a></div>
      <div class="card"><div class="empty"><b>Not enough months yet</b>Log a month of income and spending to see where your money could be in 1, 5 and 10 years.</div></div>
    </section>`;
  }
  const lbl = (n) => (n === 0 ? 'Now' : `${n} yr`);
  const series = [{ name: 'At your pace', color: 'var(--gold)', points: v.points.map((p) => ({ label: lbl(p.year), value: p.value })) }];
  if (v.monthlyInvest > 0) series.push({ name: 'Investing half of what you keep', color: 'var(--income)', dash: true, points: v.starter.map((p) => ({ label: lbl(p.year), value: p.value })) });
  const tile = (n) => `<span><small>In ${n} year${n === 1 ? '' : 's'}</small><b class="${v.at[n] < 0 ? 'expense' : ''}">${esc(short(v.at[n]))}</b></span>`;
  return `<section class="ty-sec" id="long-view" data-testid="long-view">
    <div class="ty-h"><h2>Your long view</h2><a class="muted small" href="#longview" data-testid="yl-past">The past: You over time →</a></div>
    <div class="yl-long">
      <div class="card yl-ahead">
        <div class="yl-stats"><span><small>Now</small><b>${esc(short(v.now))}</b></span>${tile(1)}${tile(5)}${tile(10)}</div>
        <div class="fu-legend">${series.map((x) => `<span><i style="background:${x.color}"></i>${esc(x.name)} <b>${esc(short(x.points.at(-1).value))}</b></span>`).join('')}</div>
        ${multiLineChart(series, short, { label: 'Your long view', axis: short, height: 200 })}
        <p class="muted small">Year 1 is the forecast above. After that: what you keep a month now (${v.perMonth >= 0 ? '' : '−'}${esc(lei(Math.abs(v.perMonth)))}), the same every year.${v.invested ? ` Money already invested (${esc(lei(v.invested))}) grows` : ' Invested money grows'} at an example ${v.ratePct}% a year${v.monthlyInvest ? `; the dashed line also invests ${esc(lei(v.monthlyInvest))} a month from year 2` : ''}. Real returns go up and down. An example to learn from, not advice.</p>
      </div>
      <div class="card yl-freecard">${freedomHTML(v.freedom)}</div>
    </div>
  </section>`;
}

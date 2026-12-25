// Plan → This year (#future): "Year so far" (this calendar year against a yearly
// plan, where it ends at your pace, the tax row) and "Your long view" (all your
// money in 1, 5 and 10 years, the freedom number, a link to You over time).
// Numbers: js/yearplan.js (pure, tested). Nothing here changes a record.
// Year so far also has: the bars as "Earned & spent" or "Kept" (one huge month is
// cut, not allowed to flatten the rest), the yearly target you set (sheet,
// settings.yearTarget, synced) and "Last month vs plan" (js/monthcheck.js; the
// same sheet opens from Home's step).

import { ctx, esc } from '../ctx.js';
import { formatMoney, evalAmount, centsToPlain } from '../money.js';
import { todayISO, monthLabel, monthKey, addMonths } from '../dates.js';
import { multiLineChart } from '../charts.js';
import { yearSoFar, yearWords, longView, targetVerdict, barScale, cleanTarget } from '../yearplan.js';
import { checkMonth, checkinFor } from '../monthcheck.js';
import { monthsText } from '../longview.js';
import { aboutWords } from '../future.js';

const cur = () => ctx.state.settings.currency;
const lei = (c) => formatMoney(Math.round(c / 100) * 100, cur());
const short = (c) => formatMoney(Math.round(c / 100) * 100, cur(), { compact: true });
const dayLabel = (iso) => `${Number(iso.slice(8, 10))} ${monthLabel(iso.slice(0, 7))}`;

const mode = () => (ctx.ui?.ylMode === 'kept' ? 'kept' : 'both'); // this visit only, not saved

// One bar: its height on the scale; above the scale it is cut (a break mark and its amount on top).
function bar(cls, v, sc, total = sc.max) {
  const cut = Math.abs(v) > sc.max;
  const h = ((Math.min(Math.abs(v), sc.max) / Math.max(1, total)) * 100).toFixed(1);
  return `<i class="${cls}${cut ? ' cut' : ''}" style="--h:${h}%">${cut ? `<b>${esc(short(Math.abs(v)))}</b>` : ''}</i>`;
}

function monthBars(y) {
  const months = Array.from({ length: 12 }, (_, i) => `${y.year}-${String(i + 1).padStart(2, '0')}`);
  const p = y.pace;
  const rows = months.map((key) => y.months.find((m) => m.key === key) || { key, income: p.income, spent: p.spent, kept: p.kept, ahead: true });
  const kept = mode() === 'kept';
  const toggle = `<div class="seg yl-mode" role="group" aria-label="What the bars show">
    <button type="button" data-act="yl-mode" data-mode="both" aria-pressed="${!kept}">Earned &amp; spent</button><button type="button" data-act="yl-mode" data-mode="kept" aria-pressed="${kept}" data-testid="yl-mode-kept">Kept</button></div>`;
  const title = (r) => `${esc(monthLabel(r.key))}${r.ahead ? ' (at your pace)' : ''}`;
  const em = (r) => `<em>${esc(monthLabel(r.key).slice(0, 1))}</em>`;
  const ahead = '<span><i class="ahead"></i>Months ahead: at your pace</span>';
  const cutNote = (sc) => (sc.capped ? '<span class="yl-cutnote">A cut bar is taller than shown: its amount is on top</span>' : '');
  if (kept) {
    const sc = barScale([rows.map((r) => r.kept)]);
    const posTop = Math.min(sc.max, Math.max(0, ...rows.map((r) => r.kept)));
    const negTop = Math.min(sc.max, Math.max(0, ...rows.map((r) => -r.kept)));
    const total = Math.max(1, posTop + negTop);
    const z = ((negTop / total) * 100).toFixed(1);
    return `${toggle}<div class="yl-bars kept" style="--z:${z}%" role="img" aria-label="Kept each month of ${y.year}: what came in minus what went out; the months ahead at your pace" data-testid="yl-bars">
      ${rows.map((r) => `<span class="${r.ahead ? 'ahead' : ''}" title="${title(r)}: ${r.kept < 0 ? '−' : ''}${esc(lei(Math.abs(r.kept)))} kept"><s class="yl-plot">${bar(r.kept < 0 ? 'neg' : 'pos', r.kept, sc, total)}</s>${em(r)}</span>`).join('')}
    </div>
    <div class="yl-key"><span><i class="pos"></i>Kept</span><span><i class="neg"></i>More went out than came in</span>${ahead}${cutNote(sc)}</div>`;
  }
  const sc = barScale([rows.map((r) => r.income), rows.map((r) => r.spent)]);
  return `${toggle}<div class="yl-bars" role="img" aria-label="Earned and spent each month of ${y.year}; the months ahead at your pace" data-testid="yl-bars">
    ${rows.map((r) => `<span class="${r.ahead ? 'ahead' : ''}" title="${title(r)}: ${esc(lei(r.income))} in, ${esc(lei(r.spent))} out">${bar('in', r.income, sc)}${bar('out', r.spent, sc)}${em(r)}</span>`).join('')}
  </div>
  <div class="yl-key"><span><i class="in"></i>Earned</span><span><i class="out"></i>Spent</span>${ahead}${cutNote(sc)}</div>`;
}

const targetBtn = (txt) => `<button type="button" class="card-link" data-act="yl-target" data-testid="yl-target-btn">${esc(txt)}</button>`;

function planRow(y) {
  const t = targetVerdict(y, lei);
  if (y.target) {
    const what = y.target.kind === 'rate' ? `Your aim: keep ${y.target.value}% of what comes in` : `Your cap: ${lei(y.target.value)} spent this year`;
    const m = t.meter;
    const verdict = t.status ? `<b class="yl-v">${esc(t.label)}.</b> ${esc(t.text.slice(t.label.length + 2))}` : esc(t.text);
    return `<div class="yl-plan yl-t-${t.status || 'none'}" data-testid="yl-plan">
      <div class="yl-plan-h"><span>${esc(what)}</span>${targetBtn('Change')}</div>
      ${m ? `<div class="yl-meter" role="img" aria-label="${y.target.kind === 'rate' ? 'Share kept' : 'Spent'}: ${Math.round(m.so * 100)}% of the aim so far, ${Math.round(m.pace * 100)}% at your pace by December"><i class="pace" style="--w:${(m.pace * 100).toFixed(1)}%"></i><i class="so" style="--w:${(m.so * 100).toFixed(1)}%"></i></div>` : ''}
      <p class="small" data-testid="yl-verdict">${verdict}</p>
    </div>`;
  }
  const pl = y.plan;
  if (pl?.kind === 'budget') {
    const pct = pl.yearly > 0 ? Math.min(100, (pl.end / pl.yearly) * 100) : 0;
    const so = pl.yearly > 0 ? Math.min(100, (pl.soFar / pl.yearly) * 100) : 0;
    const over = pl.diff < 0;
    return `<div class="yl-plan${over ? ' over' : ''}" data-testid="yl-plan">
      <div class="yl-plan-h"><span>Your budgets × 12 (${pl.cats} categor${pl.cats === 1 ? 'y' : 'ies'})</span><b>${esc(lei(pl.yearly))}</b></div>
      <div class="yl-meter" role="img" aria-label="Spent so far ${Math.round(so)}% of the plan, ${Math.round(pct)}% by the end of the year at your pace"><i class="pace" style="--w:${pct.toFixed(1)}%"></i><i class="so" style="--w:${so.toFixed(1)}%"></i></div>
      <p class="small">${esc(lei(pl.soFar))} so far · at your pace ${esc(lei(pl.end))} by 31 December · <b class="${over ? 'expense' : 'income'}">${over ? `${esc(lei(-pl.diff))} over` : `${esc(lei(pl.diff))} under`}</b> · ${targetBtn('Set a yearly target')}</p>
    </div>`;
  }
  if (pl?.kind === 'lastYear') {
    // Only a comparison: spending more than last year is said neutrally, never as "over".
    return `<div class="yl-plan yl-t-none" data-testid="yl-plan">
      <div class="yl-plan-h"><span>Spending next to last year (${esc(lei(pl.yearly))})</span>${targetBtn('Set a target')}</div>
      <p class="small" data-testid="yl-verdict">${esc(t.text)}. ${esc(lei(pl.soFar))} so far, at your pace ${esc(lei(pl.end))} by 31 December.</p>
      <p class="small muted">A target that matters to you: keep a share of what comes in, or a spending cap for the year.</p>
    </div>`;
  }
  return `<div class="yl-plan yl-t-none" data-testid="yl-plan"><div class="yl-plan-h"><span>Give this year a target: keep a share of what comes in, or a spending cap.</span>${targetBtn('Set a target')}</div></div>`;
}

// "Last month vs plan": what the forecast said at the start of last month against what happened.
function checkLine(today) {
  const c = checkinFor(ctx.state, today, short);
  if (!c) return '';
  return `<p class="yl-check yl-t-${c.tone}" data-testid="yl-check"><span aria-hidden="true">📐</span> <span><b>${esc(monthLabel(c.month).split(' ')[0])} vs plan:</b> ${esc(c.words)} <button type="button" class="card-link" data-act="plancheck-open" data-key="${esc(c.month)}">Details</button></span></p>`;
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
      ${checkLine(today)}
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
    : r?.months ? `At your pace you reach ${fr.target} months ${esc(aboutWords(r.months))} (<b>${esc(monthLabel(r.key))}</b>).` : '';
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
  if (v.monthlyInvest > 0) series.push({ name: 'Investing half of what you keep', color: 'var(--second, var(--income))', dash: true, points: v.starter.map((p) => ({ label: lbl(p.year), value: p.value })) });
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

// ---------- The yearly target and last month's check-in (sheets) ----------

function openTargetSheet() {
  const { state } = ctx;
  const y = yearSoFar(state, todayISO());
  const old = cleanTarget(state.settings.yearTarget);
  let kind = old?.kind || 'rate';
  // Starting values: your target, else a little under what you keep now, or last year's spending.
  const rateNow = y.end.rate > 0 ? Math.max(5, Math.floor((y.end.rate * 100) / 5) * 5) : 20;
  const rateVal = old?.kind === 'rate' ? old.value : Math.min(95, rateNow);
  const spendVal = old?.kind === 'spend' ? old.value : Math.round((y.lastYear?.spent || y.end.spent || 0) / 100000) * 100000;
  const pct = (r) => (r == null ? '–' : `${Math.round(Math.max(0, r) * 100)}%`);
  ctx.openSheet(`<h3>A target for ${y.year} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">Pick what matters for your year. Year so far is judged against it, in plain words.</p>
    <div class="seg" role="group" aria-label="Kind of target" style="grid-template-columns:1fr 1fr">
      <button type="button" data-kind="rate" aria-pressed="${kind === 'rate'}">Keep a share</button><button type="button" data-kind="spend" aria-pressed="${kind === 'spend'}">Spending cap</button></div>
    <label class="field" data-for="rate"${kind === 'rate' ? '' : ' hidden'}><span>Keep this share of what comes in (%)</span><input id="yl-t-rate" type="number" min="1" max="95" step="1" inputmode="numeric" value="${rateVal}" aria-label="Share to keep, in percent"></label>
    <label class="field" data-for="spend"${kind === 'spend' ? '' : ' hidden'}><span>Spend at most this much in ${y.year}</span><input id="yl-t-spend" type="text" inputmode="decimal" autocomplete="off" value="${esc(spendVal ? centsToPlain(spendVal) : '')}" placeholder="0" aria-label="Spending cap for the year"></label>
    <p class="muted small">At your pace you keep ${pct(y.end.rate)} and spend ${esc(lei(y.end.spent))} this year${y.lastYear ? ` (${y.year - 1}: ${pct(y.lastYear.rate)}, ${esc(lei(y.lastYear.spent))})` : ''}.</p>
    <div class="btns" style="margin-top:12px">${old ? '<button type="button" class="btn" id="yl-t-del">No target</button>' : ''}<button type="button" class="btn primary" id="yl-t-save" data-testid="yl-t-save">Save</button></div>`, (sheet) => {
    for (const b of sheet.querySelectorAll('[data-kind]')) b.addEventListener('click', () => {
      kind = b.dataset.kind;
      for (const x of sheet.querySelectorAll('[data-kind]')) x.setAttribute('aria-pressed', String(x === b));
      for (const f of sheet.querySelectorAll('[data-for]')) f.hidden = f.dataset.for !== kind;
    });
    const save = (target) => {
      state.settings.yearTarget = target;
      state.settings.updatedAt = Date.now();
      ctx.persistSync();
      ctx.closeSheet();
      ctx.render();
    };
    sheet.querySelector('#yl-t-save').addEventListener('click', () => {
      const raw = kind === 'rate' ? Number(sheet.querySelector('#yl-t-rate').value) : evalAmount(String(sheet.querySelector('#yl-t-spend').value || '').trim());
      const t = cleanTarget({ kind, value: raw });
      if (!t) { ctx.toast(kind === 'rate' ? 'Type a share from 1 to 95' : 'Type an amount, e.g. 150000'); return; }
      save(t);
      ctx.toast('Target saved');
    });
    sheet.querySelector('#yl-t-del')?.addEventListener('click', () => {
      save(null);
      ctx.toast('No yearly target', 'Undo', () => { state.settings.yearTarget = old; state.settings.updatedAt = Date.now(); ctx.persistSync(); ctx.render(); });
    });
  });
}

/** Last month's plan against what happened, figure by figure. Opening it counts as seen (this device, meta.planCheckSeen). */
export function openPlanCheck(key = addMonths(monthKey(todayISO()), -1)) {
  const { state } = ctx;
  const c = checkMonth(state, key, lei);
  if (!c) { ctx.toast('No forecast was kept for that month'); return; }
  state.meta.planCheckSeen = { ...(state.meta.planCheckSeen || {}), [key]: 1 };
  ctx.persist({ quiet: true });
  const diff = (v, good) => (Math.abs(v) < 100 ? '<span class="muted">as planned</span>' : `<b class="${good ? 'income' : 'expense'}">${v > 0 ? '+' : '−'}${esc(lei(Math.abs(v)))}</b>`);
  const row = (name, k, upIsGood) => `<tr><th scope="row">${name}</th><td>${esc(lei(c.planned[k]))}</td><td>${esc(lei(c.actual[k]))}</td><td>${diff(c.diff[k], upIsGood ? c.diff[k] > 0 : c.diff[k] < 0)}</td></tr>`;
  ctx.openSheet(`<h3>${esc(monthLabel(key))}: plan vs what happened <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="yl-check-words yl-t-${c.tone}" data-testid="plancheck-words">${esc(c.words)}</p>
    <table class="yl-check-t"><thead><tr><th></th><th scope="col">Plan</th><th scope="col">Happened</th><th scope="col">vs plan</th></tr></thead>
      <tbody>${row('Money at the end', 'end', true)}${row('Came in', 'income', true)}${row('Went out', 'spent', false)}</tbody></table>
    <p class="muted small">The plan is the forecast the app kept ${c.partial ? `on ${esc(dayLabel(c.from))}, the first day it ran that month (what happened before that counts as planned)` : 'on the 1st'}: bills and incomes on their days plus your usual everyday spending. All your money, work included.</p>
    <div class="btns" style="margin-top:12px"><button type="button" class="btn" data-close>Close</button><a class="btn primary" href="#future" data-close>This year →</a></div>`);
}

export function onClick(act, el) {
  if (act === 'yl-mode') { ctx.ui.ylMode = el.dataset.mode === 'kept' ? 'kept' : 'both'; ctx.render(); return true; }
  if (act === 'yl-target') { openTargetSheet(); return true; }
  if (act === 'plancheck-open') { openPlanCheck(el?.dataset?.key || undefined); ctx.render(); return true; }
  return false;
}

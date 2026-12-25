// Saved plans (Plan → This year, numbers: js/plans.js): plans you keep by name, each a list
// of dated steps, drawn side by side with the line as it is now.
//   one chart          "As now" and every plan that is switched on, over 1, 3 or 10 years
//   a comparison       per plan: where it ends, against as now, its lowest point, whether it
//                      ever runs out; the switch draws it or leaves it off the chart
//   the steps          open a plan to add, change, switch off or remove its steps
// The plans are synced (settings.savedPlans). They change no record.
// Styles: css/plans.css (loaded once, below).

import { ctx, esc } from '../ctx.js';
import { uid } from '../model.js';
import { formatMoney, evalAmount, centsToPlain } from '../money.js';
import { todayISO, monthLabel, addMonths, monthKey } from '../dates.js';
import { multiLineChart } from '../charts.js';
import { pace, readyPlans, cleanGoal } from '../future.js';
import { knownRates } from '../model.js';
import { KINDS, kindOf, kindDefaults, lifeEvents } from '../lifeevents.js';
import { planVsActual } from '../planreal.js';
import { savedPlans, addPlan, updatePlan, removePlan, duplicatePlan, addStep, updateStep, removeStep, toggleStep, stepsInOrder, comparePlansMatrix, fromScenario, adoptOldPlans, MAX_PLANS, MAX_STEPS, PLAN_SPANS } from '../plans.js';

const COLORS = ['var(--second, var(--income))', 'var(--third, var(--info, #6aa7ff))', 'var(--c5, #c58af9)', 'var(--warn)'];
const ui = { years: 1, open: null }; // this page only

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById('sp-css')) return;
  const link = document.createElement('link');
  link.id = 'sp-css';
  link.rel = 'stylesheet';
  link.href = 'css/plans.css';
  document.head.appendChild(link);
}

const cur = () => ctx.state.settings.currency || 'MDL';
const fm = (c) => formatMoney(Math.round(c / 100) * 100, cur());
const short = (c) => formatMoney(Math.round(c / 100) * 100, cur(), { compact: true });
const signed = (c) => `${c > 0 ? '+' : c < 0 ? '−' : ''}${fm(Math.abs(c))}`;
const mon = (k) => monthLabel(k, true);
const spanWords = (y) => (y === 1 ? '1 year' : `${y} years`);
const opts = () => ({ today: todayISO() });
const save = () => { ctx.persistSync(); ctx.render(); };

function pointLabel(k, years) {
  const m = Number(k.slice(5, 7));
  const label = monthLabel(k, true);
  if (years === 1) return { label };
  if (m === 1) return { label, tick: k.slice(0, 4), major: true };
  if (years === 3 && (m - 1) % 3 === 0) return { label, tick: label.slice(0, 3) };
  return { label };
}

function stepRow(plan, s) {
  const k = kindOf(s.kind);
  const on = s.on !== false;
  const nums = [];
  if (s.monthly) nums.push(`<span class="${s.monthly > 0 ? 'income' : 'expense'}">${esc(signed(s.monthly))} a month</span>`);
  if (s.oneOff) nums.push(`<span class="${s.oneOff > 0 ? 'expense' : 'income'}">${esc(signed(-s.oneOff))} once</span>`);
  const range = s.until ? `${mon(s.from)} → ${mon(s.until)}` : `From ${mon(s.from)}`;
  const when = s.monthly && s.oneOff && s.oneOffMonth !== s.from ? `${range} · once in ${mon(s.oneOffMonth)}` : s.monthly ? range : mon(s.oneOffMonth);
  return `<article class="sp-step${on ? '' : ' off'}" data-testid="sp-step">
    <button type="button" class="lev-sw" role="switch" aria-checked="${on}" data-act="sp-step-toggle" data-plan="${esc(plan.id)}" data-id="${esc(s.id)}" aria-label="${esc(s.name)}: ${on ? 'counted, tap to leave it out' : 'left out, tap to count it'}"><i></i></button>
    <span class="sp-when">${esc(when)}</span>
    <b><span aria-hidden="true">${k.emoji}</span> ${esc(s.name)}</b>
    <span class="sp-nums">${nums.join('') || '<span class="muted">No amounts yet</span>'}</span>
    <button type="button" class="icon-btn" data-act="sp-step-edit" data-plan="${esc(plan.id)}" data-id="${esc(s.id)}" aria-label="Change ${esc(s.name)}">✎</button>
  </article>`;
}

function planRow(plan, row, color, c) {
  const open = ui.open === plan.id;
  const steps = stepsInOrder(plan);
  const tone = row.vsBase > 0 ? 'income' : row.vsBase < 0 ? 'expense' : '';
  const low = row.belowZero
    ? `<span class="expense">Runs out in ${esc(monthLabel(row.belowZero))}</span>`
    : `${esc(short(row.lowest.value))}<small> in ${esc(mon(row.lowest.key))}</small>`;
  const metaBits = [
    `${row.steps} step${row.steps === 1 ? '' : 's'}`,
    row.monthly ? `${row.monthly > 0 ? '+' : '−'}${short(Math.abs(row.monthly))}/mo` : '',
    row.oneOff ? `${row.oneOff > 0 ? '−' : '+'}${short(Math.abs(row.oneOff))} once` : '',
    row.breakEven ? `breaks even ${mon(row.breakEven)}` : '',
    row.after ? `${row.after} after this view` : '',
  ].filter(Boolean).join(' · ');
  return `<div class="sp-plan${plan.on ? '' : ' off'}${open ? ' open' : ''}" data-testid="sp-plan" style="--c:${color}">
    <div class="sp-row">
      <button type="button" class="lev-sw" role="switch" aria-checked="${plan.on}" data-act="sp-toggle" data-id="${esc(plan.id)}" aria-label="${esc(plan.name)}: ${plan.on ? 'on the chart, tap to hide' : 'hidden, tap to show'}"><i></i></button>
      <button type="button" class="sp-name" data-act="sp-open" data-id="${esc(plan.id)}" aria-expanded="${open}"><i class="sp-dot"></i><b>${esc(plan.name)}</b><small>${esc(metaBits)}</small></button>
      <span class="sp-fig"><small>In ${esc(spanWords(c.years))}</small><b>${esc(short(row.end))}</b></span>
      <span class="sp-fig"><small>Against as now</small><b class="${tone}">${row.vsBase ? esc(`${row.vsBase > 0 ? '+' : '−'}${short(Math.abs(row.vsBase))}`) : 'the same'}</b></span>
      <span class="sp-fig"><small>Lowest point</small><b>${low}</b></span>
      <button type="button" class="icon-btn" data-act="sp-open" data-id="${esc(plan.id)}" aria-label="${open ? 'Close' : 'Open'} ${esc(plan.name)}">${open ? '▴' : '▾'}</button>
    </div>
    ${open ? `<div class="sp-body">
      ${steps.length ? steps.map((s) => stepRow(plan, s)).join('') : '<p class="muted small sp-empty">No steps yet. A step is one thing that changes: a raise, a move, a car, a trip.</p>'}
      <div class="sp-acts">
        ${plan.steps.length < MAX_STEPS ? `<button type="button" class="btn sm primary" data-act="sp-step-add" data-plan="${esc(plan.id)}" data-testid="sp-step-add">+ Add a step</button>` : `<span class="muted small">A plan holds up to ${MAX_STEPS} steps.</span>`}
        <span class="sp-acts-r"><button type="button" class="btn sm" data-act="sp-rename" data-id="${esc(plan.id)}">Rename</button>
        ${savedPlans(ctx.state).length < MAX_PLANS ? `<button type="button" class="btn sm" data-act="sp-copy" data-id="${esc(plan.id)}">Copy</button>` : ''}
        <button type="button" class="btn sm" data-act="sp-del" data-id="${esc(plan.id)}">Delete</button></span>
      </div>
    </div>` : ''}
  </div>`;
}

function matrixHTML(c, goal) {
  if (!c.rows.length || !c.checkpoints.length) return '';
  const cols = [{ name: 'As now', color: 'var(--gold)', isBase: true }, ...c.rows.map((r, i) => ({ name: r.name, color: COLORS[i % COLORS.length], row: r }))];
  const cellDiff = (v, d) => `<b>${esc(short(v))}</b>${d ? `<small class="${d > 0 ? 'income' : 'expense'}">${d > 0 ? '+' : '−'}${esc(short(Math.abs(d)))}</small>` : ''}`;
  return `<details class="sp-matrix" data-testid="sp-matrix">
    <summary><span>Side-by-side plan breakdown</span><span class="muted small">Checkpoints, break-even &amp; cashflow impact</span></summary>
    <div class="pl-scroll"><table class="pl-table sp-mtable">
      <thead><tr><th>Metric</th>${cols.map((col) => `<th class="num"><i class="sp-mdot" style="background:${col.color}"></i>${esc(col.name)}</th>`).join('')}</tr></thead>
      <tbody>
        <tr><td>Monthly delta</td><td class="num muted">Base</td>${c.rows.map((r) => `<td class="num ${r.monthly > 0 ? 'income' : r.monthly < 0 ? 'expense' : 'muted'}">${r.monthly ? `${r.monthly > 0 ? '+' : '−'}${esc(short(Math.abs(r.monthly)))}/mo` : '—'}</td>`).join('')}</tr>
        <tr><td>One-off costs</td><td class="num muted">—</td>${c.rows.map((r) => `<td class="num ${r.oneOff > 0 ? 'expense' : r.oneOff < 0 ? 'income' : 'muted'}">${r.oneOff ? `${r.oneOff > 0 ? '−' : '+'}${esc(short(Math.abs(r.oneOff)))}` : '—'}</td>`).join('')}</tr>
        ${c.checkpoints.map((cp) => `<tr><td>At ${esc(cp.label)} <span class="muted small">(${esc(mon(cp.key))})</span></td><td class="num"><b>${esc(short(cp.base))}</b></td>${cp.plans.map((p) => `<td class="num">${cellDiff(p.value, p.diff)}</td>`).join('')}</tr>`).join('')}
        <tr><td>Lowest point</td><td class="num">${esc(short(c.base.lowest.value))}<small class="muted"> ${esc(mon(c.base.lowest.key))}</small></td>${c.rows.map((r) => `<td class="num ${r.belowZero ? 'expense' : ''}">${esc(short(r.lowest.value))}<small class="muted"> ${esc(mon(r.lowest.key))}</small></td>`).join('')}</tr>
        <tr><td>Break-even</td><td class="num muted">—</td>${c.rows.map((r) => `<td class="num muted">${r.breakEven ? esc(mon(r.breakEven)) : '—'}</td>`).join('')}</tr>
        ${goal ? `<tr><td>Reaches goal (${esc(short(goal.amount))})</td><td class="num">${c.baseGoalReach ? esc(mon(c.baseGoalReach)) : '<span class="muted">Not in span</span>'}</td>${c.rows.map((r) => `<td class="num">${r.goalReach ? `<b>${esc(mon(r.goalReach))}</b>` : '<span class="muted">Not in span</span>'}</td>`).join('')}</tr>` : ''}
      </tbody>
    </table></div>
  </details>`;
}

/** The "Your plans" card. */
export function sectionHTML() {
  ensureStyles();
  const { state } = ctx;
  const today = todayISO();
  // Quick plans from before saved plans existed (this device only) are kept as saved plans.
  if (state.meta?.scenarios?.length && adoptOldPlans(state, today, { newId: () => `sp-${uid()}` }) >= 0) setTimeout(() => ctx.persistSync(), 0);
  const ready = readyPlans(state, today, knownRates(state));
  const list = savedPlans(state);
  const goal = cleanGoal(state.settings.wealthGoal);
  const c = comparePlansMatrix(state, today, { years: ui.years, goalAmount: goal?.amount || 0 });
  const known = c.pace.months || c.pace.partial;
  const shown = c.rows.map((r, i) => ({ r, color: COLORS[i % COLORS.length] })).filter((x) => x.r.on);
  const pt = (p) => ({ ...pointLabel(p.key, c.years), value: p.value });
  const series = [{ name: 'As now', color: 'var(--gold)', points: c.base.points.map(pt), band: c.base.points.map((p) => ({ low: p.low ?? p.value, high: p.high ?? p.value })) },
    ...shown.map(({ r, color }) => ({ name: r.name, color, dash: true, points: r.points.map(pt) }))];
  const seg = `<div class="seg sp-span" role="group" aria-label="How far ahead" style="grid-template-columns:repeat(${PLAN_SPANS.length},1fr)">${PLAN_SPANS.map((y) => `<button type="button" data-act="sp-span" data-y="${y}" aria-pressed="${y === c.years}" data-testid="sp-span-${y}">${esc(spanWords(y))}</button>`).join('')}</div>`;
  const canAdd = list.length < MAX_PLANS;
  const hasEvents = lifeEvents(state).length > 0;
  return `<section class="card sp-card" id="saved-plans" data-testid="saved-plans">
    <div class="sp-head"><div><h2>Your plans</h2><p class="muted small">Plans you keep by name, each made of dated steps (with optional end dates), next to the line as it is now. They change no record and follow you to your other devices.</p></div>${seg}</div>
    ${list.length && known ? `<div class="sp-chart">${multiLineChart(series, (v) => fm(v), { label: `Your plans over ${spanWords(c.years)}`, axis: (v) => short(v), split: 0, zero: 'auto', height: 260 })}</div>` : ''}
    ${list.length && !known ? '<div class="empty"><b>Not enough months yet</b>Log at least one full month to see where each plan leads.</div>' : ''}
    ${list.length ? `<div class="sp-list">
      <div class="sp-plan base" style="--c:var(--gold)"><div class="sp-row"><span></span>
        <span class="sp-name"><i class="sp-dot"></i><b>As now</b><small>your records and regular payments</small></span>
        <span class="sp-fig"><small>In ${esc(spanWords(c.years))}</small><b>${esc(short(c.base.end))}</b></span>
        <span class="sp-fig"></span>
        <span class="sp-fig"><small>Lowest point</small><b>${c.base.belowZero ? `<span class="expense">Runs out in ${esc(monthLabel(c.base.belowZero))}</span>` : `${esc(short(c.base.lowest.value))}<small> in ${esc(mon(c.base.lowest.key))}</small>`}</b></span><span></span></div></div>
      ${list.map((p, i) => planRow(p, c.rows[i], COLORS[i % COLORS.length], c)).join('')}
    </div>` : `<div class="sp-none"><b>No plans yet</b><span>Make one for each idea you are weighing ("New job", "Bigger flat", "A year abroad") and see them side by side.</span></div>`}
    ${list.length && known ? matrixHTML(c, goal) : ''}
    <div class="sp-foot">
      ${canAdd ? '<button type="button" class="btn primary" data-act="sp-new" data-testid="sp-new">+ New plan</button>' : `<span class="muted small">You can keep ${MAX_PLANS} plans. Delete one to make another.</span>`}
      ${canAdd && hasEvents ? '<button type="button" class="btn" data-act="sp-from-events" data-testid="sp-from-events">Make one from my life events</button>' : ''}
    </div>
    ${canAdd && ready.length ? `<div class="sp-ready"><span class="muted small">Or start from:</span>${ready.map((r) => `<button type="button" class="chip" data-act="sp-ready" data-id="${esc(r.id)}" data-testid="sp-ready-${esc(r.id)}">${esc(r.label)}</button>`).join('')}</div>` : ''}
  </section>`;
}

/** "Plan against what happened": every finished month that has a remembered forecast. */
export function realityHTML() {
  ensureStyles();
  const today = todayISO();
  const p = planVsActual(ctx.state, today, { f: (c) => short(c) });
  if (!p) {
    return `<section class="card pr-card" id="plan-real" data-testid="plan-real"><h2>Plan against what happened</h2>
      <p class="muted small">On the first day you open the app each month, it remembers that month's forecast. When the month is over, it is put next to what really happened here. Your first finished month shows up next month.</p></section>`;
  }
  const max = Math.max(1, ...p.rows.flatMap((r) => [r.planned.spent, r.actual.spent]));
  const w = (v) => `${Math.max(1, (v / max) * 100).toFixed(1)}%`;
  const lean = Math.abs(p.spendMiss) >= 50000 ? ` You usually spend about ${short(Math.abs(p.spendMiss))} ${p.spendMiss > 0 ? 'more' : 'less'} than it says.` : ' Spending is usually close to it.';
  const inc = Math.abs(p.incomeMiss) >= 50000 ? ` Income comes in about ${short(Math.abs(p.incomeMiss))} ${p.incomeMiss > 0 ? 'higher' : 'lower'}.` : '';
  const rows = p.rows.map((r) => {
    const d = r.diff.end;
    return `<button type="button" class="pr-row ${r.tone}" data-act="open-month" data-key="${r.month}" data-testid="pr-row" title="Open ${esc(monthLabel(r.month))} in the Log">
      <span class="pr-m"><b>${esc(mon(r.month))}</b>${r.partial ? '<small>from the day it was made</small>' : ''}</span>
      <span class="pr-bars" aria-hidden="true"><span><i class="plan" style="width:${w(r.planned.spent)}"></i><em>${esc(short(r.planned.spent))} planned</em></span><span><i class="real${r.diff.spent > 0 ? ' over' : ''}" style="width:${w(r.actual.spent)}"></i><em>${esc(short(r.actual.spent))} spent</em></span></span>
      <span class="pr-end"><small>Ended at</small><b>${esc(short(r.actual.end))}</b><em class="${d >= 0 ? 'income' : 'expense'}">${d >= 0 ? '+' : '−'}${esc(short(Math.abs(d)))} against plan</em></span>
      <span class="pr-words">${esc(r.words)}</span>
    </button>`;
  }).join('');
  return `<section class="card pr-card" id="plan-real" data-testid="plan-real">
    <h2>Plan against what happened</h2>
    <p class="pr-sum" data-testid="pr-sum"><b>The plan held in ${p.held} of ${p.count} month${p.count === 1 ? '' : 's'}.</b>${esc(lean)}${esc(inc)}</p>
    <div class="pr-list">${rows}</div>
    <p class="muted small">"Held" = the month ended on the plan or above it. Each month's forecast is the one made on its first day. Click a month for its records.</p>
  </section>`;
}

// ---------- Sheets ----------

function monthOptions(sel, today, { from = 0, count = 60, allowEmpty = false } = {}) {
  const key = monthKey(today);
  const keys = Array.from({ length: count }, (_, i) => addMonths(key, from + i));
  if (sel && !keys.includes(sel)) keys.unshift(sel);
  return `${allowEmpty ? `<option value=""${!sel ? ' selected' : ''}>Ongoing (no end)</option>` : ''}${keys.map((k) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(monthLabel(k))}</option>`).join('')}`;
}

function openNameSheet(plan) {
  ctx.openSheet(`<h3>${plan ? 'Rename the plan' : 'New plan'} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <label class="field"><span>Name</span><input id="sp-name" type="text" maxlength="40" value="${esc(plan?.name || '')}" placeholder="e.g. New job" aria-label="Plan name"></label>
    <div class="btns" style="margin-top:12px"><button type="button" class="btn primary" id="sp-save">${plan ? 'Save' : 'Make it'}</button></div>`, (sheet) => {
    const box = sheet.querySelector('#sp-name');
    const go = () => {
      const name = box.value.trim() || 'My plan';
      if (plan) updatePlan(ctx.state, plan.id, { name }, opts());
      else { const p = addPlan(ctx.state, { name, on: true, steps: [] }, { id: `sp-${uid()}`, ...opts() }); if (p) ui.open = p.id; }
      ctx.closeSheet();
      save();
      if (!plan) ctx.toast(`${name}: now add its first step`);
    };
    sheet.querySelector('#sp-save').addEventListener('click', go);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    setTimeout(() => box.focus(), 0);
  });
}

function openKindSheet(planId) {
  ctx.openSheet(`<h3>Add a step <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">Pick what changes. You set the month and every amount on the next step.</p>
    <div class="lev-kind-grid">${KINDS.map((k) => `<button type="button" class="lev-kind" data-kind="${k.id}"><span aria-hidden="true">${k.emoji}</span><b>${esc(k.label)}</b><small>${esc(k.hint)}</small></button>`).join('')}</div>`, (sheet) => {
    for (const b of sheet.querySelectorAll('[data-kind]')) b.addEventListener('click', () => openStepSheet(planId, null, b.dataset.kind));
  });
}

function openStepSheet(planId, stepId, kind) {
  const today = todayISO();
  const plan = savedPlans(ctx.state).find((p) => p.id === planId);
  if (!plan) return;
  const old = stepId ? plan.steps.find((s) => s.id === stepId) : null;
  if (!old && !kind) { openKindSheet(planId); return; }
  const k = kindOf(old?.kind || kind);
  const e = old || kindDefaults(k.id, today, { income: pace(ctx.state, today).income });
  let dir = e.monthly > 0 ? 'in' : e.monthly < 0 ? 'out' : k.monthly > 0 ? 'in' : 'out';
  const plain = (c) => (c ? centsToPlain(Math.abs(c)) : '');
  ctx.openSheet(`<h3>${k.emoji} ${old ? 'Change the step' : `Add: ${esc(k.label)}`} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <label class="field"><span>Name</span><input id="sp-s-name" type="text" maxlength="40" value="${esc(e.name)}" aria-label="Name"></label>
    <div class="sp-sheet-part"><b>Every month</b>
      <div class="seg" role="group" aria-label="More or less money each month" style="grid-template-columns:1fr 1fr">
        <button type="button" data-dir="out" aria-pressed="${dir === 'out'}">Costs more</button><button type="button" data-dir="in" aria-pressed="${dir === 'in'}">Brings more</button></div>
      <label class="field"><span>${esc(k.monthlyLabel || 'Amount a month')} (leave empty for none)</span><input id="sp-s-monthly" type="text" inputmode="decimal" autocomplete="off" value="${esc(plain(e.monthly))}" placeholder="0" aria-label="Monthly amount"></label>
      <div class="row2">
        <label class="field"><span>Starting</span><select id="sp-s-from" aria-label="Starting month">${monthOptions(e.from, today, { from: 1 })}</select></label>
        <label class="field"><span>Ends (optional)</span><select id="sp-s-until" aria-label="Ending month">${monthOptions(e.until || '', today, { from: 1, count: 120, allowEmpty: true })}</select></label>
      </div></div>
    <div class="sp-sheet-part"><b>Once</b>
      <label class="field"><span>${esc(k.oneOffLabel || 'A cost paid once')} (leave empty for none)</span><input id="sp-s-once" type="text" inputmode="decimal" autocomplete="off" value="${esc(plain(e.oneOff))}" placeholder="0" aria-label="One-off amount"></label>
      <label class="field"><span>In</span><select id="sp-s-once-month" aria-label="Month of the one-off">${monthOptions(e.oneOffMonth, today)}</select></label></div>
    <p class="muted small">Amounts can be sums, e.g. 1200+300. Set an end month for fixed-length contracts, leases, or courses.</p>
    <div class="btns" style="margin-top:12px">${old ? '<button type="button" class="btn" id="sp-s-del">Remove</button>' : ''}<button type="button" class="btn primary" id="sp-s-save">${old ? 'Save' : 'Add'}</button></div>`, (sheet) => {
    const val = (sel) => sheet.querySelector(sel)?.value ?? '';
    const amt = (sel) => { const t = String(val(sel)).trim(); if (!t) return 0; const c = evalAmount(t.replace(/^[−+-]/, '')); return c == null ? null : c; };
    for (const b of sheet.querySelectorAll('[data-dir]')) b.addEventListener('click', () => {
      dir = b.dataset.dir;
      for (const x of sheet.querySelectorAll('[data-dir]')) x.setAttribute('aria-pressed', String(x === b));
    });
    sheet.querySelector('#sp-s-save').addEventListener('click', () => {
      const monthly = amt('#sp-s-monthly');
      const oneOff = amt('#sp-s-once');
      if (monthly == null || oneOff == null) { ctx.toast('Type a number, e.g. 2000 or 1200+300'); return; }
      if (!monthly && !oneOff) { ctx.toast('Type an amount first'); return; }
      const from = val('#sp-s-from');
      const until = val('#sp-s-until') || null;
      if (until && until < from) { ctx.toast('End month must be on or after the starting month'); return; }
      const fields = { kind: k.id, name: val('#sp-s-name').trim() || k.label, on: old ? old.on !== false : true, from, ...(until ? { until } : { until: null }), monthly: dir === 'in' ? monthly : -monthly, oneOff, oneOffMonth: val('#sp-s-once-month') };
      if (old) updateStep(ctx.state, planId, old.id, fields, opts());
      else addStep(ctx.state, planId, fields, { id: `st-${uid()}`, ...opts() });
      ctx.closeSheet();
      save();
    });
    sheet.querySelector('#sp-s-del')?.addEventListener('click', () => {
      removeStep(ctx.state, planId, old.id, opts());
      ctx.closeSheet();
      save();
      ctx.toast(`Removed ${old.name}`, 'Undo', () => { addStep(ctx.state, planId, { ...old }, { id: `st-${uid()}`, ...opts() }); save(); });
    });
    if (!old) setTimeout(() => sheet.querySelector(k.ask.includes('monthly') ? '#sp-s-monthly' : '#sp-s-once')?.focus(), 0);
  });
}

// ---------- Taps ----------

export function onClick(act, el) {
  if (!act || !act.startsWith('sp-')) return false;
  const id = el?.dataset?.id;
  const planId = el?.dataset?.plan;
  if (act === 'sp-span') { ui.years = Number(el.dataset.y) || 1; ctx.render(); return true; }
  if (act === 'sp-open') { ui.open = ui.open === id ? null : id; ctx.render(); return true; }
  if (act === 'sp-new') { openNameSheet(null); return true; }
  if (act === 'sp-rename') { const p = savedPlans(ctx.state).find((x) => x.id === id); if (p) openNameSheet(p); return true; }
  if (act === 'sp-toggle') { const p = savedPlans(ctx.state).find((x) => x.id === id); if (p) { updatePlan(ctx.state, id, { on: p.on === false }, opts()); save(); } return true; }
  if (act === 'sp-copy') { const p = duplicatePlan(ctx.state, id, { newId: () => `sp-${uid()}`, ...opts() }); if (p) { ui.open = p.id; save(); } return true; }
  if (act === 'sp-del') {
    const gone = removePlan(ctx.state, id);
    if (gone) {
      if (ui.open === id) ui.open = null;
      save();
      ctx.toast(`Deleted ${gone.name}`, 'Undo', () => { addPlan(ctx.state, { ...gone, steps: gone.steps.map((s) => ({ ...s, id: `st-${uid()}` })) }, { id: `sp-${uid()}`, ...opts() }); save(); });
    }
    return true;
  }
  if (act === 'sp-ready') {
    const r = readyPlans(ctx.state, todayISO(), knownRates(ctx.state)).find((x) => x.id === id);
    const p = r ? addPlan(ctx.state, fromScenario(r.scenario, todayISO(), () => `st-${uid()}`), { id: `sp-${uid()}`, ...opts() }) : null;
    if (p) { ui.open = p.id; save(); ctx.toast(`${p.name}: change any amount or month in its steps`); }
    return true;
  }
  if (act === 'sp-from-events') {
    const steps = lifeEvents(ctx.state).slice(0, MAX_STEPS).map((e) => ({ ...e, id: `st-${uid()}` }));
    const p = addPlan(ctx.state, { name: 'My life events', on: true, steps }, { id: `sp-${uid()}`, ...opts() });
    if (p) { ui.open = p.id; save(); ctx.toast('Made a plan from your life events. Change it freely: the events stay as they are.'); }
    return true;
  }
  if (act === 'sp-step-add') { openStepSheet(planId, null, null); return true; }
  if (act === 'sp-step-edit') { openStepSheet(planId, id, null); return true; }
  if (act === 'sp-step-toggle') { if (toggleStep(ctx.state, planId, id, opts())) save(); return true; }
  return false;
}

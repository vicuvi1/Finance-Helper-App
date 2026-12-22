// Plan → 🧭 Future planner (numbers: js/lifeplan.js). The sliders and direct inputs update
// the answer, chart, yearly schedule and each goal live; letting go saves them (synced).

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { evalAmount, formatMoney } from '../money.js';
import { todayISO, monthLabel, addMonths, monthKey } from '../dates.js';
import { lifeGoals, planInputs, project, yearlySummary, PLANNER_PRESETS, addGoal, updateGoal, removeGoal, setInput } from '../lifeplan.js';

const live = {}; // slider values while dragging (not saved yet)
const draft = { name: '', amount: '', month: '' };
const viewState = { real: false }; // today's purchasing power toggle (this visit only)

const SLIDERS = [
  { key: 'income', label: 'Comes in a month', unit: 'money', min: 0, step: 50000 },
  { key: 'spending', label: 'You spend a month', unit: 'money', min: 0, step: 50000 },
  { key: 'prices', label: 'Prices rise a year', unit: '%', min: 0, max: 15, step: 0.5 },
  { key: 'raise', label: 'Your income grows a year', unit: '%', min: 0, max: 20, step: 0.5 },
  { key: 'ret', label: 'Your savings earn a year', unit: '%', min: 0, max: 12, step: 0.5 },
  { key: 'keep', label: 'Always keep aside', unit: 'months', min: 0, max: 12, step: 1 },
];

const GOAL_TEMPLATES = [
  { id: 'apt', emoji: '🏠', name: 'Apartment down payment', amount: 30000000, months: 36 },
  { id: 'car', emoji: '🚗', name: 'Car', amount: 15000000, months: 18 },
  { id: 'sab', emoji: '✈️', name: 'Sabbatical / Travel', amount: 8000000, months: 24 },
  { id: 'edu', emoji: '🎓', name: 'Course / Education', amount: 4000000, months: 12 },
];

function inputs() {
  const base = planInputs(ctx.state, todayISO());
  return { ...base, ...live };
}

const cur = () => ctx.state.settings.currency || 'MDL';
const fm = (c, o) => formatMoney(Math.round(c / 100) * 100, cur(), o);
const fc = (c) => formatMoney(Math.round(c / 10000) * 10000, cur(), { compact: true });
const mon = (k) => monthLabel(k);

function chart(p) {
  const real = viewState.real;
  const W = 1000;
  const H = 300;
  const L = 92;
  const T = 24;
  const B = 34;
  const ms = p.months;
  const moneyOf = (m) => (real ? m.realMoney : m.money);
  const keepOf = (m) => (real ? m.realKeep : m.keep);
  const vals = ms.flatMap((m) => [moneyOf(m), keepOf(m)]);
  const max = Math.max(1, ...vals);
  const min = Math.min(0, ...vals);
  const x = (i) => L + (i / Math.max(1, ms.length - 1)) * (W - L - 12);
  const y = (v) => T + (1 - (v - min) / (max - min || 1)) * (H - T - B);
  const line = ms.map((m, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(moneyOf(m)).toFixed(1)}`).join(' ');
  const area = `${line} L${x(ms.length - 1).toFixed(1)} ${y(min).toFixed(1)} L${x(0).toFixed(1)} ${y(min).toFixed(1)} Z`;
  const keep = ms.map((m, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(keepOf(m)).toFixed(1)}`).join(' ');
  const years = ms.map((m, i) => ({ m, i })).filter(({ m }) => m.key.endsWith('-01'));
  const step = Math.ceil(years.length / 10) || 1;
  const ticks = years.filter((_, j) => j % step === 0).map(({ m, i }) => `<text x="${x(i).toFixed(1)}" y="${H - 10}" text-anchor="middle">${m.key.slice(0, 4)}</text><line x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${T}" y2="${H - B}" class="lp-grid"></line>`).join('');
  const marks = p.goals.map((g) => {
    const i = ms.findIndex((m) => m.key === g.month);
    if (i < 0) return '';
    const defl = real ? ((1 + (p.inputs.prices || 0) / 100) ** (i / 12)) : 1;
    const beforeV = Math.round(g.before / defl);
    const afterV = Math.round(g.after / defl);
    const cy = y(beforeV);
    return `<g class="lp-mark ${g.fits ? 'ok' : 'bad'}"><title>${esc(g.name)}, ${esc(mon(g.month))}: ${esc(fm(real ? g.amount : g.cost))}${g.fits ? ' — fits' : ` — short by ${esc(fm(g.short))}`}</title>
      <line x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${cy.toFixed(1)}" y2="${y(afterV).toFixed(1)}" class="lp-drop"></line>
      <circle cx="${x(i).toFixed(1)}" cy="${cy.toFixed(1)}" r="8"></circle>
      <text x="${x(i).toFixed(1)}" y="${(cy - 14).toFixed(1)}" text-anchor="middle">${esc(g.name)}</text></g>`;
  }).join('');
  const zero = min < 0 ? `<line x1="${L}" x2="${W - 12}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="lp-zero"></line>` : '';
  return `<svg class="lp-chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Your money month by month until ${esc(mon(ms.at(-1).key))}, with your goals marked">
    <defs><linearGradient id="lp-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--gold)" stop-opacity="0.25"></stop><stop offset="1" stop-color="var(--gold)" stop-opacity="0"></stop></linearGradient></defs>
    ${ticks}${zero}
    <text x="${L - 8}" y="${(y(max) + 4).toFixed(1)}" text-anchor="end">${esc(fc(max))}</text>
    <text x="${L - 8}" y="${(y(Math.max(0, min)) + 4).toFixed(1)}" text-anchor="end">${esc(fc(Math.max(0, min)))}</text>
    <path d="${area}" fill="url(#lp-g)"></path>
    <path d="${keep}" class="lp-keep"></path>
    <path d="${line}" class="lp-line"></path>
    ${marks}
  </svg>`;
}

function yearlyTableHTML(p) {
  const rows = yearlySummary(p);
  if (!rows.length) return '';
  return `<details class="card lp-card lp-yearly" data-testid="lp-yearly" open>
    <summary><span>Year-by-year wealth schedule</span><span class="muted small">${rows.length} years · income, spending, returns &amp; goals</span></summary>
    <div class="pl-scroll"><table class="pl-table">
      <thead><tr><th>Year</th><th class="num">Income</th><th class="num">Spending</th><th class="num">Returns</th><th class="num">Goals</th><th class="num">Closing</th><th class="num">Today's value</th><th class="num">Buffer</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${esc(r.year)}</b>${r.goalNames.length ? ` <span class="pill pill-gold">${esc(r.goalNames.join(', '))}</span>` : ''}</td>
        <td class="num income">${r.income ? `+${esc(fc(r.income))}` : '—'}</td>
        <td class="num expense">${r.spending ? `−${esc(fc(r.spending))}` : '—'}</td>
        <td class="num ${r.returns > 0 ? 'income' : 'muted'}">${r.returns > 0 ? `+${esc(fc(r.returns))}` : '—'}</td>
        <td class="num ${r.goalSpend > 0 ? 'expense' : 'muted'}">${r.goalSpend > 0 ? `−${esc(fc(r.goalSpend))}` : '—'}</td>
        <td class="num ${r.endMoney < r.keepAside ? 'expense' : ''}"><b>${esc(fc(r.endMoney))}</b></td>
        <td class="num muted">${esc(fc(r.realEndMoney))}</td>
        <td class="num muted">${esc(fc(r.keepAside))}</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </details>`;
}

function resultHTML() {
  const today = todayISO();
  const p = project(ctx.state, today, inputs());
  const goals = p.goals;
  const bad = goals.filter((g) => !g.fits);
  const answer = !goals.length
    ? `<h2 class="lp-answer">${p.skipped?.length ? 'Pick a new month for your goal below to see if the money will be there.' : 'Add a big goal below to see if the money will be there.'}</h2>`
    : !bad.length
      ? `<h2 class="lp-answer ok">${goals.length === 1 ? 'It fits.' : goals.length === 2 ? 'Both fit.' : `All ${goals.length} fit.`}</h2><p class="lp-sub">The money is there for each, and you still keep ${esc(String(p.inputs.keep))} month${p.inputs.keep === 1 ? '' : 's'} of spending aside. Lowest point: ${esc(fm(p.lowest.money))} in ${esc(mon(p.lowest.key))}.</p>`
      : `<h2 class="lp-answer">${goals.length - bad.length} of ${goals.length} fit${goals.length - bad.length === 1 ? 's' : ''}.</h2><p class="lp-sub"><b>${esc(bad[0].name)}</b> is short by ${esc(fm(bad[0].short))} in ${esc(mon(bad[0].month))}: put aside about <b>${esc(fm(bad[0].extra))} more a month</b>${bad[0].earliest ? `, or move it to <b>${esc(mon(bad[0].earliest))}</b>` : ''}.${bad.length > 1 ? ` ${bad.length - 1} more below.` : ''}${!bad[0].fitsAlone ? '' : ' On its own it would fit: it clashes with the goals before it.'}</p>`;
  const cells = (g) => `
      <td><input class="st-in" data-lp-edit="name" value="${esc(g.name)}" aria-label="Goal"></td>
      <td><input class="st-in st-num" data-lp-edit="amount" value="${esc(String(Math.round(g.amount / 100)))}" inputmode="decimal" aria-label="Cost in today's money"></td>
      <td><input class="st-in" type="month" data-lp-edit="month" value="${esc(g.month)}" aria-label="When"></td>`;
  const del = (g) => `<td class="num"><button type="button" class="icon-btn" data-lp-act="delete" aria-label="Remove ${esc(g.name)}" title="Remove">🗑️</button></td></tr>`;
  const skippedRows = (p.skipped || []).map((g) => `<tr data-id="${esc(g.id)}" data-testid="lp-row">${cells(g)}
      <td class="lp-status bad">${g.state === 'passed' ? 'This date has passed' : 'More than 30 years ahead'}<br><small class="muted">Pick ${g.state === 'passed' ? 'a new' : 'a nearer'} month to see if it fits.</small></td>
      ${del(g)}`).join('');
  const rows = skippedRows + goals.map((g) => `<tr data-id="${esc(g.id)}" data-testid="lp-row">
      <td><input class="st-in" data-lp-edit="name" value="${esc(g.name)}" aria-label="Goal"></td>
      <td><input class="st-in st-num" data-lp-edit="amount" value="${esc(String(Math.round(g.amount / 100)))}" inputmode="decimal" aria-label="Cost in today's money"></td>
      <td><input class="st-in" type="month" data-lp-edit="month" value="${esc(g.month)}" aria-label="When"></td>
      <td class="lp-status ${g.fits ? 'ok' : 'bad'}">${g.fits ? `✓ Fits · ${esc(fc(g.after))} left after` : `Short by ${esc(fm(g.short))}<br><small>${esc(fm(g.extra))} more a month${g.earliest ? ` · <button type="button" class="linkish" data-lp-act="fit" data-id="${esc(g.id)}" data-month="${esc(g.earliest)}" data-testid="lp-fit-btn">Move to ${esc(mon(g.earliest))}</button>` : ''}</small>`}<br><small class="muted">costs ${esc(fm(g.cost))} by then</small></td>
      <td class="num"><button type="button" class="icon-btn" data-lp-act="delete" aria-label="Remove ${esc(g.name)}" title="Remove">🗑️</button></td></tr>`).join('');
  const next = addMonths(monthKey(today), 24);
  const modeSeg = `<div class="seg lp-mode" role="group" aria-label="Chart value scale"><button type="button" data-lp-act="mode" data-real="0" aria-pressed="${!viewState.real}">Nominal</button><button type="button" data-lp-act="mode" data-real="1" aria-pressed="${viewState.real}" data-testid="lp-mode-real">Today's money</button></div>`;
  const tplBar = `<div class="lp-tpls"><span class="muted small">Quick add:</span>${GOAL_TEMPLATES.map((t) => `<button type="button" class="chip" data-lp-act="tpl" data-tpl="${t.id}">${t.emoji} ${esc(t.name)}</button>`).join('')}</div>`;
  return `${answer}
    ${goals.length ? `<section class="card lp-card"><div class="lp-ch-head"><span class="muted small">${viewState.real ? "Adjusted for inflation (today's purchasing power)" : 'Future nominal balances'}</span>${modeSeg}</div>${chart(p)}<p class="muted small lp-legend"><span class="lp-key line"></span> your money, month by month · <span class="lp-key keep"></span> kept aside (${esc(String(p.inputs.keep))} months of spending) · <span class="lp-key dot ok"></span> fits · <span class="lp-key dot bad"></span> not yet</p></section>` : ''}
    <section class="card lp-card"><div class="lp-ghead"><h3 class="lp-h3">Your big goals <span class="muted small">(in today's money)</span></h3>${tplBar}</div>
      <div class="st-wrap"><table class="st-table lp-table"><colgroup><col style="width:26%"><col style="width:15%"><col style="width:18%"><col><col style="width:48px"></colgroup><thead><tr><th>Goal</th><th>Costs today</th><th>When</th><th>Will the money be there?</th><th></th></tr></thead><tbody>
      ${rows}
      <tr class="st-new"><td><input class="st-in" data-lp="name" value="${esc(draft.name)}" placeholder="e.g. Apartment down payment" aria-label="New goal"></td>
        <td><input class="st-in st-num" data-lp="amount" value="${esc(draft.amount)}" placeholder="0" inputmode="decimal" aria-label="Cost in today's money"></td>
        <td><input class="st-in" type="month" data-lp="month" value="${esc(draft.month || next)}" min="${esc(monthKey(today))}" aria-label="When"></td>
        <td colspan="2"><button type="button" class="btn primary sm" data-lp-act="add" data-testid="lp-add">Add goal</button></td></tr>
      </tbody></table></div></section>
    ${yearlyTableHTML(p)}`;
}

function sliderHTML(s, inp) {
  const v = inp[s.key];
  const b = inp.baseline;
  const max = s.unit === 'money' ? Math.max(100000, Math.ceil((Math.max(b.income, b.spending, v) * 2.5) / 100000) * 100000) : s.max;
  const shown = s.unit === 'money' ? fm(v) : s.unit === '%' ? `${String(v).replace('.', ',')}%` : `${v} month${v === 1 ? '' : 's'}`;
  const numVal = s.unit === 'money' ? String(Math.round(v / 100)) : String(v);
  const fromRecords = s.unit === 'money' && b.months ? `<button type="button" class="linkish small" data-lp-reset="${s.key}">from your records: ${esc(fm(s.key === 'income' ? b.income : b.spending))}</button>` : '';
  return `<label class="lp-slider"><span class="lp-sl-top"><span>${esc(s.label)}</span><span class="lp-sl-right"><b data-lp-val="${s.key}">${esc(shown)}</b><input type="text" inputmode="decimal" class="lp-num-in" data-lp-num="${s.key}" value="${esc(numVal)}" aria-label="${esc(s.label)} exact value"></span></span>
    <input type="range" data-lp-slider="${s.key}" min="${s.min}" max="${max}" step="${s.step}" value="${v}" aria-label="${esc(s.label)}">${fromRecords}</label>`;
}

export function tab() {
  const inp = inputs();
  const presets = `<div class="lp-presets" role="group" aria-label="Scenario presets" data-testid="lp-presets">
    ${PLANNER_PRESETS.map((pr) => `<button type="button" class="chip" data-lp-act="preset" data-preset="${pr.id}" title="${esc(pr.desc)}">${esc(pr.label)}</button>`).join('')}
  </div>`;
  return `<div class="lp" data-testid="life-planner">
    <div class="lp-main" id="lp-result">${resultHTML()}</div>
    <aside class="card lp-side"><h3 class="lp-h3">What if…</h3>
      <p class="muted small" style="margin-top:0">Starts from your last ${inp.baseline.months || 'few'} months and the ${esc(fm(inp.money))} you have now (cards, cash, savings; not crypto). Drag sliders, type exact values, or pick a preset.</p>
      ${presets}
      ${SLIDERS.map((s) => sliderHTML(s, inp)).join('')}
      <p class="muted small" style="margin-bottom:0">A guide, not a promise: real months go up and down.</p>
    </aside>
  </div>`;
}

function label(key, v) {
  const s = SLIDERS.find((x) => x.key === key);
  const el = document.querySelector(`[data-lp-val="${key}"]`);
  if (el) el.textContent = s.unit === 'money' ? fm(v) : s.unit === '%' ? `${String(v).replace('.', ',')}%` : `${v} month${v === 1 ? '' : 's'}`;
  const numEl = document.querySelector(`[data-lp-num="${key}"]`);
  if (numEl && document.activeElement !== numEl) numEl.value = s.unit === 'money' ? String(Math.round(v / 100)) : String(v);
}

function add() {
  const amount = evalAmount(draft.amount);
  if (!draft.name.trim()) { ctx.toast('What is the goal? e.g. Apartment down payment'); return; }
  if (!(amount > 0)) { ctx.toast('How much would it cost today?'); return; }
  const month = draft.month || addMonths(monthKey(todayISO()), 24);
  addGoal(ctx.state, { name: draft.name, amount, month }, { id: M.uid() });
  Object.assign(draft, { name: '', amount: '', month: '' });
  ctx.commit();
  ctx.toast('Goal added', 'Undo', () => ctx.undo());
}

let bound = false;
export function init() {
  if (bound || typeof document === 'undefined') return;
  bound = true;
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t?.dataset?.lp) { draft[t.dataset.lp] = t.value; return; }
    const key = t?.dataset?.lpSlider;
    if (key) {
      live[key] = Number(t.value);
      label(key, live[key]);
      const box = document.getElementById('lp-result');
      if (box) box.innerHTML = resultHTML();
      return;
    }
    const numKey = t?.dataset?.lpNum;
    if (numKey) {
      const s = SLIDERS.find((x) => x.key === numKey);
      if (!s) return;
      const parsed = s.unit === 'money' ? evalAmount(t.value) : Number(String(t.value).replace(',', '.'));
      if (parsed == null || !Number.isFinite(parsed) || parsed < 0) return;
      const clamped = s.unit === 'money' ? parsed : Math.min(s.max, Math.max(s.min, parsed));
      live[numKey] = clamped;
      const slider = document.querySelector(`[data-lp-slider="${numKey}"]`);
      if (slider) {
        if (clamped > Number(slider.max)) slider.max = String(clamped);
        slider.value = String(clamped);
      }
      label(numKey, clamped);
      const box = document.getElementById('lp-result');
      if (box) box.innerHTML = resultHTML();
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t?.dataset?.lp) { draft[t.dataset.lp] = t.value; return; }
    const key = t?.dataset?.lpSlider;
    if (key) {
      setInput(ctx.state, key, Number(t.value));
      delete live[key];
      ctx.commit();
      return;
    }
    const numKey = t?.dataset?.lpNum;
    if (numKey) {
      const s = SLIDERS.find((x) => x.key === numKey);
      if (!s) return;
      const parsed = s.unit === 'money' ? evalAmount(t.value) : Number(String(t.value).replace(',', '.'));
      if (parsed == null || !Number.isFinite(parsed) || parsed < 0) return;
      const clamped = s.unit === 'money' ? parsed : Math.min(s.max, Math.max(s.min, parsed));
      setInput(ctx.state, numKey, clamped);
      delete live[numKey];
      ctx.commit();
      return;
    }
    const field = t?.dataset?.lpEdit;
    if (field) {
      const id = t.closest('tr')?.dataset.id;
      const v = field === 'amount' ? evalAmount(t.value) : t.value.trim();
      if (!id || (field === 'amount' && !(v > 0)) || !v) return;
      updateGoal(ctx.state, id, { [field]: v });
      ctx.commit();
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target?.dataset?.lp) { e.preventDefault(); draft[e.target.dataset.lp] = e.target.value; add(); } });
  document.addEventListener('click', (e) => {
    const r = e.target.closest?.('[data-lp-reset]');
    if (r) { setInput(ctx.state, r.dataset.lpReset, null); ctx.commit(); return; }
    const b = e.target.closest?.('[data-lp-act]');
    if (!b) return;
    const act = b.dataset.lpAct;
    if (act === 'add') add();
    else if (act === 'mode') {
      viewState.real = b.dataset.real === '1';
      const box = document.getElementById('lp-result');
      if (box) box.innerHTML = resultHTML();
    } else if (act === 'fit') {
      const id = b.dataset.id;
      const month = b.dataset.month;
      if (id && month && updateGoal(ctx.state, id, { month })) {
        ctx.commit();
        ctx.toast(`Moved goal to ${mon(month)}`, 'Undo', () => ctx.undo());
      }
    } else if (act === 'tpl') {
      const tpl = GOAL_TEMPLATES.find((x) => x.id === b.dataset.tpl);
      if (tpl) {
        draft.name = tpl.name;
        draft.amount = String(Math.round(tpl.amount / 100));
        draft.month = addMonths(monthKey(todayISO()), tpl.months);
        const box = document.getElementById('lp-result');
        if (box) box.innerHTML = resultHTML();
      }
    } else if (act === 'preset') {
      const pr = PLANNER_PRESETS.find((x) => x.id === b.dataset.preset);
      if (pr) {
        const base = planInputs(ctx.state, todayISO()).baseline;
        const patch = pr.patch(base);
        for (const [k, v] of Object.entries(patch)) {
          delete live[k];
          setInput(ctx.state, k, v);
        }
        ctx.commit();
        ctx.toast(`Applied "${pr.label}" assumptions`);
      }
    } else if (act === 'delete') {
      const id = b.closest('tr')?.dataset.id;
      if (id && removeGoal(ctx.state, id)) { ctx.commit(); ctx.toast('Removed', 'Undo', () => ctx.undo()); }
    }
  });
}

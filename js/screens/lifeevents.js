// Life events and "Can I afford it?" for the year ahead (numbers: js/lifeevents.js).
// Two cards meant for Plan → "This year" (#future):
//   sectionHTML()  your life events (a move, a trip, a car, a new client…), each with an
//                  on/off switch, and one line with what they do to your money in 12 months;
//   affordHTML()   "Can I afford it?": an amount and a month → a plain answer, with
//                  "Add to plan" (a planned big buy, as a life event).
// activeScenario() gives the events that are on as a js/future.js scenario, for a
// second "With your life events" line on the Future chart.
// The events are synced (settings.lifeEvents); trying an amount in the box saves nothing.

import { ctx, esc } from '../ctx.js';
import { uid } from '../model.js';
import { formatMoney, evalAmount, centsToPlain } from '../money.js';
import { todayISO, monthLabel, addMonths, monthKey } from '../dates.js';
import { pace } from '../future.js';
import { KINDS, kindOf, lifeEvents, kindDefaults, addEvent, updateEvent, toggleEvent, removeEvent, toScenario, eventsEffect, affordCheck } from '../lifeevents.js';

const draft = { amount: '', month: '' }; // the afford box while you type (this device, not saved)

const cur = () => ctx.state.settings.currency || 'MDL';
const fm = (c) => formatMoney(Math.round(c / 100) * 100, cur());
const signed = (c) => `${c > 0 ? '+' : '−'}${fm(Math.abs(c))}`;
const mon = (k) => monthLabel(k, true);

/** The events that are on, as one scenario for js/future.js (compareScenarios / futureLine). */
export function activeScenario(today = todayISO()) {
  return toScenario(lifeEvents(ctx.state), today);
}

function monthOptions(sel, today, { from = 0, count = 24 } = {}) {
  const key = monthKey(today);
  return Array.from({ length: count }, (_, i) => addMonths(key, from + i))
    .map((k) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(monthLabel(k))}</option>`).join('');
}

function eventCard(e, today) {
  const k = kindOf(e.kind);
  const on = e.on !== false;
  const nums = [];
  if (e.monthly) nums.push(`<span class="${e.monthly > 0 ? 'income' : 'expense'}">${esc(signed(e.monthly))} a month</span>`);
  if (e.oneOff) nums.push(`<span class="${e.oneOff > 0 ? 'expense' : 'income'}">${esc(signed(-e.oneOff))} once${e.monthly && e.oneOffMonth !== e.from ? ` · ${esc(mon(e.oneOffMonth))}` : ''}</span>`);
  const when = e.monthly ? `From ${mon(e.from)}` : mon(e.oneOffMonth);
  const far = (e.monthly ? e.from : e.oneOffMonth) > addMonths(monthKey(today), 12);
  return `<article class="lev-ev${on ? '' : ' off'}" data-testid="lev-event">
    <button type="button" class="lev-sw" role="switch" aria-checked="${on}" data-act="lev-toggle" data-id="${esc(e.id)}" aria-label="${esc(e.name)}: ${on ? 'on, tap to leave it out' : 'off, tap to count it'}"><i></i></button>
    <div class="lev-ev-main"><b><span aria-hidden="true">${k.emoji}</span> ${esc(e.name)}</b><small>${esc(when)}${far ? ' · after the next 12 months' : ''}</small></div>
    <div class="lev-ev-nums">${nums.join('') || '<span class="muted">No amounts yet</span>'}</div>
    <button type="button" class="icon-btn" data-act="lev-edit" data-id="${esc(e.id)}" aria-label="Change ${esc(e.name)}">✎</button>
  </article>`;
}

function effectLine(today) {
  const list = lifeEvents(ctx.state);
  if (!list.length) return '';
  const fx = eventsEffect(ctx.state, today, list);
  if (!fx.pace.months && !fx.pace.partial) return '<p class="lev-effect muted">Log at least one full month to see what these do to your money.</p>';
  if (!fx.on) return `<p class="lev-effect muted">All switched off: in ${esc(monthLabel(fx.key))} you'd have ${esc(fm(fx.without))}, as now.</p>`;
  const tone = fx.diff >= 0 ? 'income' : 'expense';
  const later = fx.later.length ? ` ${fx.later.length === 1 ? 'One event is' : `${fx.later.length} events are`} after that.` : '';
  const zero = fx.line.belowZero ? ` <span class="lev-zero">Your money would go under zero in ${esc(monthLabel(fx.line.belowZero))}.</span>` : '';
  return `<p class="lev-effect" data-testid="lev-effect">With these on: in ${esc(monthLabel(fx.key))} you'd have <b class="${tone}">${esc(fm(fx.with))}</b> instead of ${esc(fm(fx.without))}.${zero}${esc(later)}</p>`;
}

/** The "Life events" card. */
export function sectionHTML() {
  const today = todayISO();
  const list = lifeEvents(ctx.state);
  return `<section class="card lev" data-testid="life-events">
    <div class="lev-h"><div><h2>Life events</h2><p class="muted small">What's coming in your life, and what it does to your money. Switch one off to see the year without it.</p></div>
      <button type="button" class="btn sm" data-act="lev-add" data-testid="lev-add">+ Add a life event</button></div>
    ${effectLine(today)}
    ${list.length ? `<div class="lev-list">${list.map((e) => eventCard(e, today)).join('')}</div>`
      : `<div class="lev-empty"><p>A move, a trip, a car, a new client or a raise: add what you expect and see your year with it.</p>
        <div class="lev-kinds">${KINDS.filter((k) => ['move', 'trip', 'car', 'client'].includes(k.id)).map((k) => `<button type="button" class="chip" data-act="lev-add" data-kind="${k.id}">${k.emoji} ${esc(k.label)}</button>`).join('')}</div></div>`}
  </section>`;
}

function affordResult(today) {
  const amount = evalAmount(draft.amount);
  if (!draft.amount.trim()) return '<p class="muted small">Type an amount and pick a month: you\'ll see your lowest point over the next 12 months, and the best month to buy.</p>';
  if (!(amount > 0)) return '<p class="muted small">Type a number, e.g. 25000 or 20000+5000.</p>';
  const r = affordCheck(ctx.state, today, { amount, month: draft.month || monthKey(today) });
  if (!r) return '';
  const tone = r.ok ? 'ok' : r.belowZero || r.alreadyBelow || r.far || r.noPace ? 'bad' : 'warn';
  const rows = r.noPace || r.far ? '' : `<div class="lev-aff-rows">
      <span><small>Lowest without it</small><b>${esc(fm(r.lowestBefore.value))}</b><small>${esc(mon(r.lowestBefore.key))}</small></span>
      <span><small>With it</small><b class="${r.lowestAfter.value < 0 ? 'expense' : ''}">${esc(fm(r.lowestAfter.value))}</b><small>${esc(mon(r.lowestAfter.key))}</small></span>
      ${r.alreadyBelow ? '' : `<span><small>Best month</small><b>${esc(mon(r.bestMonth.key))}</b><small>lowest ${esc(fm(r.bestMonth.lowest))}</small></span>`}
    </div>`;
  return `<p class="lev-aff-verdict tone-${tone}" role="status" data-testid="lev-aff-text">${esc(r.text)}</p>${rows}
    <div class="lev-aff-btns"><button type="button" class="btn sm" data-act="lev-aff-plan" data-testid="lev-aff-plan">Add to plan</button>${r.bestMonth && r.bestMonth.key !== r.month && !r.far && !r.noPace && !r.alreadyBelow ? `<button type="button" class="btn sm" data-act="lev-aff-best" data-month="${esc(r.bestMonth.key)}">Try ${esc(mon(r.bestMonth.key))}</button>` : ''}</div>`;
}

/** The "Can I afford it?" box. */
export function affordHTML() {
  const today = todayISO();
  if (!draft.month || draft.month < monthKey(today)) draft.month = monthKey(today);
  return `<section class="card lev-aff" data-testid="lev-afford">
    <h2>Can I afford it?</h2>
    <div class="lev-aff-in">
      <label class="field"><span>How much (${esc(cur())})</span><input type="text" inputmode="decimal" autocomplete="off" data-lev="amount" value="${esc(draft.amount)}" placeholder="e.g. 25000" aria-label="How much"></label>
      <label class="field"><span>When</span><select data-lev="month" aria-label="Which month">${monthOptions(draft.month, today, { count: 13 })}</select></label>
    </div>
    <div class="lev-aff-out" id="lev-aff-out" aria-live="polite">${affordResult(today)}</div>
  </section>`;
}

/** Both cards, for a page of their own (#lifeevents) until they move into "This year". */
export function view() {
  return `<header class="top"><div><h1>Life events</h1><div class="sub">Plan your year around your money · nothing here changes your records</div></div></header>
    <div class="lev-page">${sectionHTML()}${affordHTML()}</div>`;
}

// ---------- The add / change sheet ----------

function openEventSheet(id, kind) {
  const today = todayISO();
  const old = id ? lifeEvents(ctx.state).find((e) => e.id === id) : null;
  if (!old && !kind) return openKindSheet();
  const k = kindOf(old?.kind || kind);
  const income = old ? 0 : pace(ctx.state, today).income;
  const e = old || kindDefaults(k.id, today, { income });
  const asks = new Set(old ? ['monthly', 'oneOff'].filter((a) => k.ask.includes(a) || e[a]) : k.ask);
  let dir = e.monthly > 0 ? 'in' : e.monthly < 0 ? 'out' : k.monthly > 0 ? 'in' : 'out';
  const plain = (c) => (c ? centsToPlain(Math.abs(c)) : '');
  ctx.openSheet(`<h3>${k.emoji} ${old ? 'Change' : 'Add'}: ${esc(k.label)} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <label class="field"><span>Name</span><input id="lev-name" type="text" maxlength="40" value="${esc(e.name)}" aria-label="Name"></label>
    ${asks.has('monthly') ? `<label class="field"><span>Starting</span><select id="lev-from" aria-label="Starting month">${monthOptions(e.from, today, { from: 1, count: 24 })}</select></label>
    <div class="seg lev-dir" role="group" aria-label="More or less money each month" style="grid-template-columns:1fr 1fr">
      <button type="button" data-dir="out" data-type="expense" aria-pressed="${dir === 'out'}">Costs more</button><button type="button" data-dir="in" data-type="income" aria-pressed="${dir === 'in'}">Brings more</button></div>
    <label class="field"><span>${esc(k.monthlyLabel || 'A month')}</span><input id="lev-monthly" type="text" inputmode="decimal" autocomplete="off" value="${esc(plain(e.monthly))}" placeholder="0" aria-label="Monthly amount"></label>` : ''}
    ${asks.has('oneOff') ? `<label class="field"><span>${esc(k.oneOffLabel || 'Once')}</span><input id="lev-oneoff" type="text" inputmode="decimal" autocomplete="off" value="${esc(plain(e.oneOff))}" placeholder="0" aria-label="One-off amount"></label>
    <label class="field"><span>${asks.has('monthly') ? 'Paid in' : 'When'}</span><select id="lev-oneoff-month" aria-label="Month of the one-off">${monthOptions(e.oneOffMonth, today, { count: 25 })}</select></label>` : ''}
    <p class="muted small" id="lev-hint">${esc(k.hint)}. Amounts can be sums, e.g. 1200+300.</p>
    <div class="btns" style="margin-top:12px">${old ? '<button type="button" class="btn" id="lev-del">Remove</button>' : ''}<button type="button" class="btn primary" id="lev-save">${old ? 'Save' : 'Add'}</button></div>`, (sheet) => {
    const val = (sel) => sheet.querySelector(sel)?.value ?? '';
    const amt = (sel) => { const t = String(val(sel)).trim(); if (!t) return 0; const c = evalAmount(t.replace(/^[−+-]/, '')); return c == null ? null : c; };
    for (const b of sheet.querySelectorAll('[data-dir]')) b.addEventListener('click', () => {
      dir = b.dataset.dir;
      for (const x of sheet.querySelectorAll('[data-dir]')) x.setAttribute('aria-pressed', String(x === b));
    });
    sheet.querySelector('#lev-save').addEventListener('click', () => {
      const monthly = asks.has('monthly') ? amt('#lev-monthly') : 0;
      const oneOff = asks.has('oneOff') ? amt('#lev-oneoff') : 0;
      if (monthly == null || oneOff == null) { ctx.toast('Type a number, e.g. 2000 or 1200+300'); return; }
      if (!monthly && !oneOff) { ctx.toast('Type an amount first'); return; }
      const fields = {
        kind: k.id,
        name: val('#lev-name').trim() || k.label,
        from: asks.has('monthly') ? val('#lev-from') : (val('#lev-oneoff-month') || e.from),
        monthly: dir === 'in' ? monthly : -monthly,
        oneOff,
        oneOffMonth: asks.has('oneOff') ? val('#lev-oneoff-month') : (val('#lev-from') || e.from),
      };
      if (old) updateEvent(ctx.state, old.id, fields, { today });
      else addEvent(ctx.state, { ...fields, on: true }, { id: `le-${uid()}`, today });
      ctx.persistSync();
      ctx.closeSheet();
      ctx.render();
      ctx.toast(old ? 'Saved' : `${fields.name} is on your plan`);
    });
    sheet.querySelector('#lev-del')?.addEventListener('click', () => {
      const gone = removeEvent(ctx.state, old.id);
      ctx.persistSync();
      ctx.closeSheet();
      ctx.render();
      if (gone) ctx.toast(`Removed ${gone.name}`, 'Undo', () => { addEvent(ctx.state, { ...gone }, { id: `le-${uid()}`, today: todayISO() }); ctx.persistSync(); ctx.render(); });
    });
    if (!old) setTimeout(() => sheet.querySelector('#lev-monthly, #lev-oneoff')?.focus(), 0);
  });
}

function openKindSheet() {
  ctx.openSheet(`<h3>Add a life event <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">Pick what's coming. You can change every amount on the next step.</p>
    <div class="lev-kind-grid">${KINDS.map((k) => `<button type="button" class="lev-kind" data-kind="${k.id}"><span aria-hidden="true">${k.emoji}</span><b>${esc(k.label)}</b><small>${esc(k.hint)}</small></button>`).join('')}</div>`, (sheet) => {
    for (const b of sheet.querySelectorAll('[data-kind]')) b.addEventListener('click', () => openEventSheet(null, b.dataset.kind));
  });
}

// ---------- Taps and typing ----------

export function onClick(act, el) {
  if (!act || !act.startsWith('lev-')) return false;
  const today = todayISO();
  if (act === 'lev-add') { openEventSheet(null, el?.dataset?.kind); return true; }
  if (act === 'lev-edit') { openEventSheet(el.dataset.id); return true; }
  if (act === 'lev-toggle') {
    if (toggleEvent(ctx.state, el.dataset.id, { today })) { ctx.persistSync(); ctx.render(); }
    return true;
  }
  if (act === 'lev-aff-best') { draft.month = el.dataset.month; ctx.render(); return true; }
  if (act === 'lev-aff-plan') {
    const amount = evalAmount(draft.amount);
    if (!(amount > 0)) { ctx.toast('Type an amount first'); return true; }
    const month = draft.month || monthKey(today);
    const e = addEvent(ctx.state, { kind: 'buy', name: 'Big buy', on: true, from: month, monthly: 0, oneOff: amount, oneOffMonth: month }, { id: `le-${uid()}`, today });
    draft.amount = '';
    ctx.persistSync();
    ctx.render();
    ctx.toast(`Added to your plan: ${fm(amount)} in ${monthLabel(month)}`, 'Name it', () => openEventSheet(e.id));
    return true;
  }
  return false;
}

/** Typing in the afford box: the answer updates in place (focus stays in the field). */
export function onInput(el) {
  const k = el?.dataset?.lev;
  if (!k) return false;
  draft[k] = el.value;
  const out = document.getElementById('lev-aff-out');
  if (out) out.innerHTML = affordResult(todayISO());
  return true;
}

// The coach in the rest of the app (the screen side of js/coachlinks.js):
//   - buttons under an answer: open_screen, "Show me" (highlight: opens the screen and makes the
//     records / the bill / the account glow), "Show on my plan" (plan_line, or an "afford" card:
//     the idea becomes a plan line on Plan → This year; on a wide screen the coach stays beside it);
//   - the compare table (the `compare` card), drawn from the forecast every time it is shown;
//   - "Keep in notebook" (#notebook, js/screens/notebook.js);
//   - "Ask the coach about this": right-click (desktop) or long-press (phone) on a record, a bill,
//     an account, a goal, a chart point or a money figure.
// Hooks: js/screens/coach.js (linksHTML, compareCardHTML, onClick for `cl-*`, prefill) and
// js/app.js (installPointAsk once). Nothing here changes a record.

import { ctx, esc } from '../ctx.js';
import * as AI from '../ai.js';
import * as L from '../coachlinks.js';
import { notebookTarget } from '../coachsync.js';
import { todayISO, monthLabel } from '../dates.js';
import { formatMoney } from '../money.js';

const WIDE = 1600; // the split view's width (css: .coach-drawer.split)
const today = () => todayISO();
const fm = (c, cur) => formatMoney(c, cur || ctx.state.settings.currency);
const short = (c) => formatMoney(Math.round(c / 100) * 100, ctx.state.settings.currency, { compact: true });
// In the table: no currency after each amount (it is in the line under it).
const bare = (c) => short(c).replace(new RegExp(`[\\s\\u00a0\\u202f]*${ctx.state.settings.currency}$`), '');
const spec = (x) => esc(JSON.stringify(x));
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// ---------- Buttons under an answer ----------

/** The row of buttons under a coach message: open_screen links, Show me, Show on my plan. */
export function linksHTML(m) {
  const out = [];
  for (const l of m.links || []) {
    if (l.kind === 'highlight') out.push(`<button type="button" class="coach-reply cl-show" data-act="cl-show" data-spec="${spec(l)}" data-testid="cl-show">◎ ${esc(l.label)}</button>`);
    else if (l.kind === 'plan') out.push(planBtn(l.scenario, l.label));
    else if (l.route) out.push(`<button type="button" class="coach-reply" data-act="coach-open-screen" data-route="${esc(l.route)}">${esc(l.label)} →</button>`);
  }
  // An "afford" card is a buy too: it can go on the plan, unless the coach already offered one.
  if (!(m.links || []).some((l) => l.kind === 'plan')) {
    const card = (m.cards || []).find((c) => c.kind === 'afford');
    const s = card && L.affordScenario(card, today());
    if (s) out.push(planBtn(s, 'Show on my plan'));
  }
  return out.length ? `<div class="coach-replies coach-links" data-testid="coach-links">${out.join('')}</div>` : '';
}
const planBtn = (s, label = 'Show on my plan') => `<button type="button" class="coach-reply cl-plan" data-act="cl-plan" data-spec="${spec(s)}" data-testid="cl-plan" title="Draw it on Plan → This year next to your money line (changes no record)">📈 ${esc(label || 'Show on my plan')}</button>`;

/** The answer's own button: keep it (its words and its cards) in the Money notebook. */
export const notebookBtn = (i) => `<button type="button" class="coach-act" data-act="cl-nb-msg" data-i="${i}" title="Keep in your Money notebook (cards stay live)" aria-label="Keep in notebook" data-testid="cl-nb-msg">📒</button>`;

// ---------- The compare card ----------

export function compareCardHTML(c, key = '', opt = {}) {
  let d;
  try { d = L.compareOptions(ctx.state, today(), c.options || []); } catch { return ''; }
  if (!d.rows.length) return '';
  const goalCol = !!d.goal;
  const head = `<tr><th></th>${d.rows.map((r, i) => `<th class="${i === d.best ? 'best' : ''}">${esc(r.label)}${i === d.best ? '<span class="cl-best">Best</span>' : ''}</th>`).join('')}</tr>`;
  const row = (label, cell) => `<tr><th scope="row">${label}</th>${d.rows.map((r, i) => `<td class="${i === d.best ? 'best' : ''}">${cell(r)}</td>`).join('')}</tr>`;
  const cost = (r) => (r.cost === 0 ? '—' : `<b class="${r.cost > 0 ? 'expense' : 'income'}">${r.cost > 0 ? '−' : '+'}${esc(bare(Math.abs(r.cost)))}</b>`);
  const low = (r) => `<b class="${r.safe ? '' : 'expense'}">${esc(bare(r.lowest.value))}</b><small>${esc(monthLabel(r.lowest.key, true))}</small>`;
  const goal = (r) => (r.goalWeeks == null ? '—' : r.goalWeeks === 0 ? 'on time' : r.goalWeeks >= 8 ? `${Math.round(r.goalWeeks / 4.345)} mo later` : `${r.goalWeeks} wk later`);
  const plan = (r, i) => `<td class="${i === d.best ? 'best' : ''}"><button type="button" class="linkish" data-act="cl-plan" data-spec="${spec(c.options[i].scenario)}">Show on my plan</button></td>`;
  const pin = opt.notebook ? '' : `<button type="button" class="coach-card-pin" data-act="cl-nb-card" data-spec="${spec({ kind: 'compare', title: c.title, options: c.options })}" aria-label="Keep in notebook" title="Keep in your Money notebook">📒</button>`;
  return `<div class="coach-card cl-compare" data-testid="cl-compare">
    <p class="coach-card-h"><span class="coach-card-ic" aria-hidden="true">⚖️</span><span class="coach-card-t">${esc(c.title || 'Side by side')}</span>${pin}</p>
    <div class="cl-compare-wrap"><table class="cl-compare-t">
      <thead>${head}</thead>
      <tbody>${row('Costs you (12 months)', cost)}${row('Lowest point', low)}${row('Money in 12 months', (r) => `<b>${esc(bare(r.end))}</b>`)}${goalCol ? row(`${esc(d.goal.emoji)} ${esc(d.goal.name)}`, goal) : ''}
      <tr class="cl-compare-acts"><th></th>${d.rows.map(plan).join('')}</tr></tbody>
    </table></div>
    <p class="coach-card-src">From your forecast (Plan → This year) · amounts in ${esc(ctx.state.settings.currency)} · as now: ${esc(short(d.base.end))} in 12 months${d.floor ? ` · safety floor ${esc(short(d.floor))}` : ''}</p>
  </div>`;
}

// ---------- Taps ----------

/** cl-* taps, from anywhere (js/screens/coach.js onClick hands them over). bridge: { message(i), dock(on), split(on), prefill(q, note) } */
export function onClick(act, el, bridge = {}) {
  if (act === 'cl-plan') { const s = parse(el.dataset.spec); if (s) showOnPlan(s, bridge); return true; }
  if (act === 'cl-show') { const l = parse(el.dataset.spec); if (l) showMe(l, bridge); return true; }
  if (act === 'cl-nb-msg') {
    const m = bridge.message?.(Number(el.dataset.i));
    if (!m) return true;
    keep({ text: m.text, cards: m.cards || [] });
    return true;
  }
  if (act === 'cl-nb-card') { const c = parse(el.dataset.spec); if (c) keep({ cards: [c], title: c.title || '' }); return true; }
  if (act === 'cl-ask') { menuAsk(bridge); return true; }
  return false;
}

function keep(entry) {
  const bag = notebookTarget(ctx.state);
  const e = L.addToNotebook(bag, entry);
  if (!e) { ctx.toast('Already in your notebook'); return; }
  ctx.commit?.({ quiet: true });
  ctx.toast('Kept in your Money notebook', 'Open', () => { location.hash = '#notebook'; });
}

/** "Show on my plan": a plan line on This year; wide screens keep the coach beside the chart. */
function showOnPlan(s, bridge) {
  const meta = ctx.state.meta ||= {};
  L.addPlanLine(meta, s);
  ctx.persist?.({ quiet: true });
  const wide = typeof window !== 'undefined' && window.innerWidth >= WIDE;
  if (ctx.ui.tab !== 'coach' || wide) bridge.dock?.(wide);
  if (wide) bridge.split?.(true);
  if (location.hash === '#future') ctx.render(); else location.hash = '#future';
  ctx.toast(`On your plan: ${s.name}`);
}

/** "Show me": the screen, then the rows glow (records: the Log at their days). */
function showMe(l, bridge) {
  const narrow = typeof window !== 'undefined' && window.innerWidth < WIDE;
  if (narrow) bridge.dock?.(false);
  const ids = l.records?.length ? l.records : l.rule ? [l.rule] : l.account ? [l.account] : [];
  if (l.records?.length) {
    const at = L.logTarget(ctx.state, l.records);
    if (at) { ctx.ui.month = at.month; ctx.ui.search = at.search; ctx.ui.filter = 'all'; }
  }
  const to = AI.screenRoute(l.route);
  if (to?.settingsTab) ctx.ui.settingsTab = to.settingsTab;
  if (to?.planTab) ctx.ui.planTab = to.planTab;
  const hash = to?.hash || `#${l.route || 'log'}`;
  if (location.hash === hash) ctx.render(); else location.hash = hash;
  glowLater(ids);
}

/** Adds a glow that fades to the rows with these ids, once the page is drawn. */
export function glowLater(ids, tries = 6) {
  if (typeof document === 'undefined' || !ids.length) return;
  setTimeout(() => {
    const found = glow(ids);
    if (!found && tries > 1) glowLater(ids, tries - 1);
    else if (!found) ctx.toast('Opened the place: switch the Log to List or Table to see the rows');
  }, 160);
}
function glow(ids) {
  const rows = new Set();
  for (const id of ids) {
    const sel = `[data-id="${CSS.escape(id)}"], [data-drag-id="${CSS.escape(id)}"]`;
    for (const el of document.querySelectorAll(`#app ${sel.split(', ').join(', #app ')}`)) rows.add(el.closest('tr, .tx, .bcard, .goal-card, li') || el);
  }
  if (!rows.size) return 0;
  let first = true;
  for (const r of rows) {
    r.classList.remove('cl-glow');
    void r.offsetWidth; // restart the animation
    r.classList.add('cl-glow');
    if (first) { r.scrollIntoView({ behavior: 'smooth', block: 'center' }); first = false; }
    setTimeout(() => r.classList.remove('cl-glow'), 3200);
  }
  return rows.size;
}

// ---------- The preview's scripted answer (window.FH_DEMO) ----------

let demoN = 0;
/** "A car now or in June?" / "a trip": the compare table, Show on my plan and Show me, with example amounts. */
export function demoReply(q, afterTool, body, usage) {
  if (!/\b(car|trip|compare)\b/i.test(q)) return null;
  if (afterTool) return { model: body.model, usage, stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tap **Show on my plan** to see it next to your money line on This year.' }] };
  const n = ++demoN;
  const big = [...ctx.state.tx].filter((x) => x.type === 'expense').sort((a, b) => b.amount - a.amount).slice(0, 3).map((x) => x.id);
  const m = (k) => { const d = new Date(`${today().slice(0, 7)}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + k); return d.toISOString().slice(0, 7); };
  const trip = /trip/i.test(q);
  const opts = trip
    ? [{ label: 'Trip in July', scenario: { name: 'Trip in July', one_off: 30000, one_off_month: m(7) } }, { label: 'Trip in October', scenario: { name: 'Trip in October', one_off: 30000, one_off_month: m(10) } }, { label: 'No trip', scenario: { name: 'No trip' } }]
    : [{ label: 'Car now', scenario: { name: 'Car now', one_off: 150000, one_off_month: m(1), monthly_spend: 3000 } }, { label: 'Car in June', scenario: { name: 'Car in June', one_off: 150000, one_off_month: m(6), monthly_spend: 3000, from: m(6) } }, { label: 'No car', scenario: { name: 'No car' } }];
  return { model: body.model, usage, stop_reason: 'tool_use', content: [
    { type: 'text', text: `**Waiting is safer: ${trip ? 'October' : 'June'} keeps your lowest point well above zero.**\n\nThe table below is drawn from your forecast. Your three biggest costs this year are what decide it: tap **Show me** to see them.\n\nConfidence: fairly sure · example amounts in this preview` },
    { type: 'tool_use', id: `demo-cmp${n}`, name: 'compare', input: { title: trip ? 'When to take the trip' : 'When to buy the car', options: opts } },
    { type: 'tool_use', id: `demo-pl${n}`, name: 'plan_line', input: opts[1].scenario },
    ...(big.length ? [{ type: 'tool_use', id: `demo-hl${n}`, name: 'highlight', input: { records: big, label: 'Show me the 3 biggest costs' } }] : []),
    { type: 'tool_use', id: `demo-sr-cl${n}`, name: 'suggest_replies', input: { replies: [trip ? 'Why October?' : 'Why June?', 'Make it a plan'] } },
  ] };
}

// ---------- Point and ask ----------

let menu = null;
let pointed = null; // { question, note }
let pressT = 0;
let pressedAt = 0;

// Typing fields keep the normal menu (copy, paste); in the Sheet the cell around them is the record.
const SKIP = 'input, textarea, select, [contenteditable="true"], .coach-drawer, .coach-app, .sheet, .pa-menu';
const FIGURE = '.num, .money, .amount, .font-num, .coach-num, .big, [class*="-amt"], [class*="-big"], .hero-num, b, strong';
const SCREEN_NAME = () => (document.querySelector('#app header.top h1')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 40)) || ctx.ui.tab;

/** What was pointed at, as a target for js/coachlinks.js pointQuestion; null = not ours (the normal menu shows). */
export function targetOf(el) {
  if (!el?.closest || el.closest(SKIP)) return null;
  const screen = SCREEN_NAME();
  const s = ctx.state;
  const idEl = el.closest('[data-id], [data-drag-id]') || el.closest('td')?.querySelector('[data-id]');
  const id = idEl?.dataset.id || idEl?.dataset.dragId;
  if (id) {
    if ((s.tx || []).some((t) => t.id === id)) return { kind: 'record', id, screen };
    if ((s.recurring || []).some((r) => r.id === id)) return { kind: 'rule', id, screen };
    if ((s.settings.accounts || []).some((a) => a.id === id)) return { kind: 'account', id, screen };
    if ((s.goals || []).some((g) => g.id === id)) return { kind: 'goal', id, screen };
  }
  const pt = el.closest('g.chart-point');
  if (pt) return { kind: 'point', text: pt.getAttribute('aria-label') || '', chart: pt.closest('svg')?.getAttribute('aria-label') || '', screen };
  const fig = el.closest(FIGURE);
  const text = fig?.textContent?.replace(/\s+/g, ' ').trim() || '';
  if (fig && /\d/.test(text) && text.length <= 40) {
    const box = fig.closest('.card, section, .coach-card, li, tr');
    const label = box?.querySelector('h1, h2, h3, .lbl, .label, th')?.textContent?.replace(/\s+/g, ' ').trim() || '';
    return { kind: 'figure', text, label: label.slice(0, 60), screen };
  }
  return null;
}

function closeMenu() { menu?.remove(); menu = null; }
function openMenu(x, y, q) {
  closeMenu();
  pointed = q;
  menu = document.createElement('div');
  menu.className = 'pa-menu';
  menu.setAttribute('role', 'menu');
  menu.dataset.testid = 'pa-menu';
  menu.innerHTML = `<button type="button" role="menuitem" data-act="cl-ask" data-testid="pa-ask"><span aria-hidden="true">✦</span> Ask the coach about this</button>`;
  document.body.appendChild(menu);
  const w = menu.offsetWidth || 220;
  const h = menu.offsetHeight || 44;
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - w - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - h - 8))}px`;
  menu.querySelector('button').focus({ preventScroll: true });
}
function menuAsk(bridge) {
  const q = pointed;
  closeMenu();
  if (q) bridge.prefill?.(q.question, q.note);
}

/** Right-click / long-press → "Ask the coach about this". `ready()`: the coach is on. Installed once. */
export function installPointAsk(ready) {
  if (typeof document === 'undefined' || installPointAsk.on) return;
  installPointAsk.on = true;
  const questionAt = (el) => {
    if (!ready() || ctx.state._sealed) return null;
    const t = targetOf(el);
    return t ? L.pointQuestion(ctx.state, t, (c, cur) => fm(c, cur)) : null;
  };
  document.addEventListener('contextmenu', (e) => {
    if (Date.now() - pressedAt < 900) { e.preventDefault(); return; } // the long-press already opened it
    const q = questionAt(e.target);
    if (!q) return;
    e.preventDefault();
    openMenu(e.clientX, e.clientY, q);
  });
  // Phones without a context menu event (iOS): a long press.
  document.addEventListener('touchstart', (e) => {
    clearTimeout(pressT);
    if (e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    const target = e.target;
    pressT = setTimeout(() => {
      const q = questionAt(target);
      if (!q) return;
      pressedAt = Date.now();
      openMenu(x, y + 12, q);
    }, 550);
  }, { passive: true });
  const cancel = () => clearTimeout(pressT);
  document.addEventListener('touchmove', cancel, { passive: true });
  document.addEventListener('touchend', (e) => { cancel(); if (Date.now() - pressedAt < 600 && !e.target.closest?.('.pa-menu')) e.preventDefault(); });
  document.addEventListener('pointerdown', (e) => { if (menu && !e.target.closest('.pa-menu')) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (menu && e.key === 'Escape') { e.stopPropagation(); closeMenu(); } }, true);
  window.addEventListener('scroll', closeMenu, { passive: true });
  window.addEventListener('hashchange', closeMenu);
}

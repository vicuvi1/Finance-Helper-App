// Goals: what you're saving for, each with a ring that fills by itself
// (from all your money, your savings accounts, one account, or what you add
// by hand), milestones, an ETA at your pace, what a deadline needs per
// month, a line of encouragement, and confetti when you pass a milestone.

import { ctx, esc } from '../ctx.js';
import { changed as syncChanged } from './sync.js';
import * as M from '../model.js';
import { todayISO, monthLabel, dayLabel } from '../dates.js';
import { evalAmount, centsToPlain, formatMoney } from '../money.js';
import { CARD_THEMES } from '../cards.js';
import { countsAsIncome } from '../catshare.js';
import * as Money3 from './money3.js';
import * as Tips from '../tips.js';
import * as Flow from '../flow.js';

const TEMPLATES = [
  { emoji: '🛟', name: 'Emergency fund', account: 'savings', theme: 'teal', emergency: true },
  { emoji: '🚗', name: 'Car', theme: 'ocean' },
  { emoji: '✈️', name: 'Trip', theme: 'sunset' },
  { emoji: '💻', name: 'Laptop', theme: 'graphite' },
  { emoji: '🏠', name: 'Home', theme: 'emerald' },
  { emoji: '🎓', name: 'Learning', theme: 'plum' },
  { emoji: '💍', name: 'Wedding', theme: 'rose' },
  { emoji: '🎯', name: '', theme: 'gold' },
];

const lei = (c) => Math.round(c / 100) * 100;
const sourceLabel = (g) => (g.account === 'allocated' ? 'money reserved for this goal' : g.account === 'manual' ? 'added by hand' : g.account === 'savings' ? 'your savings accounts' : g.account === 'all' || !g.account ? 'all your money' : M.account(ctx.state, g.account)?.name || 'an account');

function ring(st, g, size = 132) {
  const r = (size - 14) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.round(st.ratio * 100);
  return `<svg class="g-ring" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
    <defs><linearGradient id="gr-${esc(g.id)}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--g2)"/><stop offset="1" style="stop-color:var(--g1-ring, var(--g1))"/></linearGradient></defs>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="g-track"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="g-prog" stroke="url(#gr-${esc(g.id)})" style="--c:${c.toFixed(1)};--off:${(c * (1 - st.ratio)).toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    ${[25, 50, 75].map((m) => { const a = (m / 100) * 2 * Math.PI - Math.PI / 2; return `<circle cx="${(size / 2 + r * Math.cos(a)).toFixed(1)}" cy="${(size / 2 + r * Math.sin(a)).toFixed(1)}" r="2.6" class="g-tick${p >= m ? ' on' : ''}"/>`; }).join('')}
  </svg><span class="g-center"><b>${p}%</b><span>${esc(g.emoji || '🎯')}</span></span>`;
}

// One line that says what to do: on track, or what to put away a month to make the date.
function planLine(g, st, done) {
  if (done) return { text: 'Reached! Enjoy it, then dream bigger.', tone: 'ok', amount: 0 };
  const dl = g.deadline ? `${dayLabel(g.deadline)} ${g.deadline.slice(0, 4)}` : null;
  const at = st.eta ? `${monthLabel(st.eta)} (${st.monthsLeft} month${st.monthsLeft === 1 ? '' : 's'})` : null;
  if (dl && st.onTrack) return { text: `On track: at your pace you get there by ${at || 'the date'}, before ${dl}.`, tone: 'ok', amount: 0 };
  if (dl && st.perMonth) {
    const now = st.pace > 0 ? ` You put away about ${ctx.money(lei(st.pace))} a month now.` : '';
    return { text: `To make it by ${dl}: put away ${ctx.money(st.perMonth)} a month.${now}`, tone: st.onTrack === false ? 'warn' : '', amount: st.perMonth };
  }
  if (at) return { text: `At your pace you get there by ${at}.`, tone: 'ok', amount: 0 };
  if (st.pace != null && st.pace < 0) return { text: `It went down ${ctx.money(lei(-st.pace))} a month lately.`, tone: 'warn', amount: 0 };
  return { text: 'Add a date and I\'ll tell you what to put away each month.', tone: '', amount: 0 };
}

function goalCard(g, today) {
  const st = M.goalStatus(ctx.state, today, g);
  const done = st.ratio >= 1;
  const plan = planLine(g, st, done);
  const reserve = plan.amount > 0 ? `Set aside ${ctx.money(plan.amount)}` : 'Set money aside';
  return `<article class="goal-card theme-${esc(g.theme || 'gold')}${done ? ' done' : ''}" data-act="goal-open" data-id="${esc(g.id)}" tabindex="0" role="button" aria-label="${esc(g.name)}: ${Math.round(st.ratio * 100)}%">
    <div class="gc-ring">${ring(st, g)}</div>
    <div class="gc-body">
      <h3>${esc(g.name)}</h3>
      <div class="gc-amt"><b>${ctx.money(g.account === 'allocated' ? st.current : lei(st.current))}</b><span> of ${ctx.money(st.target)}</span></div>
      ${done ? '' : `<p class="gc-left">${ctx.money(lei(st.remaining))} to go</p>`}
      <p class="gc-plan ${plan.tone}" data-testid="goal-plan">${esc(plan.text)}</p>
      <p class="muted small gc-src">Counts ${esc(sourceLabel(g))}</p>
      ${!g.doneAt && !done ? `<button type="button" class="btn sm gc-add${plan.amount ? ' primary' : ''}" data-act="goal-allocate" data-id="${esc(g.id)}"${plan.amount ? ` data-amount="${plan.amount}"` : ''}>${reserve}</button>` : ''}
      ${g.account === 'manual' && !done ? `<button type="button" class="btn sm gc-add" data-act="goal-money" data-id="${esc(g.id)}">+ Add money</button>` : ''}
    </div>
  </article>`;
}

export function view() {
  const { state } = ctx;
  const today = todayISO();
  const goals = state.goals || [];
  const active = goals.filter((g) => !g.doneAt);
  const finished = goals.filter((g) => g.doneAt);
  const stats = active.map((g) => ({ g, st: M.goalStatus(state, today, g) }));
  const allocation = M.goalAllocationSummary(state);
  const saved = allocation.reserved;
  const reached = finished.length + stats.filter((x) => x.st.ratio >= 1).length;
  return `<header class="top"><div><h1>Goals</h1><div class="sub">What you're saving for, filling up by itself</div></div>
    <div class="btns top-btns"><button class="btn" data-act="goal-allocate">Set money aside</button><button class="btn primary" data-act="goal-new">+ New goal</button></div></header>
  ${summaryCard(saved, allocation, active.length, reached)}
  ${Money3.emergencyCard({ compact: true })}
  ${active.length ? `<div class="goal-grid">${active.map((g) => goalCard(g, today)).join('')}<button type="button" class="goal-add" data-act="goal-new"><span>+</span>New goal</button></div>`
    : Tips.EMPTY.goals()}
  ${finished.length ? `<h2 class="section-h">Reached 🎉</h2><div class="goal-grid">${finished.map((g) => goalCard(g, today)).join('')}</div>` : ''}`;
}

// Small version for the Home dashboard.
export function homeCard({ featured = false } = {}) {
  const g = M.mainGoal(ctx.state);
  const st = M.goalStatus(ctx.state, todayISO(), g);
  const line = st.ratio >= 1 ? 'Goal reached. Time to set a bigger one.' : st.eta ? `At your pace you get there in <b>${monthLabel(st.eta)}</b>.` : esc(M.goalMessage(st));
  if (featured) return `<section class="card goal-feature theme-${esc(g.theme || 'gold')}" aria-label="Main goal">
    <div class="gc-ring">${ring(st, g)}</div><div class="goal-feature-body"><span class="label">Your main goal</span>
    <h2>${esc(g.name)}</h2><div class="gc-amt"><b>${ctx.money(g.account === 'allocated' ? st.current : lei(st.current))}${ctx.fxHint?.(g.account === 'allocated' ? st.current : lei(st.current)) || ''}</b><span> of ${ctx.money(st.target)}${st.target && ctx.fxHint ? ctx.fxHint(st.target).replace('fx-hint', 'fx-hint fx-of') : ''}</span></div>
    <p>${st.target ? `${ctx.money(g.account === 'allocated' ? st.remaining : lei(st.remaining))} remaining · ${Math.round(st.ratio * 100)}% complete` : 'Set a target to start tracking your progress.'}</p>
    <span class="muted small">Tracks ${esc(sourceLabel(g))}</span></div>
    <div class="goal-feature-action"><button class="btn" data-go="goals">View goals →</button><p class="muted small">${st.eta && st.ratio < 1 ? `Estimated finish: ${monthLabel(st.eta)}` : esc(M.goalMessage(st))}</p></div></section>`;
  return `<section class="card goal-mini theme-${esc(g.theme || 'gold')}" data-go="goals"><h2>${esc(g.name)} <button class="card-link right" data-go="goals">All goals</button></h2>
    <div class="gm-row"><div class="gc-ring sm">${ring(st, g, 96)}</div>
    <div><div class="gc-amt"><b>${ctx.money(g.account === 'allocated' ? st.current : lei(st.current))}${ctx.fxHint?.(g.account === 'allocated' ? st.current : lei(st.current)) || ''}</b><span> of ${ctx.money(st.target)}</span></div><p class="gc-msg" style="margin:6px 0 0">${line}</p></div></div></section>`;
}

export function otherGoalsCard() {
  const main = M.mainGoal(ctx.state);
  const others = (ctx.state.goals || []).filter((g) => g.id !== main.id && !g.doneAt && !g.archived);
  if (!others.length) return '';
  return `<section class="card"><h2>Other goals <button class="card-link right" data-go="goals">All goals</button></h2>${others.map((g) => {
    const st = M.goalStatus(ctx.state, todayISO(), g);
    return `<button class="other-goal" data-act="goal-open" data-id="${esc(g.id)}"><span><b>${esc(g.name)}</b><small>${ctx.money(g.account === 'allocated' ? st.remaining : lei(st.remaining))} remaining</small></span><b>${Math.round(st.ratio * 100)}%</b></button>`;
  }).join('')}</section>`;
}

// ---------- Celebrations ----------

export function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  box.setAttribute('aria-hidden', 'true');
  const colors = ['var(--gold)', 'var(--c1)', 'var(--c3)', 'var(--c5)', 'var(--c7)', 'var(--c2)'];
  box.innerHTML = Array.from({ length: 70 }, (_, i) => `<i style="--x:${(Math.random() * 100).toFixed(1)}vw;--d:${(Math.random() * 0.6).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg;--s:${(0.8 + Math.random() * 0.8).toFixed(2)};background:${colors[i % colors.length]}"></i>`).join('');
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3200);
}

// Called after each render: passing 25/50/75/100% gets a celebration once.
export function checkMilestones() {
  const { state } = ctx;
  if (ctx.DEMO || state._sealed) return;
  const today = todayISO();
  let changed = false;
  for (const g of state.goals || []) {
    if (g.doneAt || !g.target) continue;
    const { milestone } = M.goalStatus(state, today, g);
    if (g.lastMilestone == null) { g.lastMilestone = milestone; changed = true; continue; }
    if (milestone > g.lastMilestone) {
      g.lastMilestone = milestone;
      changed = true;
      confetti();
      ctx.toast(milestone === 100 ? `🎉 ${g.name}: goal reached!` : `🎉 ${g.name}: ${milestone}% there!`);
      ctx.buddy?.({ mood: 'proud', text: milestone === 100 ? `You reached ${g.name}! I'm so proud 🏆` : `${g.name} is ${milestone}% there! Keep going 🚀` });
    } else if (milestone < g.lastMilestone) { g.lastMilestone = milestone; changed = true; }
  }
  if (changed) { ctx.persist(); syncChanged(); }
}

// ---------- Add / edit ----------

function goalSheet(existing = null) {
  const { state } = ctx;
  const today = todayISO();
  const g = existing ? { ...existing } : { emoji: '🎯', name: '', target: 0, account: 'allocated', saved: 0, deadline: null, theme: 'gold', history: [] };
  const accOpts = () => [['allocated', 'Money reserved for this goal'], ['all', 'Track all my money'], ['savings', 'Track my savings accounts'], ...M.activeAccounts(state).map((a) => [a.id, `${a.name} only`]), ['manual', 'Money I add by hand']]
    .map(([v, l]) => `<option value="${esc(v)}" ${g.account === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const html = () => `<div class="grab"></div><h3>${existing ? 'Edit goal' : 'New goal'} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <form id="goal-form" novalidate>
      ${existing ? '' : `<div class="picks" role="group" aria-label="Ideas">${TEMPLATES.map((t, i) => `<button type="button" class="pick" data-tpl="${i}">${t.emoji} ${esc(t.name || 'Custom')}</button>`).join('')}</div>`}
      <div class="row2" style="grid-template-columns:72px minmax(0,1fr)">
        <label class="field"><span>Icon</span><input id="g-emoji" type="text" value="${esc(g.emoji)}" maxlength="4" style="text-align:center;font-size:20px"></label>
        <label class="field"><span>Name</span><input id="g-name" type="text" value="${esc(g.name)}" placeholder="e.g. Car, Trip to Italy"></label>
      </div>
      <div class="row2">
        <label class="field"><span>Target (${esc(state.settings.currency)})</span><input id="g-target" type="text" inputmode="decimal" value="${g.target ? esc(centsToPlain(g.target)) : ''}" placeholder="e.g. 50000"></label>
        <label class="field"><span>Deadline (optional)</span><input id="g-deadline" type="date" value="${esc(g.deadline || '')}"></label>
      </div>
      <label class="field"><span>Counts</span><select id="g-account">${accOpts()}</select></label>
      ${g.account === 'manual' ? `<label class="field"><span>Already saved</span><input id="g-saved" type="text" inputmode="decimal" value="${esc(centsToPlain(g.saved || 0))}"></label>` : ''}
      <div class="field"><span class="lbl">Color</span><div class="theme-picks">${CARD_THEMES.filter((t) => !['silver'].includes(t.id)).map((t) => `<button type="button" class="theme-pick theme-${t.id}" data-theme="${t.id}" aria-label="${t.name}" aria-pressed="${g.theme === t.id}"></button>`).join('')}</div></div>
      <p class="lock-msg" id="g-msg" role="alert"></p>
      <div class="btns">
        ${existing ? '<button type="button" class="btn danger" data-g="delete">Delete</button>' : ''}
        ${existing && !existing.doneAt ? '<button type="button" class="btn" data-g="done">Mark as reached</button>' : ''}
        ${existing?.doneAt ? '<button type="button" class="btn" data-g="reopen">Open again</button>' : ''}
        <button type="submit" class="btn primary">${existing ? 'Save' : 'Create goal'}</button>
      </div>
    </form>`;
  const read = (sheet) => {
    const v = (id) => sheet.querySelector(id)?.value;
    g.emoji = (v('#g-emoji') || '🎯').trim() || '🎯';
    g.name = (v('#g-name') || '').trim();
    g.target = evalAmount(v('#g-target')) || 0;
    g.deadline = v('#g-deadline') || null;
    g.account = v('#g-account');
    if (sheet.querySelector('#g-saved')) g.saved = evalAmount(v('#g-saved')) || 0;
  };
  ctx.openSheet('', (sheet) => {
    const paint = () => { sheet.innerHTML = html(); };
    paint();
    if (!existing) sheet.querySelector('#g-name').focus();
    sheet.addEventListener('change', (e) => { if (e.target.id === 'g-account') { read(sheet); paint(); } });
    sheet.addEventListener('click', (e) => {
      const tpl = e.target.closest('[data-tpl]');
      if (tpl) {
        read(sheet);
        const t = TEMPLATES[tpl.dataset.tpl];
        Object.assign(g, { emoji: t.emoji, name: t.name, theme: t.theme, ...(t.account ? { account: t.account } : {}) });
        if (t.emergency) g.target = M.emergencyTarget(state, today);
        paint();
        sheet.querySelector(t.name ? '#g-target' : '#g-name').focus();
        return;
      }
      const th = e.target.closest('.theme-pick[data-theme]');
      if (th) { g.theme = th.dataset.theme; for (const b of sheet.querySelectorAll('.theme-pick')) b.setAttribute('aria-pressed', String(b === th)); return; }
      const b = e.target.closest('[data-g]');
      if (!b) return;
      const live = state.goals.find((x) => x.id === existing.id);
      if (b.dataset.g === 'delete') {
        for (const a of (state.goalAllocations || []).filter((a) => a.goalId === existing.id)) M.releaseGoalAllocation(state, a.id, a.amount);
        state.goals = state.goals.filter((x) => x.id !== existing.id);
        state.deleted[existing.id] = Date.now();
        ctx.commit();
        ctx.closeSheet();
        ctx.toast(`${existing.name} deleted`);
      } else if (b.dataset.g === 'done') {
        Object.assign(live, { doneAt: Date.now(), updatedAt: Date.now() });
        ctx.commit();
        ctx.closeSheet();
        confetti();
        ctx.toast(`🎉 ${existing.name} reached. Well done!`);
      } else if (b.dataset.g === 'reopen') {
        Object.assign(live, { doneAt: null, updatedAt: Date.now() });
        ctx.commit();
        ctx.closeSheet();
      }
    });
    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      read(sheet);
      const msg = sheet.querySelector('#g-msg');
      if (!g.name) { msg.textContent = 'Give the goal a name.'; Flow.shake(sheet.querySelector('#g-name')); return; }
      if (!(g.target > 0)) { msg.textContent = 'Set a target bigger than 0.'; Flow.shake(sheet.querySelector('#g-target')); return; }
      if (existing && g.account !== 'allocated' && (state.goalAllocations || []).some((a) => a.goalId === existing.id)) { msg.textContent = 'Release this goal’s reservations before changing how it is tracked.'; return; }
      const now = Date.now();
      const list = state.goals || (state.goals = []);
      if (existing) Object.assign(list.find((x) => x.id === existing.id), g, { updatedAt: now });
      else list.push({ ...g, id: `g-${M.uid()}`, createdAt: now, updatedAt: now, doneAt: null });
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(existing ? 'Goal saved' : `${g.emoji} ${g.name}: let's go!`);
    });
  });
}

function moneySheet(goal) {
  ctx.openSheet(`<h3>${esc(goal.emoji)} ${esc(goal.name)} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <form id="gm-form" novalidate>
      <div class="amount-input"><input id="gm-amt" type="text" inputmode="decimal" placeholder="0" aria-label="Amount"><span class="cur">${esc(ctx.state.settings.currency)}</span></div>
      <p class="muted small">Put money aside for this goal. Use a minus (e.g. -500) if you took some out.</p>
      <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Add</button></div>
    </form>`, (sheet) => {
    sheet.querySelector('#gm-amt').focus();
    sheet.querySelector('#gm-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = sheet.querySelector('#gm-amt').value.trim();
      const v = (raw.startsWith('-') ? -1 : 1) * (evalAmount(raw.replace(/^-/, '')) || 0);
      if (!v) return;
      const live = ctx.state.goals.find((x) => x.id === goal.id);
      live.saved = Math.max(0, (live.saved || 0) + v);
      live.history = [...(live.history || []), { date: todayISO(), amount: v }].slice(-200);
      live.updatedAt = Date.now();
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(v > 0 ? `+${ctx.money(v)} for ${goal.name}` : `${ctx.money(v)} from ${goal.name}`);
    });
  });
}

// The top of Goals in one card: what is set aside, what isn't yet, and the reservations
// (warnings first; the list and what "reserving" means fold away).
function summaryCard(saved, s, open, reached) {
  const rows = ctx.state.goalAllocations || [];
  return `<section class="card g-sum goal-reservations" data-testid="goal-summary">
    <div class="g-sum-row">
      <div class="g-sum-cell"><span class="k">Set aside for goals</span><b class="g-sum-big">${ctx.money(saved)}</b></div>
      <div class="g-sum-cell"><span class="k">Not set aside yet</span><b>${ctx.money(s.unallocated)}</b><small>cash and bank balances</small></div>
      <div class="g-sum-cell"><span class="k">Goals</span><b>${open} open${reached ? ` · <span class="gold">${reached} reached</span>` : ''}</b></div>
    </div>
    ${s.unfunded ? shortfallHTML() : ''}
    ${s.unpriced.length ? '<p class="allocation-warning" role="status">Some reservations need an exchange rate. Update Rates or release those reservations before setting more aside.</p>' : ''}
    <div class="g-sum-more">
      ${rows.length ? `<details class="g-manage"><summary>Manage ${rows.length} reservation${rows.length === 1 ? '' : 's'}</summary>${rows.map((a) => {
        const goal = (ctx.state.goals || []).find((g) => g.id === a.goalId);
        const income = a.incomeId && ctx.state.tx.find((t) => t.id === a.incomeId);
        return `<div class="reservation-row"><span><b>${esc(goal?.name || 'Deleted goal')}</b><small>${esc(a.date)} · ${a.incomeId ? esc(income?.note || (income ? 'Income' : 'Deleted income')) : 'Existing funds'}</small><small>Funded: ${ctx.money(s.effectiveById[a.id] || 0)}</small></span><span class="money">${formatAllocation(a)}</span><button class="btn sm" data-act="goal-release" data-id="${esc(a.id)}">Release</button></div>`;
      }).join('')}</details>` : ''}
      <details><summary>What does "set aside" mean?</summary><p class="muted small">Setting money aside labels part of your cash and bank balances for a goal. It is not an expense or a transfer: the money stays where it is. Crypto and accounts without exchange rates are left out. Reached goals keep their money until you release it. Goals that follow an account or that you fill by hand show their own balance and are not counted here.</p></details>
    </div>
  </section>`;
}

// Which goals are short and by how much, why, and one fix per goal.
function shortfallHTML() {
  const { state } = ctx;
  const f = M.goalShortfalls(state);
  if (!f.rows.length) return '';
  const why = f.cashShort
    ? `Your cash and bank total is ${ctx.money(f.cash)}, reservations ask for ${ctx.money(f.requested)}.`
    : 'The income some reservations came from is now smaller, or another device reserved the same money.';
  return `<div class="allocation-warning" role="status" data-testid="goal-short">
    <p style="margin:0 0 6px"><b>Not every reservation can be funded.</b> ${esc(why)}</p>
    ${f.rows.map((r) => `<div class="goal-short-row" data-goal="${esc(r.goalId)}" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:4px 0">
      <span>${esc(r.emoji)} <b>${esc(r.name)}</b> is short by <b>${ctx.money(r.short)}</b></span>
      <span class="btns" style="margin:0">${r.lowerable.length ? `<button type="button" class="btn sm" data-act="goal-lower" data-id="${esc(r.goalId)}" data-testid="goal-lower">Lower to ${ctx.money(r.lowerTo)}</button>` : ''}<button type="button" class="btn sm" data-act="goal-review" data-id="${esc(r.goalId)}">Review</button></span>
    </div>`).join('')}
    <p class="muted small" style="margin:6px 0 0">Nothing is released by itself. Lowering keeps the reservation and cuts it to what can be funded; Undo puts it back.</p>
  </div>`;
}

function formatAllocation(a) { return formatMoney(a.amount, a.currency || ctx.state.settings.currency); }

export function openAllocationSheet(incomeId = null, goalId = null, amount = 0) {
  const { state } = ctx;
  const goals = (state.goals || []).filter((g) => !g.doneAt && !g.archived);
  if (!goals.length) { ctx.toast('Create a goal first.'); return; }
  const summary = M.goalAllocationSummary(state);
  const incomes = M.sortTx(state.tx.filter((t) => countsAsIncome(t)));
  ctx.openSheet(`<h3>Set money aside for goals <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <form id="goal-allocation-form" novalidate><label class="field"><span>Take it from</span><select id="allocation-source"><option value="">Money not set aside yet</option>${incomes.map((t) => `<option value="${esc(t.id)}" ${incomeId === t.id ? 'selected' : ''}>${esc(t.date)} · ${esc(t.note || 'Income')} · ${ctx.money(Math.max(0, M.B(t) - (summary.byIncome[t.id] || 0)))} left</option>`).join('')}</select></label>
    <p class="muted small">All amounts are in ${esc(state.settings.currency)}. Foreign income uses its recorded exchange rate. Setting money aside for a goal that follows an account switches it to count only what you set aside.</p>
    ${goals.map((g) => `<label class="allocation-input"><span><b>${esc(g.emoji || '🎯')} ${esc(g.name)}</b><small>${g.account === 'allocated' ? `${ctx.money(summary.byGoal[g.id] || 0)} reserved` : `Currently tracks ${esc(sourceLabel(g))}`}</small></span><input type="text" inputmode="decimal" data-allocation-goal="${esc(g.id)}" placeholder="0" aria-label="Amount for ${esc(g.name)}"></label>`).join('')}
    <div id="allocation-totals" class="allocation-totals" aria-live="polite"></div><p id="allocation-error" class="lock-msg" role="alert"></p><div class="btns"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary" id="allocation-save">Set aside</button></div></form>`, (sheet) => {
      const read = () => [...sheet.querySelectorAll('[data-allocation-goal]')].filter((el) => el.value.trim()).map((el) => ({ goalId: el.dataset.allocationGoal, amount: evalAmount(el.value) }));
      const update = () => {
        const s = M.goalAllocationSummary(ctx.state);
        const id = sheet.querySelector('#allocation-source').value;
        const income = id && ctx.state.tx.find((t) => t.id === id && countsAsIncome(t));
        const limit = Math.min(s.unallocated, id ? Math.max(0, (income ? M.B(income) : 0) - (s.byIncome[id] || 0)) : s.unallocated);
        const entries = read(), valid = entries.every((e) => Number.isSafeInteger(e.amount) && e.amount > 0);
        const total = entries.reduce((sum, e) => sum + (e.amount || 0), 0);
        sheet.querySelector('#allocation-totals').textContent = `Available: ${ctx.money(limit)} · Reserving: ${ctx.money(total)} · Remaining: ${ctx.money(Math.max(0, limit - total))}`;
        sheet.querySelector('#allocation-save').disabled = !entries.length || !valid || total > limit || s.unfunded > 0 || s.unpriced.length > 0;
        sheet.querySelector('#allocation-error').textContent = s.unpriced.length ? 'Update exchange rates for existing reservations first.' : s.unfunded ? 'Review unfunded reservations on Goals before allocating more.' : !valid ? 'Enter positive amounts.' : total > limit ? 'The total exceeds the available amount.' : '';
      };
      sheet.addEventListener('input', update); sheet.addEventListener('change', update);
      sheet.querySelector('#goal-allocation-form').addEventListener('submit', (e) => {
        e.preventDefault();
        try { M.allocateToGoals(ctx.state, read(), { incomeId: sheet.querySelector('#allocation-source').value || null, date: todayISO() }); ctx.commit(); ctx.closeSheet(); ctx.toast('Set aside for your goals'); }
        catch (err) { sheet.querySelector('#allocation-error').textContent = err.message; }
      });
      const first = goalId ? [...sheet.querySelectorAll('[data-allocation-goal]')].find((el) => el.dataset.allocationGoal === goalId) : sheet.querySelector('[data-allocation-goal]');
      if (first && goalId && amount > 0) first.value = centsToPlain(amount); // what this month needs for the goal's date
      update();
      first?.focus();
    });
}

function releaseSheet(id) {
  const a = (ctx.state.goalAllocations || []).find((a) => a.id === id);
  if (!a) return;
  ctx.openSheet(`<h3>Release reserved money <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3><form id="release-allocation-form"><label class="field"><span>Amount (${esc(a.currency || ctx.state.settings.currency)})</span><input id="release-allocation-amount" type="text" inputmode="decimal" value="${esc(centsToPlain(a.amount))}"></label><p class="muted small">This money becomes unallocated again. Your account balances stay the same.</p><p id="release-allocation-error" class="lock-msg" role="alert"></p><div class="btns"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Release</button></div></form>`, (sheet) => {
    sheet.querySelector('#release-allocation-form').addEventListener('submit', (e) => {
      e.preventDefault();
      try { M.releaseGoalAllocation(ctx.state, id, evalAmount(sheet.querySelector('#release-allocation-amount').value)); ctx.commit(); ctx.closeSheet(); ctx.toast('Reservation released'); }
      catch (err) { sheet.querySelector('#release-allocation-error').textContent = err.message; }
    });
    sheet.querySelector('#release-allocation-amount').focus();
  });
}

export function onClick(act, el) {
  const find = () => (ctx.state.goals || []).find((g) => g.id === el.dataset.id);
  if (act === 'goal-new') { goalSheet(); return true; }
  if (act === 'goal-lower') {
    const row = M.goalShortfalls(ctx.state).rows.find((r) => r.goalId === el.dataset.id);
    const n = M.lowerGoalReservations(ctx.state, el.dataset.id);
    if (!n) return true;
    ctx.commit();
    ctx.toast(`${row?.name || 'Goal'} lowered to ${ctx.money(row?.lowerTo || 0)}`, 'Undo', () => ctx.undo?.());
    return true;
  }
  if (act === 'goal-review') {
    const d = document.querySelector('.goal-reservations details');
    if (d) { d.open = true; d.scrollIntoView?.({ block: 'center' }); }
    return true;
  }
  if (act === 'goal-allocate') { openAllocationSheet(null, el.dataset.id, Number(el.dataset.amount) || 0); return true; }
  if (act === 'goal-release') { releaseSheet(el.dataset.id); return true; }
  if (act === 'goal-money') { const g = find(); if (g) moneySheet(g); return true; }
  if (act === 'goal-open') { const g = find(); if (g) goalSheet(g); return true; }
  return false;
}

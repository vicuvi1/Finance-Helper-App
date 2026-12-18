// The money calendar, on Plan → Next 90 days (the old #calendar link lands there): a month where each day shows
// what was spent, the bills due, the income expected and big buys, with a
// "money left" line for days still to come, "tight" days under your safety
// floor, and a small mark on no-spend days. Tap a day for its records and
// what is due. Read only: nothing here changes a record.

import { ctx, esc } from '../ctx.js';
import { formatMoney, evalAmount, centsToPlain } from '../money.js';
import { todayISO, monthLabel, addMonths, dayLabel, DOW_SHORT, dowIndex, monthKey } from '../dates.js';
import { calendarOptions, monthCalendar, floorOf, noSpendWords, dayColors } from '../moneycal.js';
import { dailySpend } from '../forecast.js';
import { applyFloor } from '../planmath.js';
import * as Pay from './paysheet.js';
import { findSubscriptions } from '../subs.js';

const cal = { key: null };

const compact = (c) => formatMoney(Math.round(c / 100) * 100, '', { compact: true });
const sign = (c) => (c < 0 ? '−' : '');

const noSpendLine = noSpendWords; // the words live in moneycal.js (tested)

export function view() {
  return `<header class="top"><div><h1>Money calendar</h1><div class="sub">Spending, bills and income by day · read only</div></div></header>
  ${calendarCard()}`;
}

// The calendar card on its own; `small` on Plan → Next 90 days (shorter days).
export function calendarCard({ small = false } = {}) {
  const { state } = ctx;
  const today = todayISO();
  const key = cal.key || monthKey(today);
  const m = monthCalendar(state, today, key);
  const lead = dowIndex(`${key}-01`);
  const cells = Array.from({ length: lead }, () => '<span class="mc-cell mc-pad" aria-hidden="true"></span>');
  const colors = dayColors(state, key, today, dailySpend(state, today));
  for (const d of m.days) {
    const bills = d.bills.reduce((a, b) => a + b.amount, 0);
    const income = d.income.reduce((a, b) => a + b.amount, 0);
    const big = d.big.reduce((a, t) => a + (Number.isInteger(t.base) ? t.base : t.amount), 0);
    const cls = ['mc-cell', d.today ? 'today' : '', d.future ? 'future' : '', d.left < 0 ? 'tight mc-negative' : d.tight ? 'tight' : d.left != null ? 'mc-safe' : '', d.noSpend ? 'nospend' : '', colors[d.date] ? `mc-${colors[d.date]}` : ''].filter(Boolean).join(' ');
    const label = `${dayLabel(d.date)}${d.spent ? `, spent ${formatMoney(d.spent, state.settings.currency)}` : ''}${d.bills.length ? `, ${d.bills.length} bill${d.bills.length === 1 ? '' : 's'} due` : ''}${d.income.length ? ', income expected' : ''}${d.left < 0 ? ', negative' : d.tight ? ', tight' : d.left != null ? ', floor holds' : ''}${d.noSpend ? ', no-spend day' : ''}`;
    cells.push(`<button type="button" class="${cls}" data-act="mc-day" data-date="${d.date}"${d.left != null ? ` data-left="${Math.round(d.left)}"` : ''} data-testid="mc-day" aria-label="${esc(label)}">
      <span class="mc-n">${Number(d.date.slice(8))}${d.noSpend ? '<i class="mc-ns" title="No-spend day" aria-hidden="true">●</i>' : ''}</span>
      ${d.spent ? `<span class="mc-sp">−${compact(d.spent)}</span>` : ''}
      ${bills ? `<span class="mc-bill" title="Bills due">▾ ${compact(bills)}</span>` : ''}
      ${income ? `<span class="mc-inc" title="Income expected">▴ ${compact(income)}</span>` : ''}
      ${big ? `<span class="mc-big" title="Big buy">★ ${compact(big)}</span>` : ''}
      ${d.left != null && (d.today || bills || income || big || d.tight) ? `<span class="mc-left" title="Money left at the end of the day">${sign(d.left)}${compact(Math.abs(d.left))}</span>` : ''}
      ${d.tight ? '<span class="mc-tt">tight</span>' : ''}
    </button>`);
  }
  const floor = floorOf(state);
  const tightNote = m.tightDays ? `${m.tightDays} tight day${m.tightDays === 1 ? '' : 's'} (money left under ${formatMoney(floor, state.settings.currency)})` : (m.endLeft != null ? `Money left at month end: ${formatMoney(Math.round(m.endLeft / 100) * 100, state.settings.currency)}` : '');
  return `<section class="card mc${small ? ' mc-small' : ''}" id="money-calendar" data-testid="money-calendar">
    <div class="mc-month">
    <div class="mc-head">
      <button type="button" class="btn sm" data-act="mc-prev" aria-label="Previous month">‹</button>
      <h2>${esc(monthLabel(key))}</h2>
      <button type="button" class="btn sm" data-act="mc-next" aria-label="Next month">›</button>
      ${key !== monthKey(today) ? '<button type="button" class="btn sm" data-act="mc-today">This month</button>' : ''}
    </div>
    <p class="mc-sum"><b data-testid="mc-nospend">${esc(noSpendLine(m, today))}</b>${tightNote ? `<br><span class="muted">${esc(tightNote)}</span>` : ''}</p>
    <div class="mc-grid" role="grid">${DOW_SHORT.map((n) => `<span class="mc-dow" aria-hidden="true">${n}</span>`).join('')}${cells.join('')}</div>
    <p class="muted small mc-key"><span class="mc-key-c mc-under"></span> under your daily share · <span class="mc-key-c mc-over"></span> over it · <span class="mc-ns">●</span> no-spend day · <span class="mc-bill">▾</span> bills due · <span class="mc-inc">▴</span> income expected · ★ big buy · red outline: negative · gold edge: floor holds · small number: money left after a day with something on it</p>
    </div>
    <div class="mc-aside">
    ${billsHTML(m, today)}
    ${small ? '' : `<label class="field mc-floor"><span>Keep at least (safety floor)</span><input id="mc-floor" type="text" inputmode="decimal" value="${esc(centsToPlain(floor))}" aria-label="Safety floor in ${esc(state.settings.currency)}"></label>`}
    </div>
  </section>`;
}

// The month's bills: paid, still to pay, late, and what is left to pay in all.
const STATUS = { paid: 'Paid', due: 'Due', late: 'Late' };
function billsHTML(m, today) {
  const { state } = ctx;
  const b = m.bills;
  const cur = state.settings.currency;
  const subs = findSubscriptions(state, today).filter((x) => !x.cancelled).length;
  const subsLine = subs ? `<button type="button" class="linkish small" data-act="mc-subs" data-testid="mc-subs">${subs} payment${subs === 1 ? '' : 's'} look${subs === 1 ? 's' : ''} like a subscription you never set up ›</button>` : '';
  if (!b.list.length) return `<div class="mc-bills" data-testid="mc-bills"><h3>Bills this month</h3><p class="muted small">No repeating bills. Set them up under Bills &amp; subscriptions.</p>${subsLine}</div>`;
  const f = (c) => formatMoney(c, cur);
  return `<div class="mc-bills" data-testid="mc-bills">
    <h3>Bills this month</h3>
    <div class="mc-bsum">
      <span><small>Left to pay</small><b data-testid="mc-left-to-pay">${f(b.left)}</b></span>
      <span><small>Paid</small><b class="income">${f(b.paid)}</b></span>
      ${b.late ? `<span><small>Late</small><b class="expense">${f(b.late)}</b></span>` : ''}
    </div>
    <div class="mc-bbar" aria-hidden="true"><i class="p" style="flex:${b.paid}"></i><i class="l" style="flex:${b.late}"></i><i class="d" style="flex:${b.due}"></i></div>
    <div class="list">${b.list.map((x) => `<button type="button" class="tx mc-brow" data-act="mc-day" data-date="${x.date}">
      <span class="t"><b>${esc(x.label)}</b><span>${esc(dayLabel(x.date))}</span></span>
      <span class="mc-st ${x.status}">${STATUS[x.status]}</span>
      <span class="v expense">${f(x.amount)}</span></button>`).join('')}</div>
    ${subsLine}
  </div>`;
}

function openDay(date) {
  const { state } = ctx;
  const today = todayISO();
  const m = monthCalendar(state, today, date.slice(0, 7));
  const d = m.days.find((x) => x.date === date);
  if (!d) return;
  const cur = state.settings.currency;
  const f = (c) => formatMoney(c, cur);
  const due = [...d.bills.map((b) => ({ ...b, kind: 'Bill' })), ...d.income.map((b) => ({ ...b, kind: 'Income' }))];
  const pending = d.bills.filter(b=>!b.done);
  const preview = d.future ? calendarOptions(state,today,date,pending) : null;
  const recs = [...d.records].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  ctx.openSheet(`<h3>${esc(dayLabel(date))} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <div class="stats" style="margin-bottom:12px">
      <div class="stat"><span class="k">${d.future ? 'Planned' : 'Spent'}</span><b class="expense">${f(d.future ? d.ahead.filter((t) => t.type === 'expense').reduce((a, t) => a + (Number.isInteger(t.base) ? t.base : t.amount), 0) : d.spent)}</b></div>
      <div class="stat"><span class="k">Due</span><b>${due.length}</b></div>
      ${d.left != null ? `<div class="stat"><span class="k">Money left</span><b class="${d.tight ? 'expense' : ''}">${f(Math.round(d.left / 100) * 100)}</b></div>` : `<div class="stat"><span class="k">Records</span><b>${recs.length}</b></div>`}
    </div>
    ${d.tight ? `<p class="mc-warn">Tight: money left would be under ${f(m.floor)}.</p>` : ''}
    ${preview ? `<h4>${d.left<0?'Negative balance':d.tight?'Below floor':'Floor holds today'}</h4>
      <p>Lowest through the next 30 days · ${f(preview.low)}. ${preview.price>0?'Room for a purchase on this date: '+f(preview.price):'No extra room above your floor.'}</p>
      ${pending.map((b,i)=>`<p>Moving ${esc(b.label)} to ${preview.later} alone would make the low ${f(preview.delayed[i])}.</p>`).join('')}
      <p class="muted small">Scheduled cash only. Allow for daily spending and any late fees. Nothing moved.</p>` : ''}
    ${d.noSpend ? '<p class="muted">A no-spend day: nothing was spent.</p>' : ''}
    ${d.future || d.today ? `<div class="mc-expect"><button type="button" class="btn sm primary" data-mc-expect="income" data-testid="mc-expect">+ Money coming in</button><button type="button" class="btn sm" data-mc-expect="expense">+ A bill this day</button></div>` : ''}
    ${due.length ? `<h4 class="mc-h">Due this day</h4><div class="list">${due.map((x) => `<div class="tx${x.done ? '' : ' mc-due-edit'}"${x.done ? '' : ` data-mc-pd="${esc(x.rule.id)}" data-slot="${esc(x.slot || x.date)}" role="button" tabindex="0" title="Change this one: another day, another amount, or skip"`}><span class="t"><b>${esc(x.label)}</b><span>${x.kind}${x.rule.every === 'once' ? ' · once' : ` · ${esc(x.rule.every === 'month' ? 'monthly' : x.rule.every)}`}${x.done ? ' · logged' : ''}${x.changed ? ' · changed for this date' : ''}${x.done ? '' : ' · tap to change'}</span></span><span class="v ${x.kind === 'Income' ? 'income' : 'expense'}">${x.kind === 'Income' ? '+' : '−'}${f(x.amount)}</span></div>`).join('')}</div>` : ''}
    <h4 class="mc-h">Records</h4>
    ${recs.length ? `<div class="list">${recs.map((t) => ctx.txRow(t)).join('')}</div>` : '<p class="muted">Nothing logged on this day.</p>'}`, (sheet) => {
    sheet.addEventListener('click', (e) => {
      const row = e.target.closest('[data-act="edit"]');
      if (row) { ctx.closeSheet(); ctx.openTxSheet(ctx.state.tx.find((t) => t.id === row.dataset.id)); return; }
      const ex = e.target.closest('[data-mc-expect]');
      if (ex) { ctx.closeSheet(); Pay.openExpectSheet(date, ex.dataset.mcExpect); return; }
      const pd = e.target.closest('[data-mc-pd]');
      if (pd) { ctx.closeSheet(); Pay.openPaydaySheet(pd.dataset.mcPd, pd.dataset.slot); }
    });
  });
}

export function onClick(act, el) {
  if (act === 'mc-day') { openDay(el.dataset.date); return true; }
  if (act === 'mc-subs') { ctx.ui.planTab = 'subtable'; if (location.hash === '#plan') ctx.render(); else location.hash = '#plan'; return true; }
  const today = todayISO();
  const cur = cal.key || monthKey(today);
  if (act === 'mc-prev' || act === 'mc-next') {
    const next = addMonths(cur, act === 'mc-prev' ? -1 : 1);
    // A year ahead at most: further out is guessing.
    if (next <= addMonths(monthKey(today), 12)) cal.key = next;
    ctx.render();
    return true;
  }
  if (act === 'mc-today') { cal.key = null; ctx.render(); return true; }
  return false;
}

// The safety floor: a setting that travels with the data.
export function onChange(el) {
  if (el.id !== 'mc-floor') return false;
  const { state } = ctx;
  const raw = el.value.trim();
  const c = raw === '' ? 0 : evalAmount(raw);
  if (c == null || c < 0) { ctx.toast('Type a number, e.g. 2000'); el.value = centsToPlain(floorOf(state)); return true; }
  applyFloor(state, todayISO(), { kind: c > 0 ? 'custom' : 'none', amount: c });
  ctx.persistSync();
  ctx.render();
  return true;
}

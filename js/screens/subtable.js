// Plan → Subscriptions, three views (your pick, this device only):
// - Cards: each subscription with its logo, price, next payment and status; a tap opens it.
// - Calendar: the month with each payment's logo on its day, the month's total, tap a day.
// - Table: every field editable in place (the old spreadsheet-like view).
// One sheet adds or edits a subscription (logo: found from the name, a brand you pick,
// an emoji or a picture you upload). Every edit is one undoable change and syncs.
// Logic and rules: js/subtable.js, logos: js/sublogos.js.

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { evalAmount, centsToPlain, formatMoney } from '../money.js';
import { todayISO, monthKey, monthLabel, addMonths, daysInMonth, dowIndex, dayLabel, DOW_SHORT } from '../dates.js';
import { recId } from '../recurring.js';
import { cloudEngine } from '../standalone.js';
import { addSub } from '../cattree.js';
import { costPerUse, addUse } from '../subuse.js';
import { EVERY, REMIND, DEFAULT_REMIND, subscriptionTable, addSubscription, editSubscription, subTypes, subsCategory, subscriptionCalendar } from '../subtable.js';
import { logoHTML, tileHTML, logoFor, searchBrands, matchBrand, brandBySlug, MAX_IMG } from '../sublogos.js';

const draft = { name: '', amount: '', currency: '', every: 'month', next: '', account: '', sub: '', remind: DEFAULT_REMIND };

const currencies = (state) => [...new Set([state.settings.currency || 'MDL', 'USD', 'EUR', ...state.settings.accounts.filter((a) => !a.archived && a.kind !== 'crypto').map((a) => a.currency || state.settings.currency)].filter(Boolean))];
const opt = (v, label, sel) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(label)}</option>`;
const accOpts = (state, sel) => state.settings.accounts.filter((a) => !a.archived || a.id === sel).map((a) => opt(a.id, a.name, sel)).join('');
const typeOpts = (state, rule, sel) => `${opt('', '—', sel)}${subTypes(state, rule).map((s) => opt(s.id, `${s.emoji ? `${s.emoji} ` : ''}${s.name}`, sel)).join('')}<option value="__new">+ New type…</option>`;
const remindLabel = (d) => (d ? `${d} day${d === 1 ? '' : 's'}` : 'Off');

function trialChip(x) {
  if (!x.trial || x.trial.expired) return '';
  const txt = x.trial.days === 0 ? '⏳ Trial ends today' : x.trial.days === 1 ? '⏳ Trial ends tomorrow' : `⏳ Trial: ${x.trial.days}d left`;
  return ` <span class="st-chip ${x.trial.urgent ? 'bad' : 'warn'}" data-testid="trial-badge">${txt}</span>`;
}

function hikeChip(x) {
  if (!x.priceHistory?.hiked) return '';
  const pct = Math.round(x.priceHistory.deltaPct * 100);
  return ` <span class="st-chip warn" title="Price went from ${esc(formatMoney(x.priceHistory.firstAmount, x.rule.currency))} to ${esc(formatMoney(x.priceHistory.latestAmount, x.rule.currency))}" data-testid="hike-badge">↑ +${pct}%</span>`;
}

function statusCell(x) {
  const low = x.low ? `<span class="st-chip bad" title="The account holds ${esc(formatMoney(Math.max(0, x.have), x.accCur))}">⚠ Card too low</span>` : '';
  const extra = `${trialChip(x)}${hikeChip(x)}`;
  if (x.status === 'paused') return `<span class="st-chip">Paused</span>${extra}`;
  if (x.status === 'late') return `<span class="st-chip bad">Late</span> <button type="button" class="btn sm" data-st-act="log" data-id="${esc(x.id)}">Log it</button>${low}${extra}`;
  if (x.status === 'today') return `<span class="st-chip warn">Today</span> <button type="button" class="btn sm" data-st-act="log" data-id="${esc(x.id)}">Log it</button>${low}${extra}`;
  if (x.status === 'soon') return `<span class="st-chip warn">In ${x.days} day${x.days === 1 ? '' : 's'}</span>${low}${extra}`;
  return `<span class="st-chip ok">In ${x.days} days</span>${low}${extra}`;
}

function tableView(t) {
  const { state } = ctx;
  const today = todayISO();
  const base = state.settings.currency || 'MDL';
  const curs = currencies(state);
  const rows = t.rows.map((x) => {
    const r = x.rule;
    return `<tr class="st-row st-${x.status}" data-testid="sub-row">
      <td><span class="st-namecell"><button type="button" class="st-logo-btn" data-st-act="edit" data-id="${esc(r.id)}" title="Open ${esc(r.note || '')}">${logoHTML(r, 26)}</button><input class="st-in" data-st="name" data-id="${esc(r.id)}" value="${esc(r.note || '')}" aria-label="Name"></span></td>
      <td><select class="st-in" data-st="sub" data-id="${esc(r.id)}" aria-label="Type">${typeOpts(state, r, r.sub || '')}</select></td>
      <td><input class="st-in st-num" data-st="amount" data-id="${esc(r.id)}" value="${esc(centsToPlain(r.amount))}" inputmode="decimal" aria-label="Amount"></td>
      <td><select class="st-in" data-st="currency" data-id="${esc(r.id)}" aria-label="Currency">${[...new Set([...curs, r.currency])].map((c) => opt(c, c, r.currency)).join('')}</select></td>
      <td><select class="st-in" data-st="every" data-id="${esc(r.id)}" aria-label="How often">${EVERY.map((e) => opt(e.id, e.label, r.every)).join('')}${EVERY.some((e) => e.id === r.every) ? '' : opt(r.every, 'Custom', r.every)}</select></td>
      <td><input class="st-in" type="date" data-st="next" data-id="${esc(r.id)}" value="${esc(x.next || '')}" aria-label="Next payment"${r.paused ? ' disabled' : ''}></td>
      <td><select class="st-in" data-st="account" data-id="${esc(r.id)}" aria-label="Paid from">${accOpts(state, r.account)}</select></td>
      <td><select class="st-in" data-st="remind" data-id="${esc(r.id)}" aria-label="Warn me">${REMIND.map((d) => opt(d, remindLabel(d), x.remind)).join('')}</select></td>
      <td class="st-status">${statusCell(x)}</td>
      <td class="st-acts"><button type="button" class="icon-btn" data-st-act="pause" data-id="${esc(r.id)}" title="${r.paused ? 'Resume' : 'Pause'}" aria-label="${r.paused ? 'Resume' : 'Pause'}">${r.paused ? '▶️' : '⏸️'}</button><button type="button" class="icon-btn" data-st-act="delete" data-id="${esc(r.id)}" title="Delete" aria-label="Delete">🗑️</button></td>
    </tr>`;
  }).join('');
  const d = { ...draft, currency: draft.currency || base, account: draft.account || state.settings.accounts.find((a) => !a.archived)?.id || '', next: draft.next || today };
  const newRow = `<tr class="st-new" data-testid="sub-new">
      <td><input class="st-in" data-st-new="name" value="${esc(d.name)}" placeholder="e.g. ChatGPT" aria-label="New subscription name"></td>
      <td><select class="st-in" data-st-new="sub" aria-label="Type">${typeOpts(state, null, d.sub)}</select></td>
      <td><input class="st-in st-num" data-st-new="amount" value="${esc(d.amount)}" placeholder="0" inputmode="decimal" aria-label="Amount"></td>
      <td><select class="st-in" data-st-new="currency" aria-label="Currency">${curs.map((c) => opt(c, c, d.currency)).join('')}</select></td>
      <td><select class="st-in" data-st-new="every" aria-label="How often">${EVERY.map((e) => opt(e.id, e.label, d.every)).join('')}</select></td>
      <td><input class="st-in" type="date" data-st-new="next" value="${esc(d.next)}" aria-label="Next payment"></td>
      <td><select class="st-in" data-st-new="account" aria-label="Paid from">${accOpts(state, d.account)}</select></td>
      <td><select class="st-in" data-st-new="remind" aria-label="Warn me">${REMIND.map((n) => opt(n, remindLabel(n), d.remind)).join('')}</select></td>
      <td colspan="2"><button type="button" class="btn primary sm" data-st-act="add" data-testid="sub-add">Add</button></td>
    </tr>`;
  return `<div class="st-wrap"><table class="st-table">
      <thead><tr><th>Name</th><th>Type</th><th>Amount</th><th>Currency</th><th>How often</th><th>Next payment</th><th>Paid from</th><th>Warn me</th><th>Status</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="10" class="muted" style="padding:14px">No subscriptions yet. Add your first one below.</td></tr>'}${newRow}</tbody>
    </table></div>
    <p class="muted small" style="margin-bottom:0">Each change saves at once and can be undone (Ctrl+Z). Logging a payment makes a normal record in the Log.</p>`;
}

// ---------- The three views ----------

const VIEW_KEY = 'finance-helper.subview';
const VIEWS = [['cards', 'Cards'], ['calendar', 'Calendar'], ['table', 'Table']];
const getView = () => { try { const v = localStorage.getItem(VIEW_KEY); return VIEWS.some(([id]) => id === v) ? v : 'cards'; } catch { return 'cards'; } };
const setView = (v) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
const cal = { key: null, sel: null };

const typeName = (state, r) => (r.sub ? subTypes(state, r).find((x) => x.id === r.sub)?.name : '') || '';
const everyName = (r) => EVERY.find((e) => e.id === r.every)?.label || 'Repeating';
const accName = (state, id) => state.settings.accounts.find((a) => a.id === id)?.name || '';
const shortDate = (iso) => `${Number(iso.slice(8))} ${monthLabel(iso.slice(0, 7), true).split(' ')[0]}`;

function whenChip(x) {
  if (x.status === 'paused') return '<span class="st-chip">Paused</span>';
  if (x.status === 'late') return '<span class="st-chip bad">Late</span>';
  if (x.status === 'today') return '<span class="st-chip warn">Today</span>';
  if (x.days == null) return '';
  return `<span class="st-chip ${x.status === 'soon' ? 'warn' : 'ok'}">${x.days === 1 ? 'Tomorrow' : `In ${x.days} days`}</span>`;
}

function cardsView(t) {
  const { state } = ctx;
  const base = state.settings.currency || 'MDL';
  if (!t.rows.length) return `<div class="sb-empty"><p>No subscriptions yet.</p><button type="button" class="btn primary" data-st-act="new">+ Add your first subscription</button></div>`;
  return `<div class="sb-grid">${t.rows.map((x) => {
    const r = x.rule;
    const meta = [typeName(state, r), everyName(r), accName(state, r.account)].filter(Boolean).join(' · ');
    const foreign = r.currency !== base && x.monthly != null ? `<small>≈ ${esc(formatMoney(Math.round(x.monthly / 100) * 100, base))} a month</small>` : '';
    return `<article class="sb-item st-${x.status}" data-testid="sub-card">
      <button type="button" class="sb-open" data-st-act="edit" data-id="${esc(r.id)}" aria-label="Edit ${esc(r.note || 'subscription')}">
        ${logoHTML(r, 44)}
        <span class="sb-name"><b>${esc(r.note || 'Subscription')}</b><small>${esc(meta)}</small></span>
        <span class="sb-price"><b>${esc(formatMoney(r.amount, r.currency))}</b>${foreign}</span>
      </button>
      <div class="sb-foot"><span class="sb-next">${x.next ? `Next: <b>${esc(shortDate(x.next))}</b>` : 'No date'} ${whenChip(x)}${trialChip(x)}${hikeChip(x)}${x.low ? ' <span class="st-chip bad">⚠ Card too low</span>' : ''}</span>
        ${x.cancelUrl ? `<a class="btn sm" href="${esc(x.cancelUrl)}" target="_blank" rel="noopener noreferrer" data-testid="sub-cancel-link">Cancel ↗</a>` : ''}
        ${['late', 'today'].includes(x.status) ? `<button type="button" class="btn sm primary" data-st-act="log" data-id="${esc(r.id)}">Log it</button>` : ''}</div>
    </article>`;
  }).join('')}<button type="button" class="sb-add" data-st-act="new" data-testid="sub-new-card"><span>+</span>Add a subscription</button></div>`;
}

function calendarView() {
  const { state } = ctx;
  const today = todayISO();
  const base = state.settings.currency || 'MDL';
  const key = cal.key || monthKey(today);
  const c = subscriptionCalendar(state, key);
  const dim = daysInMonth(key);
  const lead = dowIndex(`${key}-01`);
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<div class="sbc-day pad" aria-hidden="true"></div>');
  for (let d = 1; d <= dim; d++) {
    const date = `${key}-${String(d).padStart(2, '0')}`;
    const list = c.days[date] || [];
    const sum = list.reduce((a, x) => a + (x.base || 0), 0);
    const logos = list.slice(0, 3).map((x) => `<span class="sbc-l${x.paid ? ' paid' : ''}">${logoHTML(x.rule, 22)}</span>`).join('') + (list.length > 3 ? `<span class="sbc-more">+${list.length - 3}</span>` : '');
    const cls = ['sbc-day', date === today ? 'today' : '', date < today ? 'past' : '', list.length ? 'has' : '', cal.sel === date ? 'sel' : ''].filter(Boolean).join(' ');
    const title = list.length ? `${dayLabel(date)}: ${list.map((x) => `${x.rule.note} ${formatMoney(x.amount, x.currency)}`).join(', ')}` : dayLabel(date);
    cells.push(`<button type="button" class="${cls}" data-st-act="cal-day" data-date="${date}" title="${esc(title)}"${list.length ? '' : ' tabindex="-1"'}>
      <span class="sbc-n">${d}</span><span class="sbc-logos">${logos}</span>${sum ? `<span class="sbc-sum">${esc(formatMoney(Math.round(sum / 100) * 100, '', { compact: true }))}</span>` : ''}</button>`);
  }
  // The list under the month: the day you tapped, else every payment of the month.
  const dates = Object.keys(c.days).sort().filter((d) => !cal.sel || d === cal.sel);
  const items = dates.flatMap((d) => c.days[d]);
  const list = items.length ? items.map((x) => `<button type="button" class="sbc-row${x.paid ? ' paid' : ''}" data-st-act="edit" data-id="${esc(x.id)}">
      ${logoHTML(x.rule, 32)}<span class="sb-name"><b>${esc(x.rule.note || 'Subscription')}</b><small>${esc(dayLabel(x.date))} · ${esc(accName(state, x.rule.account))}</small></span>
      <span class="sb-price"><b>${esc(formatMoney(x.amount, x.currency))}</b>${x.paid ? '<small>Paid</small>' : x.date < today ? '<small class="expense">Not logged</small>' : ''}</span></button>`).join('')
    : `<p class="muted small" style="margin:6px 0">${cal.sel ? 'Nothing to pay that day.' : 'Nothing to pay this month.'}</p>`;
  return `<div class="sbc" data-testid="sub-cal">
    <div class="sbc-head">
      <div class="sbc-nav"><button type="button" class="icon-btn" data-st-act="cal-prev" aria-label="Month before">‹</button><b class="sbc-month">${esc(monthLabel(key))}</b><button type="button" class="icon-btn" data-st-act="cal-next" aria-label="Next month">›</button>${key !== monthKey(today) ? '<button type="button" class="btn sm" data-st-act="cal-today">Today</button>' : ''}</div>
      <span class="muted small">${c.count} payment${c.count === 1 ? '' : 's'} · <b class="sbc-total">${esc(formatMoney(Math.round(c.total / 100) * 100, base))}</b></span>
    </div>
    <div class="sbc-grid">${DOW_SHORT.map((d) => `<span class="sbc-dow">${d.slice(0, 2)}</span>`).join('')}${cells.join('')}</div>
    <div class="sbc-list"><h3>${cal.sel ? `${esc(dayLabel(cal.sel))} <button type="button" class="card-link" data-st-act="cal-all">Whole month</button>` : 'This month'}</h3>${list}</div>
  </div>`;
}

export function tab() {
  const { state } = ctx;
  const today = todayISO();
  const base = state.settings.currency || 'MDL';
  const t = subscriptionTable(state, today);
  const view = getView();
  const soon = t.rows.filter((x) => ['late', 'today', 'soon'].includes(x.status)).length;
  const low = t.rows.filter((x) => x.low).length;
  const body = view === 'calendar' ? calendarView() : view === 'table' ? tableView(t) : cardsView(t);
  return `<section class="card st-card" data-testid="sub-table">
    <div class="st-top">
      <div><h2 style="margin:0">Subscriptions</h2>
        <p class="muted small" style="margin:4px 0 0">${t.count} active · ${soon ? `<b>${soon} due soon</b>` : 'nothing due in the next days'}${low ? ` · <b class="expense">${low} card${low === 1 ? '' : 's'} short</b>` : ''}. You get a notification before each payment (the days you pick).</p></div>
      <div class="st-totals"><span><small>A month</small><b>${esc(formatMoney(t.month, base))}</b></span><span><small>A year</small><b>${esc(formatMoney(t.year, base))}</b></span></div>
    </div>
    <div class="sb-bar">
      <div class="seg sb-views" role="group" aria-label="View">${VIEWS.map(([id, label]) => `<button type="button" data-st-act="view" data-view="${id}" aria-pressed="${id === view}" data-testid="sub-view-${id}">${label}</button>`).join('')}</div>
      <span class="sb-bar-r"><button type="button" class="btn sm" data-st-act="calendar" data-testid="sub-calendar">📅 Add to Google Calendar</button><button type="button" class="btn sm primary" data-st-act="new" data-testid="sub-new-btn">+ Add subscription</button></span>
    </div>
    ${t.missingRate ? '<p class="muted small">Some foreign amounts have no exchange rate yet (Accounts → Rates), so the totals leave them out.</p>' : ''}
    ${body}
  </section>${worthCard(base)}`;
}

/** "Is it worth it?": tap + each time you use a subscription and see what one use costs. */
function worthCard(base) {
  const list = costPerUse(ctx.state, todayISO(), { all: true });
  if (!list.length) return '';
  const row = (x) => `<div class="cpu-row" data-testid="cpu-row">
    ${(() => { const r = ctx.state.recurring.find((y) => y.id === x.id); return r ? logoHTML(r, 32) : ''; })()}<span class="cpu-name"><b>${esc(x.name)}</b><small>${esc(formatMoney(x.monthly, base))} a month${x.avgUses != null ? ` · usually ${String(Math.round(x.avgUses * 10) / 10).replace('.', ',')} uses` : ''}</small></span>
    <span class="cpu-count" role="group" aria-label="Uses this month of ${esc(x.name)}"><button type="button" class="icon-btn" data-st-act="use-minus" data-id="${esc(x.id)}" aria-label="One less" ${x.uses ? '' : 'disabled'}>−</button><b>${x.uses}</b><button type="button" class="icon-btn" data-st-act="use-plus" data-id="${esc(x.id)}" aria-label="Used it once more" data-testid="cpu-plus">+</button></span>
    <span class="cpu-per ${esc(x.tone)}">${x.perUse != null ? `<b>${esc(formatMoney(Math.round(x.perUse / 100) * 100, base))}</b> a use` : ''}${x.verdict ? `<small>${esc(x.verdict)}</small>` : ''}</span></div>`;
  return `<section class="card cpu-card" data-testid="cost-per-use"><h2 style="margin:0">Is it worth it?</h2>
    <p class="muted small" style="margin:4px 0 10px">Tap + each time you use a subscription this month (or tell the bot <b>used gym</b>): you see what one use really costs.</p>
    ${list.map(row).join('')}</section>`;
}

async function openCalendar(reset = false) {
  const cloud = cloudEngine();
  if (!cloud?.config.signedIn) { ctx.toast('Sign in to Cloud sync first (the line under the app\'s name).'); return; }
  let url;
  try { url = (await cloud.api('/api/calendar', { op: reset ? 'reset' : 'link' })).url; } catch (e) { ctx.toast(e.message); return; }
  if (document.querySelector('.sheet')) ctx.closeSheet();
  ctx.openSheet(`<h3>Bills and subscriptions in your calendar <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">Each payment shows on its day ("Netflix 199 MDL · maib card"), with a reminder the evening before. Changes here reach the calendar by themselves (Google refreshes every few hours).</p>
    <label class="field"><span>Your private link (keep it to yourself)</span><input id="cal-url" readonly value="${esc(url)}" data-testid="cal-url"></label>
    <div class="btns"><button type="button" class="btn primary" data-st-act="cal-copy">Copy link</button><button type="button" class="btn" data-st-act="cal-reset" title="Makes a new link; the old one stops working">New link</button></div>
    <ol class="muted small" style="padding-left:18px"><li>Open <b>calendar.google.com</b> on your computer.</li><li>On the left, next to <b>Other calendars</b>, press <b>+</b> → <b>From URL</b>.</li><li>Paste the link and press <b>Add calendar</b>. It shows on your phone too.</li></ol>`);
}

function rerender() { if (location.hash === '#plan' || ctx.ui.tab === 'plan') ctx.render(); }

function openNewType(onDone) {
  const { state } = ctx;
  const cat = subsCategory(state);
  if (!cat) { ctx.toast('Add a "Subscriptions" category first (Settings → Categories & rules).'); return; }
  ctx.openSheet(`<h3>New type of subscription <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">A subcategory of ${esc(cat.name)}, e.g. Tech, AI tools, Streaming, Music, Cloud.</p>
    <form id="st-type-form"><label class="field"><span>Name</span><input id="st-type-name" required maxlength="40" placeholder="Tech"></label>
    <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Add</button></div></form>`, (sheet) => {
    sheet.querySelector('#st-type-name').focus();
    sheet.querySelector('#st-type-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const s = addSub(ctx.state, cat.id, sheet.querySelector('#st-type-name').value);
      ctx.closeSheet();
      if (s) onDone(s.id);
    });
  });
}

function onChange(el) {
  const { state } = ctx;
  if (el.dataset.stNew) {
    const f = el.dataset.stNew;
    if (f === 'sub' && el.value === '__new') { openNewType((id) => { draft.sub = id; ctx.commit(); }); el.value = draft.sub; return; }
    draft[f] = f === 'remind' ? Number(el.value) : el.value;
    return;
  }
  const id = el.dataset.id;
  const f = el.dataset.st;
  if (f === 'sub' && el.value === '__new') {
    openNewType((sid) => { editSubscription(ctx.state, id, 'sub', sid); ctx.commit(); });
    return;
  }
  let v = el.value;
  if (f === 'amount') { v = evalAmount(el.value); if (!(v > 0)) { ctx.toast('Type an amount, like 199 or 9.99'); rerender(); return; } }
  if (editSubscription(state, id, f, v)) { ctx.commit(); ctx.toast('Saved', 'Undo', () => ctx.undo()); }
  else rerender();
}

function add() {
  const { state } = ctx;
  const amount = evalAmount(draft.amount || document.querySelector('[data-st-new="amount"]')?.value || '');
  const name = (draft.name || document.querySelector('[data-st-new="name"]')?.value || '').trim();
  if (!name) { ctx.toast('Give it a name, like "ChatGPT"'); document.querySelector('[data-st-new="name"]')?.focus(); return; }
  if (!(amount > 0)) { ctx.toast('Type how much it costs'); document.querySelector('[data-st-new="amount"]')?.focus(); return; }
  const today = todayISO();
  addSubscription(state, { ...draft, name, amount, currency: draft.currency || state.settings.currency, next: draft.next || today, account: draft.account || state.settings.accounts.find((a) => !a.archived)?.id, sub: draft.sub || '' }, { id: M.uid(), today });
  Object.assign(draft, { name: '', amount: '', sub: '', next: '' });
  ctx.commit();
  ctx.toast(`Added ${name}`, 'Undo', () => ctx.undo());
}

function log(id) {
  const { state } = ctx;
  const r = state.recurring.find((x) => x.id === id);
  if (!r) return;
  const x = subscriptionTable(state, todayISO()).rows.find((y) => y.id === id);
  const date = x?.next || todayISO();
  ctx.openTxSheet(null, { type: 'expense', amountText: centsToPlain(r.amount), note: r.note, category: r.category, account: r.account, date, fromRule: { id: r.id, date, txId: recId(r, date) } });
}

function confirmDelete(id) {
  const r = ctx.state.recurring.find((x) => x.id === id);
  if (!r) return;
  ctx.openSheet(`<h3>Delete ${esc(r.note || 'this subscription')}? <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">It leaves this table and stops reminding you. Payments you already logged stay in the Log. Ctrl+Z brings it back.</p>
    <div class="btns"><button type="button" class="btn" data-close>Keep it</button><button type="button" class="btn danger" id="st-del-go">Delete</button></div>`, (sheet) => {
    sheet.querySelector('#st-del-go').addEventListener('click', () => {
      const now = Date.now();
      ctx.state.recurring = ctx.state.recurring.filter((x) => x.id !== id);
      ctx.state.deleted = { ...(ctx.state.deleted || {}), [id]: now };
      ctx.closeSheet();
      ctx.commit();
      ctx.toast('Deleted', 'Undo', () => ctx.undo());
    });
  });
}

// ---------- The sheet: add or edit one subscription ----------

// A picture you chose, made small (64×64) so it syncs without weight.
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) { reject(new Error('Pick a picture (PNG, JPG…)')); return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const N = 64;
      const c = document.createElement('canvas');
      c.width = N; c.height = N;
      const g = c.getContext('2d');
      const k = Math.max(N / img.width, N / img.height); // fill the square, centred
      const w = img.width * k; const h = img.height * k;
      g.drawImage(img, (N - w) / 2, (N - h) / 2, w, h);
      URL.revokeObjectURL(url);
      let out = c.toDataURL('image/png');
      if (out.length > MAX_IMG) out = c.toDataURL('image/jpeg', 0.85);
      if (out.length > MAX_IMG) reject(new Error('That picture is too detailed. Try a simpler one.'));
      else resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be read as a picture')); };
    img.src = url;
  });
}

function openEdit(id = null) {
  const { state } = ctx;
  const today = todayISO();
  const r = id ? state.recurring.find((x) => x.id === id) : null;
  if (id && !r) return;
  const row = r ? subscriptionTable(state, today).rows.find((x) => x.id === id) : null;
  const base = state.settings.currency || 'MDL';
  const f = {
    name: r?.note || '', amount: r ? centsToPlain(r.amount) : '', currency: r?.currency || base, every: r?.every || 'month',
    next: row?.next || today, account: r?.account || state.settings.accounts.find((a) => !a.archived)?.id || '',
    sub: r?.sub || '', remind: r ? (Number.isInteger(r.remind) ? r.remind : DEFAULT_REMIND) : DEFAULT_REMIND, logo: r?.logo || '',
    trial: !!r?.trial, trialEnds: r?.trialEnds || row?.next || today, cancelUrl: r?.cancelUrl || '',
  };
  const ph = row?.priceHistory;
  const priceHistoryBox = ph && ph.points.length >= 2
    ? `<div class="card" style="padding:10px 12px;margin:6px 0;background:var(--surface-2)" data-testid="sub-price-history">
        <div class="row" style="font-size:13px"><b>Price history (${ph.points.length} payments)</b><span class="${ph.hiked ? 'expense' : 'muted'}">${ph.delta > 0 ? `+${Math.round(ph.deltaPct * 100)}% (${esc(formatMoney(ph.firstAmount, f.currency))} → ${esc(formatMoney(ph.latestAmount, f.currency))})` : 'Steady price'}</span></div>
        <div class="muted small" style="margin-top:4px">${ph.points.slice(-5).map((pt) => `${esc(pt.date.slice(0, 7))}: ${esc(formatMoney(pt.amount, f.currency))}`).join(' · ')}</div>
      </div>`
    : '';
  const curs = [...new Set([...currencies(state), f.currency])];
  const preview = () => logoHTML({ note: f.name || '?', logo: f.logo }, 56);
  const brandGrid = (q) => searchBrands(q).map((b) => `<button type="button" class="sbp-brand${f.logo === `si:${b.slug}` ? ' on' : ''}" data-brand="${esc(b.slug)}" title="${esc(b.title)}">${tileHTML(logoFor({ note: b.title, logo: `si:${b.slug}` }), 34)}<span>${esc(b.title)}</span></button>`).join('') || '<p class="muted small">No brand with that name. Upload its logo instead.</p>';
  const logoWord = () => (f.logo.startsWith('data:') ? 'Your picture' : f.logo.startsWith('emoji:') ? 'Emoji' : f.logo.startsWith('si:') ? brandBySlug(f.logo.slice(3))?.title || 'Brand' : f.logo === 'none' ? 'First letter' : matchBrand(f.name) ? `Found from the name: ${matchBrand(f.name).title}` : 'First letter (no brand found in the name)');

  ctx.openSheet(`<h3>${r ? `Edit ${esc(r.note || 'subscription')}` : 'New subscription'} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <form id="sb-form" class="sb-form" data-testid="sub-sheet">
      <div class="sbp-top"><span id="sbp-prev">${preview()}</span>
        <div class="sbp-tw"><b>Logo</b><span class="muted small" id="sbp-word">${esc(logoWord())}</span><button type="button" class="btn sm" id="sbp-toggle" aria-expanded="false">Change logo</button></div></div>
      <div class="sbp-pick" id="sbp-pick" hidden>
        <div class="sbp-opts"><button type="button" class="btn sm" data-logo="">Auto (from the name)</button><button type="button" class="btn sm" data-logo="none">First letter</button>
          <label class="btn sm sbp-up">Upload picture<input type="file" accept="image/*" id="sbp-file" hidden></label>
          <span class="sbp-emoji"><input id="sbp-emoji" type="text" maxlength="8" placeholder="🎮" aria-label="Emoji"><button type="button" class="btn sm" id="sbp-emoji-go">Use emoji</button></span></div>
        <input id="sbp-q" type="search" placeholder="Search brands: Netflix, Spotify, Claude…" aria-label="Search brands">
        <div class="sbp-grid" id="sbp-grid">${brandGrid('')}</div>
      </div>
      <label class="field"><span>Name</span><input id="sb-name" type="text" value="${esc(f.name)}" placeholder="e.g. Netflix, ChatGPT Plus" required maxlength="60" data-testid="sub-sheet-name"></label>
      <div class="sb-row2">
        <label class="field"><span>Price</span><input id="sb-amount" type="text" value="${esc(f.amount)}" inputmode="decimal" placeholder="0" data-testid="sub-sheet-amount"></label>
        <label class="field"><span>Currency</span><select id="sb-currency">${curs.map((c) => opt(c, c, f.currency)).join('')}</select></label>
      </div>
      <div class="sb-row2">
        <label class="field"><span>How often</span><select id="sb-every">${EVERY.map((e) => opt(e.id, e.label, f.every)).join('')}${EVERY.some((e) => e.id === f.every) ? '' : opt(f.every, 'Custom', f.every)}</select></label>
        <label class="field"><span>Next payment</span><input id="sb-next" type="date" value="${esc(f.next)}"></label>
      </div>
      <div class="sb-row2">
        <label class="field"><span>Paid from</span><select id="sb-account">${accOpts(state, f.account)}</select></label>
        <label class="field"><span>Warn me</span><select id="sb-remind">${REMIND.map((n) => opt(n, remindLabel(n), f.remind)).join('')}</select></label>
      </div>
      <label class="field"><span>Type</span><select id="sb-sub">${typeOpts(state, r, f.sub)}</select></label>
      <label class="toggle" style="margin:6px 0"><input id="sb-trial" type="checkbox" ${f.trial ? 'checked' : ''} data-testid="sub-sheet-trial"><span>Free trial (kill-switch alert before it bills)</span></label>
      <div class="sb-row2" id="sb-trial-wrap"${f.trial ? '' : ' hidden'}>
        <label class="field"><span>Trial ends on</span><input id="sb-trial-ends" type="date" value="${esc(f.trialEnds)}" data-testid="sub-sheet-trial-ends"></label>
        <label class="field"><span>Cancel / billing link</span><input id="sb-cancel-url" type="url" value="${esc(f.cancelUrl)}" placeholder="https://…" data-testid="sub-sheet-cancel-url"></label>
      </div>
      ${!f.trial ? `<label class="field" id="sb-cancel-solo"><span>Cancel / billing link (optional)</span><input id="sb-cancel-url-solo" type="url" value="${esc(f.cancelUrl)}" placeholder="https://…"></label>` : ''}
      ${priceHistoryBox}
      <div class="btns sb-btns">
        ${r ? `<button type="button" class="btn" data-st-act="log" data-id="${esc(r.id)}">Log a payment</button><button type="button" class="btn" data-st-act="pause" data-id="${esc(r.id)}">${r.paused ? 'Resume' : 'Pause'}</button><button type="button" class="btn danger" data-st-act="delete" data-id="${esc(r.id)}">Delete</button>` : ''}
        <span class="sb-sp"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" data-testid="sub-sheet-save">${r ? 'Save' : 'Add'}</button>
      </div>
    </form>`, (sheet) => {
    const $ = (q) => sheet.querySelector(q);
    const paint = () => { $('#sbp-prev').innerHTML = preview(); $('#sbp-word').textContent = logoWord(); };
    const setLogo = (v) => { f.logo = v; paint(); $('#sbp-grid').innerHTML = brandGrid($('#sbp-q').value); };
    $('#sb-name').addEventListener('input', (e) => { f.name = e.target.value; paint(); });
    $('#sbp-toggle').addEventListener('click', (e) => { const p = $('#sbp-pick'); p.hidden = !p.hidden; e.target.setAttribute('aria-expanded', String(!p.hidden)); if (!p.hidden) $('#sbp-q').focus(); });
    $('#sbp-q').addEventListener('input', (e) => { $('#sbp-grid').innerHTML = brandGrid(e.target.value); });
    $('#sbp-grid').addEventListener('click', (e) => { const b = e.target.closest('[data-brand]'); if (b) setLogo(`si:${b.dataset.brand}`); });
    sheet.querySelectorAll('[data-logo]').forEach((b) => b.addEventListener('click', () => setLogo(b.dataset.logo)));
    $('#sbp-emoji-go').addEventListener('click', () => { const v = $('#sbp-emoji').value.trim(); if (v) setLogo(`emoji:${[...v].slice(0, 2).join('')}`); });
    $('#sbp-file').addEventListener('change', async (e) => {
      try { setLogo(await shrinkImage(e.target.files[0])); } catch (err) { ctx.toast(err.message); }
      e.target.value = '';
    });
    $('#sb-sub').addEventListener('change', (e) => {
      if (e.target.value !== '__new') return;
      e.target.value = f.sub;
      openNewType((sid) => { f.sub = sid; ctx.commit(); openEdit(id); });
    });
    $('#sb-trial')?.addEventListener('change', (e) => {
      const on = e.target.checked;
      const w = $('#sb-trial-wrap');
      const solo = $('#sb-cancel-solo');
      if (w) w.hidden = !on;
      if (solo) solo.hidden = on;
      if (on && $('#sb-cancel-url-solo') && $('#sb-cancel-url') && !$('#sb-cancel-url').value) $('#sb-cancel-url').value = $('#sb-cancel-url-solo').value;
    });
    if (!r) $('#sb-name').focus();
    $('#sb-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#sb-name').value.trim();
      const amount = evalAmount($('#sb-amount').value);
      if (!name) { ctx.toast('Give it a name, like "Netflix"'); $('#sb-name').focus(); return; }
      if (!(amount > 0)) { ctx.toast('Type how much it costs, like 199 or 9.99'); $('#sb-amount').focus(); return; }
      const isTrial = !!$('#sb-trial')?.checked;
      const trialEnds = isTrial ? ($('#sb-trial-ends')?.value || $('#sb-next').value || today) : '';
      const cancelUrl = (isTrial ? $('#sb-cancel-url')?.value : ($('#sb-cancel-url-solo')?.value || $('#sb-cancel-url')?.value)) || '';
      const v = { name, amount, currency: $('#sb-currency').value, every: $('#sb-every').value, next: $('#sb-next').value || trialEnds || today, account: $('#sb-account').value, remind: Number($('#sb-remind').value), sub: $('#sb-sub').value === '__new' ? f.sub : $('#sb-sub').value, logo: f.logo, trial: isTrial, trialEnds, cancelUrl };
      const st = ctx.state;
      if (r) {
        let changed = false;
        for (const k of ['name', 'amount', 'currency', 'every', 'account', 'remind', 'sub', 'logo', 'cancelUrl']) changed = editSubscription(st, r.id, k, v[k]) || changed;
        changed = editSubscription(st, r.id, 'trial', v.trial) || changed;
        if (v.trial && v.trialEnds) changed = editSubscription(st, r.id, 'trialEnds', v.trialEnds) || changed;
        if (v.next !== (row?.next || '')) changed = editSubscription(st, r.id, 'next', v.next) || changed;
        ctx.closeSheet();
        if (changed) { ctx.commit(); ctx.toast(`Saved ${name}`, 'Undo', () => ctx.undo()); }
      } else {
        addSubscription(st, v, { id: M.uid(), today });
        ctx.closeSheet();
        ctx.commit();
        ctx.toast(`Added ${name}`, 'Undo', () => ctx.undo());
      }
    });
  });
}

let bound = false;
export function init() {
  if (bound || typeof document === 'undefined') return;
  bound = true;
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el?.dataset && (el.dataset.st || el.dataset.stNew)) onChange(el);
  });
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el?.dataset?.stNew && (el.dataset.stNew === 'name' || el.dataset.stNew === 'amount')) draft[el.dataset.stNew] = el.value;
  });
  document.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key === 'Enter' && el?.dataset?.stNew) { e.preventDefault(); add(); }
    else if (e.key === 'Enter' && el?.dataset?.st && el.tagName === 'INPUT') { e.preventDefault(); el.blur(); }
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-st-act]');
    if (!b) return;
    const act = b.dataset.stAct;
    if (act === 'add') add();
    else if (act === 'new') openEdit(null);
    else if (act === 'edit') openEdit(b.dataset.id);
    else if (act === 'view') { setView(b.dataset.view); rerender(); }
    else if (act === 'cal-prev' || act === 'cal-next') { cal.key = addMonths(cal.key || monthKey(todayISO()), act === 'cal-prev' ? -1 : 1); cal.sel = null; rerender(); }
    else if (act === 'cal-today') { cal.key = null; cal.sel = null; rerender(); }
    else if (act === 'cal-day') { cal.sel = cal.sel === b.dataset.date ? null : b.dataset.date; rerender(); }
    else if (act === 'cal-all') { cal.sel = null; rerender(); }
    else if (act === 'calendar') openCalendar();
    else if (act === 'cal-copy') { const i = document.getElementById('cal-url'); i?.select(); navigator.clipboard?.writeText(i?.value || '').then(() => ctx.toast('Link copied'), () => ctx.toast('Select the link and press Ctrl+C')); }
    else if (act === 'cal-reset') openCalendar(true);
    else if (act === 'log') log(b.dataset.id);
    else if (act === 'use-plus' || act === 'use-minus') { addUse(ctx.state, b.dataset.id, todayISO(), act === 'use-plus' ? 1 : -1); ctx.commit(); }
    else if (act === 'delete') confirmDelete(b.dataset.id);
    else if (act === 'pause') {
      if (b.closest('.sheet')) ctx.closeSheet();
      const r = ctx.state.recurring.find((x) => x.id === b.dataset.id);
      if (r && editSubscription(ctx.state, r.id, 'paused', !r.paused)) { ctx.commit(); ctx.toast(r.paused ? `Paused ${r.note}: no reminders` : `Resumed ${r.note}`, 'Undo', () => ctx.undo()); }
    }
  });
}

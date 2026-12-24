// Log -> Table: a record's details beside the table (wide screens). The table stays in
// view; moving to another row (click, Tab, arrow keys) shows that record. Read-only here:
// every change still goes through the table's cells or the full record sheet.

import { ctx, esc } from '../ctx.js';
import { dayLabel } from '../dates.js';
import { formatMoney } from '../money.js';
import { recordTags } from '../tags.js';
import { validLines } from '../splits.js';
import { recordHistory } from './changes.js';
import * as Store from '../changestore.js';
import { panelHTML as itemsHTML } from './items.js';

const MIN_WIDTH = 1280;
let openId = null;
let el = null;

export const canShow = () => window.innerWidth >= MIN_WIDTH;
export const isOpen = () => !!openId;

const named = (list, id) => (ctx.state.settings[list] || []).find((x) => x.id === id);
const SOURCE = [[/^tg-/, 'Telegram bot'], [/^ph-/, 'Phone payment'], [/^qa-/, 'Phone quick add'], [/^bank-|^imp-/, 'Bank statement']];

function bodyHTML(t) {
  const st = ctx.state;
  const main = st.settings.currency;
  const cur = t.currency || main;
  const isT = t.type === 'transfer';
  const sign = t.type === 'income' ? '+' : t.type === 'expense' ? '−' : '';
  const cat = named('categories', t.category);
  const sub = (st.settings.subcats || []).find((x) => x.id === t.sub);
  const person = (st.people || []).find((p) => p.id === t.person);
  const lines = validLines(t);
  const tags = recordTags(t);
  const src = SOURCE.find(([re]) => re.test(String(t.id)))?.[1];
  const row = (k, v) => (v ? `<div class="txs-row"><span>${k}</span><b>${v}</b></div>` : '');
  const key = (t.note || '').trim().toLowerCase();
  const same = key ? st.tx.filter((x) => x.id !== t.id && x.type === t.type && (x.note || '').trim().toLowerCase() === key).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5) : [];
  const hist = Store.isLoaded() ? recordHistory(t.id) : { total: 0, html: '' };
  const nRc = Array.isArray(t.receipts) ? t.receipts.length : 0;
  return `<header class="txs-top"><div><span class="txs-kind">${t.loan ? (t.type === 'expense' ? 'Lent' : 'Borrowed') : isT ? 'Move' : t.type === 'income' ? 'Earned' : 'Spent'} · ${esc(dayLabel(t.date))}</span>
      <strong class="txs-amt ${esc(t.type)}">${sign}${esc(ctx.money(t.amount).replace(main, cur))}</strong>
      ${cur !== main ? `<span class="muted small">${esc(ctx.money(t.base ?? t.amount))} at ${esc(String(t.rate))}</span>` : ''}</div>
      <button type="button" class="icon-btn" data-act="txs-close" aria-label="Close details" title="Close (Esc)">✕</button></header>
    <p class="txs-note">${esc(t.note || 'No note')}</p>
    ${isT ? row('From', esc(named('accounts', t.from)?.name)) + row('To', esc(named('accounts', t.to)?.name)) + row('Arrives', t.toAmount ? esc(formatMoney(t.toAmount, named('accounts', t.to)?.currency || main)) : '')
    : row('Category', lines ? '' : esc(`${cat?.emoji ? `${cat.emoji} ` : ''}${cat?.name || 'Other'}${sub ? ` › ${sub.name}` : ''}`)) + row('Account', esc(named('accounts', t.account)?.name))}
    ${row('Who', esc(person?.name))}${row('Paid in', t.orig ? esc(formatMoney(t.orig.amount, t.orig.currency)) : '')}${row('Came from', src)}
    ${lines ? `<div class="txs-sec"><h4>Split</h4>${lines.map((l) => `<div class="txs-row"><span>${esc(named('categories', l.category)?.name || 'Other')}</span><b>${esc(ctx.money(l.amount).replace(main, cur))}</b></div>`).join('')}</div>` : ''}
    ${itemsHTML(t)}
    ${tags.length ? `<div class="txs-tags">${tags.map((g) => `<span class="chip">#${esc(g)}</span>`).join('')}</div>` : ''}
    <div class="txs-btns"><button type="button" class="btn primary" data-act="edit" data-id="${esc(t.id)}">Open full record</button>
      <button type="button" class="btn" data-act="edit" data-id="${esc(t.id)}">${nRc ? `${nRc} receipt${nRc === 1 ? '' : 's'}` : 'Add a receipt'}</button>
      <button type="button" class="btn" data-act="row-dup" data-id="${esc(t.id)}">Duplicate to today</button>
      ${isT ? '' : `<button type="button" class="btn" data-act="row-shortcut" data-id="${esc(t.id)}" data-testid="txs-shortcut">Make a shortcut</button>`}</div>
    ${same.length ? `<div class="txs-sec"><h4>Same note before</h4>${same.map((x) => `<div class="txs-row"><span>${esc(dayLabel(x.date))}</span><b>${esc(ctx.money(x.amount).replace(main, x.currency || main))}</b></div>`).join('')}</div>` : ''}
    <div class="txs-sec" data-testid="txs-history"><h4>History</h4>${hist.html ? `<ul class="txs-hist">${hist.html}</ul>${hist.total > 6 ? `<p class="muted small">${hist.total - 6} older changes are in Change history.</p>` : ''}` : '<p class="muted small">No changes recorded on this device in the last 90 days.</p>'}</div>
    <p class="muted small txs-hint">↑ ↓ in the table moves to the next record.</p>`;
}

function paint() {
  const t = openId && ctx.state.tx.find((x) => x.id === openId);
  if (!t || !document.querySelector('#tx-table') || !canShow()) { close(); return; }
  if (!el) {
    el = document.createElement('aside');
    el.id = 'tx-side';
    el.setAttribute('aria-label', 'Record details');
    el.dataset.testid = 'tx-side';
    document.body.append(el);
  }
  el.innerHTML = bodyHTML(t);
  document.body.classList.add('has-tx-side');
  for (const r of document.querySelectorAll('#tx-table tr.side-on')) r.classList.remove('side-on');
  document.querySelector(`#tx-table tr[data-id="${CSS.escape(openId)}"]`)?.classList.add('side-on');
}

export function open(id) {
  if (!canShow()) return false;
  openId = id;
  Store.ensureLoaded?.()?.then?.(() => openId === id && paint());
  paint();
  return true;
}

export function close() {
  openId = null;
  el?.remove();
  el = null;
  document.body.classList.remove('has-tx-side');
  for (const r of document.querySelectorAll('#tx-table tr.side-on')) r.classList.remove('side-on');
}

/** After every render of the page: keep showing the same record, or close when it is gone. */
export const refresh = () => { if (openId) paint(); };

// While open, the panel follows the row you are on.
function follow(row) {
  if (!openId) return;
  // A click names its row; the keyboard moves the active cell.
  const tr = row?.closest ? row : (document.querySelector('#tx-table td.gx-active') || document.activeElement)?.closest?.('#tx-table tr[data-id]');
  if (tr && tr.dataset.id !== openId) { openId = tr.dataset.id; paint(); }
}

export function init() {
  document.addEventListener('focusin', () => follow());
  document.addEventListener('keyup', (e) => { if (e.key.startsWith('Arrow') || e.key === 'Tab' || e.key === 'Enter') follow(); });
  document.addEventListener('click', (e) => { const tr = e.target.closest?.('#tx-table tr[data-id]'); if (tr && !e.target.closest('[data-act="row-side"]')) setTimeout(() => follow(tr.isConnected ? tr : null), 0); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openId && el?.contains(document.activeElement)) close(); });
  window.addEventListener('resize', () => { if (openId && !canShow()) close(); });
  // The history is written a moment after a change: the open panel shows it as soon as it is there.
  Store.onChanges?.(() => { if (openId) paint(); });
}

// Log → Table, the new row: one smart line. Type "45 coffee cash yesterday" in the note box
// and the amount, category, account and day fill themselves while you type; Enter saves.
// Reading is js/quickadd.js (pure, tested). Nothing is saved until Enter.
import { ctx } from '../ctx.js';
import * as M from '../model.js';
import { parseQuick, takeDate } from '../quickadd.js';
import { formatMoney } from '../money.js';
import { todayISO, dayLabel } from '../dates.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const draftRow = () => document.querySelector('#tx-table tr[data-draft]');
const cell = (row, col) => row.querySelector(`[data-col="${col}"]`);
let before = null; // what the row's boxes held before the line filled them

/** Reads the line. `null` when it is a plain note (no amount in it). */
export function read(state, text, { today = todayISO(), date = today } = {}) {
  const typed = String(text || '').trim();
  if (!/\d/.test(typed)) return null;
  const r = parseQuick(state, typed, { today });
  if (!r.ok) return null;
  // No day typed: the day the new row is on.
  if (!takeDate(typed, today).date) r.tx.date = date;
  return r;
}

function hint(row, html) {
  const td = cell(row, 'note')?.closest('td');
  if (!td) return;
  let h = td.querySelector('.smart-hint');
  if (!html) { h?.remove(); return; }
  if (!h) { h = document.createElement('div'); h.className = 'smart-hint'; h.setAttribute('data-testid', 'smart-hint'); h.setAttribute('aria-live', 'polite'); td.appendChild(h); }
  h.innerHTML = html;
}

function clear(row) {
  if (!row.dataset.smart) return;
  delete row.dataset.smart;
  for (const [col, v] of Object.entries(before || {})) { const el = cell(row, col); if (el) el.value = v; }
  before = null;
  hint(row, '');
}

function paint(row) {
  const { state, ui } = ctx;
  const note = cell(row, 'note');
  const amount = cell(row, 'amount');
  if (!note || !amount || state._sealed) return;
  // An amount you typed yourself: the note is just a note.
  if (amount.value.trim() && !row.dataset.smart) return;
  const r = read(state, note.value, { date: ui.draft?.date || todayISO() });
  if (!r) { clear(row); return; }
  const t = r.tx;
  const vals = { amount: String(t.amount / 100), type: t.type, date: t.date, account: t.account, category: t.category };
  if (!row.dataset.smart) { before = {}; for (const col of Object.keys(vals)) before[col] = cell(row, col)?.value ?? ''; }
  row.dataset.smart = '1';
  for (const [col, v] of Object.entries(vals)) {
    const el = cell(row, col);
    if (!el) continue;
    if (col === 'category' && el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === v)) {
      // The row was on the other type: its list has no such category yet.
      const c = M.category(state, v);
      el.insertAdjacentHTML('beforeend', `<option value="${esc(v)}">${esc(`${c?.emoji ? `${c.emoji} ` : ''}${c?.name || v}`)}</option>`);
    }
    el.value = v;
  }
  const c = M.category(state, t.category);
  const a = M.account(state, t.account);
  const sign = t.refund ? '↩ ' : t.type === 'income' ? '+' : '−';
  const paid = t.orig ? ` (${formatMoney(t.orig.amount, t.orig.currency)})` : '';
  hint(row, `<b class="${t.type === 'income' || t.refund ? 'income' : 'expense'}">${sign}${esc(formatMoney(t.amount, t.currency))}</b>${esc(paid)}
    <span>${esc(t.note || 'no note')}</span><span>${esc(c?.name || '')}</span><span>${esc(a?.name || '')}</span>${t.date !== todayISO() ? `<span>${esc(dayLabel(t.date))}</span>` : ''}
    <kbd>Enter</kbd> saves`);
}

/** The record the line describes, ready to save (without id and times), or null. */
export function take() {
  const row = draftRow();
  if (!row?.dataset.smart) return null;
  const r = read(ctx.state, cell(row, 'note')?.value, { date: ctx.ui.draft?.date || todayISO() });
  return r ? r.tx : null;
}

/** True while the new row is filled by its line (the app leaves its boxes alone). */
export const active = () => !!draftRow()?.dataset.smart;

let bound = false;
export function init() {
  if (bound) return;
  bound = true;
  document.addEventListener('input', (e) => {
    const row = e.target.closest?.('#tx-table tr[data-draft]');
    if (!row) return;
    const col = e.target.dataset.col;
    if (col === 'note') paint(row);
    // Typing your own amount: the line stops filling the boxes; what it filled stays.
    else if (col === 'amount' && row.dataset.smart) { delete row.dataset.smart; before = null; hint(row, ''); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const row = e.target.closest?.('#tx-table tr[data-draft]');
    if (row?.dataset.smart) { e.stopPropagation(); clear(row); }
  }, true);
}

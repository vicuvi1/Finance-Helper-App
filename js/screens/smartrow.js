// Log → Table, the new row: one smart line. Type "45 coffee cash yesterday" in the note box
// and the amount, category, account and day fill themselves while you type; Enter saves.
// Reading is js/quickadd.js (pure, tested). Nothing is saved until Enter.
import { ctx } from '../ctx.js';
import * as M from '../model.js';
import { parseQuick, takeDate } from '../quickadd.js';
import { formatMoney } from '../money.js';
import { todayISO, dayLabel } from '../dates.js';
import { complete, usualAccount, splitMany, shortcutFor } from '../logsmart.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const draftRow = () => document.querySelector('#tx-table tr[data-draft]');
const cell = (row, col) => row.querySelector(`[data-col="${col}"]`);
let before = null; // what the row's boxes held before the line filled them
let offer = null; // "lin" → your usual Linella record, waiting for Tab

/** Reads the line. `null` when it is a plain note (no amount in it). */
export function read(state, text, { today = todayISO(), date = today } = {}) {
  const typed = String(text || '').trim();
  if (!/\d/.test(typed)) return null;
  let r = parseQuick(state, typed, { today });
  if (!r.ok) return null;
  // No account named: the one you pay this shop with (a named one still wins).
  const ua = usualAccount(state, r.tx.note, r.tx.type);
  if (ua && ua !== r.tx.account) { const again = parseQuick(state, typed, { today, accountId: ua }); if (again.ok) r = again; }
  // No day typed: the day the new row is on.
  if (!takeDate(typed, today).date) r.tx.date = date;
  return r;
}

/** Several records in one line ("coffee 35, taxi 60") → their readings, or null unless every one reads. */
export function readMany(state, text, opts) {
  const parts = splitMany(text);
  if (parts.length < 2) return null;
  const rs = parts.map((p) => read(state, p, opts));
  return rs.every(Boolean) ? rs : null;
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
  // A whole day in one go: every part is a record of its own.
  const many = readMany(state, note.value, { date: ui.draft?.date || todayISO() });
  if (many) {
    offer = null;
    if (row.dataset.smart !== 'many') { clear(row); before = {}; row.dataset.smart = 'many'; }
    const total = many.reduce((a, r) => a + (r.tx.type === 'income' ? 1 : -1) * (r.tx.base ?? r.tx.amount), 0);
    hint(row, `<b>${many.length} records</b><b class="${total >= 0 ? 'income' : 'expense'}">${total >= 0 ? '+' : '−'}${esc(formatMoney(Math.abs(total), state.settings.currency))}</b>
      ${many.slice(0, 6).map((r) => `<span>${esc(r.tx.note || 'no note')} ${esc(formatMoney(r.tx.amount, r.tx.currency))}</span>`).join('')}${many.length > 6 ? `<span>+${many.length - 6} more</span>` : ''}
      <kbd>Enter</kbd> adds all`);
    return;
  }
  if (row.dataset.smart === 'many') clear(row);
  const r = read(state, note.value, { date: ui.draft?.date || todayISO() });
  if (!r) { clear(row); suggest(row); return; }
  offer = null;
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

// It finishes your sentence: the usual record that starts like what you typed.
function suggest(row) {
  const { state } = ctx;
  const note = cell(row, 'note');
  const empty = !cell(row, 'amount')?.value.trim();
  // Your own shortcut first ("k"), then the usual record that starts so.
  const sc = empty ? shortcutFor(state, note.value) : null;
  offer = sc ? { ...sc, rest: '', shortcut: true } : empty ? complete(state, note.value, { today: todayISO() }) : null;
  if (!offer) { hint(row, ''); return; }
  if (sc) {
    hint(row, `<b>${esc(sc.key)}</b><span>${esc(sc.note || 'no note')}</span><span>${esc(formatMoney(sc.amount, sc.currency))}</span><span>${esc(M.category(state, sc.category)?.name || '')}</span><span>${esc(M.account(state, sc.account)?.name || '')}</span><kbd>Enter</kbd> saves`);
    return;
  }
  const c = M.category(state, offer.category);
  const a = M.account(state, offer.account);
  hint(row, `<span class="sh-word">${esc(note.value.trim())}<em>${esc(offer.rest)}</em></span><span>${esc(formatMoney(offer.amount, offer.currency))}</span><span>${esc(c?.name || '')}</span><span>${esc(a?.name || '')}</span><kbd>Tab</kbd> accepts`);
}

// Tab: the whole usual record goes into the row's boxes; Enter then saves it as any row.
function accept(row) {
  const { state, ui } = ctx;
  const o = offer;
  offer = null;
  hint(row, '');
  const d = ui.draft;
  Object.assign(d, { type: o.type, loan: false, note: o.note, category: o.category, account: o.account, amountText: String(o.amount / 100) });
  const vals = { type: o.type, note: o.note, account: o.account, amount: d.amountText, category: o.category };
  for (const [col, v] of Object.entries(vals)) {
    const el = cell(row, col);
    if (!el) continue;
    if (col === 'category' && ![...el.options].some((x) => x.value === v)) {
      const c = M.category(state, v);
      el.insertAdjacentHTML('beforeend', `<option value="${esc(v)}">${esc(`${c?.emoji ? `${c.emoji} ` : ''}${c?.name || v}`)}</option>`);
    }
    el.value = v;
  }
  const n = cell(row, 'note');
  n.focus();
  n.setSelectionRange(n.value.length, n.value.length);
}

/** The record the line describes, ready to save (without id and times), or null. */
export function take() {
  const row = draftRow();
  if (!row?.dataset.smart) return null;
  if (row.dataset.smart === 'many') {
    const many = readMany(ctx.state, cell(row, 'note')?.value, { date: ctx.ui.draft?.date || todayISO() });
    return many ? many.map((r) => r.tx) : null;
  }
  const r = read(ctx.state, cell(row, 'note')?.value, { date: ctx.ui.draft?.date || todayISO() });
  return r ? r.tx : null;
}

/** Your shortcut typed whole in the new row ("k"), waiting for Enter; null otherwise. Taking it clears it. */
export function takeShortcut() {
  const row = draftRow();
  if (!row || row.dataset.smart || !offer?.shortcut) return null;
  const o = offer;
  offer = null;
  hint(row, '');
  return o;
}

/** True while the new row is filled by its line (the app leaves its boxes alone). */
export const active = () => !!draftRow()?.dataset.smart;

let bound = false;
export function init() {
  if (bound) return;
  bound = true;
  document.addEventListener('focusout', (e) => { const row = e.target.closest?.('#tx-table tr[data-draft]'); if (row && offer && e.target.dataset.col === 'note') { offer = null; hint(row, ''); } });
  document.addEventListener('input', (e) => {
    const row = e.target.closest?.('#tx-table tr[data-draft]');
    if (!row) return;
    const col = e.target.dataset.col;
    if (col === 'note') paint(row);
    // Typing your own amount: the line stops filling the boxes; what it filled stays.
    else if (col === 'amount' && row.dataset.smart) { delete row.dataset.smart; before = null; hint(row, ''); }
  });
  // Several lines pasted into the new row's note box: one record a line (a box keeps no line breaks).
  document.addEventListener('paste', (e) => {
    const el = e.target;
    if (!el.closest?.('#tx-table tr[data-draft]') || el.dataset.col !== 'note') return;
    const text = e.clipboardData?.getData('text') || '';
    if (!/\n/.test(text.trim()) || /\t/.test(text)) return; // rows copied from Excel go to the importer
    e.preventDefault();
    e.stopPropagation();
    el.value = text.trim().split(/\n+/).map((x) => x.trim()).filter(Boolean).join('; ');
    paint(el.closest('tr'));
  }, true);
  document.addEventListener('keydown', (e) => {
    const row = e.target.closest?.('#tx-table tr[data-draft]');
    if (!row) return;
    if (e.key === 'Tab' && !e.shiftKey && offer && e.target.dataset.col === 'note') { e.preventDefault(); e.stopPropagation(); accept(row); return; }
    if (e.key !== 'Escape') return;
    if (offer) { e.stopPropagation(); offer = null; hint(row, ''); return; }
    if (row.dataset.smart) { e.stopPropagation(); clear(row); }
  }, true);
}

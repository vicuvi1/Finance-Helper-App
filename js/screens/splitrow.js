// Log → Table: split a record in place. A small editor opens under the row: lines of
// category + amount that add up to the record. The rules are js/splits.js (pure, tested).
import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { canSplit, validLines, checkSplit, withSplits, unsplit } from '../splits.js';
import { evalAmount, formatMoney } from '../money.js';

const close = () => document.querySelector('#tx-table tr.split-edit')?.remove();

export function open(id) {
  const { state } = ctx;
  const t = state.tx.find((x) => x.id === id);
  const row = document.querySelector(`#tx-table tr[data-id="${CSS.escape(id)}"]`);
  const was = document.querySelector('#tx-table tr.split-edit')?.dataset.for;
  close();
  if (was === id) return; // the button again closes it
  if (!t || !row) return;
  if (!canSplit(t)) { ctx.toast('Only something you spent or earned can be split.'); return; }
  const cats = state.settings.categories.filter((c) => c.type === t.type && !c.archived);
  const opts = (sel) => cats.map((c) => `<option value="${esc(c.id)}"${c.id === sel ? ' selected' : ''}>${esc(`${c.emoji ? `${c.emoji} ` : ''}${c.name}`)}</option>`).join('');
  const num = (c) => String(c / 100);
  const other = cats.find((c) => c.id !== t.category)?.id || t.category;
  let lines = validLines(t)?.map((l) => ({ ...l })) || [{ category: t.category, amount: t.amount }, { category: other, amount: null }];
  const tr = document.createElement('tr');
  tr.className = 'split-edit';
  tr.dataset.for = id;
  tr.dataset.testid = 'split-edit';
  tr.innerHTML = `<td colspan="${row.cells.length}"><div class="sp-box"></div></td>`;
  row.after(tr);
  const box = tr.querySelector('.sp-box');
  const draw = () => {
    const c = checkSplit(t.amount, lines);
    box.innerHTML = `<div class="sp-lines">${lines.map((l, i) => `<div class="sp-line"><select data-sp="cat" data-i="${i}" aria-label="Category of line ${i + 1}">${opts(l.category)}</select>
        <input type="text" inputmode="decimal" data-sp="amt" data-i="${i}" value="${l.amount ? num(l.amount) : ''}" placeholder="0" aria-label="Amount of line ${i + 1}">
        ${lines.length > 2 ? `<button type="button" class="icon-btn" data-sp="del" data-i="${i}" aria-label="Remove this line">✕</button>` : '<span></span>'}</div>`).join('')}</div>
      <div class="sp-foot"><span class="sp-left ${c.left === 0 ? 'good' : 'bad'}" data-testid="split-left">${c.left === 0 ? `Adds up to ${esc(formatMoney(t.amount, t.currency))}` : c.left > 0 ? `${esc(formatMoney(c.left, t.currency))} still to share` : `${esc(formatMoney(-c.left, t.currency))} too much`}</span>
        <button type="button" class="btn small" data-sp="add">+ Line</button>
        ${validLines(t) ? '<button type="button" class="btn small" data-sp="one">One line again</button>' : ''}
        <button type="button" class="btn small" data-sp="cancel">Cancel</button>
        <button type="button" class="btn small primary" data-sp="save" data-testid="split-save"${c.ok ? '' : ' disabled'}>Save split</button></div>`;
  };
  // The last line takes what is left, as long as you have not typed in it.
  const fillLast = () => {
    const last = lines[lines.length - 1];
    if (last.typed) return;
    const rest = t.amount - lines.slice(0, -1).reduce((a, l) => a + (l.amount || 0), 0);
    last.amount = rest > 0 ? rest : null;
  };
  const save = () => {
    const next = withSplits(t, lines.map(({ typed, ...l }) => l));
    if (!next) return;
    for (const k of Object.keys(t)) if (!(k in next)) delete t[k];
    Object.assign(t, next);
    M.touch(t);
    ctx.commit();
    ctx.toast(`Split into ${lines.length} lines`, 'Undo', () => ctx.undo());
  };
  fillLast();
  draw();
  box.querySelector('[data-sp="amt"]')?.select();
  box.addEventListener('change', (e) => {
    const i = Number(e.target.dataset.i);
    if (e.target.dataset.sp === 'cat') lines[i].category = e.target.value;
    else if (e.target.dataset.sp === 'amt') {
      lines[i].amount = evalAmount(e.target.value) || null;
      if (i === lines.length - 1) lines[i].typed = true;
      fillLast();
      const keep = lines.length - 1 === i ? i : i + 1;
      draw();
      box.querySelector(`[data-sp="amt"][data-i="${keep}"]`)?.focus();
    }
  });
  box.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the table's own keys (arrows, Enter = next row) stay out of the editor
    if (e.key === 'Escape') { close(); return; }
    if (e.key === 'Enter' && e.target.dataset.sp === 'amt') {
      e.preventDefault();
      e.target.dispatchEvent(new Event('change', { bubbles: true }));
      if (checkSplit(t.amount, lines).ok) save();
    }
  });
  box.addEventListener('click', (e) => {
    const a = e.target.closest('[data-sp]')?.dataset.sp;
    if (a === 'add') { lines[lines.length - 1].typed = true; lines.push({ category: other, amount: null }); fillLast(); draw(); box.querySelector(`[data-sp="amt"][data-i="${lines.length - 2}"]`)?.focus(); }
    else if (a === 'del') { lines.splice(Number(e.target.closest('[data-i]').dataset.i), 1); lines[lines.length - 1].typed = false; fillLast(); draw(); }
    else if (a === 'cancel') close();
    else if (a === 'save') save();
    else if (a === 'one') { const next = unsplit(t); delete t.splits; Object.assign(t, next); M.touch(t); ctx.commit(); ctx.toast('One line again', 'Undo', () => ctx.undo()); }
  });
  box.addEventListener('mousedown', (e) => e.stopPropagation(), true);
}

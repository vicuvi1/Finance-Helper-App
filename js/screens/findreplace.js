// Log → More → Find and replace: the sheet. The rules are js/findreplace.js (pure, tested).
import { ctx, esc } from '../ctx.js';
import * as FR from '../findreplace.js';
import { dayLabel, monthLabel } from '../dates.js';
import { formatMoney } from '../money.js';

export function open() {
  const { state, ui } = ctx;
  const cats = state.settings.categories.filter((c) => !c.archived);
  const accs = state.settings.accounts.filter((a) => !a.archived);
  const opt = (list) => list.map((x) => `<option value="${esc(x.id)}">${esc(`${x.emoji ? `${x.emoji} ` : ''}${x.name}`)}</option>`).join('');
  ctx.openSheet(`<h2>Find and replace</h2>
    <div class="fr-grid">
      <label><span>In</span><select id="fr-field" data-testid="fr-field"><option value="note">Notes</option><option value="category">Categories</option><option value="account">Accounts</option></select></label>
      <label><span>Where</span><select id="fr-scope"><option value="month">${esc(monthLabel(ui.month))}</option><option value="all">Every month</option></select></label>
      <label class="fr-note"><span>Find</span><input id="fr-find" class="input" type="text" autocomplete="off" placeholder="linela" data-testid="fr-find"></label>
      <label class="fr-note"><span>Replace with</span><input id="fr-to" class="input" type="text" autocomplete="off" placeholder="Linella" data-testid="fr-to"></label>
      <label class="fr-cat" hidden><span>Find</span><select id="fr-find-cat">${opt(cats)}</select></label>
      <label class="fr-cat" hidden><span>Replace with</span><select id="fr-to-cat">${opt(cats)}</select></label>
      <label class="fr-acc" hidden><span>Find</span><select id="fr-find-acc">${opt(accs)}</select></label>
      <label class="fr-acc" hidden><span>Replace with</span><select id="fr-to-acc">${opt(accs)}</select></label>
    </div>
    <div id="fr-out" class="fr-out" aria-live="polite" data-testid="fr-out"></div>
    <div class="btns"><button type="button" class="btn primary" id="fr-go" data-testid="fr-go" disabled>Replace</button><button type="button" class="btn" data-close>Cancel</button></div>`, (sheet) => {
    const $ = (id) => sheet.querySelector(`#${id}`);
    const opts = () => {
      const field = $('fr-field').value;
      const month = $('fr-scope').value === 'month' ? ui.month : null;
      if (field === 'note') return { field, find: $('fr-find').value.trim(), to: $('fr-to').value, month };
      const k = field === 'category' ? 'cat' : 'acc';
      return { field, find: $(`fr-find-${k}`).value, to: $(`fr-to-${k}`).value, month };
    };
    const paint = () => {
      const o = opts();
      for (const k of ['note', 'cat', 'acc']) for (const el of sheet.querySelectorAll(`.fr-${k}`)) el.hidden = k !== (o.field === 'note' ? 'note' : o.field === 'category' ? 'cat' : 'acc');
      const list = FR.find(state, o);
      $('fr-go').disabled = !list.length;
      $('fr-go').textContent = list.length ? `Replace in ${list.length} record${list.length === 1 ? '' : 's'}` : 'Replace';
      $('fr-out').innerHTML = !o.find ? '<p class="muted small">Type what to find. Nothing changes until you press Replace.</p>'
        : !list.length ? '<p class="muted small">Nothing to change.</p>'
        : `<ul class="fr-list">${list.slice(0, 8).map((m) => `<li><span class="muted">${esc(dayLabel(m.t.date))}</span><span><s>${esc(m.before || 'no note')}</s> → <b>${esc(m.after || 'no note')}</b></span><span class="muted">${esc(formatMoney(m.t.amount, m.t.currency))}${o.field === 'note' ? '' : ` · ${esc(m.t.note || '')}`}</span></li>`).join('')}</ul>${list.length > 8 ? `<p class="muted small">and ${list.length - 8} more</p>` : ''}`;
    };
    sheet.addEventListener('input', paint);
    sheet.addEventListener('change', paint);
    $('fr-go').addEventListener('click', () => {
      const r = FR.apply(state, opts(), { rateFor: (cur) => ctx.suggestedRate(cur) });
      if (!r.changed) return;
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(`Replaced in ${r.changed} record${r.changed === 1 ? '' : 's'}${r.skipped ? `, ${r.skipped} left (no exchange rate)` : ''}`, 'Undo', () => ctx.undo());
    });
    paint();
    $('fr-find').focus();
  });
}

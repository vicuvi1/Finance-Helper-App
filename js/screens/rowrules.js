// Log → More → Colour rules: the sheet. The rules are js/rowrules.js (pure, tested).
import { ctx, esc } from '../ctx.js';
import * as RR from '../rowrules.js';
import { evalAmount } from '../money.js';

export function open() {
  const { state } = ctx;
  const opt = (list) => list.map((x) => `<option value="${esc(x.id)}">${esc(`${x.emoji ? `${x.emoji} ` : ''}${x.name}`)}</option>`).join('');
  const sets = { account: state.settings.accounts.filter((a) => !a.archived), category: state.settings.categories.filter((c) => !c.archived), person: state.people || [] };
  const words = (r) => {
    const w = RR.WHENS.find((x) => x[0] === r.when)[1];
    const v = r.when === 'over' ? ctx.money(Number(r.value)) : r.when === 'note' ? `"${r.value}"` : sets[r.when].find((x) => x.id === r.value)?.name || 'something deleted';
    return `${w} ${v}`;
  };
  const list = () => RR.rulesOf(state).map((r) => `<li class="rr-item"><span class="rr-dot rr-${esc(r.look)}">Aa</span><span>${esc(words(r))}</span><button type="button" class="btn small" data-rr-del="${esc(r.id)}">Remove</button></li>`).join('') || '<li class="muted small">No rules yet. For example: amount over 1 000 in bold.</li>';
  ctx.openSheet(`<h2>Colour rules</h2><p class="muted">Rows of the Log table that fit a rule get its look. The first rule that fits wins.</p>
    <ul class="rr-list" id="rr-list" data-testid="rr-list">${list()}</ul>
    <form id="rr-form" class="rr-form">
      <select id="rr-when" aria-label="When" data-testid="rr-when">${RR.WHENS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
      <input id="rr-text" class="input" type="text" autocomplete="off" placeholder="1000" aria-label="Value" data-testid="rr-text">
      <select id="rr-pick" aria-label="Which one" hidden></select>
      <select id="rr-look" aria-label="Look" data-testid="rr-look">${RR.LOOKS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
      <button type="submit" class="btn primary" data-testid="rr-add">Add rule</button></form>
    <p class="small bad" id="rr-err" hidden></p>`, (sheet) => {
    const $ = (id) => sheet.querySelector(`#${id}`);
    const sync = () => {
      const w = $('rr-when').value;
      const pick = w === 'account' || w === 'category' || w === 'person';
      $('rr-pick').hidden = !pick;
      $('rr-text').hidden = pick;
      if (pick) $('rr-pick').innerHTML = opt(sets[w]);
      $('rr-text').placeholder = w === 'over' ? '1000' : 'a word, like acme';
    };
    $('rr-when').addEventListener('change', sync);
    sync();
    $('rr-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const when = $('rr-when').value;
      const value = when === 'over' ? evalAmount($('rr-text').value) : $('rr-text').hidden ? $('rr-pick').value : $('rr-text').value;
      const r = RR.addRule(state, { when, value, look: $('rr-look').value });
      const er = $('rr-err');
      if (!r) { er.hidden = false; er.textContent = when === 'over' ? 'Type an amount above 0.' : 'Type or pick what the rule looks for.'; return; }
      er.hidden = true;
      ctx.commit();
      $('rr-list').innerHTML = list();
      $('rr-text').value = '';
    });
    sheet.addEventListener('click', (e) => {
      const del = e.target.closest('[data-rr-del]');
      if (!del) return;
      RR.removeRule(state, del.dataset.rrDel);
      ctx.commit();
      $('rr-list').innerHTML = list();
    });
  });
}

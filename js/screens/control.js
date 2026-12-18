// Control center (#control, sidebar under Overview): every rule the app runs on, in one
// place: money in, money out, fees, taxes, accounts, plan rules, automation, health.
// The cards come from js/control.js (pure, tested); each button opens the editor that
// already exists, so nothing is kept twice. The only editor that lives here is the
// conversion fee (js/fees.js), used by the forecast and when your pay is logged.

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { controlCards, controlScore, STATUS_WORD } from '../control.js';
import { fxFee, setFxFee, withFee } from '../fees.js';
import { payRules } from '../payplan.js';
import { convert } from '../fx.js';
import { formatMoney } from '../money.js';
import { todayISO } from '../dates.js';
import * as Plan from './plan.js';
import { setupBannerHTML, openSetupWizard } from './setupguide.js';

const ICON = { pay: '💵', bills: '🧾', fees: '🏦', taxes: '🏛️', accounts: '💳', rules: '🧭', automation: '⚙️', health: '🩺' };

export function view() {
  const { state } = ctx;
  if (state._sealed) return '<header class="top"><div><h1>Control center</h1></div></header>';
  const cards = controlCards(state, todayISO());
  const sc = controlScore(cards);
  const btn = (a) => `<button type="button" class="btn sm${a.primary ? ' primary' : ''}" data-act="${esc(a.act)}"${Object.entries(a.data || {}).map(([k, v]) => ` data-${k}="${esc(String(v))}"`).join('')}>${esc(a.label)}</button>`;
  const card = (c) => `<article class="cc-card st-${c.status}" data-testid="cc-${c.id}">
      <div class="cc-head"><span class="cc-ico" aria-hidden="true">${ICON[c.id] || '•'}</span><h2>${esc(c.title)}</h2><span class="cc-st"><i></i>${esc(c.id === 'health' ? (c.status === 'set' ? 'All good' : 'Needs you') : STATUS_WORD[c.status])}</span></div>
      <p class="cc-sum">${esc(c.summary)}</p>
      ${c.lines.length ? `<ul class="cc-lines">${c.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      <div class="cc-acts">${c.acts.map(btn).join('')}</div>
    </article>`;
  return `<header class="top"><div><h1>Control center</h1><div class="sub">Everything the app runs on: your pay, bills, fees, taxes and the rules of your plan. Change any of it here.</div></div>
      <div class="cc-score" data-testid="cc-score"><b>${sc.set} of ${sc.total}</b> <span class="muted small">set by you</span><div class="cc-bar" aria-hidden="true"><span style="width:${Math.round((sc.set / Math.max(1, sc.total)) * 100)}%"></span></div></div></header>
    ${setupBannerHTML(state)}
    <p class="cc-legend muted small"><span class="cc-st st-set"><i></i>Set by you</span> <span class="cc-st st-guess"><i></i>Guessed by the app</span> <span class="cc-st st-missing"><i></i>Not set</span> <button type="button" class="linkish small right" data-act="setup-guide">🧭 Setup guide</button></p>
    <section class="cc-grid">${cards.map(card).join('')}</section>`;
}

/** The conversion fee: a percent, with a live example on your own pay. */
export function openFeeSheet() {
  const { state } = ctx;
  const base = state.settings.currency;
  const rates = M.knownRates(state);
  const rule = payRules(state).find((r) => r.pay && r.currency !== base) || null;
  const exAmount = rule ? rule.amount : 100000;
  const exCur = rule ? rule.currency : (base === 'USD' ? 'EUR' : 'USD');
  const example = (pct) => {
    const raw = convert(exAmount, exCur, base, rates);
    if (raw == null) return 'No exchange rate yet for this example.';
    const after = withFee(raw, Math.min(10, Math.max(0, pct)) / 100, true);
    return `${formatMoney(exAmount, exCur)} → ${formatMoney(after, base)} after the fee (${formatMoney(raw - after, base)} kept by the bank)`;
  };
  const cur = Math.round(fxFee(state) * 10000) / 100;
  ctx.openSheet(`<form class="cc-fee" data-testid="cc-fee-sheet">
      <h2>Currency conversion fee</h2>
      <p class="muted small">What your bank keeps when it changes ${esc(exCur)} into ${esc(base)}. The forecast and your logged pay use what arrives after it.</p>
      <label class="field"><span>Fee, %</span><input id="cc-fee-pct" type="number" inputmode="decimal" min="0" max="10" step="0.05" value="${cur || ''}" placeholder="e.g. 1.5" data-testid="cc-fee-input"></label>
      <div class="cc-fee-chips">${[0, 0.5, 1, 1.5, 2].map((v) => `<button type="button" class="chip" data-fee="${v}">${v ? `${v}%` : 'None'}</button>`).join('')}</div>
      <p class="cc-fee-ex" id="cc-fee-ex">${esc(example(cur))}</p>
      <div class="btns"><button type="submit" class="btn primary" data-testid="cc-fee-save">Save</button></div>
    </form>`, (sheet) => {
    const input = sheet.querySelector('#cc-fee-pct');
    const paint = () => { sheet.querySelector('#cc-fee-ex').textContent = example(Number(input.value) || 0); };
    input.addEventListener('input', paint);
    sheet.addEventListener('click', (e) => { const b = e.target.closest('[data-fee]'); if (b) { input.value = b.dataset.fee === '0' ? '' : b.dataset.fee; paint(); } });
    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = setFxFee(state, Number(input.value) || 0);
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(v ? `Conversion fee: ${v}%` : 'No conversion fee', 'Undo', () => ctx.undo());
    });
    input.focus();
  });
}

export function onClick(act, el) {
  if (act === 'cc-go') {
    if (el.dataset.plantab) ctx.ui.planTab = el.dataset.plantab;
    const h = `#${el.dataset.tab}`;
    if (location.hash === h) ctx.render(); else location.hash = h;
    return true;
  }
  if (act === 'cc-fee') { openFeeSheet(); return true; }
  if (act === 'setup-guide') { openSetupWizard(); return true; }
  return Plan.onClick(act, el);
}

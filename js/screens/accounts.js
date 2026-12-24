// Accounts & savings: every wallet, card, bank and crypto account, grouped,
// with balances in their own currency and in MDL, plus savings over time.

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { netWorthMonths } from '../longview.js';
import { FIAT, CRYPTO, formatQty, coinValue, convert } from '../fx.js';
import { formatMoney, evalAmount, centsToPlain } from '../money.js';
import { monthKey, addMonths, daysInMonth, monthLabel, todayISO, dayLabel } from '../dates.js';
import { lineChart } from '../charts.js';
import { cardHTML, CARD_THEMES, themeOf, readLogo, readCardPhoto, BANK_CARDS, designGroups } from '../cards.js';
import * as Reconcile from './reconcile.js';
import { moneySplit } from '../accountsplit.js';
import { spendingIds } from '../forecast.js';
import { moneyLayers, roleRows, setRoles, ROLES, SAFETY_MONTHS } from '../layers.js';
import { monthsText } from '../emergency.js';
import { ASSET_KINDS, assetList, addAsset, editAsset, updateAssetValue, removeAsset, balanceSheet } from '../assets.js';
import { COMPOUNDING, depositProjection, holdingMetrics, portfolioSummary } from '../portfolio.js';

export const BANKS = ['Cash', 'maib', 'Victoriabank', 'Moldindconbank', 'OTP Bank', 'MICB', 'FinComBank', 'Eximbank', 'Energbank', 'ProCredit Bank', 'Paynet', 'Revolut', 'Wise', 'Paysera', 'PayPal', 'Binance'];

// Dot color (used in lists and charts) that goes with each card theme.
const THEME_DOT = { ocean: 1, midnight: 1, sunset: 2, emerald: 3, teal: 3, gold: 4, rose: 5, forest: 6, plum: 7, crimson: 8 };

const KIND = Object.fromEntries(M.ACCOUNT_KINDS.map((k) => [k.id, k.name]));
const isSaving = (a) => a.savings || a.kind === 'savings';


// Savings in MDL at the end of each of the last 12 months.
function savingsHistory(state, range = 12) {
  const now = monthKey(todayISO());
  const ids = new Set(state.settings.accounts.filter((a) => isSaving(a) && !a.archived).map((a) => a.id));
  const out = [];
  const first = state.tx.reduce((m, t) => t.date < m ? t.date : m, todayISO()).slice(0, 7);
  const months = range === 120 ? Math.max(1, Math.min(120, (Number(now.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(now.slice(5)) - Number(first.slice(5)) + 1)) : range;
  for (let i = months - 1; i >= 0; i--) {
    const k = addMonths(now, -i);
    const end = i === 0 ? todayISO() : `${k}-${String(daysInMonth(k)).padStart(2, '0')}`;
    const v = M.accountValues(state, end).filter((x) => ids.has(x.account.id)).reduce((a, x) => a + (x.inBase || 0), 0);
    out.push({ label: monthLabel(k, true).slice(0, 3), date: end, value: v, snap: i === 0 });
  }
  return out;
}

// Net worth: month ends from your records, daily snapshots where taken.
function netWorthCard(state) {
  const range = ctx.ui.nwRange || 12;
  const today = todayISO();
  const pts = netWorthMonths(state, today, range).map((p) => {
    const snapshot = p.snap && p.key !== monthKey(today) ? (state.netWorth || []).filter((x) => x.date.startsWith(p.key) && x.date <= p.date).sort((a, b) => a.date.localeCompare(b.date)).at(-1) : null;
    return { ...p, date: snapshot?.date || p.date, value: Math.round(p.value / 100) * 100 };
  }); // whole lei
  if (!pts.length) return '';
  const last = pts.at(-1).value;
  const delta = (i) => (pts.length > i ? last - pts.at(-1 - i).value : null);
  const sign = (c) => (c == null ? '–' : `<b class="${c >= 0 ? 'income' : 'expense'}">${ctx.money(c, { sign: true })}</b>`);
  const firstSnap = pts.slice(0, -1).find((p) => p.snap);
  const chip = (n, label) => `<button class="chip" aria-pressed="${range === n}" data-act="nw-range" data-n="${n}">${label}</button>`;
  return `<section class="card"><h2>Net worth <span class="right">${chip(3, '3 months')}${chip(6, '6 months')}${chip(12, '1 year')}${chip(120, 'All')}</span></h2>
    <div class="kv"><span>Since last month</span>${sign(delta(1))}</div>
    <div class="kv"><span>Since ${esc(monthLabel(pts[0].key, true))}</span>${sign(last - pts[0].value)}</div>
    ${lineChart(pts.map((p) => ({ ...p, label: monthLabel(p.key, true).slice(0, 3) + (range > 12 && p.key.endsWith('-01') ? ` ${p.key.slice(2, 4)}` : ''), value: p.value })), (c) => ctx.money(c), { label: 'Net worth over time' })}
    <div class="chart-legend"><span class="reconstructed">Estimated from your records</span><span>Actual balance</span></div>
    <p class="muted small" style="margin:6px 0 0">${firstSnap && firstSnap === pts[0] ? 'From daily snapshots.' : `Earlier months are rebuilt from your records at today's rates, without crypto${firstSnap ? `; daily snapshots from ${esc(monthLabel(firstSnap.key))}` : '. A snapshot is saved every day from now on'}.`}</p>
  </section>`;
}

const card = (v, opts = {}) => cardHTML(v, { money: ctx.money, base: ctx.state.settings.currency, ...opts });


export function view() {
  const { state } = ctx;
  const vals = M.accountValues(state);
  // Your card order (drag them, or Reorder → arrows).
  const pos = new Map(M.orderedAccounts(state).map((a, i) => [a.id, i]));
  const active = vals.filter((v) => !v.account.archived).sort((x, y) => pos.get(x.account.id) - pos.get(y.account.id));
  const reorder = !!ctx.ui.accReorder;
  const archived = vals.filter((v) => v.account.archived);
  const { total, missing } = M.totalBalance(state);
  const byCur = new Map();
  for (const v of active) if (!(v.account.kind === 'crypto' && v.account.holdings?.length)) byCur.set(v.account.currency, (byCur.get(v.account.currency) || 0) + v.own);
  const range = ctx.ui.nwRange || 12;
  const hist = savingsHistory(state, range);
  const savingChange = hist.at(-1).value - hist[0].value;
  const savingsChip = (n, label) => `<button class="chip" aria-pressed="${range === n}" data-act="nw-range" data-n="${n}">${label}</button>`;

  // ── Pocket helpers
  const pocketTotal = (a) => (a.pockets || []).reduce((s, p) => s + (p.amountCents || 0), 0);
  const pocketSection = (a) => {
    const isOpen = !!ctx.ui['pk_open_' + a.id];
    const pockets = a.pockets || [];
    if (!pockets.length && !isOpen) return { html: '', light: false };
    const rows = pockets.map((p, i) =>
      '<div class="bcard-pocket">' +
        '<span class="pk-label">' + esc(p.label || ('Pocket ' + (i + 1))) + '</span>' +
        '<span class="pk-amt">' + formatMoney(p.amountCents || 0, a.currency) + '</span>' +
        '<button type="button" class="pk-del" data-act="pocket-del" data-acc="' + esc(a.id) + '" data-idx="' + i + '" aria-label="Remove pocket">✕</button>' +
      '</div>'
    ).join('');
    const addForm = isOpen ? (
      '<div class="bcard-pocket-add">' +
        '<input type="text" class="pk-new-label" placeholder="Label (e.g. Wallet)" data-acc="' + esc(a.id) + '" maxlength="30">' +
        '<input type="text" class="pk-new-amt" placeholder="Amount" inputmode="decimal" data-acc="' + esc(a.id) + '">' +
        '<button type="button" class="btn" data-act="pocket-add" data-acc="' + esc(a.id) + '">Add</button>' +
      '</div>'
    ) : '';
    const label = pockets.length
      ? '▾ ' + pockets.length + ' pocket' + (pockets.length !== 1 ? 's' : '') + ' · ' + formatMoney(pocketTotal(a), a.currency)
      : '▾ Pockets';
    const html = (
      '<button type="button" class="bcard-pocket-toggle" data-act="pocket-toggle" data-acc="' + esc(a.id) + '">' + label + '</button>' +
      (isOpen ? '<div class="bcard-pockets">' + rows + '</div>' + addForm : '')
    );
    return { html, light: false };
  };
  // Accounts are grouped (spending money, savings, business, crypto) instead of filtered.
  const filter = 'all';
  const shown = active;

  const renderCard = (v) => {
    const c = card(v, { attrs: `draggable="true" data-drag-id="${esc(v.account.id)}"` });
    const pk = pocketSection(v.account);
    if (!pk.html) return c;
    const isLight = c.includes('class="bcard light') || c.includes("class='bcard light");
    return `<div class="bcard-wrap">${c}<div class="pocket-outer${isLight ? ' light-outer' : ''}" data-acc-id="${esc(v.account.id)}">${pk.html}</div></div>`;
  };


  return `<header class="top"><div><h1>Accounts</h1><div class="sub">${active.length} account${active.length === 1 ? '' : 's'} · ${[...byCur.keys()].join(', ')}</div></div>
    <div class="btns top-btns">${active.length > 1 ? `<button class="btn${reorder ? ' primary' : ''}" data-act="acc-reorder" aria-pressed="${reorder}">${reorder ? 'Done' : '⇄ Reorder'}</button>` : ''}<button class="btn primary" data-act="acc-new">+ Add account</button></div></header>
  ${reorder ? '' : Reconcile.dueLine()}
  ${heroHTML(state, vals, total, missing, byCur)}
  ${reorder ? '' : layersHTML(state)}
  ${reorder ? '<p class="muted small reorder-hint">Drag the cards where you want them, or use the arrows. The order is the same everywhere (lists, record forms, your other devices).</p>' : ''}
  ${filter === 'cash' && !shown.length ? `
    <div class="card empty-card" style="text-align:center;padding:28px 16px;margin:12px 0 16px;">
      <div style="font-size:32px;margin-bottom:8px">💵</div>
      <h3 style="margin:0 0 6px">No cash accounts yet</h3>
      <p class="muted small" style="margin:0 0 16px">Add a cash account to easily track your cash spending and physical wallet.</p>
      <button type="button" class="btn primary" data-act="acc-new-cash">+ Add Cash Account</button>
    </div>` : `
  ${!reorder && filter === 'all' ? groupedCards(state, vals, pos, renderCard) : `<div class="bcards${reorder ? ' reordering' : ''}">
    ${shown.map((v, i) => (reorder
    ? `<div class="bc-slot" draggable="true" data-drag-id="${esc(v.account.id)}">${card(v, { act: null })}<div class="bc-order">
        <button type="button" class="icon-btn" data-act="acc-move" data-id="${esc(v.account.id)}" data-dir="-1" aria-label="Move ${esc(v.account.name)} earlier" ${i ? '' : 'disabled'}>←</button>
        <button type="button" class="icon-btn" data-act="acc-move" data-id="${esc(v.account.id)}" data-dir="1" aria-label="Move ${esc(v.account.name)} later" ${i < shown.length - 1 ? '' : 'disabled'}>→</button></div></div>`
    : renderCard(v))).join('')}
    ${reorder ? '' : `<button type="button" class="bcard-add" data-act="${filter === 'cash' ? 'acc-new-cash' : 'acc-new'}"><span>+</span>Add ${filter === 'cash' ? 'cash' : 'a card or account'}</button>`}
  </div>`}`}
  ${archived.length ? `<details class="card"><summary>Archived (${archived.length})</summary><div class="bcards" style="margin:14px 0 0">${archived.map((v) => card(v)).join('')}</div></details>` : ''}
  <div class="acc-charts">
    ${balanceSheetCard(state)}
    ${netWorthCard(state) || ''}
    <section class="card"><h2>Savings history <span class="right">${savingsChip(3, '3 months')}${savingsChip(6, '6 months')}${savingsChip(12, '1 year')}${savingsChip(120, 'All')}</span></h2>
    <div class="kv"><span>Change over selected period</span><b>${ctx.money(Math.round(savingChange / 100) * 100, { sign: true })}</b></div>
    ${lineChart(hist, (c) => ctx.money(c), { label: 'Balance over time' })}<div class="chart-legend"><span class="reconstructed">Estimated from your records</span><span>Today's balance</span></div>
    <p class="muted small">Earlier months are worked out from your records at today's rates. Point at the chart to see a month.</p></section>  </div>`;
}

// ---------- Top: all my money, and where it is ----------

const GROUP_CLS = { spending: 'g-spend', savings: 'g-save', business: 'g-biz', crypto: 'g-crypto', other: 'g-other' };

function heroHTML(state, vals, total, missing, byCur) {
  const split = moneySplit(vals, spendingIds(state, todayISO()));
  const crypto = split.groups.find((g) => g.id === 'crypto');
  const curLine = [...[...byCur.entries()].map(([c, v]) => `${formatMoney(v, c)}`), crypto ? `crypto ${formatMoney(Math.round(crypto.total / 100) * 100, state.settings.currency)}` : ''].filter(Boolean).join(' · ');
  const pct = (g) => `${Math.round(g.share * 100)}%`;
  return `<section class="card acc-hero" data-testid="acc-hero">
    <div class="ah-main">
      <div class="label">All my money</div>
      <div class="big">${ctx.bigMoney(total)}</div>
      <p class="muted small ah-cur" title="Each currency as it is, crypto at today's prices">${esc(curLine)}</p>
      ${ctx.ratesLine?.(total) || ''}
      ${missing.length ? `<p class="muted small" style="margin:10px 0 0">Not counted yet (no rate): ${missing.map((v) => esc(v.account.name)).join(', ')}.</p>` : ''}
    </div>
    <div class="ah-split">
      <div class="label">Where it is</div>
      <div class="ah-bar" role="img" aria-label="${esc(split.groups.map((g) => `${g.name} ${pct(g)}`).join(', '))}">${split.groups.filter((g) => g.share > 0).map((g) => `<i class="${GROUP_CLS[g.id]}" style="width:${(g.share * 100).toFixed(2)}%" title="${esc(g.name)} ${pct(g)}"></i>`).join('')}</div>
      <div class="ah-legend">${split.groups.map((g) => `<a class="ah-row" href="#acc-g-${g.id}"><span class="ah-dot ${GROUP_CLS[g.id]}"></span><span class="ah-name">${esc(g.name)}<small>${esc(g.hint)}</small></span><b class="${g.total < 0 ? 'expense' : ''}">${ctx.money(Math.round(g.total / 100) * 100)}</b><span class="ah-pct">${pct(g)}</span></a>`).join('')}</div>
    </div>
  </section>`;
}

// ---------- Your money by what it's for (js/layers.js) ----------

const LAYER_HINT = { spending: 'to live on', safety: 'for bad days', goals: 'for what you want', invest: 'growing', business: 'the work\'s money' };
const lei = (c) => Math.round(c / 100) * 100;

function layersHTML(state) {
  const L = moneyLayers(state, todayISO());
  const pos = L.layers.reduce((a, l) => a + Math.max(0, l.amount), 0);
  const shown = L.layers.filter((l) => l.accounts.length || l.id === 'safety' || l.id === 'goals');
  const pct = (l) => (pos > 0 ? Math.max(0, l.amount) / pos : 0);
  const note = (l) => {
    if (l.id === 'spending') return L.needed > 0 ? `About ${ctx.money(lei(L.needed))} needed until ${esc(dayLabel(L.payday))}` : '';
    if (l.id === 'safety') {
      if (L.safetyMonths == null) return 'Log a month or two of spending to see how long it lasts';
      if (L.safetyMonths <= 0) return `Nothing kept for bad days yet · ${SAFETY_MONTHS} months of spending is ${ctx.money(lei(L.safetyTarget))}`;
      const m = monthsText(L.safetyMonths);
      return `Covers ${m} month${m === '1.0' ? '' : 's'} of spending (target ${SAFETY_MONTHS})${L.safetyShort > 0 ? ` · ${ctx.money(lei(L.safetyShort))} to go` : ''}`;
    }
    if (l.id === 'goals') return L.goalsSetAside > 0 ? `Set aside for goals: ${ctx.money(lei(L.goalsSetAside))}` : 'Nothing set aside for goals yet';
    return '';
  };
  const names = (l) => l.accounts.map((a) => esc(a.name)).join(', ') || 'No account yet';
  return `<section class="card layers-card" data-testid="layers-card">
    <h2>Your money by what it's for <button type="button" class="card-link" data-act="acc-roles">What is each account for?</button></h2>
    <div class="ly-bar" role="img" aria-label="${esc(shown.map((l) => `${l.name} ${Math.round(pct(l) * 100)}%`).join(', '))}">${L.layers.filter((l) => pct(l) > 0).map((l) => `<i class="ly-${l.id}" style="width:${(pct(l) * 100).toFixed(2)}%" title="${esc(l.name)} ${Math.round(pct(l) * 100)}%"></i>`).join('')}</div>
    <div class="ly-grid">${shown.map((l) => `<div class="ly-item" data-layer="${l.id}">
      <span class="ah-dot ly-${l.id}"></span>
      <div class="ly-t"><div class="ly-head"><b>${esc(l.name)}</b><span class="ly-amt${l.amount < 0 ? ' expense' : ''}">${ctx.money(lei(l.amount))}</span></div>
      <small class="ly-acc">${esc(LAYER_HINT[l.id])} · ${names(l)}</small>${note(l) ? `<small class="ly-note">${note(l)}</small>` : ''}</div></div>`).join('')}</div>
    <div class="ly-free">
      <div><div class="label">Free to plan with</div><div class="ly-free-amt" data-testid="layers-free">${ctx.money(lei(L.free))}</div>
      <p class="muted small">What's left after spending until your next income, your safety money and your goals.</p></div>
      <details class="ly-why"><summary>Why?</summary>
        <div class="ly-parts">${L.parts.map((p) => `<div class="ly-part${p.id === 'total' ? ' first' : ''}"><span>${esc(p.label)}${p.id === 'everyday' ? `<small>about ${ctx.money(lei(p.perDay))} a day × ${p.days} day${p.days === 1 ? '' : 's'}</small>` : ''}</span><b>${p.amount < 0 ? '− ' : ''}${ctx.money(lei(Math.abs(p.amount)))}</b></div>`).join('')}
        <div class="ly-part total"><span>Free to plan with</span><b>${ctx.money(lei(L.free))}</b></div></div>
        ${L.missing.length ? `<p class="muted small">Not counted (no exchange rate yet): ${L.missing.map(esc).join(', ')}.</p>` : ''}
      </details>
    </div>
  </section>`;
}

function openRoles() {
  const { state } = ctx;
  const rows = roleRows(state, todayISO());
  const roleName = (id) => ROLES.find((r) => r.id === id)?.name || id;
  ctx.openSheet(`<h3>What is each account for? <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">Give each account's money one job. Where you haven't chosen, the app guesses. This only changes how your money is grouped: Safe to spend keeps counting the accounts marked "Safe to spend counts it" (change those with Spending money → Change on Accounts).</p>
    <p class="muted small role-legend">${ROLES.map((x) => `<b>${esc(x.name)}</b> ${esc(x.hint)}`).join(' · ')}</p>
    <form id="roles-form" class="roles-list">
      ${rows.map((r) => `<label class="role-row">
        <span class="role-t"><b>${esc(r.name)}</b><small>${r.picked ? 'Your choice' : esc(r.why)}${r.safeToSpend ? ' · <span class="role-sts">Safe to spend counts it</span>' : ''}</small></span>
        <span class="role-bal">${formatMoney(r.own, r.currency || state.settings.currency)}</span>
        <select name="${esc(r.id)}" aria-label="What ${esc(r.name)} is for">
          <option value="auto" ${r.picked ? '' : 'selected'}>Guess: ${esc(roleName(r.guess))}</option>
          ${ROLES.map((x) => `<option value="${x.id}" ${r.picked && r.role === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
        </select></label>`).join('')}
      <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>`, (sheet) => {
    sheet.querySelector('#roles-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const picks = Object.fromEntries([...sheet.querySelectorAll('select')].map((s) => [s.name, s.value]));
      const n = setRoles(ctx.state, picks);
      if (n) ctx.commit();
      ctx.closeSheet();
      ctx.toast(n ? `Saved. Free to plan with: ${ctx.money(lei(moneyLayers(ctx.state, todayISO()).free))}.` : 'Nothing changed');
    });
  });
}

// All accounts, under their group's heading with its total (your card order inside each group).
function groupedCards(state, vals, pos, renderCard) {
  const split = moneySplit(vals, spendingIds(state, todayISO()));
  const last = split.groups.at(-1)?.id;
  return split.groups.map((g) => {
    const list = [...g.accounts].sort((x, y) => pos.get(x.account.id) - pos.get(y.account.id));
    return `<section class="acc-group" id="acc-g-${g.id}" data-testid="acc-group">
      <h2 class="acc-group-h"><span class="ah-dot ${GROUP_CLS[g.id]}"></span>${esc(g.name)} <b>${ctx.money(Math.round(g.total / 100) * 100)}</b><small>${list.length} account${list.length === 1 ? '' : 's'} · ${esc(g.hint)}</small>${g.id === 'spending' ? '<button type="button" class="card-link" data-act="spend-setup">Change</button>' : ''}</h2>
      <div class="bcards">${list.map(renderCard).join('')}${g.id === last ? '<button type="button" class="bcard-add" data-act="acc-new"><span>+</span>Add a card or account</button>' : ''}</div>
    </section>`;
  }).join('') || '<div class="bcards"><button type="button" class="bcard-add" data-act="acc-new"><span>+</span>Add a card or account</button></div>';
}

// ---------- Account detail and editor ----------

function openAccount(id) {
  const { state } = ctx;
  const a = M.account(state, id);
  if (!a) return;
  const v = M.accountValues(state).find((x) => x.account.id === id);
  const recent = M.sortTx(state.tx.filter((t) => t.account === id || t.from === id || t.to === id)).slice(0, 8);
  const coins = (a.holdings || []).map((h) => {
    const val = coinValue(Number(h.qty), h.asset, state.settings.currency, state.rates);
    return `<div class="split-row"><span><b>${esc(h.asset)}</b> <span class="muted">${formatQty(Number(h.qty))}</span></span><b class="money">${val == null ? 'no price' : ctx.money(val)}</b></div>`;
  }).join('');
  const month = monthKey(todayISO());
  const mine = state.tx.filter((t) => t.date.startsWith(month));
  const inM = mine.reduce((x, t) => x + (t.type === 'income' && t.account === id ? t.amount : t.type === 'transfer' && t.to === id ? (Number.isInteger(t.toAmount) ? t.toAmount : t.amount) : 0), 0);
  const outM = mine.reduce((x, t) => x + (t.type === 'expense' && t.account === id ? t.amount : t.type === 'transfer' && t.from === id ? t.amount : 0), 0);
  const count = state.tx.filter((t) => t.account === id || t.from === id || t.to === id).length;
  ctx.openSheet(`<h3>${esc(a.name)} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <div class="acc-card-edit" title="Tap the amount to change it">${card(v, { act: 'acc-setbal', big: true })}</div>
    <div class="acc-stats">
      <div><span>In this month</span><b class="income">${formatMoney(inM, a.currency)}</b></div>
      <div><span>Out this month</span><b>${formatMoney(outM, a.currency)}</b></div>
      <div><span>Records</span><b>${count}</b></div>
    </div>
    <p class="muted small" style="margin:-4px 0 12px">${[a.bank, KIND[a.kind], a.last4 ? `•••• ${esc(a.last4)}` : null, a.currency, a.start ? `started with ${formatMoney(a.start, a.currency)}` : null].filter(Boolean).map(esc).join(' · ')}</p>
    ${coins ? `<div class="card" style="padding:6px 14px;margin-bottom:12px">${coins}</div>` : ''}
    <div class="btns" style="margin-bottom:14px">
      <button class="btn primary" id="acc-add-rec">Add record</button>
      <button class="btn" id="acc-move">Move money</button>
      <button class="btn" id="acc-count">${a.kind === 'cash' ? 'Count cash' : 'Set balance'}</button>
      <button class="btn" id="acc-recon" data-testid="acc-recon">Reconcile</button>
      <button class="btn" id="acc-edit">Edit</button>
    </div>
    ${recent.length ? `<div class="list">${recent.map((t) => ctx.txRow(t, { showDate: true })).join('')}</div>` : '<p class="muted">No records in this account yet.</p>'}`, (sheet) => {
    sheet.querySelector('#acc-add-rec').addEventListener('click', () => { ctx.closeSheet(); ctx.openTxSheet(null, { account: id, from: id }); });
    sheet.querySelector('#acc-move').addEventListener('click', () => { ctx.closeSheet(); ctx.openTransferSheet(id); });
    sheet.querySelector('#acc-count')?.addEventListener('click', () => setBalanceSheet(id));
    sheet.querySelector('#acc-recon')?.addEventListener('click', () => Reconcile.open(id));
    sheet.querySelector('#acc-edit').addEventListener('click', () => editAccount(id));
    sheet.addEventListener('click', (e) => {
      if (e.target.closest('[data-act="acc-setbal"]')) { e.stopPropagation(); setBalanceSheet(id); return; }
      const row = e.target.closest('[data-act="edit"]');
      if (row) { ctx.closeSheet(); ctx.openTxSheet(ctx.state.tx.find((t) => t.id === row.dataset.id)); }
    });
  });
}

// Type what the account really has. Cash: the difference is usually money
// spent and not logged, so it becomes a record. Other accounts: by default
// the starting balance is corrected quietly (reports stay as they are).
function setBalanceSheet(id) {
  const { state } = ctx;
  const a = M.account(state, id);
  const expected = M.accountBalances(state)[id] || 0;
  const cash = a.kind === 'cash';
  let mode = cash ? 'record' : 'start';
  ctx.openSheet(`<h3>${cash ? 'Count' : 'Balance of'} ${esc(a.name)} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <form id="cash-form" novalidate>
      <p class="muted" style="margin-top:0">The app has <b>${formatMoney(expected, a.currency)}</b>. ${cash ? 'Count what\'s really there:' : 'What is really in it now?'}</p>
      <div class="amount-input"><input id="cash-amt" type="text" inputmode="decimal" value="${centsToPlain(expected)}" aria-label="Balance now"><span class="cur">${esc(a.currency)}</span></div>
      <p class="calc-hint" id="bal-diff">&nbsp;</p>
      <div class="bal-modes" role="radiogroup" aria-label="How to fix it">
        <label class="field check"><input type="radio" name="bal-mode" value="start" ${mode === 'start' ? 'checked' : ''}><span><b>Just correct the amount</b><br><span class="muted small">Fixes the starting balance. Your records and reports stay as they are.</span></span></label>
        <label class="field check"><input type="radio" name="bal-mode" value="record" ${mode === 'record' ? 'checked' : ''}><span><b>Log the difference today</b><br><span class="muted small">As spending (money that went untracked) or income (found money).</span></span></label>
      </div>
      <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Save</button></div>
    </form>`, (sheet) => {
    const input = sheet.querySelector('#cash-amt');
    input.focus();
    input.select();
    const showDiff = () => {
      const v = evalAmount(input.value);
      const d = v == null ? 0 : v - expected;
      const el = sheet.querySelector('#bal-diff');
      el.innerHTML = !d ? '&nbsp;' : `<b class="${d > 0 ? 'income' : 'expense'}">${d > 0 ? '+' : '−'}${esc(formatMoney(Math.abs(d), a.currency))}</b> compared with now`;
    };
    input.addEventListener('input', showDiff);
    sheet.addEventListener('change', (e) => { if (e.target.name === 'bal-mode') mode = e.target.value; });
    sheet.querySelector('#cash-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const target = evalAmount(input.value);
      if (target == null) { input.focus(); return; }
      const r = M.setBalance(state, id, target, { mode, date: todayISO(), rate: a.currency === state.settings.currency ? 1 : ctx.suggestedRate(a.currency) || 1 });
      if (cash) state.meta.lastCashCheck = todayISO();
      ctx.commit();
      ctx.closeSheet();
      if (cash && !r.diff) ctx.buddy?.({ mood: 'proud', text: `${a.name} matches to the last ban. Perfect tracking! 🏆` });
      else if (cash && mode === 'record') ctx.buddy?.({ mood: r.diff < 0 ? 'thinking' : 'happy', text: r.diff < 0 ? `${formatMoney(-r.diff, a.currency)} went untracked. Logged it. Let's log cash right away this week 😉` : `Found ${formatMoney(r.diff, a.currency)}! Added it.` });
      ctx.toast(!r.diff ? 'Already right ✓' : mode === 'record' ? `Difference of ${formatMoney(Math.abs(r.diff), a.currency)} logged` : `${a.name}: ${formatMoney(target, a.currency)}`, r.diff ? 'Undo' : undefined, () => ctx.undo?.());
    });
  });
}

function editAccount(id, preset = {}) {
  const { state } = ctx;
  const existing = id ? M.account(state, id) : null;
  const a = existing ? { ...existing, holdings: (existing.holdings || []).map((h) => ({ ...h })) } : {
    id: `a-${M.uid()}`, name: preset.name || '', bank: preset.bank || '', kind: preset.kind || 'card', currency: state.settings.currency, start: 0, last4: '', color: (state.settings.accounts.length % 8) + 1, savings: false, archived: false, holdings: [], emoji: preset.emoji || (preset.kind === 'cash' ? '💵' : ''), ...preset,
  };
  const used = existing && state.tx.some((t) => t.account === id || t.from === id || t.to === id);

  const balance = existing ? M.accountBalances(state)[id] || 0 : 0;
  // What the records add up to, without the starting balance.
  let target = balance;
  let balRecord = false;
  const nowBal = () => target;
  // Switching an existing account to another currency: everything in it is
  // converted at this rate (1 new = rate old), shown and editable.
  const base = state.settings.currency;
  const rateOf = (c) => (c === base ? 1 : ctx.suggestedRate(c));
  const switching = () => existing && a.currency !== existing.currency;
  const defaultRate = () => {
    const n = rateOf(a.currency);
    const o = rateOf(existing.currency);
    return n && o ? String(Math.round((n / o) * 10000) / 10000).replace('.', ',') : '';
  };
  let convText = '';
  let targetOld = balance; // the balance in the account's current currency
  const convRate = () => Number(String(convText).replace(',', '.'));
  const recordCount = existing ? state.tx.filter((t) => t.account === id || t.from === id || t.to === id).length : 0;
  // The card shows the account in its own currency, with the MDL value under it.
  const preview = () => card({ account: a, own: target, inBase: a.currency === base ? target : convert(target, a.currency, base, state.rates) }, { act: null, big: true });
  const html = () => `<h3>${existing ? 'Edit account' : 'New account'} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <div id="acc-preview">${preview()}</div>
    <form id="acc-form" novalidate>
      <div class="row2">
        <label class="field"><span>Name</span><input id="a-name" type="text" value="${esc(a.name)}" placeholder="e.g. maib Visa, Victoriabank USD" required></label>
        <label class="field"><span>Bank or place</span><input id="a-bank" type="text" list="bank-list" value="${esc(a.bank)}" placeholder="e.g. maib"></label>
      </div>
      <datalist id="bank-list">${BANKS.map((b) => `<option value="${esc(b)}">`).join('')}</datalist>
      <div class="row2">
        <label class="field"><span>Type</span><select id="a-kind">${M.ACCOUNT_KINDS.map((k) => `<option value="${k.id}" ${a.kind === k.id ? 'selected' : ''}>${k.name}</option>`).join('')}</select></label>
        <label class="field"><span>Currency</span><select id="a-currency">${FIAT.map((c) => `<option value="${c.code}" ${a.currency === c.code ? 'selected' : ''}>${c.code} · ${esc(c.name)}</option>`).join('')}</select></label>
      </div>
      <div class="row2">
        <label class="field"><span>Card's last 4 digits (optional)</span><input id="a-last4" type="text" inputmode="numeric" maxlength="4" value="${esc(a.last4)}" placeholder="1234"></label>
        <label class="field"><span>Balance now</span><input id="a-now" type="text" inputmode="decimal" value="${centsToPlain(nowBal())}"></label>
      </div>
      ${switching() ? `<div class="cur-switch"><p class="small" style="margin:0 0 8px">${recordCount ? `Its <b>${recordCount}</b> record${recordCount === 1 ? '' : 's'} and balance` : 'Its balance'} will be converted from ${esc(existing.currency)} to ${esc(a.currency)}. What each record was worth in ${esc(base)} stays the same, so reports don't change.</p>
        <label class="fx-line">1 ${esc(a.currency)} = <input id="a-conv-rate" type="text" inputmode="decimal" value="${esc(convText)}" placeholder="?" aria-label="Rate from ${esc(a.currency)} to ${esc(existing.currency)}"> ${esc(existing.currency)}</label></div>` : ''}
      ${existing && used ? `<label class="field check"><input id="a-bal-record" type="checkbox" ${balRecord ? 'checked' : ''}><span>If I change the balance, log the difference as a record today <span class="muted small">(otherwise the starting balance is corrected and reports stay as they are)</span></span></label>` : ''}
      <div class="field"><span class="lbl">Card design</span><div class="design-picks">
        ${designGroups(a.bank).map(([bank, list]) => `<div class="dp-group"><small>${esc(bank)}</small><div class="dp-row">${list.map((d) => `<button type="button" class="dp design-${d.id}${d.light ? ' light-dp' : ''}" data-design="${d.id}" title="${esc(d.bank)} ${esc(d.name)}" aria-label="${esc(d.bank)} ${esc(d.name)}" aria-pressed="${a.cardTheme === `card:${d.id}` && !a.cardImage}"><span>${esc(d.product || d.bank)}</span></button>`).join('')}</div></div>`).join('')}
        <div class="dp-group"><small>Colors</small><div class="theme-picks">${CARD_THEMES.map((t) => `<button type="button" class="theme-pick theme-${t.id}" data-theme="${t.id}" title="${t.name}" aria-label="${t.name}" aria-pressed="${(a.cardTheme || themeOf(a).id) === t.id}"></button>`).join('')}<label class="theme-pick custom-pick" title="Your own color" aria-pressed="${a.cardTheme === 'custom'}" ${a.cardTheme === 'custom' ? `style="background:${esc(a.cardColor)}"` : ''}>+<input type="color" id="a-color" value="${esc(a.cardColor || '#2a6fd1')}" aria-label="Your own color"></label></div></div>
        <div class="dp-group"><small>A picture of my card</small><div class="photo-row">${a.cardImage ? `<img src="${esc(a.cardImage)}" alt="Your card picture">` : ''}<label class="btn">${a.cardImage ? 'Change picture' : 'Add a picture'}<input type="file" id="a-photo" accept="image/*" hidden></label>${a.cardImage ? '<button type="button" class="btn" id="a-photo-del">Remove</button>' : ''}</div>
          <p class="muted small" style="margin:6px 0 0">For the exact look: e.g. your card's picture saved from your bank's website. Not a photo showing your card number: it is saved in your data and backups.</p></div>
      </div></div>
      <div class="field"><span class="lbl">Bank logo (optional)</span><div class="logo-row">${a.logo ? `<img src="${esc(a.logo)}" alt="Logo">` : ''}<label class="btn">${a.logo ? 'Change logo' : 'Upload logo'}<input type="file" id="a-logo" accept="image/*" hidden></label>${a.logo ? '<button type="button" class="btn" id="a-logo-del">Remove</button>' : ''}</div>
        <p class="muted small" style="margin:6px 0 0">Any image, e.g. your bank's logo saved from its website. It stays in your own data.</p></div>
      <label class="field check"><input id="a-savings" type="checkbox" ${a.savings || a.kind === 'savings' ? 'checked' : ''}><span>Counts as savings (shown in Savings and the goal)</span></label>
      ${existing ? `<label class="field check"><input id="a-archived" type="checkbox" ${a.archived ? 'checked' : ''}><span>Archived (closed card or account: hidden, history kept)</span></label>` : ''}
      <div id="coins" ${a.kind === 'crypto' ? '' : 'hidden'}>
        <div class="field"><span class="lbl">Coins held</span>
          ${a.holdings.map((h, i) => `<div class="coin-row"><select data-coin="${i}" data-f="asset">${[...new Set([...CRYPTO, h.asset])].map((c) => `<option ${c === h.asset ? 'selected' : ''}>${c}</option>`).join('')}</select><input type="text" inputmode="decimal" data-coin="${i}" data-f="qty" value="${esc(h.qty)}" placeholder="0.00"><button type="button" class="icon-btn" data-coin-del="${i}" aria-label="Remove">✕</button></div>`).join('')}
          <button type="button" class="btn" id="coin-add">+ Add coin</button>
          <p class="muted small">Type what you hold. Binance accounts can fill this automatically (Settings → Binance).</p>
        </div>
      </div>
      <p class="muted small" id="acc-error" style="color:var(--expense)"></p>
      <div class="btns">
        ${existing && !used ? '<button type="button" class="btn danger" id="acc-delete">Delete</button>' : ''}
        <button type="submit" class="btn primary">${existing ? 'Save' : 'Add account'}</button>
      </div>
    </form>`;

  const read = (sheet) => {
    const v = (s) => sheet.querySelector(s);
    a.name = v('#a-name').value.trim();
    a.bank = v('#a-bank').value.trim();
    a.kind = v('#a-kind').value;
    if (a.kind === 'cash' && (!a.emoji || a.emoji === '💳')) a.emoji = '💵';
    a.currency = v('#a-currency').value;
    if (v('#a-conv-rate')) convText = v('#a-conv-rate').value;
    a.last4 = v('#a-last4').value.replace(/\D/g, '').slice(0, 4);
    const t = evalAmount(v('#a-now').value);
    if (t != null && t !== target) {
      target = t;
      targetOld = switching() && convRate() > 0 ? Math.round(t * convRate()) : t;
    }
    if (v('#a-bal-record')) balRecord = v('#a-bal-record').checked;
    a.savings = v('#a-savings').checked;
    if (v('#a-archived')) a.archived = v('#a-archived').checked;
    for (const el of sheet.querySelectorAll('[data-coin]')) {
      const h = a.holdings[Number(el.dataset.coin)];
      if (h) h[el.dataset.f] = el.dataset.f === 'qty' ? el.value.replace(',', '.') : el.value;
    }
  };

  const refreshPreview = (sheet) => { sheet.querySelector('#acc-preview').innerHTML = preview(); };
  const paint = (sheet) => {
    sheet.innerHTML = `<div class="grab"></div>${html()}`;
    sheet.querySelector('#acc-form').addEventListener('input', (e) => {
      if (e.target.id === 'a-color') {
        a.cardTheme = 'custom';
        a.cardColor = e.target.value;
        a.cardImage = null;
        const lbl = e.target.closest('.custom-pick');
        lbl.style.background = a.cardColor;
        for (const b of sheet.querySelectorAll('.theme-pick, .dp')) b.setAttribute('aria-pressed', String(b === lbl));
      }
      if (e.target.id === 'a-currency') {
        // Another currency: convert the balance at today's rate (editable).
        read(sheet);
        convText = switching() ? defaultRate() : '';
        if (existing) target = switching() && convRate() > 0 ? Math.round(targetOld / convRate()) : targetOld;
        paint(sheet);
        sheet.querySelector(convText || !switching() ? '#a-currency' : '#a-conv-rate')?.focus();
        return;
      }
      if (e.target.id === 'a-conv-rate') {
        convText = e.target.value;
        if (convRate() > 0) {
          target = Math.round(targetOld / convRate());
          sheet.querySelector('#a-now').value = centsToPlain(target);
        }
        refreshPreview(sheet);
        return;
      }
      read(sheet);
      refreshPreview(sheet);
    });
    sheet.querySelector('#a-photo').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      read(sheet);
      try { a.cardImage = await readCardPhoto(f); } catch (err) { ctx.toast(err.message); return; }
      paint(sheet);
    });
    sheet.querySelector('#a-logo').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      read(sheet);
      try { a.logo = await readLogo(f); } catch (err) { ctx.toast(err.message); return; }
      paint(sheet);
    });
    sheet.querySelector('#a-kind').addEventListener('change', (e) => {
      read(sheet);
      if (e.target.value === 'savings') a.savings = true;
      paint(sheet);
    });
    sheet.querySelector('#acc-form').addEventListener('submit', (e) => {
      e.preventDefault();
      read(sheet);
      if (!a.name) { sheet.querySelector('#acc-error').textContent = 'Give the account a name.'; sheet.querySelector('#a-name').focus(); return; }
      a.holdings = a.holdings.filter((h) => h.asset && Number(h.qty) > 0).map((h) => ({ asset: h.asset, qty: Number(h.qty) }));
      // Another currency: convert its records, start and recurring items first.
      if (switching()) {
        if (!(convRate() > 0)) { sheet.querySelector('#acc-error').textContent = `Enter the rate: 1 ${a.currency} = ? ${existing.currency}`; sheet.querySelector('#a-conv-rate')?.focus(); return; }
        M.changeAccountCurrency(ctx.state, id, a.currency, convRate());
        a.start = existing.start;
      }
      // Balance now: the starting balance that gives it, or (if asked) the
      // old start plus a record today for the difference.
      const balNow = existing ? M.accountBalances(ctx.state)[id] || 0 : 0;
      const moved = balNow - (existing ? a.start || 0 : 0);
      if (!existing || !balRecord) a.start = target - moved;
      M.touch(a);
      if (existing) Object.assign(existing, a);
      else ctx.state.settings.accounts.push(a);
      if (existing && balRecord && target !== balNow) M.setBalance(ctx.state, id, target, { mode: 'record', date: todayISO(), rate: a.currency === ctx.state.settings.currency ? 1 : ctx.suggestedRate(a.currency) || 1 });
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(existing ? 'Account saved' : `${a.name} added`);
    });
  };

  ctx.openSheet('', (sheet) => {
    sheet.addEventListener('click', (e) => {
      const dp = e.target.closest('.dp[data-design]');
      if (dp) {
        read(sheet);
        const d = BANK_CARDS.find((x) => x.id === dp.dataset.design);
        a.cardTheme = `card:${d.id}`;
        a.color = d.dot || a.color;
        if (!a.bank) a.bank = d.bank;
        if (a.cardImage) { a.cardImage = null; paint(sheet); return; }
        for (const b of sheet.querySelectorAll('.dp, .theme-pick')) b.setAttribute('aria-pressed', String(b === dp));
        refreshPreview(sheet);
        return;
      }
      const pick = e.target.closest('.theme-pick[data-theme]');
      if (pick) {
        read(sheet);
        a.cardTheme = pick.dataset.theme;
        if (a.cardImage) { a.cardImage = null; a.color = THEME_DOT[a.cardTheme] || a.color; paint(sheet); return; }
        a.color = THEME_DOT[a.cardTheme] || a.color;
        for (const b of sheet.querySelectorAll('.theme-pick, .dp')) b.setAttribute('aria-pressed', String(b === pick));
        refreshPreview(sheet);
        return;
      }
      if (e.target.closest('#a-photo-del')) { read(sheet); a.cardImage = null; paint(sheet); return; }
      if (e.target.closest('#a-logo-del')) { read(sheet); a.logo = null; paint(sheet); return; }
      if (e.target.closest('#coin-add')) { read(sheet); a.holdings.push({ asset: 'BTC', qty: '' }); paint(sheet); return; }
      const del = e.target.closest('[data-coin-del]');
      if (del) { read(sheet); a.holdings.splice(Number(del.dataset.coinDel), 1); paint(sheet); return; }
      if (e.target.closest('#acc-delete')) {
        const st = ctx.state;
        st.settings.accounts = st.settings.accounts.filter((x) => x.id !== id);
        st.deleted[id] = Date.now();
        ctx.commit();
        ctx.closeSheet();
        ctx.toast('Account deleted');
      }
    });
    paint(sheet);
    sheet.querySelector('#a-name').focus();
  });
}

export function onClick(act, el) {
  if (act === 'acc-new') {
    const preset = {};
    editAccount(null, preset);
    return true;
  }
  if (act === 'acc-new-cash') {
    editAccount(null, { kind: 'cash', name: 'Cash', bank: 'Cash', emoji: '💵' });
    return true;
  }
  if (act === 'acc-filter') {
    ctx.ui.accFilter = el.dataset.kind;
    ctx.render();
    return true;
  }
  if (act === 'acc-open') { openAccount(el.dataset.id); return true; }
  if (act === 'acc-roles') { openRoles(); return true; }
  if (act === 'acc-reorder') { ctx.ui.accReorder = !ctx.ui.accReorder; ctx.render(); return true; }
  if (act === 'acc-move') {
    const { id, dir } = el.dataset;
    if (M.moveAccountBy(ctx.state, id, Number(dir))) {
      ctx.commit();
      // Keep the focus on the same arrow, so you can press it again.
      const q = (extra) => document.querySelector(`[data-act="acc-move"][data-id="${CSS.escape(id)}"]${extra}:not(:disabled)`);
      (q(`[data-dir="${dir}"]`) || q(''))?.focus();
    }
    return true;
  }
  if (act === 'pocket-toggle') {
    const acc = el.dataset.acc;
    ctx.ui['pk_open_' + acc] = !ctx.ui['pk_open_' + acc];
    ctx.render();
    return true;
  }
  if (act === 'pocket-add') {
    const acc = el.dataset.acc;
    const outer = el.closest('[data-acc-id]') || document.querySelector('[data-acc-id="' + acc + '"]');
    const labelEl = outer && outer.querySelector('.pk-new-label');
    const amtEl   = outer && outer.querySelector('.pk-new-amt');
    const label = (labelEl && labelEl.value.trim()) || 'Pocket';
    const raw = (amtEl && amtEl.value) || '0';
    const amountCents = Math.round((parseFloat(raw.replace(',', '.')) || 0) * 100);
    const a = M.account(ctx.state, acc);
    if (!a) return true;
    if (!a.pockets) a.pockets = [];
    a.pockets.push({ id: 'pk-' + M.uid(), label, amountCents });
    M.touch(a);
    ctx.commit();
    return true;
  }
  if (act === 'pocket-del') {
    const { acc, idx } = el.dataset;
    const a = M.account(ctx.state, acc);
    if (!a || !a.pockets) return true;
    a.pockets.splice(Number(idx), 1);
    M.touch(a);
    ctx.commit();
    return true;
  }
    if (act === 'nw-range') { ctx.ui.nwRange = Number(el.dataset.n); ctx.render(); return true; }
  if (act === 'asset-add') { openAssetSheet(); return true; }
  if (act === 'asset-edit') { openAssetSheet(assetList(ctx.state).find((x) => x.id === el.dataset.id)); return true; }
  if (act === 'asset-del') {
    if (removeAsset(ctx.state, el.dataset.id)) { ctx.commit(); ctx.toast('Asset removed', 'Undo', () => ctx.undo()); }
    return true;
  }
  return false;
}

function balanceSheetCard(state) {
  const today = todayISO();
  const bs = balanceSheet(state, today);
  const pf = portfolioSummary(state, today);
  const base = bs.base;
  const fm = (v) => esc(formatMoney(v, base));
  const kindMeta = (id) => ASSET_KINDS.find((k) => k.id === id) || ASSET_KINDS.at(-1);
  const rows = bs.assets.map((a) => {
    const k = kindMeta(a.kind);
    const valText = a.inBase != null && a.currency !== base
      ? `${esc(formatMoney(a.value, a.currency))} <small class="muted">≈ ${fm(a.inBase)}</small>`
      : esc(formatMoney(a.value, a.currency || base));
    let subMeta = [k.name, a.note].filter(Boolean).join(' · ');
    let badge = '';
    let delta = a.delta ? `<small class="${a.delta > 0 ? 'income' : 'expense'}">${esc(formatMoney(a.delta, a.currency || base, { sign: true }))} vs buy</small>` : '';
    if (a.kind === 'deposit') {
      const p = depositProjection(a, today);
      if (p) {
        const parts = [p.bank || k.name, p.apr ? `${p.apr}% APR` : '', p.maturityDate ? `matures ${dayLabel(p.maturityDate)}` : '', a.note].filter(Boolean);
        subMeta = parts.join(' · ');
        if (p.netInterest > 0) delta = `<small class="income">+${esc(formatMoney(p.netInterest, a.currency || base))} net interest</small>`;
        if (p.maturingSoon) badge = ` <span class="st-chip warn" data-testid="deposit-maturing-badge">${p.daysToMaturity === 0 ? 'Matures today' : `In ${p.daysToMaturity}d`}</span>`;
        else if (p.matured) badge = ' <span class="st-chip ok">Matured</span>';
      }
    } else if (a.kind === 'investment') {
      const h = holdingMetrics(a, state);
      if (h) {
        const parts = [h.ticker, h.shares ? `${h.shares} sh` : '', h.broker, a.note].filter(Boolean);
        subMeta = parts.join(' · ') || k.name;
        const pct = h.costBasis > 0 ? `${h.totalReturn >= 0 ? '+' : ''}${(h.totalReturnPct * 100).toFixed(1)}%` : '';
        delta = h.totalReturn
          ? `<small class="${h.totalReturn >= 0 ? 'income' : 'expense'}">${esc(formatMoney(h.totalReturn, h.currency, { sign: true }))}${pct ? ` (${pct})` : ''}${h.dividends ? ` · div ${esc(formatMoney(h.dividends, h.currency))}` : ''}</small>`
          : delta;
      }
    }
    return `<div class="bs-row" data-testid="asset-row"><span class="bs-ic" aria-hidden="true">${k.emoji}</span>
      <span class="bs-t"><b>${esc(a.name)}${badge}</b><small class="muted">${esc(subMeta)}</small></span>
      <span class="bs-v"><b class="money">${valText}</b>${delta}</span>
      <span class="bs-acts"><button type="button" class="btn sm" data-act="asset-edit" data-id="${esc(a.id)}">Update</button><button type="button" class="icon-btn" data-act="asset-del" data-id="${esc(a.id)}" aria-label="Remove asset" title="Remove">🗑️</button></span></div>`;
  }).join('');
  const pfStrip = pf.hasPortfolio ? `<div class="fx-kpi-grid" style="margin-top:8px" data-testid="portfolio-strip">
    ${pf.deposits.length ? `<div class="fx-kpi"><span class="muted small">Term deposits (${pf.deposits.length})</span><b class="money">${fm(pf.depositPrincipalBase)}</b><small class="muted">${pf.weightedApr ? `${pf.weightedApr}% avg APR · ` : ''}+${fm(pf.depositExpectedNetBase)} net</small></div>` : ''}
    ${pf.investments.length ? `<div class="fx-kpi"><span class="muted small">Investments (${pf.investments.length})</span><b class="money">${fm(pf.investMarketBase)}</b><small class="${pf.investTotalReturnBase >= 0 ? 'income' : 'expense'}">${esc(formatMoney(pf.investTotalReturnBase, base, { sign: true }))} (${pf.investCostBase > 0 ? `${pf.investTotalReturnBase >= 0 ? '+' : ''}${(pf.investReturnPct * 100).toFixed(1)}%` : '0%'})</small></div>` : ''}
  </div>` : '';
  return `<section class="card bs-card" data-testid="balance-sheet-card">
    <div class="st-top"><div><h2 style="margin:0">Balance sheet &amp; portfolio</h2>
      <p class="muted small" style="margin:3px 0 0">Cash &amp; cards plus term deposits, investments, property and gear, minus loans &amp; credit cards.</p></div>
      <button type="button" class="btn sm primary" data-act="asset-add" data-testid="asset-add">+ Add asset</button></div>
    <div class="fx-kpi-grid">
      <div class="fx-kpi"><span class="muted small">Liquid money</span><b class="money">${fm(bs.liquid)}</b></div>
      <div class="fx-kpi"><span class="muted small">Assets &amp; portfolio</span><b class="money">${fm(bs.assetsTotal)}</b></div>
      <div class="fx-kpi"><span class="muted small">Debts &amp; cards</span><b class="money ${bs.liabilitiesTotal ? 'expense' : 'muted'}">${bs.liabilitiesTotal ? `−${fm(bs.liabilitiesTotal)}` : fm(0)}</b></div>
      <div class="fx-kpi"><span class="muted small">True net worth</span><b class="money ${bs.netWorth >= 0 ? 'income' : 'expense'}">${fm(bs.netWorth)}</b></div>
    </div>
    ${pfStrip}
    ${bs.assets.length ? `<div class="bs-list">${rows}</div>` : '<p class="muted small" style="margin:6px 0 0">Add a bank term deposit (with APR &amp; maturity date), ETF/stock holding, property, or car to see your complete personal balance sheet.</p>'}
  </section>`;
}

function openAssetSheet(existing = null) {
  const base = ctx.state.settings.currency || 'MDL';
  const today = todayISO();
  const cur = existing?.currency || base;
  const initKind = existing?.kind || 'deposit';
  ctx.openSheet(`<h3>${existing ? 'Update asset' : 'Add an asset or holding'} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <form id="asset-form" class="sheet-form" data-testid="asset-form">
      <label class="field"><span>Type</span><select id="as-kind" ${existing ? 'disabled' : ''}>${ASSET_KINDS.map((k) => `<option value="${k.id}" ${initKind === k.id ? 'selected' : ''}>${k.emoji} ${esc(k.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Name</span><input id="as-name" type="text" value="${esc(existing?.name || '')}" placeholder="e.g. maib 12m deposit, VWCE ETF, Apartment" required></label>
      <div class="row2">
        <label class="field"><span id="as-val-lbl">${initKind === 'deposit' ? 'Principal' : initKind === 'investment' ? 'Total market value' : 'Current value'}</span><input id="as-val" type="text" inputmode="decimal" value="${existing ? centsToPlain(existing.value) : ''}" placeholder="0" required></label>
        <label class="field"><span>Currency</span><select id="as-cur" ${existing ? 'disabled' : ''}>${FIAT.map((c) => `<option value="${c.code}" ${c.code === cur ? 'selected' : ''}>${c.code}</option>`).join('')}</select></label>
      </div>
      <div id="as-dep-box"${initKind === 'deposit' ? '' : ' hidden'}>
        <div class="row2">
          <label class="field"><span>Bank (optional)</span><input id="as-bank" type="text" value="${esc(existing?.bank || '')}" placeholder="maib, MICB, Victoriabank…"></label>
          <label class="field"><span>Interest rate (APR %)</span><input id="as-apr" type="text" inputmode="decimal" value="${existing?.apr != null ? esc(String(existing.apr)) : ''}" placeholder="e.g. 6.5"></label>
        </div>
        <div class="row2">
          <label class="field"><span>Start date</span><input id="as-start" type="date" value="${esc(existing?.startDate || existing?.acquiredAt || today)}"></label>
          <label class="field"><span>Maturity date</span><input id="as-mat" type="date" value="${esc(existing?.maturityDate || '')}"></label>
        </div>
        <div class="row2">
          <label class="field"><span>Interest tax % (optional)</span><input id="as-tax" type="text" inputmode="decimal" value="${existing?.taxPct != null ? esc(String(existing.taxPct)) : ''}" placeholder="e.g. 6"></label>
          <label class="field"><span>Compounding</span><select id="as-comp">${COMPOUNDING.map((c) => `<option value="${c.id}" ${(existing?.compounding || 'simple') === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
        </div>
        <p class="muted small" id="as-dep-prev" style="margin:0 0 6px"></p>
      </div>
      <div id="as-inv-box"${initKind === 'investment' ? '' : ' hidden'}>
        <div class="row2">
          <label class="field"><span>Ticker</span><input id="as-ticker" type="text" value="${esc(existing?.ticker || '')}" placeholder="e.g. VWCE, SPY, VOO"></label>
          <label class="field"><span>Broker (optional)</span><input id="as-broker" type="text" value="${esc(existing?.broker || '')}" placeholder="IBKR, XTB…"></label>
        </div>
        <div class="row2">
          <label class="field"><span>Shares / units</span><input id="as-shares" type="text" inputmode="decimal" value="${existing?.shares != null ? esc(String(existing.shares)) : ''}" placeholder="e.g. 12.5"></label>
          <label class="field"><span>Avg buy price / unit</span><input id="as-avg" type="text" inputmode="decimal" value="${existing?.avgCost ? centsToPlain(existing.avgCost) : ''}" placeholder="0"></label>
        </div>
        <div class="row2">
          <label class="field"><span>Current price / unit</span><input id="as-price" type="text" inputmode="decimal" value="${existing?.currentPrice ? centsToPlain(existing.currentPrice) : ''}" placeholder="0"></label>
          <label class="field"><span>Dividends received</span><input id="as-div" type="text" inputmode="decimal" value="${existing?.dividends ? centsToPlain(existing.dividends) : ''}" placeholder="0"></label>
        </div>
      </div>
      <div id="as-buy-wrap"${existing || initKind === 'deposit' || initKind === 'investment' ? ' hidden' : ''}>
        <label class="field"><span>Purchase value (optional, for gain/loss)</span><input id="as-buy" type="text" inputmode="decimal" placeholder="Same as current"></label>
      </div>
      <label class="field"><span>Note (optional)</span><input id="as-note" type="text" value="${esc(existing?.note || '')}" placeholder="Extra details"></label>
      <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary" data-testid="asset-save">${existing ? 'Save' : 'Add asset'}</button></div>
    </form>`, (sheet) => {
    const $ = (q) => sheet.querySelector(q);
    const syncKind = () => {
      const k = $('#as-kind').value;
      $('#as-dep-box').hidden = k !== 'deposit';
      $('#as-inv-box').hidden = k !== 'investment';
      $('#as-buy-wrap').hidden = !!existing || k === 'deposit' || k === 'investment';
      $('#as-val-lbl').textContent = k === 'deposit' ? 'Principal' : k === 'investment' ? 'Total market value' : 'Current value';
    };
    const updateDepPreview = () => {
      if ($('#as-kind').value !== 'deposit') return;
      const principal = evalAmount($('#as-val').value) || 0;
      const apr = parseFloat(String($('#as-apr').value).replace(',', '.')) || 0;
      const taxPct = parseFloat(String($('#as-tax').value).replace(',', '.')) || 0;
      const startDate = $('#as-start').value;
      const maturityDate = $('#as-mat').value;
      const compounding = $('#as-comp').value;
      const c = $('#as-cur').value;
      const p = depositProjection({ kind: 'deposit', value: principal, apr, taxPct, startDate, maturityDate, compounding }, today);
      $('#as-dep-prev').textContent = p && principal > 0 && apr > 0
        ? `Projected net interest: +${formatMoney(p.netInterest, c)} → payout ${formatMoney(p.maturityPayout, c)}${p.termDays ? ` (${p.termDays} days)` : ' / year'}`
        : '';
    };
    const syncInvTotal = () => {
      if ($('#as-kind').value !== 'investment') return;
      const sh = parseFloat(String($('#as-shares').value).replace(',', '.')) || 0;
      const pr = evalAmount($('#as-price').value) || 0;
      if (sh > 0 && pr > 0) $('#as-val').value = centsToPlain(Math.round(sh * pr));
    };
    $('#as-kind').addEventListener('change', () => { syncKind(); updateDepPreview(); });
    for (const id of ['#as-val', '#as-apr', '#as-tax', '#as-start', '#as-mat', '#as-comp', '#as-cur']) {
      $(id)?.addEventListener('input', updateDepPreview);
      $(id)?.addEventListener('change', updateDepPreview);
    }
    for (const id of ['#as-shares', '#as-price']) $(id)?.addEventListener('input', syncInvTotal);
    updateDepPreview();
    setTimeout(() => $(existing ? '#as-val' : '#as-name')?.focus(), 30);
    $('#asset-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const kind = existing ? existing.kind : $('#as-kind').value;
      const shares = parseFloat(String($('#as-shares')?.value || '').replace(',', '.')) || 0;
      const currentPrice = evalAmount($('#as-price')?.value || '') || 0;
      const avgCost = evalAmount($('#as-avg')?.value || '') || 0;
      const dividends = evalAmount($('#as-div')?.value || '') || 0;
      let value = evalAmount($('#as-val').value);
      if (kind === 'investment' && shares > 0 && currentPrice > 0) value = Math.round(shares * currentPrice);
      if (!(value >= 0)) { ctx.toast('Enter a valid amount'); return; }
      const structured = kind === 'deposit' ? {
        bank: $('#as-bank')?.value || '',
        apr: parseFloat(String($('#as-apr')?.value || '').replace(',', '.')),
        taxPct: parseFloat(String($('#as-tax')?.value || '').replace(',', '.')),
        startDate: $('#as-start')?.value || '',
        maturityDate: $('#as-mat')?.value || '',
        compounding: $('#as-comp')?.value || 'simple',
      } : kind === 'investment' ? {
        ticker: $('#as-ticker')?.value || '',
        broker: $('#as-broker')?.value || '',
        shares: shares > 0 ? shares : undefined,
        avgCost: avgCost > 0 ? avgCost : undefined,
        currentPrice: currentPrice > 0 ? currentPrice : undefined,
        dividends: dividends > 0 ? dividends : undefined,
      } : {};
      if (existing) {
        editAsset(ctx.state, existing.id, {
          name: $('#as-name').value.trim() || existing.name,
          note: $('#as-note').value,
          value,
          ...structured,
        }, { today });
        ctx.commit();
        ctx.closeSheet();
        ctx.toast('Asset updated', 'Undo', () => ctx.undo());
      } else {
        const buyRaw = $('#as-buy')?.value.trim();
        const purchaseValue = buyRaw ? evalAmount(buyRaw) : value;
        addAsset(ctx.state, {
          kind,
          name: $('#as-name').value,
          value,
          purchaseValue: purchaseValue > 0 ? purchaseValue : value,
          currency: $('#as-cur').value,
          note: $('#as-note').value,
          ...structured,
        }, { id: `as-${M.uid()}`, today });
        ctx.commit();
        ctx.closeSheet();
        ctx.toast('Added to balance sheet', 'Undo', () => ctx.undo());
      }
    });
  });
}

export { editAccount, openAccount, openRoles };

// Drag a card onto another to put it before (left half) or after (right half).
if (typeof document !== 'undefined') {
  let dragId = null;
  const clear = () => document.querySelectorAll('.drop-before, .drop-after, .dragging').forEach((el) => el.classList.remove('drop-before', 'drop-after', 'dragging'));
  const side = (el, e) => { const r = el.getBoundingClientRect(); return e.clientX < r.left + r.width / 2 ? 'before' : 'after'; };
  document.addEventListener('dragstart', (e) => {
    const el = e.target.closest?.('.bcards [data-drag-id]');
    if (!el) return;
    dragId = el.dataset.dragId;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
    requestAnimationFrame(() => el.classList.add('dragging'));
  });
  document.addEventListener('dragover', (e) => {
    if (!dragId) return;
    const el = e.target.closest?.('.bcards [data-drag-id]');
    if (!el || el.dataset.dragId === dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const s = side(el, e);
    if (!el.classList.contains(`drop-${s}`)) {
      document.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
      el.classList.add(`drop-${s}`);
    }
  });
  document.addEventListener('drop', (e) => {
    if (!dragId) return;
    const el = e.target.closest?.('.bcards [data-drag-id]');
    if (!el) return;
    e.preventDefault();
    const ids = [...document.querySelectorAll('.bcards:not(details .bcards) [data-drag-id]')].map((x) => x.dataset.dragId);
    const i = ids.indexOf(el.dataset.dragId);
    const before = side(el, e) === 'before' ? el.dataset.dragId : ids.slice(i + 1).find((x) => x !== dragId) || null;
    const moved = M.moveAccountTo(ctx.state, dragId, before);
    dragId = null;
    clear();
    if (moved) { ctx.commit(); ctx.toast('Card order saved'); }
  });
  document.addEventListener('dragend', () => { dragId = null; clear(); });
}

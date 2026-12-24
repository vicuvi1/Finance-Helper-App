// Plan & Subscriptions: Manage recurring subscriptions, AI tools, scheduled bills,
// and cash flow. Includes interactive What-If simulator, category breakdowns, and quick presets.

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import * as T from '../cattree.js';
import * as R from '../recurring.js';
import { dowIndex, DOW_SHORT, todayISO, dayLabel, daysBetween, addDays, monthKey, monthLabel, daysInMonth } from '../dates.js';
import { isMoneyHidden, evalAmount, formatMoney, centsToPlain } from '../money.js';
import { convert } from '../fx.js';
import { fxFee, withFee } from '../fees.js';
import { forecast } from '../forecast.js';
import { bigEvents, timeline, cycles, agenda, QUICK, quickScenario, isPayday } from '../timeline.js';
import { allowanceTable } from './brief.js';
import { stressPlan } from '../decisions.js';
import { payOn } from '../model.js';
import { scenarioStats, shortfallWindows, payCalendar, purchaseDates, forecastSpan, forecastDay, FLOOR_CHIPS, floorPick, floorAmount, applyFloor, monthlyCashflowBreakdown, accountFundingReadiness, billConcentration } from '../planmath.js';
import { forecastReview, pastLine } from '../monthcheck.js';
import { payParts, nextPaydays } from '../payplan.js';
import { planSetup, confirmSetup } from '../plansetup.js';
import * as Pay from './paysheet.js';
import { lineChart } from '../charts.js';
import { findSubscriptions, recurringFrom } from '../subs.js';
import * as SubTable from './subtable.js';
import * as Planned from './plannedui.js';
import * as Debts from './debtsui.js';
import * as Life from './lifeplan.js';
import * as BudgetAuto from '../budgetauto.js';
import * as MoneyB2 from './moneyb2.js';
import * as Repeating from './repeating.js';
import * as Budgets from './budgetkinds.js';
import * as Tips from '../tips.js';
import { calendarCard } from './calendar.js';
import { floorOf } from '../moneycal.js';
import { waterfallHTML } from '../flowcharts.js';
import { mark } from '../arrange.js';
import { odds, oddsWords } from '../outlook.js';
import * as Arrange from './arrange.js';
import { planVerdict, balanceAge, usualMiss, freshRange, planAnswers, doNow } from '../planverdict.js';

const initial = (name) => esc((String(name).match(/\p{L}|\p{N}/u) || ['•'])[0].toUpperCase());
const catOf = (id) => M.category(ctx.state, id) || { name: 'Other', emoji: '•' };
const titleOf = (r) => r.note || catOf(r.category).name;
const freq = (r) => (r.every === 'custom' ? { label: R.describe(r), short: R.describe(r).toLowerCase() } : R.FREQS.find((f) => f.id === r.every) || R.FREQS[3]);
const base = () => ctx.state.settings.currency;
const inBase = (r, cents = r.amount) => (r.currency === base() ? cents : (convert(cents, r.currency, base(), ctx.state.rates) ?? cents));
const sum = (items) => items.reduce((a, x) => a + (inBase(x.rule) || 0), 0);
const when = (date, today) => {
  const d = daysBetween(today, date);
  return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d < 0 ? `${-d} day${d === -1 ? '' : 's'} ago` : `in ${d} days`;
};
const ruleMoney = (r) => (r.type === 'income' ? formatMoney(r.amount, r.currency, { sign: true }) : formatMoney(-r.amount, r.currency));
const txId = R.recId;
const shortDay = (iso) => dayLabel(iso).replace(/^\w+, /, '');

export const PRESET_SUBS = [
  { name: 'ChatGPT Plus', amount: 2000, currency: 'USD', every: 'month', emoji: '🤖', group: 'ai', cat: 'work' },
  { name: 'Claude Pro', amount: 2000, currency: 'USD', every: 'month', emoji: '🧠', group: 'ai', cat: 'work' },
  { name: 'Cursor Pro', amount: 2000, currency: 'USD', every: 'month', emoji: '💻', group: 'ai', cat: 'work' },
  { name: 'GitHub Copilot', amount: 1000, currency: 'USD', every: 'month', emoji: '🐙', group: 'ai', cat: 'work' },
  { name: 'Midjourney', amount: 1000, currency: 'USD', every: 'month', emoji: '🎨', group: 'ai', cat: 'work' },
  { name: 'Perplexity Pro', amount: 2000, currency: 'USD', every: 'month', emoji: '🔍', group: 'ai', cat: 'work' },
  { name: 'Netflix', amount: 1199, currency: 'EUR', every: 'month', emoji: '🎬', group: 'media', cat: 'fun' },
  { name: 'Spotify Premium', amount: 999, currency: 'EUR', every: 'month', emoji: '🎵', group: 'media', cat: 'fun' },
  { name: 'YouTube Premium', amount: 1399, currency: 'USD', every: 'month', emoji: '▶️', group: 'media', cat: 'fun' },
  { name: 'Home Fiber Internet', amount: 20000, currency: 'MDL', every: 'month', emoji: '🌐', group: 'utilities', cat: 'home' },
  { name: 'Mobile Carrier', amount: 15000, currency: 'MDL', every: 'month', emoji: '📱', group: 'utilities', cat: 'home' },
  { name: 'Gym Membership', amount: 65000, currency: 'MDL', every: 'month', emoji: '🏋️', group: 'health', cat: 'care' },
  { name: 'iCloud+ Storage', amount: 299, currency: 'USD', every: 'month', emoji: '☁️', group: 'utilities', cat: 'home' },
];

export function getPresetSubs(state) {
  const custom = state?.settings?.presetPrices || {};
  return PRESET_SUBS.map((p) => {
    const c = custom[p.name];
    if (c && (Number.isInteger(c.amount) || c.currency)) {
      return {
        ...p,
        amount: Number.isInteger(c.amount) ? c.amount : p.amount,
        currency: c.currency || p.currency,
        isCustom: true,
      };
    }
    return { ...p, isCustom: false };
  });
}

export function formatPresetPrice(p) {
  if (!p) return '';
  const val = p.currency === 'MDL' ? (p.amount / 100) : centsToPlain(p.amount);
  if (p.currency === 'MDL') return `${val} MDL`;
  if (p.currency === 'EUR') return `€${val}`;
  if (p.currency === 'USD') return `$${val}`;
  return `${val} ${p.currency}`;
}

export function setPresetPrice(state, name, amountInCents, currency, now = Date.now()) {
  if (!state) return;
  if (!state.settings) state.settings = {};
  if (!state.settings.presetPrices) state.settings.presetPrices = {};
  const def = PRESET_SUBS.find((p) => p.name === name);
  const targetCur = currency || def?.currency || 'USD';
  if (def && def.amount === amountInCents && def.currency === targetCur) {
    delete state.settings.presetPrices[name];
  } else {
    state.settings.presetPrices[name] = {
      amount: amountInCents,
      currency: targetCur,
      updatedAt: now,
    };
  }
  state.settings.updatedAt = now;
}

export function resetPresetPrice(state, name = null, now = Date.now()) {
  if (state?.settings?.presetPrices) {
    if (name) {
      delete state.settings.presetPrices[name];
    } else {
      state.settings.presetPrices = {};
    }
    state.settings.updatedAt = now;
  }
}

export function getAvailableCurrencies(state) {
  const set = new Set(['USD', 'EUR', 'MDL', 'RON', 'GBP', 'CHF', 'CAD', 'UAH', 'PLN']);
  if (state?.settings?.currency) set.add(state.settings.currency);
  for (const a of state?.settings?.accounts || []) {
    if (a.currency) set.add(a.currency);
  }
  return [...set];
}

export function openEditPresetPriceSheet(name) {
  const { state } = ctx;
  const presets = getPresetSubs(state);
  const p = presets.find((x) => x.name === name) || PRESET_SUBS.find((x) => x.name === name);
  if (!p) return;
  const def = PRESET_SUBS.find((x) => x.name === name) || p;
  const curOptions = getAvailableCurrencies(state);
  if (!curOptions.includes(p.currency)) curOptions.push(p.currency);

  let cur = p.currency;
  let amtText = centsToPlain(p.amount);

  const html = () => `
    <div class="grab"></div>
    <form id="preset-price-form" novalidate>
      <h3>Edit Preset Price · ${p.emoji} ${esc(p.name)} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
      <p class="muted small" style="margin-top:-4px; margin-bottom:12px;">Customize the default price and billing currency when quick-adding this subscription.</p>
      
      <div class="amount-input">
        <input id="preset-sheet-amt" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(amtText)}" aria-label="Price">
        <span class="cur" id="preset-sheet-cur-label">${esc(cur)}</span>
      </div>

      <div class="row2" style="margin-top:12px;">
        <label class="field">
          <span>Billing Currency</span>
          <select id="preset-sheet-cur">
            ${curOptions.map((c) => `<option value="${c}" ${c === cur ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Original Default</span>
          <input type="text" disabled value="${formatPresetPrice(def)}" style="opacity:0.75; cursor:not-allowed;">
        </label>
      </div>

      <p class="lock-msg" id="preset-sheet-msg" role="alert"></p>

      <div class="btns" style="margin-top:16px;">
        ${p.isCustom ? `<button type="button" class="btn" id="preset-sheet-reset-btn" style="color:var(--c-danger, #ef4444);">↺ Reset to default</button>` : ''}
        <button type="submit" class="btn primary">Save Price</button>
      </div>
    </form>
  `;

  ctx.openSheet('', (sheet) => {
    sheet.innerHTML = html();
    const amtInput = sheet.querySelector('#preset-sheet-amt');
    amtInput?.focus();
    amtInput?.select();

    sheet.querySelector('#preset-sheet-cur')?.addEventListener('change', (e) => {
      cur = e.target.value;
      const lbl = sheet.querySelector('#preset-sheet-cur-label');
      if (lbl) lbl.textContent = cur;
    });

    sheet.querySelector('#preset-sheet-reset-btn')?.addEventListener('click', () => {
      resetPresetPrice(state, name);
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(`Reset ${p.name} back to default price`);
      ctx.render();
    });

    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = sheet.querySelector('#preset-sheet-amt')?.value;
      const amount = evalAmount(val);
      const msg = sheet.querySelector('#preset-sheet-msg');
      if (amount == null || amount < 0) {
        if (msg) msg.textContent = 'Please enter a valid price.';
        return;
      }
      setPresetPrice(state, name, amount, cur);
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(`Updated ${p.name} price to ${formatPresetPrice({ amount, currency: cur })}`);
      ctx.render();
    });
  });
}

export function getSubGroup(rule, categoryName = '') {
  const note = String(rule.note || '').toLowerCase();
  const cat = String(categoryName || '').toLowerCase();
  if (/chatgpt|claude|openai|cursor|copilot|midjourney|perplexity|anthropic|runway|elevenlabs|deepseek|hugging|mistral|suno|kling|ideogram|\bai\b|llm|gpt/i.test(note)) {
    return { id: 'ai', label: 'AI & Tools', emoji: '🤖', color: 'var(--c7)' };
  }
  if (/netflix|spotify|youtube|disney|apple tv|hbo|prime|music|steam|playstation|game|sub|tv|cinema/i.test(note) || /entertain|media|film|movie|distract|fun/i.test(cat)) {
    return { id: 'media', label: 'Media & Streaming', emoji: '🎬', color: 'var(--c5)' };
  }
  if (/internet|phone|fiber|orange|moldtelecom|moldcell|vodafone|wifi|t-mobile|mobile|telecom|server|domain|hosting|cloud|icloud|google one|aws|vps|digitalocean/i.test(note) || /utilit|bill|net|tel/i.test(cat)) {
    return { id: 'utilities', label: 'Utilities & Cloud', emoji: '⚡', color: 'var(--c1)' };
  }
  if (/rent|mortgage|apartment|house|parking|cleaning|maintenance|chirie|gaz|electric|caldura|ap[aă]|intretinere/i.test(note) || /home|house|living|locuint/i.test(cat)) {
    return { id: 'living', label: 'Housing & Living', emoji: '🏠', color: 'var(--c2)' };
  }
  if (/gym|fitness|sport|medical|doctor|supplement|spa|pool|antren|sanatate/i.test(note) || /health|care|sport/i.test(cat)) {
    return { id: 'health', label: 'Health & Fitness', emoji: '🏋️', color: 'var(--c3)' };
  }
  return { id: 'other', label: 'Other Recurring', emoji: '🔁', color: 'var(--c4)' };
}

function itemRow(it, today, { due = false } = {}) {
  const r = it.rule;
  return `<div class="tx rec-row">
    <span class="av" style="--c:${ctx.catColor(r.category)}" aria-hidden="true">${initial(catOf(r.category).name)}</span>
    <button class="t rec-open" data-act="rec-log-edit" data-id="${esc(r.id)}" data-date="${it.date}"><b>${esc(titleOf(r))}${due ? ' <span class="pill pill-out">due</span>' : ''}</b><span>${esc(dayLabel(it.date))} · ${when(it.date, today)} · ${esc(M.account(ctx.state, r.account)?.name || '')}</span></button>
    <span class="amount ${r.type === 'income' ? 'income' : ''}">${ruleMoney(r)}</span>
    ${due ? `<span class="rec-btns"><button class="btn primary sm" data-act="rec-log" data-id="${esc(r.id)}" data-date="${it.date}">${r.type === 'income' ? 'Got it' : 'Paid'}</button><button class="btn sm" data-act="rec-skip" data-id="${esc(r.id)}" data-date="${it.date}">Skip</button></span>` : ''}
  </div>`;
}

function ruleRow(r, today) {
  const dueNow = R.dueItems({ recurring: [r] }, today)[0]?.date;
  const next = R.nextDate(r, r.lastDone && r.lastDone >= today ? r.lastDone : addDays(today, -1));
  const nextLabel = r.every === 'once' ? `${dueNow ? 'due' : 'on'} ${dayLabel(r.start)} · ${when(r.start, today)}` : r.paused ? 'paused' : dueNow ? `due ${dayLabel(dueNow)}` : next ? `next ${dayLabel(next)}` : 'ended';
  return `<button class="tx" data-act="rec-edit" data-id="${esc(r.id)}">
    <span class="av" style="--c:${ctx.catColor(r.category)}" aria-hidden="true">${initial(catOf(r.category).name)}</span>
    <span class="t"><b>${esc(titleOf(r))}${r.auto ? ' <span class="pill pill-gold">auto</span>' : ''}</b><span>${r.every === 'once' ? 'Once' : esc(freq(r).label)} · ${esc(nextLabel)}</span></span>
    <span class="amount ${r.type === 'income' ? 'income' : ''} ${r.paused ? 'muted' : ''}">${ruleMoney(r)}</span>
  </button>`;
}

// Subscriptions & Bills Tab: Interactive selection, What-If simulator, and categorization
function subscriptionsTab(state, today, rules, scheduled) {
  const expenseRules = rules.filter((r) => r.type === 'expense');
  
  if (!ctx.ui.planSelection) {
    ctx.ui.planSelection = new Set();
    for (const r of expenseRules) {
      if (!r.paused) ctx.ui.planSelection.add(r.id);
    }
  }

  const activeRules = expenseRules.filter((r) => !r.paused);
  const pausedRules = expenseRules.filter((r) => r.paused);
  const selectedRules = expenseRules.filter((r) => ctx.ui.planSelection.has(r.id) && !r.paused);
  const unselectedRules = activeRules.filter((r) => !ctx.ui.planSelection.has(r.id));

  const monthlySelected = selectedRules.reduce((sum, r) => sum + (inBase(r, R.perMonth(r)) || 0), 0);
  const annualSelected = monthlySelected * 12;
  const simSavedMonthly = unselectedRules.reduce((sum, r) => sum + (inBase(r, R.perMonth(r)) || 0), 0);
  const simSavedAnnual = simSavedMonthly * 12;

  // Next renewal
  let nextRenewal = null;
  for (const r of activeRules) {
    const next = R.nextDate(r, r.lastDone && r.lastDone >= today ? r.lastDone : addDays(today, -1));
    if (next && (!nextRenewal || next < nextRenewal.date)) {
      nextRenewal = { rule: r, date: next };
    }
  }

  // Category distribution among selected rules
  const groupTotals = new Map();
  for (const r of selectedRules) {
    const grp = getSubGroup(r, catOf(r.category).name);
    const m = inBase(r, R.perMonth(r)) || 0;
    const cur = groupTotals.get(grp.id) || { grp, amount: 0 };
    cur.amount += m;
    groupTotals.set(grp.id, cur);
  }
  const groupList = [...groupTotals.values()].filter((g) => g.amount > 0).sort((a, b) => b.amount - a.amount);
  const totalGroupAmount = groupList.reduce((sum, g) => sum + g.amount, 0) || 1;

  // Group filter
  const filter = ctx.ui.planGroupFilter || 'all';
  let filtered = expenseRules;
  if (filter === 'paused') {
    filtered = pausedRules;
  } else if (filter !== 'all') {
    filtered = expenseRules.filter((r) => getSubGroup(r, catOf(r.category).name).id === filter);
  }

  const aiCount = expenseRules.filter((r) => getSubGroup(r, catOf(r.category).name).id === 'ai').length;
  const mediaCount = expenseRules.filter((r) => getSubGroup(r, catOf(r.category).name).id === 'media').length;
  const utilCount = expenseRules.filter((r) => getSubGroup(r, catOf(r.category).name).id === 'utilities').length;
  const livingCount = expenseRules.filter((r) => getSubGroup(r, catOf(r.category).name).id === 'living').length;

  return `
    <p class="plan-intro muted">What if you cancelled some? Untick a bill to see what you'd keep a month and a year. Nothing changes until you press Pause.${ctx.ui.showPresets || expenseRules.length === 0 ? '' : ' <button type="button" class="linkish" data-act="plan-toggle-presets">Add a popular subscription</button>'}</p>
    <div class="sub-kpi-grid">
      <div class="sub-kpi-card">
        <span class="k">A month (ticked)</span>
        <b class="v">${ctx.money(monthlySelected)}</b>
        <span class="sub-sub">${selectedRules.length} of ${activeRules.length} active items selected</span>
      </div>
      <div class="sub-kpi-card">
        <span class="k">A year</span>
        <b class="v">${ctx.money(annualSelected)}</b>
        <span class="sub-sub">${ctx.money(Math.round(annualSelected / 365))} a day</span>
      </div>
      <div class="sub-kpi-card">
        <span class="k">Active</span>
        <b class="v">${activeRules.length}</b>
        <span class="sub-sub">${pausedRules.length} paused</span>
      </div>
      <div class="sub-kpi-card">
        <span class="k">Next payment</span>
        <b class="v" style="font-size:18px">${nextRenewal ? esc(titleOf(nextRenewal.rule)) : 'None'}</b>
        <span class="sub-sub">${nextRenewal ? `${dayLabel(nextRenewal.date)} (${when(nextRenewal.date, today)})` : 'All caught up'}</span>
      </div>
    </div>

    <!-- What-If Simulator Alert -->
    ${unselectedRules.length ? `
      <div class="sub-sim-banner">
        <div class="sub-sim-info">
          <span class="sub-sim-icon">💡</span>
          <div>
            <b>What-If Simulator: ${unselectedRules.length} subscription${unselectedRules.length === 1 ? '' : 's'} unselected</b>
            <div class="sub-sim-sub">You would save <b class="income">${ctx.money(simSavedMonthly)}/mo</b> (<b class="income">${ctx.money(simSavedAnnual)}/year</b>) if you pause or cancel these.</div>
          </div>
        </div>
        <div class="sub-sim-btns">
          <button class="btn sm primary" data-act="plan-apply-pause">Apply: Pause in App</button>
          <button class="btn sm" data-act="plan-select-all">Reset (Select all)</button>
        </div>
      </div>
    ` : ''}

    <!-- Category Distribution Bar -->
    ${groupList.length ? `
      <div class="sub-dist-card">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h3 style="margin:0; font-size:14px; font-weight:600;">Spending by Category</h3>
          <span class="muted small">${ctx.money(monthlySelected)} total</span>
        </div>
        <div class="sub-dist-bar">
          ${groupList.map((g) => `<i style="width:${((g.amount / totalGroupAmount) * 100).toFixed(1)}%; background:${g.grp.color};" title="${esc(g.grp.label)}: ${Math.round((g.amount / totalGroupAmount) * 100)}%"></i>`).join('')}
        </div>
        <div class="sub-dist-legend">
          ${groupList.map((g) => `<span><i style="width:8px;height:8px;border-radius:50%;background:${g.grp.color};display:inline-block;"></i>${g.grp.emoji} ${esc(g.grp.label)}: <b>${Math.round((g.amount / totalGroupAmount) * 100)}%</b> (${ctx.money(g.amount)}/mo)</span>`).join('')}
        </div>
      </div>
    ` : ''}

    <!-- Quick Presets Drawer -->
    ${ctx.ui.showPresets || expenseRules.length === 0 ? `
      <div class="sub-presets-card">
        <div class="sub-presets-header">
          <div>
            <h3 style="margin:0; font-size:14px; font-weight:600; display:flex; align-items:center; gap:6px;">
              <span>⚡ Quick Add Subscriptions &amp; AI Presets</span>
              ${Object.keys(state.settings?.presetPrices || {}).length ? `<span class="pill pill-gold" style="font-size:10px; padding:1px 6px;">Custom prices active</span>` : ''}
            </h3>
            <span class="muted small">${ctx.ui.editingPresets ? 'Change amounts or currencies below — saves automatically' : 'Tap chip to add subscription, or edit prices to match your real billing'}</span>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            <button class="btn sm ${ctx.ui.editingPresets ? 'primary' : ''}" data-act="plan-toggle-edit-presets" title="${ctx.ui.editingPresets ? 'Exit preset editor' : 'Customize prices and currencies for all presets'}">
              ${ctx.ui.editingPresets ? '✓ Done editing' : '✏️ Edit prices'}
            </button>
            ${Object.keys(state.settings?.presetPrices || {}).length ? `<button class="card-link" data-act="plan-reset-presets" title="Reset all custom prices back to original defaults" style="color:var(--c-danger, #ef4444); font-size:12px;">↺ Reset all</button>` : ''}
            <button class="card-link" data-act="plan-toggle-presets">Hide</button>
          </div>
        </div>

        ${ctx.ui.editingPresets ? `
          <div class="sub-presets-edit-banner">
            <span style="font-size:12.5px;">💡 <b>Preset Price Editor:</b> Type your custom monthly price or select billing currency. Changes save instantly.</span>
          </div>
          <div class="sub-presets-edit-grid">
            ${getPresetSubs(state).map((p) => {
              const curOptions = getAvailableCurrencies(state);
              if (!curOptions.includes(p.currency)) curOptions.push(p.currency);
              const def = PRESET_SUBS.find((x) => x.name === p.name);
              return `
                <div class="sub-preset-edit-item ${p.isCustom ? 'is-custom' : ''}">
                  <div class="sub-preset-edit-header">
                    <span class="sub-preset-edit-emoji">${p.emoji}</span>
                    <b class="sub-preset-edit-name" title="${esc(p.name)}">${esc(p.name)}</b>
                    ${p.isCustom ? `<button class="card-link sub-preset-reset-one" data-act="plan-reset-one" data-name="${esc(p.name)}" title="Reset to default (${formatPresetPrice(def)})">↺ Default</button>` : ''}
                  </div>
                  <div class="sub-preset-edit-inputs">
                    <div class="sub-preset-amt-wrap">
                      <input type="text" inputmode="decimal" class="preset-input-amt" data-name="${esc(p.name)}" value="${esc(centsToPlain(p.amount))}" placeholder="0.00" aria-label="Price for ${esc(p.name)}">
                    </div>
                    <select class="preset-input-cur" data-name="${esc(p.name)}" aria-label="Currency for ${esc(p.name)}">
                      ${curOptions.map((c) => `<option value="${c}" ${c === p.currency ? 'selected' : ''}>${c}</option>`).join('')}
                    </select>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="sub-presets-grid">
            ${getPresetSubs(state).map((p) => `
              <div class="sub-preset-chip ${p.isCustom ? 'custom-priced' : ''}">
                <button class="sub-preset-btn" data-act="plan-use-preset" data-name="${esc(p.name)}" title="Add ${esc(p.name)} (${formatPresetPrice(p)})">
                  <span>${p.emoji}</span>
                  <b>${esc(p.name)}</b>
                  <span class="badge-price">${formatPresetPrice(p)}</span>
                </button>
                <button class="sub-preset-quick-edit" data-act="plan-edit-price-one" data-name="${esc(p.name)}" title="Edit price for ${esc(p.name)}" aria-label="Edit price for ${esc(p.name)}">✏️</button>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    ` : ''}

    <!-- Toolbar: Filter and Batch Actions -->
    <div class="sub-toolbar">
      <div class="chips" style="margin:0;">
        <button class="chip" data-act="plan-filter-group" data-group="all" aria-pressed="${filter === 'all'}">All (${expenseRules.length})</button>
        ${aiCount ? `<button class="chip" data-act="plan-filter-group" data-group="ai" aria-pressed="${filter === 'ai'}">🤖 AI (${aiCount})</button>` : ''}
        ${mediaCount ? `<button class="chip" data-act="plan-filter-group" data-group="media" aria-pressed="${filter === 'media'}">🎬 Media (${mediaCount})</button>` : ''}
        ${utilCount ? `<button class="chip" data-act="plan-filter-group" data-group="utilities" aria-pressed="${filter === 'utilities'}">⚡ Utilities (${utilCount})</button>` : ''}
        ${livingCount ? `<button class="chip" data-act="plan-filter-group" data-group="living" aria-pressed="${filter === 'living'}">🏠 Living (${livingCount})</button>` : ''}
        ${pausedRules.length ? `<button class="chip" data-act="plan-filter-group" data-group="paused" aria-pressed="${filter === 'paused'}">⏸️ Paused (${pausedRules.length})</button>` : ''}
      </div>
      <div class="sub-batch-actions">
        <button class="card-link" data-act="plan-select-all">Select all</button>
        <button class="card-link" data-act="plan-deselect-all">Deselect all</button>
        ${aiCount ? `<button class="card-link" data-act="plan-select-ai">Only AI</button>` : ''}
      </div>
    </div>

    <!-- Subscriptions List -->
    ${filtered.length ? `
      <div class="sub-list">
        ${filtered.map((r) => {
          const isSelected = ctx.ui.planSelection.has(r.id) && !r.paused;
          const grp = getSubGroup(r, catOf(r.category).name);
          const nextDate = R.nextDate(r, r.lastDone && r.lastDone >= today ? r.lastDone : addDays(today, -1));
          const dueNow = R.dueItems({ recurring: [r] }, today)[0]?.date;
          const nextLabel = r.paused ? 'paused' : dueNow ? `due ${dayLabel(dueNow)}` : nextDate ? `next ${dayLabel(nextDate)} (${when(nextDate, today)})` : 'ended';
          const monthlyInBase = inBase(r, R.perMonth(r));
          return `
            <div class="sub-item-card ${isSelected ? '' : 'unselected'} ${r.paused ? 'paused' : ''}">
              <input type="checkbox" class="sub-checkbox" data-act="plan-toggle-select" data-id="${esc(r.id)}" ${isSelected ? 'checked' : ''} aria-label="Toggle ${esc(titleOf(r))} in simulation">
              <div class="sub-icon" style="color:${grp.color}">${grp.emoji}</div>
              <div class="sub-meta">
                <div class="sub-meta-title">
                  <span>${esc(titleOf(r))}</span>
                  <span class="sub-tag" style="color:${grp.color}; background:color-mix(in srgb, ${grp.color} 14%, transparent)">${grp.label}</span>
                  ${r.auto ? '<span class="pill pill-gold">auto</span>' : ''}
                  ${r.paused ? '<span class="pill pill-out">paused</span>' : ''}
                </div>
                <div class="sub-meta-details">
                  <span>${esc(freq(r).label)}</span> ·
                  <span>${esc(nextLabel)}</span> ·
                  <span>${esc(M.account(state, r.account)?.name || '')}</span>
                </div>
              </div>
              <div class="sub-price-col" data-act="rec-edit" data-id="${esc(r.id)}" title="Click to edit subscription price & details" style="cursor:pointer;">
                <div class="sub-price-primary">${formatMoney(r.amount, r.currency)} <span class="sub-price-pencil" style="font-size:11px; opacity:0.6; margin-left:2px;" title="Edit price">✏️</span></div>
                ${r.currency !== base() ? `<div class="sub-price-secondary">~${ctx.money(monthlyInBase)}/mo</div>` : ''}
              </div>
              <div class="sub-actions-col">
                <button class="icon-btn" data-act="plan-toggle-pause" data-id="${esc(r.id)}" title="${r.paused ? 'Resume subscription' : 'Pause subscription'}" aria-label="${r.paused ? 'Resume' : 'Pause'}">${r.paused ? '▶️' : '⏸️'}</button>
                <button class="icon-btn" data-act="rec-edit" data-id="${esc(r.id)}" title="Edit subscription" aria-label="Edit">✏️</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    ` : `
      <section class="card">${Tips.EMPTY.subscriptions()}</section>
    `}

    <!-- Scheduled One-Time Bills (if any) -->
    ${scheduled.length ? `
      <section class="card" style="margin-top:18px;">
        <h2>Scheduled one-time payments <span class="right muted">${scheduled.length}</span></h2>
        <div class="list">${scheduled.map((r) => ruleRow(r, today)).join('')}</div>
      </section>
    ` : ''}
  `;
}

// Payment Timeline Tab
function calendarTab(state, today, due, up, sugg) {
  return `
    ${due.length ? `
      <section class="card">
        <h2>Due now <span class="right muted">${due.length}</span></h2>
      ${due.length > 1 ? `<div class="plan-due-all" data-testid="plan-due-all"><button class="btn sm primary" data-act="plan-due-all" data-kind="log">Mark all ${due.length} as done</button><button class="btn sm" data-act="plan-due-all" data-kind="skip">Skip all</button></div>` : ''}
        <div class="list">${due.map((x) => itemRow(x, today, { due: true })).join('')}</div>
        <p class="muted small" style="margin-bottom:0">"Paid" logs the planned amount on its date. Tap the name to change the amount first.</p>
      </section>
    ` : ''}

    <section class="card">
      <h2>Coming up · 30 days</h2>
      ${up.length ? `<div class="list">${up.map((x) => itemRow(x, today)).join('')}</div>` : '<p class="muted" style="margin:0">Nothing planned in the next 30 days.</p>'}
    </section>

    ${sugg.length ? `
      <section class="card">
        <h2>Looks regular <button class="btn sm right" data-act="regular-open">Confirm all</button></h2>
        <p class="muted small" style="margin-top:0">These show up every month in your log.</p>
        <div class="list">${sugg.map((s) => `<div class="tx rec-row"><span class="av" style="--c:${ctx.catColor(s.tx.category)}" aria-hidden="true">${initial(catOf(s.tx.category).name)}</span>
          <span class="t"><b>${esc(s.tx.note)}</b><span>${s.months} of the last 4 months · ${formatMoney(s.tx.amount, s.tx.currency || base())}</span></span>
          <button class="btn sm" data-act="rec-from" data-id="${esc(s.tx.id)}">Make recurring</button></div>`).join('')}</div>
      </section>
    ` : ''}
  `;
}

// Cash-Flow Forecast: Next 90 days (js/timeline.js, js/planmath.js, js/planverdict.js).
const lei = (c) => Math.round(c / 100) * 100;
const compactM = (c) => formatMoney(lei(c), base(), { compact: true });
const fmtChart = (c, o) => ctx.money(c, o);
// What-ifs the owner switched on (device-only, this screen).
const whatIfs = () => (ctx.ui.planWhatIf ||= new Set());

// One forecast for the page: the timeline, its widened range for old balances, cycles and the floor.
function planData(state, today) {
  const days = ctx.ui.fcDays || 90;
  const floor = floorAmount(state, today);
  const raw = timeline(state, today, { days, keep: floor });
  const t = freshRange(raw, balanceAge(state, today)?.days, usualMiss(state, today));
  const cyc = cycles(t, { max: 6, floor });
  return { days, floor, t, cyc };
}

// Three answers on top instead of three bare numbers.
function answersHTML(d, today) {
  const a = planAnswers(d.t, { floor: d.floor, today });
  if (!a?.length) return '';
  const tone = (x) => (x.id === 'low' && x.value < d.floor ? 'bad' : x.id === 'low' && x.value < d.floor + d.t.daily * 7 ? 'warn' : '');
  return `<div class="plan-answers" data-testid="plan-answers">${a.map((x) => `<button type="button" class="pa ${tone(x)}" data-act="plan-why" data-id="${esc(x.id)}" data-testid="plan-answer-${esc(x.id)}" title="How this is worked out">
    <span class="pa-k">${x.id==='perDay'?'Plan average per day':esc(x.title)} <i class="pa-how" aria-hidden="true">How?</i></span><b class="pa-v">${ctx.money(lei(x.value))}</b>${x.sub ? `<span class="pa-s">${esc(x.sub)}</span>` : ''}</button>`).join('')}</div>`;
}

// "How?" on one of the three figures: the sum behind it, line by line (the same numbers the
// figure is made from: js/timeline.js cycles, js/planverdict.js planAnswers).
function openWhySheet(id) {
  const today = todayISO();
  const d = planData(ctx.state, today);
  const a = planAnswers(d.t, { floor: d.floor, today }).find((x) => x.id === id);
  const c0 = d.cyc[0];
  if (!a || !c0) return;
  const t = d.t;
  const m = (c) => ctx.money(id === 'perDay' ? Math.abs(c) : lei(Math.abs(c)));
  const rows = [];
  const add = (label, value, { sign = '', cls = '', note = '' } = {}) => rows.push(`<div class="why-row ${cls}"><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span><b>${sign}${m(value)}</b></div>`);
  let lead = '';
  if (id === 'perDay') {
    lead = `What you can spend each day from today to ${shortDay(a.date)} without touching what is already spoken for.`;
    add('Spending money today', c0.start);
    if (c0.income) add('Comes in before then', c0.income, { sign: '+', cls: 'in' });
    if (c0.bills) add('Bills and payments before then', c0.bills, { sign: '−', cls: 'out' });
    if (c0.saved) add('Moves to savings', c0.saved, { sign: '−', cls: 'out' });
    if (d.floor > 0) add('Your floor: what you always keep', d.floor, { sign: '−', cls: 'out' });
    const pool = c0.start + c0.income - c0.bills - c0.saved - Math.max(0, d.floor);
    add('Left to spend', Math.max(0, pool), { cls: 'sum' });
    add(`Over ${c0.days} day${c0.days === 1 ? '' : 's'}`, a.value, { cls: 'end', note: 'rounded down to whole lei, so it never promises too much' });
  } else if (id === 'low') {
    const upTo = t.events.filter((e) => e.date <= t.low.date);
    const inc = upTo.filter((e) => e.amount > 0).reduce((x, e) => x + e.amount, 0);
    const sav = upTo.filter((e) => e.kind === 'save').reduce((x, e) => x - e.amount, 0);
    const bills = upTo.filter((e) => e.amount < 0 && e.kind !== 'save').reduce((x, e) => x - e.amount, 0);
    const days = daysBetween(today, t.low.date);
    lead = `The day your spending money is at its lowest in the next ${d.days} days${a.sub ? `: ${a.sub}` : ''}.`;
    add('Spending money today', t.start);
    if (inc) add('Comes in until then', inc, { sign: '+', cls: 'in' });
    if (bills) add('Bills and payments until then', bills, { sign: '−', cls: 'out' });
    if (sav) add('Moves to savings', sav, { sign: '−', cls: 'out' });
    const every = t.start + inc - bills - sav - t.low.value;
    if (every) add('Everyday spending', every, { sign: every > 0 ? '−' : '+', cls: 'out', note: `${days} day${days === 1 ? '' : 's'}, about ${m(t.daily)} a day` });
    add(`On ${shortDay(t.low.date)}`, t.low.value, { cls: `end${t.low.value < d.floor ? ' bad' : ''}`, sign: t.low.value < 0 ? '−' : '', note: d.floor > 0 ? `your floor is ${m(d.floor)}` : '' });
  } else {
    const day = t.events.filter((e) => e.date === a.date);
    const inc = day.filter((e) => e.amount > 0).reduce((x, e) => x + e.amount, 0);
    const sav = day.filter((e) => e.kind === 'save').reduce((x, e) => x - e.amount, 0);
    const bills = day.filter((e) => e.amount < 0 && e.kind !== 'save').reduce((x, e) => x - e.amount, 0);
    lead = `What is yours to use on ${shortDay(a.date)}, once that day's bills and savings move are taken off.`;
    add(`Spending money the evening before`, c0.end, { sign: c0.end < 0 ? '−' : '' });
    if (inc) add('Comes in that day', inc, { sign: '+', cls: 'in' });
    if (bills) add('Bills that day', bills, { sign: '−', cls: 'out' });
    if (sav) add('Moves to savings', sav, { sign: '−', cls: 'out' });
    add('Free that day', a.value, { cls: 'end', sign: a.value < 0 ? '−' : '' });
  }
  ctx.openSheet(`<h3>${esc(a.title)} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">${esc(lead)}</p>
    <div class="why-rows" data-testid="plan-why">${rows.join('')}</div>
    ${id==='perDay'?allowanceTable(today,c0):''}
    <p class="muted small">Bills and income are your regular payments on their dates. Everyday spending is an estimate from your last 90 days.</p>
    <div class="btns" style="margin-top:12px"><button type="button" class="btn primary" data-close>Got it</button></div>`);
}

// "Set up your plan": the five answers the forecast depends on (js/plansetup.js), each with what
// the app uses now and one button to change it. Open until all five are set; then one small bar.
function setupCardHTML(d, today) {
  const s = planSetup(ctx.state, today, { fmt: (c) => ctx.money(lei(c)) });
  if (!s.total) return '';
  const open = ctx.ui.planSetupOpen ?? (!s.complete && !matchMedia('(max-width:719px)').matches);
  const next = s.steps.find((x) => !x.done)?.id;
  const head = s.complete
    ? `<div class="pset-head"><div><b>Your plan settings</b> <span class="muted small">All ${s.total} set. Change any of them here.</span></div><button class="btn sm" data-act="plan-setup-toggle" data-testid="plan-setup-toggle">${open ? 'Hide' : 'Show'}</button></div>`
    : `<div class="pset-head"><div><b>Set up your plan</b> <span class="muted small">${s.done} of ${s.total} done</span>
        <p class="muted small pset-intro">The plan is only as good as these five answers. Until they're set, the numbers on this page are partly guesses. You can change any of them later here.</p></div>
        <button class="btn sm" data-act="plan-setup-toggle" data-testid="plan-setup-toggle">${open ? 'Hide' : 'Show'}</button></div>
      <div class="pset-bar" aria-hidden="true"><span style="width:${Math.round((s.done / s.total) * 100)}%"></span></div>`;
  if (!open) return `<section class="card plan-setup${s.complete ? ' complete' : ''}" data-testid="plan-setup">${head}</section>`;
  const parts = payParts(ctx.state, today);
  const amt = (p) => formatMoney(p.amount, p.currency || base(), { compact: p.amount >= 100000000 });
  const acts = (x) => {
    const b = (label, attrs, primary = false) => `<button class="btn sm${primary ? ' primary' : ''}" ${attrs}>${label}</button>`;
    const main = x.id === next;
    switch (x.id) {
      case 'balances': return b(x.done ? 'Compare again' : 'Compare now', 'data-act="tocheck-open" data-group="balances"', main);
      case 'spend': return `${x.done ? '' : b('Looks right', 'data-act="plan-setup-ok" data-id="spend"', main)}${b(x.done ? 'Change' : 'Choose', 'data-act="spend-setup"')}`;
      case 'pay': return b(parts.length ? 'Change' : 'Set your pay', 'data-act="pay-open" data-testid="plan-pay-open"', main);
      case 'savings': return ctx.state.settings.pay?.on ? '' : `${x.done ? '' : b('Looks right', 'data-act="plan-setup-ok" data-id="savings"', main)}${b('Change', 'data-act="jars-pct"')}`;
      default: return '';
    }
  };
  const extra = (x) => {
    if (x.id === 'floor') return floorChipsHTML(d);
    if (x.id === 'pay') {
      const np = nextPaydays(ctx.state, today, 3);
      return np.length ? `<span class="muted small">Next: ${np.map((y) => `<button type="button" class="link-btn" data-act="pay-one" data-rule="${esc(y.rule)}" data-slot="${esc(y.slot)}" title="Change this payday only">${esc(shortDay(y.date))} ${esc(amt(y))}</button>`).join(' · ')}</span>` : '';
    }
    return '';
  };
  return `<section class="card plan-setup${s.complete ? ' complete' : ''}" data-testid="plan-setup">${head}
    <ol class="pset-steps">${s.steps.map((x) => `<li class="pset-step${x.done ? ' done' : ''}${x.id === next ? ' next' : ''}" data-testid="${x.id === 'pay' ? 'plan-pay' : `plan-setup-${x.id}`}">
      <span class="pset-n" aria-label="${x.done ? 'Done' : `Step ${x.n}`}">${x.done ? '✓' : x.n}</span>
      <div class="pset-t"><b>${esc(x.title)}</b><span class="pset-now">${esc(x.now)}</span><span class="muted small">${esc(x.why)}</span>${extra(x)}</div>
      <div class="pset-acts">${acts(x)}</div>
    </li>`).join('')}</ol>
  </section>`;
}

// "Do now": up to 3 decisions with one button each ("Set your pay" lives in the setup card).
function doNowHTML(d, today) {
  const list = doNow(d.t, { floor: d.floor, today, cycles: d.cyc, fmt: (c) => ctx.money(lei(c)) }).filter((x) => x.act !== 'regular');
  if (!list.length) return '';
  const btn = (x) => (x.act === 'regular' ? '<button class="btn sm primary" data-act="pay-open">Set your pay</button>'
    : x.act === 'move' ? `<button class="btn sm" data-act="plan-move" data-amount="${x.amount || 0}">Move money</button>`
      : x.act === 'save' && x.date <= today ? `<button class="btn sm" data-act="step-save" data-amount="${x.amount || 0}">Move now</button>`
      : x.act === 'bills' ? '<button class="btn sm" data-act="plan-tab" data-tab="subtable">See bills</button>' : '');
  return `<section class="card plan-donow" data-testid="plan-donow"><h2>Do now</h2>
    ${list.map((x) => `<div class="dn-row dn-${esc(x.id)}"><span>${esc(x.text)}</span>${btn(x)}</div>`).join('')}</section>`;
}

// ---------- One planned payment: quick actions, drag to another day ----------

const itemMenuBtn = (rule, slot, on, label) => `<button type="button" class="pm-btn" data-act="plan-item-menu" data-rule="${esc(rule)}" data-slot="${esc(slot)}" data-on="${esc(on)}" aria-haspopup="menu" aria-label="Actions for ${esc(label)}" title="Actions">⋯</button>`;

function closeItemMenu() { document.querySelector('.pm-menu')?.remove(); }

function openItemMenu(btn) {
  closeItemMenu();
  const { rule: ruleId, slot, on } = btn.dataset;
  const rule = findRule(ruleId);
  if (!rule) return;
  const today = todayISO();
  const isIncome = rule.type === 'income';
  const row = (act, text, extra = '') => `<button type="button" role="menuitem" data-act="${act}" data-rule="${esc(ruleId)}" data-slot="${esc(slot)}" data-on="${esc(on)}"${extra}>${text}</button>`;
  const menu = document.createElement('div');
  menu.className = 'pm-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `<b>${esc(titleOf(rule))} · ${esc(shortDay(on))}</b>
    ${on <= today ? `<button type="button" role="menuitem" data-act="rec-log" data-id="${esc(ruleId)}" data-date="${esc(slot)}">${isIncome ? 'Got it: log it now' : 'Paid: log it now'}</button>` : ''}
    ${row('plan-item-move', 'Move to the next day', ' data-days="1"')}
    ${row('plan-item-move', 'Move a week later', ' data-days="7"')}
    ${row('pay-one', 'Another day or amount…')}
    ${row('plan-item-skip', 'Skip this one')}
    ${row('rec-edit', `Change every ${isIncome ? 'payday' : 'time'}…`, ` data-id="${esc(ruleId)}"`)}`;
  document.body.appendChild(menu);
  const r = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w))}px`;
  menu.style.top = `${r.bottom + h + 8 > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  menu.querySelector('button')?.focus();
  setTimeout(() => {
    const off = (e) => { if (e.type === 'keydown' && e.key !== 'Escape') return; if (e.type !== 'keydown' && menu.contains(e.target) && !e.target.closest('button')) return; closeItemMenu(); document.removeEventListener('click', off, true); document.removeEventListener('keydown', off, true); };
    document.addEventListener('click', off, true);
    document.addEventListener('keydown', off, true);
  }, 0);
}

// One date of a rule moves to another day (the amount it had stays). → true when it moved.
function moveOne(ruleId, slot, to) {
  const { state } = ctx;
  const i = (state.recurring || []).findIndex((r) => r.id === ruleId);
  if (i < 0 || !to || to < todayISO()) { if (i >= 0) ctx.toast('Pick today or a later day.'); return false; }
  const rule = state.recurring[i];
  const e = R.effective(rule, slot) || { on: slot, amount: rule.amount };
  if (e.on === to) return false;
  state.recurring[i] = R.withOverride(rule, slot, R.cleanOverride(rule, slot, { on: to, amount: e.amount }));
  ctx.commit();
  ctx.toast(`${titleOf(rule)} moved to ${shortDay(to)} (this one only)`, 'Undo', () => ctx.undo());
  return true;
}

function skipOne(ruleId, slot) {
  const { state } = ctx;
  const i = (state.recurring || []).findIndex((r) => r.id === ruleId);
  if (i < 0) return;
  const rule = state.recurring[i];
  state.recurring[i] = R.withOverride(rule, slot, { skip: true });
  ctx.commit();
  ctx.toast(`${titleOf(rule)} on ${shortDay(slot)} skipped`, 'Undo', () => ctx.undo());
}

// Everything that is due, in one go: logged (or skipped) with one Undo for all of it.
function dueMany(kind) {
  const { state } = ctx;
  const items = R.dueItems(state, todayISO());
  let done = 0;
  let left = 0;
  for (const it of items) {
    const rule = it.rule;
    if (kind === 'log') {
      const id = txId(rule, it.date);
      if (!state.tx.some((t) => t.id === id)) {
        const tx = txFor(rule, it.date, id);
        if (!tx) { left += 1; continue; } // needs an amount or a rate typed in: left for you
        if (state.deleted[id]) tx.updatedAt = Math.max(tx.updatedAt, state.deleted[id]) + 1;
        state.tx.push(tx);
        delete state.deleted[id];
      }
    }
    R.markDone(rule, it.date);
    done += 1;
  }
  if (!done) { ctx.toast(left ? 'These need a look one by one.' : 'Nothing is due.'); return; }
  ctx.commit();
  ctx.toast(`${kind === 'log' ? 'Logged' : 'Skipped'} ${done} payment${done === 1 ? '' : 's'}${left ? `; ${left} need${left === 1 ? 's' : ''} a look` : ''}`, 'Undo', () => ctx.undo());
}

// Drag a planned payment (Coming up) onto the forecast, another day of the list or a day of
// the small calendar: that one date moves there. Mouse only (HTML drag); on a phone the ⋯ menu does the same.
function bindItemDrag() {
  if (typeof document === 'undefined') return;
  let drag = null;
  const clear = () => {
    document.querySelector('.chart-point[data-drop]')?.removeAttribute('data-drop');
    document.querySelector('.ag-day.drop, [data-act="mc-day"].drop')?.classList.remove('drop');
    document.querySelector('.plan-drop-tip')?.remove();
  };
  const target = (e) => {
    const pt = e.target.closest?.('.plan-chart[data-zoomable] .chart-point[data-n]');
    if (pt) { const p = ctx.ui.fcView?.t?.points?.[Number(pt.dataset.n)]; return p ? { date: p.date, el: pt, chart: pt.closest('.plan-chart') } : null; }
    const day = e.target.closest?.('.ag-day[data-date], [data-act="mc-day"][data-date]');
    return day ? { date: day.dataset.date, el: day } : null;
  };
  document.addEventListener('dragstart', (e) => {
    const it = e.target.closest?.('.ag-item[draggable="true"]');
    if (!it) return;
    drag = { rule: it.dataset.rule, slot: it.dataset.slot };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', it.textContent.trim());
    document.body.classList.add('plan-dragging');
  });
  document.addEventListener('dragover', (e) => {
    if (!drag) return;
    const t = target(e);
    clear();
    if (!t) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (t.chart) {
      t.el.setAttribute('data-drop', '');
      const tip = document.createElement('div');
      tip.className = 'plan-drop-tip';
      tip.textContent = `Move to ${shortDay(t.date)}`;
      const r = t.chart.getBoundingClientRect();
      tip.style.left = `${Math.max(0, Math.min(r.width - 120, e.clientX - r.left - 50))}px`;
      t.chart.appendChild(tip);
    } else t.el.classList.add('drop');
  });
  document.addEventListener('drop', (e) => {
    if (!drag) return;
    const t = target(e);
    const d = drag;
    drag = null;
    clear();
    document.body.classList.remove('plan-dragging');
    if (!t) return;
    e.preventDefault();
    moveOne(d.rule, d.slot, t.date);
  });
  document.addEventListener('dragend', () => { drag = null; clear(); document.body.classList.remove('plan-dragging'); });
}

// On Plan, with nothing focused: ← → walk the forecast day by day, Esc leaves the zoom.
function bindPlanKeys() {
  if (typeof document === 'undefined') return;
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !['ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return;
    const slider = document.querySelector('.plan-fc [data-fc-slider]');
    if (!slider || document.querySelector('#sheet-root')?.firstChild || document.querySelector('.pm-menu')) return;
    const a = document.activeElement;
    if (a && a !== document.body && a.closest('input, textarea, select, [contenteditable], .chart-point, .line-reader, summary')) return;
    if (e.key === 'Escape') { if (ctx.ui.fcZoom) { delete ctx.ui.fcZoom; ctx.render(); e.preventDefault(); } return; }
    e.preventDefault();
    chooseDay(slider, Number(slider.value) + (e.key === 'ArrowLeft' ? -1 : 1));
  });
}

// Selection and purchase previews stay in this device's open page only.

function measure(i) {
  const { t, all } = ctx.ui.fcView;
  const a = ctx.ui.fcAnchor;
  if (!t.points[a]) return '<button class="chip" data-act="fc-anchor">Measure from this day</button>';
  const { incoming, out, moves, net } = forecastSpan(t, a, i, all);
  return `<div class="fc-measure"><b>${shortDay(t.points[Math.min(a,i)].date)} – ${shortDay(t.points[Math.max(a,i)].date)}</b>
    <div>In ${ctx.money(incoming)} · Out ${ctx.money(out)}</div>
    ${moves ? 'Internal moves ' + ctx.money(moves, {sign:true}) : ''}
    <div>Net <b>${ctx.money(net,{sign:true})}</b></div>
    ${Math.abs(a-i)>=2 ? '<button class="chip" data-act="fc-zoom-selection">Zoom to range</button>' : ''}
    <button class="chip" data-act="fc-anchor">Clear range</button></div>`;
}

function dayDetail(i) {
  const { t, all, floor, trial } = ctx.ui.fcView;
  const { date, opening, closing, rows } = forecastDay(t, i, all);
  const row = (e) => {
    const label = esc(e.label);
    const link = e.rule && e.slot ? `<button class="card-link" data-act="pay-one" data-rule="${esc(e.rule)}" data-slot="${esc(e.slot)}" title="Review this payment">${label} ›</button>` : label;
    return `<div><span>${link}</span><b class="${e.amount < 0 ? 'fd-out' : 'fd-in'}">${ctx.money(e.amount, { sign: true })}${e.rule && e.slot ? itemMenuBtn(e.rule, e.slot, date, e.label) : ''}</b></div>`;
  };
  const delta = closing - opening;
  const after = trial?.points[i];
  return `<div class="fd-head"><div><span>${esc(dayLabel(date))} · Closing balance</span><strong>${ctx.money(closing)}</strong></div>
    <div><span>${all ? 'Daily change' : closing === floor ? 'At floor' : closing < floor ? 'Below floor' : 'Above floor'}</span>
    <b class="${(all ? delta : closing - floor) < 0 ? 'fd-out' : 'fd-in'}">${ctx.money(all ? delta : Math.abs(closing - floor), { sign: all })}</b></div></div>
    <details class="fc-movements"${typeof matchMedia !== 'undefined' && matchMedia('(max-width:719px)').matches && !trial && ctx.ui.fcAnchor == null ? '' : ' open'}><summary>Daily movements · ${ctx.money(delta,{sign:true})}</summary><div class="fd-lines"><div><span>Opening balance</span><b>${ctx.money(opening)}</b></div>
    ${rows.map(row).join('') || '<div>No expected movement</div>'}
    ${after ? `<div class="fd-trial"><span>With purchase</span><b>${ctx.money(all ? after.total : after.value)}</b></div>` : ''}</div>${measure(i)}
    <button class="card-link" data-act="day-explain" data-n="${i}">Explain this day with AI ›</button></details>`;
}

function chooseDay(control, index) {
  const card = control.closest('.plan-fc');
  const slider = card.querySelector('[data-fc-slider]');
  const i = Math.min(Number(slider.max), Math.max(0, index));
  ctx.ui.fcIndex = i;
  const z = zoomOf(ctx.ui.fcView.t.points.length);
  if (z && (i < z.a || i > z.b)) {
    delete ctx.ui.fcZoom;
    ctx.render();
    document.querySelector('[data-fc-slider]')?.focus();
    return;
  }
  for (const node of card.querySelectorAll('[data-pc-value]')) {
    node.textContent=ctx.money(ctx.ui.fcView.cases[Number(node.dataset.pcValue)][i]);
  }
  for (const node of card.querySelectorAll('[data-pc-day]')) node.textContent=shortDay(ctx.ui.fcView.t.points[i].date);
  slider.value = i;
  if (!ctx.ui.fcView.trial) card.querySelector('[data-fc-date]').value = ctx.ui.fcView.t.points[i].date;
  slider.setAttribute('aria-valuetext', dayLabel(ctx.ui.fcView.t.points[i].date));
  card.querySelector('[data-fc-detail]').innerHTML = dayDetail(i);
  card.querySelector('.chart-point[data-picked]')?.removeAttribute('data-picked');
  card.querySelector(`.chart-point[data-n="${i}"]`)?.setAttribute('data-picked', '');
}

function suggestedDates(today, amount, floor) {
  if (isMoneyHidden()) return '';
  if (M.totalBalance(ctx.state).missing.length) return '<p>Update missing exchange rates to check purchase dates.</p>';
  const {normal,cautious} = purchaseDates(ctx.state,today,amount,floor);
  const pick = (p,label) => `<button class="chip" data-act="fc-suggest" data-date="${p.date}">${label} · ${esc(dayLabel(p.date))} ${p.date.slice(0,4)}</button>`;
  return `<section class="buy-dates" aria-live="polite"><b>When could I buy?</b>
    ${normal ? pick(normal,'Earliest') : 'No qualifying date in this forecast.'}
    ${cautious ? (cautious.date===normal?.date ? 'This also works if pay arrives a week late.' : pick(cautious,'Allow a week of delay')) +
      ' Lowest balance from that date across both cases: '+ctx.money(cautious.low)+'.' : normal ? 'No date holds in both cases if pay arrives a week late.' : ''}
    <small>Checks the next 365 days with at least 30 days after buying. Keeps planned savings and your floor of ${ctx.money(floor)}. ${normal ? 'Select a date to preview only.' : 'Try a smaller amount.'}</small></section>`;
}

function dayReader(i, low, risk) {
  const { t, trial, floor } = ctx.ui.fcView;
  const day = t.points[i].date;
  const jump = (n, text) => `<button type="button" class="chip" data-act="fc-pick" data-n="${n}">${text}</button>`;
  const purchase = ctx.ui.fcPurchase;
  const under = t.points.filter(p => p.value < floor).length;
  return `<div class="fd-reader">
    <div class="fd-nav">${jump(0, 'Today')}${jump(low, 'Lowest · ' + shortDay(t.points[low].date))}
      ${risk >= 0 ? jump(risk, under + (under === 1 ? ' day' : ' days') + (floor ? ' below floor' : ' below zero')) : ''}
      ${jump(t.points.length - 1, 'End')}</div>
    <div class="fd-track"><button class="chip" aria-label="Previous day" data-act="fc-step" data-n="-1">‹</button><input type="range" min="0" max="${t.points.length - 1}" value="${i}" data-fc-slider aria-label="Explore forecast by day" aria-valuetext="${esc(dayLabel(day))}"><button class="chip" aria-label="Next day" data-act="fc-step" data-n="1">›</button></div>
    <div data-fc-detail aria-live="polite">${dayDetail(i)}</div>
    <details class="fd-buy"${trial ? ' open' : ''}><summary>Compare a purchase</summary>
      <div><label>Price in ${esc(base())}<input data-fc-price inputmode="decimal" placeholder="Amount" value="${trial && !isMoneyHidden() ? esc(centsToPlain(purchase.amount)) : ''}"></label>
      <label>Buy on<input data-fc-date type="date" min="${t.today}" max="${t.points.at(-1).date}" value="${trial ? purchase.date : day}"></label>
      <button class="btn sm primary" data-act="fc-compare">Compare</button>${trial ? '<button class="btn sm" data-act="fc-clear">Clear</button>' : ''}</div>
      <p class="muted small">${trial ? `With ${ctx.money(purchase.amount)} spent on ${shortDay(purchase.date)}, spending money reaches a low of ${ctx.money(trial.low.value)} on ${shortDay(trial.low.date)}. ${trial.low.value < floor ? ctx.money(floor - trial.low.value) + ' below your floor.' : 'Your floor holds.'}` : 'Preview only. No transaction will be saved.'}</p>
      ${trial ? suggestedDates(t.today,purchase.amount,floor) : ''}
    </details></div>`;
}

// What the forecast chart shows: each part can be switched off. Kept on this device (meta).
const LAYERS = [
  ['range', 'Likely range'], ['marks', 'Events'], ['flow', 'In and out bars'], ['floor', 'Your floor'],
  ['bad', 'Bad case'], ['last', 'Last forecast'],
];
const LAYER_OFF = new Set(['bad']); // off until asked for
const layerOn = (id) => { const v = ctx.state.meta?.planLayers?.[id]; return v == null ? !LAYER_OFF.has(id) : Boolean(v); };
// The part of the forecast in view: null = all of it, else { a, b } (days from today).
const zoomOf = (n) => { const z = ctx.ui.fcZoom; return z && z.a >= 0 && z.b < n && z.b - z.a >= 2 ? z : null; };

// Money in and out, day by day, under the forecast line: a bar up for what comes in, a bar
// down for bills (red) and moves to savings (grey). Same days left to right as the line.
function flowStripHTML(t, amtOf, today, za = 0, zb = t.points.length - 1) {
  const n = zb - za + 1;
  if (n < 2) return '';
  const by = new Map();
  for (const e of t.events) {
    const a = amtOf(e);
    if (!a) continue;
    const d = by.get(e.date) || { in: 0, out: 0, save: 0, labels: [] };
    if (e.kind === 'save') d.save += -a; else if (a > 0) d.in += a; else d.out += -a;
    d.labels.push(`${e.label} ${a > 0 ? '+' : '−'}${ctx.money(lei(Math.abs(a)))}`);
    by.set(e.date, d);
  }
  if (!by.size) return '';
  const max = Math.max(...[...by.values()].flatMap((d) => [d.in, d.out + d.save]), 1);
  const h = (v) => (v ? Math.max(8, Math.round((v / max) * 100)) : 0);
  const bars = [...by].map(([date, d]) => {
    const i = daysBetween(today, date) - za;
    if (i < 0 || i >= n) return '';
    return `<span class="pf-day" style="left:${((i / (n - 1)) * 100).toFixed(2)}%" title="${esc(`${shortDay(date)}: ${d.labels.join(', ')}`)}">
      <i class="up" style="height:${h(d.in)}%"></i><span class="dn"><i class="out" style="height:${h(d.out)}%"></i><i class="save" style="height:${h(d.save)}%"></i></span></span>`;
  }).join('');
  return `<div class="plan-flow" data-testid="plan-flow" role="img" aria-label="Money in and out by day">
    <div class="pf-bars${n > 120 ? ' dense' : ''}">${bars}<i class="flow-guide" hidden></i></div>
    <div class="pf-legend muted small"><span><i class="in"></i>Comes in</span><span><i class="out"></i>Bills and payments</span><span><i class="save"></i>To savings</span></div>
  </div>`;
}

// From today's amount to the last day's, in parts that add up: what comes in, bills,
// everyday spending (what is left of the change: the estimate) and moves to savings.
function pathHTML(t, amtOf, startV, endV, days) {
  let income = 0; let bills = 0; let saves = 0; let nIn = 0; let nBills = 0;
  for (const e of t.events) {
    const a = amtOf(e);
    if (!a) continue;
    if (e.kind === 'save') saves += a; else if (a > 0) { income += a; nIn += 1; } else { bills += a; nBills += 1; }
  }
  const everyday = endV - startV - income - bills - saves;
  const m = (c) => formatMoney(lei(Math.abs(c)), base(), { compact: Math.abs(c) >= 10000000 });
  const steps = [
    { kind: 'start', label: 'Today', value: startV },
    { kind: 'in', label: 'Comes in', value: income, sub: nIn ? `${nIn} payment${nIn === 1 ? '' : 's'}` : 'nothing expected' },
    { kind: 'out', label: 'Bills and payments', value: bills, sub: nBills ? `${nBills} on their dates` : 'none', act: 'data-act="plan-tab" data-tab="subtable"' },
    { kind: 'out', label: 'Everyday spending', value: everyday, sub: `about ${ctx.money(lei(t.daily))} a day` },
    saves ? { kind: 'save', label: 'To savings', value: saves, sub: 'on paydays' } : null,
    { kind: 'end', label: `In ${days} days`, value: endV },
  ];
  return `<div class="plan-path" data-testid="plan-path">
    <h3>How you get there</h3>
    ${waterfallHTML(steps, m, { label: `From today to day ${days}` })}
  </div>`;
}

function riskWindowsHTML(t,floor) {
  if (isMoneyHidden()) return '';
  const runs = shortfallWindows(t,floor);
  if (!runs.length) return '';
  const date = i => esc(dayLabel(t.points[i].date)+' '+t.points[i].date.slice(0,4));
  const jump = (i,label) => `<button class="chip" data-act="pc-open" data-n="${i}">${label}</button>`;
  return `<details class="pc-warnings"><summary>Below ${ctx.money(floor)} from ${date(runs[0].start)} · Largest gap ${ctx.money(Math.max(...runs.map(w=>w.gap)))}</summary>
    <p class="muted small">Base forecast · ${t.points[0].date} to ${t.points.at(-1).date}. Each gap is the amount needed at the lowest close.</p>
    ${runs.map(w=>{
      const trigger = forecastDay(t,w.start).rows.filter(r=>r.amount<0).sort((a,b)=>a.amount-b.amount)[0];
      const length=w.end-w.start+1;
      return `<div class="pc-warning">
        <div><b>${length} day${length===1?'':'s'} below the floor · ${w.negative} below zero</b>
        <p>${trigger?`Largest outflow on the first day · ${esc(trigger.label)} ${ctx.money(trigger.amount)}`:'Opening balance already below the floor.'}</p>
        <p>Low ${ctx.money(t.points[w.low].value)} · Gap ${ctx.money(w.gap)}</p></div>
        <div class="chips">${jump(w.start,'Start · '+date(w.start))}${w.low!==w.start?jump(w.low,'Low · '+date(w.low)):''}
        ${w.recovery==null?'No recovery in this forecast':jump(w.recovery,'Recovery · '+date(w.recovery))}</div>
      </div>`;
    }).join('')}</details>`;
}

function reviewHTML({checks,score,complete,meanMiss}) {
  if (isMoneyHidden()) return '';
  if (!score) return '<p class="small muted">Forecast review starts after the first month with a saved forecast.</p>';
  const largest = Math.max(1,...checks.map(c=>Math.abs(c.diff.end)));
  const signed = n=>ctx.money(n,{sign:true});
  return `<details class="pc-review"><summary>Forecast vs actual · ${checks.length} saved month${checks.length===1?'':'s'}</summary>
    <p>${complete?`Average absolute difference at month end · <b>${ctx.money(meanMiss)}</b> across ${complete} full month${complete===1?'':'s'}.`:'No full month yet. Partial forecasts include the days already recorded.'}</p>
    <p class="muted small">All money, rounded to whole units. Score includes partial months. It subtracts the average percentage error from 100%, with each error capped at 100% and a minimum divisor of one currency unit.</p>
    ${checks.slice().reverse().map(c=>{
      const w=50*Math.abs(c.diff.end)/largest;
      return `<details class="pc-month"><summary><span>${monthLabel(c.month)}${c.partial?' · Partial':''}</span>
        <span class="pc-track" aria-hidden="true"><i style="left:${c.diff.end<0?50-w:50}%;width:${w}%;background:var(${c.diff.end<0?'--expense':'--income'})"></i></span>
        <b>${signed(c.diff.end)}</b></summary>
        <p class="small muted">Forecast made ${dayLabel(c.from)} · Actual minus forecast</p>
        <div class="pc-scroll"><table><thead><tr><th>Measure</th><th>Forecast</th><th>Actual</th><th>Difference</th></tr></thead><tbody>
          ${[['income','Income'],['spent','Spent'],['end','Closing balance']].map(([k,name])=>`<tr><th scope="row">${name}</th><td data-label="Forecast">${ctx.money(c.planned[k])}</td><td data-label="Actual">${ctx.money(c.actual[k])}</td><td data-label="Difference">${signed(c.diff[k])}</td></tr>`).join('')}
        </tbody></table></div></details>`;
    }).join('')}</details>`;
}

function scenarioHTML(t,lines,baseValues,floor,a,b,selected,all) {
  if (isMoneyHidden()) return '';
  const date = i => esc(shortDay(t.points[i].date));
  const delay = ctx.ui.payDelay || 0;
  const buttons = [0,1,7,14].map(n=>`<button type="button" class="chip" data-act="pc-delay" data-days="${n}" aria-pressed="${delay===n}">${n?n+(n===1?' day':' days'):'Off'}</button>`).join('');
  const controls = `<div class="chips pc-delays" role="group" aria-label="Delay all pay"><span>Delay all pay</span>${buttons}</div>`;
  if (!lines.length) return controls;
  const jump = (i,label) => `<button type="button" class="chip" data-act="pc-jump" data-n="${i}">${label} · ${date(i)}</button>`;
  const cases = [{label:'Base forecast',points:baseValues,color:'var(--gold)'},...lines];
  return `${controls}<p class="small muted">${t.points[a].date} to ${t.points[b].date} · Each change is compared separately with the base forecast.</p>
    <div class="pc-scenarios">${cases.map((line,k)=>{
      const r=scenarioStats(baseValues,line.points,floor,a,b);
      return `<div class="pc-case" style="--case-color:${line.color}">
        <b>${esc(line.label)}</b>
        <div><span data-pc-day>${date(selected)}</span><b data-pc-value="${k}">${ctx.money(line.points[selected])}</b></div>
        <div><span>End</span><b>${ctx.money(r.end)}</b></div>
        <div><span>Change at end</span><b>${ctx.money(r.change,{sign:true})}</b></div>
        <div><span>Lowest</span><b>${ctx.money(r.bottom)}</b></div>
        <p>${r.below?`${r.below} day${r.below===1?'':'s'} below ${all?'zero':'floor'} · Gap ${ctx.money(r.gap)}`:`${all?'No negative closes':'Floor holds'}`}</p>
        ${jump(r.low,'Lowest')} ${r.first>=0 && r.first!==r.low?jump(r.first,'First gap'):''}
      </div>`;
    }).join('')}</div>`;
}

// Monthly cashflow breakdown table for the active forecast window: click any month to zoom the chart to it.
function monthlyLedgerHTML(t, floor, all) {
  const rows = monthlyCashflowBreakdown(t, { floor, all });
  if (rows.length < 2) return '';
  const m = (c, o) => ctx.money(lei(c), o);
  const compact = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 719px)').matches;
  const totalIn = rows.reduce((a, r) => a + r.income, 0);
  const totalFixed = rows.reduce((a, r) => a + r.bills + r.buys, 0);
  const totalEvery = rows.reduce((a, r) => a + r.everyday, 0);
  const totalSaved = rows.reduce((a, r) => a + r.saved, 0);
  const totalNet = rows.at(-1).closing - rows[0].opening;
  return `<details class="plan-ledger" data-testid="plan-ledger"${compact ? '' : ' open'}>
    <summary><span>Monthly cashflow breakdown</span><span class="muted small">${rows.length} month${rows.length === 1 ? '' : 's'} · click a month to zoom</span></summary>
    <div class="pl-scroll"><table class="pl-table">
      <thead><tr><th>Month</th><th class="num">Income</th><th class="num">Bills &amp; buys</th><th class="num">Everyday</th>${!all && totalSaved ? '<th class="num">To savings</th>' : ''}<th class="num">Net</th><th class="num">Closing</th><th class="num">Lowest</th></tr></thead>
      <tbody>${rows.map((r) => {
        const fixed = r.bills + r.buys;
        const tight = !all && r.belowFloorDays > 0;
        return `<tr class="pl-row${tight ? ' is-tight' : ''}" data-act="fc-zoom-month" data-a="${r.startIdx}" data-b="${r.endIdx}" tabindex="0" role="button" title="Zoom forecast to ${esc(monthLabel(r.key))}">
          <td><b>${esc(monthLabel(r.key, true))}</b>${tight ? ` <span class="pill pill-out">${r.belowFloorDays}d low</span>` : `<span class="muted small"> · ${r.days}d</span>`}</td>
          <td class="num ${r.income ? 'income' : 'muted'}">${r.income ? m(r.income, { sign: true }) : '—'}</td>
          <td class="num ${fixed ? 'expense' : 'muted'}">${fixed ? m(-fixed) : '—'}</td>
          <td class="num muted">${r.everyday ? m(-r.everyday) : '—'}</td>
          ${!all && totalSaved ? `<td class="num muted">${r.saved ? m(-r.saved) : '—'}</td>` : ''}
          <td class="num ${r.net >= 0 ? 'income' : 'expense'}"><b>${m(r.net, { sign: true })}</b></td>
          <td class="num"><b>${m(r.closing)}</b></td>
          <td class="num ${!all && r.low.value < floor ? 'expense' : 'muted'}">${m(r.low.value)}<small class="pl-lowd"> ${esc(shortDay(r.low.date))}</small></td>
        </tr>`;
      }).join('')}</tbody>
      <tfoot><tr class="pl-tot">
        <td><b>Total</b></td>
        <td class="num income"><b>${totalIn ? m(totalIn, { sign: true }) : '—'}</b></td>
        <td class="num expense"><b>${totalFixed ? m(-totalFixed) : '—'}</b></td>
        <td class="num muted"><b>${totalEvery ? m(-totalEvery) : '—'}</b></td>
        ${!all && totalSaved ? `<td class="num muted"><b>${m(-totalSaved)}</b></td>` : ''}
        <td class="num ${totalNet >= 0 ? 'income' : 'expense'}"><b>${m(totalNet, { sign: true })}</b></td>
        <td class="num"><b>${m(rows.at(-1).closing)}</b></td>
        <td class="num muted">—</td>
      </tr></tfoot>
    </table></div>
  </details>`;
}

function forecastCard(d, today) {
  const { t, days, floor } = d;
  const mode = ctx.ui.planMode === 'all' ? 'all' : 'spend';
  const view = ctx.ui.planView === 'cycles' ? 'cycles' : 'line';
  const chip = (n) => `<button class="chip" aria-pressed="${view === 'line' && days === n}" data-act="fc-days" aria-label="${n === 365 ? '1 year' : n + ' days'}" data-n="${n}">${n === 365 ? '1Y' : n + 'D'}</button>`;
  const head = `<h2>Forecast <span class="right plan-fc-chips">${chip(7)}${chip(30)}${chip(60)}${chip(90)}${chip(365)}<button class="chip" aria-pressed="${view === 'cycles'}" data-act="plan-view" data-v="cycles" data-testid="plan-cycles-btn">Payday to payday</button></span></h2>`;
  if (view === 'cycles') return `<section class="card plan-fc">${head}${cyclesHTML(d)}</section>`;

  const all = mode === 'all';
  const val = p => all ? p.total : p.value;
  const low = t.points.reduce((best, p, i) => val(p) < val(t.points[best]) ? i : best, 0);
  const risk = all ? -1 : t.points.findIndex(p => p.value < floor);
  const windowDays = zoomOf(t.points.length);
  const selected = Math.max(windowDays?.a ?? 0, Math.min(ctx.ui.fcIndex ?? low, windowDays?.b ?? days));
  const purchase = ctx.ui.fcPurchase;
  const trial = purchase && purchase.date >= today && purchase.date <= t.points.at(-1).date
    ? timeline(ctx.state, today, { days, keep: floor, purchase }) : null;
  ctx.ui.fcView = { t, all, floor, trial };
  const zoom = zoomOf(t.points.length);
  const za = zoom ? zoom.a : 0;
  const zb = zoom ? zoom.b : t.points.length - 1;
  const cut = (arr) => (arr ? arr.slice(za, zb + 1) : arr);
  const pts = t.points.map((p, i) => ({ label: shortDay(p.date), date: p.date, value: val(p), inspect: true, n: i, picked: i === selected, danger: !all && p.value < floor }));
  const short = mode === 'spend' && t.low.value < 0;
  const band = mode === 'spend' && layerOn('range') ? t.points.map((p) => ({ low: lei(p.low), high: lei(p.high) })) : null;
  const markers = bigEvents(all ? t.events.map(e => ({ ...e, amount: e.all })) : t.events, all ? t.start + t.other : t.start).map((e) => ({
    i: daysBetween(today, e.date),
    label: `${e.label} ${e.amount > 0 ? '+' : '−'}${compactM(Math.abs(e.amount || e.all))}`,
    kind: e.kind === 'usual' ? 'estimate' : e.all === 0 ? 'save' : e.mark,
  }));
  if (mode === 'spend') {
    for (const e of t.events.filter((x) => x.kind === 'save')) markers.push({ i: daysBetween(today, e.date), label: `${e.label} −${compactM(-e.amount)}`, kind: 'save' });
  }
  // The line and bars share the same date window.
  const ms = layerOn('marks') ? markers.filter((m) => m.i >= za && m.i <= zb).map((m) => ({ ...m, i: m.i - za })) : [];
  const showBad = layerOn('bad');
  // What-ifs: each switched-on one is a second line on the same chart.
  const extra = [];
  if (trial) extra.push({ points: trial.points.map(val), label: 'With purchase', color: 'var(--info)', dash: true });
  const colors = ['var(--info)', 'var(--income)', 'var(--expense)', 'var(--muted)'];
  QUICK.forEach((q, n) => {
    if (!whatIfs().has(q.id)) return;
    const o = quickScenario(q.id, ctx.state, today);
    if (!o) return;
    const w = timeline(ctx.state, today, { days, keep: floor, ...o });
    extra.push({ points: w.points.map((p) => val(p)), label: q.label, color: colors[n % colors.length], dash: true });
  });
  if (ctx.ui.payDelay) {
    const w=timeline(ctx.state,today,{days,keep:floor,delayIncome:ctx.ui.payDelay});
    extra.push({points:w.points.map(val),label:`All pay ${ctx.ui.payDelay} day${ctx.ui.payDelay===1?'':'s'} late`,color:'var(--c5)',dash:true});
  }
  const baseValues=t.points.map(val);
  ctx.ui.fcView.cases=[baseValues,...extra.map(e=>e.points)];
  const scenarios=scenarioHTML(t,extra,baseValues,all?0:floor,za,zb,selected,all);
  // Last month's forecast next to what happened (only once the log has its line).
  const past = mode === 'all' && layerOn('last') ? pastLine(ctx.state, today) : null;
  if (past?.points?.length) {
    const by = new Map(past.points.map((p) => [p.date, p.value]));
    const line = pts.map((p) => (by.has(p.date) ? lei(by.get(p.date)) : null));
    if (line.some((x) => x != null)) extra.push({ points: line, label: 'Last forecast', faint: true });
  }
  const lowNote = (() => {
    const pay = t.events.find((e) => isPayday(e) && e.date > t.low.date);
    if (!pay) return '';
    const n = daysBetween(t.low.date, pay.date);
    return n <= 7 ? `${n} day${n === 1 ? '' : 's'} before payday` : '';
  })();
  const review = forecastReview(ctx.state,today);
  const endP = t.points.at(-1);
  // How often the line holds, over many possible futures (js/outlook.js): one pill, the rest on Past & future.
  const od = !all && days <= 120 ? odds(ctx.state, today, { days, floor, runs: 300, t }) : null;
  const oddsPill = od ? `<a class="pill plan-odds" href="#journey" data-testid="plan-odds" title="Out of ${od.runs} possible futures built from how your own days vary. Open Past & future for the rest.">${od.stay >= 0.985 ? `Almost certain you stay above ${floor > 0 ? 'your floor' : 'zero'}` : `${esc(oddsWords(od.stay))} you stay above ${floor > 0 ? 'your floor' : 'zero'}`}</a>` : '';
  const chart = lineChart(cut(pts), fmtChart, {
    color: 'var(--gold)',
    label: `${mode === 'all' ? 'All your money' : 'Spending money'}, next ${days} days`,
    band: cut(band), markers: ms, yAxis: true, height: typeof matchMedia !== 'undefined' && matchMedia('(max-width:719px)').matches ? 218 : 300,
    floor: mode === 'spend' && floor > 0 && layerOn('floor') ? { value: floor, label: `Floor ${compactM(floor)}` } : null,
    lowest: mode === 'spend' && low >= za && low <= zb, lowestNote: lowNote,
    extra: extra.length ? extra.map((e) => ({ ...e, points: cut(e.points) })) : null,
    bad: showBad && mode === 'spend' ? cut(t.points.map((p) => lei(p.bad ?? p.value))) : null,
  });
  // Which layers make sense now: the bad case and the range belong to spending money, the last forecast to all money.
  const usable = (id) => (id === 'last' ? all && Boolean(pastLine(ctx.state, today)) : id === 'marks' || id === 'flow' ? true : !all && (id !== 'floor' || floor > 0));
  const compact = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 719px)').matches;
  const layers = `<div class="plan-layers" role="group" aria-label="What the chart shows" data-testid="plan-layers"><span class="muted small">Show</span>${LAYERS.filter(([id]) => usable(id)).map(([id, name]) => `<button type="button" class="chip" data-act="plan-layer" data-id="${id}" aria-pressed="${layerOn(id)}" data-testid="plan-layer-${id}">${esc(name)}</button>`).join('')}
    ${zoom ? `<span class="plan-zoom" data-testid="plan-zoom"><b>${esc(shortDay(t.points[za].date))} – ${esc(shortDay(t.points[zb].date))}</b><button class="chip" data-act="fc-pan" data-n="-1">Earlier</button><button class="chip" data-act="fc-pan" data-n="1">Later</button><button type="button" class="chip" data-act="plan-zoom-out">Show all ${days} days</button></span>` : '<span class="plan-zoom-hint muted small">Drag across the chart to zoom in</span>'}</div>`;
  const amtOf = (e) => (all ? e.all ?? e.amount : e.amount) || 0;
  const flow = layerOn('flow') ? flowStripHTML(t, amtOf, today, za, zb) : '';
  const path = pathHTML(t, amtOf, all ? t.start + t.other : t.start, val(endP), days);
  return `<section class="card plan-fc" data-testid="plan-forecast">${head}
    <div class="seg two plan-mode" role="group" aria-label="Which money"><button type="button" data-act="plan-mode" data-m="spend" aria-pressed="${mode === 'spend'}">Spending money</button><button type="button" data-act="plan-mode" data-m="all" aria-pressed="${mode === 'all'}">All money</button></div>
    <div class="plan-fc-grid">
      <div class="plan-fc-left">
        ${compact ? `<details class="fc-fold"${ctx.ui.fcLayers || zoom ? ' open' : ''}><summary>Chart layers & zoom</summary>${layers}</details>` : layers}
        <div class="plan-chart" data-zoomable>${chart}</div>
        ${flow}
        <div class="plan-fc-foot">
          <span class="muted small">In ${days} days: <b>${ctx.money(val(endP))}</b>${mode === 'spend' && endP.high > endP.low ? ` (likely ${esc(compactM(endP.low))} to ${esc(compactM(endP.high))})` : ''}</span>
          ${oddsPill}
          ${review.score && !isMoneyHidden()?`<button class="chip plan-acc" data-act="pc-review" data-testid="plan-accuracy">Forecast score ${review.score.pct}% · Review</button>`:''}
        </div>
      </div>
      <div class="plan-fc-right">
        <p class="fd-hint">Select a day to see what changes.</p>
        ${dayReader(selected, low, risk)}
      </div>
    </div>
    ${all?'':riskWindowsHTML(t,floor)}
    ${reviewHTML(review)}
    ${compact ? `<details class="fc-fold"><summary>How you get there</summary>${path}</details>` : path}
    ${monthlyLedgerHTML(t, floor, all)}
    <button class="card-link" data-act="stress-open">Compare a combined scenario ›</button>
    <details class="plan-fc-more" data-testid="plan-fc-more"${ctx.ui.planFcMore || whatIfs().size ? ' open' : ''}><summary data-act="plan-fc-more">What if… and how this is worked out</summary>
    <div class="chips plan-whatif" role="group" aria-label="What if"><span class="muted small">What if:</span>${QUICK.map((q) => `<button class="chip" data-act="plan-whatif" data-id="${q.id}" aria-pressed="${whatIfs().has(q.id)}" data-testid="plan-whatif-${q.id}">${esc(q.label)}</button>`).join('')}</div>
    ${scenarios}
    <p class="muted small" style="margin-bottom:0">${t.usual ? `Your pay isn't entered, so this guesses about ${ctx.money(lei(t.usual.amount))} a month ${t.usual.days ? `around the ${t.usual.days[0]} and ${t.usual.days[1]}` : `around day ${t.usual.day}`}; hollow dots are guesses. ` : ''}${mode === 'spend' ? `Cards and cash you live from. ${t.saveRate > 0 ? `On each payday ${Math.round(t.saveRate * 100)}% moves to savings, as you usually do. ` : ''}` : 'Everything you have, savings and crypto included. '}About ${ctx.money(lei(t.daily))} a day of everyday spending (your last 90 days).${t.usual ? ' The dotted line is a bad case: estimated income 30% smaller and a week late.' : ''}${t.fresh ? ' The range is wider because your balances weren\'t compared with the bank lately.' : ''}</p>
    ${smartHTML(t)}
    </details>
  </section>`;
}

// What the forecast learned about your everyday spending (js/spendshape.js), in sentences,
// and the switch back to the flat estimate.
function smartHTML(t) {
  const sm = t.smart;
  if (!sm) return '';
  const learnt = sm.on && sm.notes.length;
  return `<div class="plan-smart" data-testid="plan-smart">
    <div class="ps-head"><b>${sm.on ? 'The forecast follows your habits' : 'The forecast uses the same amount every day'}</b>
      <button class="btn sm" data-act="plan-smart" aria-pressed="${sm.on}" data-testid="plan-smart-toggle">${sm.on ? 'Use a flat amount instead' : 'Follow my habits'}</button></div>
    ${learnt ? `<ul>${sm.notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`
    : `<p class="muted small">${sm.on ? 'Not enough history yet: it needs about 8 weeks of records for your week, a full year for the seasons and 3 checked months to learn from its misses. Until then every day takes the same amount.' : 'Your week, the seasons and past misses are left out.'}</p>`}
  </div>`;
}

// Safety floor from chips (writes settings.moneyFloor too, so every screen agrees).
function floorChipsHTML(d) {
  const pick = floorPick(ctx.state);
  return `<div class="chips plan-floor" role="group" aria-label="Safety floor" data-testid="plan-floor">${FLOOR_CHIPS.map((c) => `<button class="chip" data-act="plan-floor" data-k="${c.id}" aria-pressed="${pick.kind === c.id}">${esc(c.label)}${c.id === pick.kind && d.floor ? ` · ${esc(compactM(d.floor))}` : ''}</button>`).join('')}</div>`;
}

// Payday to payday: one card per pay cycle.
function cyclesHTML(d) {
  if (!d.cyc.length) return '<p class="muted">No forecast yet.</p>';
  const row = (k, v, cls = '') => `<div class="kv"><span>${k}</span><b class="${cls}">${v}</b></div>`;
  const months = [...new Set(d.t.points.map(p=>monthKey(p.date)))];
  const pos = Math.max(0,months.indexOf(ctx.ui.payCalendarMonth));
  const key = months[pos];
  const days = payCalendar(d.t,key,d.floor);
  const nav = (step,label) => `<button class="chip" data-act="pc-month" data-step="${step}" data-key="${months[pos+step] || ''}" ${months[pos+step]?'':'disabled'} aria-label="${label} month">${step<0?'‹':'›'}</button>`;
  const cell = day => {
    const tags = [[day.pay,day.estimated?'Estimated pay':'Pay','↑'],[day.bills,'Payments','↓'],[day.saved,'To savings','◆']].filter(x=>x[0]);
    const text = [day.date,...tags.map(([v,k])=>k+' '+ctx.money(v)),'Closing balance '+ctx.money(day.value),day.below?'Below floor':''].join(' ');
    return `<button type="button" class="pc-date${day.below?' pc-risk':''}${day.pay?' pc-pay':''}" data-act="pc-open" data-n="${day.i}" title="${esc(text)}" aria-label="${esc(text)}">
      <b>${Number(day.date.slice(8))}</b>${day.below?' <strong>!</strong>':''}
      <span>${tags.map(([,k,icon])=>`<i>${k==='Estimated pay'?'≈':''}${icon}</i>`).join('')}</span>
      <small>${esc(formatMoney(day.value,'',{compact:true}))}</small></button>`;
  };
  const periods = cycles(d.t,{max:d.t.points.length,floor:d.floor}).filter(c=>monthKey(c.from)<=key && monthKey(c.to)>=key);
  return `<div class="pc-calendar">
    <div class="pc-nav">${nav(-1,'Previous')}<b>${esc(monthLabel(key))}</b>${nav(1,'Next')}</div>
    <p class="muted small">↑ Pay · ≈ Estimate · ↓ Payments · ◆ Savings · ! Below floor</p>
    <div class="pc-grid">${DOW_SHORT.map(x=>`<small>${x}</small>`).join('')}${'<span></span>'.repeat(dowIndex(days[0].date))}${days.map(cell).join('')}</div>
    <p class="small muted">Select a day to see its closing balance (${esc(base())}) and payments on the graph.</p></div>
    <div class="plan-cycles" data-testid="plan-cycles">${periods.map(c => `<div class="pc-card${c.low.value < d.floor ? ' bad' : ''}">
    <h3>${c.from === d.t.points[0].date ? 'Now' : 'From'} ${esc(shortDay(c.from))} → ${esc(shortDay(c.to))} <span class="muted small">${c.days} day${c.days === 1 ? '' : 's'}</span></h3>
    ${row('You start with', ctx.money(lei(c.start)))}
    ${c.income ? row('Comes in', ctx.money(lei(c.income), { sign: true }), 'income') : ''}
    ${c.bills ? row('Bills', ctx.money(-lei(c.bills)), 'expense') : ''}
    ${c.saved ? row('To savings', ctx.money(-lei(c.saved))) : ''}
    ${row('Everyday spending', ctx.money(-lei(c.everyday)))}
    ${row('You end with', ctx.money(lei(c.end)), c.end < 0 ? 'expense' : '')}
    <p class="pc-day"><b>${ctx.money(c.perDay)}</b> a day · lowest ${esc(compactM(c.low.value))} on ${esc(shortDay(c.low.date))}</p>
  </div>`).join('')}</div>`;
}

// One list of everything ahead, day by day, with filters, totals strip, and the balance after each day.
function agendaHTML(d) {
  const allDays = agenda(d.t, { days: d.days });
  if (!allDays.length) return '<section class="card"><h2>Coming up</h2><p class="muted" style="margin:0">Nothing planned yet. Add your bills and income with + Add.</p></section>';
  const filter = ctx.ui.agendaFilter || 'all';
  const matchItem = (x) => {
    const v = x.amount || x.all || 0;
    if (filter === 'income') return v > 0;
    if (filter === 'bills') return v < 0 && x.kind !== 'save';
    if (filter === 'save') return x.kind === 'save';
    return true;
  };
  let days = allDays;
  if (filter === 'tight') days = allDays.filter((g) => g.balance != null && g.balance < d.floor);
  else if (filter !== 'all') days = allDays.map((g) => ({ ...g, items: g.items.filter(matchItem) })).filter((g) => g.items.length);

  // Totals across the active horizon.
  let totIn = 0; let totOut = 0;
  for (const g of allDays) {
    for (const x of g.items) {
      const v = x.amount || x.all || 0;
      if (x.kind === 'save') continue;
      if (v > 0) totIn += v; else totOut += -v;
    }
  }
  const tightCount = allDays.filter((g) => g.balance != null && g.balance < d.floor).length;
  const fBtn = (id, label) => `<button type="button" class="chip" data-act="ag-filter" data-f="${id}" aria-pressed="${filter === id}" data-testid="ag-filter-${id}">${label}</button>`;
  const filters = `<div class="ag-bar">
    <div class="chips" role="group" aria-label="Filter upcoming">${fBtn('all', 'All')}${fBtn('income', 'Income')}${fBtn('bills', 'Bills')}${fBtn('save', 'Savings')}${tightCount ? fBtn('tight', `Tight (${tightCount})`) : ''}</div>
    <div class="ag-totals">
      <span class="income">+${esc(compactM(totIn))}</span>
      <span class="expense">−${esc(compactM(totOut))}</span>
      <span class="${totIn - totOut >= 0 ? 'income' : 'expense'}"><b>Net ${totIn - totOut >= 0 ? '+' : '−'}${esc(compactM(Math.abs(totIn - totOut)))}</b></span>
    </div>
  </div>`;

  const limit = ctx.ui.planAgendaAll ? days.length : matchMedia('(max-width:719px)').matches ? 4 : 12;
  let g0 = null; // the day being drawn
  const item = (x) => {
    const v = x.amount || x.all || 0;
    const orig = x.orig ? ` <span class="muted small">${esc(formatMoney(x.orig.amount * Math.sign(v || 1), x.orig.currency))}</span>` : '';
    const tag = x.kind === 'usual' ? ' <span class="pill">estimate</span>' : x.kind === 'save' ? ' <span class="pill">plan</span>' : '';
    const tap = x.rule ? ` data-act="pay-one" data-rule="${esc(x.rule)}" data-slot="${esc(x.slot)}" role="button" tabindex="0" draggable="true" title="Click to change this one only. Drag it onto the chart, another day or the calendar to move it."` : '';
    return `<div class="ag-item ag-${esc(x.kind)}${x.rule ? ' tappable' : ''}"${tap}><span>${esc(x.label)}${tag}</span><b class="${v > 0 ? 'income' : x.kind === 'save' ? '' : 'expense'}">${ctx.money(lei(v), { sign: true })}${orig}</b>${x.rule ? itemMenuBtn(x.rule, x.slot, g0.date, x.label) : ''}</div>`;
  };
  return `<section class="card plan-agenda" data-testid="plan-agenda"><h2>Coming up <span class="right muted small">${d.days} days</span></h2>
    ${filters}
    ${days.length ? days.slice(0, limit).map((g) => (g0 = g, `<div class="ag-day${g.balance != null && g.balance < d.floor ? ' tight' : ''}" data-date="${g.date}">
      <div class="ag-date"><b>${esc(shortDay(g.date))}</b><span class="muted small">${esc(dayLabel(g.date).split(',')[0])}</span></div>
      <div class="ag-items">${g.items.map(item).join('')}</div>
      <div class="ag-bal" title="Spending money at the end of the day">${g.balance != null ? esc(compactM(g.balance)) : ''}</div>
    </div>`)).join('') : '<p class="muted small" style="margin:8px 0 0">Nothing matches this filter in the next ' + d.days + ' days.</p>'}
    ${days.length > limit ? `<button class="btn sm" data-act="plan-agenda-all">Show all ${days.length} days</button>` : ''}
  </section>`;
}

// Budgets Tab
function budgetCard() {
  const today = todayISO();
  const key = monthKey(today);
  const st = M.budgetStatus(ctx.state, key, today);
  const subRows = T.subBudgetStatus(ctx.state, key);
  if (!st.rows.length && !subRows.length) {
    return `<section class="card"><h2>Budgets</h2>${Tips.EMPTY.budgets()}
      <div style="margin-top:8px;text-align:center">${MoneyB2.suggestButton()} <button type="button" class="btn primary" data-act="budget-auto-on" data-testid="budget-auto-start">🔄 Let them set themselves every month</button></div></section>`;
  }
  const evenPace = (Number(today.slice(8, 10)) / daysInMonth(key)) * 100;
  const rows = st.rows.map((r) => {
    const c = r.category;
    const w = Math.min(100, r.pct * 100).toFixed(1);
    const foot = r.level === 'over' ? `Over by ${ctx.money(-r.left)}` : r.level === 'pace' ? `${ctx.money(r.left)} left · on pace for ${ctx.money(r.projected)}` : `${ctx.money(r.left)} left`;
    return `<button class="jar budget-row" data-act="cat-open" data-cat="${esc(c.id)}" data-period="month" data-type="expense">
      <span class="row"><span>${ctx.dot(ctx.catColor(c.id))}${esc(c.name)} <span class="muted">${Math.round(r.pct * 100)}%</span></span><span class="money">${ctx.money(r.spent)} <span class="muted">/ ${ctx.money(r.budget, { compact: true })}</span></span></span>
      <span class="bar ${r.level === 'over' ? 'over' : r.level === 'ok' ? '' : 'gold'}"><i style="width:${w}%"></i><span class="mark" style="left:${evenPace.toFixed(1)}%" title="Where an even pace would be today"></span></span>
      <span class="foot ${r.level === 'over' ? 'bad' : ''}">${foot}</span>
    </button>`;
  }).join('');
  const subs = subRows.map((r) => {
    const s = r.sub;
    const w = Math.min(100, r.pct * 100).toFixed(1);
    return `<button class="jar budget-row budget-sub" data-act="cat-open" data-cat="${esc(s.parent)}" data-period="month" data-type="expense">
      <span class="row"><span>${s.emoji ? `${esc(s.emoji)} ` : ''}${esc(M.category(ctx.state, s.parent)?.name || '')} › ${esc(s.name)} <span class="muted">${Math.round(r.pct * 100)}%</span></span><span class="money">${ctx.money(r.spent)} <span class="muted">/ ${ctx.money(r.budget, { compact: true })}</span></span></span>
      <span class="bar ${r.level === 'over' ? 'over' : r.level === 'ok' ? '' : 'gold'}"><i style="width:${w}%"></i><span class="mark" style="left:${evenPace.toFixed(1)}%"></span></span>
      <span class="foot ${r.level === 'over' ? 'bad' : ''}">${r.level === 'over' ? `Over by ${ctx.money(-r.left)}` : `${ctx.money(r.left)} left`}</span>
    </button>`;
  }).join('');
  return `<section class="card"><h2>Budgets · ${esc(monthLabel(key))} <button class="card-link right" data-act="budget-set">Edit</button></h2>
    <p class="muted small" style="margin-top:0">${ctx.money(st.spent)} of ${ctx.money(st.budget)} · ${st.left >= 0 ? `${ctx.money(st.left)} left` : `<b class="expense">${ctx.money(-st.left)} over</b>`} · ${st.daysLeft} day${st.daysLeft === 1 ? '' : 's'} to go. The line marks an even pace.</p>
    ${rows}${subs ? `<p class="muted small" style="margin:14px 0 6px">Subcategories</p>${subs}` : ''}
    <div style="margin-top:12px">${MoneyB2.suggestButton()}</div>
    ${BudgetAuto.budgetAutoOn(ctx.state) ? `<p class="muted small" style="margin:12px 0 0" data-testid="budget-auto-on">🔄 They set themselves on the 1st from your last 3 months. <button type="button" class="linkish" data-act="budget-auto-off">Stop</button></p>` : `<div class="btns" style="margin-top:12px"><button type="button" class="btn" data-act="budget-auto-on" data-testid="budget-auto-start">🔄 Let them set themselves every month</button></div>`}</section>`;
}

function budgetSheet() {
  const { state } = ctx;
  const key = monthKey(todayISO());
  const cats = state.settings.categories.filter((c) => c.type === 'expense');
  const avg = Object.fromEntries(cats.map((c) => [c.id, M.averageSpend(state, c.id, key, 3)]));
  const round50 = (x) => Math.ceil(x / 5000) * 5000;
  // Subcategories you spend in (3-month average) can have their own budget too.
  const subAvg = Object.fromEntries([...T.monthlyAverage(state, `${key}-01`, (t) => T.subOf(state, t)?.id || null, 3).avg]);
  ctx.openSheet(`<h3>Monthly budgets <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <form id="budget-form" novalidate>
      <p class="muted small" style="margin-top:0">Leave empty for no limit. Amounts in ${esc(base())} per month; "avg" is what you spent on average in the last 3 months (tap it to use it).</p>
      <div class="budget-list">${cats.map((c) => `<label class="budget-edit">
        <span class="n">${c.emoji ? `<span class="ci">${esc(c.emoji)}</span>` : ctx.dot(ctx.catColor(c.id))}${esc(c.name)}</span>
        ${avg[c.id] ? `<button type="button" class="card-link" data-fill="${esc(c.id)}" data-v="${round50(avg[c.id])}">avg ${ctx.money(avg[c.id], { compact: true })}</button>` : '<span></span>'}
        <input type="text" inputmode="decimal" id="b-${esc(c.id)}" value="${c.budget ? esc(centsToPlain(c.budget)) : ''}" placeholder="no limit" aria-label="Budget for ${esc(c.name)}">
      </label>${T.subsOf(state, c.id).filter((x) => x.budget > 0 || subAvg[x.id]).map((x) => `<label class="budget-edit budget-edit-sub">
        <span class="n">${x.emoji ? `<span class="ci">${esc(x.emoji)}</span>` : ''}${esc(x.name)}</span>
        ${subAvg[x.id] ? `<button type="button" class="card-link" data-fill="${esc(x.id)}" data-v="${round50(subAvg[x.id])}">avg ${ctx.money(subAvg[x.id], { compact: true })}</button>` : '<span></span>'}
        <input type="text" inputmode="decimal" id="b-${esc(x.id)}" data-sub-budget="${esc(x.id)}" value="${x.budget ? esc(centsToPlain(x.budget)) : ''}" placeholder="no limit" aria-label="Budget for ${esc(x.name)}">
      </label>`).join('')}`).join('')}</div>
      <div class="btns" style="margin-top:14px"><button type="button" class="btn" data-fill-all>Use my averages for empty ones</button><button type="submit" class="btn primary">Save budgets</button></div>
    </form>`, (sheet) => {
    sheet.addEventListener('click', (e) => {
      const one = e.target.closest('[data-fill]');
      if (one) { sheet.querySelector(`#b-${CSS.escape(one.dataset.fill)}`).value = centsToPlain(Number(one.dataset.v)); return; }
      if (e.target.closest('[data-fill-all]')) {
        for (const b of sheet.querySelectorAll('[data-fill]')) {
          const input = sheet.querySelector(`#b-${CSS.escape(b.dataset.fill)}`);
          if (!input.value.trim()) input.value = centsToPlain(Number(b.dataset.v));
        }
      }
    });
    sheet.querySelector('#budget-form').addEventListener('submit', (e) => {
      e.preventDefault();
      let n = 0;
      for (const c of cats) {
        const v = evalAmount(sheet.querySelector(`#b-${CSS.escape(c.id)}`).value) || 0;
        const next = v > 0 ? v : null;
        if ((c.budget || null) !== next) { c.budget = next; M.touch(c); BudgetAuto.markManual(state, c.id, todayISO()); }
        if (next) n++;
      }
      for (const input of sheet.querySelectorAll('[data-sub-budget]')) {
        const v = evalAmount(input.value) || 0;
        const sub = T.subById(state, input.dataset.subBudget);
        if (sub && (sub.budget || null) !== (v > 0 ? v : null)) T.renameSub(state, sub.id, { budget: v > 0 ? v : null });
        if (v > 0) n++;
      }
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(n ? `${n} budget${n === 1 ? '' : 's'} set` : 'No budgets set');
    });
  });
}

// "Confirm what's regular": every income and bill that looks monthly in the log, in one
// sheet with ticks (incomes ticked first: they're what keeps the forecast honest).
// Ticked ones become monthly rules; "Not regular" hides one for good (settings.regularHidden).
export function openRegularSheet() {
  const { state } = ctx;
  const today = todayISO();
  const list = R.regularCandidates(state, today);
  if (!list.length) { Pay.openPaySheet(); return; }
  const row = (c, i) => `<div class="reg-row" data-key="${esc(c.key)}">
      <input type="checkbox" id="reg-${i}" ${c.type === 'income' || c.months >= 4 ? 'checked' : ''} aria-label="Regular: ${esc(c.note || catOf(c.category).name)}">
      <label for="reg-${i}" class="reg-t"><span class="av" style="--c:${ctx.catColor(c.category)}" aria-hidden="true">${initial(catOf(c.category).name)}</span>
        <span><b>${esc(c.note || catOf(c.category).name)}</b><span class="muted small">${c.note ? `${esc(catOf(c.category).name)} · ` : ''}around day ${c.day} · ${c.months} of the last 4 months · next ${esc(shortDay(c.start))}</span></span></label>
      <input type="text" inputmode="decimal" class="reg-amt ${c.type === 'income' ? 'income' : ''}" value="${esc(centsToPlain(c.amount))}" aria-label="Usual amount">
      <span class="muted small">${esc(c.currency || base())}</span>
      <button type="button" class="card-link" data-reg-hide title="It isn't regular: don't suggest it again">Not regular</button>
    </div>`;
  const incomes = list.filter((c) => c.type === 'income');
  const bills = list.filter((c) => c.type !== 'income');
  ctx.openSheet(`<h3>Confirm what's regular <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <form id="reg-form" novalidate>
      <p class="muted small" style="margin-top:0">These show up every month in your log. Tick the ones that will keep coming, fix the usual amount if needed, and Plan and Future will count them on their day.</p>
      ${incomes.length ? `<h4 class="reg-h">Money coming in</h4><div class="reg-list">${incomes.map((c) => row(c, list.indexOf(c))).join('')}</div>` : ''}
      ${bills.length ? `<h4 class="reg-h">Bills and payments</h4><div class="reg-list">${bills.map((c) => row(c, list.indexOf(c))).join('')}</div>` : ''}
      <p id="reg-msg" class="muted small" role="status"></p>
      <div class="btns"><button type="submit" class="btn primary">Add ticked ones</button></div>
    </form>`, (sheet) => {
    sheet.addEventListener('click', (e) => {
      const hide = e.target.closest('[data-reg-hide]');
      if (!hide) return;
      const r = hide.closest('.reg-row');
      state.settings.regularHidden = { ...(state.settings.regularHidden || {}), [r.dataset.key]: today };
      state.settings.updatedAt = Date.now();
      ctx.commit({ quiet: true });
      r.remove();
    });
    sheet.querySelector('#reg-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const now = Date.now();
      const added = [];
      for (const r of sheet.querySelectorAll('.reg-row')) {
        if (!r.querySelector('input[type=checkbox]').checked) continue;
        const c = list.find((x) => x.key === r.dataset.key);
        const amount = evalAmount(r.querySelector('.reg-amt').value);
        if (!c || !(amount > 0)) continue;
        state.recurring.push(R.ruleFrom(c, { id: M.uid(), now, amount }));
        added.push(c);
      }
      if (!added.length) { sheet.querySelector('#reg-msg').textContent = 'Tick at least one, or close this.'; return; }
      ctx.commit();
      ctx.closeSheet();
      const inc = added.filter((c) => c.type === 'income').length;
      ctx.toast(`${added.length} added to Plan${inc ? `: the forecast now counts ${inc === 1 ? 'your income' : `${inc} incomes`} on their day` : ''}`, 'Undo', () => ctx.undo());
    });
  });
}

// Small "Coming up" card for the dashboard.
export function homeCard() {
  const { state } = ctx;
  if (!(state.recurring || []).length) return '';
  const today = todayISO();
  const up = R.upcomingItems(state, today, 14).slice(0, 4);
  const confirm = Repeating.toConfirmCard();
  if (!up.length) return confirm;
  return `${confirm}<section class="card"><h2>Coming up <button class="card-link right" data-go="plan">Plan</button></h2>
    <div class="list">${up.map((x) => itemRow(x, today)).join('')}</div></section>`;
}

// ---------- Subscription finder ----------

// Payments that come back every month at about the same amount, which you
// never set up as recurring: what they cost a year, and two actions.
function subsFinderCard(state, today) {
  const found = findSubscriptions(state, today);
  if (!found.length) return '';
  const active = found.filter((s) => !s.cancelled);
  const yearly = active.reduce((a, s) => a + s.yearly, 0);
  const row = (s) => {
    const freqWord = s.every === 'year' ? 'about yearly' : 'about monthly';
    const badges = `${s.every === 'year' ? ' <span class="st-chip ok">Yearly</span>' : ''}${s.priceHistory?.hiked ? ` <span class="st-chip warn">↑ +${Math.round(s.priceHistory.deltaPct * 100)}%</span>` : ''}`;
    return `<div class="tx rec-row sub-found${s.cancelled ? ' is-cancelled' : ''}">
    <span class="av" style="--c:${ctx.catColor(s.category)}" aria-hidden="true">${initial(s.name)}</span>
    <span class="t"><b>${esc(s.name)}${badges}</b><span>${formatMoney(s.amount, s.currency)} ${freqWord} · ${s.count} times since ${esc(shortDay(s.first))}${s.cancelled ? ` · cancelled ${esc(shortDay(s.cancelledOn))}` : ` · next around ${esc(shortDay(s.next))}`}</span></span>
    <span class="sub-year"><b class="money">${formatMoney(s.yearly, base(), { compact: true })}</b><small class="muted">a year</small></span>
    <span class="sub-acts">${s.cancelled
    ? `<button type="button" class="btn small" data-act="sub-uncancel" data-key="${esc(s.key)}">Undo</button>`
    : `<button type="button" class="btn small" data-act="sub-cancel" data-key="${esc(s.key)}">Mark as cancelled</button><button type="button" class="btn small primary" data-act="sub-make-rec" data-key="${esc(s.key)}">Make recurring</button><button type="button" class="icon-btn" data-act="sub-hide" data-key="${esc(s.key)}" title="Not a subscription" aria-label="Not a subscription">✕</button>`}</span>
  </div>`;
  };
  return `<section class="card sub-finder"><h2>Looks like subscriptions</h2>
    <p class="muted small">Same payee, a similar amount, monthly or yearly. ${active.length ? `Together about <b>${formatMoney(yearly, base(), { compact: true })}</b> a year.` : ''}</p>
    <div class="list">${found.map(row).join('')}</div></section>`;
}

// ---------- Main View ----------

// Three tabs on Plan → Next 90 days, some with their own small tabs. ctx.ui.planTab is still
// the small tab's id (other screens open 'repeating', 'budgets', 'subtable'…), so old links
// keep working. "Big plans" moved to Plan → This year (js/screens/thisyear.js).
export const PLAN_GROUPS = [
  { id: 'coming', name: 'Coming up', tabs: [] },
  { id: 'bills', name: 'Bills & subscriptions', tabs: [['subtable', 'Subscriptions'], ['repeating', 'All repeating'], ['yearly', 'Keep or cancel'], ['subs', 'What if']] },
  { id: 'budgets', name: 'Budgets', tabs: [] },
];
const OLD = { calendar: 'coming', forecast: 'coming' };
export function planGroup(tab) {
  const t = OLD[tab] || tab;
  return PLAN_GROUPS.find((g) => g.id === t || g.tabs.some(([id]) => id === t)) || PLAN_GROUPS[0];
}

// One plain line on top: fine until when, or when money gets tight and what to do (js/planverdict.js).
function verdictLine(state, today) {
  const savings = M.accountValues(state)
    .filter((x) => !x.account.archived && (x.account.savings || x.account.kind === 'savings') && x.inBase > 0)
    .reduce((a, x) => a + x.inBase, 0);
  const age = balanceAge(state, today);
  const v = planVerdict(forecast(state, today, { days: 90 }), { floor: floorOf(state), savings, currency: base(), checked: age?.days });
  return v ? `<p class="plan-verdict tone-${v.tone}" data-testid="plan-verdict">${esc(v.text)}${v.sub ? ` <span class="muted small" data-testid="plan-fresh">· ${esc(v.sub)}</span>` : ''}</p>` : '';
}

function accountReadinessHTML(state, today) {
  const list = accountFundingReadiness(state, today, { days: 30 });
  if (!list.length) return '';
  const fmtA = (c, cur) => formatMoney(lei(c), cur);
  const shortCount = list.filter((x) => x.status === 'short').length;
  return `<section class="card plan-readiness" data-testid="plan-readiness">
    <h2>Account readiness <span class="right muted small">${shortCount ? `<b class="expense">${shortCount} short</b>` : '30-day bills'}</span></h2>
    <div class="pr-acc-list">${list.map((a) => {
      const tone = a.status === 'short' ? 'bad' : a.status === 'tight' ? 'warn' : 'ok';
      const note = a.status === 'short'
        ? `Short <b class="expense">${esc(fmtA(a.shortfall, a.currency))}</b> by ${esc(shortDay(a.firstShortDate))}`
        : a.status === 'tight'
          ? `Tight: lowest ${esc(fmtA(a.minBalance, a.currency))}`
          : `Covered · ${esc(fmtA(a.minBalance, a.currency))} left after`;
      return `<div class="pr-acc pr-acc-${tone}" data-testid="plan-readiness-row">
        <div class="pr-acc-top"><b>${esc(a.name)}</b><span class="muted small">${a.billCount} bill${a.billCount === 1 ? '' : 's'} · ${esc(fmtA(a.billsOut, a.currency))}</span></div>
        <div class="pr-acc-bar"><i style="width:${a.coveragePct}%"></i></div>
        <div class="pr-acc-foot">
          <span class="small">${note}</span>
          ${a.status === 'short' ? `<button type="button" class="btn sm primary" data-act="plan-topup" data-to="${esc(a.id)}" data-amount="${a.shortfall}" data-cur="${esc(a.currency)}">Top up</button>` : `<span class="muted small">Now ${esc(fmtA(a.balance, a.currency))}</span>`}
        </div>
      </div>`;
    }).join('')}</div>
  </section>`;
}

// Coming up: answers, what to do, the forecast and one list of what's ahead.
function comingTab(state, today, due, up, sugg) {
  if (!ctx.ui.fcDays) ctx.ui.fcDays = 90;
  const d = planData(state, today);
  const bills = up.filter((x) => x.rule.type === 'expense').reduce((a, x) => a + (inBase(x.rule) || 0), 0);
  const budget = M.budgetStatus(state, monthKey(today), today);
  const conc = billConcentration(state, today, { days: 30 });
  const maxWeek = Math.max(1, ...conc.weeks.map((w) => w.amount));
  const weekBars = conc.heaviest ? `<div class="plan-weeks" data-testid="plan-weeks">
    <div class="pw-head"><span class="muted small">Bill concentration (30d)</span><b class="small">Peak: ${esc(conc.heaviest.label)}</b></div>
    <div class="pw-grid">${conc.weeks.map((w) => `<div class="pw-col${w === conc.heaviest ? ' peak' : ''}" title="${esc(w.label)}: ${esc(ctx.money(lei(w.amount)))} (${w.count} bill${w.count === 1 ? '' : 's'})">
      <span class="pw-track"><i style="height:${w.amount ? Math.max(12, Math.round((w.amount / maxWeek) * 100)) : 0}%"></i></span>
      <small>${esc(w.label.replace('Days ', ''))}</small>
    </div>`).join('')}</div>
  </div>` : '';
  const side = `${due.length ? `<section class="card">
      <h2>Due now <span class="right muted">${due.length}</span></h2>
      ${due.length > 1 ? `<div class="plan-due-all" data-testid="plan-due-all"><button class="btn sm primary" data-act="plan-due-all" data-kind="log">Mark all ${due.length} as done</button><button class="btn sm" data-act="plan-due-all" data-kind="skip">Skip all</button></div>` : ''}
      <div class="list">${due.map((x) => itemRow(x, today, { due: true })).join('')}</div>
    </section>` : ''}
    ${accountReadinessHTML(state, today)}
    <section class="card plan-side-sum"><h2>This month</h2>
      <div class="kv"><span>Bills, next 30 days</span><b class="expense">${ctx.money(bills)}</b></div>
      ${conc.monthlyIncome > 0 ? `<div class="kv"><span>Fixed-cost ratio</span><b class="${conc.ratio > 0.6 ? 'expense' : ''}">${Math.round(conc.ratio * 100)}% of regular pay</b></div>` : ''}
      ${budget?.total ? `<div class="kv"><span>Budgets</span><b>${ctx.money(budget.spent || 0)} of ${ctx.money(budget.total)}</b></div>` : ''}
      ${weekBars}
      <div class="plan-side-links"><button class="card-link" data-act="plan-tab" data-tab="subtable">Bills & subscriptions</button><button class="card-link" data-act="plan-tab" data-tab="budgets">Budgets</button></div>
    </section>
    ${sugg.length ? `<section class="card">
      <h2>Looks regular <button class="btn sm right" data-act="regular-open">Confirm all</button></h2>
      <div class="list">${sugg.map((x) => `<div class="tx rec-row"><span class="av" style="--c:${ctx.catColor(x.tx.category)}" aria-hidden="true">${initial(catOf(x.tx.category).name)}</span>
        <span class="t"><b>${esc(x.tx.note)}</b><span>${x.months} of the last 4 months · ${formatMoney(x.tx.amount, x.tx.currency || base())}</span></span>
        <button class="btn sm" data-act="rec-from" data-id="${esc(x.tx.id)}">Make recurring</button></div>`).join('')}</div>
    </section>` : ''}`;
  // One message on top: Do now when there is something to do, else the verdict line.
  const urgent = doNow(d.t, { floor: d.floor, today, cycles: d.cyc }).some((x) => x.act === 'move');
  // Top to bottom: the answer (verdict + three figures), then the parts you can put in your
  // own order (Arrange this page): what to do, the forecast, what's coming beside what's due,
  // the small calendar, the setup questions.
  const hero = `${urgent ? '' : verdictLine(state, today)}${answersHTML(d, today)}`;
  const setup = planSetup(state, today);
  const nudge = setup.total && !setup.complete ? `<button type="button" class="plan-setup-nudge" data-act="plan-setup-go" data-testid="plan-setup-nudge"><b>${setup.done} of ${setup.total}</b> plan questions answered. Until they are, some numbers here are guesses. <u>Answer them</u></button>` : '';
  const page = `${hero ? `<section class="card plan-hero" data-testid="plan-hero">${hero}</section>` : ''}${nudge}
    ${mark('donow')}${doNowHTML(d, today)}
    ${mark('forecast')}${forecastCard(d, today)}
    ${mark('coming')}<div class="plan-coming">
      <div class="plan-coming-main">${agendaHTML(d)}</div>
      <div class="plan-coming-side">${side}</div>
    </div>
    ${mark('calendar')}${calendarCard({ small: true })}
    ${mark('setup')}${setupCardHTML(d, today)}`;
  return `${Arrange.pageHTML('plan', page)}${Arrange.footHTML('plan')}`;
}

/** Plan → Next 90 days: the parts "Arrange this page" lists, in their usual order. */
const PLAN_SECTIONS = [['donow', 'Do now'], ['forecast', 'Forecast'], ['coming', 'Coming up and due now'], ['calendar', 'Calendar and bills this month'], ['setup', 'Set up your plan']];

export function view() {
  const { state } = ctx;
  const today = todayISO();
  const due = R.dueItems(state, today);
  const up = R.upcomingItems(state, today, 30);
  const all = [...(state.recurring || [])];
  const scheduled = all.filter((r) => r.every === 'once' && !r.lastDone).sort((a, b) => a.start.localeCompare(b.start));
  const rules = all.filter((r) => r.every !== 'once').sort((a, b) => Number(a.paused) - Number(b.paused) || a.type.localeCompare(b.type) || b.amount - a.amount);
  const sugg = R.suggestions(state, today).filter((x) => !(state.settings.incomeManual && x.tx.type === 'income')).slice(0, 5);

  SubTable.init();
  Planned.init();
  Debts.init();
  Life.init();
  const group = planGroup(ctx.ui.planTab || 'coming');
  const tab = group.tabs.length ? (group.tabs.some(([id]) => id === ctx.ui.planTab) ? ctx.ui.planTab : group.tabs[0][0]) : group.id;
  const expenseRules = rules.filter((r) => r.type === 'expense');

  let tabContent = '';
  switch (tab) {
    case 'coming':
      tabContent = comingTab(state, today, due, up, sugg);
      break;
    case 'budgets':
      tabContent = budgetCard() + Budgets.cards();
      break;
    case 'repeating':
      tabContent = Repeating.tab();
      break;
    case 'yearly':
      tabContent = MoneyB2.subsTab();
      break;
    case 'subtable':
      tabContent = subsFinderCard(state, today) + SubTable.tab();
      break;
    case 'planned':
      tabContent = Planned.tab();
      break;
    case 'debts':
      tabContent = Debts.tab();
      break;
    case 'life':
      tabContent = Life.tab();
      break;
    default:
      tabContent = subsFinderCard(state, today) + subscriptionsTab(state, today, rules, scheduled);
      break;
  }

  return `
    <header class="top">
      <div>
        <h1>Plan</h1>
        <div class="sub">The next 90 days: what comes in, what goes out, and your bills and budgets</div>
      </div>
      <div class="top-actions">
        <details class="plan-add" data-testid="plan-add"><summary class="btn primary">+ Add</summary>
          <div class="plan-add-menu" role="menu">
            <button class="btn" role="menuitem" data-act="pay-open">Your pay (when and how much)</button>
            <button class="btn" role="menuitem" data-act="rec-new">Repeating bill or income</button>
            <button class="btn" role="menuitem" data-act="rec-once">One payment on a date</button>
            <button class="btn" role="menuitem" data-act="regular-open">Confirm what's regular</button>
          </div></details>
      </div>
    </header>

    <div class="chips plan-tabs plan-groups" role="tablist">
      ${PLAN_GROUPS.map((g) => {
    const badge = g.id === 'coming' && due.length ? ` <span class="tab-badge bad">${due.length} due</span>` : g.id === 'bills' && expenseRules.length ? ` <span class="tab-badge">${expenseRules.length}</span>` : '';
    return `<button class="chip" role="tab" data-act="plan-tab" data-tab="${g.tabs.length ? (g.id === group.id ? tab : g.tabs[0][0]) : g.id}" aria-pressed="${g.id === group.id}" data-testid="plan-group-${g.id}">${esc(g.name)}${badge}</button>`;
  }).join('')}
    </div>
    ${group.tabs.length ? `<div class="seg plan-subtabs">${group.tabs
    .filter(([id]) => id !== 'debts' || Debts.hasDebts(state) || tab === 'debts')
    .map(([id, name]) => `<button type="button" data-act="plan-tab" data-tab="${id}" aria-pressed="${tab === id}" data-testid="plan-tab-${id}">${esc(name)}</button>`).join('')}</div>` : ''}

    <div class="plan-tab-body">
      ${tabContent}
    </div>
  `;
}

// ---------- Logging ----------

// The record for one date of a rule. A rule in another currency than its account (a salary in
// USD that lands on an MDL card) is saved in the account's currency, converted with today's
// rate, and remembers what it was (`orig`, like a record typed in another currency). null = no rate.
function txFor(rule, date, id) {
  const accCur = M.account(ctx.state, rule.account)?.currency || rule.currency;
  if (rule.currency === accCur) {
    const rate = rule.currency === base() ? 1 : ctx.suggestedRate(rule.currency);
    return rate ? R.makeTx(rule, date, { id, rate }) : null;
  }
  const e = R.effective(rule, date);
  const amt = e?.amount ?? rule.amount;
  const raw = convert(amt, rule.currency, accCur, ctx.state.rates);
  const conv = raw == null ? null : withFee(raw, fxFee(ctx.state), rule.type === 'income'); // the bank's conversion fee (js/fees.js)
  const rate = accCur === base() ? 1 : ctx.suggestedRate(accCur);
  if (conv == null || !rate) return null;
  const tx = R.makeTx({ ...rule, currency: accCur }, date, { id, rate, accountAmount: conv });
  tx.orig = { amount: amt, currency: rule.currency, rate: Math.round((conv / amt) * 10000) / 10000 };
  return tx;
}

function logNow(rule, date) {
  const { state } = ctx;
  const id = txId(rule, date);
  if (!state.tx.some((t) => t.id === id)) {
    const tx = txFor(rule, date, id);
    if (!tx) { logWithSheet(rule, date); return; }
    // Logged on purpose after it was taken back: newer than that deletion on every device (js/archive.js buried).
    if (state.deleted[id]) tx.updatedAt = Math.max(tx.updatedAt, state.deleted[id]) + 1;
    state.tx.push(tx);
    delete state.deleted[id];
  }
  R.markDone(rule, date);
  ctx.ui.flashId = id;
  ctx.commit();
  ctx.toast(`Logged ${titleOf(rule)} ${ruleMoney(rule)}`, 'Undo', () => ctx.undo());
}

function logWithSheet(rule, date) {
  ctx.openTxSheet(null, {
    type: rule.type,
    amountText: centsToPlain(rule.amount),
    note: rule.note,
    category: rule.category,
    account: rule.account,
    date,
    personName: M.person(ctx.state, rule.person)?.name || '',
    fromRule: { id: rule.id, date, txId: txId(rule, date) },
  });
}

function skip(rule, date) {
  R.markDone(rule, date);
  ctx.commit();
  ctx.toast(`Skipped ${titleOf(rule)} on ${dayLabel(date)}`, 'Undo', () => ctx.undo());
}

// Rules set to "log by itself": add every due date
const id0 = (rule, id) => id.startsWith(`rec-${rule.id}-`);

export function runAuto() {
  const { state } = ctx;
  if (ctx.DEMO || state._sealed) return 0;
  let n = 0;
  const added = [];
  for (const { rule, date } of R.dueItems(state, todayISO())) {
    if (!rule.auto) continue;
    const id = txId(rule, date);
    const tx = !state.tx.some((t) => t.id === id) && !state.deleted[id] ? txFor(rule, date, id) : null;
    if (!state.tx.some((t) => t.id === id) && !state.deleted[id] && !tx) continue; // no rate yet: try again later
    if (tx) { state.tx.push(tx); added.push(id); n++; }
    R.markDone(rule, date);
  }
  if (n) {
    ctx.commit();
    const one = added.length === 1 ? state.recurring.find((r) => id0(r, added[0])) : null;
    ctx.toast(one ? `Added ${titleOf(one)} ${ruleMoney(one)}` : `Added ${n} repeating record${n === 1 ? '' : 's'}`, 'Undo', () => { Repeating.undoAdded(added); ctx.toast('Taken back'); });
  }
  return n;
}

export function initPlan() {
  setTimeout(runAuto, 1500);
  setInterval(runAuto, 60 * 60000);
  bindZoom();
  bindItemDrag();
  bindPlanKeys();
}

// Drag across the forecast (mouse or pen) to zoom into those days. A plain click still picks
// a day; on a touch screen dragging scrolls the page, so there the chips change the range.
function bindZoom() {
  if (typeof document === 'undefined') return;
  function guide(box,point) {
    const cursor = box.closest('.plan-fc')?.querySelector('.flow-guide');
    if (!cursor) return;
    cursor.hidden = !point;
    if (point) {
      const n = ctx.ui.fcView.t.points.length;
      const z = zoomOf(n) || {a:0,b:n-1};
      cursor.style.left = 100*(Number(point.dataset.n)-z.a)/(z.b-z.a)+'%';
    }
  }
  document.addEventListener('pointerover',e=>{
    const box=e.target.closest?.('.plan-chart');
    if (box) guide(box,e.target.closest('.chart-point'));
  });
  document.addEventListener('pointerout',e=>{
    const box=e.target.closest?.('.plan-chart');
    if (box && !box.contains(e.relatedTarget)) guide(box,null);
  });
  let touch;
  document.addEventListener('touchstart', e => {
    touch = e.touches.length === 1 && e.target.closest?.('.plan-chart') ? e.touches[0] : null;
  }, {passive:true});
  document.addEventListener('touchend', e => {
    if (!touch || e.touches.length) return;
    const dx = e.changedTouches[0].clientX - touch.clientX;
    const dy = e.changedTouches[0].clientY - touch.clientY;
    touch = null;
    if (Math.abs(dx) < Math.max(54, 2*Math.abs(dy))) return;
    const steps = [7,30,60,90,365];
    const pts = ctx.ui.fcView?.t?.points;
    if (!pts?.length) return;
    const days = steps[steps.indexOf(pts.length-1) + (dx < 0 ? 1 : -1)];
    if (days) document.querySelector(`[data-act="fc-days"][data-n="${days}"]`)?.click();
  }, {passive:true});
  let drag = null;
  const dayAt = (x, y) => { const g = document.elementFromPoint(x, y)?.closest?.('.plan-chart[data-zoomable] .chart-point[data-n]'); return g ? Number(g.dataset.n) : null; };
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const box = e.target.closest?.('.plan-chart[data-zoomable]');
    const n = box ? dayAt(e.clientX, e.clientY) : null;
    if (n == null) return;
    const r = box.getBoundingClientRect();
    drag = { box, n, x: e.clientX, left: r.left, y: r.top + r.height / 2, sel: null };
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.sel && Math.abs(dx) < 8) return;
    if (!drag.sel) { drag.sel = document.createElement('div'); drag.sel.className = 'plan-zoom-sel'; drag.box.appendChild(drag.sel); }
    const r = drag.box.getBoundingClientRect();
    const a = Math.max(r.left, Math.min(drag.x, e.clientX));
    const b = Math.min(r.right, Math.max(drag.x, e.clientX));
    drag.sel.style.left = `${a - r.left}px`;
    drag.sel.style.width = `${Math.max(0, b - a)}px`;
  });
  const end = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.sel) return;
    d.sel.remove();
    const r = d.box.getBoundingClientRect();
    const m = dayAt(Math.max(r.left + 2, Math.min(r.right - 2, e.clientX)), d.y);
    if (m == null || Math.abs(m - d.n) < 2) return;
    ctx.ui.fcZoom = { a: Math.min(d.n, m), b: Math.max(d.n, m) };
    // The click that ends the drag must not pick a day, but expire it on the next tick so releasing outside never swallows a later click.
    const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    document.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => { document.removeEventListener('click', swallow, true); ctx.render(); }, 0);
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', () => { drag?.sel?.remove(); drag = null; });
}

// ---------- Add / edit ----------

export function editRule(existing = null, preset = {}) {
  const { state } = ctx;
  const accounts = M.activeAccounts(state);
  const matchingAccount = preset.currency ? accounts.find((a) => a.currency === preset.currency) : null;
  const defaultAccount = matchingAccount?.id || accounts[0]?.id;

  const r = existing ? { ...existing } : {
    type: 'expense',
    every: 'month',
    start: todayISO(),
    account: defaultAccount,
    category: null,
    note: '',
    auto: false,
    amount: 0,
    ...preset,
  };
  let amountText = r.amount ? centsToPlain(r.amount) : '';

  const html = () => {
    const cats = state.settings.categories.filter((c) => c.type === r.type);
    if (!cats.some((c) => c.id === r.category)) r.category = cats.find((c) => c.id === (r.type === 'income' ? 'work' : 'home'))?.id || cats[0]?.id;
    const cur = r.currency || M.account(state, r.account)?.currency || base();
    return `<div class="grab"></div><form id="rec-form" novalidate>
      <h3>${r.every === 'once' ? (existing ? 'Edit scheduled payment' : 'Schedule a payment') : existing ? 'Edit subscription / recurring' : 'New subscription / recurring'} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
      <div class="seg two" role="group" aria-label="Type"><button type="button" data-type="expense" aria-pressed="${r.type === 'expense'}">I pay (Subscription / Bill)</button><button type="button" data-type="income" aria-pressed="${r.type === 'income'}">I get paid (Income / Retainer)</button></div>
      <div class="amount-input"><input id="rec-amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(amountText)}" aria-label="Amount"><span class="cur">${esc(cur)}</span></div>
      <label class="field"><span>Name</span><input id="rec-note" type="text" value="${esc(r.note)}" placeholder="${r.type === 'income' ? 'e.g. salary, US client retainer' : 'e.g. ChatGPT Plus, Claude, Netflix, Rent'}"></label>
      <div class="row2">
        <label class="field"><span>Category</span><select id="rec-cat">${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === r.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field"><span>${r.type === 'income' ? 'Into' : 'Paid from'}</span><select id="rec-acc">${accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === r.account ? 'selected' : ''}>${esc(a.name)} · ${esc(a.currency)}</option>`).join('')}</select></label>
      </div>
      <div class="row2">
        <label class="field"><span>How often</span><select id="rec-every">${R.FREQS.map((f) => `<option value="${f.id}" ${f.id === r.every ? 'selected' : ''}>${f.label}</option>`).join('')}</select></label>
        <label class="field"><span>${r.every === 'once' ? 'On' : existing ? 'Counting from' : 'Next (or first) date'}</span><input id="rec-start" type="date" value="${esc(r.start)}"></label>
      </div>
      ${Repeating.customFields(r)}
      ${r.every === 'once' ? '' : `<label class="field"><span>Ends (optional)</span><input id="rec-end" type="date" value="${esc(r.end || '')}"></label>`}
      <label class="field check"><input type="checkbox" id="rec-auto" ${r.auto ? 'checked' : ''}><span>Add it by itself on the day (for fixed amounts). Off: it waits in &quot;To confirm&quot; and asks you.</span></label>
      ${existing ? `<label class="field check"><input type="checkbox" id="rec-paused" ${r.paused ? 'checked' : ''}><span>Paused</span></label>` : ''}
      <p class="lock-msg" id="rec-msg" role="alert"></p>
      <div class="btns">${existing ? '<button type="button" class="btn danger" data-act="rec-delete">Delete</button>' : ''}<button type="submit" class="btn primary">${existing ? 'Save' : 'Add'}</button></div>
    </form>`;
  };

  const read = (sheet) => {
    const v = (id) => sheet.querySelector(id);
    amountText = v('#rec-amount').value;
    r.note = v('#rec-note').value;
    r.category = v('#rec-cat').value;
    r.account = v('#rec-acc').value;
    r.every = v('#rec-every').value;
    Repeating.readCustom(sheet, r);
    r.start = v('#rec-start').value || r.start;
    r.end = v('#rec-end')?.value || null;
    r.auto = v('#rec-auto').checked;
    if (v('#rec-paused')) r.paused = v('#rec-paused').checked;
  };

  ctx.openSheet('', (sheet) => {
    const paint = () => { sheet.innerHTML = html(); };
    paint();
    if (!existing) sheet.querySelector('#rec-amount').focus();
    sheet.addEventListener('change', (e) => { if (e.target.id === 'rec-acc' || e.target.id === 'rec-every' || e.target.id === 'rec-unit') { read(sheet); paint(); } });
    sheet.addEventListener('click', (e) => {
      const seg = e.target.closest('.seg button');
      if (seg && seg.dataset.type !== r.type) { read(sheet); r.type = seg.dataset.type; paint(); return; }
      if (e.target.closest('[data-act="rec-delete"]')) {
        state.recurring = state.recurring.filter((x) => x.id !== existing.id);
        state.deleted[existing.id] = Date.now();
        ctx.commit();
        ctx.closeSheet();
        ctx.toast(`${titleOf(existing)} removed. Records already logged stay.`);
      }
    });
    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      read(sheet);
      const msg = sheet.querySelector('#rec-msg');
      const amount = evalAmount(amountText);
      if (!amount || amount <= 0) { msg.textContent = 'Enter an amount bigger than 0.'; return; }
      if (r.end && r.end < r.start) { msg.textContent = 'The end date is before the first date.'; return; }
      const now = Date.now();
      const chosenCur = M.account(state, r.account)?.currency || r.currency || base();
      const rule = { ...r, amount, note: r.note.trim(), currency: chosenCur, updatedAt: now };
      if (existing) {
        if (rule.start !== existing.start || rule.every !== existing.every) rule.lastDone = null;
        state.recurring = state.recurring.map((x) => (x.id === existing.id ? rule : x));
      } else {
        rule.id = M.uid();
        rule.createdAt = now;
        rule.lastDone = rule.lastDone || null;
        state.recurring.push(rule);
      }
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(existing ? 'Saved' : rule.every === 'once' ? `${titleOf(rule)} scheduled for ${dayLabel(rule.start)}${rule.auto ? '; it logs itself that day' : ''}` : `${titleOf(rule)} added: ${freq(rule).short}`);
      runAuto();
    });
  });
}

// Safety floor chips: set it now, or ask for the amount (Custom).
function floorSheetOrSet(kind) {
  const today = todayISO();
  if (kind !== 'custom') { applyFloor(ctx.state, today, { kind }); ctx.commit(); return; }
  const cur = floorPick(ctx.state);
  ctx.openSheet('', (sheet) => {
    sheet.innerHTML = `<div class="grab"></div><form id="floor-form" novalidate><h3>Safety floor <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
      <p class="muted small">The least you want on your cards and cash. The forecast warns before you'd go under it.</p>
      <div class="amount-input"><input id="floor-amount" type="text" inputmode="decimal" autocomplete="off" value="${esc(cur.kind === 'custom' && cur.amount ? centsToPlain(cur.amount) : '')}" placeholder="0" aria-label="Safety floor"><span class="cur">${esc(base())}</span></div>
      <div class="btns"><button type="submit" class="btn primary">Save</button></div></form>`;
    sheet.querySelector('#floor-amount').focus();
    sheet.addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = evalAmount(sheet.querySelector('#floor-amount').value) || 0;
      applyFloor(ctx.state, today, { kind: amount > 0 ? 'custom' : 'none', amount: Math.max(0, amount) });
      ctx.commit();
      ctx.closeSheet();
    });
  });
}

const findRule = (id) => (ctx.state.recurring || []).find((r) => r.id === id);

function openStress() {
  const today = todayISO();
  const end = addDays(today,365);
  const field = (name,label,attrs='inputmode="decimal"') => `<label class="field">${label}<input name="${name}" ${attrs}></label>`;
  const percent = 'type="number" min="-90" max="100" step="1"';
  ctx.openSheet(`<h2>One year, two paths</h2><p class="muted">Preview only · ${esc(base())}. Leave a field blank to keep your plan.</p>
    <form id="stress-form"><div class="brief-grid">
    ${field('price','Car, home or trip cost')}${field('date','Purchase date',`type="date" required min="${today}" max="${end}" value="${today}"`)}
    ${field('pause','Skip outside income for months (including this month)','type="number" min="0" max="12"')}
    ${field('extra','New monthly income from next month')}
    ${payOn(ctx.state)?'<p>Internal salary continues. Pay yourself controls savings.</p>':field('rate','Set aside on paydays (%)','type="number" min="0" max="100"')}
    ${base()==='MDL'?field('usd','USD vs MDL (%)',percent)+field('eur','EUR vs MDL (%)',percent):''}
    ${field('target','Target for all money')}</div>
    <button class="btn primary">Compare paths</button></form><div id="stress-output" aria-live="polite"></div>`,sheet=>{
    const form = sheet.querySelector('form');
    const out = sheet.querySelector('#stress-output');
    form.onsubmit = e=>{
      e.preventDefault();
      const fields = Object.fromEntries(new FormData(form));
      const opts = {date:fields.date,pause:+fields.pause,rate:fields.rate?+fields.rate/100:null,usd:+fields.usd||0,eur:+fields.eur||0};
      for (const key of ['price','extra','target']) {
        const n = fields[key] ? evalAmount(fields[key]) : 0;
        if (!Number.isSafeInteger(n) || n<0) { out.textContent='Enter a valid positive amount.'; return; }
        opts[key]=n;
      }
      let result;
      try { result = stressPlan(ctx.state,today,opts); }
      catch (error) { out.textContent = error.message; return; }
      const { baseline,trial,before,after,floor } = result;
      const points = baseline.points.map(p=>({label:shortDay(p.date),date:p.date,value:p.value}));
      const row = (title,k,fmt=ctx.money)=>`<tr><th>${title}</th><td>${fmt(before[k])}</td><td>${fmt(after[k])}</td></tr>`;
      out.innerHTML = `<h3>Spending money · floor ${ctx.money(floor)}</h3>
        ${lineChart(points,fmtChart,{label:'Original and preview',width:Math.max(280,out.clientWidth),height:220,yAxis:true,extra:[{points:trial.points.map(p=>p.value),label:'Preview',dash:true,color:'var(--income)'}]})}
        <table class="stress-table"><thead><tr><th>365 days</th><th>Original</th><th>Preview</th></tr></thead><tbody>
        ${row('All money at end','total')}${row('Cash at end','close')}${row('Low','low')}${row('Days below floor','days',String)}${row('To savings','saved')}${opts.target?row('Target reached','reached',String):''}</tbody></table><p class="muted small">Cash can rise if less goes to savings. All money includes both. The preview adjusts savings to protect the floor.</p>`;
      out.scrollIntoView({block:'nearest'});
    };
  });
}

export function onClick(act, el) {
  if (act === 'pc-review') {
    const review=el.closest('.plan-fc').querySelector('.pc-review');
    review.open=true;
    review.querySelector('summary').focus({preventScroll:true});
    review.scrollIntoView({block:'nearest'});
    return true;
  }
  if (act === 'pc-delay') {
    ctx.ui.payDelay=Number(el.dataset.days);
    ctx.ui.planFcMore=true;
    ctx.render();
    document.querySelector('.pc-delays [aria-pressed=true]')?.focus({preventScroll:true});
    return true;
  }
  if (act === 'pc-jump') {
    chooseDay(el,Number(el.dataset.n));
    const slider=el.closest('.plan-fc').querySelector('[data-fc-slider]');
    slider.focus({preventScroll:true});
    slider.scrollIntoView({block:'center'});
    return true;
  }
  if (act === 'pc-month') {
    ctx.ui.payCalendarMonth=el.dataset.key;
    ctx.render();
    const same=document.querySelector(`.pc-nav [data-step="${el.dataset.step}"]:not(:disabled)`);
    (same || document.querySelector('.pc-nav button:not(:disabled)'))?.focus({preventScroll:true});
    return true;
  }
  if (act === 'pc-open') {
    ctx.ui.planMode='spend';
    ctx.ui.planView='line';
    ctx.ui.fcIndex=Number(el.dataset.n);
    delete ctx.ui.fcZoom;
    delete ctx.ui.fcAnchor;
    ctx.render();
    const slider=document.querySelector('[data-fc-slider]');
    slider?.focus({preventScroll:true});
    slider?.scrollIntoView({block:'center'});
    return true;
  }
  if (act === 'stress-open') { openStress(); return true; }
  if (Budgets.onClick(act, el)) return true;
  if (act === 'sub-make-rec' || act === 'sub-cancel' || act === 'sub-uncancel' || act === 'sub-hide') {
    const st = ctx.state;
    const sub = findSubscriptions(st, todayISO()).find((s) => s.key === el.dataset.key);
    if (!sub) return true;
    const now = Date.now();
    if (act === 'sub-make-rec') {
      (st.recurring || (st.recurring = [])).push(recurringFrom(sub, now, M.uid()));
      ctx.toast(`${sub.name}: now a ${sub.every === 'year' ? 'yearly' : 'monthly'} payment in Plan`);
    } else if (act === 'sub-cancel') {
      st.settings.subsCancelled = { ...(st.settings.subsCancelled || {}), [sub.key]: todayISO() };
      ctx.toast(`Marked as cancelled. That saves about ${formatMoney(sub.yearly, base(), { compact: true })} a year.`);
    } else if (act === 'sub-uncancel') {
      const c = { ...(st.settings.subsCancelled || {}) };
      delete c[sub.key];
      st.settings.subsCancelled = c;
    } else {
      st.settings.subsHidden = { ...(st.settings.subsHidden || {}), [sub.key]: true };
    }
    st.settings.updatedAt = now;
    ctx.commit();
    return true;
  }
  if (act === 'plan-tab') {
    ctx.ui.planTab = el.dataset.tab;
    ctx.render();
    return true;
  }
  if (act === 'plan-toggle-presets') {
    ctx.ui.showPresets = !ctx.ui.showPresets;
    ctx.render();
    return true;
  }
  if (act === 'plan-use-preset') {
    const presets = getPresetSubs(ctx.state);
    const p = presets.find((x) => x.name === el.dataset.name) || PRESET_SUBS.find((x) => x.name === el.dataset.name);
    if (p) {
      const cats = ctx.state.settings.categories.filter((c) => c.type === 'expense');
      const matchedCat = cats.find((c) => c.id === p.cat) || cats[0];
      editRule(null, {
        note: p.name,
        amount: p.amount,
        currency: p.currency,
        every: p.every,
        category: matchedCat?.id,
        auto: true,
        start: todayISO(),
      });
    }
    return true;
  }
  if (act === 'plan-toggle-edit-presets') {
    ctx.ui.editingPresets = !ctx.ui.editingPresets;
    ctx.render();
    if (!ctx.ui.editingPresets) {
      ctx.toast('Preset prices saved');
    }
    return true;
  }
  if (act === 'plan-edit-price-one') {
    openEditPresetPriceSheet(el.dataset.name);
    return true;
  }
  if (act === 'plan-reset-presets') {
    resetPresetPrice(ctx.state);
    ctx.commit();
    ctx.toast('All preset prices reset to defaults');
    ctx.render();
    return true;
  }
  if (act === 'plan-reset-one') {
    resetPresetPrice(ctx.state, el.dataset.name);
    ctx.commit();
    ctx.toast(`Reset ${el.dataset.name} to default price`);
    ctx.render();
    return true;
  }
  if (act === 'plan-toggle-select') {
    const id = el.dataset.id;
    if (!ctx.ui.planSelection) ctx.ui.planSelection = new Set();
    if (ctx.ui.planSelection.has(id)) {
      ctx.ui.planSelection.delete(id);
    } else {
      ctx.ui.planSelection.add(id);
    }
    ctx.render();
    return true;
  }
  if (act === 'plan-select-all') {
    const expRules = (ctx.state.recurring || []).filter((r) => r.type === 'expense' && r.every !== 'once');
    ctx.ui.planSelection = new Set(expRules.map((r) => r.id));
    ctx.render();
    return true;
  }
  if (act === 'plan-deselect-all') {
    ctx.ui.planSelection = new Set();
    ctx.render();
    return true;
  }
  if (act === 'plan-select-ai') {
    const aiRules = (ctx.state.recurring || []).filter((r) => r.type === 'expense' && r.every !== 'once' && getSubGroup(r, catOf(r.category).name).id === 'ai');
    ctx.ui.planSelection = new Set(aiRules.map((r) => r.id));
    ctx.render();
    return true;
  }
  if (act === 'plan-filter-group') {
    ctx.ui.planGroupFilter = el.dataset.group;
    ctx.render();
    return true;
  }
  if (act === 'plan-toggle-pause') {
    const r = findRule(el.dataset.id);
    if (r) {
      r.paused = !r.paused;
      r.updatedAt = Date.now();
      ctx.commit();
      ctx.toast(r.paused ? `Paused ${titleOf(r)}` : `Resumed ${titleOf(r)}`);
      ctx.render();
    }
    return true;
  }
  if (act === 'plan-apply-pause') {
    const expRules = (ctx.state.recurring || []).filter((r) => r.type === 'expense' && r.every !== 'once');
    let count = 0;
    for (const r of expRules) {
      if (!ctx.ui.planSelection.has(r.id) && !r.paused) {
        r.paused = true;
        r.updatedAt = Date.now();
        count++;
      }
    }
    if (count > 0) {
      ctx.commit();
      ctx.toast(`Paused ${count} unselected subscription${count === 1 ? '' : 's'}`);
      ctx.render();
    }
    return true;
  }
  if (act === 'budget-set') { budgetSheet(); return true; }
  if (act === 'budget-auto-on') {
    const ch = BudgetAuto.startBudgetAuto(ctx.state, todayISO());
    ctx.commit();
    ctx.toast(ch.length ? `${ch.length} budget${ch.length === 1 ? '' : 's'} set from your last 3 months. They update by themselves on the 1st.` : 'On: budgets update by themselves on the 1st (not enough spending yet to set them now).', 'Undo', () => ctx.undo());
    return true;
  }
  if (act === 'budget-auto-off') { BudgetAuto.stopBudgetAuto(ctx.state); ctx.commit(); ctx.toast('Budgets stay as they are now'); return true; }
  if (act === 'fc-anchor') {
    ctx.ui.fcAnchor = ctx.ui.fcAnchor == null ? Number(el.closest('.plan-fc').querySelector('[data-fc-slider]').value) : null;
    ctx.render();
    document.querySelector('[data-fc-slider]')?.focus();
    return true;
  }
  if (act === 'fc-zoom-selection') {
    const i = Number(el.closest('.plan-fc').querySelector('[data-fc-slider]').value);
    const start = ctx.ui.fcAnchor;
    ctx.ui.fcZoom = { a:Math.min(start,i), b:Math.max(start,i) };
    ctx.render();
    document.querySelector('[data-fc-slider]')?.focus();
    return true;
  }
  if (act === 'fc-pan') {
    const z = ctx.ui.fcZoom;
    const width = z.b - z.a;
    const a = Math.max(0, Math.min(ctx.ui.fcView.t.points.length - 1 - width, z.a + width * Number(el.dataset.n)));
    ctx.ui.fcZoom = { a, b: a + width };
    ctx.ui.fcIndex = a;
    ctx.render();
    return true;
  }
  if (act === 'fc-pick' || act === 'fc-step') {
    const offset = act === 'fc-step' ? Number(el.closest('.plan-fc').querySelector('[data-fc-slider]').value) : 0;
    chooseDay(el, offset + Number(el.dataset.n));
    return true;
  }
  if (act === 'fc-suggest') {
    const date = el.dataset.date;
    const amount = evalAmount(el.closest('.plan-fc').querySelector('[data-fc-price]').value);
    if (amount !== ctx.ui.fcPurchase.amount) { ctx.toast('Compare the changed price first.'); return true; }
    ctx.ui.fcPurchase = {date,amount};
    ctx.ui.fcIndex = daysBetween(ctx.ui.fcView.t.today,date);
    ctx.ui.fcDays = 365;
    delete ctx.ui.fcZoom;
    delete ctx.ui.fcAnchor;
    ctx.render();
    document.querySelector('[data-fc-slider]')?.focus();
    return true;
  }
  if (act === 'fc-compare' || act === 'fc-clear') {
    const card = el.closest('.plan-fc');
    if (act === 'fc-clear') delete ctx.ui.fcPurchase;
    else {
      const amount = evalAmount(card.querySelector('[data-fc-price]').value);
      const date = card.querySelector('[data-fc-date]').value;
      const index = ctx.ui.fcView.t.points.findIndex(p => p.date === date);
      if (!Number.isSafeInteger(amount) || amount <= 0 || index < 0) { ctx.toast('Enter a price and a day inside the forecast.'); return true; }
      ctx.ui.fcPurchase = { date, amount };
      ctx.ui.fcIndex = index;
    }
    ctx.render();
    return true;
  }
  if (act === 'fc-days') { delete ctx.ui.fcAnchor; delete ctx.ui.fcIndex; delete ctx.ui.fcZoom; ctx.ui.fcDays = Number(el.dataset.n); ctx.ui.planView = 'line'; ctx.render(); return true; }
  if (act === 'fc-zoom-month') {
    const a = Number(el.dataset.a);
    const b = Number(el.dataset.b);
    if (Number.isFinite(a) && Number.isFinite(b) && b - a >= 2) {
      ctx.ui.fcZoom = { a, b };
      ctx.ui.fcIndex = a;
      ctx.render();
      document.querySelector('.plan-chart')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    return true;
  }
  if (act === 'ag-filter') { ctx.ui.agendaFilter = el.dataset.f || 'all'; ctx.ui.planAgendaAll = false; ctx.render(); return true; }
  if (act === 'plan-topup') {
    const to = el.dataset.to;
    const amt = Number(el.dataset.amount) || 0;
    const targetAcc = M.account(ctx.state, to);
    const fromAcc = M.accountValues(ctx.state)
      .filter((v) => !v.account.archived && v.account.id !== to && v.balance > 0)
      .sort((a, b) => Number(b.account.currency === targetAcc?.currency) - Number(a.account.currency === targetAcc?.currency) || (b.inBase || 0) - (a.inBase || 0))[0]?.account;
    ctx.openTxSheet(null, { type: 'transfer', from: fromAcc?.id, to, amountText: amt > 0 ? centsToPlain(amt) : '', note: `Top up ${targetAcc?.name || ''}`.trim() });
    return true;
  }
  if (act === 'plan-view') { ctx.ui.planView = el.dataset.v; ctx.render(); return true; }
  if (act === 'plan-mode') { ctx.ui.planMode = el.dataset.m; ctx.render(); return true; }
  if (act === 'plan-agenda-all') { ctx.ui.planAgendaAll = true; ctx.render(); return true; }
  if (act === 'plan-whatif') { const w = whatIfs(); if (w.has(el.dataset.id)) w.delete(el.dataset.id); else w.add(el.dataset.id); ctx.render(); return true; }
  if (act === 'plan-floor') { floorSheetOrSet(el.dataset.k); return true; }
  if (act === 'plan-fc-more') { ctx.ui.planFcMore = !el.parentElement.open; return true; }
  if (act === 'plan-setup-toggle') {
    const s = planSetup(ctx.state, todayISO());
    ctx.ui.planSetupOpen = !(ctx.ui.planSetupOpen ?? (!s.complete && !matchMedia('(max-width:719px)').matches));
    ctx.render();
    return true;
  }
  if (act === 'arrange-open' && el.dataset.page === 'plan') { Arrange.open('plan', PLAN_SECTIONS); return true; }
  if (act === 'plan-setup-go') {
    ctx.ui.planSetupOpen = true;
    const all = ctx.state.meta?.pageLayout?.plan;
    if (all?.hidden?.includes('setup')) { all.hidden = all.hidden.filter((x) => x !== 'setup'); ctx.commit({ quiet: true }); } else ctx.render();
    setTimeout(() => document.querySelector('[data-testid="plan-setup"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
    return true;
  }
  if (act === 'plan-why') { openWhySheet(el.dataset.id); return true; }
  if (act === 'plan-item-menu') { openItemMenu(el); return true; }
  if (act === 'plan-item-move') { const d = el.dataset; closeItemMenu(); moveOne(d.rule, d.slot, addDays(d.on, Number(d.days) || 1)); return true; }
  if (act === 'plan-item-skip') { closeItemMenu(); skipOne(el.dataset.rule, el.dataset.slot); return true; }
  if (act === 'plan-due-all') { dueMany(el.dataset.kind === 'skip' ? 'skip' : 'log'); return true; }
  if (act === 'plan-layer') {
    ctx.ui.fcLayers = !!el.closest('details[open]');
    const id = el.dataset.id;
    const meta = (ctx.state.meta ||= {});
    meta.planLayers = { ...(meta.planLayers || {}), [id]: !layerOn(id) };
    ctx.commit({ quiet: true });
    return true;
  }
  if (act === 'plan-zoom-out') { delete ctx.ui.fcZoom; ctx.render(); return true; }
  if (act === 'plan-smart') {
    const st = ctx.state.settings;
    st.forecastSmart = st.forecastSmart === false;
    st.updatedAt = Date.now();
    ctx.ui.planFcMore = true;
    ctx.commit();
    ctx.toast(st.forecastSmart ? 'The forecast follows your habits again.' : 'The forecast uses a flat amount a day.');
    return true;
  }
  if (act === 'plan-setup-ok') {
    if (confirmSetup(ctx.state, el.dataset.id, todayISO())) { ctx.commit(); ctx.toast(el.dataset.id === 'spend' ? 'Saved: the plan counts these accounts.' : 'Saved: the savings move stays as it is.'); }
    return true;
  }
  if (act === 'plan-open-repeating') { ctx.ui.planTab = 'repeating'; location.hash = '#plan'; ctx.render?.(); return true; }
  if (act === 'plan-open-repeating') { ctx.ui.planTab = 'repeating'; if (location.hash === '#plan') ctx.render(); else location.hash = '#plan'; return true; }
  if (act === 'rec-new') { editRule(); return true; }
  if (act === 'regular-open') { openRegularSheet(); return true; }
  if (act === 'pay-open') { Pay.openPaySheet(); return true; }
  if (act === 'pay-one') { Pay.openPaydaySheet(el.dataset.rule, el.dataset.slot); return true; }
  if (act === 'rec-once') { editRule(null, { every: 'once', auto: true }); return true; }
  if (act === 'rec-edit') { const r = findRule(el.dataset.id); if (r) editRule(r); return true; }
  if (act === 'rec-log') { const r = findRule(el.dataset.id); if (r) logNow(r, el.dataset.date); return true; }
  if (act === 'rec-log-edit') { const r = findRule(el.dataset.id); if (r) logWithSheet(r, el.dataset.date); return true; }
  if (act === 'rec-skip') { const r = findRule(el.dataset.id); if (r) skip(r, el.dataset.date); return true; }
  if (act === 'rec-from') {
    const t = ctx.state.tx.find((x) => x.id === el.dataset.id);
    if (t) editRule(null, { type: t.type, amount: t.amount, note: t.note, category: t.category, account: t.account, person: t.person, start: R.nextDate({ every: 'month', start: t.date }, todayISO()) || todayISO(), lastDone: null });
    return true;
  }
  return false;
}

export function onInput(target) {
  if (target.matches('[data-fc-slider]')) { chooseDay(target, Number(target.value)); return true; }
  if (target?.classList?.contains('preset-input-amt')) {
    const name = target.dataset.name;
    const item = target.closest('.sub-preset-edit-item');
    const curEl = item?.querySelector('.preset-input-cur');
    const cur = curEl ? curEl.value : null;
    const amount = evalAmount(target.value);
    if (amount != null && amount >= 0) {
      setPresetPrice(ctx.state, name, amount, cur);
      ctx.commit({ quiet: true });
    }
    return true;
  }
  return false;
}

export function onChange(target) {
  if (target?.classList?.contains('preset-input-amt') || target?.classList?.contains('preset-input-cur')) {
    const name = target.dataset.name;
    const item = target.closest('.sub-preset-edit-item');
    const amtEl = item?.querySelector('.preset-input-amt');
    const curEl = item?.querySelector('.preset-input-cur');
    if (amtEl && curEl) {
      const amount = evalAmount(amtEl.value);
      if (amount != null && amount >= 0) {
        setPresetPrice(ctx.state, name, amount, curEl.value);
        ctx.commit({ quiet: true });
        ctx.render();
      }
    }
    return true;
  }
  return false;
}


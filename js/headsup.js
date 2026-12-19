// Heads-up: what is coming soon, said before it happens. Pure and tested (tests/headsup.test.js).
// One list for every place that warns you: the Telegram bot's morning message (server and
// desktop), the phone alerts (js/phonealerts.js) and the Telegram page's "Coming up" card.
//
//   settings.botHeads = { on, billDays, payDays }   (synced; default on, bills 3 days ahead, pay 1 day)
//
// headsUp(state, today, prefs?) → [{ id, kind: 'pay' | 'bill', rule, date, on, days, amount,
//   currency, account, short }]
//   - bills (repeating expenses) due within billDays, or late (not logged, up to 14 days);
//   - money in (repeating income, your pay first) within payDays, or up to 3 days late;
//   - `on`/`amount` follow a date or amount you changed by hand (rule.overrides);
//   - short: the account paying a bill holds less than it (same currency): { have, need }.
// headsUpText(state, today, { prefs, html }) → the message, or null when nothing is coming.
// whenWords(days, on) → "today", "tomorrow", "in 3 days (Wed 9 Dec)", "late since Tue 3 Dec".

import { dueItems, upcomingItems } from './recurring.js';
import { accountBalances } from './model.js';
import { formatMoney } from './money.js';
import { daysBetween } from './dates.js';
import { shortDay } from './safespend.js';
import { debtList, debtStatus } from './debts.js';
import { trialStatus } from './subtable.js';
import { portfolioSummary } from './portfolio.js';

export const HEADS_DEFAULT = { on: true, billDays: 3, payDays: 1 };
export const BILL_CHOICES = [1, 2, 3, 7];
export const PAY_CHOICES = [0, 1, 2, 3];

const clampInt = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};

export function headsPrefs(state) {
  const p = { ...HEADS_DEFAULT, ...(state?.settings?.botHeads || {}) };
  return { on: p.on !== false, billDays: clampInt(p.billDays, 0, 14, 3), payDays: clampInt(p.payDays, 0, 7, 1) };
}

/** Saves the choices (changes state; settings are synced key by key, so the stamp matters). */
export function setHeads(state, patch, now = Date.now()) {
  state.settings.botHeads = headsPrefs({ settings: { botHeads: { ...headsPrefs(state), ...patch } } });
  state.settings.updatedAt = now;
  return state.settings.botHeads;
}

export function whenWords(days, on) {
  if (days < 0) return `late since ${shortDay(on)}`;
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days (${shortDay(on)})`;
}

export function headsUp(state, today, prefs = headsPrefs(state)) {
  if (!state || state._sealed || !prefs.on) return [];
  const ahead = Math.max(prefs.billDays, prefs.payDays);
  const seen = new Set();
  const bal = accountBalances(state);
  const out = [];
  for (const it of [...dueItems(state, today), ...upcomingItems(state, today, ahead)]) {
    const { rule, date } = it;
    if (rule.type !== 'income' && rule.type !== 'expense') continue;
    const key = `${rule.id}:${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const on = it.on || date;
    const days = daysBetween(today, on);
    const pay = rule.type === 'income';
    if (pay ? days > prefs.payDays || days < -3 : days > prefs.billDays || days < -14) continue;
    const amount = it.amount ?? rule.amount;
    const acc = state.settings.accounts.find((a) => a.id === rule.account) || null;
    let short = null;
    if (!pay && acc && acc.currency === rule.currency) {
      const have = bal[acc.id] ?? 0;
      if (have < amount) short = { have, need: amount - have };
    }
    const tr = !pay ? trialStatus(rule, today) : null;
    const isTrialHit = !!(tr && !tr.expired && tr.days >= 0 && tr.days <= prefs.billDays && on === tr.ends);
    out.push({ id: `heads:${rule.id}:${date}`, kind: isTrialHit ? 'trial' : pay ? 'pay' : 'bill', rule, date, on, days, amount, currency: rule.currency, account: acc, short, ...(isTrialHit ? { cancelUrl: tr.cancelUrl } : {}) });
  }
  // Active free trials ending within billDays that aren't already emitted above.
  for (const r of state.recurring || []) {
    const tr = trialStatus(r, today);
    if (!tr || tr.expired || tr.days < 0 || tr.days > prefs.billDays) continue;
    const key = `${r.id}:${tr.ends}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `heads:trial:${r.id}:${tr.ends}`,
      kind: 'trial',
      rule: r,
      date: tr.ends,
      on: tr.ends,
      days: tr.days,
      amount: r.amount,
      currency: r.currency,
      account: state.settings.accounts.find((a) => a.id === r.account) || null,
      short: null,
      cancelUrl: tr.cancelUrl,
    });
  }
  // Term deposits maturing within 7 days (or billDays if larger).
  const depAhead = Math.max(7, prefs.billDays);
  for (const d of portfolioSummary(state, today).upcomingMaturities || []) {
    if (d.daysToMaturity < 0 || d.daysToMaturity > depAhead) continue;
    out.push({
      id: `heads:dep:${d.asset.id}:${d.maturityDate}`,
      kind: 'deposit',
      rule: { id: d.asset.id, note: d.asset.name, type: 'income', amount: d.maturityPayout, currency: d.currency },
      date: d.maturityDate,
      on: d.maturityDate,
      days: d.daysToMaturity,
      amount: d.maturityPayout,
      netInterest: d.netInterest,
      currency: d.currency,
      account: null,
      short: null,
    });
  }
  // Credit card billing cycles due within billDays (if not already represented by a repeating rule).
  for (const d of debtList(state)) {
    const st = debtStatus(state, d, today);
    if (st.done || !st.cycle) continue;
    if (st.cycle.daysToDue < 0 || st.cycle.daysToDue > prefs.billDays) continue;
    if (d.ruleId && seen.has(`${d.ruleId}:${st.cycle.nextDue}`)) continue;
    const utilPct = st.cycle.utilization != null ? Math.round(st.cycle.utilization * 100) : null;
    out.push({
      id: `heads:cc:${d.id}:${st.cycle.nextDue}`,
      kind: 'card',
      rule: { id: d.id, note: d.name, type: 'expense', amount: st.payment, currency: st.currency },
      date: st.cycle.nextDue,
      on: st.cycle.nextDue,
      days: st.cycle.daysToDue,
      amount: st.payment,
      currency: st.currency,
      account: null,
      short: null,
      balance: st.left,
      utilPct,
    });
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || (a.kind === b.kind ? 0 : a.kind === 'pay' ? -1 : 1) || (b.amount - a.amount));
}

export function headsUpText(state, today, { prefs = headsPrefs(state), html = true } = {}) {
  const list = headsUp(state, today, prefs);
  if (!list.length) return null;
  const e = (s) => (html ? String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : String(s));
  const b = (s) => (html ? `<b>${s}</b>` : s);
  const m = (c, cur) => e(formatMoney(c, cur || state.settings.currency, { reveal: true }));
  const lines = [`🔔 ${b('Heads-up')}`];
  for (const x of list) {
    const name = e(x.rule.note || (x.kind === 'pay' ? 'Income' : 'Bill'));
    const when = whenWords(x.days, x.on);
    if (x.kind === 'pay') {
      const late = x.days < 0 ? ' Arrived? Log it, or the plan still waits for it.' : x.days === 0 ? ' Tell me when it lands: the app asks "Did your pay arrive?".' : '';
      lines.push(`💵 ${name} +${m(x.amount, x.currency)}${x.account ? ` into ${e(x.account.name)}` : ''}: ${b(x.days === 0 ? 'today' : x.days > 0 ? `arrives ${when}` : when)}.${late}`);
    } else if (x.kind === 'trial') {
      lines.push(`⏳ Free trial ${name} (${m(x.amount, x.currency)}): ${b(`ends ${when}`)}. Cancel before it bills if you don't need it.`);
    } else if (x.kind === 'deposit') {
      lines.push(`🏦 Deposit ${name} matures ${b(when)}: payout ${m(x.amount, x.currency)}${x.netInterest > 0 ? ` (+${m(x.netInterest, x.currency)} net interest)` : ''}.`);
    } else if (x.kind === 'card') {
      const due = `due ${when}`;
      lines.push(`💳 ${name} −${m(x.amount, x.currency)} (balance ${m(x.balance, x.currency)}${x.utilPct != null ? `, ${x.utilPct}% of limit` : ''}): ${b(due)}.`);
    } else {
      const due = x.days < 0 ? when : `due ${when}`;
      lines.push(`🧾 ${name} −${m(x.amount, x.currency)}${x.account ? ` from ${e(x.account.name)}` : ''}: ${b(due)}.`);
      if (x.short) lines.push(`   ⚠️ ${e(x.account.name)} has ${m(Math.max(0, x.short.have), x.currency)}: move ${m(Math.ceil(x.short.need / 10000) * 10000, x.currency)} there first.`);
    }
  }
  const bills = list.filter((x) => x.kind === 'bill' && x.days >= 0 && x.currency === state.settings.currency);
  if (bills.length > 1) lines.push(`Bills in the next ${prefs.billDays} days: −${m(bills.reduce((a, x) => a + x.amount, 0))}`);
  return lines.join('\n');
}

/** Phone alert ids that change when the item gets closer, so the phone says it again (3 days → tomorrow → today). */
export function headsAlertId(x) {
  const stage = x.days < 0 ? 'late' : x.days === 0 ? 'today' : x.days === 1 ? 'tomorrow' : 'soon';
  return `${x.id}:${stage}`;
}


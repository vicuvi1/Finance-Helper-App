// Control center (#control): every rule the app uses, in one place. Pure and tested
// (tests/control.test.js); js/screens/control.js draws it.
//
// controlCards(state, today, { fmt }) → [{ id, title, status, summary, lines: [string], acts: [{ label, act, data?, primary? }] }]
//   status: 'set' (you chose it) | 'guess' (the app guesses) | 'missing' (nothing yet)
// Cards: pay (money in), bills (money out), fees, taxes, accounts, rules (plan rules),
// automation, health. Each card only READS state; the buttons open the editors that
// already exist (Your pay, Repeating, Spending money, …), so nothing is kept twice.

import * as M from './model.js';
import { payRules, payParts } from './payplan.js';
import { perMonth } from './recurring.js';
import { spendingIds } from './forecast.js';
import { saveRateOf } from './timeline.js';
import { floorPick, floorAmount } from './planmath.js';
import { limitOn } from './safespend.js';
import { checkupConfig, EVERY_LABEL } from './checkup.js';
import { lastChecked } from './lastcheck.js';
import { daysBetween } from './dates.js';
import { convert } from './fx.js';
import { fxFee, feeCost } from './fees.js';
import { profileFor } from './tax.js';
import { debtList } from './debts.js';
import { formatMoney } from './money.js';

export const STATUS_WORD = { set: 'Set by you', guess: 'Guessed', missing: 'Not set' };

const pct = (x) => `${Math.round(x * 100)}%`;
const r100 = (c) => Math.round(c / 100) * 100;

export function controlCards(state, today, { fmt = null } = {}) {
  if (!state || state._sealed) return [];
  const base = state.settings.currency;
  const f = fmt || ((c) => formatMoney(c, base));
  const rates = M.knownRates(state);
  const toBase = (c, cur) => (!cur || cur === base ? c : convert(c, cur, base, rates));
  const rules = (state.recurring || []).filter((r) => !r.paused && !(r.every === 'once' && r.lastDone));
  const cards = [];

  // Money in
  const pay = payRules(state).filter((r) => r.pay);
  const parts = payParts(state, today);
  const otherIn = rules.filter((r) => r.type === 'income' && !r.pay && r.every !== 'once');
  const payMonth = pay.reduce((a, r) => a + (toBase(perMonth(r), r.currency) || 0), 0);
  cards.push({
    id: 'pay', title: 'Money in',
    status: pay.length ? 'set' : state.settings.incomeManual ? 'missing' : 'guess',
    summary: pay.length ? `About ${f(r100(payMonth))} a month from your pay` : state.settings.incomeManual ? 'No pay entered: the plan counts no income' : 'Your pay isn\'t entered: the app guesses it from your log',
    lines: [
      ...parts.slice(0, 4).map((p) => `${p.name || 'Pay'}: ${formatMoney(p.amount, p.currency)} ${p.when}`),
      ...(otherIn.length ? [`${otherIn.length} other regular income${otherIn.length === 1 ? '' : 's'}: ${otherIn.slice(0, 3).map((r) => r.note || 'Income').join(', ')}`] : []),
      state.settings.incomeManual ? 'Only income you enter counts.' : 'The app may guess income from your log.',
    ],
    acts: [{ label: pay.length ? 'Change your pay' : 'Set your pay', act: 'pay-open', primary: !pay.length }, { label: 'Repeating income', act: 'cc-go', data: { tab: 'plan', plantab: 'repeating' } }],
  });

  // Money out
  const bills = rules.filter((r) => r.type === 'expense' && r.every !== 'once');
  const billMonth = bills.reduce((a, r) => a + (toBase(perMonth(r), r.currency) || 0), 0);
  const debts = debtList(state).filter((d) => !d.archived && !d.closed);
  cards.push({
    id: 'bills', title: 'Money out',
    status: bills.length ? 'set' : 'missing',
    summary: bills.length ? `${bills.length} regular bill${bills.length === 1 ? '' : 's'}, about ${f(r100(billMonth))} a month` : 'No regular bills yet',
    lines: [
      ...[...bills].sort((a, b) => (toBase(perMonth(b), b.currency) || 0) - (toBase(perMonth(a), a.currency) || 0)).slice(0, 4).map((r) => `${r.note || 'Bill'}: ${formatMoney(r.amount, r.currency)}`),
      ...(debts.length ? [`${debts.length} loan${debts.length === 1 ? '' : 's'} or card debt${debts.length === 1 ? '' : 's'}`] : []),
    ],
    acts: [{ label: 'Bills & subscriptions', act: 'cc-go', data: { tab: 'plan', plantab: 'subtable' }, primary: !bills.length }, { label: 'Add a bill', act: 'rec-new' }],
  });

  // Fees
  const fee = fxFee(state);
  const cost = feeCost(state, pay.length ? pay : rules.filter((r) => r.type === 'income'), toBase);
  const crosses = pay.some((r) => { const a = state.settings.accounts.find((x) => x.id === r.account); return a && a.currency !== r.currency; });
  cards.push({
    id: 'fees', title: 'Fees',
    status: state.settings.fees && 'fx' in state.settings.fees ? 'set' : crosses ? 'missing' : 'set',
    summary: fee ? `Currency conversion: ${Math.round(fee * 10000) / 100}%` : crosses ? 'Your pay changes currency, but no conversion fee is set' : 'No conversion fee',
    lines: [
      ...(fee && cost.perYear ? [`On your pay: about ${f(r100(cost.perMonth))} a month, ${f(r100(cost.perYear))} a year`] : []),
      'Used by the forecast and when your pay is logged: what arrives after the bank\'s cut.',
    ],
    acts: [{ label: fee ? 'Change' : 'Set the fee', act: 'cc-fee', primary: !fee && crosses }],
  });

  // Taxes
  const prof = profileFor(state, Number(today.slice(0, 4)));
  const taxSet = Boolean(state.settings.tax?.profile) && prof.id !== 'none';
  const nextDue = (prof.deadlines || []).filter((d) => d.date && d.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
  cards.push({
    id: 'taxes', title: 'Taxes',
    status: taxSet ? 'set' : 'missing',
    summary: taxSet ? prof.label : 'How you are taxed isn\'t set',
    lines: [
      ...(taxSet && nextDue ? [`Next: ${nextDue.label || 'payment'} by ${nextDue.date}`] : []),
      ...(prof.warnings || []).slice(0, 1),
      'Not tax advice: check with an accountant.',
    ],
    acts: [{ label: taxSet ? 'Open Taxes' : 'Choose how you are taxed', act: 'cc-go', data: { tab: 'taxes' }, primary: !taxSet }],
  });

  // Accounts
  const live = spendingIds(state, today);
  const own = Array.isArray(state.settings.spendFrom) && state.settings.spendFrom.length > 0;
  const active = M.activeAccounts(state);
  const cfg = checkupConfig(state);
  cards.push({
    id: 'accounts', title: 'Accounts',
    status: own ? 'set' : 'guess',
    summary: `${active.length} account${active.length === 1 ? '' : 's'}; you live from ${active.filter((a) => live.has(a.id)).map((a) => a.name).slice(0, 3).join(', ') || 'none'}`,
    lines: [
      own ? 'Spending money: your choice.' : 'Spending money: guessed from where you spend.',
      `Savings: ${active.filter((a) => a.savings || a.kind === 'savings').map((a) => a.name).join(', ') || 'none'}`,
      `Balances checked ${cfg.on ? EVERY_LABEL[cfg.every].toLowerCase() : 'never (reminder off)'}`,
    ],
    acts: [{ label: 'Money you live from', act: 'spend-setup', primary: !own }, { label: 'Accounts', act: 'cc-go', data: { tab: 'accounts' } }],
  });

  // Plan rules
  const s = saveRateOf(state, today);
  const fp = floorPick(state);
  const limit = limitOn(state);
  const pyo = Boolean(state.settings.pay?.on);
  cards.push({
    id: 'rules', title: 'Plan rules',
    status: state.settings.planSetup?.savings || state.settings.planFloor || limit ? 'set' : 'guess',
    summary: pyo ? 'Pay yourself is on' : `Savings on payday: ${s.plan ? pct(s.rate) : 'none'}`,
    lines: [
      ...(s.plan && s.rate < s.plan ? [`Your plan says ${pct(s.plan)}, the forecast uses ${pct(s.rate)} (what you kept lately).`] : []),
      `Safety floor: ${fp.kind === 'none' ? 'none' : f(floorAmount(state, today, fp))}`,
      `Spending limit: ${limit ? `${f(state.settings.limit.amount)} a month` : 'off'}`,
      `Pay yourself: ${pyo ? 'on' : 'off'}`,
    ],
    acts: [{ label: 'Savings %', act: 'jars-pct' }, { label: 'Safety floor', act: 'cc-go', data: { tab: 'plan' } }, { label: 'Spending limit', act: 'limit-setup' }, { label: 'Pay yourself', act: 'pay-setup' }],
  });

  // Automation
  const auto = rules.filter((r) => r.auto);
  const manualRules = rules.filter((r) => !r.auto && r.every !== 'once');
  cards.push({
    id: 'automation', title: 'Automation',
    status: auto.length ? 'set' : 'missing',
    summary: auto.length ? `${auto.length} rule${auto.length === 1 ? '' : 's'} log by themselves` : 'Nothing logs by itself yet',
    lines: [
      ...(manualRules.length ? [`${manualRules.length} rule${manualRules.length === 1 ? '' : 's'} wait for you to confirm each time`] : []),
      'Phone payments and the Telegram bot add records too; they wait in To check.',
    ],
    acts: [{ label: 'Repeating rules', act: 'cc-go', data: { tab: 'plan', plantab: 'repeating' } }, { label: 'Telegram bot', act: 'cc-go', data: { tab: 'telegram' } }],
  });

  // Health
  const stale = active.filter((a) => live.has(a.id)).map((a) => ({ a, last: lastChecked(state, a.id) }))
    .filter((x) => !x.last || daysBetween(x.last, today) > 7);
  const issues = [
    ...(stale.length ? [`${stale.map((x) => x.a.name).slice(0, 3).join(', ')}: not compared with the bank for over a week`] : []),
    ...(!pay.length ? ['Your income is a guess'] : []),
    ...(crosses && !fee ? ['No conversion fee set for your USD pay'] : []),
  ];
  cards.push({
    id: 'health', title: 'Health',
    status: issues.length ? 'missing' : 'set',
    summary: issues.length ? `${issues.length} thing${issues.length === 1 ? '' : 's'} to fix` : 'Everything the plan needs is set',
    lines: issues.length ? issues : ['Balances checked, pay entered, fees set.'],
    acts: [...(stale.length ? [{ label: 'Reality check', act: 'cc-go', data: { tab: 'reality' }, primary: true }] : []), { label: 'To check', act: 'tocheck-open' }],
  });

  return cards;
}

/** How many cards are fully set: { set, total }. */
export function controlScore(cards) {
  return { set: cards.filter((c) => c.status === 'set').length, total: cards.length };
}

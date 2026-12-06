// Plan → "Set up your plan": five plain questions the forecast depends on, each with what the
// app uses now and whether the owner has confirmed it. Pure and tested (tests/plansetup.test.js).
//
//   balances  Are your card and cash balances right?   done: compared with the bank ≤ 7 days ago
//   spend     Which money do you live from?            done: settings.spendFrom picked (or "Looks right")
//   pay       When and how much do you get paid?       done: paydays entered (js/payplan.js)
//   savings   How much goes to savings on payday?      done: confirmed (settings.planSetup.savings) or Pay yourself on
//   floor     How much do you always want to keep?     done: a floor picked (settings.planFloor / moneyFloor)
//
// planSetup(state, today, { fmt }) → { steps: [{ id, n, title, now, done, why }], done, total, complete }
// `now` is one plain sentence about what the app uses today. `fmt` formats bani in the main currency.
// confirmSetup(state, id) records "Looks right" for spend/savings (changes state).

import { spendingIds } from './forecast.js';
import { payParts } from './payplan.js';
import { saveRateOf } from './timeline.js';
import { floorPick, floorAmount } from './planmath.js';
import { lastChecked } from './lastcheck.js';
import { daysBetween } from './dates.js';
import { formatMoney } from './money.js';

export const FRESH_DAYS = 7;

const pct = (x) => `${Math.round(x * 100)}%`;

function balancesStep(state, today) {
  const ids = spendingIds(state, today);
  const accs = state.settings.accounts.filter((a) => ids.has(a.id) && !a.archived);
  let oldest = null;
  let never = 0;
  for (const a of accs) {
    const last = lastChecked(state, a.id);
    if (!last) { never++; continue; }
    const d = Math.max(0, daysBetween(last, today));
    if (oldest == null || d > oldest) oldest = d;
  }
  const done = accs.length > 0 && never === 0 && oldest != null && oldest <= FRESH_DAYS;
  let now;
  if (!accs.length) now = 'No spending accounts yet.';
  else if (never === accs.length) now = 'Never compared with your bank app.';
  else if (never) now = `${never} of ${accs.length} never compared with your bank app.`;
  else now = oldest === 0 ? 'Compared with your bank app today.' : `Last compared with your bank app ${oldest} day${oldest === 1 ? '' : 's'} ago.`;
  return { id: 'balances', title: 'Are your balances right?', now, done, why: 'Everything starts from what is on your cards today. If that is wrong, every date and amount below is wrong too.' };
}

function spendStep(state, today) {
  const ids = spendingIds(state, today);
  const names = state.settings.accounts.filter((a) => ids.has(a.id)).map((a) => a.name);
  const own = Array.isArray(state.settings.spendFrom) && state.settings.spendFrom.length > 0;
  const list = names.length ? `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` : 'no accounts';
  return {
    id: 'spend', title: 'Which money do you live from?',
    now: own ? `${list} (your choice).` : `The app guessed: ${list}.`,
    done: own, why: 'The forecast line is only this money. Savings stay outside, so you can see when you need to move some in.',
  };
}

function payStep(state, today, fmt) {
  const parts = payParts(state, today);
  if (parts.length) {
    const amt = (p) => formatMoney(p.amount, p.currency || state.settings.currency);
    const txt = parts.slice(0, 3).map((p) => `${amt(p)} ${p.when}`).join(', ');
    return { id: 'pay', title: 'When and how much do you get paid?', now: `${txt}${parts.length > 3 ? ` and ${parts.length - 3} more` : ''}.`, done: true, why: 'Paydays are when the line goes up again.' };
  }
  return {
    id: 'pay', title: 'When and how much do you get paid?',
    now: state.settings.incomeManual ? 'Not entered: the plan counts no pay at all.' : 'Not entered: the app guesses from past months.',
    done: false, why: 'Paydays are when the line goes up again. A guess can be days or thousands off.',
  };
}

function savingsStep(state, today) {
  const title = 'How much goes to savings on payday?';
  const why = 'On each payday the plan takes this share off your card, as if you moved it to savings.';
  if (state.settings.pay?.on) return { id: 'savings', title, now: 'Pay yourself is on: you save in the buffer, so nothing extra moves on payday.', done: true, why };
  const s = saveRateOf(state, today);
  const ok = Boolean(state.settings.planSetup?.savings);
  let now;
  if (!s.plan) now = 'Nothing: you have no savings plan.';
  else if (s.kept == null) now = `Your plan says ${pct(s.plan)}, but there's no past income to go by yet, so nothing moves for now.`;
  else if (s.rate < s.plan) now = `${pct(s.rate)} of each pay. Your plan says ${pct(s.plan)}, but lately you kept ${pct(s.kept)}, so the plan uses that.`;
  else now = `${pct(s.rate)} of each pay, as your savings plan says.`;
  return { id: 'savings', title, now, done: ok, why };
}

function floorStep(state, today, fmt) {
  const pick = floorPick(state);
  const set = Boolean(state.settings.planFloor) || pick.kind !== 'none';
  const amount = floorAmount(state, today, pick);
  const label = { month: 'A month of spending', '2weeks': 'Two weeks of spending', custom: 'Your own amount', none: 'Nothing' }[pick.kind];
  return {
    id: 'floor', title: 'How much do you always want to keep?',
    now: pick.kind === 'none' ? (set ? 'Nothing: the plan warns only when you would go below zero.' : 'Not chosen: the plan warns only when you would go below zero.') : `${label}: ${fmt(amount)}.`,
    done: set, why: 'A cushion on your card. The plan tells you to move money before you go below it.',
  };
}

export function planSetup(state, today, { fmt = null } = {}) {
  if (!state || state._sealed) return { steps: [], done: 0, total: 0, complete: true };
  const f = fmt || ((c) => formatMoney(c, state.settings.currency));
  const steps = [balancesStep(state, today), spendStep(state, today), payStep(state, today, f), savingsStep(state, today), floorStep(state, today, f)]
    .map((s, i) => ({ ...s, n: i + 1 }));
  const done = steps.filter((s) => s.done).length;
  return { steps, done, total: steps.length, complete: done === steps.length };
}

/** "Looks right" for a step the app guessed: spend keeps today's guess as your pick, savings is marked confirmed. */
export function confirmSetup(state, id, today, now = Date.now()) {
  const st = state.settings;
  if (id === 'spend') st.spendFrom = [...spendingIds(state, today)];
  else if (id === 'savings') st.planSetup = { ...(st.planSetup || {}), savings: now };
  else return false;
  st.updatedAt = now;
  return true;
}

// Fees (pure, tested: tests/fees.test.js). For now one fee: what the bank keeps when it
// converts money between currencies (USD → MDL and back), as a percent.
//   settings.fees = { fx: 1.5 }  (percent; 0 or missing = none; at most 10)
// Used where money changes currency on its way into an account:
//   - the forecast (js/timeline.js): a pay rule in USD that lands on an MDL card counts what
//     arrives after the fee; a bill in USD paid from an MDL card costs the fee more;
//   - logging such a rule (js/screens/plan.js txFor) records what really arrived.

import { spec } from './recurring.js';
import { convert } from './fx.js';

const MAX = 10;

/** The conversion fee as a fraction (0.015 for 1.5%). */
export function fxFee(state) {
  const v = Number(state?.settings?.fees?.fx);
  return Number.isFinite(v) && v > 0 ? Math.min(MAX, v) / 100 : 0;
}

// Round in the account currency, as when logging a payment.
export function ruleValue(state, rule, amount, rates) {
  const base = state.settings.currency;
  const cur = rule.currency || base;
  const account = state.settings.accounts.find(a => a.id === rule.account)?.currency || cur;
  const raw = convert(amount, cur, account, rates);
  if (raw == null) {
    // Keep a known bill in the forecast even if only the account's rate is missing.
    const gross = convert(amount, cur, base, rates);
    return gross == null || rule.type === 'transfer' ? gross : withFee(gross, fxFee(state), rule.type === 'income');
  }
  const net = cur === account || rule.type === 'transfer' ? raw : withFee(raw, fxFee(state), rule.type === 'income');
  return convert(net, account, base, rates);
}

/** Saves the fee in percent (changes state). Returns the percent kept. */
export function setFxFee(state, pct, now = Date.now()) {
  const v = Math.max(0, Math.min(MAX, Math.round((Number(pct) || 0) * 100) / 100));
  state.settings.fees = { ...(state.settings.fees || {}), fx: v };
  state.settings.updatedAt = now;
  return v;
}

/** An amount after the conversion fee: money coming in shrinks, money going out costs more. */
export function withFee(amount, fee, income = true) {
  if (!fee) return amount;
  const points = Math.round(fee * 10000);
  return Math.round(amount * (10000 + (income ? -points : points)) / 10000);
}

/**
 * What the fee costs on your pay: the pay rules (or any rules passed) whose currency isn't
 * their account's. { perMonth, perYear } in the main currency (bani). `toBase(cents, cur)`.
 * Monthly rules count 12 times a year, every 2 weeks 26, once not at all.
 */
export function feeCost(state, rules, toBase) {
  const fee = fxFee(state);
  if (!fee) return { perMonth: 0, perYear: 0 };
  const accCur = (id) => state.settings.accounts.find((a) => a.id === id)?.currency;
  let year = 0;
  for (const r of rules) {
    const cur = accCur(r.account);
    if (!cur || cur === r.currency) continue;
    const raw = convert(r.amount, r.currency, cur, state.rates);
    const v = raw ?? toBase(r.amount, r.currency);
    if (v == null) continue;
    const s = spec(r);
    if (!s) continue;
    const times = { day: 365, week: 52, twice: 24, month: 12, year: 1 }[s.unit] / s.n;
    const charge = Math.abs(v - withFee(v, fee, r.type !== 'expense'));
    const cost = raw == null ? charge : toBase(charge, cur);
    if (cost != null) year += Math.round(cost * times);
  }
  return { perMonth: Math.round(year / 12), perYear: year };
}

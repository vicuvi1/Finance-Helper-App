// The record one date of a repeating rule makes (pure): used by Plan's "Log" and by the phone's
// "Paid" button (js/phonesaid.js), so both save the same thing.

import { makeTx, effective } from './recurring.js';
import { convert, rateToBase } from './fx.js';
import { withFee, fxFee } from './fees.js';
import { account } from './model.js';

/**
 * A rule in another currency than its account (a salary in USD that lands on an MDL card) is
 * saved in the account's currency, converted with today's rate, and remembers what it was
 * (`orig`, like a record typed in another currency). null = no rate.
 */
export function ruleTx(state, rule, date, id, { now = Date.now(), rates = state.rates } = {}) {
  const base = state.settings.currency;
  const st = rates === state.rates ? state : { ...state, rates };
  const accCur = account(state, rule.account)?.currency || rule.currency;
  const rate = accCur === base ? 1 : rateToBase(st, accCur);
  if (rule.currency === accCur) return rate ? makeTx(rule, date, { id, now, rate }) : null;
  const amt = effective(rule, date)?.amount ?? rule.amount;
  const raw = convert(amt, rule.currency, accCur, rates);
  const conv = raw == null ? null : withFee(raw, fxFee(state), rule.type === 'income'); // the bank's conversion fee (js/fees.js)
  if (conv == null || !rate) return null;
  const tx = makeTx({ ...rule, currency: accCur }, date, { id, now, rate, accountAmount: conv });
  tx.orig = { amount: amt, currency: rule.currency, rate: Math.round((conv / amt) * 10000) / 10000 };
  return tx;
}

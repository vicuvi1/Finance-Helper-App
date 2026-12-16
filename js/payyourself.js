// "Pay yourself": freelance income comes in lumps, so it all goes into a
// buffer account, and once a month a fixed salary moves from the buffer to
// your spending account. Every month then looks the same, and the buffer
// tells you how many months you'd be fine if clients stopped paying.
// Pure and tested (tests/payyourself.test.js). Settings: state.settings.pay =
// { on, buffer, to, amount (bani, main currency, a month), day (1–28), auto, days? }.
// days = [d1, d2]: the salary is paid twice a month, half of `amount` each time
// (the old single `day` keeps working when there is no `days`).

import { accountBalances, personalMonth, payOn, knownRates } from './model.js';
import { addMonths, monthKey, daysInMonth, monthLabel } from './dates.js';
import { convert } from './fx.js';

const pad = (n) => String(n).padStart(2, '0');
// The same rates as the account totals (live, else the newest known ones: model.js knownRates),
// so a dollar buffer never reads as empty on a device whose rate download failed.
const toBase = (state, c, cur) => (!cur || cur === state.settings.currency ? c : convert(c, cur, state.settings.currency, knownRates(state)));
const fromBase = (state, c, cur) => (!cur || cur === state.settings.currency ? c : convert(c, state.settings.currency, cur, knownRates(state)));

// A safe salary: 80% of what your work earned on average (after work costs),
// over the last 6 months that had income. Whole hundreds of lei.
export function suggestSalary(state, today) {
  const key = monthKey(today);
  const months = [1, 2, 3, 4, 5, 6].map((n) => personalMonth(state, addMonths(key, -n))).filter((m) => m.workIncome > 0);
  if (!months.length) return { amount: 0, average: 0, months: 0 };
  const average = Math.round(months.reduce((a, m) => a + m.profit, 0) / months.length);
  return { amount: Math.max(0, Math.floor((average * 0.8) / 10000) * 10000), average, months: months.length };
}

// The salary day in a month ("1st", "15th"); short months clamp to their end.
export const salaryDate = (key, day = 1) => `${key}-${pad(Math.min(Math.max(1, day), daysInMonth(key)))}`;

export const salaryOf = (state, key) => state.tx.find((t) => t.type === 'transfer' && t.salary === key) || null;
const salariesOf = (state, key) => state.tx.filter((t) => t.type === 'transfer' && t.salary === key);

/** The pay days of a month: [day] or, paid twice a month, [d1, d2] (sorted, 1–31). */
export function payDays(p = {}) {
  const ds = Array.isArray(p.days) ? [...new Set(p.days.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 31))].sort((a, b) => a - b) : [];
  return ds.length === 2 ? ds : [Math.max(1, Number(p.day) || 1)];
}
/** One salary payment: the month's amount, or half of it when paid twice a month (the 2nd half takes the odd bani). */
export const partAmount = (p = {}, part = 0) => {
  const n = payDays(p).length;
  if (n === 1) return p.amount || 0;
  // Your own split (pay.amounts = [first, second], adding up to the month's amount), else half each.
  const a = Array.isArray(p.amounts) ? p.amounts.map((x) => Math.round(Number(x) || 0)) : null;
  if (a && a.length === 2 && a[0] > 0 && a[1] > 0 && a[0] + a[1] === p.amount) return part === 0 ? a[0] : a[1];
  const half = Math.round((p.amount || 0) / 2);
  return part === 0 ? half : (p.amount || 0) - half;
};
/** Every salary date from `from` to `to` (inclusive): [{ date, key, part, amount }]. */
export function salaryDates(p, from, to) {
  const out = [];
  const days = payDays(p);
  for (let key = monthKey(from); `${key}-01` <= to; key = addMonths(key, 1)) {
    days.forEach((d, part) => { const date = salaryDate(key, d); if (date >= from && date <= to) out.push({ date, key, part, amount: partAmount(p, part) }); });
  }
  return out;
}

export function payStatus(state, today) {
  if (!payOn(state)) return { on: false, suggest: suggestSalary(state, today) };
  const p = state.settings.pay;
  const key = monthKey(today);
  const days = payDays(p);
  // Paid twice a month: the parts already paid this month are counted (each is a salary transfer).
  const paidN = salariesOf(state, key).length;
  const part = Math.min(paidN, days.length - 1);
  const date = salaryDate(key, days[part]); // this month's (next unpaid) salary date
  const paid = paidN >= days.length ? salaryOf(state, key) : null; // the whole month is paid
  const due = !paid && today >= date;
  // The next payday Safe to spend counts down to: the nearest salary date after today not paid yet.
  const ahead = days.map((d, i) => ({ date: salaryDate(key, d), i })).filter((x) => x.i >= paidN && x.date > today);
  const next = ahead.length ? ahead[0].date : salaryDate(addMonths(key, 1), days[0]);
  const acc = state.settings.accounts.find((a) => a.id === p.buffer);
  const bal = accountBalances(state);
  const bufferBalance = toBase(state, bal[p.buffer] || 0, acc?.currency) ?? 0;
  const runway = p.amount > 0 ? Math.max(0, bufferBalance) / p.amount : 0;
  const partAmt = partAmount(p, paid ? 0 : part);
  return { on: true, key, label: monthLabel(key), amount: p.amount, date, paid, due, next, bufferBalance, runway, short: due && bufferBalance < partAmt, days, part, partAmount: partAmt };
}

// This month's salary: a transfer from the buffer to your spending account
// (converted when they are in different currencies). null without a rate.
export function salaryTx(state, today, { id, now = Date.now() } = {}) {
  const p = state.settings.pay;
  const key = monthKey(today);
  const accs = state.settings.accounts;
  const from = accs.find((a) => a.id === p.buffer);
  const to = accs.find((a) => a.id === p.to);
  if (!from || !to || !(p.amount > 0)) return null;
  // Paid twice a month: this payment is one half (the first, or the second once one is paid).
  const part = Math.min(salariesOf(state, key).length, payDays(p).length - 1);
  const pay = partAmount(p, part);
  const fromCur = from.currency || state.settings.currency;
  const toCur = to.currency || state.settings.currency;
  const out = fromBase(state, pay, fromCur);
  const inn = fromBase(state, pay, toCur);
  if (out == null || inn == null) return null;
  const amount = Math.round(out);
  return {
    id, createdAt: now, updatedAt: now, type: 'transfer', amount, currency: fromCur, rate: amount ? pay / amount : 1, base: pay,
    ...(toCur !== fromCur ? { toAmount: Math.round(inn) } : {}),
    date: today, from: p.buffer, to: p.to, note: `Salary · ${monthLabel(key)}`, salary: key,
  };
}

// "Your buffer covers 5.5 months" / "3 weeks".
export function runwayText(months) {
  if (months >= 1) return `${months >= 10 ? Math.round(months) : Math.round(months * 10) / 10} month${months >= 1 && months < 1.05 ? '' : 's'}`;
  const weeks = Math.floor(months * 4.3);
  return weeks >= 1 ? `${weeks} week${weeks === 1 ? '' : 's'}` : 'less than a week';
}

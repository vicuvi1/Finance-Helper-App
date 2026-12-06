// The monthly check-in: "last month, plan vs what happened". Pure and tested
// (tests/monthcheck.test.js). (js/checkin.js is the other check-in, the Sunday one.)
//
// Once a month, the first time the app runs in it, the forecast for that month
// is remembered (recordForecast → settings.forecastLog, synced): where all your
// money ends on the last day, what comes in and what goes out, from the one
// forecast (js/timeline.js, read only). When the month is over, checkMonth puts
// that next to what really happened, in a sentence:
//   "You ended 12k MDL above plan: spending was 8k MDL lower than expected."
// A snapshot made later in the month (the app wasn't opened on the 1st) already
// holds what happened until that day, so only the rest of the month is judged.
//
// settings.forecastLog = [{ month: 'YYYY-MM', from: 'YYYY-MM-DD' (made on),
//   end, income, spent (bani, main currency), at (ms) }], the last 24 months.
// Synced with its own merge (mergeForecastLog, js/sync.js): month by month the
// earlier forecast wins, so phone and desktop keep the same one.
// Money in bani, main currency. Dates 'YYYY-MM-DD', months 'YYYY-MM'.

import { monthSummary, rebuiltTotal } from './model.js';
import { timeline } from './timeline.js';
import { monthKey, addMonths, daysInMonth, monthLabel } from './dates.js';
import { formatMoney } from './money.js';

export const KEEP = 24;
const MONTH = /^\d{4}-\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const r100 = (c) => Math.round((Number(c) || 0) / 100) * 100;
const lastDay = (key) => `${key}-${String(daysInMonth(key)).padStart(2, '0')}`;

/** The remembered forecasts, cleaned, oldest month first. */
export function forecastLog(state) {
  const list = state?.settings?.forecastLog;
  if (!Array.isArray(list)) return [];
  return list.filter((x) => x && MONTH.test(x.month || '') && DAY.test(x.from || '') && [x.end, x.income, x.spent].every(Number.isFinite));
}

/**
 * The forecast for the month `today` is in, as it looks today:
 * { month, from, end (all your money on the last day), income, spent } or null
 * when there is nothing to forecast from yet.
 */
export function snapshotFor(state, today) {
  if (!state || state._sealed || !(state.tx || []).length) return null;
  const key = monthKey(today);
  const t = timeline(state, today, { months: 0 });
  const endOfMonth = t.months.find((m) => m.key === key);
  if (!endOfMonth) return null;
  const s = monthSummary(state, key); // what already happened this month (records dated later in it are in the balances too)
  const ahead = t.events.filter((e) => monthKey(e.date) === key);
  const daysLeft = daysInMonth(key) - Number(today.slice(8, 10));
  const income = s.income + ahead.reduce((a, e) => a + (e.all > 0 ? e.all : 0), 0);
  const spent = s.expense + t.daily * daysLeft + ahead.reduce((a, e) => a + (e.all < 0 ? -e.all : 0), 0);
  return { month: key, from: today, end: r100(endOfMonth.total), income: r100(income), spent: r100(spent) };
}

/** Two copies of the log (this device and the synced one): month by month the earlier forecast wins. */
export function mergeForecastLog(a, b) {
  const by = new Map();
  const better = (x, y) => (x.from !== y.from ? x.from < y.from : (x.at || 0) !== (y.at || 0) ? (x.at || 0) < (y.at || 0) : JSON.stringify(x) < JSON.stringify(y));
  for (const x of [...forecastLog({ settings: { forecastLog: a } }), ...forecastLog({ settings: { forecastLog: b } })]) {
    const have = by.get(x.month);
    if (!have || better(x, have)) by.set(x.month, x);
  }
  return [...by.values()].sort((x, y) => x.month.localeCompare(y.month)).slice(-KEEP);
}

/**
 * Once a month: remember this month's forecast (the first time the app runs in it).
 * Changes state.settings; true when something was added. Skips a locked copy.
 */
export function recordForecast(state, today, now = Date.now()) {
  if (!state?.settings || state._sealed) return false;
  const key = monthKey(today);
  const log = forecastLog(state);
  if (log.some((x) => x.month === key)) return false;
  const snap = snapshotFor(state, today);
  if (!snap) return false;
  state.settings.forecastLog = mergeForecastLog(log, [{ ...snap, at: now }]);
  state.settings.updatedAt = now;
  return true;
}

/** All your money at the end of a month: that month's last net-worth snapshot, else rebuilt from the records. */
function endTotal(state, key) {
  const end = lastDay(key);
  const snap = (state.netWorth || []).filter((x) => x?.date?.startsWith(key) && x.date <= end).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  return snap ? snap.total : rebuiltTotal(state, end);
}

/**
 * A month that is over against what its forecast said.
 * { month, from, partial, planned: { end, income, spent }, actual: { end, income, spent },
 *   diff: { end, income, spent } (actual − planned), tone: 'good' | 'close' | 'behind', words } | null
 * `f` formats bani (default: the main currency, short).
 */
export function checkMonth(state, key, f = null) {
  const snap = forecastLog(state).find((x) => x.month === key);
  if (!snap) return null;
  const s = monthSummary(state, key);
  const actual = { end: r100(endTotal(state, key)), income: r100(s.income), spent: r100(s.expense) };
  const planned = { end: snap.end, income: snap.income, spent: snap.spent };
  const diff = { end: actual.end - planned.end, income: actual.income - planned.income, spent: actual.spent - planned.spent };
  const near = Math.max(100000, Math.round(Math.abs(planned.end) * 0.01)); // within 1 000 lei (or 1%) = as planned
  const tone = diff.end >= -near ? 'good' : diff.end >= -Math.max(3 * near, Math.round(planned.spent * 0.1)) ? 'close' : 'behind';
  const out = { month: key, from: snap.from, partial: snap.from > `${key}-01`, planned, actual, diff, tone };
  out.words = checkWords(out, f || ((c) => formatMoney(r100(c), state.settings?.currency || 'MDL', { compact: true })));
  return out;
}

/** The check-in for last month (seen from `today`). */
export const checkinFor = (state, today, f = null) => checkMonth(state, addMonths(monthKey(today), -1), f);

/** The sentence: how the month ended against the plan, and the biggest reason. */
export function checkWords(c, f) {
  const { diff, planned } = c;
  const near = Math.max(100000, Math.round(Math.abs(planned.end) * 0.01));
  const big = 50000; // a reason is worth saying from 500 lei
  const reasons = [];
  if (Math.abs(diff.spent) >= big) reasons.push({ size: Math.abs(diff.spent), good: diff.spent < 0, text: `spending was ${f(Math.abs(diff.spent))} ${diff.spent < 0 ? 'lower' : 'higher'} than expected` });
  if (Math.abs(diff.income) >= big) reasons.push({ size: Math.abs(diff.income), good: diff.income > 0, text: `${diff.income > 0 ? 'more came in' : 'less came in'} than expected (${f(Math.abs(diff.income))})` });
  reasons.sort((a, b) => b.size - a.size);
  if (Math.abs(diff.end) < near) {
    const r = reasons[0];
    return `You ended ${monthLabel(c.month).split(' ')[0]} about where the plan said${r ? `, even though ${r.text}` : ''}.`;
  }
  const up = diff.end > 0;
  // The reasons that pushed the same way as the result; the biggest first, two at most.
  const why = reasons.filter((r) => r.good === up).slice(0, 2).map((r) => r.text);
  const head = `You ended ${f(Math.abs(diff.end))} ${up ? 'above' : 'below'} plan`;
  if (why.length) return `${head}: ${why.join(' and ')}.`;
  return `${head}. Income and spending were close to the plan, so it's mostly other changes (rates, transfers, balance fixes).`;
}

/** Home's step: the 1st to the 7th, until you looked at it on this device (meta.planCheckSeen). */
export function checkinDue(state, today) {
  if (Number(today.slice(8, 10)) > 7) return null;
  const c = checkinFor(state, today);
  if (!c) return null;
  if ((state.meta?.planCheckSeen || {})[c.month]) return null;
  return c;
}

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
//   end, income, spent (bani, main currency), at (ms), line?: [[date, total], …] every 7 days }],
//   the last 24 months.
// Synced with its own merge (mergeForecastLog, js/sync.js): month by month the
// earlier forecast wins, so phone and desktop keep the same one.
// Money in bani, main currency. Dates 'YYYY-MM-DD', months 'YYYY-MM'.

import { monthSummary } from './model.js';
import { endTotal } from './spendshape.js';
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
  const spent = s.expense + (endOfMonth.everyday ?? t.daily * daysLeft) + ahead.reduce((a, e) => a + (e.all < 0 ? -e.all : 0), 0);
  // The line itself, kept small: all your money every 7 days from `from`, and the last day
  // ([[date, total], …]), so a month that is over can be drawn against what happened (pastLine).
  const line = t.points.filter((p, i) => i % 7 === 0 || i === t.points.length - 1).map((p) => [p.date, r100(p.total)]);
  // adj: the correction from earlier misses that was on when this was made (spendshape.js learned).
  const adj = t.smart?.adjust && t.smart.adjust !== 1 ? { adj: t.smart.adjust } : {};
  return { month: key, from: today, end: r100(endOfMonth.total), income: r100(income), spent: r100(spent), line, ...adj };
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

/**
 * How good the forecast has been: the last (up to) 6 months that are over and have a
 * remembered forecast, each checked with checkMonth. A month's error = how far all your money
 * at its end was from the forecast, as a % of what it really was (at most 100%).
 * → { pct (100 − the mean error, at least 0, whole), months, last: { key, predicted, actual } } | null
 */
export function accuracy(state,today) {
  return forecastReview(state,today).score;
}

export function forecastReview(state, today) {
  const key = monthKey(today);
  const keys = forecastLog(state).map((x) => x.month).filter((m) => m < key).slice(-6);
  const checks = keys.map((m) => checkMonth(state, m, (c) => String(c))).filter(Boolean);
  const full = checks.filter(c=>!c.partial);
  const meanMiss = full.length ? Math.round(full.reduce((a,c)=>a+Math.abs(c.diff.end),0)/full.length) : null;
  if (!checks.length) return {checks,score:null,complete:0,meanMiss};
  const errs = checks.map((c) => Math.min(100, (Math.abs(c.diff.end) / Math.max(Math.abs(c.actual.end), 100)) * 100));
  const mean = errs.reduce((a, x) => a + x, 0) / errs.length;
  const last = checks.at(-1);
  const score = { pct: Math.max(0, Math.round(100 - mean)), months: checks.length, last: { key: last.month, predicted: last.planned.end, actual: last.actual.end } };
  return {checks,score,complete:full.length,meanMiss};
}

/**
 * Last month's forecast as a line: { key, from, points: [{ date, value }] } (all your money,
 * every 7 days from the day it was made and the month's last day), to draw against what
 * happened. null when last month has no remembered forecast, or it was remembered before the
 * log kept the line (`line`, added with the Next 90 days rework): the older entries hold only the month's end,
 * income and spending, not enough to draw a line.
 */
export function pastLine(state, today) {
  const key = addMonths(monthKey(today), -1);
  const snap = (state?.settings?.forecastLog || []).find((x) => x && x.month === key);
  if (!snap || !Array.isArray(snap.line) || snap.line.length < 2) return null;
  const points = snap.line.filter((p) => Array.isArray(p) && DAY.test(p[0] || '') && Number.isFinite(p[1])).map(([date, value]) => ({ date, value }));
  return points.length >= 2 ? { key, from: snap.from, points } : null;
}

/** Home's step: the 1st to the 7th, until you looked at it on this device (meta.planCheckSeen). */
export function checkinDue(state, today) {
  if (Number(today.slice(8, 10)) > 7) return null;
  const c = checkinFor(state, today);
  if (!c) return null;
  if ((state.meta?.planCheckSeen || {})[c.month]) return null;
  return c;
}

/**
 * The same miss, month after month (no AI): the last 3 finished months that have a remembered
 * forecast (at least 2 of them), and EVERY one of them missed the same way by a clear amount.
 *   income: less came in than planned by ≥ 500 lei and ≥ 5% → likely a pay amount set too high;
 *   spend:  spending was over the plan by ≥ 500 lei and ≥ 10% → the plan's daily estimate runs low.
 * → [{ kind: 'income' | 'spend', months: ['YYYY-MM', …], avg (bani a month, > 0, whole lei), words }]
 *   (biggest first), or [] when the forecast has no steady lean.
 */
export function forecastBias(state, today, f = null) {
  const key = monthKey(today);
  const fmt = f || ((c) => formatMoney(r100(c), state.settings?.currency || 'MDL', { compact: true }));
  const checks = [];
  for (let i=1;i<=3;i++) {
    const c = checkMonth(state,addMonths(key,-i),String);
    if (!c || c.partial) break;
    checks.unshift(c);
  }
  if (checks.length < 2) return [];
  const out = [];
  const lean = (kind, miss, min, pct) => {
    const gaps = checks.map((c) => miss(c));
    if (!checks.every((c, i) => gaps[i] >= Math.max(min, Math.round(Math.abs(kind === 'income' ? c.planned.income : c.planned.spent) * pct)))) return;
    const avg = r100(gaps.reduce((a, x) => a + x, 0) / gaps.length);
    const n = checks.length;
    const words = kind === 'income'
      ? `Less came in than planned ${n} months running, about ${fmt(avg)} a month. If your pay changed, update it so the plan stops counting on money that doesn't come.`
      : `You spent more than planned ${n} months running, about ${fmt(avg)} a month. The plan learns from your last 90 days, so it catches up slowly; a monthly limit keeps it honest.`;
    out.push({ kind, months: checks.map((c) => c.month), avg, words });
  };
  lean('income', (c) => -c.diff.income, 50000, 0.05);
  lean('spend', (c) => c.diff.spent, 50000, 0.1);
  return out.sort((a, b) => b.avg - a.avg);
}

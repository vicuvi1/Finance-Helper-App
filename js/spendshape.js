// How your everyday spending moves, so the one forecast (js/timeline.js) can follow it
// instead of taking the same amount off every day. Pure and tested (tests/spendshape.test.js).
// Three things, each learned only when there is enough history, each neutral (×1) otherwise:
//
//   rhythm   your week and your month: a factor per weekday (Mon…Sun) and per part of the
//            month (days 1–10, 11–20, 21–end), from the last 90 days. One huge day is capped
//            so a single purchase doesn't make "Tuesdays cost triple".
//   season   a factor per calendar month from the same months last year (the last 12 full
//            months, 24 when there are that many): December against your usual month.
//   learned  how the forecast missed before: settings.forecastLog (js/monthcheck.js) keeps
//            what each month's forecast said. `adjust` = the usual actual ÷ planned spending
//            (the middle one of the last 3–6 finished months, half of it applied), and
//            `monthErr` = how far the month's end usually was from the forecast, which
//            sizes the likely range.
//
// spendShape(state, today) → { on, daily, base, weekday[7], part[3], season{MM}, adjust,
//   monthErr, used: { rhythm, season, learned }, notes: [plain sentences], perDay(date) }
// perDay(date) = bani of everyday spending the forecast takes off on that day.
// The mean over a usual stretch stays `daily` (forecast.js dailySpend): the shape moves
// spending between days and months, `adjust` is the only part that changes the level.
// Off with settings.forecastSmart === false (then perDay is `daily` every day).
// Money in bani, main currency. Dates 'YYYY-MM-DD'.

import { monthSummary, rebuiltTotal, B } from './model.js';
import { dailySpend } from './forecast.js';
import { countsAsSpending, signed } from './catshare.js';
import { addDays, daysBetween, monthKey, addMonths, daysInMonth, dowIndex, DOW_LONG, MONTHS } from './dates.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const partOf = (date) => { const d = Number(date.slice(8, 10)); return d <= 10 ? 0 : d <= 20 ? 1 : 2; };
const everyday = (state) => state.tx.filter((t) => countsAsSpending(t) && !t.recurring);

export const MIN_RHYTHM_DAYS = 56; // 8 weeks of records before the week's shape counts
export const MIN_SPEND_DAYS = 20; // and at least this many days with spending in them
export const MIN_LEARN_MONTHS = 3; // finished months with a remembered forecast

/** Everyday spending per day in a range: Map(date → bani). */
function byDay(list, from, to) {
  const by = new Map();
  for (const t of list) if (t.date >= from && t.date <= to) by.set(t.date, (by.get(t.date) || 0) + signed(t, B(t)));
  return by;
}

/**
 * Your week and month: { weekday: [7] (Monday first), part: [3], ok }. Each set averages 1,
 * so a full week (or month) still adds up to the same total.
 */
export function rhythm(state, today, window = 90) {
  const flat = { weekday: Array(7).fill(1), part: [1, 1, 1], ok: false };
  const list = everyday(state);
  const since = addDays(today, -window + 1);
  const by = byDay(list, since, today);
  if (by.size < MIN_SPEND_DAYS) return flat;
  const first = [...by.keys()].reduce((m, d) => (d < m ? d : m), today);
  const span = daysBetween(first, today) + 1;
  if (span < MIN_RHYTHM_DAYS) return flat;
  // One very big day counts as five usual spending days at most.
  const cap = median([...by.values()].filter((v) => v > 0)) * 5 || Infinity;
  const wSum = Array(7).fill(0); const wN = Array(7).fill(0);
  const pSum = [0, 0, 0]; const pN = [0, 0, 0];
  let total = 0;
  for (let i = 0; i < span; i++) {
    const date = addDays(first, i);
    const v = clamp(by.get(date) || 0, 0, cap);
    const w = dowIndex(date); const p = partOf(date);
    wSum[w] += v; wN[w] += 1; pSum[p] += v; pN[p] += 1; total += v;
  }
  const avg = total / span;
  if (!(avg > 0)) return flat;
  // Pulled toward 1 while there are few samples, kept inside sane bounds, then set to average 1.
  const shape = (sum, n, k, lo, hi) => {
    const raw = sum.map((s, i) => (n[i] ? clamp(1 + ((s / n[i]) / avg - 1) * (n[i] / (n[i] + k)), lo, hi) : 1));
    const m = sum.reduce((a, _, i) => a + raw[i] * n[i], 0) / n.reduce((a, x) => a + x, 0);
    return raw.map((x) => Math.round((x / m) * 1000) / 1000);
  };
  return { weekday: shape(wSum, wN, 4, 0.4, 2.2), part: shape(pSum, pN, 30, 0.7, 1.4), ok: true };
}

/**
 * Seasons: { factor: { '01'…'12' } (your usual month = 1), ok, years }. Needs the last 12
 * full months to all be inside your records; half of last year's swing is used (one year is
 * thin evidence), within 0.7–1.5.
 */
export function seasons(state, today) {
  const flat = { factor: {}, ok: false, years: 0 };
  const list = everyday(state);
  if (!list.length) return flat;
  const key = monthKey(today);
  const first = list.reduce((m, t) => (t.date < m ? t.date : m), today);
  const full = (n) => monthKey(first) <= addMonths(key, -n) && first <= `${addMonths(key, -n)}-07`;
  if (!full(12)) return flat;
  const years = full(24) ? 2 : 1;
  const totals = new Map();
  for (const t of list) { const k = monthKey(t.date); totals.set(k, (totals.get(k) || 0) + signed(t, B(t))); }
  const factor = {};
  for (let y = 0; y < years; y++) {
    const keys = Array.from({ length: 12 }, (_, i) => addMonths(key, -(12 * y) - 12 + i));
    const perDay = keys.map((k) => Math.max(0, totals.get(k) || 0) / daysInMonth(k));
    if (perDay.filter((v) => v > 0).length < 10) { if (!y) return flat; break; }
    const m = mean(perDay);
    keys.forEach((k, i) => { (factor[k.slice(5)] ||= []).push(perDay[i] / m); });
  }
  const out = {};
  for (const [mm, a] of Object.entries(factor)) out[mm] = Math.round(clamp(1 + (mean(a) - 1) * 0.5, 0.7, 1.5) * 1000) / 1000;
  return { factor: out, ok: true, years };
}

/** All your money at the end of a month: that month's last net-worth snapshot, else rebuilt from the records. */
export function endTotal(state, key) {
  const end = `${key}-${String(daysInMonth(key)).padStart(2, '0')}`;
  const snap = (state.netWorth || []).filter((x) => x?.date?.startsWith(key) && x.date <= end).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  return snap ? snap.total : rebuiltTotal(state, end);
}

/**
 * What the remembered forecasts teach: the last 6 finished months whose forecast was made
 * in the month's first 10 days (a later one already holds most of what happened).
 * → { adjust (× on everyday spending, 0.85–1.3; 1 with fewer than 3 months), monthErr (bani:
 *     the usual distance between the month's real end and the forecast; 0 unknown), months }
 * An entry made while an adjustment was on carries it (`adj`), so the lesson is measured
 * against the plain forecast and doesn't chase its own tail.
 */
export function learned(state, today) {
  const none = { adjust: 1, monthErr: 0, months: 0 };
  const log = state?.settings?.forecastLog;
  if (!Array.isArray(log)) return none;
  const key = monthKey(today);
  const rows = log.filter((x) => x && /^\d{4}-\d{2}$/.test(x.month || '') && x.month < key && typeof x.from === 'string' && x.from <= `${x.month}-10`
    && [x.end, x.spent].every(Number.isFinite) && x.spent > 0).sort((a, b) => a.month.localeCompare(b.month)).slice(-6);
  if (rows.length < MIN_LEARN_MONTHS) return { ...none, months: rows.length };
  const ratios = []; const errs = [];
  for (const x of rows) {
    const s = monthSummary(state, x.month);
    const adj = Number.isFinite(x.adj) && x.adj > 0 ? x.adj : 1;
    ratios.push(clamp((s.expense / x.spent) * adj, 0.5, 2));
    errs.push(Math.abs(endTotal(state, x.month) - x.end));
  }
  const adjust = Math.round(clamp(1 + (median(ratios) - 1) * 0.5, 0.85, 1.3) * 100) / 100;
  return { adjust: Math.abs(adjust - 1) < 0.03 ? 1 : adjust, monthErr: Math.round(median(errs)), months: rows.length };
}

const pctWords = (f) => `${f >= 1 ? '+' : '−'}${Math.round(Math.abs(f - 1) * 100)}%`;

/** Everything together (see the top of the file). */
export function spendShape(state, today, { window = 90 } = {}) {
  const daily = dailySpend(state, today, window);
  const on = state?.settings?.forecastSmart !== false;
  const off = { on, daily, base: daily, weekday: Array(7).fill(1), part: [1, 1, 1], season: {}, adjust: 1, monthErr: 0, used: { rhythm: false, season: false, learned: false }, notes: [], perDay: () => daily };
  if (!on || !(daily > 0)) return off;
  const r = rhythm(state, today, window);
  const se = seasons(state, today);
  const le = learned(state, today);
  // `daily` comes from the last 90 days, which have their own season in them: take it out
  // first, so a December measured in December isn't counted twice.
  let base = daily;
  if (se.ok) {
    let sum = 0;
    for (let i = 0; i < window; i++) sum += se.factor[addDays(today, -i).slice(5, 7)] || 1;
    base = daily / (sum / window);
  }
  const perDay = (date) => Math.max(0, Math.round(base * (se.factor[date.slice(5, 7)] || 1) * r.weekday[dowIndex(date)] * r.part[partOf(date)] * le.adjust));
  const notes = [];
  if (r.ok) {
    const hi = r.weekday.indexOf(Math.max(...r.weekday)); const lo = r.weekday.indexOf(Math.min(...r.weekday));
    if (r.weekday[hi] - r.weekday[lo] >= 0.15) notes.push(`${DOW_LONG[hi]}s are your dearest days (${pctWords(r.weekday[hi])}), ${DOW_LONG[lo]}s the cheapest (${pctWords(r.weekday[lo])}).`);
    const names = ['the first ten days', 'the middle', 'the last ten days'];
    const ph = r.part.indexOf(Math.max(...r.part));
    if (r.part[ph] >= 1.08) notes.push(`You spend more in ${names[ph]} of the month (${pctWords(r.part[ph])}).`);
  }
  if (se.ok) {
    const ahead = Array.from({ length: 12 }, (_, i) => addMonths(monthKey(today), i).slice(5));
    const big = ahead.filter((mm) => Math.abs((se.factor[mm] || 1) - 1) >= 0.08).slice(0, 3);
    if (big.length) notes.push(`From last year: ${big.map((mm) => `${MONTHS[Number(mm) - 1]} ${pctWords(se.factor[mm])}`).join(', ')}.`);
  }
  if (le.adjust !== 1) notes.push(`Over the last ${le.months} months you spent ${le.adjust > 1 ? 'more' : 'less'} than the forecast said, so everyday spending is counted ${pctWords(le.adjust)}.`);
  return { on, daily, base, weekday: r.weekday, part: r.part, season: se.factor, adjust: le.adjust, monthErr: le.monthErr, used: { rhythm: r.ok, season: se.ok, learned: le.months >= MIN_LEARN_MONTHS }, notes, perDay };
}

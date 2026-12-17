// How sure is the forecast, and what moves it. Pure and tested (tests/outlook.test.js).
// Everything here reads the one forecast (js/timeline.js) and changes no record.
//
//   odds(state, today, { days, floor, runs })
//       Many possible futures instead of one line. In each: every day's everyday spending is a
//       real day drawn from your last 90 days (so quiet days and dear days come as often as
//       they really do), estimated income is ±15%, an unpaid invoice comes two weeks late one
//       time in four, and money in another currency follows a rate that drifts (2% a month).
//       → how often you stay above your floor, how often you go under zero, the day it is most
//       likely, and the range the last day lands in. The same day gives the same answer (the
//       dice are seeded with the date), so the numbers don't flicker.
//   drivers(state, today)
//       What the amount 12 months from now depends on most: one line each, biggest first.
//   runway(state, today)
//       If no more income came in: how many months all your money lasts at your bills and
//       everyday spending.
//   priceRise(points, spentAMonth, pct)
//       A line month by month with everyday prices rising pct % a year (your spending grows,
//       income stays): the same line lowered by what the rise costs up to each month.
//
// Money in bani, main currency. Dates 'YYYY-MM-DD', months 'YYYY-MM'.

import { B } from './model.js';
import { timeline } from './timeline.js';
import { countsAsSpending, signed } from './catshare.js';
import { addDays, daysBetween } from './dates.js';

export const FX_MONTH = 0.02; // how far a rate usually moves in a month
export const USUAL_SWING = 0.15; // estimated income: ± this share
export const LATE_INVOICE = 0.25; // one invoice in four comes late…
export const LATE_DAYS = 14; // …by two weeks

/** A small seeded generator (mulberry32): the same seed gives the same numbers. */
export function seeded(seed) {
  let a = 0;
  for (const ch of String(seed)) a = (Math.imul(a, 31) + ch.charCodeAt(0)) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const normal = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

/** Everyday spending of each of the last `window` days (zeros included), as dailySpend counts it. */
export function spendDays(state, today, window = 90) {
  const since = addDays(today, -window + 1);
  const by = new Map();
  let first = today;
  for (const t of state.tx || []) {
    if (!countsAsSpending(t) || t.recurring || t.date < since || t.date > today) continue;
    by.set(t.date, (by.get(t.date) || 0) + signed(t, B(t)));
    if (t.date < first) first = t.date;
  }
  if (!by.size) return [];
  const span = Math.max(14, daysBetween(first, today) + 1);
  return Array.from({ length: span }, (_, i) => by.get(addDays(today, -i)) || 0);
}

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))];

/**
 * → { runs, days, floor, stay (0..1: never under the floor), zero (0..1: under zero at some point),
 *     worst: { date, share } | null (the day most futures are under the floor),
 *     end: { p10, p50, p90 }, low: { p10, p50, p90 } (the lowest point of each future),
 *     plan: { end, low } (the one forecast), parts: { spending, income, rates } (which of the
 *     three is in play) } | null (nothing to forecast)
 */
export function odds(state, today, { days = 90, floor = null, runs = 400, t = null } = {}) {
  const line = t || timeline(state, today, { days });
  if (!line?.points?.length || (!line.start && !line.events.length && !line.daily)) return null;
  const n = Math.min(days, line.points.length - 1);
  const keep = Math.max(0, Math.round(Number(floor ?? state.settings?.moneyFloor) || 0));
  const hist = spendDays(state, today);
  const mean = hist.length ? hist.reduce((a, x) => a + x, 0) / hist.length : 0;
  const rnd = seeded(`${today}:${days}:${keep}`);
  const idx = (date) => daysBetween(today, date);
  const usual = line.events.filter((e) => e.kind === 'usual' && e.amount > 0 && idx(e.date) <= n);
  const invoices = line.events.filter((e) => e.kind === 'invoice' && e.amount > 0 && idx(e.date) <= n);
  const foreign = line.events.filter((e) => e.orig && e.amount && idx(e.date) <= n);
  const under = Array(n + 1).fill(0);
  const ends = [];
  const lows = [];
  let stay = 0;
  let zero = 0;
  const step = FX_MONTH / Math.sqrt(30);
  for (let r = 0; r < runs; r++) {
    const adj = Array(n + 1).fill(0); // a change on day d that lasts from then on
    for (const e of usual) adj[idx(e.date)] += Math.round(e.amount * USUAL_SWING * normal(rnd));
    for (const e of invoices) {
      if (rnd() >= LATE_INVOICE) continue;
      const d = idx(e.date);
      adj[d] -= e.amount;
      if (d + LATE_DAYS <= n) adj[d + LATE_DAYS] += e.amount;
    }
    let walk = 0;
    let fi = 0;
    const fx = [...foreign].sort((a, b) => a.date.localeCompare(b.date));
    let dev = 0;
    let lowest = Infinity;
    let was = false;
    let neg = false;
    for (let d = 0; d <= n; d++) {
      if (d > 0) {
        if (hist.length) dev += adj[d] - (hist[Math.floor(rnd() * hist.length)] - mean); else dev += adj[d];
        if (fx.length) walk += step * normal(rnd);
      } else dev += adj[0];
      for (; fi < fx.length && idx(fx[fi].date) <= d; fi++) dev += Math.round(fx[fi].amount * (Math.exp(walk) - 1));
      const v = line.points[d].value + dev;
      if (v < lowest) lowest = v;
      if (v < keep) { under[d] += 1; was = true; }
      if (v < 0) neg = true;
      if (d === n) ends.push(v);
    }
    lows.push(lowest);
    if (!was) stay += 1;
    if (neg) zero += 1;
  }
  ends.sort((a, b) => a - b);
  lows.sort((a, b) => a - b);
  let worst = null;
  under.forEach((c, d) => { if (c && (!worst || c > worst.c)) worst = { c, d }; });
  const three = (a) => ({ p10: pct(a, 0.1), p50: pct(a, 0.5), p90: pct(a, 0.9) });
  return {
    runs, days: n, floor: keep, stay: stay / runs, zero: zero / runs,
    worst: worst ? { date: line.points[worst.d].date, share: worst.c / runs } : null,
    end: three(ends), low: three(lows),
    plan: { end: line.points[n].value, low: Math.min(...line.points.slice(0, n + 1).map((p) => p.value)) },
    parts: { spending: hist.length > 0 && mean > 0, income: usual.length + invoices.length > 0, rates: foreign.length > 0 },
  };
}

/** "9 in 10", "1 in 4", "almost certain", "about even": a share in plain words. */
export function oddsWords(share) {
  if (share >= 0.985) return 'almost certain';
  if (share <= 0.015) return 'almost never';
  if (share >= 0.45 && share <= 0.55) return 'about even';
  if (share > 0.55) { const n = share >= 0.95 ? 20 : share >= 0.85 ? 10 : share >= 0.78 ? 5 : share >= 0.7 ? 4 : share >= 0.62 ? 3 : 5; const k = Math.round(share * n); return `${Math.min(n - 1, Math.max(1, k))} in ${n}`; }
  const n = Math.max(2, Math.round(1 / share));
  return `1 in ${n}`;
}

/**
 * What the amount in 12 months depends on most: [{ id, label, impact (bani, the size of the
 * swing), words }] biggest first, at most `count`. Each is one plain "if": the dollar 5% weaker,
 * everyday spending 10% higher, your biggest income a month late, your biggest bill 10% dearer.
 * `f` formats bani.
 */
export function drivers(state, today, { count = 4, f = (c) => String(c), t = null } = {}) {
  const line = t || timeline(state, today, { months: 12 });
  if (!line?.points?.length) return [];
  const days = line.points.length - 1;
  const out = [];
  const byCur = new Map();
  for (const e of line.events) if (e.orig && e.all) byCur.set(e.orig.currency, (byCur.get(e.orig.currency) || 0) + e.all);
  for (const [cur, sum] of byCur) {
    const swing = Math.round(Math.abs(sum) * 0.05);
    if (swing) out.push({ id: `fx:${cur}`, label: `The ${cur} rate`, impact: swing, words: sum > 0 ? `${cur} 5% weaker: about ${f(swing)} less over the year (your ${cur} income is worth less).` : `${cur} 5% dearer: about ${f(swing)} more to pay over the year.` });
  }
  const everyday = Math.round((line.months?.at(-1)?.everyday ?? line.daily * days) * 0.1);
  if (everyday > 0) out.push({ id: 'everyday', label: 'Everyday spending', impact: everyday, words: `10% more on everyday things: about ${f(everyday)} less after 12 months.` });
  const sums = (pick) => { const m = new Map(); for (const e of line.events) { if (!pick(e)) continue; const k = e.rule || e.label; const x = m.get(k) || { label: e.label, sum: 0, n: 0, one: 0 }; x.sum += e.all; x.n += 1; x.one = Math.max(x.one, Math.abs(e.all)); m.set(k, x); } return [...m.values()]; };
  const inc = sums((e) => e.all > 0 && e.kind !== 'save').sort((a, b) => b.sum - a.sum)[0];
  if (inc && inc.one) out.push({ id: 'income', label: `${inc.label} arriving`, impact: inc.one, words: `If ${inc.label} skips one time: ${f(inc.one)} less.${inc.n > 1 ? ` It is ${f(inc.sum)} of your year.` : ''}` });
  const bill = sums((e) => e.all < 0 && e.kind !== 'save' && e.kind !== 'buy').sort((a, b) => a.sum - b.sum)[0];
  if (bill && bill.n > 1) { const swing = Math.round(Math.abs(bill.sum) * 0.1); if (swing) out.push({ id: 'bill', label: `${bill.label}`, impact: swing, words: `If ${bill.label} goes up 10%: about ${f(swing)} more over the year.` }); }
  return out.sort((a, b) => b.impact - a.impact).slice(0, count);
}

/**
 * If no more income came in from today: { months (one decimal; null = you don't spend),
 * until ('YYYY-MM-DD' | null), burn (bani a month: bills + everyday), money (all your money now), more (lasts beyond 5 years) }
 */
export function runway(state, today) {
  const line = timeline(state, today, { months: 12, incomeScale: 0, save: false });
  if (!line?.points?.length) return null;
  const money = line.start + line.other;
  const hit = line.points.find((p) => p.total < 0);
  const days = line.points.length - 1;
  const burn = Math.round(((money - line.points.at(-1).total) / Math.max(1, days)) * 30.44);
  if (hit) { const d = daysBetween(today, hit.date); return { months: Math.round((d / 30.44) * 10) / 10, until: hit.date, burn, money, more: false }; }
  if (!(burn > 0)) return { months: null, until: null, burn: 0, money, more: true };
  const months = money / burn;
  return months > 60 ? { months: 60, until: null, burn, money, more: true } : { months: Math.round(months * 10) / 10, until: addDays(today, Math.round(months * 30.44)), burn, money, more: false };
}

/**
 * points: [{ key, value, low?, high? }] month by month (index 0 = now). Everyday prices rise
 * `pct` % a year on `spent` (bani a month): each month costs a little more than the one
 * before, and the line is lowered by what that adds up to. → new points (the same keys).
 */
export function priceRise(points, spent, pct) {
  const r = Number(pct) / 100;
  if (!(r > 0) || !(spent > 0) || !points?.length) return points;
  let cum = 0;
  return points.map((p, i) => {
    if (i > 0) cum += Math.round(spent * ((1 + r) ** (i / 12) - 1));
    return { ...p, value: p.value - cum, ...(p.low != null ? { low: p.low - cum } : {}), ...(p.high != null ? { high: p.high - cum } : {}) };
  });
}

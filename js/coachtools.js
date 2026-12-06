// The coach's deeper READ tools (pure, tested: tests/coachtools.test.js). The AI never
// does the math: each tool here works the numbers out with the app's own pure functions
// and hands back compact results with plain-word summaries. Nothing here changes data.
//
//   simulate      several changes at once (earn more/less, spend more/less, a new bill,
//                 a one-off, income that stops) run through the one forecast
//                 (js/timeline.js via futureLine, then extendLine past 12 months): the line
//                 month by month, the lowest point, when money would go under zero, money in
//                 12 months and how the money goal (settings.wealthGoal) moves.
//   solve         answers backwards by searching over simulate (binary search, whole
//                 hundreds): max_monthly_spend, best_month, monthly_saving_needed, target_date.
//   stressTest    lose a client, the dollar drops, a surprise cost: how long money lasts,
//                 the lowest point and what to do now (suggestions built from the numbers).
//   deepDive      one category or shop: 12 months, usual (median), spikes, top places,
//                 weekdays, against its budget and the spending limit.
//   subscriptionsReport  every repeating payment, price rises, maybe forgotten, cost a year.
//   explainChange why money moved between two days: income, spending by category, exchange
//                 rates, transfers out of tracked money, loans, corrections.
//   fxImpact      what dollar (or euro) rate moves did to this year's income; "if −10%".
//   taxReport     what is owed and by when, and what to set aside from each payment.
//
// Pure functions take and return bani (main currency). runCoachTool / COACH_TOOLS are the
// AI side: amounts in whole units, as every other coach tool (js/ai.js).

import * as M from './model.js';
import { addDays, addMonths, monthKey, daysInMonth, monthsBetween, monthLabel, dowIndex, DOW_LONG } from './dates.js';
import { timeline } from './timeline.js';
import { futureLine, pace, extendLine, EXAMPLE_RATE, cleanGoal, goalProgress, clientShare, taxPlan } from './future.js';
import { lifeEvents, toScenario } from './lifeevents.js';
import { moneyLayers } from './layers.js';
import { usualIncome, dailySpend } from './forecast.js';
import { countsAsIncome, countsAsSpending, signed, isCorrection } from './catshare.js';
import { rateOnDay } from './fx.js';
import { subscriptionRows } from './subslist.js';
import { priceRises, staleSubscriptions } from './smartwarn.js';
import { costPerUse } from './subuse.js';
import { payeeKey } from './subs.js';
import { perMonth as rulePerMonth } from './recurring.js';
import { taxYear } from './tax.js';
import { limitStatus, isEveryday } from './safespend.js';

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const onDay = (k, day) => `${k}-${String(Math.max(1, Math.min(day, daysInMonth(k)))).padStart(2, '0')}`;
const lastDay = (k) => onDay(k, 31);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2)) : 0; };
const lowestOf = (pts, f = 'value') => pts.reduce((lo, p) => (p[f] < lo[f] ? p : lo), pts[0]);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const STEP = 10000; // searches answer in whole hundreds (100 units)

/** Whole units → bani. */
export const toBani = (x) => Math.round((Number(x) || 0) * 100);
/** Bani → whole units for the AI ("1234.5" style numbers, like js/ai.js). */
export const units = (bani) => { const v = Math.round(Number(bani) || 0) / 100; return Number.isInteger(v) ? v : Math.round(v * 100) / 100; };
/** "12 345 MDL" (whole units, no hiding: the coach's own summaries). */
export function money(bani, cur = 'MDL') {
  const v = Math.round(Math.abs(Number(bani) || 0) / 100);
  const s = String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${bani < 0 && v ? '−' : ''}${s} ${cur}`;
}
const signedMoney = (bani, cur) => `${bani > 0 ? '+' : ''}${money(bani, cur)}`;

// ---------- simulate ----------

export const CHANGE_KINDS = ['income', 'spend', 'bill', 'oneoff', 'lose_income'];

/**
 * Changes, cleaned (amounts in bani). kind: income (+ a month), spend (everyday spending
 * a month, spread over the days; negative = spend less), bill (a monthly bill on `day`),
 * oneoff (once in `from`; negative = money that comes in), lose_income (− a month; no
 * amount = your usual income). from 'YYYY-MM' (default this month; earlier = this month),
 * months (how long; none = for good). Up to 10.
 */
export function cleanChanges(state, today, changes = []) {
  const key = monthKey(today);
  const list = Array.isArray(changes) ? changes : [];
  return list.slice(0, 10).map((c) => {
    const kind = CHANGE_KINDS.includes(c?.kind) ? c.kind : null;
    if (!kind) return null;
    let amount = Math.round(Number(c.amount) || 0);
    if (kind === 'lose_income' && !amount) {
      const u = usualIncome(state, today);
      amount = u ? u.amount : Math.max(0, pace(state, today).income);
    }
    if (!amount) return null;
    const from = isMonth(c.from) && c.from > key ? c.from : key;
    const months = Number(c.months) >= 1 ? Math.min(240, Math.round(Number(c.months))) : null;
    const day = Number(c.day) >= 1 && Number(c.day) <= 31 ? Math.round(Number(c.day)) : null;
    const label = String(c.label || '').replace(/\s+/g, ' ').trim().slice(0, 40) || ({ income: 'Earn more', spend: amount > 0 ? 'Spend more' : 'Spend less', bill: 'New bill', oneoff: 'One-off', lose_income: 'Income stops' })[kind];
    return { kind, amount, from, months, day, label };
  }).filter(Boolean);
}

/** What all the changes add to (or take from) your money by the end of `date` (bani). */
export function changesBy(changes, today, date) {
  const key = monthKey(today);
  const tDay = Number(today.slice(8, 10));
  const endK = monthKey(date);
  const tomorrow = addDays(today, 1);
  let sum = 0;
  for (const c of changes) {
    const last = c.kind === 'oneoff' ? c.from : c.months ? addMonths(c.from, c.months - 1) : endK;
    const sign = c.kind === 'income' ? 1 : -1;
    for (let k = c.from; k <= endK && k <= last; k = addMonths(k, 1)) {
      if (c.kind === 'spend') {
        // Spread over the month's days, as the forecast does with a monthly spending change.
        const dim = daysInMonth(k);
        const d0 = k === key ? tDay : 0;
        const d1 = k === endK ? Number(date.slice(8, 10)) : dim;
        if (d1 > d0) sum -= Math.round((c.amount * d1) / dim) - Math.round((c.amount * d0) / dim);
      } else {
        let e = onDay(k, c.day || 1);
        if (e <= today) e = tomorrow; // this month's day has gone: it counts tomorrow
        if (e <= date) sum += sign * c.amount;
      }
    }
  }
  return sum;
}

/**
 * The forecast without changes, built once (searches reuse it): your life events that
 * are on are counted, as Can I afford it? does.
 * { key, currency, daily: [{date, value, total}], line: [{key, value}] (13), far: [...] (121), pace, goal, events }
 */
export function forecastBase(state, today) {
  const events = lifeEvents(state).filter((e) => e.on !== false);
  const sc = toScenario(events, today);
  // All-money what-ifs: a big buy is weighed against all your money, so spending money here
  // keeps what you'd move to savings on payday (save: false), as before the savings moves.
  const t = timeline(state, today, { months: 12, scenario: sc, save: false });
  const line = futureLine(state, today, sc);
  const p = pace(state, today);
  const L = moneyLayers(state, today);
  const invested = Math.max(0, L.layers.find((l) => l.id === 'invest')?.amount || 0);
  const far = extendLine(line, { years: 10, perMonth: p.kept + (sc.income || 0) - (sc.spend || 0), invested, ratePct: EXAMPLE_RATE });
  return {
    today, key: monthKey(today), currency: state.settings.currency || 'MDL',
    daily: t.points.map((x) => ({ date: x.date, value: x.value, total: x.total })),
    line: line.points.map((x) => ({ key: x.key, value: x.value })),
    far: far.points.map((x) => ({ key: x.key, value: x.value })),
    pace: p, goal: cleanGoal(state.settings.wealthGoal), events: events.map((e) => e.name), layers: L,
  };
}

/** Months 0..h: up to 12 the forecast as it is, longer with the 10-year line (growth included). */
const lineFor = (base, h) => (h <= 12 ? base.line : base.far).slice(0, h + 1);

/**
 * Several changes at once through the one forecast. changes: cleanChanges shape or raw
 * (bani). opts.months: how far to look (1-120, default 12). opts.base: a forecastBase to reuse.
 * → { months: [{key, value, base}], lowest: {key, value}, lowestSpending: {date, value},
 *     belowZero: { spending: date|null, all: key|null }, at12: {value, base, diff},
 *     end: {key, value, base, diff}, goal, changes, horizon, events, summary }
 */
export function simulate(state, today, changes = [], opts = {}) {
  const base = opts.base || forecastBase(state, today);
  const list = opts.clean === false ? changes : cleanChanges(state, today, changes);
  const h = clamp(Math.round(Number(opts.months) || 12), 1, 120);
  const at = (p, i) => (i === 0 ? 0 : changesBy(list, today, lastDay(p.key)));
  const months = lineFor(base, h).map((p, i) => ({ key: p.key, value: p.value + at(p, i), base: p.value }));
  const lowest = lowestOf(months);
  const daily = base.daily.map((p) => ({ date: p.date, value: p.value + changesBy(list, today, p.date) }));
  const lowSpend = lowestOf(daily);
  const belowSpend = daily.find((p) => p.value < 0)?.date || null;
  const belowAll = months.find((p) => p.value < 0)?.key || null;
  const p12 = base.line[12];
  const v12 = p12.value + changesBy(list, today, lastDay(p12.key));
  const endP = months.at(-1);
  let goal = null;
  if (base.goal) {
    const adj = base.far.map((p, i) => ({ key: p.key, value: p.value + at(p, i) }));
    const was = goalProgress(base.far, base.goal);
    const now = goalProgress(adj, base.goal);
    goal = { amount: base.goal.amount, by: base.goal.date, asNow: was, withChanges: now,
      monthsLater: was?.away != null && now?.away != null ? now.away - was.away : null };
  }
  const r = {
    horizon: h, changes: list, months, lowest: { key: lowest.key, value: lowest.value },
    lowestSpending: { date: lowSpend.date, value: lowSpend.value }, belowZero: { spending: belowSpend, all: belowAll },
    at12: { key: p12.key, value: v12, base: p12.value, diff: v12 - p12.value },
    end: { key: endP.key, value: endP.value, base: endP.base, diff: endP.value - endP.base },
    goal, events: base.events, pace: base.pace,
  };
  r.summary = simulateText(r, base.currency);
  return r;
}

export function simulateText(r, cur = 'MDL') {
  const m = (x) => money(x, cur);
  const parts = [`With ${r.changes.length ? 'these changes' : 'no changes'} you would have ${m(r.end.value)} at the end of ${monthLabel(r.end.key)} (${r.end.diff ? `${signedMoney(r.end.diff, cur)} against as now` : 'the same as now'}).`];
  parts.push(`Lowest point: ${m(r.lowest.value)} in ${monthLabel(r.lowest.key)}.`);
  if (r.belowZero.all) parts.push(`All your money goes under zero in ${monthLabel(r.belowZero.all)}.`);
  else if (r.belowZero.spending) parts.push(`Spending money (cards and cash) runs out on ${r.belowZero.spending}; savings would have to cover it.`);
  else parts.push('It never goes under zero in the next 12 months.');
  if (r.goal?.withChanges) {
    const g = r.goal.withChanges;
    parts.push(g.reach ? `Money goal ${m(r.goal.amount)}: reached in ${monthLabel(g.reach)}${r.goal.monthsLater ? ` (${Math.abs(r.goal.monthsLater)} months ${r.goal.monthsLater > 0 ? 'later' : 'sooner'})` : ''}.` : `Money goal ${m(r.goal.amount)}: not within 10 years.`);
  }
  return parts.join(' ');
}

// ---------- solve ----------

export const SOLVE_KINDS = ['max_monthly_spend', 'best_month', 'monthly_saving_needed', 'target_date'];

/** The largest x in [lo, hi] (steps of STEP) with ok(x) true, ok falling as x grows; null when ok(lo) is false. */
export function searchMax(ok, lo, hi) {
  lo = Math.floor(lo / STEP) * STEP;
  hi = Math.ceil(hi / STEP) * STEP;
  if (!ok(lo)) return null;
  if (ok(hi)) return hi;
  while (hi - lo > STEP) {
    const mid = lo + Math.floor((hi - lo) / 2 / STEP) * STEP;
    if (ok(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

const valueAt = (r, key) => r.months.find((p) => p.key === key)?.value ?? null;

/**
 * Answers backwards (bani). q.kind:
 *  max_monthly_spend { amount?, by?, floor? }: the most you can spend a month more (− = must spend
 *    less) from next month and still have `amount` by `by` and never go under `floor` (default
 *    your money floor, else 0) on the monthly line.
 *  best_month { amount }: the month in the next 12 to pay a one-off that keeps the lowest point highest.
 *  monthly_saving_needed { amount, by }: how much more to keep a month (spend less or earn more) to
 *    have `amount` in all by `by`; potPerMonth = amount / months (a separate pot).
 *  target_date { amount }: the month all your money first reaches `amount` at your pace.
 * Any kind may carry `changes` (as simulate) that are counted first.
 */
export function solve(state, today, q = {}, opts = {}) {
  const base = opts.base || forecastBase(state, today);
  const cur = base.currency;
  const key = base.key;
  const next = addMonths(key, 1);
  const extra = cleanChanges(state, today, q.changes || []);
  const sim = (changes, months) => simulate(state, today, [...extra, ...changes], { base, months, clean: false });
  const amount = Math.round(Number(q.amount) || 0);
  const m = (x) => money(x, cur);
  if (q.kind === 'max_monthly_spend') {
    const by = isMonth(q.by) && q.by > key ? q.by : null;
    const h = by ? monthsBetween(key, by) : 12;
    if (h > 120) return { kind: q.kind, error: 'by must be within 10 years' };
    const floor = Number.isFinite(Number(q.floor)) && q.floor !== '' && q.floor != null ? Math.round(Number(q.floor)) : Math.max(0, Number(state.settings.moneyFloor) || 0);
    const ok = (s) => {
      const r = sim([{ kind: 'spend', amount: s, from: next, months: null, day: null, label: 'Spend' }], h);
      return r.lowest.value >= floor && (!amount || !by || valueAt(r, by) >= amount);
    };
    const spent = Math.max(0, base.pace.spent);
    const reach = Math.max(spent, Math.abs(base.pace.income), Math.abs(base.line[0].value) / 2, 100000);
    const s = searchMax(ok, -Math.max(spent, reach), reach * 4);
    const r = s == null ? null : sim([{ kind: 'spend', amount: s, from: next, months: null, day: null, label: 'Spend' }], h);
    const out = { kind: q.kind, from: next, by, floor, goalAmount: amount || null, possible: s != null, extraPerMonth: s, monthlySpend: s == null ? null : spent + s, usualSpend: spent, check: r && { lowest: r.lowest, at: by ? valueAt(r, by) : r.end.value } };
    out.summary = s == null
      ? `Even spending nothing more would not work: the line goes under ${m(floor)}${by && amount ? ` or misses ${m(amount)} by ${monthLabel(by)}` : ''} on its own.`
      : `${s >= 0 ? `You can spend about ${m(s)} a month more` : `You need to spend about ${m(-s)} a month less`} from ${monthLabel(next)} (about ${m(spent + s)} a month in all)${by && amount ? ` and still have ${m(amount)} by ${monthLabel(by)}` : ''}, never under ${m(floor)}.`;
    return out;
  }
  if (q.kind === 'best_month') {
    if (!(amount > 0)) return { kind: q.kind, error: 'amount must be a positive price' };
    const rows = [];
    for (let k = 0; k <= 12; k++) {
      const mk = addMonths(key, k);
      const r = sim([{ kind: 'oneoff', amount, from: mk, months: null, day: null, label: 'Purchase' }], 12);
      rows.push({ key: mk, lowest: r.lowest.value, lowestKey: r.lowest.key, belowZero: r.belowZero.all, spendingRunsOut: r.belowZero.spending });
    }
    // The highest lowest point; then no spending-money gap; then the earliest.
    const best = rows.reduce((b, x) => (x.lowest > b.lowest || (x.lowest === b.lowest && !x.spendingRunsOut && b.spendingRunsOut) ? x : b), rows[0]);
    const firstSafe = rows.find((x) => !x.belowZero && !x.spendingRunsOut) || null;
    return { kind: q.kind, amount, best, firstSafe, months: rows,
      summary: `Best month to pay ${m(amount)}: ${monthLabel(best.key)} (lowest point then ${m(best.lowest)}).${firstSafe ? ` The first month it never leaves you short: ${monthLabel(firstSafe.key)}.` : ' Every month leaves you short at some point: save up first.'}` };
  }
  if (q.kind === 'monthly_saving_needed') {
    const by = isMonth(q.by) && q.by > key ? q.by : null;
    if (!(amount > 0) || !by) return { kind: q.kind, error: 'amount (positive) and by (a later YYYY-MM) are needed' };
    const h = monthsBetween(key, by);
    if (h > 120) return { kind: q.kind, error: 'by must be within 10 years' };
    const atBy = (x) => valueAt(sim(x ? [{ kind: 'spend', amount: -x, from: next, months: null, day: null, label: 'Keep more' }] : [], h), by);
    const now = atBy(0);
    const okNeg = (x) => atBy(-x) >= amount; // searchMax looks for the largest: search on −x
    const neg = now >= amount ? 0 : searchMax(okNeg, -Math.max(amount, amount - now) * 2, 0);
    const need = neg == null ? null : Math.abs(neg);
    const months = h;
    const out = { kind: q.kind, amount, by, months, atPace: now, extraPerMonth: need, potPerMonth: Math.ceil(amount / Math.max(1, months) / 100) * 100 };
    out.summary = now >= amount
      ? `At your pace you already get there: about ${m(now)} by ${monthLabel(by)}.`
      : need == null ? `Not reachable by ${monthLabel(by)} with the months left.`
        : `Keep about ${m(need)} a month more from ${monthLabel(next)} to have ${m(amount)} by ${monthLabel(by)} (at your pace: ${m(now)}). As a separate pot: ${m(out.potPerMonth)} a month.`;
    return out;
  }
  if (q.kind === 'target_date') {
    if (!(amount > 0)) return { kind: q.kind, error: 'amount must be positive' };
    const r = sim([], 120);
    const hit = r.months.find((p) => p.value >= amount) || null;
    const away = hit ? monthsBetween(key, hit.key) : null;
    return { kind: q.kind, amount, reach: hit?.key || null, monthsAway: away, now: r.months[0].value,
      summary: hit ? (away === 0 ? `You already have ${m(amount)}.` : `At your pace you reach ${m(amount)} in ${monthLabel(hit.key)} (in ${away} months).`) : `At your pace ${m(amount)} is not reached within 10 years.` };
  }
  return { error: `kind must be one of ${SOLVE_KINDS.join(', ')}` };
}

// ---------- stress test ----------

/** Income in `cur` a month (bani in the main currency at each record's rate), last 3 full months. */
function incomeIn(state, today, cur) {
  const key = monthKey(today);
  const from = `${addMonths(key, -3)}-01`;
  const to = lastDay(addMonths(key, -1));
  let sum = 0;
  for (const t of state.tx) {
    if (t.date < from || t.date > to || !countsAsIncome(t)) continue;
    const typed = M.typedAs(t);
    if ((t.currency || state.settings.currency) === cur || typed?.currency === cur) sum += M.B(t);
  }
  return Math.round(sum / 3);
}

/** Money held in `cur`, in the main currency (today's rate). */
function heldIn(state, cur) {
  const v = M.accountValues(state);
  return v.filter((x) => !x.account.archived && x.account.currency === cur && x.inBase > 0).reduce((a, x) => a + x.inBase, 0);
}

/** Income per category, a month on average over the last 6 full months (biggest first). */
function incomeByCategory(state, today) {
  const key = monthKey(today);
  const from = `${addMonths(key, -6)}-01`;
  const to = lastDay(addMonths(key, -1));
  const by = new Map();
  const seen = new Set();
  for (const t of state.tx) {
    if (t.date < from || t.date > to || !countsAsIncome(t)) continue;
    seen.add(monthKey(t.date));
    by.set(t.category, (by.get(t.category) || 0) + M.B(t));
  }
  const n = Math.max(1, seen.size); // the months that had any income (a newer log has fewer)
  return [...by.entries()].map(([id, v]) => ({ id, name: M.category(state, id)?.name || 'Other', work: M.isWorkIncome(state, id), avg: Math.round(v / n) }))
    .sort((a, b) => b.avg - a.avg);
}

/** Who a lost client is: a client (People) by name, else an income source by name, else the biggest. */
function pickClient(state, today, name) {
  const cs = clientShare(state, today);
  const f = fold(name);
  const named = cs.rows.filter((r) => r.id);
  const byName = f ? named.find((r) => fold(r.name).includes(f)) : null;
  if (byName || (!f && named[0])) {
    // clientShare adds up 12 months; a log younger than that has fewer months with income.
    const from = `${addMonths(monthKey(today), -11)}-01`;
    const months = new Set(state.tx.filter((t) => t.date >= from && t.date <= today && countsAsIncome(t)).map((t) => monthKey(t.date))).size;
    const r = byName || named[0];
    return { name: r.name, monthly: Math.round(r.amount / Math.max(1, Math.min(12, months))), pct: r.pct, from: 'client' };
  }
  const src = incomeByCategory(state, today);
  const s = (f ? src.find((x) => fold(x.name).includes(f)) : null) || src.find((x) => x.work) || src[0];
  if (!s) return null;
  const total = src.reduce((a, x) => a + x.avg, 0);
  return { name: s.name, monthly: s.avg, pct: total ? Math.round((s.avg / total) * 100) : 0, from: 'income' };
}

/**
 * What if: lose_client { name?, months (default 3) }, usdDropPct (the dollar falls), surpriseCost (bani).
 * → { scenario: [...], sim, runwayMonths, lastsMonths, lowest, suggestions: [text], summary }
 */
export function stressTest(state, today, input = {}, opts = {}) {
  const base = opts.base || forecastBase(state, today);
  const cur = base.currency;
  const key = base.key;
  const next = addMonths(key, 1);
  const m = (x) => money(x, cur);
  const changes = [];
  const scenario = [];
  const lc = input.lose_client || input.loseClient;
  if (lc) {
    const c = pickClient(state, today, lc.name);
    const months = Number(lc.months) >= 1 ? Math.min(24, Math.round(Number(lc.months))) : 3;
    if (c && c.monthly > 0) {
      changes.push({ kind: 'lose_income', amount: c.monthly, from: next, months, day: null, label: `No ${c.name}`.slice(0, 40) });
      scenario.push({ what: 'lose_client', name: c.name, perMonth: c.monthly, months, sharePct: c.pct });
    } else scenario.push({ what: 'lose_client', name: lc.name || null, perMonth: 0, months, note: 'No client income found in the records' });
  }
  const pct = clamp(Math.round(Number(input.usd_drop_pct ?? input.usdDropPct) || 0), 0, 90);
  if (pct && cur !== 'USD') {
    const monthly = incomeIn(state, today, 'USD');
    const held = heldIn(state, 'USD');
    const lostA = Math.round((monthly * pct) / 100);
    const lostH = Math.round((held * pct) / 100);
    if (lostA) changes.push({ kind: 'lose_income', amount: lostA, from: next, months: null, day: null, label: `USD −${pct}%` });
    if (lostH) changes.push({ kind: 'oneoff', amount: lostH, from: key, months: null, day: null, label: `USD money worth −${pct}%` });
    scenario.push({ what: 'usd_drop', pct, usdIncomePerMonth: monthly, lostPerMonth: lostA, usdHeld: held, heldLoses: lostH });
  }
  const surprise = Math.round(Number(input.surprise_cost ?? input.surpriseCost) || 0);
  if (surprise > 0) {
    changes.push({ kind: 'oneoff', amount: surprise, from: key, months: null, day: null, label: 'Surprise cost' });
    scenario.push({ what: 'surprise_cost', amount: surprise });
  }
  const r = simulate(state, today, changes, { base, clean: false, months: 12 });
  const L = base.layers;
  const layer = (id) => Math.max(0, L.layers.find((l) => l.id === id)?.amount || 0);
  const usable = Math.max(0, L.total - layer('business') - layer('invest') - surprise);
  const monthlySpend = base.pace.spent > 0 ? base.pace.spent : Math.round(dailySpend(state, today) * 30);
  const runwayMonths = monthlySpend > 0 ? Math.round((usable / monthlySpend) * 10) / 10 : null;
  const lastsMonths = r.belowZero.all ? monthsBetween(key, r.belowZero.all) : null;

  const suggestions = [];
  if (r.lowest.value < 0 || r.belowZero.spending) {
    // The cut a month (from next month) that keeps the line above zero, by the same search.
    const ok = (s) => { const x = simulate(state, today, [...changes, { kind: 'spend', amount: -s, from: next, months: null, day: null, label: 'Cut' }], { base, clean: false }); return x.lowest.value >= 0; };
    const neg = searchMax((s) => ok(-s), -Math.max(monthlySpend, 100000) * 3, 0);
    if (neg != null) suggestions.push(`Spend about ${m(-neg)} a month less from ${monthLabel(next)} to stay above zero.`);
    else suggestions.push('Cutting spending alone would not keep you above zero: line up other income or sell something before it happens.');
  }
  if (L.safetyTarget > 0) {
    if (L.safetyShort > 0) suggestions.push(`Build the safety money: ${m(L.safetyShort)} more reaches the target of ${m(L.safetyTarget)} (6 months).`);
    suggestions.push(`Keep 2 months of the safety target (${m(Math.round(L.safetyTarget / 3))}) where you can take it out the same day.`);
  }
  const cs = clientShare(state, today);
  if (cs.warn && cs.top) suggestions.push(`${cs.top.name} brings ${cs.top.pct}% of your work income: a second client bringing about ${m(cs.needed)} a month would make it safer.`);
  if (pct && scenario.some((x) => x.what === 'usd_drop' && (x.usdIncomePerMonth || x.usdHeld))) {
    const bills = (state.recurring || []).filter((x) => x.type === 'expense' && !x.paused && x.every !== 'once')
      .reduce((a, x) => a + (x.currency === cur ? rulePerMonth(x) : 0), 0);
    if (bills > 0) suggestions.push(`Keep your bills in ${cur}: change about ${m(bills * 2)} (2 months of bills) on each payday instead of holding it in dollars.`);
  }
  if (surprise > 0 && surprise > layer('safety')) suggestions.push(`Your safety money (${m(layer('safety'))}) would not cover a ${m(surprise)} surprise on its own.`);
  if (r.lowest.value >= 0 && !r.belowZero.spending) suggestions.unshift('You would stay above zero: keep your pace.');

  const out = { scenario, changes, sim: r, usable, monthlySpend, runwayMonths, lastsMonths, lowest: r.lowest, lowestSpending: r.lowestSpending, belowZero: r.belowZero, at12: r.at12, suggestions: suggestions.slice(0, 5) };
  out.summary = `${scenario.length ? 'In this case' : 'As now'} your lowest point is ${m(r.lowest.value)} in ${monthLabel(r.lowest.key)}; ${lastsMonths != null ? `money runs out in ${monthLabel(r.belowZero.all)} (${lastsMonths} months)` : 'money lasts the whole year'}. With no income at all, what you can use covers ${runwayMonths ?? '?'} months of spending.`;
  return out;
}

// ---------- deep dive ----------

/** One category (by name) or shop / words in the note, over the last `months` months. */
export function deepDive(state, today, { category = '', text = '', months = 12 } = {}) {
  const cur = state.settings.currency || 'MDL';
  const key = monthKey(today);
  const n = clamp(Math.round(Number(months) || 12), 3, 24);
  const fc = fold(category);
  const cats = state.settings.categories || [];
  const cat = fc ? cats.find((c) => fold(c.name) === fc || c.id === category) || cats.find((c) => fold(c.name).startsWith(fc)) || cats.find((c) => fold(c.name).includes(fc)) : null;
  const ft = fold(text);
  if (!cat && !ft) return { error: category ? `no category like "${category}"` : 'give a category or words from the note' };
  const income = cat?.type === 'income';
  const from = `${addMonths(key, -(n - 1))}-01`;
  const list = state.tx.filter((t) => t.date >= from && t.date <= today && (income ? countsAsIncome(t) : countsAsSpending(t))
    && (!cat || t.category === cat.id) && (!ft || fold(t.note).includes(ft) || fold(M.category(state, t.category)?.name).includes(ft)));
  const val = (t) => (income ? M.B(t) : signed(t, M.B(t)));
  const keys = Array.from({ length: n }, (_, i) => addMonths(key, -(n - 1 - i)));
  const by = new Map(keys.map((k) => [k, { key: k, total: 0, count: 0, biggest: null }]));
  for (const t of list) {
    const x = by.get(monthKey(t.date));
    if (!x) continue;
    x.total += val(t);
    x.count++;
    if (!x.biggest || val(t) > val(x.biggest)) x.biggest = t;
  }
  const rows = [...by.values()];
  const full = rows.filter((x) => x.key < key);
  const usual = median(full.filter((x) => x.total > 0).map((x) => x.total));
  const spikes = full.filter((x) => usual > 0 && x.total > usual * 1.5 && x.total - usual >= 20000)
    .map((x) => ({ key: x.key, total: x.total, overUsual: x.total - usual, biggest: x.biggest ? { date: x.biggest.date, amount: val(x.biggest), note: x.biggest.note || '' } : null }));
  const places = new Map();
  for (const t of list) {
    const p = payeeKey(t.note) || '(no note)';
    const g = places.get(p) || { name: String(t.note || '').trim() || '(no note)', total: 0, count: 0 };
    g.total += val(t);
    g.count++;
    places.set(p, g);
  }
  const top = [...places.values()].sort((a, b) => b.total - a.total).slice(0, 5);
  const wd = DOW_LONG.map((d) => ({ day: d, total: 0, count: 0 }));
  for (const t of list) { const w = wd[dowIndex(t.date)]; w.total += val(t); w.count++; }
  const nowRow = by.get(key);
  const day = Number(today.slice(8, 10));
  const projected = Math.round((nowRow.total / day) * daysInMonth(key));
  const budget = cat && cat.budget > 0 ? { perMonth: cat.budget, thisMonth: nowRow.total, left: cat.budget - nowRow.total, pct: Math.round((nowRow.total / cat.budget) * 100) } : null;
  const ls = !income ? limitStatus(state, today) : null;
  const everydayNow = ls ? list.filter((t) => monthKey(t.date) === key && isEveryday(state, t)).reduce((a, t) => a + val(t), 0) : 0;
  const limit = ls ? { perMonth: ls.amount, spentAll: ls.spent, thisPart: everydayNow, sharePct: ls.spent > 0 ? Math.round((everydayNow / ls.spent) * 100) : 0 } : null;
  const total = rows.reduce((a, x) => a + x.total, 0);
  const what = cat ? cat.name : `"${text}"`;
  const m = (x) => money(x, cur);
  const out = {
    what, category: cat?.name || null, text: text || null, type: income ? 'income' : 'spending', months: rows.map((x) => ({ key: x.key, total: x.total, count: x.count })),
    total, records: list.length, usual, average: Math.round(full.reduce((a, x) => a + x.total, 0) / Math.max(1, full.length)),
    thisMonth: { soFar: nowRow.total, projected, vsUsual: usual ? projected - usual : null }, spikes, topPlaces: top, byWeekday: wd,
    biggest: [...list].sort((a, b) => val(b) - val(a)).slice(0, 3).map((t) => ({ id: t.id, date: t.date, amount: val(t), note: t.note || '' })),
    budget, limit,
  };
  const busiest = [...wd].sort((a, b) => b.total - a.total)[0];
  out.summary = list.length
    ? `${what}: usually ${m(usual)} a month (median of full months); this month ${m(nowRow.total)} so far, heading for ${m(projected)}.${spikes.length ? ` Spikes: ${spikes.map((s) => monthLabel(s.key)).join(', ')}.` : ''}${top[0] ? ` Most at ${top[0].name} (${m(top[0].total)}).` : ''}${busiest.total ? ` Busiest day: ${busiest.day}.` : ''}${budget ? ` Budget ${m(budget.perMonth)}: ${budget.pct}% used.` : ''}`
    : `No ${income ? 'income' : 'spending'} for ${what} in the last ${n} months.`;
  return out;
}

// ---------- subscriptions ----------

/** Every repeating payment with its cost a year, price rises and the ones maybe forgotten. */
export function subscriptionsReport(state, today) {
  const cur = state.settings.currency || 'MDL';
  const { rows, total } = subscriptionRows(state, today);
  const rises = new Map(priceRises(state, today).map((x) => [x.rule.id, x]));
  const stale = new Map(staleSubscriptions(state, today).map((x) => [x.rule.id, x]));
  const uses = new Map(costPerUse(state, today, { all: true }).map((x) => [x.id, x]));
  const lastPaid = new Map();
  for (const t of state.tx) if (t.recurring && (!lastPaid.has(t.recurring) || t.date > lastPaid.get(t.recurring))) lastPaid.set(t.recurring, t.date);
  const key = monthKey(today);
  const list = rows.map((x) => {
    const id = x.source === 'recurring' ? x.key.slice(4) : null;
    const rise = id ? rises.get(id) : null;
    const st = id ? stale.get(id) : null;
    const u = id ? uses.get(id) : null;
    const last = id ? lastPaid.get(id) || null : null;
    const since = last ? monthsBetween(monthKey(last), key) : null;
    const flags = [];
    if (st) flags.push(`${st.missed} payments not logged: maybe cancelled`);
    if (u?.counted && !u.uses && !u.avgUses) flags.push('not used in the last months');
    if (since != null && since >= 3) flags.push(`last payment ${since} months ago`);
    if (x.source === 'found' && x.next && x.next < addDays(today, -45)) flags.push('not seen lately');
    if (x.remind) flags.push('you asked to be reminded to cancel');
    return {
      name: x.name, every: x.every, amount: x.amount, currency: x.currency, yearly: x.yearly, monthly: Math.round(x.yearly / 12), next: x.next || null,
      rule: id, setUp: x.source === 'recurring', lastPaid: last,
      priceRise: rise ? { from: rise.from, to: rise.to, date: rise.date, pct: Math.round((rise.to / rise.from - 1) * 100) } : null,
      usesThisMonth: u?.counted ? u.uses : null, perUse: u?.perUse ?? null, kept: !!x.kept,
      maybeForgotten: flags.length > 0 && !x.kept, flags,
    };
  });
  const forgotten = list.filter((x) => x.maybeForgotten);
  const risen = list.filter((x) => x.priceRise);
  const m = (v) => money(v, cur);
  return {
    currency: cur, count: list.length, yearly: total, monthly: Math.round(total / 12), list,
    maybeForgotten: forgotten.map((x) => x.name), priceRises: risen.map((x) => x.name),
    summary: list.length
      ? `${list.length} repeating payments cost ${m(total)} a year (${m(Math.round(total / 12))} a month). Biggest: ${list[0].name} (${m(list[0].yearly)} a year).${risen.length ? ` Price went up: ${risen.map((x) => x.name).join(', ')}.` : ''}${forgotten.length ? ` Maybe forgotten: ${forgotten.map((x) => x.name).join(', ')}.` : ''}`
      : 'No repeating payments set up or found in the records.',
  };
}

// ---------- explain a change ----------

/** All accounts' money on `date` in the main currency, at that day's rates. */
function moneyOn(state, date) {
  const bal = M.accountBalances(state, date);
  let total = 0;
  for (const a of state.settings.accounts) {
    const v = bal[a.id] || 0;
    if (!v) continue;
    total += Math.round(v * (rateOnDay(state, a.currency || state.settings.currency, date) || 0));
  }
  return total;
}

/**
 * Why money moved between `from` and `to` (end of each day). Default: the end of last month
 * to today. Splits the change into income, spending (top categories), loans, corrections,
 * transfers out of tracked money, other records and exchange rates (what is left: money
 * held in other currencies re-priced). Also the same days of last month for comparison.
 */
export function explainChange(state, today, { from = null, to = null } = {}) {
  const cur = state.settings.currency || 'MDL';
  const key = monthKey(today);
  const end = isDay(to) && to <= today ? to : today;
  const start = isDay(from) && from < end ? from : lastDay(addMonths(key, -1)) < end ? lastDay(addMonths(key, -1)) : addDays(end, -30);
  const v0 = moneyOn(state, start);
  const v1 = moneyOn(state, end);
  const ids = new Set(state.settings.accounts.map((a) => a.id));
  const accCur = (id) => state.settings.accounts.find((a) => a.id === id)?.currency || cur;
  const parts = { income: 0, spending: 0, loans: 0, corrections: 0, transfersOut: 0, transferDiff: 0, other: 0 };
  const byCat = new Map();
  const flows = (a, b) => {
    let inc = 0; let sp = 0; const cats = new Map();
    for (const t of state.tx) {
      if (t.date <= a || t.date > b) continue;
      if (countsAsIncome(t)) inc += M.B(t);
      else if (countsAsSpending(t)) { const v = signed(t, M.B(t)); sp += v; cats.set(t.category, (cats.get(t.category) || 0) + v); }
    }
    return { inc, sp, cats };
  };
  for (const t of state.tx) {
    if (t.date <= start || t.date > end) continue;
    const sign = t.type === 'income' ? 1 : -1;
    if (countsAsIncome(t)) parts.income += M.B(t);
    else if (countsAsSpending(t)) { const v = signed(t, M.B(t)); parts.spending += v; byCat.set(t.category, (byCat.get(t.category) || 0) + v); }
    else if (t.type === 'transfer') {
      const out = ids.has(t.from) ? Math.round(t.amount * (rateOnDay(state, accCur(t.from), t.date) || 0)) : 0;
      const got = ids.has(t.to) ? Math.round((Number.isInteger(t.toAmount) ? t.toAmount : t.amount) * (rateOnDay(state, accCur(t.to), t.date) || 0)) : 0;
      if (ids.has(t.from) && ids.has(t.to)) parts.transferDiff += got - out;
      else parts.transfersOut += got - out;
    } else if (isCorrection(t)) parts.corrections += sign * M.B(t);
    else if (t.loan) parts.loans += sign * M.B(t);
    else if (t.type === 'income' || t.type === 'expense') parts.other += sign * M.B(t);
  }
  const change = v1 - v0;
  const explained = parts.income - parts.spending + parts.loans + parts.corrections + parts.transfersOut + parts.transferDiff + parts.other;
  const fx = change - explained;
  const catName = (id) => M.category(state, id)?.name || 'Other';
  const topCats = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, v]) => ({ name: catName(id), amount: v }));
  // The same days a month earlier.
  const shift = (d) => { const k = addMonths(monthKey(d), -1); return onDay(k, Number(d.slice(8, 10))); };
  const prev = flows(shift(start), shift(end));
  const catDiff = [...new Set([...byCat.keys(), ...prev.cats.keys()])]
    .map((id) => ({ name: catName(id), now: byCat.get(id) || 0, before: prev.cats.get(id) || 0 }))
    .map((x) => ({ ...x, change: x.now - x.before })).filter((x) => x.change).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 4);
  const rows = [
    { what: 'Income', amount: parts.income },
    { what: 'Spending', amount: -parts.spending },
    { what: 'Exchange rates (money in other currencies re-priced)', amount: fx },
    { what: 'Transfers out of (or into) your tracked accounts', amount: parts.transfersOut },
    { what: 'Loans taken or repaid', amount: parts.loans },
    { what: 'Corrections to match the bank', amount: parts.corrections },
    { what: 'Records that are not income or spending', amount: parts.other },
    { what: 'Currency spread on your own transfers', amount: parts.transferDiff },
  ].filter((x) => x.amount).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  const m = (x) => money(x, cur);
  return {
    from: start, to: end, before: v0, after: v1, change, kept: parts.income - parts.spending, parts: rows, topCategories: topCats,
    sameDaysLastMonth: { from: shift(start), to: shift(end), income: prev.inc, spending: prev.sp, biggestChanges: catDiff },
    summary: `Your money went from ${m(v0)} (${start}) to ${m(v1)} (${end}): ${signedMoney(change, cur)}. ${rows.length ? `${rows.slice(0, 4).map((x) => `${x.what.split(' (')[0]} ${signedMoney(x.amount, cur)}`).join(', ')}.` : 'Nothing moved it.'}${topCats[0] ? ` Biggest spending: ${topCats.slice(0, 3).map((c) => `${c.name} ${m(c.amount)}`).join(', ')}.` : ''}`,
  };
}

// ---------- exchange rates ----------

/** What `currency` (USD, EUR…) rate moves did to this year's income, and an "if −pct%" line. */
export function fxImpact(state, today, { currency = 'USD', dropPct = 10 } = {}) {
  const base = state.settings.currency || 'MDL';
  const c = String(currency || 'USD').toUpperCase().slice(0, 5);
  if (c === base) return { currency: c, error: `${c} is your main currency` };
  const year = today.slice(0, 4);
  const startRate = rateOnDay(state, c, `${year}-01-01`);
  const nowRate = rateOnDay(state, c, today);
  let native = 0; let got = 0; let all = 0; let count = 0;
  const months = new Map();
  for (const t of state.tx) {
    if (!t.date.startsWith(year) || t.date > today || !countsAsIncome(t)) continue;
    all += M.B(t);
    const typed = M.typedAs(t);
    const amt = (t.currency || base) === c ? t.amount : typed?.currency === c ? typed.amount : null;
    if (amt == null) continue;
    native += amt; got += M.B(t); count++;
    const k = monthKey(t.date);
    const x = months.get(k) || { key: k, native: 0, got: 0 };
    x.native += amt; x.got += M.B(t);
    months.set(k, x);
  }
  const atStart = startRate ? Math.round(native * startRate) : null;
  const atNow = nowRate ? Math.round(native * nowRate) : null;
  const pct = clamp(Math.round(Number(dropPct) || 10), 1, 90);
  const monthlyNative = (() => {
    const key = monthKey(today);
    const from = `${addMonths(key, -3)}-01`;
    const to = lastDay(addMonths(key, -1));
    let s = 0;
    for (const t of state.tx) {
      if (t.date < from || t.date > to || !countsAsIncome(t)) continue;
      const typed = M.typedAs(t);
      s += (t.currency || base) === c ? t.amount : typed?.currency === c ? typed.amount : 0;
    }
    return Math.round(s / 3);
  })();
  const monthly = nowRate ? Math.round(monthlyNative * nowRate) : 0;
  const held = heldIn(state, c);
  const r = {
    currency: c, year: Number(year), records: count, incomeIn: native, got, shareOfIncomePct: all ? Math.round((got / all) * 100) : 0,
    rate: { yearStart: startRate ? Math.round(startRate * 10000) / 10000 : null, now: nowRate ? Math.round(nowRate * 10000) / 10000 : null, changePct: startRate && nowRate ? Math.round((nowRate / startRate - 1) * 1000) / 10 : null },
    atYearStartRate: atStart, ratesGaveYou: atStart != null ? got - atStart : null, atTodayRate: atNow,
    months: [...months.values()].sort((a, b) => a.key.localeCompare(b.key)).map((x) => ({ ...x, rate: x.native ? Math.round((x.got / x.native) * 10000) / 10000 : null })),
    ifDrop: { pct, incomePerMonth: monthly, lossPerMonth: Math.round((monthly * pct) / 100), lossPerYear: Math.round((monthly * pct) / 100) * 12, heldIn: held, heldLoses: Math.round((held * pct) / 100) },
  };
  const m = (x) => money(x, base);
  r.summary = !count
    ? `No income in ${c} this year.${held ? ` You hold ${m(held)} in ${c}: −${pct}% would cost ${m(r.ifDrop.heldLoses)}.` : ''}`
    : `This year ${m(got)} of your income came in ${c} (${r.shareOfIncomePct}%). ${r.ratesGaveYou != null ? `At the 1 January rate it would have been ${m(atStart)}: rate moves ${r.ratesGaveYou >= 0 ? 'gave you' : 'cost you'} ${m(Math.abs(r.ratesGaveYou))}.` : ''} If ${c} fell ${pct}%, you would get about ${m(r.ifDrop.lossPerMonth)} a month less (${m(r.ifDrop.lossPerYear)} a year)${held ? ` and the ${c} you hold would lose ${m(r.ifDrop.heldLoses)}` : ''}.`;
  return r;
}

// ---------- tax ----------

/** What is owed and by when, and what to set aside from each payment. null-safe: { set: false } without a tax profile. */
export function taxReport(state, today) {
  const cur = state.settings.currency || 'MDL';
  const profile = state.settings.tax?.profile;
  const plan = profile && profile !== 'none' ? taxPlan(state, today) : null;
  if (!plan) return { set: false, summary: 'No tax situation picked yet: Reports → Taxes (route taxes) works out what is owed once it is set.' };
  const ty = taxYear(state, plan.year);
  const est = ty.estimate;
  const rate = est.income > 0 ? est.tax / est.income : 0;
  const byDeadline = plan.next ? (Number(plan.next.date.slice(0, 4)) > plan.year ? plan.yearGuess : plan.soFar) : plan.soFar;
  const monthsLeft = plan.next ? Math.max(1, monthsBetween(monthKey(today), monthKey(plan.next.date))) : null;
  const recent = ty.rows.filter((r) => r.tag === 'taxable').slice(-5).reverse()
    .map((r) => ({ date: r.date, note: r.note || r.who || r.category, amount: r.base, setAside: Math.round(r.base * rate) }));
  const m = (x) => money(x, cur);
  const pct = Math.round(rate * 1000) / 10;
  return {
    set: true, year: plan.year, profile: ty.profile.label, taxableIncome: est.income, costs: est.costs, taxSoFar: plan.soFar, yearEstimate: plan.yearGuess,
    perMonth: plan.perMonth, setAsidePct: pct, recentPayments: recent,
    nextDeadline: plan.next ? { date: plan.next.date, label: plan.next.label, days: plan.next.days, amount: byDeadline, perMonthUntilThen: Math.ceil(byDeadline / monthsLeft / 100) * 100 } : null,
    monthlyDeadlines: plan.monthly, untagged: ty.untagged, warnings: ty.profile.warnings || [],
    summary: `${plan.year} tax so far about ${m(plan.soFar)} (the year at this pace: ${m(plan.yearGuess)}). Put ${pct}% of each taxable payment aside (about ${m(plan.perMonth)} a month).${plan.next ? ` Next: ${plan.next.label} on ${plan.next.date} (${plan.next.days} days), about ${m(byDeadline)}.` : ''} An estimate, not tax advice.`,
  };
}

// ---------- The AI side: tool definitions and results in whole units ----------

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const num = (description) => ({ type: 'number', description });
const CHANGE = obj({
  kind: str('income (+ a month), spend (everyday spending a month; negative = less), bill (a new monthly bill), oneoff (once; negative = money in), lose_income (income that stops; no amount = the usual income)', { enum: CHANGE_KINDS }),
  amount: num('Whole units of the main currency'), from: str('YYYY-MM, when it starts (default this month)'), months: num('How many months it lasts (default: for good)'), day: num('Day of the month (bill, income, oneoff), optional'), label: str('Short name'),
}, ['kind']);
const CHANGES = { type: 'array', items: CHANGE, description: 'Up to 10 changes' };

export const COACH_TOOLS = [
  { name: 'simulate', kind: 'read', description: 'Run several "what if" changes at once through the app\'s own forecast (bills, incomes, life events, everyday spending): the money line month by month, the lowest point and when, when money would go under zero, money in 12 months against as now, and how the money goal moves. For any "what if I…" with more than one change, or longer than a year (months up to 120). It changes nothing.',
    schema: obj({ changes: CHANGES, months: num('How many months to look ahead, 1-120 (default 12)') }, ['changes']) },
  { name: 'solve', kind: 'read', description: 'Answers backwards by searching the forecast: max_monthly_spend (the most they can spend a month and still have `amount` by `by` / never go under `floor`), best_month (when to pay a one-off `amount`), monthly_saving_needed (how much more to keep a month to have `amount` in all by `by`), target_date (when all their money reaches `amount`). Optional `changes` count first. It changes nothing.',
    schema: obj({ kind: str('What to solve', { enum: SOLVE_KINDS }), amount: num('An amount (goal, price or target)'), by: str('YYYY-MM'), floor: num('Never go under this (max_monthly_spend; default their money floor or 0)'), changes: CHANGES }, ['kind']) },
  { name: 'stress_test', kind: 'read', description: 'Bad cases at once: losing a client (by name, else the biggest) for some months, the US dollar falling by a percent (USD income and USD money), a surprise cost. How long money lasts, the lowest point, months of runway with no income, and what to do now (from the numbers). It changes nothing.',
    schema: obj({ lose_client: obj({ name: str('Client or income source name (default the biggest)'), months: num('How many months without it (default 3)') }), usd_drop_pct: num('How much the dollar falls, in percent'), surprise_cost: num('A surprise cost now, whole units') }) },
  { name: 'deep_dive', kind: 'read', description: 'One spending (or income) category or one shop / words in the note over 12 months: month by month, the usual month (median), spikes and what caused them, top places, by weekday, this month so far and where it is heading, against its budget and the spending limit.',
    schema: obj({ category: str('Category name'), text: str('A shop or words in the note'), months: num('3-24 (default 12)') }) },
  { name: 'subscriptions', kind: 'read', description: 'Every repeating payment (rules and ones found in the records): cost each a year and a month, price rises, uses, and the ones maybe forgotten (payments not logged, not used, last paid long ago), with the total a year.',
    schema: obj({}) },
  { name: 'explain_change', kind: 'read', description: 'Why their money moved between two days (default: end of last month to today): income, spending by top categories, exchange rates, transfers out of tracked accounts, loans, corrections, with the same days of last month to compare. For "why do I have less/more than…".',
    schema: obj({ from: str('YYYY-MM-DD, the day before (end of day)'), to: str('YYYY-MM-DD (default today)') }) },
  { name: 'fx_impact', kind: 'read', description: 'What exchange rate moves of USD (or EUR…) did to this year\'s income: the income in that currency, what it would have been at the 1 January rate, the rate change, and what a drop of `drop_pct` (default 10%) would cost a month and a year (income and money held).',
    schema: obj({ currency: str('USD (default), EUR…'), drop_pct: num('Percent for the "if it falls" line (default 10)') }) },
  { name: 'tax', kind: 'read', description: 'Taxes from their tax situation (Reports → Taxes): tax so far and for the year, the share of each taxable payment to put aside, the next deadline with the amount and a month until then, recent payments with what to set aside from each. An estimate, not tax advice.',
    schema: obj({}) },
];
export const COACH_TOOL_NAMES = new Set(COACH_TOOLS.map((t) => t.name));

/** "Simulating your plan" while a tool runs (null for other tools). */
export function coachStepLabel(name) {
  return ({ simulate: 'Running your what-if through the forecast', solve: 'Working it out backwards', stress_test: 'Testing the bad cases', deep_dive: 'Digging into it', subscriptions: 'Checking your repeating payments', explain_change: 'Explaining what moved your money', fx_impact: 'Checking what exchange rates did', tax: 'Working out your taxes' })[name] || null;
}

const U = units;
const pt = (p) => (p ? { month: p.key, money: U(p.value) } : null);
const thin = (rows, max = 25) => { const step = Math.max(1, Math.ceil((rows.length - 1) / (max - 1))); return rows.filter((_, i) => i % step === 0 || i === rows.length - 1); };
const changesIn = (list) => (Array.isArray(list) ? list.map((c) => ({ ...c, amount: toBani(c?.amount) })) : []);
const changesOut = (list) => list.map((c) => ({ kind: c.kind, amount: U(c.amount), from: c.from, months: c.months, ...(c.day ? { day: c.day } : {}), label: c.label }));
const goalOut = (g) => (g ? { amount: U(g.amount), by: g.by, as_now: g.asNow && { status: g.asNow.status, reach: g.asNow.reach }, with_changes: g.withChanges && { status: g.withChanges.status, reach: g.withChanges.reach }, months_later: g.monthsLater } : null);

export function simulateTool(state, today, input = {}) {
  const r = simulate(state, today, changesIn(input.changes), { months: input.months });
  return {
    currency: state.settings.currency, horizon_months: r.horizon, changes: changesOut(r.changes),
    monthly: thin(r.months).map((p) => ({ month: p.key, money: U(p.value), as_now: U(p.base) })),
    lowest: pt(r.lowest), lowest_spending_money: { date: r.lowestSpending.date, money: U(r.lowestSpending.value) },
    below_zero: { spending_money_on: r.belowZero.spending, all_money_in: r.belowZero.all },
    in_12_months: { month: r.at12.key, money: U(r.at12.value), as_now: U(r.at12.base), difference: U(r.at12.diff) },
    end: { month: r.end.key, money: U(r.end.value), as_now: U(r.end.base), difference: U(r.end.diff) },
    goal: goalOut(r.goal), life_events_counted: r.events, summary: r.summary,
  };
}

function solveTool(state, today, input = {}) {
  const r = solve(state, today, { ...input, amount: toBani(input.amount), floor: input.floor == null ? null : toBani(input.floor), changes: changesIn(input.changes) });
  if (r.error) return r;
  const o = { kind: r.kind, currency: state.settings.currency, summary: r.summary };
  if (r.kind === 'max_monthly_spend') Object.assign(o, { possible: r.possible, from: r.from, by: r.by, floor: U(r.floor), goal_amount: r.goalAmount && U(r.goalAmount), extra_per_month: r.extraPerMonth == null ? null : U(r.extraPerMonth), monthly_spending_then: r.monthlySpend == null ? null : U(r.monthlySpend), usual_monthly_spending: U(r.usualSpend), check: r.check && { lowest: pt(r.check.lowest), money_at_end: U(r.check.at) } });
  if (r.kind === 'best_month') Object.assign(o, { amount: U(r.amount), best: { month: r.best.key, lowest: U(r.best.lowest) }, first_month_never_short: r.firstSafe?.key || null, by_month: r.months.map((x) => ({ month: x.key, lowest: U(x.lowest), short: !!(x.belowZero || x.spendingRunsOut) })) });
  if (r.kind === 'monthly_saving_needed') Object.assign(o, { amount: U(r.amount), by: r.by, months: r.months, money_then_at_pace: U(r.atPace), extra_per_month: r.extraPerMonth == null ? null : U(r.extraPerMonth), separate_pot_per_month: U(r.potPerMonth) });
  if (r.kind === 'target_date') Object.assign(o, { amount: U(r.amount), reached_in: r.reach, months_away: r.monthsAway, money_now: U(r.now) });
  return o;
}

function stressTool(state, today, input = {}) {
  const r = stressTest(state, today, { lose_client: input.lose_client, usd_drop_pct: input.usd_drop_pct, surprise_cost: toBani(input.surprise_cost) });
  const sc = r.scenario.map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'number' && !/pct|months|Pct/.test(k) ? U(v) : v])));
  return {
    currency: state.settings.currency, scenario: sc, lowest: pt(r.lowest), lowest_spending_money: { date: r.lowestSpending.date, money: U(r.lowestSpending.value) },
    money_runs_out_in: r.belowZero.all, money_lasts_months: r.lastsMonths ?? 'more than 12', spending_money_runs_out_on: r.belowZero.spending,
    runway_months_with_no_income: r.runwayMonths, money_you_can_use: U(r.usable), monthly_spending: U(r.monthlySpend),
    in_12_months: { money: U(r.at12.value), as_now: U(r.at12.base) }, what_to_do_now: r.suggestions, summary: r.summary,
  };
}

function deepTool(state, today, input = {}) {
  const r = deepDive(state, today, input);
  if (r.error) return r;
  return {
    currency: state.settings.currency, what: r.what, type: r.type, records: r.records, total: U(r.total), usual_month: U(r.usual), average_month: U(r.average),
    months: r.months.map((x) => ({ month: x.key, total: U(x.total), records: x.count })),
    this_month: { so_far: U(r.thisMonth.soFar), heading_for: U(r.thisMonth.projected), vs_usual: r.thisMonth.vsUsual == null ? null : U(r.thisMonth.vsUsual) },
    spikes: r.spikes.map((s) => ({ month: s.key, total: U(s.total), over_usual: U(s.overUsual), biggest: s.biggest && { ...s.biggest, amount: U(s.biggest.amount) } })),
    top_places: r.topPlaces.map((p) => ({ name: p.name, total: U(p.total), times: p.count })),
    by_weekday: r.byWeekday.map((w) => ({ day: w.day, total: U(w.total), times: w.count })),
    biggest: r.biggest.map((b) => ({ ...b, amount: U(b.amount) })),
    budget: r.budget && { per_month: U(r.budget.perMonth), this_month: U(r.budget.thisMonth), left: U(r.budget.left), used_pct: r.budget.pct },
    limit: r.limit && { per_month: U(r.limit.perMonth), everyday_spent: U(r.limit.spentAll), this_part: U(r.limit.thisPart), share_pct: r.limit.sharePct },
    summary: r.summary,
  };
}

function subsTool(state, today) {
  const r = subscriptionsReport(state, today);
  return {
    currency: r.currency, count: r.count, total_a_year: U(r.yearly), total_a_month: U(r.monthly),
    list: r.list.map((x) => ({ name: x.name, every: x.every, amount: U(x.amount), currency: x.currency, a_year: U(x.yearly), a_month: U(x.monthly), next: x.next, rule_id: x.rule, set_up: x.setUp, last_paid: x.lastPaid,
      price_rise: x.priceRise && { from: U(x.priceRise.from), to: U(x.priceRise.to), date: x.priceRise.date, pct: x.priceRise.pct }, uses_this_month: x.usesThisMonth, cost_per_use: x.perUse == null ? null : U(x.perUse), maybe_forgotten: x.maybeForgotten, why: x.flags })),
    maybe_forgotten: r.maybeForgotten, price_rises: r.priceRises, summary: r.summary,
  };
}

function explainTool(state, today, input = {}) {
  const r = explainChange(state, today, input);
  return {
    currency: state.settings.currency, from: r.from, to: r.to, money_before: U(r.before), money_after: U(r.after), change: U(r.change), kept: U(r.kept),
    parts: r.parts.map((x) => ({ what: x.what, amount: U(x.amount) })), top_spending: r.topCategories.map((c) => ({ category: c.name, amount: U(c.amount) })),
    same_days_last_month: { from: r.sameDaysLastMonth.from, to: r.sameDaysLastMonth.to, income: U(r.sameDaysLastMonth.income), spending: U(r.sameDaysLastMonth.spending),
      biggest_changes: r.sameDaysLastMonth.biggestChanges.map((x) => ({ category: x.name, now: U(x.now), before: U(x.before), change: U(x.change) })) },
    summary: r.summary,
  };
}

function fxTool(state, today, input = {}) {
  const r = fxImpact(state, today, { currency: input.currency || 'USD', dropPct: input.drop_pct });
  if (r.error) return r;
  return {
    main_currency: state.settings.currency, currency: r.currency, year: r.year, records: r.records, income_in_currency: U(r.incomeIn), income_got: U(r.got), share_of_income_pct: r.shareOfIncomePct,
    rate: r.rate, at_year_start_rate: r.atYearStartRate == null ? null : U(r.atYearStartRate), rate_moves_gave_you: r.ratesGaveYou == null ? null : U(r.ratesGaveYou), at_today_rate: r.atTodayRate == null ? null : U(r.atTodayRate),
    months: r.months.map((x) => ({ month: x.key, in_currency: U(x.native), got: U(x.got), rate: x.rate })),
    if_it_falls: { pct: r.ifDrop.pct, income_a_month: U(r.ifDrop.incomePerMonth), loss_a_month: U(r.ifDrop.lossPerMonth), loss_a_year: U(r.ifDrop.lossPerYear), money_held: U(r.ifDrop.heldIn), held_loses: U(r.ifDrop.heldLoses) },
    summary: r.summary,
  };
}

function taxTool(state, today) {
  const r = taxReport(state, today);
  if (!r.set) return { set: false, summary: r.summary };
  return {
    currency: state.settings.currency, set: true, year: r.year, profile: r.profile, taxable_income: U(r.taxableIncome), costs: U(r.costs), tax_so_far: U(r.taxSoFar), year_estimate: U(r.yearEstimate),
    a_month: U(r.perMonth), set_aside_pct_of_each_payment: r.setAsidePct,
    next_deadline: r.nextDeadline && { date: r.nextDeadline.date, what: r.nextDeadline.label, days: r.nextDeadline.days, amount: U(r.nextDeadline.amount), a_month_until_then: U(r.nextDeadline.perMonthUntilThen) },
    monthly_deadlines: r.monthlyDeadlines, recent_payments: r.recentPayments.map((p) => ({ ...p, amount: U(p.amount), set_aside: U(p.setAside) })),
    records_without_tax_tag: r.untagged, warnings: r.warnings, summary: r.summary,
  };
}

/** Runs one of COACH_TOOLS (input and output in whole units). */
export function runCoachTool(state, name, input = {}, today) {
  const i = input || {};
  switch (name) {
    case 'simulate': return simulateTool(state, today, i);
    case 'solve': return solveTool(state, today, i);
    case 'stress_test': return stressTool(state, today, i);
    case 'deep_dive': return deepTool(state, today, i);
    case 'subscriptions': return subsTool(state, today);
    case 'explain_change': return explainTool(state, today, i);
    case 'fx_impact': return fxTool(state, today, i);
    case 'tax': return taxTool(state, today);
    default: return { error: `unknown tool ${name}` };
  }
}

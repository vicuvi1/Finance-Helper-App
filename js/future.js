// Looking ahead (pure, tested in tests/future.test.js). Plan → Future shows it.
//   futureLine   all your money month by month for the next 12 months, from the same
//                forecast as Plan (js/timeline.js: real bill and income dates, usual
//                income, planned buys), with optional changes (a scenario): earn
//                more/less, spend more/less, one-off buys.
//   pace         the last 3 months' income, spending and kept (the "At your pace" line).
//   compareScenarios  the base line and up to two scenarios side by side.
//   clientShare  how much of your work income comes from one client (last 12 months),
//                and what a second client would need to bring to make it safer.
//   investPlan   an investing starter: emergency fund first, then a monthly amount,
//                and what it could grow to (an example rate, never advice).
//   taxPlan      this year's tax so far (js/tax.js estimate), the monthly amount to put
//                aside for it, and the next deadline.
//   extendLine / longCompare  the line over 1, 3 or 10 years: the first 12 months are the
//                forecast, after that your pace a month (+ a plan's change), invested
//                money growing at an example 6% a year (the same as Your long view), a
//                range that widens the further it looks.
//   milestones   when the line first reaches the next round numbers ("1 million in Aug 2027").
//   layerPoints  the line split by what the money is for (js/layers.js roles).
//   cleanGoal / goalProgress  a money target by a date (settings.wealthGoal): ahead, behind,
//                on track, and how much more a month would make it.
//   readyPlans   one-tap "what if" plans (a car, a bigger flat, a raise, spend less, a trip).
// Money in bani, main currency. Months are 'YYYY-MM'.

import * as M from './model.js';
import { addMonths, monthKey, monthLabel, daysBetween, daysInMonth, monthsBetween } from './dates.js';
import { countsAsIncome } from './catshare.js';
import { taxYear } from './tax.js';
import { timeline, cleanScenario } from './timeline.js';
import { moneyLayers, LAYERS } from './layers.js';
import { grownTo } from './freedom.js';
import { convert } from './fx.js';

const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, x) => a + x, 0) / xs.length) : 0);

/** The pace of the last 3 full months that had records: income, spending, kept a month. */
export function pace(state, today) {
  const key = monthKey(today);
  const months = [1, 2, 3].map((n) => M.personalMonth(state, addMonths(key, -n))).filter((p) => p.personalIncome || p.personalSpent);
  if (!months.length) {
    // No full month yet: this month so far, its spending stretched to the whole month.
    const now = M.personalMonth(state, key);
    const day = Number(today.slice(8, 10));
    const days = daysInMonth(key);
    if (!now.personalIncome && !now.personalSpent) return { income: 0, spent: 0, kept: 0, months: 0, partial: false };
    const spent = Math.round((now.personalSpent / day) * days);
    return { income: now.personalIncome, spent, kept: now.personalIncome - spent, months: 0, partial: true };
  }
  const income = avg(months.map((p) => p.personalIncome));
  const spent = avg(months.map((p) => p.personalSpent));
  return { income, spent, kept: income - spent, months: months.length };
}

/**
 * All your money at the end of each of the next `months` months, from the one forecast
 * (timeline.js): bills and incomes on their real dates, your usual income, planned buys,
 * everyday spending, and the scenario's changes. Same numbers as Plan's cash-flow forecast.
 * { start, perMonth, points: [{ key, value, low, high }], end, lowest: { key, value },
 *   belowZero: key | null, events, scenario }
 */
export function futureLine(state, today, scenario = {}, { months = 12 } = {}) {
  const s = cleanScenario(scenario);
  const key = monthKey(today);
  const t = timeline(state, today, { months, scenario: s });
  const start = t.start + t.other;
  const points = [{ key, value: start, low: start, high: start },
    ...t.months.filter((m) => m.key > key).slice(0, months).map((m) => ({ key: m.key, value: m.total, low: m.low, high: m.high }))];
  let lowest = points[0];
  for (const p of points) if (p.value < lowest.value) lowest = p;
  const belowZero = points.find((p) => p.value < 0)?.key || null;
  const end = points.at(-1).value;
  return { name: s.name, start, perMonth: Math.round((end - start) / Math.max(1, points.length - 1)), points, end, lowest: { key: lowest.key, value: lowest.value }, belowZero, events: t.events, scenario: s };
}

/** The base line and each scenario, with the difference at the end. */
export function compareScenarios(state, today, scenarios = [], opts = {}) {
  const basePace = pace(state, today);
  const base = futureLine(state, today, { name: 'As now' }, opts);
  const rest = scenarios.slice(0, 2).map((s, i) => {
    const line = futureLine(state, today, { name: s?.name || `Plan ${String.fromCharCode(65 + i)}`, ...s }, opts);
    return { ...line, vsBase: line.end - base.end };
  });
  return { pace: basePace, base, scenarios: rest };
}

/**
 * Work income per client over the last 12 months (records with a client as their person).
 * { total, rows: [{ id, name, amount, pct }], top, warn, needed (a month, from a 2nd client, to bring the top under 60%) }
 */
export function clientShare(state, today, { warnAt = 70, safeAt = 60 } = {}) {
  const from = `${addMonths(monthKey(today), -11)}-01`;
  const clients = new Map((state.people || []).filter((p) => p.client).map((p) => [p.id, p]));
  const by = new Map();
  let total = 0;
  for (const t of state.tx) {
    if (t.date < from || t.date > today || !countsAsIncome(t)) continue;
    const isWork = clients.has(t.person) || M.isWorkIncome(state, t.category);
    if (!isWork) continue;
    const id = clients.has(t.person) ? t.person : '';
    const v = M.B(t);
    total += v;
    by.set(id, (by.get(id) || 0) + v);
  }
  const rows = [...by.entries()].map(([id, amount]) => ({ id, name: id ? clients.get(id).name : 'No client set', amount, pct: total ? Math.round((amount / total) * 100) : 0 }))
    .sort((a, b) => b.amount - a.amount);
  const named = rows.filter((r) => r.id);
  const top = named[0] || null;
  const warn = !!top && total > 0 && top.pct >= warnAt;
  const needed = warn ? Math.max(0, Math.round((top.amount / (safeAt / 100) - total) / 12)) : 0;
  return { total, rows, top, warn, needed, clients: named.length };
}

/** What `monthly` saved every month for `years` years could grow to at `ratePct` a year (monthly compounding). */
export function grow(monthly, years, ratePct) {
  const n = Math.round(years * 12);
  const r = ratePct / 100 / 12;
  if (!r) return { paidIn: monthly * n, value: monthly * n };
  const value = Math.round(monthly * ((Math.pow(1 + r, n) - 1) / r));
  return { paidIn: monthly * n, value };
}

/**
 * The investing starter: three steps in order.
 *  1. An emergency fund (6 months of spending, model.emergencyTarget) in savings first.
 *  2. A monthly amount: half of what you keep a month (never below 0), rounded to 50.
 *  3. What it could become in 5, 10 and 20 years at an example 6% a year (not advice).
 */
export function investPlan(state, today, { ratePct = 6 } = {}) {
  const p = pace(state, today);
  const have = M.totalBalance(state).total;
  const target = M.emergencyTarget(state, today) || 0;
  const fundOk = target > 0 ? have >= target : false;
  const monthly = Math.max(0, Math.floor(p.kept / 2 / 5000) * 5000);
  const step = !p.months && !p.partial ? 'records' : !fundOk ? 'fund' : monthly > 0 ? 'invest' : 'keep';
  return {
    step, pace: p, have, target, fundOk, gap: Math.max(0, target - have),
    monthsToFund: !fundOk && p.kept > 0 ? Math.ceil((target - have) / p.kept) : null,
    monthly, ratePct,
    growth: [5, 10, 20].map((y) => ({ years: y, ...grow(monthly, y, ratePct) })),
  };
}

/**
 * Taxes for the year so far: the estimate from js/tax.js, what that means a month,
 * how much to put aside each month from now, and the next deadline.
 * null when no tax profile is set.
 */
export function taxPlan(state, today) {
  const year = Number(today.slice(0, 4));
  const ty = taxYear(state, year);
  if (!ty.estimate) return null;
  const monthsGone = Number(today.slice(5, 7));
  const soFar = ty.estimate.tax;
  const yearGuess = Math.round((soFar / monthsGone) * 12);
  const perMonth = Math.round(yearGuess / 12);
  const next = ty.deadlines.filter((d) => d.date && d.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0]
    || deadlinesNext(state, year + 1, today);
  return {
    year, soFar, yearGuess, perMonth, profile: ty.profile.id,
    next: next ? { ...next, days: daysBetween(today, next.date) } : null,
    monthly: ty.deadlines.filter((d) => !d.date).map((d) => d.label),
  };
}

function deadlinesNext(state, year, today) {
  const ty = taxYear(state, year);
  return ty.deadlines.filter((d) => d.date && d.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
}

// ---------- Longer spans, milestones, layers, a goal, ready-made plans ----------

export const SPANS = [1, 3, 10];
export const EXAMPLE_RATE = 6; // % a year: the Investing starter's and Your long view's example rate

/**
 * A 12-month line (futureLine) carried on to `years` years, month by month.
 * Up to month 12: the forecast as it is. After that: `perMonth` more every month.
 * With `ratePct` and `invested`, invested money grows on top (monthly compounding
 * from month 1, as yearplan.js longView does), kept per point as `growth`.
 * The likely range widens: the forecast's range grows with √time, plus 15% of what
 * the pace adds after the first year, plus half of the growth (returns vary).
 * → { points: [{ key, value, low, high, growth }], end, perMonth, years }
 */
export function extendLine(line, { years = 1, perMonth = 0, invested = 0, ratePct = 0 } = {}) {
  const pts = line.points;
  const first = pts[0].key;
  const n = Math.max(1, Math.round(years)) * 12;
  const lastI = Math.min(12, pts.length - 1);
  const last = pts[lastI];
  const drift0 = Math.max(0, ((last.high ?? last.value) - (last.low ?? last.value)) / 2);
  const growth = (i) => (ratePct > 0 && invested > 0 ? grownTo(invested, 0, ratePct, i) - invested : 0);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const g = growth(i);
    if (i <= lastI) {
      const p = pts[i];
      out.push({ key: p.key, value: p.value + g, low: (p.low ?? p.value) + Math.round(g / 2), high: (p.high ?? p.value) + Math.round(g * 1.5), growth: g });
      continue;
    }
    const value = last.value + perMonth * (i - lastI) + g;
    const drift = Math.round(drift0 * Math.sqrt(i / Math.max(1, lastI)) + Math.abs(perMonth) * (i - lastI) * 0.15 + g / 2);
    out.push({ key: addMonths(first, i), value, low: value - drift, high: value + drift, growth: g });
  }
  return { points: out, end: out.at(-1).value, perMonth, years: n / 12 };
}

/** What a plan changes a month once it has started (its income change minus its spending change). */
const planMonthly = (s) => (s ? (Number(s.income) || 0) - (Number(s.spend) || 0) : 0);

/**
 * compareScenarios over `years` (1, 3 or 10), plus the 10-year "as now" line (`far`)
 * for milestones and the goal. 1 year = the forecast as it is (no growth).
 * → { pace, years, invested, ratePct, base, scenarios: [{ ..., vsBase }], far, layersNow, monthlySpend }
 */
export function longCompare(state, today, scenarios = [], { years = 1, ratePct = EXAMPLE_RATE } = {}) {
  const c = compareScenarios(state, today, scenarios);
  const y = SPANS.includes(years) ? years : 1;
  const L = moneyLayers(state, today);
  const layersNow = Object.fromEntries(L.layers.map((l) => [l.id, l.amount]));
  const invested = Math.max(0, layersNow.invest || 0);
  const kept = c.pace.kept;
  const ext = (line, yy, extra = 0) => extendLine(line, { years: yy, perMonth: kept + extra, invested, ratePct: yy > 1 ? ratePct : 0 });
  const flat = (line) => ({ ...line, points: line.points.map((p) => ({ ...p, growth: 0 })) });
  const far = ext(c.base, 10);
  const base = y === 1 ? flat(c.base) : { ...c.base, ...ext(c.base, y) };
  const rest = c.scenarios.map((s) => {
    const line = y === 1 ? flat(s) : { ...s, ...ext(s, y, planMonthly(s.scenario)) };
    return { ...line, vsBase: line.end - base.end };
  });
  // A month of spending, as Your long view counts it for the freedom number (layers.js, else your pace).
  const monthlySpend = L.monthly > 0 ? L.monthly : Math.max(0, c.pace.spent);
  return { pace: c.pace, years: y, invested, ratePct, base, scenarios: rest, far, layersNow, monthlySpend };
}

/** A round step for milestones: 1, 2, 2.5 or 5 × a power of ten, at most half of what you have (at least 10 000). */
export function roundStep(have, perMonth = 0) {
  const size = Math.max(Math.abs(have) / 2, Math.abs(perMonth) * 6, 1000000);
  const mag = 10 ** Math.floor(Math.log10(size));
  const k = size / mag;
  return (k >= 5 ? 5 : k >= 2.5 ? 2.5 : k >= 2 ? 2 : 1) * mag;
}

/**
 * When the line first reaches the next `count` round numbers above where it starts.
 * points: [{ key, value }] (index 0 = now). `upTo`: the highest value the chart shows,
 * so a longer span gets bigger steps (about a third of the climb, never smaller than roundStep).
 * → [{ amount, key, i, months }] (key/i/months null = not within the line; months = from now).
 */
export function milestones(points, { count = 3, step = null, perMonth = 0, upTo = null } = {}) {
  if (!points?.length) return [];
  const have = points[0].value;
  const climb = Number.isFinite(upTo) && upTo > have ? roundStep(((upTo - have) * 2) / 3) : 0;
  const st = step || Math.max(roundStep(have, perMonth), climb);
  const first = Math.floor(have / st + 1e-9) * st + st;
  return Array.from({ length: count }, (_, k) => {
    const amount = Math.round(first + k * st);
    const i = points.findIndex((p) => p.value >= amount);
    return { amount, key: i >= 0 ? points[i].key : null, i: i >= 0 ? i : null, months: i >= 0 ? i : null };
  });
}

/**
 * The next round number the money reaches at your pace, as This year counts it (1-year span,
 * 10-year line): { amount, key, i, months } or null (no pace yet, or not within 10 years).
 * For the coach brief and the bot's /plan.
 */
export function nextMilestone(state, today) {
  const c = longCompare(state, today, [], { years: 1 });
  if (!c.pace.months && !c.pace.partial) return null;
  const m = milestones(c.far.points, { count: 1, perMonth: c.pace.kept, upTo: Math.max(...c.base.points.map((p) => p.value)) })[0];
  return m?.key ? m : null;
}

/**
 * How long until, in plain words: 0 → "this month", 1 → "in 1 month", 16 → "in 1 year 4 months",
 * 36 → "in 3 years"; null → null. `short: true` gives "in 1 mo", "in 1 yr 4 mo" for small badges.
 */
export function inWords(months, { short = false } = {}) {
  if (months == null || !Number.isFinite(months) || months < 0) return null;
  const m = Math.round(months);
  if (m === 0) return 'this month';
  const y = Math.floor(m / 12);
  const r = m % 12;
  const part = (n, one, many, s) => (short ? `${n} ${s}` : `${n} ${n === 1 ? one : many}`);
  const bits = [];
  if (y) bits.push(part(y, 'year', 'years', 'yr'));
  if (r) bits.push(part(r, 'month', 'months', 'mo'));
  return `in ${bits.join(' ')}`;
}

/** inWords for sentences: "in about 4 months", "in about 1 year 2 months"; "this month" stays. */
export function aboutWords(months) {
  const w = inWords(months);
  return w && w !== 'this month' ? w.replace(/^in /, 'in about ') : w;
}

/** The small badge on a milestone ring: "250k MDL · in 1 mo" (money = how amounts are written); null when not on the line. */
export function milestoneBadge(m, money) {
  return m?.key && m.months != null ? `${money(m.amount)} · ${inWords(m.months, { short: true })}` : null;
}

/** A milestone in full words (the chart's hover card): "250k MDL in about 1 month, January 2027". */
export function milestoneLabel(m, money) {
  if (!m?.key) return `${money(m.amount)}: not within 10 years`;
  return `${money(m.amount)} ${aboutWords(m.months)}, ${monthLabel(m.key)}`;
}

/**
 * One sentence for the milestones: "250k MDL in about 1 month (January 2027), then 500k in
 * 4 months (April), then 750k in 1 year 8 months (August 2028)." The month drops its year
 * when it is the same year as the one before. moneyShort writes the later amounts (no currency).
 */
export function milestoneSentence(ms, { money, moneyShort = money } = {}) {
  if (!ms?.length) return '';
  const got = ms.filter((m) => m.key && m.months != null);
  if (!got.length) return `${money(ms[0].amount)}: not within 10 years at your pace.`;
  let year = got[0].key.slice(0, 4);
  const rest = got.slice(1).map((m) => {
    const same = m.key.slice(0, 4) === year;
    year = m.key.slice(0, 4);
    return `, then ${moneyShort(m.amount)} ${inWords(m.months)} (${same ? monthLabel(m.key).split(' ')[0] : monthLabel(m.key)})`;
  }).join('');
  const f = got[0];
  return `${money(f.amount)} ${aboutWords(f.months)} (${monthLabel(f.key)})${got.length === 1 ? ' at your pace' : ''}${rest}.`;
}

/**
 * The line split by what the money is for (layers.js). Business, safety and goals stay
 * as they are now (the forecast holds them flat), invested money adds its growth, and
 * spending money takes the rest, so the layers always add up to the line.
 * → [{ key, spending, safety, goals, invest, business }]
 */
export function layerPoints(points, now = {}) {
  const v = (id) => Math.round(Number(now[id]) || 0);
  return points.map((p) => {
    const row = { key: p.key, safety: v('safety'), goals: v('goals'), invest: v('invest') + Math.round(p.growth || 0), business: v('business') };
    row.spending = p.value - row.safety - row.goals - row.invest - row.business;
    return row;
  });
}
export const LAYER_IDS = LAYERS.map((l) => l.id);

/** A money goal, tidied: { amount (bani > 0), date 'YYYY-MM', years? (freedom: years of spending), updatedAt } or null. */
export function cleanGoal(g) {
  if (!g || typeof g !== 'object') return null;
  const amount = Math.round(Number(g.amount) || 0);
  const date = typeof g.date === 'string' && /^\d{4}-(0[1-9]|1[0-2])/.test(g.date) ? g.date.slice(0, 7) : null;
  if (!(amount > 0) || !date) return null;
  const years = Number(g.years) > 0 ? Math.round(Number(g.years) * 10) / 10 : null;
  return { amount, date, ...(years ? { years } : {}), updatedAt: Number(g.updatedAt) || 0 };
}

/**
 * How the line does against a goal. points: monthly [{ key, value }] from this month (the 10-year line).
 * → { status: 'done' | 'ahead' | 'on' | 'behind' | 'never', months (ahead or behind by),
 *     reach (the month the line gets there, or null), away (months from now until then, or null),
 *     at (the line in the goal's month, or null),
 *     perMonth (more kept a month that would make it by the date; 0 when it already does) } | null
 */
export function goalProgress(points, goal) {
  const g = cleanGoal(goal);
  if (!g || !points?.length) return null;
  const now = points[0];
  if (now.value >= g.amount) return { status: 'done', months: 0, reach: now.key, away: 0, at: now.value, perMonth: 0 };
  const hit = points.find((p) => p.value >= g.amount);
  const reach = hit ? hit.key : null;
  const atP = points.find((p) => p.key === g.date);
  const at = atP ? atP.value : null;
  const left = monthsBetween(now.key, g.date);
  const gap = at != null ? g.amount - at : null;
  const perMonth = gap != null && gap > 0 && left > 0 ? Math.ceil(gap / left / 10000) * 10000 : 0;
  if (!reach) return { status: 'never', months: null, reach: null, away: null, at, perMonth };
  const diff = monthsBetween(reach, g.date);
  return { status: diff > 0 ? 'ahead' : diff < 0 ? 'behind' : 'on', months: Math.abs(diff), reach, away: monthsBetween(now.key, reach), at, perMonth: diff < 0 ? perMonth : 0 };
}

const MDL = (n) => Math.round(n * 100);
const roundTo = (c, step) => Math.round(c / step) * step;

/**
 * Ready-made "what if" plans, one tap each (they become plans in meta.scenarios).
 * Made-up starting amounts the owner can change in the plan card. The car is priced
 * in euros through the app's rates when it has them (else 150 000 in your currency).
 * → [{ id, label, scenario }]
 */
export function readyPlans(state, today, rates = null) {
  const p = pace(state, today);
  const base = state.settings.currency || 'MDL';
  const eur = base === 'EUR' ? MDL(15000) : rates ? convert(MDL(15000), 'EUR', base, rates) : null;
  const car = eur ? roundTo(eur, MDL(1000)) : MDL(150000);
  const out = [
    { id: 'car', label: eur ? 'Buy a car (15 000 €)' : 'Buy a car (150 000)', scenario: { name: 'Buy a car', spend: MDL(3000), from: 6, oneOff: [{ month: 6, amount: car, label: 'Car' }] } },
    { id: 'flat', label: 'Bigger flat (+5 000 a month)', scenario: { name: 'Bigger flat', spend: MDL(5000), from: 2, oneOff: [{ month: 2, amount: MDL(5000), label: 'Moving' }] } },
  ];
  if (p.income > 0) out.push({ id: 'raise', label: 'Salary +20%', scenario: { name: 'Salary +20%', income: roundTo(p.income * 0.2, MDL(100)), from: 1, oneOff: [] } });
  if (p.spent > 0) out.push({ id: 'less', label: 'Spend 10% less', scenario: { name: 'Spend 10% less', spend: -roundTo(p.spent * 0.1, MDL(100)), from: 1, oneOff: [] } });
  out.push({ id: 'trip', label: 'A trip (30 000)', scenario: { name: 'A trip', from: 1, oneOff: [{ month: 7, amount: MDL(30000), label: 'Trip' }] } });
  return out;
}

export const FUTURE_SPANS = [1, 3, 5, 10, 20];

/**
 * Rich multi-year wealth & cashflow projection for the Future studio.
 * Preserves the exact 12-month timeline() forecast for year 1, then extends up to 20 years
 * with configurable return %, inflation % (purchasing power deflation), share of monthly surplus
 * invested for compounding, and period-by-period breakdown rows (monthly for 1Y, yearly for 3Y–20Y).
 */
export function projectDetailed(state, today, {
  years = 1,
  ratePct = EXAMPLE_RATE,
  inflationPct = 0,
  investSharePct = 0,
  scenario = null,
} = {}) {
  const y = FUTURE_SPANS.includes(Number(years)) ? Number(years) : 1;
  const rPct = Math.max(0, Math.min(20, Number(ratePct) || 0));
  const iPct = Math.max(0, Math.min(20, Number(inflationPct) || 0));
  const invShare = Math.max(0, Math.min(100, Number(investSharePct) || 0)) / 100;
  const p = pace(state, today);
  const L = moneyLayers(state, today);
  const layersNow = Object.fromEntries(L.layers.map((l) => [l.id, l.amount]));
  const investedStart = Math.max(0, layersNow.invest || 0);
  const baseLine = futureLine(state, today, scenario || { name: 'As now' }, { months: 12 });
  const n = y * 12;
  const first = baseLine.points[0].key;
  const lastI = Math.min(12, baseLine.points.length - 1);
  const lastBase = baseLine.points[lastI];
  const drift0 = Math.max(0, ((lastBase.high ?? lastBase.value) - (lastBase.low ?? lastBase.value)) / 2);
  const extraMonthly = scenario ? planMonthly(cleanScenario(scenario)) : 0;
  const perMonth = p.kept + extraMonthly;
  const monthlyRate = rPct / 100 / 12;
  const monthlySpend = L.monthly > 0 ? L.monthly : Math.max(0, p.spent);
  const fiTarget = monthlySpend > 0 ? monthlySpend * 12 * 25 : 0; // 25× annual spending (4% rule)

  const deflate = (val, monthIdx) => (iPct > 0 && monthIdx > 0 ? Math.round(val / ((1 + iPct / 100) ** (monthIdx / 12))) : val);

  const points = [];
  let investedBal = investedStart;
  let totalSaved = 0;
  let totalGrowth = 0;
  let nominal = baseLine.start;

  points.push({
    key: first,
    value: nominal,
    realValue: nominal,
    low: nominal,
    high: nominal,
    realLow: nominal,
    realHigh: nominal,
    growth: 0,
    monthGrowth: 0,
    monthSaved: 0,
    invested: investedBal,
  });

  for (let m = 1; m <= n; m++) {
    const key = m <= lastI ? baseLine.points[m].key : addMonths(first, m);
    const monthSaved = m <= lastI
      ? (baseLine.points[m].value - baseLine.points[m - 1].value)
      : perMonth;
    const applyGrowth = (y > 1 || invShare > 0 || rPct !== EXAMPLE_RATE) ? rPct > 0 : false;
    const monthGrowth = applyGrowth && investedBal > 0 ? Math.round(investedBal * monthlyRate) : 0;
    if (monthSaved > 0 && invShare > 0) investedBal += Math.round(monthSaved * invShare);
    investedBal += monthGrowth;
    totalSaved += monthSaved;
    totalGrowth += monthGrowth;
    nominal += monthSaved + monthGrowth;

    let low;
    let high;
    if (m <= lastI) {
      const bp = baseLine.points[m];
      low = (bp.low ?? bp.value) + Math.round(totalGrowth * 0.5);
      high = (bp.high ?? bp.value) + Math.round(totalGrowth * 1.5);
    } else {
      const drift = Math.round(drift0 * Math.sqrt(m / Math.max(1, lastI)) + Math.abs(perMonth) * (m - lastI) * 0.15 + totalGrowth * 0.5);
      low = nominal - drift;
      high = nominal + drift;
    }
    points.push({
      key,
      value: nominal,
      realValue: deflate(nominal, m),
      low,
      high,
      realLow: deflate(low, m),
      realHigh: deflate(high, m),
      growth: totalGrowth,
      monthGrowth,
      monthSaved,
      invested: investedBal,
    });
  }

  // Build period rows: monthly for 1Y, annual for 3Y / 5Y / 10Y / 20Y.
  const rows = [];
  if (y === 1) {
    for (let m = 1; m <= n; m++) {
      const prev = points[m - 1];
      const cur = points[m];
      rows.push({
        label: monthLabel(cur.key, true),
        key: cur.key,
        opening: prev.value,
        saved: cur.monthSaved,
        growth: cur.monthGrowth,
        closing: cur.value,
        realClosing: cur.realValue,
        invested: cur.invested,
        freedomMonths: monthlySpend > 0 ? Math.round((cur.realValue / monthlySpend) * 10) / 10 : null,
      });
    }
  } else {
    for (let yr = 1; yr <= y; yr++) {
      const i0 = (yr - 1) * 12;
      const i1 = yr * 12;
      const prev = points[i0];
      const cur = points[i1];
      let yrSaved = 0;
      let yrGrowth = 0;
      for (let m = i0 + 1; m <= i1; m++) {
        yrSaved += points[m].monthSaved;
        yrGrowth += points[m].monthGrowth;
      }
      rows.push({
        label: `Year ${yr} (${cur.key.slice(0, 4)})`,
        key: cur.key,
        year: yr,
        opening: prev.value,
        saved: yrSaved,
        growth: yrGrowth,
        closing: cur.value,
        realClosing: cur.realValue,
        invested: cur.invested,
        freedomMonths: monthlySpend > 0 ? Math.round((cur.realValue / monthlySpend) * 10) / 10 : null,
      });
    }
  }

  const endP = points.at(-1);
  const fiHit = fiTarget > 0 ? points.find((pt) => pt.realValue >= fiTarget) : null;
  const freedomNow = monthlySpend > 0 ? Math.round((baseLine.start / monthlySpend) * 10) / 10 : null;
  const freedomEnd = monthlySpend > 0 ? Math.round((endP.realValue / monthlySpend) * 10) / 10 : null;
  const savingsRate = p.income > 0 ? Math.round((p.kept / p.income) * 100) : null;

  return {
    years: y,
    ratePct: rPct,
    inflationPct: iPct,
    investSharePct: Math.round(invShare * 100),
    pace: p,
    layersNow,
    investedStart,
    monthlySpend,
    points,
    rows,
    events: baseLine.events,
    summary: {
      start: baseLine.start,
      end: endP.value,
      realEnd: endP.realValue,
      netChange: endP.value - baseLine.start,
      totalSaved,
      totalGrowth,
      inflationDrag: Math.max(0, endP.value - endP.realValue),
      avgMonthlySurplus: Math.round((endP.value - baseLine.start) / Math.max(1, n)),
      savingsRate,
      freedomNow,
      freedomEnd,
      fiTarget,
      fiProgressPct: fiTarget > 0 ? Math.min(100, Math.max(0, Math.round((endP.realValue / fiTarget) * 100))) : null,
      fiReachKey: fiHit ? fiHit.key : null,
    },
  };
}

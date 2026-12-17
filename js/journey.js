// Past & future (#journey): one page that answers three questions in order
// (pure, tested in tests/journey.test.js):
//   1. How did I do so far?   all your money over the last 12 months (longview.js
//                             netWorthHistory) and this year's earned / spent / kept
//                             (yearplan.js yearSoFar).
//   2. Where am I heading?    the same line carried on if you go on like this
//                             (future.js longCompare: the one forecast for 12 months,
//                             then your pace, over 1, 3 or 10 years).
//   3. What if I change it?   earn more or less a month, spend more or less a month,
//                             one big buy, some months with no income (a lost job): a
//                             second line, the difference at the end and its lowest point.
// Nothing here changes a record. Money in bani, main currency. Months 'YYYY-MM'.

import { netWorthHistory } from './longview.js';
import { yearSoFar } from './yearplan.js';
import { longCompare, milestones, pace as paceOf, SPANS } from './future.js';
import { monthLabel } from './dates.js';
import { priceRise } from './outlook.js';

const int = (v) => Math.round(Number(v) || 0);

/** The longest stretch with no income the page offers (a scenario holds 6 one-offs: these and the buy). */
export const GAP_MAX = 5;

/** A change, cleaned: income/spend a month (+ or −), a big buy (≥ 0) in month 1–12, months with no income (0–5, from next month). */
export function cleanChange(c = {}) {
  return {
    income: int(c.income),
    spend: int(c.spend),
    buy: Math.max(0, int(c.buy)),
    buyIn: Math.max(1, Math.min(12, int(c.buyIn) || 3)),
    gap: Math.max(0, Math.min(GAP_MAX, int(c.gap))),
  };
}

export const isChanged = (c) => !!(c && (int(c.income) || int(c.spend) || int(c.buy) > 0 || int(c.gap) > 0));

/**
 * The change as a future.js / timeline.js scenario. Months with no income are one-offs the
 * size of a usual month's income (`monthIncome`, bani), one in each of the next `gap` months.
 */
export function toScenario(c, monthIncome = 0) {
  const x = cleanChange(c);
  const lost = Math.max(0, int(monthIncome));
  const gap = lost ? Array.from({ length: x.gap }, (_, k) => ({ month: k + 1, amount: lost, label: 'No income' })) : [];
  return { name: 'With your change', income: x.income, spend: x.spend, oneOff: [...(x.buy ? [{ month: x.buyIn, amount: x.buy, label: 'Big buy' }] : []), ...gap] };
}

/**
 * Ready-made changes for one tap, sized from your usual month (`pace`: { income, spent }).
 * → [{ id, label, change }]
 */
export function presets(pace) {
  const inc = Math.max(0, int(pace?.income));
  const sp = Math.max(0, int(pace?.spent));
  const pct = (v, p) => Math.round((v * p) / 100 / 10000) * 10000; // whole hundreds of lei
  const base = { income: 0, spend: 0, buy: 0, gap: 0 };
  return [
    inc ? { id: 'jobless', label: 'Lose my job for 3 months', change: { ...base, gap: 3 } } : null,
    inc ? { id: 'raise', label: 'A 10% raise', change: { ...base, income: pct(inc, 10) } } : null,
    inc ? { id: 'paycut', label: 'Earn 20% less', change: { ...base, income: -pct(inc, 20) } } : null,
    sp ? { id: 'frugal', label: 'Spend 10% less', change: { ...base, spend: -pct(sp, 10) } } : null,
    sp ? { id: 'lifestyle', label: 'Spend 20% more', change: { ...base, spend: pct(sp, 20) } } : null,
  ].filter((x) => x && (x.change.gap || x.change.income || x.change.spend));
}

/** How far each slider goes: half your usual month (at least 5 000), rounded up to 1 000. Bani. */
export function sliderRange(pace) {
  const round = (v) => Math.max(500000, Math.ceil(v / 100000) * 100000);
  return { income: round(Math.abs(pace?.income || 0) / 2), spend: round(Math.abs(pace?.spent || 0) / 2), step: 50000 };
}

/**
 * Everything the page draws.
 * → { past: [{ key, value }] (month ends before this month, up to `back`),
 *     now, ahead: [{ key, value, low, high }] (this month first), changed: [...] | null,
 *     end, endChanged, diff, endKey, years, pace, change,
 *     year: { year, earned, spent, kept, rate, months: [{ key, income, spent, kept }], count (months with records),
 *             avg, best, worst, end (the year at your pace), lastYear },
 *     milestones: [{ amount, key, months, i }], low, lowChanged: { key, value } (the lowest month),
 *     rise (% a year prices rise, 0 = off), riseCost (what that takes off the end),
 *     from: { key, value } | null (the first past point) }
 */
export function journey(state, today, { change = {}, years = 1, back = 12, rise = null } = {}) {
  const nw = netWorthHistory(state, today);
  const past = nw.months.slice(0, -1).slice(-back).map((m) => ({ key: m.key, value: m.total }));
  const c = cleanChange(change);
  const y = SPANS.includes(years) ? years : 1;
  const usual = isChanged(c) && c.gap ? Math.max(0, paceOf(state, today).income) : 0;
  const lc = longCompare(state, today, isChanged(c) ? [toScenario(c, usual)] : [], { years: y });
  // Prices rising a year (settings.priceRise, % a year; 0 = off): everyday spending costs a
  // little more each month, on every line the page draws (outlook.priceRise).
  const up = Math.max(0, Math.min(50, Number(rise ?? state.settings?.priceRise) || 0));
  const spentNow = Math.max(0, lc.pace.spent || 0);
  const dearer = (pts) => priceRise(pts, spentNow, up);
  const ahead = dearer(lc.base.points.map((p) => ({ key: p.key, value: p.value, low: p.low, high: p.high })));
  const mineRaw = lc.scenarios[0] || null;
  const minePts = mineRaw ? dearer(mineRaw.points.map((p) => ({ key: p.key, value: p.value }))) : null;
  const mine = mineRaw ? { points: minePts, end: minePts.at(-1).value, vsBase: minePts.at(-1).value - ahead.at(-1).value } : null;
  const plainEnd = lc.base.end;
  const ys = yearSoFar(state, today);
  const lowest = (pts) => pts.reduce((a, p) => (p.value < a.value ? { key: p.key, value: p.value } : a), { key: pts[0].key, value: pts[0].value });
  // Round numbers the line passes (future.js milestones, as This year draws them): i = the point ahead.
  const marks = milestones(dearer(lc.far.points), { perMonth: lc.pace.kept, upTo: Math.max(...ahead.map((p) => p.value)) })
    .map((m) => ({ amount: m.amount, key: m.key, months: m.months, i: m.i != null && m.i < ahead.length ? m.i : null }));
  const rows = ys.months.map((m) => ({ key: m.key, income: m.income, spent: m.spent, kept: m.income - m.spent }));
  const used = rows.filter((m) => m.income || m.spent);
  const pick = (cmp) => (used.length > 1 ? used.reduce((a, m) => (cmp(m.kept, a.kept) ? m : a)) : null);
  return {
    past,
    now: ahead[0].value,
    ahead,
    changed: mine ? mine.points.map((p) => ({ key: p.key, value: p.value })) : null,
    end: ahead.at(-1).value,
    rise: up,
    riseCost: plainEnd - ahead.at(-1).value,
    endChanged: mine ? mine.end : null,
    diff: mine ? mine.vsBase : 0,
    endKey: ahead.at(-1).key,
    years: lc.years,
    pace: lc.pace,
    change: c,
    year: {
      year: ys.year, earned: ys.earned, spent: ys.spent, kept: ys.kept, rate: ys.rate, months: rows,
      count: used.length,
      avg: used.length ? { income: Math.round(ys.earned / used.length), spent: Math.round(ys.spent / used.length), kept: Math.round(ys.kept / used.length) } : null,
      best: pick((a, b) => a > b), worst: pick((a, b) => a < b),
      end: ys.end ? { earned: ys.end.earned, spent: ys.end.spent, kept: ys.end.kept } : null,
      lastYear: ys.lastYear ? { earned: ys.lastYear.earned, spent: ys.lastYear.spent, kept: ys.lastYear.kept } : null,
    },
    milestones: marks,
    low: lowest(ahead),
    lowChanged: mine ? lowest(mine.points) : null,
    usualIncome: usual,
    from: past[0] || null,
  };
}

/**
 * The page in plain sentences. `f` formats bani.
 * → { past, year, ahead, changed | null }
 */
export function journeyWords(j, f) {
  const when = (k) => monthLabel(k);
  const diffNow = j.from ? j.now - j.from.value : 0;
  const past = j.from
    ? `Since ${when(j.from.key)} your money went from ${f(j.from.value)} to ${f(j.now)}: ${diffNow >= 0 ? `${f(diffNow)} more` : `${f(-diffNow)} less`}.`
    : `You have ${f(j.now)} today. The line grows month by month.`;
  const yr = j.year;
  const year = yr.earned || yr.spent
    ? `In ${yr.year} so far you earned ${f(yr.earned)}, spent ${f(yr.spent)} and ${yr.kept >= 0 ? `kept ${f(yr.kept)}` : `spent ${f(-yr.kept)} more than came in`}${yr.rate != null && yr.kept > 0 ? ` (${Math.round(yr.rate * 100)}% of what came in)` : ''}.`
    : `Nothing logged in ${yr.year} yet.`;
  const k = j.pace.kept;
  const paceTxt = j.pace.months || j.pace.partial
    ? (k >= 0 ? ` You keep about ${f(k)} a month.` : ` About ${f(-k)} more goes out than comes in each month.`)
    : '';
  const ahead = `If you go on like this: about ${f(j.end)} by ${when(j.endKey)}.${paceTxt}`;
  let changed = null;
  if (j.endChanged != null) {
    const d = j.diff;
    changed = `With your change: about ${f(j.endChanged)} by ${when(j.endKey)}, ${d === 0 ? 'the same as now' : d > 0 ? `${f(d)} more than going on like this` : `${f(-d)} less than going on like this`}.`;
  }
  return { past, year, ahead, changed };
}

// Past & future (#journey): one page that answers three questions in order
// (pure, tested in tests/journey.test.js):
//   1. How did I do so far?   all your money over the last 12 months (longview.js
//                             netWorthHistory) and this year's earned / spent / kept
//                             (yearplan.js yearSoFar).
//   2. Where am I heading?    the same line carried on if you go on like this
//                             (future.js longCompare: the one forecast for 12 months,
//                             then your pace, over 1, 3 or 10 years).
//   3. What if I change it?   earn more or less a month, spend more or less a month,
//                             one big buy: a second line, and the difference at the end.
// Nothing here changes a record. Money in bani, main currency. Months 'YYYY-MM'.

import { netWorthHistory } from './longview.js';
import { yearSoFar } from './yearplan.js';
import { longCompare, SPANS } from './future.js';
import { monthLabel } from './dates.js';

const int = (v) => Math.round(Number(v) || 0);

/** A change, cleaned: income/spend a month (+ or −), a big buy (≥ 0) in month 1–12. */
export function cleanChange(c = {}) {
  return {
    income: int(c.income),
    spend: int(c.spend),
    buy: Math.max(0, int(c.buy)),
    buyIn: Math.max(1, Math.min(12, int(c.buyIn) || 3)),
  };
}

export const isChanged = (c) => !!(c && (int(c.income) || int(c.spend) || int(c.buy) > 0));

/** The change as a future.js / timeline.js scenario. */
export function toScenario(c) {
  const x = cleanChange(c);
  return { name: 'With your change', income: x.income, spend: x.spend, oneOff: x.buy ? [{ month: x.buyIn, amount: x.buy, label: 'Big buy' }] : [] };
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
 *     year: { year, earned, spent, kept, rate, months: [{ key, income, spent }] },
 *     from: { key, value } | null (the first past point) }
 */
export function journey(state, today, { change = {}, years = 1, back = 12 } = {}) {
  const nw = netWorthHistory(state, today);
  const past = nw.months.slice(0, -1).slice(-back).map((m) => ({ key: m.key, value: m.total }));
  const c = cleanChange(change);
  const y = SPANS.includes(years) ? years : 1;
  const lc = longCompare(state, today, isChanged(c) ? [toScenario(c)] : [], { years: y });
  const ahead = lc.base.points.map((p) => ({ key: p.key, value: p.value, low: p.low, high: p.high }));
  const mine = lc.scenarios[0] || null;
  const ys = yearSoFar(state, today);
  return {
    past,
    now: ahead[0].value,
    ahead,
    changed: mine ? mine.points.map((p) => ({ key: p.key, value: p.value })) : null,
    end: lc.base.end,
    endChanged: mine ? mine.end : null,
    diff: mine ? mine.vsBase : 0,
    endKey: ahead.at(-1).key,
    years: lc.years,
    pace: lc.pace,
    change: c,
    year: { year: ys.year, earned: ys.earned, spent: ys.spent, kept: ys.kept, rate: ys.rate, months: ys.months.map((m) => ({ key: m.key, income: m.income, spent: m.spent })) },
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

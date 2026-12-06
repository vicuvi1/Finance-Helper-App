// Plan → Next 90 days: one plain line on top that answers "am I fine?", from the
// cash-flow forecast (js/forecast.js forecast(), days: 90). Pure, tested
// (tests/planverdict.test.js): no state, no DOM.
//
//   planVerdict(f, { floor, savings, currency, checked })
//   -> { tone: 'ok' | 'warn' | 'bad', text, sub } or null when there is nothing to say yet.
//   `checked` = days since the spending accounts were last matched with the bank (balanceAge):
//   a week or more adds "balances last checked 12 days ago" (`sub`).
//
// Freshness (pure, reads state): balanceAge(state, today) and freshRange(f, age, miss) widen the
// forecast's likely range when the starting balances may be off: about a tenth of a day's
// spending per day not checked (up to 60 days), plus how far the reality check usually found
// those accounts off (js/reality.js drift).

import { formatMoney } from './money.js';
import { addDays, dayLabel, daysBetween, MONTHS } from './dates.js';
import { spendingIds } from './forecast.js';
import { lastChecked } from './lastcheck.js';
import { drift } from './reality.js';

export const STALE_DAYS = 7;
export const AGE_CAP = 60;

/**
 * How old the spending accounts' balances are: the oldest "last matched with the bank" among
 * them (js/lastcheck.js). { days, account } or null when none was ever checked.
 */
export function balanceAge(state, today) {
  if (!state || state._sealed) return null;
  const ids = spendingIds(state, today);
  let oldest = null;
  for (const a of state.settings.accounts) {
    if (!ids.has(a.id) || a.archived) continue;
    const last = lastChecked(state, a.id);
    if (!last) continue;
    if (!oldest || last < oldest.last) oldest = { last, account: a.id };
  }
  return oldest ? { days: Math.max(0, daysBetween(oldest.last, today)), account: oldest.account, last: oldest.last } : null;
}

/** How far off the spending accounts usually were at a reality check (main currency cents, 0 = never). */
export function usualMiss(state, today) {
  if (!state || state._sealed) return 0;
  const ids = spendingIds(state, today);
  return Math.round(drift(state).filter((d) => ids.has(d.account) && d.recent > 0).reduce((a, d) => a + d.total / d.misses, 0));
}

/** "balances last checked 12 days ago", or '' while they are fresh. */
export const staleNote = (days) => (Number.isFinite(days) && days >= STALE_DAYS ? `balances last checked ${days} days ago` : '');

/**
 * The forecast with its likely range widened for old balances: every point's low and high move
 * out by the same amount (the start itself may be off). `age` = balanceAge().days, `miss` =
 * usualMiss(). Returns a new forecast (`fresh` = how much was added); the line itself never moves.
 */
export function freshRange(f, age, miss = 0) {
  if (!f?.points?.length) return f;
  const days = Number.isFinite(age) && age >= STALE_DAYS ? Math.min(AGE_CAP, age) : 0;
  const extra = Math.round(Math.max(0, f.daily || 0) * days * 0.1) + (days ? Math.max(0, miss || 0) : 0);
  if (!extra) return { ...f, fresh: 0 };
  return { ...f, fresh: extra, points: f.points.map((p) => ({ ...p, low: (p.low ?? p.value) - extra, high: (p.high ?? p.value) + extra })) };
}

const shortDay = (iso) => dayLabel(iso).replace(/^\w+, /, '');
// To 100 lei: up for what you need (so it is enough), down for what you have.
const up = (c) => Math.ceil(c / 10000) * 10000;
const down = (c) => Math.floor(c / 10000) * 10000;

export function planVerdict(f, opts = {}) {
  const v = verdict(f, opts);
  const sub = staleNote(opts.checked);
  return v && sub ? { ...v, sub } : v;
}

function verdict(f, { floor = 0, savings = 0, currency = 'MDL' } = {}) {
  if (!f || !f.low || !f.points?.length) return null;
  // No money counted and nothing planned: no forecast to talk about.
  if (!f.start && !(f.events || []).length && !f.daily) return null;
  const fm = (c) => formatMoney(c, currency);
  const day = shortDay(f.low.date);
  if (f.low.value < 0) {
    const need = up(-f.low.value + Math.max(0, floor));
    const have = down(Math.max(0, savings));
    let fix;
    if (have >= need) fix = `move ${fm(need)} from savings before then.`;
    else if (have > 0) fix = `move ${fm(have)} from savings and spend about ${fm(need - have)} less before then.`;
    else fix = `spend about ${fm(need)} less before then, or plan money coming in.`;
    return { tone: 'bad', text: `Money gets tight around ${day}: ${fix}` };
  }
  if (floor > 0 && f.low.value < floor) {
    return { tone: 'warn', text: `Money gets thin around ${day}: about ${fm(down(f.low.value))} left, under the ${fm(floor)} you like to keep.` };
  }
  const last = f.points.at(-1)?.date || addDays(f.low.date, f.days || 90);
  return { tone: 'ok', text: `You're fine until ${MONTHS[Number(last.slice(5, 7)) - 1]}: your money stays above ${fm(down(f.low.value))}.` };
}

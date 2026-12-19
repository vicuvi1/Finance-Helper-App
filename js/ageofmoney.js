// Age of Money (pure, tested: tests/rollover-age.test.js):
// Classic FIFO metric showing how many days old the money you spend today is.
// Walks chronological inflows (real income) and matches chronological spending
// outflows against the oldest unspent income buckets, then averages the last
// `sample` outflows (default 10). All math in integer bani (main currency).

import { addDays, daysBetween } from './dates.js';
import { countsAsSpending, signed } from './catshare.js';
import { B } from './model.js';
import { linesOf } from './splits.js';

const DEFAULT_SAMPLE = 10;
const MIN_OUTFLOWS = 3;

function isRealInflow(t) {
  if (!t || t.deleted || t.type !== 'income') return false;
  if (t.loan || t.notIncome) return false;
  return B(t) > 0;
}

function accountBook(state, accId) {
  const a = (state?.settings?.accounts || []).find((x) => x.id === accId);
  return a?.book || 'personal';
}

function computeAsOf(inflows, outflows, asOf, sample) {
  // Build FIFO buckets up to `asOf`.
  const buckets = [];
  for (const x of inflows) {
    if (x.date > asOf) break;
    buckets.push({ date: x.date, rem: x.amount });
  }
  if (!buckets.length) return null;

  let bi = 0;
  const ages = [];
  for (const o of outflows) {
    if (o.date > asOf) break;
    let need = o.amount;
    let weightedDays = 0;
    let matched = 0;
    while (need > 0 && bi < buckets.length) {
      const b = buckets[bi];
      if (b.date > o.date) break; // cannot spend income earned in the future
      const take = Math.min(need, b.rem);
      const age = Math.max(0, daysBetween(b.date, o.date));
      weightedDays += age * take;
      matched += take;
      b.rem -= take;
      need -= take;
      if (b.rem <= 0) bi++;
    }
    if (matched > 0) {
      ages.push({ date: o.date, days: weightedDays / matched, amount: matched });
    }
  }
  if (ages.length < MIN_OUTFLOWS) return null;

  const recent = ages.slice(-sample);
  const avg = recent.reduce((s, a) => s + a.days, 0) / recent.length;
  const days = Math.round(avg);
  const unspent = buckets.slice(bi).reduce((s, b) => s + b.rem, 0);
  return { days, exact: Math.round(avg * 10) / 10, sampleCount: recent.length, totalMatched: ages.length, unspent };
}

export function ageTier(days) {
  if (days == null) return 'none';
  if (days >= 60) return 'strong';
  if (days >= 30) return 'buffered';
  if (days >= 14) return 'steady';
  return 'building';
}

/**
 * Computes FIFO Age of Money as of `today` ('YYYY-MM-DD') and 30 days earlier.
 * → { days, exact, prevDays, trend, tier, headline, sampleCount, unspent }
 */
export function ageOfMoney(state, today, { sample = DEFAULT_SAMPLE, book = null } = {}) {
  const empty = { days: null, exact: null, prevDays: null, trend: null, tier: 'none', headline: 'Need a few income & spending records first', sampleCount: 0, unspent: 0 };
  if (!state || !today) return empty;

  const inflows = [];
  for (const t of state.tx || []) {
    if (!t?.date || t.date > today || !isRealInflow(t)) continue;
    if (book && accountBook(state, t.account) !== book) continue;
    inflows.push({ date: t.date, amount: B(t) });
  }
  inflows.sort((a, b) => a.date.localeCompare(b.date));
  if (!inflows.length) return empty;

  const outflows = [];
  for (const t of linesOf(state)) {
    if (!t?.date || t.date > today || !countsAsSpending(t)) continue;
    if (book && accountBook(state, t.account) !== book) continue;
    const amt = signed(t, B(t));
    if (amt <= 0) continue; // refunds don't consume FIFO buckets
    outflows.push({ date: t.date, amount: amt });
  }
  outflows.sort((a, b) => a.date.localeCompare(b.date));

  const now = computeAsOf(inflows, outflows, today, sample);
  if (!now) return empty;

  const prev = computeAsOf(inflows, outflows, addDays(today, -30), sample);
  const trend = prev ? now.days - prev.days : null;
  const tier = ageTier(now.days);
  const headline = now.days === 0
    ? 'Spending money earned today'
    : `Spending money earned ${now.days} day${now.days === 1 ? '' : 's'} ago`;

  return {
    days: now.days,
    exact: now.exact,
    prevDays: prev ? prev.days : null,
    trend,
    tier,
    headline,
    sampleCount: now.sampleCount,
    unspent: now.unspent,
  };
}

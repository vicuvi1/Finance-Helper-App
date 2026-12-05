// The story of your net worth (You over time): why it changed each month, the
// big months, how long it has grown in a row, the round numbers you passed and
// when you reach the next one. Pure and tested (tests/nwstory.test.js).
// It only reads what js/longview.js already worked out:
//   nw = netWorthHistory(...), sr = savingsRates(...) (same book and currency).
// A month's change splits in two:
//   kept   what came in minus what you spent (the savings-rate rule: no moves,
//          loans, points or reconciliation fixes)
//   other  everything else that moved the total: exchange rates, loans taken
//          or repaid, balance fixes, a starting balance, a saved snapshot.

import { addMonths } from './dates.js';

// Round numbers worth noticing (in cents): 1 000, 2 500, 5 000 … 50 000 000.
export const MILESTONES = (() => {
  const out = [];
  for (let e = 3; e <= 7; e++) for (const m of [1, 2.5, 5]) out.push(m * 10 ** e * 100);
  return out;
})();

/**
 * → { months: [{ key, total, change, kept, other, running }],
 *     year: { year, start, now, change, kept, other },
 *     best, worst (months, by change; null with under 2 months),
 *     streak (months in a row the total grew, ending now),
 *     positiveSince (key of the month the total turned positive, if it was ever below 0),
 *     passed: [{ amount, key }] (round numbers reached and still held, biggest first),
 *     pace (average kept a month, last 6 full months; null without a full month),
 *     next: { amount, months, key } | null }
 */
export function netWorthStory(nw, sr, today) {
  const flows = new Map((sr?.months || []).map((m) => [m.key, m]));
  const now = String(today).slice(0, 7);
  const months = nw.months.map((m, i) => {
    const prev = i ? nw.months[i - 1].total : nw.opening;
    const change = m.total - prev;
    const f = flows.get(m.key);
    const kept = f ? f.income - f.spending : 0;
    return { key: m.key, total: m.total, change, kept, other: change - kept, running: m.key === now };
  });

  const y = Number(now.slice(0, 4));
  const inYear = months.filter((m) => m.key.startsWith(`${y}-`));
  const before = months.filter((m) => m.key < `${y}-01`).at(-1);
  const start = before ? before.total : nw.opening;
  const last = months.at(-1);
  const year = {
    year: y,
    start,
    now: last ? last.total : start,
    change: (last ? last.total : start) - start,
    kept: inYear.reduce((a, m) => a + m.kept, 0),
  };
  year.other = year.change - year.kept;

  const ranked = months.length > 1 ? [...months].sort((a, b) => b.change - a.change) : [];
  const best = ranked.length && ranked[0].change > 0 ? ranked[0] : null;
  const worst = ranked.length && ranked.at(-1).change < 0 ? ranked.at(-1) : null;

  let streak = 0;
  for (let i = months.length - 1; i >= 0 && months[i].change > 0; i--) streak++;

  let positiveSince = null;
  if (months.some((m) => m.total < 0) && last && last.total >= 0) {
    for (let i = months.length - 1; i >= 0 && months[i].total >= 0; i--) positiveSince = months[i].key;
  }

  // A round number counts from the last time the total went from below it to at or above it.
  const passed = [];
  for (const amount of MILESTONES) {
    if (!last || last.total < amount) break;
    let key = null;
    let below = nw.opening < amount;
    for (const m of months) {
      if (m.total >= amount && below) key = m.key;
      below = m.total < amount;
    }
    if (key) passed.push({ amount, key });
  }
  passed.reverse();

  const full = months.filter((m) => !m.running).slice(-6);
  const pace = full.length ? Math.round(full.reduce((a, m) => a + m.kept, 0) / full.length) : null;
  let next = null;
  const target = last ? MILESTONES.find((a) => a > last.total) : null;
  if (target && pace > 0) {
    const n = Math.max(1, Math.ceil((target - last.total) / pace));
    next = { amount: target, months: n, key: addMonths(now, n) };
  } else if (target) next = { amount: target, months: null, key: null };

  return { months, year, best, worst, streak, positiveSince, passed, pace, next };
}

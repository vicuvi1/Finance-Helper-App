// The plan against what happened, goals on your way, and this period against the one
// before. Pure and tested (tests/planreal.test.js).
//   planVsActual   every finished month that has a remembered forecast (js/monthcheck.js):
//                  what the plan said, what happened, the difference, and how often it held
//   goalsOnLine    each open goal: how far, when you reach it at your pace, what its date needs
//   paceCompare    spending added up day by day, this period and the one before it
// Money in bani, main currency. Dates 'YYYY-MM-DD', months 'YYYY-MM'.

import { B, goalStatus, previousRange } from './model.js';
import { forecastLog, checkMonth } from './monthcheck.js';
import { countsAsSpending, signed } from './catshare.js';
import { addDays, daysBetween, monthKey } from './dates.js';

/**
 * → { rows: [{ month, partial, planned, actual, diff, tone, words }] (latest first),
 *     count, held (months that ended on or above the plan, or within 1%), spendMiss, incomeMiss
 *     (the usual actual − planned over those months; + = more than planned), endMiss } | null
 * `f` formats bani for the sentences.
 */
export function planVsActual(state, today, { months = 12, f = null } = {}) {
  const key = monthKey(today);
  const keys = forecastLog(state).map((x) => x.month).filter((m) => m < key).sort().slice(-months);
  const rows = keys.map((m) => checkMonth(state, m, f)).filter(Boolean).reverse();
  if (!rows.length) return null;
  const avg = (pick) => Math.round(rows.reduce((a, r) => a + pick(r), 0) / rows.length / 100) * 100;
  return {
    rows,
    count: rows.length,
    held: rows.filter((r) => r.tone === 'good').length,
    spendMiss: avg((r) => r.diff.spent),
    incomeMiss: avg((r) => r.diff.income),
    endMiss: avg((r) => r.diff.end),
  };
}

/**
 * Your open goals, nearest first: [{ id, name, emoji, target, current, remaining, ratio,
 *   pace (a month, null unknown), eta ('YYYY-MM' at your pace, null unknown), months (until eta),
 *   deadline ('YYYY-MM' | null), perMonth (what the deadline needs a month), onTrack (true/false/null) }]
 */
export function goalsOnLine(state, today) {
  const list = (state.goals || []).filter((g) => g && !g.doneAt && !g.archived && g.target > 0);
  const rows = list.map((g) => {
    const st = goalStatus(state, today, g);
    return {
      id: g.id, name: g.name, emoji: g.emoji || '🎯', target: st.target, current: st.current, remaining: st.remaining, ratio: st.ratio,
      pace: st.pace, eta: st.remaining === 0 ? monthKey(today) : st.eta, months: st.monthsLeft,
      deadline: g.deadline ? monthKey(g.deadline) : null, perMonth: st.perMonth, onTrack: st.onTrack,
    };
  });
  return rows.sort((a, b) => (a.months ?? 1e9) - (b.months ?? 1e9) || b.ratio - a.ratio);
}

/**
 * Spending added up day by day over [from, to] and over the period just before it (the same
 * number of days). → { days, upTo (days of this period that have passed, 1..days),
 *   now: [cumulative per day, upTo long], before: [cumulative per day, days long],
 *   spent, sameDay (the earlier period by the same day), diff (spent − sameDay), prevTotal,
 *   prev: { from, to } } | null (nothing in either period)
 */
export function paceCompare(state, from, to, today) {
  const days = daysBetween(from, to) + 1;
  if (!(days >= 2)) return null;
  const prev = previousRange(from, to);
  const by = new Map();
  for (const t of state.tx || []) {
    if (!countsAsSpending(t) || t.date < prev.from || t.date > to) continue;
    by.set(t.date, (by.get(t.date) || 0) + signed(t, B(t)));
  }
  const run = (start, n) => { let sum = 0; return Array.from({ length: n }, (_, i) => (sum += by.get(addDays(start, i)) || 0)); };
  const upTo = Math.max(1, Math.min(days, today < from ? 1 : daysBetween(from, today < to ? today : to) + 1));
  const now = run(from, upTo);
  const before = run(prev.from, days);
  if (!now.at(-1) && !before.at(-1)) return null;
  return { days, upTo, now, before, spent: now.at(-1), sameDay: before[upTo - 1], diff: now.at(-1) - before[upTo - 1], prevTotal: before.at(-1), prev };
}

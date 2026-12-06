// Home's "Where you're heading" strip and the Safe to spend income hint. Pure and tested
// (tests/homeheading.test.js). It does no money math of its own: the numbers come from the
// same calls Plan → This year makes (future.js longCompare / milestones / goalProgress,
// yearplan.js longView for the freedom number), so Home and This year never disagree.

import { longCompare, milestones, inWords, cleanGoal, goalProgress } from './future.js';
import { longView } from './yearplan.js';

/**
 * Three tiles: the next round number and when you get there, the money goal, the freedom number.
 * → { known, now, perMonth,
 *     milestone: { amount, months, key, words, short } | null   (months/key null = not within 10 years),
 *     goal: { amount, date, years?, status, months, reach, perMonth } | null   (null = no goal set),
 *     freedom: { months, target, reach } | null   (null = no spending logged yet) }
 */
export function headingTiles(state, today) {
  const c = longCompare(state, today, [], { years: 1 });
  const known = !!(c.pace.months || c.pace.partial);
  const pts = c.far.points;
  // The same call as This year's chart (1 year span): steps sized to the next 12 months' climb.
  const ms = known ? milestones(pts, { perMonth: c.pace.kept, upTo: Math.max(...c.base.points.map((p) => p.value)) }) : [];
  const next = ms[0] || null;
  const milestone = next ? {
    amount: next.amount, months: next.months, key: next.key,
    words: inWords(next.months), short: inWords(next.months, { short: true }),
  } : null;
  const g = cleanGoal(state.settings?.wealthGoal);
  const gp = g ? goalProgress(pts, g) : null;
  const goal = g && gp ? { ...g, ...gp } : null;
  const fr = longView(state, today).freedom;
  const freedom = fr.monthly > 0 && fr.months != null ? { months: fr.months, target: fr.target, reach: fr.reach } : null;
  return { known, now: pts[0]?.value ?? 0, perMonth: c.pace.kept, milestone, goal, freedom };
}

/** Ahead/behind of the goal in a few words: "ahead by 3 months", "on track", "behind by 1 yr 2 mo". */
export function goalWords(goal) {
  if (!goal) return null;
  const span = (m) => inWords(m, { short: true }).replace(/^in /, '');
  if (goal.status === 'done') return 'already there';
  if (goal.status === 'on') return 'on track';
  if (goal.status === 'ahead') return `ahead by ${span(goal.months)}`;
  if (goal.status === 'behind') return `behind by ${span(goal.months)}`;
  return 'not within 10 years at your pace';
}

/**
 * Why Safe to spend is low, when the reason is the income: no repeating income is set up (or none
 * in the next 45 days), so the payday falls back to the 1st and the money is stretched to it.
 * `sf`: safeToSpend()'s result. Only when Safe to spend is 0, over or below a quarter of the share.
 * → { kind: 'no-rule' | 'none-soon', text } | null
 */
export function incomeHint(state, sf) {
  if (!sf || sf.paydayFrom) return null; // a salary day or a repeating income sets the payday
  const low = sf.pool <= 0 || sf.leftToday < 0 || sf.leftToday < sf.perDay / 4;
  if (!low) return null;
  const rules = (state.recurring || []).filter((r) => !r.paused && r.every !== 'once' && r.type === 'income');
  return rules.length
    ? { kind: 'none-soon', text: 'No income is expected in the next 45 days, so Safe to spend stretches your money to the 1st.' }
    : { kind: 'no-rule', text: 'Your income days are not set up, so Safe to spend stretches your money to the 1st.' };
}

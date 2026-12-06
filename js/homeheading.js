// Home's "Where you're heading" strip and the Safe to spend income hint. Pure and tested
// (tests/homeheading.test.js). It does no money math of its own: the numbers come from the
// same calls Plan → This year makes (future.js longCompare / milestones / goalProgress,
// yearplan.js longView for the freedom number), so Home and This year never disagree.

import { longCompare, milestones, inWords, cleanGoal, goalProgress, nextMilestone } from './future.js';
import { longView } from './yearplan.js';
import { knownRates } from './model.js';
import { convert } from './fx.js';
import { dueItems, upcomingItems } from './recurring.js';
import { invoiceStatus, invoiceTotal } from './invoices.js';
import { addDays, daysBetween, dowIndex } from './dates.js';

/**
 * Three tiles: the next round number and when you get there, the money goal, the freedom number.
 * → { known, now, perMonth,
 *     milestone: { amount, months, key, words, short, step, from, progress } | null
 *                (months/key null = not within 10 years; progress 0..1 from the last round number passed),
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
  const step = ms.length > 1 ? ms[1].amount - ms[0].amount : 0;
  const milestone = next ? {
    amount: next.amount, months: next.months, key: next.key,
    words: inWords(next.months), short: inWords(next.months, { short: true }),
    step, from: next.amount - step, progress: milestoneProgress(pts[0]?.value ?? 0, next.amount, step),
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

/**
 * How far along from the last round number passed to the next one, 0..1 (the thin bar on the
 * milestone tile). `step` is the distance between round numbers (milestones() spaces them evenly).
 */
export function milestoneProgress(now, amount, step) {
  if (!(step > 0) || !Number.isFinite(now) || !Number.isFinite(amount)) return 0;
  const p = (now - (amount - step)) / step;
  return Math.max(0, Math.min(1, Math.round(p * 1000) / 1000));
}

/**
 * The heading in one line, for the bot's /today and the Android widget:
 * "🎯 Next: 500k MDL in about 4 months". `fmt(cents)` formats the amount.
 * Null when there is no pace yet or the next round number is more than 10 years away.
 */
export function headingLine(state, today, fmt) {
  if (!state || state._sealed || !state.tx?.length) return null;
  let m;
  try { m = nextMilestone(state, today); } catch { return null; }
  if (!m) return null;
  const w = inWords(m.months);
  return `🎯 Next: ${fmt(m.amount)} ${w === 'this month' ? 'this month' : w.replace(/^in /, 'in about ')}`;
}

/**
 * The next 7 days for Home: bills and income from Plan (late ones first) and client invoices
 * that are due (sent, due within the days) or late, with totals in the main currency.
 * → { rows: [{ kind: 'bill'|'income'|'move'|'invoice', date, late, amount, currency, base, name, rule?, invoice? }],
 *     bills, income, invoices }   (totals in bani of the main currency; an unknown rate counts 0)
 */
export function weekAhead(state, today, days = 7) {
  const base = state.settings.currency;
  const rates = knownRates(state);
  const toBase = (c, cur) => (cur === base ? c : convert(c, cur, base, rates) ?? 0);
  const end = addDays(today, days);
  const rows = [];
  const rule = (x, late) => {
    const cur = x.rule.currency || base;
    const kind = x.rule.type === 'income' ? 'income' : x.rule.type === 'transfer' ? 'move' : 'bill';
    rows.push({ kind, date: x.date, late, amount: x.rule.amount, currency: cur, base: toBase(x.rule.amount, cur), name: x.rule.note || '', rule: x.rule });
  };
  for (const x of dueItems(state, today)) rule(x, true);
  for (const x of upcomingItems(state, today, days)) rule(x, false);
  for (const inv of state.invoices || []) {
    const st = invoiceStatus(inv, today);
    if (st !== 'sent' && st !== 'overdue') continue;
    if (st === 'sent' && !(inv.due && inv.due <= end)) continue;
    const amount = invoiceTotal(inv);
    if (!(amount > 0)) continue;
    const cur = inv.currency || base;
    const who = (state.people || []).find((p) => p.id === inv.client)?.name || '';
    rows.push({ kind: 'invoice', date: inv.due || today, late: st === 'overdue', amount, currency: cur, base: toBase(amount, cur), name: who || inv.number || 'Invoice', invoice: inv });
  }
  rows.sort((a, b) => (Number(b.late) - Number(a.late)) || a.date.localeCompare(b.date));
  const sum = (k) => rows.filter((r) => r.kind === k).reduce((a, r) => a + r.base, 0);
  return { rows, bills: sum('bill'), income: sum('income'), invoices: sum('invoice') };
}

// ---------- What changed since last week (device-only meta.homeHeadingLog) ----------

/** The Monday of the week `iso` is in. */
export const weekStart = (iso) => addDays(iso, -dowIndex(iso));

/** Months ahead of the goal as one signed number: ahead +, behind −, on track 0; null otherwise. */
const aheadOf = (g) => (!g ? null : g.status === 'ahead' ? g.months : g.status === 'behind' ? -g.months : g.status === 'on' ? 0 : null);

/** The numbers worth comparing week to week, from headingTiles(). → { week, now, ahead, freedom } | null */
export function headingSnap(h, today) {
  if (!h?.known) return null;
  return { week: weekStart(today), now: h.now, ahead: aheadOf(h.goal), freedom: h.freedom ? Math.round(h.freedom.months * 10) / 10 : null };
}

/** The log with this week's snapshot added once (the week's first one stays), newest `keep` weeks. */
export function logHeading(log, snap, keep = 8) {
  const list = Array.isArray(log) ? log.filter((x) => x && typeof x.week === 'string') : [];
  if (!snap || list.some((x) => x.week === snap.week)) return list;
  return [...list, snap].sort((a, b) => a.week.localeCompare(b.week)).slice(-keep);
}

/**
 * What moved since an earlier week's snapshot (the newest one before this week, at most
 * 3 weeks old). → { days, now, ahead, freedom } (each a signed change, or null) | null
 */
export function sinceLastWeek(log, h, today) {
  const snap = headingSnap(h, today);
  if (!snap) return null;
  const prev = (Array.isArray(log) ? log : [])
    .filter((x) => x && typeof x.week === 'string' && x.week < snap.week && daysBetween(x.week, snap.week) <= 21)
    .sort((a, b) => b.week.localeCompare(a.week))[0];
  if (!prev) return null;
  const d = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? a - b : null);
  const fr = d(snap.freedom, prev.freedom);
  return { days: daysBetween(prev.week, snap.week), now: d(snap.now, prev.now), ahead: d(snap.ahead, prev.ahead), freedom: fr == null ? null : Math.round(fr * 10) / 10 };
}

/**
 * A change in a few words for a tile, or null when nothing moved.
 * kind 'now' (money; `fmt` formats it), 'ahead' (months ahead of the goal), 'freedom' (months).
 */
export function changeWords(kind, delta, fmt = String) {
  if (delta == null || !Number.isFinite(delta) || delta === 0) return null;
  const when = 'since last week';
  const sign = delta > 0 ? '+' : '−';
  const n = Math.abs(delta);
  if (kind === 'now') return `${sign}${fmt(n)} ${when}`;
  if (kind === 'ahead') {
    const m = `${n} month${n === 1 ? '' : 's'}`;
    return delta > 0 ? `+${m} ahead ${when}` : `${m} back ${when}`;
  }
  if (kind === 'freedom') return `${sign}${String(n).replace('.', ',')} month${n === 1 ? '' : 's'} ${when}`;
  return null;
}

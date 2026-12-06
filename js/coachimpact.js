// "Before → after" for a coach proposal (pure, tested: tests/coachimpact.test.js).
//
// impactOf(state, proposal, today, applyFn) copies the state, applies the proposal
// to the copy with the SAME function Accept uses (js/ai.js applyProposal, passed in so
// this file doesn't import ai.js), and compares what the owner cares about:
//   safe   Safe to spend today, a day (js/safespend.js)
//   low    the lowest point of spending money in the next 90 days, and its day (js/timeline.js)
//   in12   all your money in 12 months, with your life events (js/future.js futureLine)
//   goal   when the main goal is reached (settings.wealthGoal on the line, else the main goal)
//   free   Free to plan with (js/layers.js moneyLayers)
// The real state is never touched. The AI does no math here: every number is the app's.
// Also used by the coach's runner to check its own proposals (self-check).

import { safeToSpend } from './safespend.js';
import { timeline } from './timeline.js';
import { moneyLayers } from './layers.js';
import { futureLine, cleanGoal, goalProgress } from './future.js';
import { lifeEvents, toScenario } from './lifeevents.js';
import * as M from './model.js';
import { addMonths, monthKey, monthsBetween } from './dates.js';

export const LOW_DAYS = 90;
const MIN_MONEY = 100; // smaller changes than 1 lei don't count as a change

const copyOf = (state) => {
  try { return structuredClone(state); } catch { return JSON.parse(JSON.stringify(state)); }
};
const safely = (f, fallback = null) => { try { return f(); } catch { return fallback; } };

/** When the main goal is reached on the 12-month line: { name, key ('YYYY-MM') | null, done } or null. */
export function goalWhen(state, today, line) {
  const wg = cleanGoal(state.settings?.wealthGoal);
  const now = monthKey(today);
  const reachBy = (gap) => {
    if (gap <= 0) return now;
    const hit = line.points.find((p) => p.value - line.start >= gap);
    if (hit) return hit.key;
    return line.perMonth > 0 ? addMonths(now, Math.ceil(gap / line.perMonth)) : null;
  };
  if (wg) {
    const gp = goalProgress(line.points, wg);
    if (gp?.status === 'done') return { name: 'Money goal', key: now, done: true };
    return { name: 'Money goal', key: gp?.reach || reachBy(wg.amount - line.start), done: false };
  }
  const g = safely(() => M.mainGoal(state));
  if (!g || !(g.target > 0) || g.doneAt || g.archived) return null;
  const st = safely(() => M.goalStatus(state, today, g));
  if (!st) return null;
  return { name: g.name || 'Your goal', key: reachBy(st.remaining), done: st.remaining <= 0 };
}

/** The five numbers for one state. */
export function snapshot(state, today) {
  const safe = safely(() => safeToSpend(state, today).perDay, null);
  const t90 = safely(() => timeline(state, today, { days: LOW_DAYS }));
  const line = safely(() => futureLine(state, today, toScenario(lifeEvents(state), today)));
  return {
    safe,
    low: t90 ? { value: t90.low.value, date: t90.low.date } : null,
    in12: line ? line.end : null,
    goal: line ? safely(() => goalWhen(state, today, line)) : null,
    free: safely(() => moneyLayers(state, today).free, null),
  };
}

const moneyRow = (id, label, b, a, extra = {}) => (b == null || a == null || Math.abs(a - b) < MIN_MONEY ? null
  : { id, label, before: b, after: a, delta: a - b, good: a > b, ...extra });

/** What changed between two snapshots, in the order shown. Unchanged numbers are left out. */
export function compareSnapshots(b, a) {
  const rows = [
    moneyRow('safe', 'Safe to spend', b.safe, a.safe),
    moneyRow('low', 'Lowest point', b.low?.value, a.low?.value, { date: a.low?.date, dateBefore: b.low?.date }),
    moneyRow('in12', 'In 12 months', b.in12, a.in12),
  ];
  const gb = b.goal;
  const ga = a.goal;
  if (ga && (!gb || gb.key !== ga.key)) {
    if (gb?.key && ga.key) {
      const sooner = monthsBetween(ga.key, gb.key); // > 0: reached earlier
      if (sooner) rows.push({ id: 'goal', label: ga.name, before: gb.key, after: ga.key, months: sooner, good: sooner > 0 });
    } else rows.push({ id: 'goal', label: ga.name, before: gb?.key || null, after: ga.key || null, months: null, good: !!ga.key });
  }
  rows.push(moneyRow('free', 'Free to plan with', b.free, a.free));
  return rows.filter(Boolean);
}

/**
 * Before → after for one proposal. `p` is a proposal entry ({ proposal }) or the cleaned
 * proposal itself; `applyFn(copy, proposal)` changes the copy (ai.js applyProposal).
 * `before` lets a caller reuse the snapshot of the unchanged state.
 * → { ok, before, after, rows, changed } | { ok: false, error, before }
 */
export function impactOf(state, p, today, applyFn, { before = null } = {}) {
  const prop = p?.proposal || p;
  const b = before || snapshot(state, today);
  if (!prop || typeof applyFn !== 'function') return { ok: false, error: 'nothing to apply', before: b };
  const copy = copyOf(state);
  try { applyFn(copy, prop); } catch (e) { return { ok: false, error: String(e?.message || e), before: b }; }
  const a = snapshot(copy, today);
  const rows = compareSnapshots(b, a);
  return { ok: true, before: b, after: a, rows, changed: rows.length > 0 };
}

/** "8.2k", "−12k", "450": short money for chips (bani in, whole units out). */
export function shortMoney(bani) {
  const v = Math.round((bani || 0) / 100);
  const sign = v < 0 ? '−' : '';
  const a = Math.abs(v);
  if (a >= 1e6) return `${sign}${Math.round(a / 1e5) / 10}M`;
  if (a >= 1e4) return `${sign}${Math.round(a / 1e3)}k`;
  if (a >= 1e3) return `${sign}${Math.round(a / 100) / 10}k`;
  return `${sign}${a}`;
}
// A day's money stays exact: "1 715 → 1 640/day".
const whole = (bani) => { const v = Math.round((bani || 0) / 100); return `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en').replace(/,/g, ' ')}`; };
const signed = (bani) => `${bani > 0 ? '+' : ''}${shortMoney(bani)}`;
const monthShort = (key) => {
  const [y, m] = String(key).split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] || ''} ${y}`;
};
const dayShort = (iso) => `${Number(iso.slice(8, 10))} ${monthShort(iso.slice(0, 7)).split(' ')[0]}`;

/**
 * Chips for the proposal card: [{ id, text, good }].
 * "Safe to spend 0 → 412/day", "lowest point +8k (3 Feb)", "in 12 months −30k", "goal 2 months sooner".
 */
export function impactParts(rows, { hidden = false } = {}) {
  return (rows || []).map((r) => {
    // Amounts hidden (privacy): which way it moves, no figures.
    if (hidden && r.id !== 'goal') return { id: r.id, good: r.good, text: `${{ safe: 'Safe to spend', low: 'lowest point', in12: 'in 12 months', free: 'free to plan with' }[r.id]} ${r.delta > 0 ? '↑' : '↓'}` };
    if (r.id === 'safe') return { id: r.id, good: r.good, text: `Safe to spend ${whole(r.before)} → ${whole(r.after)}/day` };
    if (r.id === 'low') return { id: r.id, good: r.good, text: `lowest point ${signed(r.delta)}${r.date ? ` (${dayShort(r.date)})` : ''}` };
    if (r.id === 'in12') return { id: r.id, good: r.good, text: `in 12 months ${signed(r.delta)}` };
    if (r.id === 'free') return { id: r.id, good: r.good, text: `free to plan with ${signed(r.delta)}` };
    if (r.id === 'goal') {
      const name = r.label === 'Money goal' ? 'money goal' : 'goal';
      if (r.months == null) return { id: r.id, good: r.good, text: r.after ? `${name} by ${monthShort(r.after)}` : `${name}: out of reach` };
      const n = Math.abs(r.months);
      return { id: r.id, good: r.good, text: `${name} ${n} month${n === 1 ? '' : 's'} ${r.months > 0 ? 'sooner' : 'later'}` };
    }
    return null;
  }).filter(Boolean);
}

/** One line: "Safe to spend 0 → 412/day · lowest point +8k · goal 2 months sooner" ('' when nothing changes). */
export const impactText = (rows, opt) => impactParts(rows, opt).map((x) => x.text).join(' · ');

/** A small cache for the screen: the same proposal on the same data is worked out once. */
export function impactCache(limit = 60) {
  const map = new Map();
  return (key, make) => {
    if (map.has(key)) return map.get(key);
    const v = make();
    if (map.size >= limit) map.delete(map.keys().next().value);
    map.set(key, v);
    return v;
  };
}

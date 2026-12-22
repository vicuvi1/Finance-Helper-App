// Saved plans: named "what if" plans you keep, each a list of dated steps ("From March:
// rent +2 000 a month", "June: a car, 120 000 once", "From September: salary +15%"), drawn
// side by side with the line as it is now. Pure and tested (tests/plans.test.js); the screen
// is js/screens/plans.js (Plan → This year).
//
//   settings.savedPlans = [{ id, name, on, steps: [step], updatedAt }]   (at most MAX_PLANS)
//     on    drawn on the chart and counted in the comparison
//     step  the same shape as a life event (js/lifeevents.js cleanEvent):
//           { id, kind, name, on, from: 'YYYY-MM', monthly, oneOff, oneOffMonth }
//           monthly  bani a month from `from` on: + more money, − less
//           oneOff   bani once in `oneOffMonth`: + a cost, − money that comes in
//   Synced item by item (js/settingstamp.js BY_ID): a plan changed on the phone and another on
//   the desktop both survive.
//
// The numbers come from the one forecast: a plan's steps become a scenario for js/future.js
// (lifeevents.toScenario, exact within the next 12 months), and steps that start later than
// that are added month by month to the longer lines (3 and 10 years), so nothing is left out.
// Nothing here changes a record. Money in bani, main currency. Months 'YYYY-MM'.

import { cleanEvent, toScenario, offsets } from './lifeevents.js';
import { longCompare, SPANS } from './future.js';
import { addMonths, monthKey } from './dates.js';

export const MAX_PLANS = 4;
export const MAX_STEPS = 12;

const txt = (v, fallback) => String(v || '').trim().slice(0, 40) || fallback;

/** One plan, tidied. */
export function cleanPlan(p = {}, today) {
  const steps = (Array.isArray(p.steps) ? p.steps : []).filter((s) => s && typeof s.id === 'string' && s.id)
    .slice(0, MAX_STEPS).map((s) => { const { updatedAt: _u, ...e } = cleanEvent(s, today); return e; });
  return { id: String(p.id || ''), name: txt(p.name, 'My plan'), on: p.on !== false, steps, updatedAt: Number(p.updatedAt) || 0 };
}

export const savedPlans = (state) => (Array.isArray(state?.settings?.savedPlans) ? state.settings.savedPlans : [])
  .filter((p) => p && typeof p.id === 'string' && p.id);

const write = (state, list, now) => { state.settings.savedPlans = list; state.settings.updatedAt = now; };

/** A new plan (null when there are already MAX_PLANS). `steps` need their own ids. */
export function addPlan(state, fields, { id, now = Date.now(), today }) {
  const list = savedPlans(state);
  if (list.length >= MAX_PLANS) return null;
  const p = { ...cleanPlan({ ...fields, id }, today), updatedAt: now };
  write(state, [...list, p], now);
  return p;
}

/** Changes a plan's name, `on` or steps. */
export function updatePlan(state, id, patch, { now = Date.now(), today }) {
  const list = savedPlans(state);
  const i = list.findIndex((p) => p.id === id);
  if (i < 0) return null;
  const p = { ...cleanPlan({ ...list[i], ...patch, id }, today), updatedAt: now };
  write(state, list.map((x, j) => (j === i ? p : x)), now);
  return p;
}

export function removePlan(state, id, { now = Date.now() } = {}) {
  const list = savedPlans(state);
  const gone = list.find((p) => p.id === id) || null;
  if (gone) write(state, list.filter((p) => p.id !== id), now);
  return gone;
}

/** A copy with a new name and new ids (`newId()` gives one). */
export function duplicatePlan(state, id, { newId, now = Date.now(), today }) {
  const src = savedPlans(state).find((p) => p.id === id);
  if (!src) return null;
  return addPlan(state, { name: `${src.name} (copy)`.slice(0, 40), on: true, steps: src.steps.map((s) => ({ ...s, id: newId() })) }, { id: newId(), now, today });
}

const withSteps = (state, planId, fn, opts) => {
  const p = savedPlans(state).find((x) => x.id === planId);
  if (!p) return null;
  const steps = fn(Array.isArray(p.steps) ? p.steps : []);
  return steps ? updatePlan(state, planId, { steps }, opts) : null;
};

/** Adds a step to a plan (null when the plan is full). */
export const addStep = (state, planId, fields, { id, ...opts }) => withSteps(state, planId, (steps) => (steps.length >= MAX_STEPS ? null : [...steps, { ...fields, id }]), opts);
export const updateStep = (state, planId, stepId, patch, opts) => withSteps(state, planId, (steps) => (steps.some((s) => s.id === stepId) ? steps.map((s) => (s.id === stepId ? { ...s, ...patch, id: stepId } : s)) : null), opts);
export const removeStep = (state, planId, stepId, opts) => withSteps(state, planId, (steps) => (steps.some((s) => s.id === stepId) ? steps.filter((s) => s.id !== stepId) : null), opts);
export const toggleStep = (state, planId, stepId, opts) => withSteps(state, planId, (steps) => (steps.some((s) => s.id === stepId) ? steps.map((s) => (s.id === stepId ? { ...s, on: s.on === false } : s)) : null), opts);

/** A plan's steps in the order they happen (the earlier of the monthly start and the one-off). */
export function stepsInOrder(plan) {
  const when = (s) => (s.monthly && s.oneOff ? (s.from < s.oneOffMonth ? s.from : s.oneOffMonth) : s.monthly ? s.from : s.oneOffMonth);
  return [...(plan?.steps || [])].sort((a, b) => when(a).localeCompare(when(b)));
}

/** What a plan changes a month once every step that is on has started, and its one-offs added up (costs +). */
export function planTotals(plan) {
  const on = (plan?.steps || []).filter((s) => s.on !== false);
  return { monthly: on.reduce((a, s) => a + (s.monthly || 0), 0), oneOff: on.reduce((a, s) => a + (s.oneOff || 0), 0), steps: on.length };
}

const lowestOf = (points) => points.reduce((lo, p) => (p.value < lo.value ? p : lo), points[0]);

export const PLAN_SPANS = [1, 3, 5, 10];

/**
 * The line as now and one line per plan, over `years` (1, 3, 5 or 10).
 * → { years, pace, base: { points, end, lowest: { key, value }, belowZero },
 *     rows: [{ id, name, on, points, end, vsBase, lowest, belowZero, monthly, oneOff, steps,
 *              after (steps starting after this view), exact, breakEven }] }
 * Every plan gets its numbers (so the table can show a plan that is switched off); the
 * screen draws only the ones that are on.
 */
export function comparePlans(state, today, { years = 1 } = {}) {
  const y = PLAN_SPANS.includes(years) ? years : 1;
  const longY = SPANS.includes(y) ? y : 10;
  const trim = (pts) => pts.slice(0, y * 12 + 1);
  const none = longCompare(state, today, [], { years: longY });
  const shape = (pts) => ({ points: pts, end: pts.at(-1).value, lowest: (({ key, value }) => ({ key, value }))(lowestOf(pts)), belowZero: pts.find((p) => p.value < 0)?.key || null });
  const base = shape(trim(none.base.points).map((p) => ({ key: p.key, value: p.value, low: p.low, high: p.high })));
  const n = base.points.length - 1; // months in view
  const rows = savedPlans(state).map((raw) => {
    const plan = cleanPlan(raw, today);
    const sc = toScenario(plan.steps, today);
    const line = longCompare(state, today, [{ ...sc, name: plan.name }], { years: longY }).scenarios[0];
    // Steps that start after month 12, or end at/after month 12 via `until`: exact adjustment month by month.
    const add = Array(n + 1).fill(0);
    let after = 0;
    for (const s of plan.steps) {
      if (s.on === false) continue;
      const o = offsets(s, today);
      let late = false;
      if (s.monthly) {
        if (o.from > 12) {
          if (o.from > n) late = true;
          const stop = o.until != null ? Math.min(n, o.until) : n;
          for (let i = o.from; i <= n; i++) {
            const active = Math.min(i, stop) - o.from + 1;
            if (active > 0) add[i] += s.monthly * active;
          }
        } else if (o.until != null && o.until >= 12) {
          // toScenario kept this monthly step active at month 12, so longCompare extended it past o.until.
          for (let i = o.until + 1; i <= n; i++) add[i] -= s.monthly * (i - o.until);
        }
      }
      if (s.oneOff && o.oneOff != null && o.oneOff > 12) { if (o.oneOff > n) late = true; for (let i = o.oneOff; i <= n; i++) add[i] -= s.oneOff; }
      if (late) after += 1;
    }
    const pts = trim(line.points).map((p, i) => ({ key: p.key, value: p.value + add[i] }));
    const t = planTotals(plan);
    // Break-even month: if the plan dips below base (e.g. upfront cost) and later overtakes base, when?
    let dipped = false;
    let breakEven = null;
    for (let i = 1; i <= n; i++) {
      const d = pts[i].value - base.points[i].value;
      if (d < 0) dipped = true;
      else if (dipped && d >= 0) { breakEven = pts[i].key; break; }
    }
    return { id: plan.id, name: plan.name, on: plan.on, ...shape(pts), vsBase: pts.at(-1).value - base.end, monthly: t.monthly, oneOff: t.oneOff, steps: t.steps, after, exact: sc.exact, breakEven };
  });
  return { years: y, pace: none.pace, base, rows };
}

/**
 * Side-by-side matrix snapshots for comparing Base vs Active Plans across key checkpoints
 * (e.g. 6M, 1Y, 3Y, 5Y, 10Y inside the chosen span) + optional wealth goal reach month per plan.
 */
export function comparePlansMatrix(state, today, { years = 1, goalAmount = 0 } = {}) {
  const c = comparePlans(state, today, { years });
  const n = c.base.points.length - 1;
  const picks = c.years === 1 ? [3, 6, 9, 12] : c.years === 3 ? [12, 24, 36] : c.years === 5 ? [12, 24, 36, 60] : [12, 36, 60, 120];
  const checkpoints = picks.filter((m) => m <= n).map((m) => ({
    idx: m,
    key: c.base.points[m].key,
    label: m < 12 ? `${m}M` : `${m / 12}Y`,
    base: c.base.points[m].value,
    plans: c.rows.map((r) => ({ id: r.id, value: r.points[m].value, diff: r.points[m].value - c.base.points[m].value })),
  }));
  const goalReach = (pts) => (goalAmount > 0 ? (pts.find((p) => p.value >= goalAmount)?.key || null) : null);
  return {
    ...c,
    checkpoints,
    baseGoalReach: goalReach(c.base.points),
    rows: c.rows.map((r) => ({ ...r, goalReach: goalReach(r.points) })),
  };
}

/**
 * A quick plan of the old kind (js/future.js scenario: { name, income, spend, from, oneOff:
 * [{ month, amount, label }] }, months counted from now) as a saved plan's fields:
 * { name, on, steps } with dated steps. `newId()` gives each step its id.
 */
export function fromScenario(sc, today, newId) {
  const cur = monthKey(today);
  const steps = [];
  const monthly = (Number(sc?.income) || 0) - (Number(sc?.spend) || 0);
  const from = addMonths(cur, Math.max(1, Math.round(Number(sc?.from) || 1)));
  if (monthly) steps.push({ id: newId(), kind: monthly > 0 ? 'raise' : 'custom', name: monthly > 0 ? 'More a month' : 'Costs a month', on: true, from, monthly, oneOff: 0, oneOffMonth: from });
  for (const o of Array.isArray(sc?.oneOff) ? sc.oneOff : []) {
    const amount = Math.round(Number(o?.amount) || 0);
    if (!amount) continue;
    const m = addMonths(cur, Math.max(0, Math.round(Number(o.month) || 1)));
    steps.push({ id: newId(), kind: 'buy', name: String(o.label || '').trim().slice(0, 40) || 'One-off', on: true, from: m, monthly: 0, oneOff: amount, oneOffMonth: m });
  }
  return { name: String(sc?.name || '').trim().slice(0, 40) || 'My plan', on: true, steps };
}

/**
 * The quick plans this device kept before saved plans (meta.scenarios) become saved plans,
 * once: → how many were moved. The old list is emptied either way.
 */
export function adoptOldPlans(state, today, { newId, now = Date.now() }) {
  const old = Array.isArray(state?.meta?.scenarios) ? state.meta.scenarios : [];
  if (!old.length) return 0;
  let n = 0;
  for (const sc of old) {
    const f = fromScenario(sc, today, newId);
    if (f.steps.length && addPlan(state, f, { id: newId(), now, today })) n += 1;
  }
  state.meta.scenarios = [];
  return n;
}

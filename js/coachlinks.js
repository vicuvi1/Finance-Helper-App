// The coach and the rest of the app (pure, tested: tests/coachlinks.test.js).
//   - SHOW tools that point into the app: `highlight` (a "Show me" button that opens a screen
//     and makes the records / the rule / the account glow), `compare` (2-3 options side by side,
//     drawn by the app from the forecast) and `plan_line` ("Show on my plan": the idea becomes a
//     plan line on Plan → This year, meta.scenarios, this device's own).
//   - scenarioFrom / affordScenario: the AI's words → the scenario format js/future.js reads.
//   - compareOptions: cost, lowest point, money in 12 months and how much later the main goal
//     is reached, per option, with the best one marked (js/future.js compareScenarios).
//   - pointQuestion: "Ask the coach about this" (right-click / long-press) → the question and
//     the context note for the coach.
//   - the Money notebook (#notebook): answers and cards you keep; cards are stored as their
//     spec, so they are drawn again with today's numbers.
// The AI never writes data here: a plan line is a "what if" on this device, never a record.

import * as M from './model.js';
import { compareScenarios } from './future.js';
import { weeksLater } from './afford.js';
import { floorOf } from './moneycal.js';
import { monthKey, monthsBetween } from './dates.js';

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
const bani = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) : 0; };

// ---------- The tools (added at the end of js/ai.js TOOLS) ----------

const S = (description, extra = {}) => ({ type: 'string', description, ...extra });
const N = (description) => ({ type: 'number', description });
const SCENARIO = {
  type: 'object',
  properties: {
    name: S('Short name, e.g. "Trip to Italy"'),
    monthly_income: N('Change in income a month: + more, − less (main currency)'),
    monthly_spend: N('Change in spending a month: + more, − less (main currency)'),
    from: S('YYYY-MM the monthly change starts (default next month)'),
    one_off: N('A one-time cost (main currency), e.g. the trip or the car'),
    one_off_month: S('YYYY-MM of the one-time cost (default `from`)'),
  },
  required: ['name'],
};
export const SHOW_TOOLS = [
  { name: 'highlight', kind: 'show', description: 'A "Show me" button under your message: it opens the screen and makes the things you talk about glow. `records`: record ids (from find_records) → the Log at those records; `rule_id`: a repeating rule → Plan → All repeating; `account_id`: an account → Cards & accounts. Use it when you point at specific records, a bill or an account.',
    schema: { type: 'object', properties: { route: S('A route from the app map (optional; the app picks one from what you give)'), records: { type: 'array', items: { type: 'string' }, description: 'Record ids, up to 30' }, rule_id: S('A repeating rule id'), account_id: S('An account id'), label: S('The button text, short, e.g. "Show the 3 taxi rides"') } } },
  { name: 'compare', kind: 'show', description: 'A side-by-side table the app draws from the forecast for 2-3 options (e.g. "car now / car in June / no car", "trip in July / trip in October"): what each costs over 12 months, its lowest point, money in 12 months, how much later the main goal is reached, the best one marked. Never type these numbers yourself.',
    schema: { type: 'object', properties: { title: S('Short title, optional'), options: { type: 'array', items: { type: 'object', properties: { label: S('Short label, e.g. "Car in June"'), scenario: SCENARIO }, required: ['label', 'scenario'] }, description: '2 or 3 options' } }, required: ['options'] } },
  { name: 'plan_line', kind: 'show', description: 'A "Show on my plan" button: the owner taps it and the idea (a trip, a car, a planned buy, a raise, spending less) is drawn as a plan line on Plan → This year next to their money line. Offer it whenever your answer is about such a scenario. It changes no record.',
    schema: SCENARIO },
];
export const SHOW_NAMES = new Set(SHOW_TOOLS.map((t) => t.name));

/** The AI's scenario words → { name, income, spend, from, oneOff } (what meta.scenarios keeps). */
export function scenarioFrom(input = {}, today) {
  const key = monthKey(today);
  const off = (m, dflt) => (isMonth(m) ? Math.max(1, Math.min(12, monthsBetween(key, m))) : dflt);
  const from = off(input.from, 1);
  const amount = Math.abs(bani(input.one_off));
  const s = {
    name: clip(input.name, 40) || 'Coach idea',
    income: bani(input.monthly_income),
    spend: bani(input.monthly_spend),
    from,
    oneOff: amount ? [{ month: off(input.one_off_month, from), amount, label: clip(input.name, 40) || 'One-off' }] : [],
  };
  return s.income || s.spend || s.oneOff.length ? s : null;
}

/** An "afford" card ({price, date}) → the same buy as a plan line. */
export function affordScenario(card, today) {
  if (!card || card.kind !== 'afford' || !(card.price > 0)) return null;
  const key = monthKey(today);
  const month = card.date ? Math.max(1, Math.min(12, monthsBetween(key, card.date.slice(0, 7)) || 1)) : 1;
  const name = clip(card.title, 40) || 'A big buy';
  return { name, income: 0, spend: 0, from: month, oneOff: [{ month, amount: card.price, label: name }] };
}

/** "Show on my plan": the scenario goes into meta.scenarios (at most 2: the oldest coach line, else the last, makes room). → its index. */
export function addPlanLine(meta, scenario) {
  if (!Array.isArray(meta.scenarios)) meta.scenarios = [];
  const list = meta.scenarios;
  const s = { ...JSON.parse(JSON.stringify(scenario)), coach: true };
  const same = list.findIndex((x) => x && x.name === s.name);
  if (same >= 0) { list[same] = s; return same; }
  if (list.length >= 2) {
    const old = list.findIndex((x) => x && x.coach);
    list.splice(old >= 0 ? old : list.length - 1, 1);
  }
  list.push(s);
  return list.length - 1;
}

/** "Show me": which records / rule / account, and the screen. `routeOf` checks a route (js/ai.js screenRoute). */
export function cleanHighlight(state, input = {}, routeOf = () => null) {
  const ids = (Array.isArray(input.records) ? input.records : []).map(String);
  const records = [...new Set(ids)].filter((id) => (state.tx || []).some((t) => t.id === id)).slice(0, 30);
  const rule = input.rule_id && (state.recurring || []).find((r) => r.id === input.rule_id) ? String(input.rule_id) : '';
  const account = input.account_id && (state.settings?.accounts || []).find((a) => a.id === input.account_id) ? String(input.account_id) : '';
  if (!records.length && !rule && !account) return { error: 'nothing to show: give record ids from find_records, a rule_id or an account_id' };
  const asked = routeOf(input.route)?.route || '';
  const route = records.length ? 'log' : rule ? (asked.startsWith('plan') ? asked : 'plan/repeating') : asked || 'accounts';
  const n = records.length;
  const label = clip(input.label, 40) || (n ? `Show me ${n === 1 ? 'the record' : `the ${n} records`}` : rule ? 'Show me the bill' : 'Show me the account');
  return { link: { kind: 'highlight', route, records, rule, account, label } };
}

/** Where the Log should open to show these records: one month, or the days from the first to the last. */
export function logTarget(state, ids) {
  const days = (state.tx || []).filter((t) => ids.includes(t.id)).map((t) => t.date).sort();
  if (!days.length) return null;
  const from = days[0];
  const to = days.at(-1);
  return from.slice(0, 7) === to.slice(0, 7) ? { month: from.slice(0, 7), search: '' } : { month: to.slice(0, 7), search: `from:${from} to:${to}` };
}

// ---------- Compare ----------

/** compare tool input → a card spec { kind: 'compare', title, options: [{label, scenario}] } (2-3). */
export function cleanCompare(input = {}, today) {
  const options = (Array.isArray(input.options) ? input.options : []).slice(0, 3)
    .map((o) => {
      const label = clip(o?.label, 40);
      const raw = o?.scenario || {};
      // "No car" / "as now" is an option too: no change at all.
      const scenario = scenarioFrom({ ...raw, name: raw.name || label }, today) || { name: label || 'As now', income: 0, spend: 0, from: 1, oneOff: [] };
      return { label: label || scenario.name, scenario };
    });
  if (options.length < 2) return null;
  return { kind: 'compare', ...(input.title ? { title: clip(input.title, 60) } : {}), options };
}

/**
 * The compare table, from the same forecast as Plan → This year:
 * → { base: {end, lowest}, rows: [{ label, cost, end, lowest: {key, value}, belowZero, goalWeeks }], best, goal, floor }
 * cost = how much less you have in 12 months than as now (− = more); goalWeeks = how much later
 * the main goal is reached at its pace (0 = not later, null = no goal with a pace).
 * best: the option that never dips under your safety floor (or zero) with the most money in 12
 * months; when every option dips, the one whose lowest point is highest.
 */
export function compareOptions(state, today, options = []) {
  const list = options.slice(0, 3);
  const first = compareScenarios(state, today, list.slice(0, 2).map((o) => o.scenario));
  const rest = list.length > 2 ? compareScenarios(state, today, list.slice(2).map((o) => o.scenario)).scenarios : [];
  const lines = [...first.scenarios, ...rest];
  const floor = Math.max(0, floorOf(state) || 0);
  const g = M.mainGoal(state);
  const real = g && g.target > 0 && (state.goals || []).some((x) => x.id === g.id && !x.doneAt && !x.archived);
  const st = real ? M.goalStatus(state, today, g) : null;
  const rows = lines.map((line, i) => {
    const cost = first.base.end - line.end;
    const w = st ? (cost > 0 ? weeksLater(cost, st) : 0) : null;
    return { label: list[i].label, cost, end: line.end, lowest: line.lowest, belowZero: line.belowZero, goalWeeks: w, safe: line.lowest.value >= floor };
  });
  const pick = (arr, f) => arr.reduce((b, r) => (b == null || f(r) > f(rows[b]) ? rows.indexOf(r) : b), null);
  const safe = rows.filter((r) => r.safe);
  const best = rows.length ? (safe.length ? pick(safe, (r) => r.end) : pick(rows, (r) => r.lowest.value)) : null;
  return { base: { end: first.base.end, lowest: first.base.lowest }, rows, best, floor, goal: real ? { name: g.name || 'your goal', emoji: g.emoji || '🎯' } : null };
}

/** The handler for the three tools inside runTurn: → { output, link?, card?, source?, error? }. */
export function runShowTool(state, name, input, today, routeOf) {
  if (name === 'highlight') {
    const h = cleanHighlight(state, input, routeOf);
    if (h.error) return { output: { error: h.error }, error: true };
    return { link: h.link, output: { shown: true, note: 'A "Show me" button is under your message.' } };
  }
  if (name === 'plan_line') {
    const s = scenarioFrom(input, today);
    if (!s) return { output: { error: 'give a monthly change or a one_off amount' }, error: true };
    return { link: { kind: 'plan', label: 'Show on my plan', scenario: s }, output: { shown: true, note: 'A "Show on my plan" button is under your message.' } };
  }
  if (name === 'compare') {
    const card = cleanCompare(input, today);
    if (!card) return { output: { error: 'give 2 or 3 options, each with a label and a scenario' }, error: true };
    const d = compareOptions(state, today, card.options);
    return { card, source: JSON.stringify(d), output: { shown: true, best: d.best == null ? null : card.options[d.best].label, note: 'The table is under your message. Say in your words which one is best and why; don\'t repeat the numbers.' } };
  }
  return { output: { error: 'unknown tool' }, error: true };
}

// ---------- Point and ask ----------

/**
 * "Ask the coach about this": what was pointed at → { question, note }.
 * target: { kind: 'record'|'rule'|'account'|'goal'|'figure'|'point', id?, text?, chart?, screen }
 */
export function pointQuestion(state, target = {}, fmt = (c) => String(c / 100)) {
  const screen = clip(target.screen, 40) || 'this page';
  const id = target.id ? String(target.id) : '';
  if (target.kind === 'record') {
    const t = (state.tx || []).find((x) => x.id === id);
    if (!t) return null;
    const cat = M.category(state, t.category)?.name || t.type;
    const what = clip(t.note, 40) || cat;
    return {
      question: `About this record (${what}, ${fmt(t.amount, t.currency)}, ${t.date}): `,
      note: `(The owner pointed at record ${t.id} on the ${screen} page: ${t.type}, ${t.amount} bani ${t.currency || ''}, ${t.date}, category ${cat}${t.note ? `, note "${clip(t.note, 60)}"` : ''}. Look it up with find_records if you need more.)`,
    };
  }
  if (target.kind === 'rule') {
    const r = (state.recurring || []).find((x) => x.id === id);
    if (!r) return null;
    const name = clip(r.note || r.name, 40) || M.category(state, r.category)?.name || 'this bill';
    return { question: `About ${name} (${fmt(r.amount, r.currency)} repeating): `, note: `(The owner pointed at repeating rule ${r.id} on the ${screen} page. See recurring_rules.)` };
  }
  if (target.kind === 'account') {
    const a = (state.settings?.accounts || []).find((x) => x.id === id);
    if (!a) return null;
    return { question: `About my account ${clip(a.name, 30)}: `, note: `(The owner pointed at account ${a.id} "${clip(a.name, 30)}" on the ${screen} page.)` };
  }
  if (target.kind === 'goal') {
    const g = (state.goals || []).find((x) => x.id === id);
    if (!g) return null;
    return { question: `About my goal ${clip(g.name, 30)}: `, note: `(The owner pointed at goal ${g.id} "${clip(g.name, 30)}" on the ${screen} page.)` };
  }
  const text = clip(target.text, 120);
  if (!text) return null;
  if (target.kind === 'point') {
    const chart = clip(target.chart, 60) || 'a chart';
    return { question: `On the chart "${chart}", ${text}. Why? `, note: `(The owner pointed at a point of the chart "${chart}" on the ${screen} page: ${text}.)` };
  }
  const label = clip(target.label, 60);
  return { question: `Why is ${label ? `"${label}" ` : 'this '}${text}? `, note: `(The owner pointed at the figure ${text}${label ? ` ("${label}")` : ''} on the ${screen} page.)` };
}

// ---------- The Money notebook ----------

export const NOTEBOOK_MAX = 60;
/** Notebook entries (meta.notebook, this device's own), newest first. */
export const notebook = (meta = {}) => (Array.isArray(meta.notebook) ? meta.notebook.filter((e) => e && e.id) : []);

/** Keep an answer (its words and its cards as specs) or one card. → the entry, or null when it is already there. */
export function addToNotebook(meta, { title = '', text = '', cards = [], q = '' } = {}, now = Date.now()) {
  const list = notebook(meta);
  const specs = (cards || []).filter((c) => c && c.kind && c.kind !== 'numbers').map((c) => JSON.parse(JSON.stringify(c)));
  const words = String(text || '').trim().slice(0, 4000);
  if (!words && !specs.length) return null;
  const sig = JSON.stringify([words, specs]);
  if (list.some((e) => JSON.stringify([e.text || '', e.cards || []]) === sig)) return null;
  const firstLine = words.split('\n').find((l) => l.trim()) || '';
  const entry = { id: `nb${now.toString(36)}${list.length}`, at: now, updatedAt: now, title: clip(title || firstLine.replace(/[*#_`>]/g, ''), 80) || 'From the coach', ...(words ? { text: words } : {}), cards: specs, ...(q ? { q: clip(q, 200) } : {}) };
  meta.notebook = [entry, ...list].slice(0, NOTEBOOK_MAX);
  return entry;
}
export function removeFromNotebook(meta, id) {
  const list = notebook(meta);
  const i = list.findIndex((e) => e.id === id);
  if (i < 0) return null;
  const [gone] = list.splice(i, 1);
  meta.notebook = list;
  return { entry: gone, index: i };
}
export function restoreToNotebook(meta, entry, index = 0) {
  const list = notebook(meta).filter((e) => e.id !== entry.id);
  list.splice(Math.max(0, Math.min(index, list.length)), 0, entry);
  meta.notebook = list;
}

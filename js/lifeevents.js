// Life events: plan your life around your money with real events instead of
// sliders ("We move in March, rent goes up 2 000", "A trip in July, 15 000",
// "A new client from May, +8 000 a month"), and "Can I afford it?" for any month
// of the next year. Pure and tested (tests/lifeevents.test.js); the screen is
// js/screens/lifeevents.js. The numbers come from js/future.js (futureLine: all
// your money month by month at your pace) and js/afford.js (this month's check).
//
//   settings.lifeEvents = [{ id, kind, name, on, from: 'YYYY-MM', monthly, oneOff, oneOffMonth: 'YYYY-MM', updatedAt }]
//     monthly  bani a month from `from` on: + more money (a raise), − less (rent, a car)
//     oneOff   bani once in `oneOffMonth`: + a cost you pay, − money that comes in
//   Synced, merged item by item like the other settings lists (js/settingstamp.js BY_ID).
//
// toScenario(events) turns the events that are on into the scenario object
// js/future.js takes ({ name, income, spend, from, oneOff: [{ month, amount, label }] },
// months 1..12 ahead), so the Future chart can draw "With your life events".

import * as M from './model.js';
import { futureLine, pace } from './future.js';
import { affordCheck as affordThisMonth, weeksLater } from './afford.js';
import { floorOf } from './moneycal.js';
import { addMonths, monthKey, monthsBetween, monthLabel, MONTH_NAMES } from './dates.js';
import { formatMoney, evalAmount } from './money.js';

const MDL = (n) => n * 100; // whole lei → bani, for the defaults below

/**
 * The kinds of event, each with what it usually changes and made-up starting
 * amounts (the owner types their own). `monthly`/`oneOff` here follow the same
 * signs as an event. `ask` says which amounts the add sheet shows.
 */
export const KINDS = [
  { id: 'move', emoji: '🏠', label: 'Move', hint: 'Rent or costs change from a month', monthly: -MDL(2000), oneOff: MDL(5000), ask: ['monthly', 'oneOff'], monthlyLabel: 'Rent changes by (a month)', oneOffLabel: 'Moving costs (once)' },
  { id: 'trip', emoji: '✈️', label: 'Trip', hint: 'A one-off cost', monthly: 0, oneOff: MDL(15000), ask: ['oneOff'], oneOffLabel: 'The trip costs' },
  { id: 'car', emoji: '🚗', label: 'Car', hint: 'A price once, then a monthly cost', monthly: -MDL(3000), oneOff: MDL(150000), ask: ['monthly', 'oneOff'], monthlyLabel: 'Fuel, insurance, repairs (a month)', oneOffLabel: 'The car costs (once)' },
  { id: 'client', emoji: '🤝', label: 'New client', hint: 'More income from a month', monthly: MDL(8000), oneOff: 0, ask: ['monthly'], monthlyLabel: 'They pay you (a month)' },
  { id: 'raise', emoji: '📈', label: 'Raise', hint: 'More income from a month', monthly: MDL(3000), oneOff: 0, ask: ['monthly'], monthlyLabel: 'You get more (a month)' },
  { id: 'jobloss', emoji: '🧯', label: 'Income stops', hint: 'A job or a client ends', monthly: -MDL(10000), oneOff: 0, ask: ['monthly'], monthlyLabel: 'You lose (a month)' },
  { id: 'baby', emoji: '🍼', label: 'Baby', hint: 'A monthly cost and things to buy', monthly: -MDL(4000), oneOff: MDL(20000), ask: ['monthly', 'oneOff'], monthlyLabel: 'Costs a month', oneOffLabel: 'Things to buy (once)' },
  { id: 'study', emoji: '🎓', label: 'Study', hint: 'Fees a month and to start', monthly: -MDL(2500), oneOff: MDL(10000), ask: ['monthly', 'oneOff'], monthlyLabel: 'Fees a month', oneOffLabel: 'To start (once)' },
  { id: 'buy', emoji: '🛍️', label: 'Big buy', hint: 'Something you plan to buy', monthly: 0, oneOff: MDL(25000), ask: ['oneOff'], oneOffLabel: 'It costs' },
  { id: 'custom', emoji: '✏️', label: 'Something else', hint: 'Your own monthly change and one-off', monthly: 0, oneOff: 0, ask: ['monthly', 'oneOff'], monthlyLabel: 'Changes a month (+ or −)', oneOffLabel: 'Once (a cost)' },
];
export const kindOf = (id) => KINDS.find((k) => k.id === id) || KINDS.at(-1);

const isMonth = (k) => typeof k === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
const int = (v) => Math.round(Number(v) || 0);

/** One event, tidied: known kind, a name, whole bani, valid months, optional end month `until`. */
export function cleanEvent(e = {}, today) {
  const kind = kindOf(e.kind).id;
  const next = addMonths(monthKey(today), 1);
  const from = isMonth(e.from) ? e.from : next;
  const until = isMonth(e.until) && e.until >= from ? e.until : null;
  return {
    id: String(e.id || ''),
    kind,
    name: String(e.name || '').trim().slice(0, 40) || kindOf(kind).label,
    on: e.on !== false,
    from,
    ...(until ? { until } : {}),
    monthly: int(e.monthly),
    oneOff: int(e.oneOff),
    oneOffMonth: isMonth(e.oneOffMonth) ? e.oneOffMonth : from,
    updatedAt: Number(e.updatedAt) || 0,
  };
}

export const lifeEvents = (state) => (Array.isArray(state.settings?.lifeEvents) ? state.settings.lifeEvents : [])
  .filter((e) => e && typeof e.id === 'string');

/** A new event with the kind's starting amounts (a job loss starts from your usual income). */
export function kindDefaults(kind, today, { income = 0 } = {}) {
  const k = kindOf(kind);
  const from = addMonths(monthKey(today), 1);
  const monthly = k.id === 'jobloss' && income > 0 ? -Math.round(income / 10000) * 10000 : k.monthly;
  return { kind: k.id, name: k.label, on: true, from, monthly, oneOff: k.oneOff, oneOffMonth: from };
}

export function addEvent(state, fields, { id, now = Date.now(), today }) {
  const e = { ...cleanEvent({ ...fields, id }, today), updatedAt: now };
  state.settings.lifeEvents = [...lifeEvents(state), e];
  state.settings.updatedAt = now;
  return e;
}

/** Changes the fields given (name, on, from, until, monthly, oneOff, oneOffMonth, kind). */
export function updateEvent(state, id, patch, { now = Date.now(), today }) {
  const list = lifeEvents(state);
  const i = list.findIndex((e) => e.id === id);
  if (i < 0) return null;
  const e = { ...cleanEvent({ ...list[i], ...patch, id }, today), updatedAt: now };
  state.settings.lifeEvents = list.map((x, j) => (j === i ? e : x));
  state.settings.updatedAt = now;
  return e;
}

export const toggleEvent = (state, id, opts) => {
  const e = lifeEvents(state).find((x) => x.id === id);
  return e ? updateEvent(state, id, { on: e.on === false }, opts) : null;
};

export function removeEvent(state, id, { now = Date.now() } = {}) {
  const list = lifeEvents(state);
  const gone = list.find((e) => e.id === id) || null;
  if (!gone) return null;
  state.settings.lifeEvents = list.filter((e) => e.id !== id);
  state.settings.updatedAt = now;
  return gone;
}

/** Where an event falls on the 12-month line: the month its change starts (1..), optional end month `until` (1.. | null), and of its one-off (0 = this month, null = gone). */
export function offsets(e, today) {
  const cur = monthKey(today);
  const from = Math.max(1, monthsBetween(cur, e.from));
  const u = isMonth(e.until) ? monthsBetween(cur, e.until) : null;
  const until = u != null && u >= from ? u : null;
  const o = e.oneOff ? monthsBetween(cur, e.oneOffMonth) : null;
  return { from, until, oneOff: o == null || o < 0 ? null : o };
}

const MAX_ONE_OFF = 6; // js/future.js keeps up to 6 one-offs

/**
 * The events that are on, as one scenario for js/future.js. Monthly changes that
 * start in different months (or end early via `until`) are made exact with small one-off corrections; a
 * one-off in this month counts in month 1 (the line starts with today's money).
 * Also says what it left out: `later` (beyond 12 months), `past` (a one-off already
 * gone) and `exact` (false only when more than 6 one-offs had to be folded together).
 */
export function toScenario(events, today) {
  const list = (events || []).map((e) => cleanEvent(e, today)).filter((e) => e.on && (e.monthly || e.oneOff));
  const later = [];
  const past = [];
  const d = Array(13).fill(0); // the monthly change in month i
  const once = new Map(); // month → { amount, labels }
  const addOnce = (m, amount, label) => {
    const x = once.get(m) || { amount: 0, labels: [] };
    x.amount += amount;
    if (label && !x.labels.includes(label)) x.labels.push(label);
    once.set(m, x);
  };
  for (const e of list) {
    const o = offsets(e, today);
    if (e.monthly) {
      if (o.from > 12) later.push(e.id);
      else {
        const stop = o.until != null ? Math.min(12, o.until) : 12;
        for (let i = o.from; i <= stop; i++) d[i] += e.monthly;
      }
    }
    if (e.oneOff) {
      if (o.oneOff == null) past.push(e.id);
      else if (o.oneOff > 12) { if (!later.includes(e.id)) later.push(e.id); }
      else addOnce(Math.max(1, o.oneOff), e.oneOff, e.name);
    }
  }
  // One monthly change N from month F; the months where that isn't what happens get a correction.
  const N = d[12];
  let F = 1;
  let best = Infinity;
  for (let f = 1; f <= 12; f++) {
    let n = 0;
    for (let i = 1; i <= 12; i++) if ((i >= f ? N : 0) !== d[i]) n++;
    if (n < best) { best = n; F = f; }
  }
  for (let i = 1; i <= 12; i++) {
    const over = (i >= F ? N : 0) - d[i]; // money the scenario adds that isn't there
    if (over) addOnce(i, over, '');
  }
  let oneOff = [...once.entries()].filter(([, x]) => x.amount).sort((a, b) => a[0] - b[0])
    .map(([month, x]) => ({ month, amount: x.amount, label: (x.labels.join(', ') || 'Life events').slice(0, 40) }));
  let exact = true;
  if (oneOff.length > MAX_ONE_OFF) {
    const rest = oneOff.slice(MAX_ONE_OFF - 1);
    oneOff = [...oneOff.slice(0, MAX_ONE_OFF - 1), { month: rest[0].month, amount: rest.reduce((a, x) => a + x.amount, 0), label: 'Life events' }];
    exact = false;
  }
  return { name: 'With your life events', income: Math.max(0, N), spend: Math.max(0, -N), from: F, oneOff, later, past, exact };
}

/** The money line as now and with the events that are on: { base, line, key, with, without, diff, later, past }. */
export function eventsEffect(state, today, events = lifeEvents(state)) {
  const p = pace(state, today);
  const sc = toScenario(events, today);
  const base = futureLine(state, today, { name: 'As now' }, { basePace: p });
  const line = futureLine(state, today, sc, { basePace: p });
  const on = (events || []).filter((e) => e && e.on !== false).length;
  return { pace: p, base, line, scenario: sc, on, key: line.points.at(-1).key, with: line.end, without: base.end, diff: line.end - base.end, later: sc.later, past: sc.past };
}

const lowestOf = (points) => points.reduce((lo, p) => (p.value < lo.value ? p : lo), points[0]);

/**
 * Can I afford `amount` in `month` ('YYYY-MM', default this month)? On your money
 * line for the next 12 months, with your life events that are on.
 * → { ok, amount, month, far, lowestBefore, lowestAfter: {key, value}, belowZero: key|null,
 *     alreadyBelow: key|null (the plan goes under zero even without it),
 *     goal: {name, emoji}|null, goalDelayWeeks, bestMonth: {key, lowest}, now (js/afford.js result for this month), text }
 * bestMonth: the earliest month in the next 12 that keeps the lowest point highest.
 */
export function affordCheck(state, today, { amount, month = null, events = lifeEvents(state) } = {}) {
  const price = int(amount);
  if (!(price > 0)) return null;
  const cur = monthKey(today);
  const want = isMonth(month) && month > cur ? month : cur;
  const m = monthsBetween(cur, want);
  const far = m > 12;
  const sc = toScenario(events, today);
  const p = pace(state, today);
  const base = futureLine(state, today, sc, { basePace: p });
  const pts = base.points;
  const floor = floorOf(state);
  // Buying in month k lowers that month and every month after it (as futureLine does with a one-off).
  const after = (k) => pts.map((p, i) => (i >= k ? { key: p.key, value: p.value - price } : p));
  const at = Math.min(m, 12);
  const line = far ? pts : after(at);
  const lowestBefore = lowestOf(pts);
  const lowestAfter = lowestOf(line);
  // Under zero because of the purchase (from its month on); and the plan on its own.
  const alreadyBelow = base.belowZero || null;
  const belowZero = line.find((p, i) => i >= at && p.value < 0 && pts[i].value >= 0)?.key || null;
  let bestMonth = null;
  for (let k = 0; k <= 12; k++) {
    const lo = lowestOf(after(k));
    if (!bestMonth || lo.value > bestMonth.lowest) bestMonth = { key: pts[k].key, lowest: lo.value };
  }
  const now = m === 0 ? affordThisMonth(state, today, { price }) : null;
  const g = M.mainGoal(state);
  const real = g && g.target > 0 && (state.goals || []).some((x) => x.id === g.id && !x.doneAt && !x.archived);
  const goalDelayWeeks = real ? weeksLater(price, M.goalStatus(state, today, g)) : null;
  const ok = !far && !belowZero && !alreadyBelow && lowestAfter.value >= floor && !(now && now.tone === 'bad');
  const r = { ok, amount: price, month: want, far, lowestBefore, lowestAfter, belowZero, alreadyBelow, withEvents: !!(sc.income || sc.spend || sc.oneOff.length), floor, goal: real ? { name: g.name || 'your goal', emoji: g.emoji || '🎯' } : null, goalDelayWeeks, bestMonth, now, noPace: !p.months && !p.partial };
  r.text = affordText(r, state.settings?.currency || 'MDL');
  return r;
}

const weeksWords = (w) => (w >= 8 ? `about ${Math.round(w / 4.345)} months` : `about ${w} week${w === 1 ? '' : 's'}`);

/** One plain sentence for an affordCheck result. `reveal`: real amounts even while the screen hides them (the bot). */
export function affordText(r, cur = 'MDL', { reveal = false } = {}) {
  const f = (c) => formatMoney(Math.round(c / 100) * 100, cur, { reveal });
  const mon = (k) => monthLabel(k);
  const goal = r.goalDelayWeeks && r.goal ? ` ${r.goal.name} would be reached ${weeksWords(r.goalDelayWeeks)} later.` : '';
  const better = r.bestMonth && r.bestMonth.key > r.month && r.bestMonth.lowest >= Math.max(0, r.floor || 0) ? ` ${mon(r.bestMonth.key)} would work better.` : '';
  if (r.noPace) return 'Log at least one full month first, so I can see where your money is heading.';
  if (r.far) return `${mon(r.month)} is more than a year away, too far to see yet. Ask again closer to it.`;
  if (r.alreadyBelow) return r.withEvents ? `Your plan already goes under zero in ${mon(r.alreadyBelow)}, even without this. Change your life events first.` : `At your pace your money goes under zero in ${mon(r.alreadyBelow)} even without this, so not for now.`;
  if (r.belowZero) return `Not in ${mon(r.month)}: your money would go under zero in ${mon(r.belowZero)}.${better}`;
  if (r.now && r.now.tone === 'bad') return `Not this month: the money would run short before the month ends.${better}`;
  if (r.lowestAfter.value < (r.floor || 0)) return `Tight in ${mon(r.month)}: your money would drop to ${f(r.lowestAfter.value)} in ${mon(r.lowestAfter.key)}, under the ${f(r.floor)} you keep aside.${better}`;
  const lead = r.now ? (r.now.tone === 'warn' ? r.now.verdict : 'Yes, you can buy it this month') : `Yes, you can buy it in ${mon(r.month)}`;
  return `${lead}: your lowest point in the next 12 months would be ${f(r.lowestAfter.value)} (${mon(r.lowestAfter.key)}).${goal}`;
}

// ---------- Asking in words (the Telegram bot) ----------

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ё/g, 'е');
const RU_STEMS = ['январ', 'феврал', 'март', 'апрел', 'ма[йяе]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
function monthIndex(word) {
  const w = fold(word);
  const i = MONTH_NAMES.findIndex((names) => names.some((n) => fold(n) === w));
  if (i >= 0) return i;
  return RU_STEMS.findIndex((st) => new RegExp(`^${st}`).test(w));
}

/** The next time that month comes (this month counts): 'march' in December 2026 → '2027-03'. */
export function nextMonthNamed(i, today, year = null) {
  const cur = monthKey(today);
  const mm = String(i + 1).padStart(2, '0');
  if (year) return `${year}-${mm}`;
  const k = `${cur.slice(0, 4)}-${mm}`;
  return k >= cur ? k : `${Number(cur.slice(0, 4)) + 1}-${mm}`;
}

const ASK = /^\/afford(?:@\w+)?(?:\s|$)|(?:^|[^\p{L}])(afford|imi permit|pot sa cumpar|pot cumpara)(?![\p{L}])|могу (ли )?(себе )?позволить|могу купить/u;

/**
 * "/afford 25000 march", "can I afford 25000 in march", "pot sa cumpar 3000 in martie",
 * "могу позволить 5000 в марте", "/afford 1200+300 next month", "/afford 9000 2027-05".
 * → { amount (bani), month: 'YYYY-MM' | null (no month said) } or null when it isn't this question.
 * A bare "/afford" → { amount: null }.
 */
export function parseAfford(text, today) {
  const t = fold(text).trim();
  if (!ASK.test(t)) return null;
  const rest = t.replace(/^\/afford(@\w+)?/, ' ');
  let month = null;
  let s = rest;
  const iso = s.match(/(20\d\d)-(0[1-9]|1[0-2])/);
  if (iso) { month = `${iso[1]}-${iso[2]}`; s = s.replace(iso[0], ' '); }
  if (!month && /next month|luna viitoare|в следующем месяце|следующий месяц/u.test(s)) { month = addMonths(monthKey(today), 1); s = s.replace(/next month|luna viitoare|в следующем месяце|следующий месяц/u, ' '); }
  if (!month && /this month|luna (asta|aceasta)|в этом месяце/u.test(s)) { month = monthKey(today); s = s.replace(/this month|luna (asta|aceasta)|в этом месяце/u, ' '); }
  if (!month) {
    for (const w of s.match(/\p{L}+/gu) || []) {
      const i = monthIndex(w);
      // "may" and "mai" are month names, but "mai" is also Romanian for "more": only after in/în/din/в or with a year.
      if (i < 0 || (/^(mai|may)$/.test(w) && !new RegExp(`(in|din|в|on|for)\\s+${w}|${w}\\s+20\\d\\d`, 'u').test(s))) continue;
      const y = s.match(new RegExp(`${w}\\s+(20\\d\\d)`, 'u'));
      month = nextMonthNamed(i, today, y ? Number(y[1]) : null);
      s = s.replace(y ? y[0] : w, ' ');
      break;
    }
  }
  const num = s.match(/\d[\d\s.,+]*/);
  const amount = num ? evalAmount(num[0].replace(/\s/g, '').replace(/[+.,]$/, '')) : null;
  return { amount: amount > 0 ? amount : null, month };
}

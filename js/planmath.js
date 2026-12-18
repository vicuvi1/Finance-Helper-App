// Plan → Next 90 days: the safety floor and "Do now". Pure and tested
// (tests/planmath.test.js): numbers from the one forecast (js/timeline.js), no DOM.
//
// Safety floor: the money you want to always keep on your cards and cash.
//   settings.planFloor = { kind: 'month' | '2weeks' | 'none' | 'custom', amount (bani, custom) }
//   month = a month of everyday spending (dailySpend × 30), 2weeks = × 14, custom = amount.
// The app already has a floor: settings.moneyFloor (bani; the money calendar, Can I afford
// it?, the coach). It is reused: without planFloor, a moneyFloor above 0 reads as
// { kind: 'custom', amount: moneyFloor }; applyFloor() writes both, so every screen keeps
// the same number.
//
// doNow(t, { floor, today, cycles }) → up to 3 things to do now (see below).
// Money in bani, main currency. Dates 'YYYY-MM-DD'.

import { dailySpend } from './forecast.js';
import { timeline, isPayday, cycles as payCycles } from './timeline.js';
import { formatMoney } from './money.js';
import { addDays, daysBetween } from './dates.js';
import { safeToSpend, shortDay } from './safespend.js';

export const FLOOR_CHIPS = [
  { id: 'month', label: '1 month of spending' },
  { id: '2weeks', label: '2 weeks' },
  { id: 'none', label: 'None' },
  { id: 'custom', label: 'Custom' },
];
const KINDS = new Set(FLOOR_CHIPS.map((c) => c.id));
const r100 = (c) => Math.round(c / 100) * 100;
const up100 = (c) => Math.ceil(c / 10000) * 10000; // up to 100 lei: what you need is enough
const down100 = (c) => Math.floor(c / 10000) * 10000;

/** The floor the owner picked: settings.planFloor, else the old settings.moneyFloor as Custom, else None. */
export function floorPick(state) {
  const p = state?.settings?.planFloor;
  if (p && KINDS.has(p.kind)) return { kind: p.kind, amount: Math.max(0, Math.round(Number(p.amount) || 0)) };
  const old = Math.max(0, Math.round(Number(state?.settings?.moneyFloor) || 0));
  return old > 0 ? { kind: 'custom', amount: old } : { kind: 'none', amount: 0 };
}

/** The floor in bani for a pick ({ kind, amount }; default: floorPick(state)). */
export function floorAmount(state, today, pick = floorPick(state)) {
  const kind = pick && KINDS.has(pick.kind) ? pick.kind : 'none';
  if (kind === 'none') return 0;
  if (kind === 'custom') return Math.max(0, Math.round(Number(pick.amount) || 0));
  const daily = dailySpend(state, today);
  return r100(Math.max(0, daily) * (kind === 'month' ? 30 : 14));
}

/**
 * Saves a pick: settings.planFloor = { kind, amount } and settings.moneyFloor = its amount
 * today (so the calendar and Can I afford it? use the same floor). Changes state; returns the amount.
 */
export function applyFloor(state, today, pick, now = Date.now()) {
  const kind = pick && KINDS.has(pick.kind) ? pick.kind : 'none';
  const clean = { kind, amount: kind === 'custom' ? Math.max(0, Math.round(Number(pick.amount) || 0)) : 0 };
  const amount = floorAmount(state, today, clean);
  state.settings.planFloor = clean;
  state.settings.moneyFloor = amount;
  state.settings.updatedAt = now;
  return amount;
}

/**
 * Up to 3 things to do now: [{ id, text, amount, date, act }], the most urgent first.
 *   'move'    the line goes under the floor (under zero with no floor): "You'd go under your
 *             floor on 3 Jan: move N from savings on 1 Jan" (N: up to 100 lei; 2 days before)
 *   'save'    on the next payday: "On 15 Dec, move X to savings and keep Y on the card"
 *             (X = that day's savings move, Y = spending money at the end of that day; `keep`)
 *   'bills'   bills before the next payday (the next 31 days at most): "Keep Z for Rent on 20 Dec"
 *             or "Keep Z for 3 bills before 15 Dec"
 *   'regular' the usual income is only an estimate: "Confirm your regular income…" (amount: the estimate)
 * `act` is what the button does. `fmt` formats bani (default: the main currency).
 */
export function doNow(t, { floor = 0, today = null, cycles = null, fmt = null } = {}) {
  if (!t?.points?.length) return [];
  today = today || t.today || t.points[0].date;
  const f = fmt || ((c) => formatMoney(c, t.currency || 'MDL'));
  const cs = cycles || payCycles(t, { floor });
  const out = [];
  const fl = Math.max(0, floor || 0);

  // Under the floor (or zero).
  const dip = t.points.find((p) => p.value < fl);
  if (dip) {
    const low = t.points.filter((p) => p.date >= dip.date).reduce((m, p) => (p.value < m.value ? p : m), dip);
    const need = up100(fl - low.value);
    const on = addDays(dip.date, -2) > today ? addDays(dip.date, -2) : today;
    const head = fl > 0 ? `You'd go under your floor on ${shortDay(dip.date)}` : `Your money runs out on ${shortDay(dip.date)}`;
    out.push({ id: 'move', text: `${head}: move ${f(need)} from savings ${on === today ? 'today' : `on ${shortDay(on)}`}`, amount: need, date: on, act: 'move' });
  }

  // The next payday's savings move.
  const next = cs[1];
  if (next) {
    const saved = t.events.filter((e) => e.date === next.from && e.kind === 'save').reduce((a, e) => a - e.amount, 0);
    const keep = t.points[daysBetween(today, next.from)]?.value;
    if (saved > 0 && keep != null) {
      out.push({ id: 'save', text: `On ${shortDay(next.from)}, move ${f(saved)} to savings and keep ${f(down100(Math.max(0, keep)))} on the card`, amount: saved, keep: down100(Math.max(0, keep)), date: next.from, act: 'save' });
    }
  }

  // Bills before the next payday.
  const until = next ? next.from : addDays(today, 32);
  const bills = t.events.filter((e) => e.kind === 'recurring' && e.amount < 0 && e.date >= today && e.date < until && daysBetween(today, e.date) <= 31);
  if (bills.length) {
    const z = bills.reduce((a, e) => a - e.amount, 0);
    const text = bills.length === 1
      ? `Keep ${f(z)} for ${bills[0].label} on ${shortDay(bills[0].date)}`
      : `Keep ${f(z)} for ${bills.length} bills before ${next ? `payday on ${shortDay(next.from)}` : shortDay(until)}`;
    out.push({ id: 'bills', text, amount: z, date: bills[0].date, act: 'bills' });
  }

  // The usual income is a guess.
  if (t.usual) {
    out.push({ id: 'regular', text: 'Your income here is an estimate from the last months: confirm your regular income so the plan is exact', amount: t.usual.amount, date: null, act: 'regular' });
  }
  return out.slice(0, 3);
}

// Reconcile one end-of-day point with the preceding close. Transfers only
// affect the spending view. The daily allowance isn't a separate event.
export function forecastDay(t, index, all = false) {
  const key = all ? 'total' : 'value';
  const point = t.points[index];
  const opening = index ? t.points[index - 1][key] : t.start + (all ? t.other : 0);
  const closing = point[key];
  const rows = t.events.filter(e => e.date === point.date)
    .map(e => ({ ...e, amount: all ? e.all : e.amount })).filter(e => e.amount);
  const daily = closing - opening - rows.reduce((sum, e) => sum + e.amount, 0);
  if (daily) rows.unshift({ kind: 'daily', label: 'Everyday spending (estimate)', amount: daily });
  return { date: point.date, opening, closing, rows };
}

// Keep every planned savings move intact. A date qualifies only if all
// subsequent closes clear the floor and at least 30 days remain to check.
export function firstPurchaseDate(t, price, floor) {
  let low = Infinity;
  let first = null;
  for (let i = t.points.length - 1; i >= 0; i--) {
    low = Math.min(low, t.points[i].value - price);
    if (low < floor) break;
    if (i + 30 < t.points.length) first = { date: t.points[i].date, low };
  }
  return first;
}

export function forecastSpan(t, a, b, all = false) {
  let incoming = 0, out = 0, moves = 0;
  for (let i = Math.min(a,b); i <= Math.max(a,b); i++) {
    for (const e of forecastDay(t, i, all).rows) {
      if (!all && e.all === 0) moves += e.amount;
      else if (e.amount > 0) incoming += e.amount;
      else out -= e.amount;
    }
  }
  return { incoming, out, moves, net: incoming - out + moves };
}

// Keep the original savings schedule in each projection. The cautious
// date must pass both paths, even if later pay changes savings timing.
export function purchaseDates(state,today,price,floor=floorAmount(state,today)) {
  const regular = timeline(state,today,{days:365,keep:floor});
  const late = timeline(state,today,{days:365,keep:floor,delayIncome:7});
  const lower = regular.points.map((p,i)=>({date:p.date,value:Math.min(p.value,late.points[i].value)}));
  return { regular, late, normal:firstPurchaseDate(regular,price,floor),
    delayed:firstPurchaseDate(late,price,floor), cautious:firstPurchaseDate({points:lower},price,floor) };
}

// Home accounts for today's purchases and the monthly cap. Plan projects
// the current pay cycle with its scheduled savings and protected floor.
export function dailyComparison(state, today, cycle = null) {
  const safe = safeToSpend(state,today);
  const floor = floorAmount(state,today);
  const available = safe.pool <= 0 ? 0 : Math.max(0,safe.leftToday);
  cycle ??= payCycles(timeline(state,today,{days:90,keep:floor}),{max:1,floor})[0];
  return { safe, available, cycle, floor };
}

// Keep a full month of checks beyond the requested day, just like firstPurchaseDate.
export function purchaseFollowup(state,today,price,date=today) {
  if (!Number.isSafeInteger(price) || price<=0) return {error:'Enter a positive price in the main currency.'};
  const floor = floorAmount(state,today);
  const paths = purchaseDates(state,today,price,floor);
  const i = paths.regular.points.findIndex(p=>p.date===date);
  if (i<0 || i+30>=paths.regular.points.length) return {error:`Choose a date from ${today} to ${paths.regular.points.at(-31).date}.`};
  function check(t) {
    const p = t.points.slice(i).reduce((a,b)=>a.value<=b.value?a:b);
    return {low:p.value-price,date:p.date};
  }
  const normal = check(paths.regular), late = check(paths.late);
  const margin = Math.min(normal.low,late.low)-floor;
  const income = paths.regular.events.filter(e=>e.amount>0 && (e.income || e.kind==='salary'));
  const payBasis = !income.length ? 'none' : income.some(e=>e.kind==='usual') ? 'estimated' : 'scheduled';
  return {paths,date,price,floor,normal,late,margin,payBasis,maxPrice:Math.max(0,price+margin),
    through:paths.regular.points.at(-1).date};
}

// Dates and balances come from the same timeline as the graph, including moved bills.
export function payCalendar(t,key,floor) {
  const days = new Map();
  t.points.forEach(({date,value},i)=>{
    if (date.startsWith(key+'-')) days.set(date,{i,date,value,pay:0,estimated:false,bills:0,saved:0,below:value<floor});
  });
  for (const e of t.events) {
    const d = days.get(e.date);
    if (!d) continue;
    if (isPayday(e)) {
      d.pay += e.amount;
      d.estimated ||= e.kind==='usual';
    } else if (e.kind==='save') d.saved -= e.amount;
    else if (e.amount<0) d.bills -= e.amount;
  }
  return [...days.values()];
}

// A deficit is a balance, not a daily expense. Count one peak gap per run.
export function shortfallWindows(t,floor) {
  const runs = [];
  let run = null;
  t.points.forEach(({value},i)=>{
    if (value >= floor) {
      if (run) run.recovery=i;
      run=null;
      return;
    }
    if (!run) {
      run={start:i,end:i,low:i,gap:floor-value,recovery:null,negative:0};
      runs.push(run);
    }
    run.end=i;
    if (value<0) run.negative++;
    if (floor-value>run.gap) { run.low=i; run.gap=floor-value; }
  });
  return runs;
}

export function scenarioStats(base,values,floor,start,end) {
  let low=start, first=-1, below=0;
  for (let i=start;i<=end;i++) {
    if (values[i]<values[low]) low=i;
    if (values[i]<floor) {
      if (first<0) first=i;
      below++;
    }
  }
  const bottom=values[low];
  return {low,bottom,end:values[end],change:values[end]-base[end],below,first,gap:Math.max(0,floor-bottom)};
}

// Numbers for Reports' extra charts (pure, tested in tests/repdata.test.js):
//   yearHeat        spending per day for a whole year, with a level 0–4 for the colour
//   categoryTrends  the biggest spending categories month by month, with where each is heading
//   waterfallSteps  from what came in, through where it went, to what was kept
// Money in bani, main currency. Dates 'YYYY-MM-DD', months 'YYYY-MM'.

import { B } from './model.js';
import { countsAsSpending, signed } from './catshare.js';
import { daysBetween, addDays, addMonths, daysInMonth, dowIndex, monthKey } from './dates.js';

const spending = (state) => (state.tx || []).filter((t) => countsAsSpending(t));

/**
 * A year of spending by day: { year, total, days: spent days, max, busiest: { date, amount } | null,
 * weeks: [[{ date, amount, level } | null × 7 (Monday first)]] }. level 0 = nothing; 1–4 by
 * quarters of the days that had spending (so one huge day doesn't wash the rest out).
 */
export function yearHeat(state, year, today = null) {
  const from = `${year}-01-01`;
  const last = `${year}-12-31`;
  const to = today && today < last ? (today < from ? from : today) : last;
  const by = new Map();
  for (const t of spending(state)) if (t.date >= from && t.date <= to) by.set(t.date, (by.get(t.date) || 0) + signed(t, B(t)));
  const vals = [...by.values()].filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p) => vals[Math.floor((vals.length - 1) * p)] || 0;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  const level = (v) => (!(v > 0) ? 0 : v <= cuts[0] ? 1 : v <= cuts[1] ? 2 : v <= cuts[2] ? 3 : 4);
  const weeks = [];
  let week = Array(7).fill(null);
  for (let date = from; date <= last; date = addDays(date, 1)) {
    const w = dowIndex(date);
    if (w === 0 && week.some(Boolean)) { weeks.push(week); week = Array(7).fill(null); }
    const amount = Math.max(0, by.get(date) || 0);
    week[w] = { date, amount, level: date > to ? -1 : level(amount) };
  }
  if (week.some(Boolean)) weeks.push(week);
  let busiest = null;
  for (const [date, amount] of by) if (amount > 0 && (!busiest || amount > busiest.amount)) busiest = { date, amount };
  return { year, total: vals.reduce((a, x) => a + x, 0), days: vals.length, max: vals.at(-1) || 0, busiest, weeks };
}

/**
 * The `count` biggest spending categories over the last `months` full months and this one:
 * [{ id, total, months: [{ key, amount }], avg (the full months), last (the latest full
 *    month), change (last against the 3 before it, as a share; null when there is nothing to compare),
 *    next (next month on the trend of the last 6 full months; null without 4 months of it) }]
 */
export function categoryTrends(state, today, { months = 12, count = 6 } = {}) {
  const key = monthKey(today);
  const keys = Array.from({ length: months }, (_, i) => addMonths(key, i - months + 1));
  const first = `${keys[0]}-01`;
  const by = new Map();
  for (const t of spending(state)) {
    if (t.date < first || t.date > today) continue;
    const row = by.get(t.category) || new Map();
    const k = monthKey(t.date);
    row.set(k, (row.get(k) || 0) + signed(t, B(t)));
    by.set(t.category, row);
  }
  const rows = [...by].map(([id, row]) => {
    const list = keys.map((k) => ({ key: k, amount: Math.max(0, row.get(k) || 0) }));
    const full = list.slice(0, -1);
    const total = list.reduce((a, m) => a + m.amount, 0);
    const lastM = full.at(-1)?.amount || 0;
    const before = full.slice(-4, -1).map((m) => m.amount);
    const base = before.length ? before.reduce((a, x) => a + x, 0) / before.length : 0;
    // Next month on the trend of the last 6 full months (a straight line through them; needs
    // 4 months with spending), never below zero and never more than double the average.
    const recent = full.slice(-6);
    let next = null;
    if (recent.filter((m) => m.amount > 0).length >= 4) {
      const k = recent.length;
      const mx = (k - 1) / 2;
      const my = recent.reduce((a, m) => a + m.amount, 0) / k;
      const slope = recent.reduce((a, m, i) => a + (i - mx) * (m.amount - my), 0) / recent.reduce((a, _, i) => a + (i - mx) ** 2, 0);
      next = Math.round(Math.max(0, Math.min(my * 2, my + slope * (k - mx))) / 100) * 100;
    }
    return { id, total, months: list, avg: full.length ? Math.round(full.reduce((a, m) => a + m.amount, 0) / full.length) : 0, last: lastM, change: base > 0 ? (lastM - base) / base : null, next };
  });
  return rows.filter((r) => r.total > 0).sort((a, b) => b.total - a.total).slice(0, count);
}

/**
 * A waterfall for a period: what came in, minus the biggest categories (the rest as one
 * "Everything else"), equals what was kept (or how much more went out).
 * rows: [{ id, name, amount }] spending by category, biggest first.
 * → [{ kind: 'start' | 'out' | 'end', label, value (signed change; start/end = the level), id? }]
 */
export function waterfallSteps(income, rows, { top = 5 } = {}) {
  const list = (rows || []).filter((r) => r.amount > 0);
  const head = list.slice(0, top);
  const rest = list.slice(top).reduce((a, r) => a + r.amount, 0);
  const spent = list.reduce((a, r) => a + r.amount, 0);
  return [
    { kind: 'start', label: 'Came in', value: Math.max(0, income) },
    ...head.map((r) => ({ kind: 'out', label: r.name, value: -r.amount, id: r.id })),
    ...(rest > 0 ? [{ kind: 'out', label: 'Everything else', value: -rest }] : []),
    { kind: 'end', label: income - spent >= 0 ? 'Kept' : 'Short', value: income - spent },
  ];
}

/** Days of a month as 'YYYY-MM-DD' (for callers that walk a month). */
export const monthDays = (key) => Array.from({ length: daysInMonth(key) }, (_, i) => `${key}-${String(i + 1).padStart(2, '0')}`);

// The input is Report.list, already filtered and expanded into split lines.
// Totals use signed base amounts. Count a split receipt once per group.
export function spendingGroups(lines,by='category') {
  const groups = new Map();
  const ids = new Set();
  let purchases=0, refunds=0;
  for (const t of lines) {
    if (!countsAsSpending(t)) continue;
    // Keep branch numbers and full wording. Ignore only tags, spacing and case.
    const label = by==='shop' ? String(t.note ?? '').normalize()
      .replace(/(^|\s)#[\p{L}\p{N}_-]+/gu,' ').trim().replace(/\s+/g,' ') : null;
    const id = label!==null ? label.toLowerCase() :
      by==='weekday' ? String(dowIndex(t.date)) : String(t[by] ?? '');
    if (!groups.has(id)) groups.set(id,{id,net:0,lines:[],...(label!==null?{label}:{})});
    const group=groups.get(id);
    const amount=signed(t,B(t));
    if (t.type==='income') refunds-=amount;
    else purchases+=amount;
    group.net+=amount;
    group.lines.push(t);
    ids.add(t.id);
  }
  const rows=[...groups.values()].map(g=>({...g,count:new Set(g.lines.map(t=>t.id)).size}));
  rows.sort((a,b)=>by==='weekday'?Number(a.id)-Number(b.id):b.net-a.net || a.id.localeCompare(b.id));
  return {purchases,refunds,net:purchases-refunds,count:ids.size,groups:rows};
}

// Calendar presets compare the same number of elapsed days from both starts.
// Custom ranges look back by exactly their elapsed length. Weekday matching
// shifts by whole weeks so the two windows never overlap.
export function comparisonDates({from,to,months=0,weekdays=false},today) {
  if (from>today || from>to) return null;
  let days=daysBetween(from,to<today?to:today)+1;
  let priorFrom;
  if (weekdays) priorFrom=addDays(from,-7*Math.ceil(days/7));
  else if (months) {
    priorFrom=addMonths(monthKey(from),-months)+'-01';
    days=Math.min(days,daysBetween(priorFrom,from));
  } else priorFrom=addDays(from,-days);
  return {from,to:addDays(from,days-1),priorFrom,priorTo:addDays(priorFrom,days-1),days};
}

export function compareSpending(lines,dates,by,id=null) {
  const period=(from,to)=>{
    const data=spendingGroups(lines.filter(t=>t.date>=from && t.date<=to),by);
    return id==null?data:spendingGroups(data.groups.find(g=>g.id===id)?.lines || [],by);
  };
  const current=period(dates.from,dates.to);
  const previous=period(dates.priorFrom,dates.priorTo);
  const delta=previous.count && current.count ? current.net-previous.net : null;
  const percent=delta!=null && previous.net>0?Math.round(delta/previous.net*100):null;
  return {current,previous,delta,percent};
}

// Price the change in receipt count at the previous unrounded average.
// Assign the remaining bani to receipt size so the effects sum exactly.
function receiptEffects(row) {
  const before=row.previous?.receipts.count || 0;
  const after=row.current?.receipts.count || 0;
  const refunds=row.refunds===0?0:-row.refunds;
  if (!before || !after) return {count:null,size:null,refunds};
  const previous=row.previous.purchases;
  const scaled=BigInt(previous)*BigInt(after);
  const expected=Number((scaled+BigInt(Math.floor(before/2)))/BigInt(before));
  const count=expected-previous;
  return {count,size:row.purchases-count,refunds};
}

// Compare only matched windows with records on both sides. A shop absent
// from one populated window contributes zero to that window's recorded total.
export function shopChanges(comparison) {
  if (comparison?.delta==null) return [];
  const shops=new Map();
  for (const period of ['current','previous']) {
    for (const group of comparison[period].groups) {
      const {id,label}=group;
      if (!shops.has(id)) shops.set(id,{id,label,purchases:0,refunds:0,delta:0});
      const row=shops.get(id);
      const sign=period==='current'?1:-1;
      const receipts=new Set();
      let purchases=0;
      for (const t of group.lines) {
        if (t.type!=='expense') continue;
        receipts.add(t.id);
        purchases+=B(t);
      }
      const count=receipts.size;
      row[period]={...group,purchases,receipts:{count,average:count?Math.round(purchases/count):null}};
      row.purchases+=sign*purchases;
      row.refunds+=sign*(purchases-group.net);
      row.delta+=sign*group.net;
    }
  }
  return [...shops.values()].filter(x=>x.purchases || x.refunds ||
      (x.current?.receipts.count || 0)!==(x.previous?.receipts.count || 0))
    .map(row=>({...row,effects:receiptEffects(row)}))
    .sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta) || a.id.localeCompare(b.id));
}

// Short ranges use days, medium ranges seven-day blocks, then calendar
// months or years. Empty buckets stay visible, including leap day.
export function spendingTrend(data,from,to) {
  if (to<from) return [];
  const days=daysBetween(from,to)+1;
  const unit=days<=42?'day':days<=182?'week':days<=1096?'month':'year';
  const rows=[];
  const lookup=new Map();
  const key=date=>unit==='year'?date.slice(0,4):unit==='month'?monthKey(date):
    unit==='week'?Math.floor(daysBetween(from,date)/7):date;
  for (let start=from;start<=to;) {
    const end=unit==='year'?start.slice(0,4)+'-12-31':unit==='month'?
      monthKey(start)+'-'+daysInMonth(monthKey(start)):unit==='week'?addDays(start,6):start;
    const row={from:start,to:end>to?to:end,unit,net:0,lines:[]};
    rows.push(row);
    lookup.set(key(start),row);
    if (end>=to) break;
    start=addDays(end,1);
  }
  for (const g of data.groups) for (const t of g.lines) {
    if (t.date<from || t.date>to) continue;
    const row=lookup.get(key(t.date));
    row.lines.push(t);
    row.net+=signed(t,B(t));
  }
  return rows;
}

// Only aggregate evidence leaves this helper. Never infer motives from a category.
export function spendingStory(data,comparison) {
  const daily=new Map();
  for (const g of data.groups) for (const t of g.lines) {
    if (t.type==='expense') daily.set(t.date,(daily.get(t.date)||0)+B(t));
  }
  let peak=null;
  for (const [date,amount] of daily) {
    if (!peak || amount>peak.amount || (amount===peak.amount && date<peak.date)) peak={date,amount};
  }
  if (comparison?.delta==null) return {peak,drivers:[]};
  const {current,previous}=comparison;
  const changes=new Map();
  for (const period of [current,previous]) {
    const direction=period===current?1:-1;
    for (const g of period.groups) for (const t of g.lines) {
      const id=t.category;
      changes.set(id,(changes.get(id)||0)+direction*signed(t,B(t)));
    }
  }
  const drivers=[...changes].map(([id,delta])=>({id,delta})).filter(x=>x.delta)
    .sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta) || String(a.id).localeCompare(String(b.id)));
  return {peak,drivers,purchaseChange:current.purchases-previous.purchases,refundChange:current.refunds-previous.refunds};
}

// Interactive Reports. All inputs are already expanded into base-valued split lines.
import { addDays, addMonths, daysBetween, daysInMonth, monthKey, dowIndex } from './dates.js';
import { B, payOn } from './model.js';
import { countsAsSpending, signed } from './catshare.js';
import { payRules } from './payplan.js';
import { salaryDates } from './payyourself.js';
import { occurrences, effective } from './recurring.js';
import { spendingGroups } from './repdata.js';

export function sliceTotals(lines, dates) {
  const keys=new Set(dates);
  return spendingGroups(lines.filter(t=>keys.has(t.date)));
}

export function zoomDates(from,to,center) {
  const last=daysBetween(from,to);
  const size=Math.floor(last/2);
  const offset=Math.max(0,Math.min(last-size,daysBetween(from,center)-Math.floor(size/2)));
  return {from:addDays(from,offset),to:addDays(from,offset+size)};
}

// Restrict every sample to the same number of elapsed days. Do not turn
// an absent sample into a zero or silently change the requested denominator.
export function benchmarks(lines,end,mode) {
  const key=monthKey(end);
  const offsets=mode==='year'?[12]:Array.from({length:mode==='best'?12:Number(mode)},(_,i)=>i+1);
  const keys=offsets.map(i=>addMonths(key,-i));
  const days=Math.min(Number(end.slice(8)),...keys.map(daysInMonth));
  const sums=new Map();
  for(const t of lines) {
    if(!countsAsSpending(t) || Number(t.date.slice(8))>days) continue;
    const k=monthKey(t.date);
    sums.set(k,(sums.get(k)||0)+signed(t,B(t)));
  }
  const available=keys.filter(k=>sums.has(k));
  let source=null,baseline=null;
  if(mode==='best' && available.length){
    source=available.reduce((a,b)=>sums.get(a)<=sums.get(b)?a:b);
    baseline=sums.get(source);
  } else if(available.length===keys.length && keys.length) {
    baseline=Math.round(keys.reduce((sum,k)=>sum+sums.get(k),0)/keys.length);
  }
  return {current:sums.get(key)??null,days,baseline,months:available.length,source};
}

// Use the spending salary when enabled, otherwise the existing pay rules.
// Include rescheduled slots whose original dates are outside this window.
export function payDates(state,from,to) {
  const set=new Set();
  if(payOn(state)) {
    for(const x of salaryDates(state.settings.pay,from,to)) set.add(x.date);
  } else for(const rule of payRules(state)) {
    const slots=new Set(occurrences(rule,from,to,10000));
    for(const slot of Object.keys(rule.overrides||{})) {
      const on=rule.overrides[slot]?.date;
      if(on>=from && on<=to && occurrences(rule,slot,slot).length) slots.add(slot);
    }
    for(const slot of slots){
      const on=effective(rule,slot)?.on;
      if(on>=from && on<=to) set.add(on);
    }
  }
  return [...set].sort();
}

export function payComparison(lines,dates,end) {
  const [before,start]=dates.filter(d=>d<=end).slice(-2);
  if(!before || !start) return null;
  const days=Math.min(daysBetween(before,start),daysBetween(start,end)+1);
  const sample=from=>{
    const to=addDays(from,days-1);
    const data=spendingGroups(lines.filter(t=>t.date>=from && t.date<=to));
    return data.count?data.net:null;
  };
  return {days,before,start,current:sample(start),baseline:sample(before)};
}

export function patternDays(lines,from,to,paydays) {
  const pay=new Set(paydays), sums=new Map();
  for(const t of lines) if(countsAsSpending(t))
    sums.set(t.date,(sums.get(t.date)||0)+signed(t,B(t)));
  const result=[];
  for(let date=from;date<=to;date=addDays(date,1)){
    result.push({date,net:sums.get(date)??0,recorded:sums.has(date),
      pay:pay.has(date),weekend:dowIndex(date)>=5});
  }
  return result;
}

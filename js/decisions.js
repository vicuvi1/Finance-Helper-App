import { addMonths } from './dates.js';
import { monthSummary, category, B, txInMonth } from './model.js';
import { essentialIds } from './emergency.js';
import { countsAsSpending } from './catshare.js';
import { forRange } from './archive.js';

export function spendingChanges(state, today) {
  const key = addMonths(today.slice(0,7), -1);
  const current = monthSummary(state,key);
  const prior = monthSummary(state,addMonths(key,-1));
  const essentials = essentialIds(state);
  const essential = essentials ? current.byCategory.reduce((n,c)=>n+(essentials.has(c.id)?c.amount:0),0) : null;
  const small = txInMonth(forRange(state,key+'-01'),key).filter(t=>t.type==='expense' && countsAsSpending(t) && B(t)<state.settings.smallPurchase);
  const rises = current.byCategory.map(c=>{
    const before = prior.byCategory.find(p=>p.id===c.id)?.amount || 0;
    return {name:category(state,c.id)?.name || 'Other',delta:c.amount-before,
      faster:before>0 && prior.income>0 && current.income>0 && c.amount/before>current.income/prior.income};
  }).filter(c=>c.delta>0).sort((a,b)=>b.delta-a.delta);
  return { key, prior:prior.key, income:current.income, expense:current.expense,
    incomeChange:current.income-prior.income, expenseChange:current.expense-prior.expense,
    netChange:current.net-prior.net, essential, rises, count:small.length, small:small.reduce((n,t)=>n+B(t),0),
    comparable:!!(prior.income || prior.expense) && !!(current.income || current.expense) };
}

import { timeline } from './timeline.js';
import { knownRates } from './model.js';
import { floorAmount } from './planmath.js';

export function stressPlan(state,today,{pause=0,extra=0,price=0,date=today,rate=null,usd=0,eur=0,target=0}) {
  const floor = floorAmount(state,today);
  const baseline = timeline(state,today,{days:365,keep:floor});
  let adjusted = state;
  if (usd || eur) {
    const rates = knownRates(state);
    const quotes = {...rates?.usd};
    if (state.settings.currency !== 'MDL' || !quotes.MDL || (eur && !quotes.EUR)) throw Error('FX preview needs MDL as base and current exchange rates.');
    // USD is the pivot. Preserve all other cross rates against MDL.
    for (const cur of Object.keys(quotes)) if (cur !== 'USD') quotes[cur] *= (1+usd/100)/(cur==='EUR'?1+eur/100:1);
    adjusted = {...state,rates:{...rates,usd:quotes}};
  }
  const resume = pause ? addMonths(today.slice(0,7),pause)+'-01' : today;
  const trial = timeline(adjusted,today,{days:365,keep:floor,purchase:{amount:price,date},scenario:{income:extra},stress:{resume,rate}});
  const summary = t => ({
    total:t.points.at(-1).total, close:t.points.at(-1).value, low:t.low.value, days:t.points.filter(p=>p.value<floor).length,
    saved:t.events.reduce((n,e)=>e.kind==='save'?n-e.amount:n,0),
    reached:target ? t.points.find(p=>p.total>=target)?.date || 'Beyond a year' : null
  });
  return {baseline,trial,before:summary(baseline),after:summary(trial),floor};
}

import { accountValues } from './model.js';
import { accuracy } from './monthcheck.js';
import { debtList, debtStatus } from './debts.js';
import { emergencyFund } from './emergency.js';

export function indicators(state,today) {
  const months = Array.from({length:3},(_,i)=>monthSummary(state,addMonths(today.slice(0,7),-1-i)));
  const active = months.filter(m=>m.income || m.expense);
  const fx = accountValues(state).filter(v=>!v.account.archived && v.account.currency && v.account.currency!==state.settings.currency);
  const debts = {};
  for (const d of debtList(state)) {
    const cur = d.currency || state.settings.currency;
    debts[cur] = (debts[cur] || 0) + debtStatus(state,d,today).left;
  }
  return {
    months:active.length, positive:active.filter(m=>m.net>0).length,
    incomes:active.map(m=>m.income), net:active.reduce((n,m)=>n+m.net,0),
    exposure:fx.some(v=>v.inBase==null) ? null : fx.reduce((n,v)=>n+Math.abs(v.inBase),0),
    debts, fund:emergencyFund(state,today), forecast:accuracy(state,today)
  };
}

// Median monthly values limit the effect of a single exceptional purchase.
// Without marked essentials report total spending only, never infer intent.
export function lifestyleTrend(state,today) {
  const essential = essentialIds(state);
  const months = Array.from({length:6},(_,i)=>{
    const m = monthSummary(state,addMonths(today.slice(0,7),i-6));
    if (m.income<=0 || m.expense<=0) return null;
    const spend = m.byCategory.reduce((sum,c)=>sum+(essential?.has(c.id)?0:c.amount),0);
    return {key:m.key,income:m.income,spend,share:spend/m.income};
  });
  if (months.includes(null)) return null;
  const period = rows=>{
    const median = key=>rows.map(r=>r[key]).sort((a,b)=>a-b)[1];
    return {from:rows[0].key,to:rows[2].key,income:median('income'),spend:median('spend'),share:median('share')};
  };
  const older=period(months.slice(0,3)), newer=period(months.slice(3));
  const monthly=newer.spend-older.spend;
  const flag=!!essential && older.spend>=0 && newer.income>older.income &&
    monthly>0 && newer.spend>=older.spend*1.05 && newer.share>=older.share+0.02-1e-12;
  return {older,newer,monthly,flag,split:!!essential};
}

import { daysInMonth } from './dates.js';

export function monthProgress(state,today) {
  const key=today.slice(0,7), prior=addMonths(key,-1);
  const days=Math.min(Number(today.slice(8)),daysInMonth(prior));
  const full=forRange(state,prior+'-01');
  const actual={...full,tx:full.tx.filter(t=>t.date>=prior+'-01' && t.date<=today)};
  const same={...actual,tx:actual.tx.filter(t=>Number(t.date.slice(8))<=days)};
  const previous=monthSummary(same,prior);
  const {income,expense,net}=monthSummary(actual,key);
  return {days,income,expense,net, change:previous.income || previous.expense ?
    monthSummary(same,key).net-previous.net : null};
}

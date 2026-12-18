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
    close:t.points.at(-1).value, low:t.low.value, days:t.points.filter(p=>p.value<floor).length,
    saved:t.events.reduce((n,e)=>e.kind==='save'?n-e.amount:n,0),
    reached:target ? t.points.find(p=>p.total>=target)?.date || 'Beyond a year' : null
  });
  return {baseline,trial,before:summary(baseline),after:summary(trial),floor};
}

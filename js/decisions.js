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

// What the Android app shows as phone notifications (it asks your server about once an hour,
// api/capture.mjs ?q=alerts). Each alert has an id that stays the same for that day or month,
// so the phone shows it once. Pure and tested (tests/phonealerts.test.js).
// `open`: the screen a tap opens. `bill` ({rule, date}) + `pay` (the button's words): the app shows
// "Paid" and "Tomorrow" (remind me again) under it; only when it can be saved from here (js/phonesaid.js).
//   - a bill due in the next few days (or late, not marked paid), your pay the day before (js/headsup.js)
//   - a category budget at 80% or over
//   - money running low before payday (js/smartwarn.js lowestPoint)
//   - money getting tight within 14 days, with what to move from savings (js/planbrief.js tightAlert;
//     when it shows, the "runs low" one above is left out: one warning, not two)

import { headsUp, headsAlertId, whenWords } from './headsup.js';
import { budgetStatus } from './model.js';
import { lowestPoint } from './smartwarn.js';
import { formatMoney } from './money.js';
import { monthKey, addDays } from './dates.js';
import { shortDay } from './safespend.js';
import { tightAlert } from './planbrief.js';
import { canPay } from './phonesaid.js';

export function phoneAlerts(state, today) {
  const out = [];
  const cur = state.settings?.currency || 'MDL';
  const fmt = (c, x = cur) => formatMoney(c, x, { reveal: true });
  const tomorrow = addDays(today, 1);
  // Bills (a few days ahead, your choice in the Telegram page) and your pay the day before: js/headsup.js.
  for (const x of headsUp(state, today)) {
    const name = x.rule.note || (x.kind === 'pay' ? 'Your pay' : 'A bill');
    // A deposit, a card's cycle or a free trial isn't a bill you mark as paid.
    if (x.kind === 'deposit') { out.push({ id: `${x.id}:${x.days <= 1 ? 'now' : 'soon'}`, title: `${name} matures ${whenWords(x.days, x.on)}`, body: `Pays out ${fmt(x.amount, x.currency)}.`, open: 'accounts' }); continue; }
    if (x.kind === 'trial') { out.push({ id: `${x.id}:${x.days <= 1 ? 'now' : 'soon'}`, title: `Free trial ${name} ends ${whenWords(x.days, x.on)}`, body: `Then it costs ${fmt(x.amount, x.currency)}. Cancel it before that if you don't need it.`, open: 'plan' }); continue; }
    const act = (word) => (canPay(state, x.rule, x.date) ? { bill: { rule: x.rule.id, date: x.date }, pay: word } : {});
    if (x.kind === 'pay') {
      out.push({ id: `pay:${x.rule.id}:${x.date}:${headsAlertId(x).split(':').pop()}`, title: x.days < 0 ? `${name}: did it arrive?` : x.days === 0 ? `${name} comes today` : `${name} ${whenWords(x.days, x.on)}`, body: `${fmt(x.amount, x.currency)}${x.account ? ` into ${x.account.name}` : ''}. ${x.days <= 0 ? 'When it lands, log it here or on Home.' : 'Heads-up from your plan.'}`, open: x.days <= 0 ? 'home' : 'plan', ...(x.days <= 0 ? act('It arrived') : {}) });
      continue;
    }
    const when = x.days < 0 ? `was due ${shortDay(x.on)}` : x.days === 0 ? 'is due today' : x.date === tomorrow || x.days === 1 ? 'is due tomorrow' : `is due ${whenWords(x.days, x.on)}`;
    const stage = x.days < 0 ? 'late' : x.days === 0 ? 'today' : 'soon';
    out.push({ id: `bill:${x.rule.id}:${x.date}:${stage}${stage === 'soon' && x.days > 1 ? 'er' : ''}`, title: `${name} ${when}`, body: `${fmt(x.amount, x.currency)}.${x.short ? ` ${x.account.name} has only ${fmt(Math.max(0, x.short.have), x.currency)}: move money there first.` : ''} Paid it? Say so, and Safe to spend stays right.`, open: 'plan', ...act('Paid') });
  }
  const key = monthKey(today);
  for (const r of budgetStatus(state, key, today).rows) {
    if (r.level === 'over') out.push({ id: `budget:${r.category.id}:${key}:over`, title: `${r.category.name}: over the budget`, body: `${fmt(r.spent)} of ${fmt(r.budget)} this month.`, open: 'budgets' });
    else if (r.level === 'near') out.push({ id: `budget:${r.category.id}:${key}:80`, title: `${r.category.name}: ${Math.round(r.pct * 100)}% of the budget used`, body: `${fmt(r.left)} left for the rest of the month.`, open: 'budgets' });
  }
  const tight = state.tx?.length ? tightAlert(state, today) : null;
  if (tight) out.push({ id: tight.id, title: tight.title, body: tight.body, open: 'plan' });
  const low = tight ? null : lowestPoint(state, today);
  if (low) out.push({ id: `low:${low.date}`, title: `Money runs low around ${shortDay(low.date)}`, body: `After the bills due by then, your cards and cash would be at about ${fmt(Math.round(low.left / 100) * 100)}.`, open: 'plan' });
  return out.slice(0, 8);
}

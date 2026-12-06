// What the Android app shows as phone notifications (it asks your server about once an hour,
// api/capture.mjs ?q=alerts). Each alert has an id that stays the same for that day or month,
// so the phone shows it once. Pure and tested (tests/phonealerts.test.js).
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

export function phoneAlerts(state, today) {
  const out = [];
  const cur = state.settings?.currency || 'MDL';
  const fmt = (c, x = cur) => formatMoney(c, x, { reveal: true });
  const tomorrow = addDays(today, 1);
  // Bills (a few days ahead, your choice in the Telegram page) and your pay the day before: js/headsup.js.
  for (const x of headsUp(state, today)) {
    const name = x.rule.note || (x.kind === 'pay' ? 'Your pay' : 'A bill');
    if (x.kind === 'pay') {
      out.push({ id: `pay:${x.rule.id}:${x.date}:${headsAlertId(x).split(':').pop()}`, title: x.days < 0 ? `${name}: did it arrive?` : x.days === 0 ? `${name} comes today` : `${name} ${whenWords(x.days, x.on)}`, body: `${fmt(x.amount, x.currency)}${x.account ? ` into ${x.account.name}` : ''}. ${x.days <= 0 ? 'When it lands, tap Yes on Home to log it.' : 'Heads-up from your plan.'}` });
      continue;
    }
    const when = x.days < 0 ? `was due ${shortDay(x.on)}` : x.days === 0 ? 'is due today' : x.date === tomorrow || x.days === 1 ? 'is due tomorrow' : `is due ${whenWords(x.days, x.on)}`;
    const stage = x.days < 0 ? 'late' : x.days === 0 ? 'today' : 'soon';
    out.push({ id: `bill:${x.rule.id}:${x.date}:${stage}${stage === 'soon' && x.days > 1 ? 'er' : ''}`, title: `${name} ${when}`, body: `${fmt(x.amount, x.currency)}.${x.short ? ` ${x.account.name} has only ${fmt(Math.max(0, x.short.have), x.currency)}: move money there first.` : ''} Paid it? Confirm it in the app so Safe to spend stays right.` });
  }
  const key = monthKey(today);
  for (const r of budgetStatus(state, key, today).rows) {
    if (r.level === 'over') out.push({ id: `budget:${r.category.id}:${key}:over`, title: `${r.category.name}: over the budget`, body: `${fmt(r.spent)} of ${fmt(r.budget)} this month.` });
    else if (r.level === 'near') out.push({ id: `budget:${r.category.id}:${key}:80`, title: `${r.category.name}: ${Math.round(r.pct * 100)}% of the budget used`, body: `${fmt(r.left)} left for the rest of the month.` });
  }
  const tight = state.tx?.length ? tightAlert(state, today) : null;
  if (tight) out.push({ id: tight.id, title: tight.title, body: tight.body });
  const low = tight ? null : lowestPoint(state, today);
  if (low) out.push({ id: `low:${low.date}`, title: `Money runs low around ${shortDay(low.date)}`, body: `After the bills due by then, your cards and cash would be at about ${fmt(Math.round(low.left / 100) * 100)}.` });
  return out.slice(0, 8);
}

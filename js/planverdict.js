// Plan → Next 90 days: one plain line on top that answers "am I fine?", from the
// cash-flow forecast (js/forecast.js forecast(), days: 90). Pure, tested
// (tests/planverdict.test.js): no state, no DOM.
//
//   planVerdict(f, { floor, savings, currency })
//   -> { tone: 'ok' | 'warn' | 'bad', text } or null when there is nothing to say yet.

import { formatMoney } from './money.js';
import { addDays, dayLabel, MONTHS } from './dates.js';

const shortDay = (iso) => dayLabel(iso).replace(/^\w+, /, '');
// To 100 lei: up for what you need (so it is enough), down for what you have.
const up = (c) => Math.ceil(c / 10000) * 10000;
const down = (c) => Math.floor(c / 10000) * 10000;

export function planVerdict(f, { floor = 0, savings = 0, currency = 'MDL' } = {}) {
  if (!f || !f.low || !f.points?.length) return null;
  // No money counted and nothing planned: no forecast to talk about.
  if (!f.start && !(f.events || []).length && !f.daily) return null;
  const fm = (c) => formatMoney(c, currency);
  const day = shortDay(f.low.date);
  if (f.low.value < 0) {
    const need = up(-f.low.value + Math.max(0, floor));
    const have = down(Math.max(0, savings));
    let fix;
    if (have >= need) fix = `move ${fm(need)} from savings before then.`;
    else if (have > 0) fix = `move ${fm(have)} from savings and spend about ${fm(need - have)} less before then.`;
    else fix = `spend about ${fm(need)} less before then, or plan money coming in.`;
    return { tone: 'bad', text: `Money gets tight around ${day}: ${fix}` };
  }
  if (floor > 0 && f.low.value < floor) {
    return { tone: 'warn', text: `Money gets thin around ${day}: about ${fm(down(f.low.value))} left, under the ${fm(floor)} you like to keep.` };
  }
  const last = f.points.at(-1)?.date || addDays(f.low.date, f.days || 90);
  return { tone: 'ok', text: `You're fine until ${MONTHS[Number(last.slice(5, 7)) - 1]}: your money stays above ${fm(down(f.low.value))}.` };
}

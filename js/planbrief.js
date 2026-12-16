// The plan in a few words, for the Telegram bot, the AI coach and phone alerts.
// Every number comes from the one forecast (timeline.js), so the bot, the coach
// and Plan never disagree. Pure and tested (tests/planbrief.test.js).
//
//   planText(state, today, { days = 30, html })  the next 30 days in at most 5 lines (/plan)
//   weekText(state, today, { html })             "This week: 2 bills (Rent 4 500 Fri), Salary Fri, on track."
//   tightAlert(state, today)                     null, or { id, title, body, text, date, low, amount, from }
//                                                when spending money gets tight within 14 days;
//                                                the id is the day it gets tight, so the same warning is
//                                                sent once (the lowest day can move with each day of
//                                                spending when no income comes inside the 14 days)
//   timelineAt(state, today, date)               { date, spending, total, low, high, events, lowest } (bani)
//
// "Tight" = below zero, or below about 5 days of everyday spending.
// Texts are plain; with `html` names are escaped and the headline is bold (Telegram's HTML).

import { timeline, MAX_DAYS } from './timeline.js';
import { spendingIds } from './forecast.js';
import { accountBalances, knownRates } from './model.js';
import { convert } from './fx.js';
import { formatMoney } from './money.js';
import { forecastDay, floorAmount } from './planmath.js';
import { shortDay } from './safespend.js';
import { addDays, daysBetween, dowIndex, DOW_SHORT, monthLabel } from './dates.js';
import { nextMilestone, aboutWords } from './future.js';

export const TIGHT_DAYS = 14; // how far ahead tightAlert looks
export const CUSHION_DAYS = 5; // below this many days of everyday spending is "tight"

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
// Whole lei, like the bot's other replies.
const money = (state, c, cur) => formatMoney(Math.round(c / 100) * 100, cur === undefined ? state.settings.currency : cur, { reveal: true });

/** "today", "tomorrow", "Fri" (this week), else "3 Jan". */
export function when(date, today) {
  const d = daysBetween(today, date);
  if (d <= 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d < 7) return DOW_SHORT[dowIndex(date)];
  return shortDay(date);
}
/** "on Fri", "on 3 Jan", but "today" / "tomorrow". */
export const onDay = (date, today) => { const w = when(date, today); return w === 'today' || w === 'tomorrow' ? w : `on ${w}`; };
/** "the 3rd". */
export const nth = (date) => {
  const d = Number(String(date).slice(8, 10));
  const s = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
  return `the ${d}${s}`;
};

const cushionOf = (t) => Math.max(0, CUSHION_DAYS * (t.daily || 0));
const bills = (events) => events.filter((e) => e.amount < 0 && (e.kind === 'recurring' || e.kind === 'buy'));
const incomes = (events) => events.filter((e) => e.amount > 0);

/** The next `days` days of spending money in at most 6 short lines (the last: the next round number of all your money). */
export function planText(state, today, { days = 30, html = false } = {}) {
  const t = timeline(state, today, { days });
  const e = html ? esc : (x) => x;
  const f = (c, cur) => e(money(state, c, cur));
  const end = addDays(today, t.points.length - 1);
  const lines = [`${html ? '<b>' : ''}🗓 Next ${days} days${html ? '</b>' : ''}`];
  const cushion = cushionOf(t);
  if (t.belowZero) lines.push(`⚠️ Money runs out around ${when(t.belowZero, today)} (lowest ${f(t.low.value)} ${onDay(t.low.date, today)}).`);
  else if (t.low.date > today && t.low.value < cushion) lines.push(`⚠️ Money gets tight around ${when(t.low.date, today)} (lowest ${f(t.low.value)}).`);
  else lines.push(`✅ You're fine until ${shortDay(end)} (lowest ${f(t.low.value)}${t.low.date > today ? ` ${onDay(t.low.date, today)}` : ''}).`);
  const inc = incomes(t.events)[0];
  lines.push(inc ? `💰 Next income: ${e(inc.label)} +${f(inc.amount)} ${onDay(inc.date, today)}.` : `💰 No income expected in the next ${days} days.`);
  const big = bills(t.events).slice().sort((a, b) => a.amount - b.amount).slice(0, 3).sort((a, b) => a.date.localeCompare(b.date));
  if (big.length) lines.push(`🧾 Biggest bills: ${big.map((b) => `${e(b.label)} ${f(-b.amount, '')} ${when(b.date, today)}`).join(', ')}.`);
  lines.push(`💳 In ${days} days: about ${f(t.end)} on cards and cash.`);
  let nm = null;
  try { nm = nextMilestone(state, today); } catch { nm = null; }
  if (nm) lines.push(`🎯 Next round number: ${f(nm.amount)} ${aboutWords(nm.months)} (${monthLabel(nm.key)}).`);
  return lines.join('\n');
}

/** The week ahead in one line (the Monday brief): bills, incomes, and whether it's on track. */
export function weekText(state, today, { html = false } = {}) {
  let days = 6 - dowIndex(today);
  if (days === 0) days = 7; // on Sunday: the coming week
  const t = timeline(state, today, { days });
  const e = html ? esc : (x) => x;
  const f = (c, cur) => e(money(state, c, cur));
  const parts = [];
  const b = bills(t.events);
  if (b.length) parts.push(`${b.length} bill${b.length === 1 ? '' : 's'} (${b.slice(0, 3).map((x) => `${e(x.label)} ${f(-x.amount, '')} ${when(x.date, today)}`).join(', ')}${b.length > 3 ? `, +${b.length - 3} more` : ''})`);
  else parts.push('no bills');
  for (const x of incomes(t.events).slice(0, 2)) parts.push(`${e(x.label)} +${f(x.amount, '')} ${when(x.date, today)}`);
  const cushion = cushionOf(t);
  if (t.belowZero) parts.push(`money runs out ${when(t.belowZero, today)}`);
  else if (t.low.date > today && t.low.value < cushion) parts.push(`tight around ${when(t.low.date, today)}`);
  else parts.push('on track');
  return `${html ? '<b>📅 This week</b>' : '📅 This week'}: ${parts.join(', ')}.`;
}

// Money outside spending money that could cover a gap: savings and the safety buffer, not crypto.
function reserves(state, today) {
  const spend = spendingIds(state, today);
  const bal = accountBalances(state);
  const base = state.settings.currency;
  const rates = knownRates(state);
  const buffer = state.settings.pay?.on ? state.settings.pay.buffer : null;
  return state.settings.accounts
    .filter((a) => !a.archived && !spend.has(a.id) && a.kind !== 'crypto' && (a.savings || a.kind === 'savings' || a.id === buffer))
    .map((a) => {
      const cur = a.currency || base;
      const have = cur === base ? bal[a.id] || 0 : convert(bal[a.id] || 0, cur, base, rates);
      return { acc: a, have: have || 0, same: cur === base };
    })
    .sort((x, y) => (y.same - x.same) || (y.have - x.have));
}

/**
 * Spending money gets tight within 14 days (below zero, or below ~5 days of everyday spending):
 * when, the lowest point, and how much to move from which savings account (rounded up to 100 lei).
 */
export function tightAlert(state, today) {
  const t = timeline(state, today, { days: TIGHT_DAYS });
  const cushion = cushionOf(t);
  const low = t.low;
  if (!(low.date > today) || (low.value >= 0 && low.value >= cushion)) return null;
  const hit = t.points.find((p) => p.date > today && (p.value < 0 || p.value < cushion)) || { date: low.date, value: low.value };
  const cross = hit.date;
  const amount = Math.ceil(Math.max(1, cushion - low.value) / 10000) * 10000;
  const moveOn = addDays(cross, -2) > today ? addDays(cross, -2) : today;
  const from = reserves(state, today).find((r) => r.have >= amount) || null;
  const f = (c) => money(state, c);
  const title = hit.value < 0 ? `Money runs out on ${nth(cross)}` : `Money gets tight on ${nth(cross)}`;
  const by = moveOn === today ? 'today' : `on ${nth(moveOn)}`;
  const body = from
    ? `Move ${f(amount)} from ${from.acc.name} ${by}. Lowest point: ${f(low.value)} on ${nth(low.date)}.`
    : `You'd need about ${f(amount)} more ${by === 'today' ? 'today' : `by ${nth(moveOn)}`}. Lowest point: ${f(low.value)} on ${nth(low.date)}.`;
  return { id: `tight:${cross}`, title, body, text: `⚠️ ${title}. ${body}`, date: cross, low: low.value, lowDate: low.date, amount, moveOn, from: from?.acc.id || null };
}

/** The forecast on one day (for the coach): spending money, all money, the likely range, what happens that day. */
export function timelineAt(state, today, date) {
  if (!isDay(date)) return { error: 'date must be YYYY-MM-DD' };
  const days = daysBetween(today, date);
  if (days < 0) return { error: 'that day is in the past: look at the records instead' };
  if (days > MAX_DAYS) return { error: `the forecast reaches ${MAX_DAYS} days ahead` };
  const t = timeline(state, today, { days, keep: floorAmount(state, today) });
  const detail = forecastDay(t, days);
  const p = t.points[t.points.length - 1];
  return {
    date,
    opening: detail.opening,
    everyday: -(detail.rows.find(e => e.kind === 'daily')?.amount || 0),
    spending: p.value,
    total: p.total,
    low: p.low,
    high: p.high,
    events: t.events.filter((e) => e.date === date).map((e) => ({ label: e.label, amount: e.amount, all: e.all, kind: e.kind })),
    lowest: t.low,
  };
}

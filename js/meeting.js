// The 5-minute money meeting (pure, tested: tests/meeting.test.js). Once a week it walks you
// through what to check, what to decide and what is next, one step at a time. No AI: every
// line comes from the app's own numbers.
import { verdict, nextSteps } from './nextsteps.js';
import { safeToSpend } from './safespend.js';
import { inboxItems, inboxCounts, minutesFor } from './inbox.js';
import { weekAhead, weekStart } from './homeheading.js';
import { formatMoney } from './money.js';
import { dayLabel } from './dates.js';

/** Is this week's meeting still to do? (meta.meetingWeek = the Monday of the last one, this device.) */
export const meetingDue = (state, today) => (state.meta?.meetingWeek || '') < weekStart(today);
export function markMeeting(state, today) { state.meta.meetingWeek = weekStart(today); }

/**
 * The steps, in order: [{ id, kicker, title, lines: [text], go?: { tab, label } }].
 * Always five: where you stand, to check, this week's bills and income, one thing to decide, what is next.
 */
export function meetingSteps(state, today) {
  const fmt = (c) => formatMoney(c, state.settings.currency);
  const v = verdict(state, today);
  const sf = safeToSpend(state, today);
  const items = inboxItems(state, today);
  const counts = inboxCounts(items);
  const wk = weekAhead(state, today, 7);
  const late = wk.rows.filter((r) => r.late && r.kind === 'bill');
  const bills = wk.rows.filter((r) => r.kind === 'bill');
  const incomes = wk.rows.filter((r) => r.kind === 'income' || r.kind === 'invoice');
  const steps = nextSteps(state, today, { max: 3 });
  const top = steps[0];
  const row = (r) => `${r.late ? 'Late: ' : ''}${r.name || (r.kind === 'income' ? 'Income' : 'Bill')} · ${formatMoney(r.amount, r.currency)} · ${dayLabel(r.date)}`;
  return [
    { id: 'stand', kicker: '1 of 5 · Where you stand', title: v.title, lines: [v.sub, `Safe to spend today: ${fmt(Math.max(0, sf.leftToday ?? sf.perDay ?? 0))}, for ${sf.days} day${sf.days === 1 ? '' : 's'} until ${dayLabel(sf.payday)}.`].filter(Boolean), go: { tab: 'home', label: 'Open Home' } },
    { id: 'check', kicker: '2 of 5 · What to check', title: counts.total ? `${counts.total} thing${counts.total === 1 ? '' : 's'} to check, about ${minutesFor(items)} min` : 'Nothing to check',
      lines: counts.total ? [counts.records ? `${counts.records} record${counts.records === 1 ? '' : 's'} came in by themselves` : '', counts.duplicates ? `${counts.duplicates} maybe logged twice` : '', counts.balances ? `${counts.balances} balance${counts.balances === 1 ? '' : 's'} to compare with the bank` : '', counts.data + counts.unusual + counts.links ? `${counts.data + counts.unusual + counts.links} other` : ''].filter(Boolean) : ['Your records and balances are in order.'],
      ...(counts.total ? { go: { tab: 'tocheck', label: 'Open To check' } } : {}) },
    { id: 'week', kicker: '3 of 5 · This week', title: bills.length || incomes.length ? `${bills.length} bill${bills.length === 1 ? '' : 's'} (${fmt(wk.bills)})${incomes.length ? ` and ${fmt(wk.income + wk.invoices)} coming in` : ''}` : 'Nothing due this week',
      lines: [...(late.length ? [`${late.length} already late.`] : []), ...[...bills, ...incomes].slice(0, 6).map(row)], ...(bills.length || incomes.length ? { go: { tab: 'plan', label: 'Open Plan' } } : {}) },
    { id: 'decide', kicker: '4 of 5 · One thing to decide', title: top ? top.title : 'Nothing needs a decision', lines: top ? [top.text || top.sub || ''].filter(Boolean) : ['No step is waiting on Home.'], ...(top ? { go: { tab: 'home', label: 'Do it on Home' } } : {}) },
    { id: 'next', kicker: '5 of 5 · What is next', title: steps.length > 1 ? 'After that' : 'You are done for this week',
      lines: steps.length > 1 ? steps.slice(1).map((s) => s.title) : ['See you next week. Logging every day keeps the next meeting short.'] },
  ];
}

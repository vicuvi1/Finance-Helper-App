// Home's first answer: one sentence on how you're doing, then up to three
// things worth doing today ("Do this next"). Pure and tested
// (tests/nextsteps.test.js); app.js renders them and handles the taps.
// A step is { id, icon, title, text, btn, act, data, level } — `id` names the
// exact thing (bill and date, invoice…), so "Later" hides only that one, and
// only until tomorrow.

import { personalMonth, savingsJar, mainGoal, goalStatus, accountBalances } from './model.js';
import { safeToSpend, limitStatus, suggestLimit, shortDay } from './safespend.js';
import { payStatus } from './payyourself.js';
import { spendingIds, spentFrom } from './forecast.js';
import { dueItems, upcomingItems, regularCandidates } from './recurring.js';
import { invoiceStatus, invoiceTotal } from './invoices.js';
import { rateAdvice, heldIn } from './fxsmart.js';
import { monthKey, addMonths, addDays, daysBetween, monthLabel, DOW_LONG, dowIndex } from './dates.js';
import { formatMoney } from './money.js';
import { smartSteps } from './smartwarn.js';
import { monthToClose } from './closemonth.js';
import { inboxItems, balancesDue, weekOf, minutesFor } from './inbox.js';
import { nameGroups } from './shopnames.js';
import { budgetAutoOn } from './budgetauto.js';
import { isDue as checkinDue, checkinData } from './checkin.js';
import { suggestBudgets } from './budgetsuggest.js';
import { roundDue, dueSteps } from './ai.js';
import { paydayPlan, spikes, billChecks } from './coachplus.js';
import { fxGaps } from './fxgap.js';
import { taxPlan } from './future.js';
import { checkinDue as planCheckDue, forecastBias } from './monthcheck.js';
import { odds, oddsWords } from './outlook.js';
import { unusedCards } from './homecards.js';
import { debtList, debtStatus } from './debts.js';
import { subscriptionTable } from './subtable.js';
import { portfolioSummary } from './portfolio.js';

const pctOf = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

// "A good month so far" + "You kept 62% of what came in · payday in 4 days · nothing due this week".
export function verdict(state, today) {
  const fmt = (c) => formatMoney(c, state.settings.currency);
  const key = monthKey(today);
  const p = personalMonth(state, key);
  const sf = safeToSpend(state, today);
  const goal = savingsJar(state)?.savings ? savingsJar(state).pct : null;
  const week = [...dueItems(state, today), ...upcomingItems(state, today, 7)].filter((x) => x.rule.type !== 'income');
  const parts = [];
  if (p.personalIncome > 0) parts.push(p.kept >= 0 ? `you kept ${pctOf(p.kept, p.personalIncome)}% of what came in` : `${fmt(-p.kept)} more went out than came in`);
  else if (p.personalSpent > 0) parts.push(`${fmt(p.personalSpent)} spent, nothing came in yet`);
  const toPay = daysBetween(today, sf.payday);
  if (sf.paydayFrom && toPay > 0) parts.push(toPay === 1 ? 'payday tomorrow' : `payday in ${toPay} days`);
  parts.push(week.length ? `${week.length} bill${week.length === 1 ? '' : 's'} this week` : 'nothing due this week');
  const sub = parts.join(' · ').replace(/^./, (c) => c.toUpperCase());

  let title;
  let tone = 'good';
  if (!state.tx.length) { title = 'Let\'s set up your month'; tone = 'calm'; }
  else if (sf.pool <= 0 && sf.billsCovered) { title = 'Bills covered, savings next'; tone = 'calm'; }
  else if (sf.pool <= 0) { title = `Bills and savings first until ${shortDay(sf.payday)}`; tone = 'warn'; }
  else if (sf.limit && sf.limit.left < 0) { title = 'Over your limit this month'; tone = 'bad'; }
  else if (sf.leftToday < 0) { title = 'A bit over today'; tone = 'warn'; }
  else if (sf.limit && sf.limit.projected > sf.limit.amount) { title = 'Spending faster than your limit'; tone = 'warn'; }
  else if (p.personalIncome > 0 && p.kept < 0) { title = 'Spending more than came in'; tone = 'warn'; }
  else if (p.personalIncome > 0 && goal != null && pctOf(p.kept, p.personalIncome) >= goal) title = 'A good month so far';
  else if (p.personalIncome > 0) title = 'On track this month';
  else { title = 'Quiet so far this month'; tone = 'calm'; }
  return { title, sub, tone };
}

export function nextSteps(state, today, { hidden = {}, max = 3, demo = false, coach = false } = {}) {
  const fmt = (c) => formatMoney(c, state.settings.currency);
  const key = monthKey(today);
  const out = [];
  const add = (s) => { if (hidden[s.id] !== today) out.push(s); };
  const sf = safeToSpend(state, today);

  // 0. Once: check which accounts count as spending money, when the app had
  // to guess (business money left out, a wallet marked as savings counted).
  if (!(Array.isArray(state.settings.spendFrom) && state.settings.spendFrom.length)) {
    const accs = state.settings.accounts.filter((a) => !a.archived);
    const ids = spendingIds(state, today);
    const bal = accountBalances(state);
    const biz = accs.filter((a) => a.kind === 'business' && (bal[a.id] || 0) > 0 && !ids.has(a.id));
    const guessed = spentFrom(state, today).map((x) => accs.find((a) => a.id === x.id)).filter((a) => a && ids.has(a.id) && (a.savings || a.kind === 'savings'));
    if (biz.length || guessed.length) {
      const names = accs.filter((a) => ids.has(a.id)).map((a) => a.name);
      add({ id: 'spend:check', level: 'do', icon: '👛', title: 'Check your spending money',
        text: `Safe to spend counts ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.${biz.length ? ` ${biz.map((a) => a.name).join(', ')} is work money, so it's left out.` : ''}`,
        btn: 'Check', act: 'spend-setup' });
    }
  }

  // 0b. No regular income in Plan, but the log shows one: confirm it, so the forecast
  // and Safe to spend know when money comes in (otherwise they only see it going out).
  if (!state.settings.pay?.on && !(state.recurring || []).some((r) => r.type === 'income' && !r.paused && r.every !== 'once')) {
    const reg = regularCandidates(state, today);
    const inc = reg.filter((c) => c.type === 'income');
    if (inc.length) {
      add({ id: 'regular:confirm', level: 'do', icon: '📅', title: 'Confirm your regular income',
        text: `About ${fmt(inc[0].amount)} comes in around day ${inc[0].day} every month${reg.length > 1 ? `, plus ${reg.length - 1} more thing${reg.length > 2 ? 's' : ''} that look regular` : ''}. Confirm it and your plan counts it on its day.`,
        btn: 'Confirm', act: 'regular-open' });
    }
  }

  // 1. This month's salary is due.
  const pay = payStatus(state, today);
  if (pay.on && pay.due) {
    add(pay.short
      ? { id: `pay:${key}`, level: 'bad', icon: '💼', title: 'Salary day, but the buffer is short', text: `It holds ${fmt(Math.max(0, pay.bufferBalance))}, ${pay.days?.length > 1 ? 'this part of the salary' : 'the salary'} is ${fmt(pay.partAmount ?? pay.amount)}.`, btn: 'Change salary', act: 'pay-setup' }
      : { id: `pay:${key}`, level: 'do', icon: '💼', title: `Pay yourself ${fmt(pay.partAmount ?? pay.amount)}`, text: `${pay.days?.length > 1 ? `Part ${pay.part + 1} of ${pay.days.length} of this month's salary` : "This month's salary"}, from your buffer. It still covers ${Math.max(0, Math.floor(pay.runway * 10) / 10)} months.`, btn: 'Pay now', act: 'pay-now' });
  }

  // 1b. Payday: "Did your pay arrive?" Yes logs it (rec-log, in the account's currency, after the
  // conversion fee), "Different amount" opens the record first, Later asks again tomorrow.
  const paid = dueItems(state, today).filter((x) => x.rule.type === 'income' && x.on >= addDays(today, -7));
  paid.sort((a, b) => Number(Boolean(b.rule.pay)) - Number(Boolean(a.rule.pay)) || a.on.localeCompare(b.on));
  for (const { rule, date, on, amount } of paid.slice(0, 2)) {
    const acc = state.settings.accounts.find((a) => a.id === rule.account);
    const what = `${formatMoney(amount ?? rule.amount, rule.currency)}${acc ? ` into ${acc.name}` : ''}`;
    add({ id: `payday:${rule.id}:${date}`, level: 'do', icon: '💵', title: rule.pay ? 'Did your pay arrive?' : `Did ${rule.note || 'this income'} arrive?`,
      text: `${rule.note && rule.pay ? `${rule.note}: ` : ''}${what}, ${on === today ? 'due today' : `due ${shortDay(on)}`}.`,
      btn: 'Yes, log it', act: 'rec-log', data: { id: rule.id, date },
      alt: { btn: 'Different amount', act: 'rec-log-edit', data: { id: rule.id, date } } });
  }

  // 2. Bills due today and tomorrow. Late ones (not marked paid) are on Home's "To confirm" card
  // with Confirm / Skip, so they aren't said twice.
  // A bill moved to another day or given another amount for one month counts as moved (x.on, x.amount).
  const bills = [...dueItems(state, today).filter((x) => (x.on || x.date) >= today), ...upcomingItems(state, today, 1)].filter((x) => x.rule.type !== 'income');
  for (const { rule, date, on: on0, amount } of bills.slice(0, 2)) {
    const on = on0 || date;
    const late = on < today;
    add({ id: `bill:${rule.id}:${date}`, level: late ? 'bad' : 'do', icon: '🔔', title: `${late ? 'Late: ' : ''}${rule.note || 'Bill'} ${formatMoney(amount ?? rule.amount, rule.currency)}`,
      text: late ? `Was due ${shortDay(on)}. Paid it? Mark it so the numbers stay right.` : on === today ? 'Due today.' : 'Due tomorrow.',
      btn: 'Paid', act: 'rec-log', data: { id: rule.id, date } });
  }

  // 2a. Credit card billing cycles: due within 3 days or utilization >= 70%.
  for (const d of debtList(state)) {
    const st = debtStatus(state, d, today);
    if (st.done || !st.cycle) continue;
    const pct = st.cycle.utilization != null ? Math.round(st.cycle.utilization * 100) : null;
    if (st.cycle.daysToDue >= 0 && st.cycle.daysToDue <= 3) {
      add({
        id: `ccdue:${d.id}:${st.cycle.nextDue}`,
        level: st.cycle.daysToDue <= 1 ? 'bad' : 'do',
        icon: '💳',
        title: `${d.name} payment ${st.cycle.daysToDue === 0 ? 'due today' : st.cycle.daysToDue === 1 ? 'due tomorrow' : `due in ${st.cycle.daysToDue} days`}`,
        text: `Balance ${formatMoney(st.left, st.currency)}${pct != null ? ` (${pct}% of limit)` : ''} · planned payment ${formatMoney(st.payment, st.currency)} to keep your grace period.`,
        btn: 'See debts', go: '#plan',
      });
    } else if (pct != null && pct >= 70) {
      add({
        id: `ccutil:${d.id}:${key}`,
        level: 'warn',
        icon: '💳',
        title: `${d.name} at ${pct}% of credit limit`,
        text: `${formatMoney(st.left, st.currency)} used of ${formatMoney(st.cycle.limit, st.currency)} (${formatMoney(st.cycle.available, st.currency)} left). Next due ${shortDay(st.cycle.nextDue)}.`,
        btn: 'See debts', go: '#plan',
      });
    }
  }

  // 2a2. Free trials ending within 3 days (kill-switch warning).
  for (const x of subscriptionTable(state, today).trials || []) {
    if (!x.trial?.urgent) continue;
    const when = x.trial.days === 0 ? 'ends today' : x.trial.days === 1 ? 'ends tomorrow' : `ends in ${x.trial.days} days`;
    add({
      id: `trial:${x.id}:${x.trial.ends}`,
      level: x.trial.days <= 1 ? 'bad' : 'do',
      icon: '⏳',
      title: `Free trial ${when}: ${x.name}`,
      text: `Will bill ${formatMoney(x.rule.amount, x.rule.currency)} on ${shortDay(x.trial.ends)} unless cancelled.`,
      btn: 'See trials', go: '#plan',
    });
  }

  // 2a3. Bank term deposits maturing within 14 days.
  for (const d of portfolioSummary(state, today).maturingSoon || []) {
    const when = d.daysToMaturity === 0 ? 'today' : d.daysToMaturity === 1 ? 'tomorrow' : `in ${d.daysToMaturity} days`;
    add({
      id: `depmat:${d.asset.id}:${d.maturityDate}`,
      level: 'do',
      icon: '🏦',
      title: `${d.asset.name} matures ${when}`,
      text: `Payout ${formatMoney(d.maturityPayout, d.currency)}${d.netInterest > 0 ? ` (includes +${formatMoney(d.netInterest, d.currency)} net interest)` : ''} on ${shortDay(d.maturityDate)}.`,
      btn: 'See portfolio', go: '#accounts',
    });
  }

  // 2b. Client money mixed with your spending money: pay yourself a salary.
  if (!pay.on && pay.suggest?.amount > 0 && !state.meta?.payHide) {
    const bal = accountBalances(state);
    const biz = state.settings.accounts.find((a) => !a.archived && a.kind === 'business' && (bal[a.id] || 0) > 0);
    add({ id: 'pay:invite', level: 'nice', icon: '💸', title: `Pay yourself ${fmt(pay.suggest.amount)} a month`,
      text: `Client money comes in lumps. Keep it${biz ? ` in ${biz.name}` : ' in one account'} and move yourself a fixed salary: every month looks the same, and you see how long you'd be fine without clients.`,
      btn: 'Set it up', act: 'pay-setup' });
  }

  // 2c. The "To check" inbox (js/inbox.js): records that came in by themselves, statement rows
  // not in the app yet, possible duplicates. One look, one tap each. (Balances: 2g.)
  const inbox = inboxItems(state, today).filter((x) => x.group !== 'balances' && x.kind !== 'unusual'); // unusual records wait in To check, no Home nudge
  if (inbox.length) {
    const rec = inbox.filter((x) => x.kind === 'record');
    const only = rec.length === inbox.length;
    add({ id: `tocheck:${inbox.length}`, level: 'do', icon: '📲', title: only ? `${rec.length} payment${rec.length === 1 ? '' : 's'} to check` : `${inbox.length} thing${inbox.length === 1 ? '' : 's'} to check`,
      text: only ? `Recorded by themselves${rec[0].title ? ` (latest: ${rec[0].title})` : ''}. Right category and card? One tap each.` : `Payments that came in by themselves, statement rows and possible duplicates, in one list. About ${minutesFor(inbox)} min.`,
      btn: 'Check', act: 'tocheck-open' });
  }

  // 2g. Once a week: compare the balances with the bank (any account not compared for 7+ days).
  // The id changes every week, so "Later" hides it for today only; opening it counts for the week
  // (meta.balanceWeek, device-only). Off with the reality check's reminder (settings.checkupOn).
  const wk = weekOf(today);
  const bal = balancesDue(state, today);
  if (bal.length && state.settings.checkupOn !== false && state.meta?.balanceWeek !== wk) {
    add({ id: `balances:${wk}`, level: 'do', icon: '⚖️', title: 'Check your balances (2 minutes)',
      text: `${bal.slice(0, 3).map((d) => d.account.name).join(', ')}${bal.length > 3 ? ` and ${bal.length - 3} more` : ''}: not compared with the bank for a week. One tap when it matches.`,
      btn: 'Check', act: 'tocheck-open', data: { group: 'balances' } });
  }

  // 2f. The same shop written several ways ("LINELLA SRL 123", "Linella"): one name each.
  const shops = nameGroups(state);
  if (shops.length) add({ id: `shops:${shops.length}`, level: 'nice', icon: '🏷️', title: `${shops.length} shop${shops.length === 1 ? '' : 's'} written different ways`, text: `${shops[0].variants.slice(0, 3).map((v) => `"${v.note}"`).join(', ')}… One name each, so reports group them right.`, btn: 'Tidy', act: 'shops-open' });

  // 2e. The 10-minute Sunday check-in (Saturday to Monday, until done).
  if (checkinDue(state, today)) {
    const d = checkinData(state, today);
    add({ id: `checkin:${d.week}`, level: 'nice', icon: '☕', title: 'Your 10-minute week check-in', text: d.todo ? `Your week in one number, then ${d.todo} thing${d.todo === 1 ? '' : 's'} to tidy and what's coming next week.` : 'Your week in one number, and what\'s coming next week. Nothing to tidy.', btn: 'Start', act: 'checkin-open' });
  }

  // 2d. Budgets that set themselves: what changed this month (once), or the offer to turn it on.
  const ba = state.settings.budgetAutoLast;
  if (budgetAutoOn(state) && ba?.month === key && ba.changes?.length && state.meta?.budgetAutoSeen !== key) {
    const list = ba.changes.slice(0, 3).map((c) => `${c.name} ${fmt(c.to)}`).join(', ');
    add({ id: `budgetauto:${key}`, level: 'nice', icon: '🔄', title: `Budgets for ${monthLabel(key).split(' ')[0]} are set`, text: `From your last 3 months: ${list}${ba.changes.length > 3 ? ` and ${ba.changes.length - 3} more` : ''}.`, btn: 'See them', act: 'budget-auto-seen', alt: { btn: 'Put the old ones back', act: 'budget-auto-undo' } });
  } else if (!budgetAutoOn(state) && !state.settings.categories.some((c) => c.budget > 0) && Number(today.slice(8)) <= 10) {
    const sug = suggestBudgets(state, today);
    if (sug.length >= 3) add({ id: `budgetoffer:${key}`, level: 'nice', icon: '🎯', title: 'Budgets that set themselves', text: `Each category gets the average of your last 3 months (e.g. ${sug[0].name} ${fmt(sug[0].suggested)}), updated on the 1st. You get a warning at 80%.`, btn: 'Turn on', act: 'budget-auto-on' });
  }

  // 3. A client is late paying.
  for (const inv of (state.invoices || []).filter((i) => invoiceStatus(i, today) === 'overdue').slice(0, 1)) {
    const who = (state.people || []).find((p) => p.id === inv.client)?.name || 'A client';
    add({ id: `inv:${inv.id}`, level: 'do', icon: '🧾', title: `${who} owes you ${formatMoney(invoiceTotal(inv), inv.currency)}`,
      text: `${inv.number || 'Invoice'} was due ${shortDay(inv.due)}, ${daysBetween(inv.due, today)} days ago. A short reminder usually does it.`, btn: 'Open', go: 'people' });
  }

  // 4. Your spending limit: going too fast.
  const lim = limitStatus(state, today);
  if (lim && lim.left >= 0 && lim.projected > lim.amount) {
    add({ id: `pace:${key}`, level: 'warn', icon: '🚦', title: 'Slow down a little', text: `At this pace you'd spend ${fmt(lim.projected)} this month, over your ${fmt(lim.amount)} limit. Keep to ${fmt(lim.perDay)} a day and you're fine.`, btn: 'See limit', act: 'limit-setup' });
  }
  // 4a. Close last month (days 1–15, until it is checked).
  const toClose = monthToClose(state, today);
  if (toClose) add({ id: `close:${toClose}`, level: 'do', icon: '✅', title: `Close ${monthLabel(toClose).split(' ')[0]} in 5 minutes`, text: 'Check the accounts, file what is in Other, look at subscriptions, see the recap. Then the month is marked as checked.', btn: 'Start', act: 'cm-open', data: { key: toClose } });
  // 4b. Smart warnings (js/smartwarn.js): logged twice, a category well ahead of usual, a price rise, a forgotten subscription.
  for (const w of smartSteps(state, today)) add(w);


  // 5. Savings plan not moved yet (without a salary from a buffer).
  if (sf.savingsLeft > 0 && Number(today.slice(8)) >= 3 && sf.liquid > sf.savingsLeft) {
    const jar = savingsJar(state);
    add({ id: `save:${key}`, level: 'do', icon: '🏦', title: `Move ${fmt(sf.savingsLeft)} to savings`, text: `What's left of this month's ${jar?.pct || ''}% plan. Moved money is safe from everyday spending.`, btn: 'Move it', act: 'step-save', data: { amount: sf.savingsLeft } });
  }

  // 6. Last month's recap (first week of the month).
  const prev = addMonths(key, -1);
  if (Number(today.slice(8)) <= 7 && !(state.meta?.recapSeen || {})[prev] && state.tx.some((t) => monthKey(t.date) === prev)) {
    add({ id: `recap:${prev}`, level: 'nice', icon: '✨', title: `Your ${monthLabel(prev).split(' ')[0]} recap is ready`, text: 'Where the money went, what went well, and one thing to try this month.', btn: 'Watch', act: 'recap-open', data: { key: prev } });
  }

  // 6b. Last month against its forecast (js/monthcheck.js): the 1st to the 7th, until seen.
  const pc = planCheckDue(state, today);
  if (pc) {
    add({ id: `plancheck:${pc.month}`, level: 'nice', icon: '📐', title: `${monthLabel(pc.month).split(' ')[0]}: plan vs what happened`, text: pc.words, btn: 'See it', act: 'plancheck-open', data: { key: pc.month } });
  }

  // 6c. The forecast misses the same way month after month (monthcheck.js forecastBias): one fix.
  const lean = forecastBias(state, today, fmt)[0];
  if (lean) {
    const lim = state.settings.limit?.on;
    add(lean.kind === 'income'
      ? { id: `bias:income:${lean.months.at(-1)}`, level: 'nice', icon: '🎯', title: 'Your plan expects more income than comes', text: lean.words, btn: 'Check your pay', act: 'pay-open' }
      : { id: `bias:spend:${lean.months.at(-1)}`, level: 'nice', icon: '🎯', title: 'You spend more than the plan expects', text: lean.words, ...(lim ? { btn: 'See the plan', go: '#plan' } : { btn: 'Set a limit', act: 'limit-setup' }) });
  }

  // 6d. Early warning (js/outlook.js odds): the plan itself holds for the next 30 days, but in
  // more than one future in four your spending money dips under your floor (or under zero).
  const od = odds(state, today, { days: 30, runs: 200 });
  if (od && od.stay < 0.75 && od.plan.low >= od.floor && od.worst) {
    add({ id: `risk:${key}`, level: 'do', icon: '🎲', title: `${oddsWords(1 - od.stay)} chance you dip below ${od.floor > 0 ? 'your floor' : 'zero'} this month`,
      text: `The plan holds, but your spending varies from day to day. It is tightest around ${DOW_LONG[dowIndex(od.worst.date)]}, ${Number(od.worst.date.slice(8))} ${monthLabel(od.worst.date.slice(0, 7)).split(' ')[0]}.`, btn: 'See the forecast', go: '#plan' });
  }

  // 7. Nothing logged for a while.
  const last = state.tx.filter((t) => t.type !== 'transfer' && t.date <= today).map((t) => t.date).sort().at(-1);
  if (last && daysBetween(last, today) >= 3) {
    add({ id: `log:${today}`, level: 'do', icon: '✍️', title: `Nothing logged since ${DOW_LONG[dowIndex(last)]}`, text: 'Add what you spent since, so Safe to spend stays true.', btn: 'Add', act: 'add' });
  }

  // 8. A good day to change dollars.
  const usd = state.settings.currency !== 'USD' ? rateAdvice(state, 'USD', today) : null;
  const held = usd?.verdict === 'high' ? heldIn(state, 'USD', accountBalances(state)) : 0;
  if (held > 0) {
    add({ id: `usd:${today}`, level: 'nice', icon: '💵', title: 'Good day to change dollars', text: `1 USD = ${usd.rate.toFixed(2)} ${state.settings.currency}, higher than ${Math.round(usd.pct * 100)}% of the last 90 days. You hold ${formatMoney(held, 'USD')}.`, btn: 'Rates', go: 'rates' });
  }

  // 9. A goal is nearly there.
  const g = mainGoal(state);
  const gs = g?.target ? goalStatus(state, today, g) : null;
  if (gs && gs.ratio >= 0.9 && gs.remaining > 0) {
    add({ id: `goal:${g.id || 'main'}:${key}`, level: 'nice', icon: g.emoji || '🎯', title: `${g.name} is ${Math.floor(gs.ratio * 100)}% there`, text: `${fmt(gs.remaining)} to go. One more push.`, btn: 'Goals', go: 'goals' });
  }

  // 10. No limit yet, and enough history to suggest one.
  if (!lim) {
    const usual = suggestLimit(state, today);
    if (usual > 0) add({ id: 'limit:suggest', level: 'nice', icon: '🚦', title: 'Set a spending limit', text: `You usually spend about ${fmt(usual)} a month on everyday things. A limit turns it into a daily amount.`, btn: 'Set it', act: 'limit-setup' });
  }

  // 10b. Signed in to your server: on the 1st–5th, download this month's backup to keep (once a month).
  if (!demo && state.meta?.lastSync && Number(today.slice(8)) <= 5 && state.meta?.heldBackup !== key && state.tx.length >= 20) {
    add({ id: `heldbackup:${key}`, level: 'nice', icon: '💾', title: 'Download this month\'s backup', text: 'Your server keeps 30 days of backups. Once a month, keep one yourself too: one file, locked with a password if you like.', btn: 'Download', act: 'srv-download-latest' });
  }

  // 10c. The AI coach is on and its weekly round of questions about your records is due.
  const coachQs = demo ? 0 : roundDue(state, today);
  if (coachQs) add({ id: `coach:${today}`, level: 'do', icon: '🧠', title: `Your coach has ${coachQs} question${coachQs === 1 ? '' : 's'} about your records`, text: 'Was it real? What was it? A minute a week keeps every number right.', btn: 'Answer', act: 'coach-open' });

  // 10d. A step of a plan you made with the coach is due: did you do it?
  const planDue = dueSteps(state, today)[0];
  if (planDue) add({ id: `plan:${planDue.step.id}`, level: 'do', icon: '🧭', title: `Plan step: ${planDue.step.text}`, text: `From "${planDue.plan.title}". Done? Tick it on the coach page, or ask the coach to re-plan.`, btn: 'Open coach', act: 'coach-open' });

  // 10e. A bill is due in the next 2 days and its card holds less: move the gap in one tap.
  for (const b of billChecks(state, today).slice(0, 1)) {
    add({ id: `billcover:${b.ruleId}:${b.date}`, level: 'warn', icon: '⚠️', title: `${b.note} needs ${formatMoney(b.amount, b.currency)} ${b.date === today ? 'today' : `on ${shortDay(b.date)}`}`, text: `${b.accountName} before this bill: ${formatMoney(b.has, b.currency)}. Gap: ${formatMoney(b.gap, b.currency)}.${b.from ? ` Move ${formatMoney(b.short, b.currency)} from ${b.fromName}?` : ' Top it up before it hits.'}`, btn: b.from ? `Move ${formatMoney(b.short, b.currency)}` : 'Open accounts', ...(b.from ? { act: 'coach-bill-cover', data: { rule: b.ruleId, date: b.date } } : { go: 'accounts' }) });
  }

  // 10f. An account went far below zero while money in another currency would cover it: a missing exchange.
  for (const g of fxGaps(state, today).slice(0, 1)) {
    add({ id: `fxgap:${g.account}:${g.since}`, level: 'bad', icon: '💱', title: `${g.accountName} is at −${formatMoney(g.deficit, g.currency)}: an exchange may be missing`, text: `${g.fromName} still has ${formatMoney(g.amount, g.fromCurrency)}${g.all ? '' : ' that would cover it'}. Did you change it into ${g.currency}? One tap adds the exchange; then you check what arrived.`, btn: 'Add the exchange', act: 'coach-fx-gap', data: { acc: g.account, from: g.from } });
  }

  // 10g. A tax deadline in the next 14 days (only once you picked a tax situation).
  if (state.settings.tax?.profile && state.settings.tax.profile !== 'none') {
    const tp = taxPlan(state, today);
    if (tp?.next && tp.next.days <= 14) add({ id: `taxdue:${tp.next.date}`, level: 'warn', icon: '🧾', title: `${tp.next.label}: ${tp.next.days === 0 ? 'today' : `in ${tp.next.days} day${tp.next.days === 1 ? '' : 's'}`}`, text: `About ${formatMoney(tp.soFar)} for this year so far. Check the tagged records and file it in time.`, btn: 'Open taxes', go: 'taxes' });
  }

  // 10f. With the coach: money just came in (plan it before it melts), or a category runs hot.
  if (coach) {
    const pay = paydayPlan(state, today);
    if (pay) add({ id: `payday:${pay.id}`, level: 'do', icon: '💸', title: `${formatMoney(pay.amount)} came in: give it a plan`, text: 'Bills first, then savings, then what you live on. The coach splits it and you Accept.', btn: 'Plan it', act: 'coach-ask', data: { prompt: `Money just came in: ${formatMoney(pay.amount)} (${pay.note}, ${pay.date}). Show the payday card, explain the split in under 80 words, then propose_move_money for the savings part. End with suggest_replies.`, label: 'Plan the money that came in' } });
    const hot = spikes(state, today)[0];
    if (hot) add({ id: `spike:${hot.category}:${key}`, level: 'warn', icon: '🔥', title: `${hot.name} is ${hot.pct}% above your usual pace`, text: `${formatMoney(hot.spent)} so far against about ${formatMoney(hot.usual)} by this day. What happened?`, btn: 'Ask the coach', act: 'coach-ask', data: { prompt: `My ${hot.name} spending is ${hot.pct}% above my usual pace this month (${formatMoney(hot.spent)} so far, about ${formatMoney(hot.usual)} is usual by today). Show the records card for ${hot.name} this month, say in under 80 words what drove it, and offer a budget (propose_budget) or a spending limit. End with suggest_replies.`, label: `Why is ${hot.name} so high?` } });
  }

  // 11. No backup for two weeks (the desktop app backs up by itself).
  const lastSafe = Math.max(state.meta?.lastBackup || 0, state.meta?.lastAutoBackup || 0, state.meta?.lastSync || 0);
  if (!demo && state.tx.length >= 20 && Date.now() - lastSafe > 14 * 864e5) {
    add({ id: `backup:${today}`, level: 'warn', icon: '💾', title: 'Make a backup', text: 'Your data lives only on this device. One file, kept somewhere safe.', btn: 'Back up', act: 'export-json' });
  }

  // 12. Home shows cards you never used in 3 weeks (this device's meta.homeUse): offer to hide them.
  const unused = demo ? [] : unusedCards(state, today);
  if (unused.length) {
    const names = unused.slice(0, 2).map((c) => c.label).join(' and ');
    add({ id: `homeuse:${unused.map((c) => c.id).join(',')}`, level: 'nice', icon: '🧹', title: 'A calmer Home?',
      text: `In 3 weeks you never opened ${names}${unused.length > 2 ? ` and ${unused.length - 2} more` : ''}. Hide what you don't use; it stays in its own screen.`,
      btn: 'Choose what Home shows', act: 'home-unused' });
  }

  // Most important first: a late bill or a warning beats a nice-to-have.
  const rank = { bad: 0, warn: 1, do: 2, nice: 3 };
  return out.map((x, i) => ({ x, i })).sort((a, b) => ((rank[a.x.level] ?? 3) - (rank[b.x.level] ?? 3)) || a.i - b.i).map((o) => o.x).slice(0, max);
}

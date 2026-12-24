// One forecast for the whole app: your money day by day for up to about a year
// (to the end of the 12th month ahead). Plan's cash-flow forecast
// (forecast.js) and Plan → Future (future.js) both read it, so they never
// disagree. Pure and tested (tests/timeline.test.js).
//
//   start   spending money now (cards and cash you live from, spendingIds)
//   other   the rest of your money (savings, crypto, business…), held flat
//   events  what changes it on a known day:
//             recurring bills and incomes from Plan, on their dates (late ones today)
//             unpaid invoices on their due date (overdue ones a week out)
//             your usual income (an estimate) every month when no income rule exists
//             planned big expenses (Plan → Planned) in their month
//             a "what if" plan (Future): earn/spend more or less a month, one-off buys
//   daily   everyday spending a day (dailySpend: the last 90 days); each day takes its own
//           share of it: your week, the season and past misses (js/spendshape.js, `smart`)
//   range   low/high: how far the line could drift. Everyday spending varies from
//           day to day (the spread of the last 90 days' daily totals); over n days
//           that adds up to about spread × √n either way. Estimated incomes
//           (kind 'usual') count ±10%. Bills and income rules are taken as exact.
//
// timeline(state, today, { days, months, scenario, save, shift, incomeScale }) →
//   { today, currency, start, other, daily, spread, usual, saveRate, end,
//     events: [{ date, amount, all, label, kind, late, income?, orig? }],
//     points: [{ date, value, low, high, total, bad }], low: { date, value },
//     months: [{ key, value, total, low, high, everyday (taken off until then) }], belowZero,
//     smart: { on, base, weekday, part, season, adjust, monthErr, used, notes } }
// kinds: recurring, invoice, usual, salary (Pay yourself), buy, scenario, save (to savings).
// Savings moves on payday, Pay yourself, `bad` and the what-if options: see timeline() below.
// cycles(t) pay cycles, agenda(t) the day list, QUICK / quickScenario() the quick what-ifs.
// `amount` changes spending money, `all` changes all your money (they differ for a
// planned buy kept in savings). points are spending money; `total` adds `other`.
// months: the end of this month and each month ahead inside the horizon;
// low/high there are for all your money. Money in bani, main currency.

import { ruleValue } from './fees.js';
import { accountBalances, totalBalance, knownRates, savingsJar, personalMonth, monthSummary, payOn, B } from './model.js';
import { salaryDates } from './payyourself.js';
import { dueItems, upcomingItems } from './recurring.js';
import { invoiceStatus, invoiceTotal } from './invoices.js';
import { plannedList, planStatus } from './planned.js';
import { addDays, daysBetween, monthKey, addMonths, daysInMonth } from './dates.js';
import { convert } from './fx.js';
import { countsAsSpending, signed } from './catshare.js';
import { spendingIds, dailySpend, usualIncome } from './forecast.js';
import { spendShape } from './spendshape.js';

export const MAX_DAYS = 400; // the end of the 12th month ahead is at most ~396 days away

const onDay = (k, day) => `${k}-${String(Math.min(day, daysInMonth(k))).padStart(2, '0')}`;
const lastDay = (k) => onDay(k, 31);

/** A "what if" plan, cleaned: monthly income/spend change from month n (1 = next month), one-offs. */
export const cleanScenario = (s = {}) => ({
  name: String(s.name || '').slice(0, 40),
  income: Math.round(Number(s.income) || 0), // + or − a month
  spend: Math.round(Number(s.spend) || 0), // + or − a month
  from: Math.max(1, Math.min(12, Math.round(Number(s.from) || 1))), // the change starts in month n (1 = next month)
  oneOff: (Array.isArray(s.oneOff) ? s.oneOff : []).slice(0, 6)
    .map((o) => {
      const day = Math.round(Number(o.day) || 0);
      return { month: Math.max(1, Math.min(12, Math.round(Number(o.month) || 1))), amount: Math.round(Number(o.amount) || 0), label: String(o.label || '').slice(0, 40), ...(day >= 1 && day <= 31 ? { day } : {}) };
    })
    .filter((o) => o.amount),
});

/** How much everyday spending varies from day to day (standard deviation of the daily totals), same days as dailySpend. */
export function spendSpread(state, today, window = 90) {
  const since = addDays(today, -window + 1);
  const list = state.tx.filter((t) => countsAsSpending(t) && !t.recurring && t.date >= since && t.date <= today);
  if (!list.length) return 0;
  const first = list.reduce((m, t) => (t.date < m ? t.date : m), today);
  const span = Math.max(14, daysBetween(first, today) + 1);
  const by = new Map();
  for (const t of list) by.set(t.date, (by.get(t.date) || 0) + signed(t, B(t)));
  const mean = [...by.values()].reduce((a, x) => a + x, 0) / span;
  let sq = [...by.values()].reduce((a, x) => a + (x - mean) ** 2, 0);
  sq += (span - by.size) * mean * mean; // the days with nothing spent
  return Math.round(Math.sqrt(sq / span));
}

/** The savings jar's % (0..1): Safe to spend's monthly savings plan. */
export function planRate(state) {
  const jar = savingsJar(state);
  return jar?.savings && Number(jar.pct) > 0 ? Math.min(1, Number(jar.pct) / 100) : 0;
}

/**
 * How much of each income the forecast moves to savings on payday:
 * { plan, kept, rate } (0..1). plan = the savings jar's %; kept = the share of income you
 * really kept over the last 3 full months that had income (null with no income yet);
 * rate = the smaller of the two (0 with no history). So the line follows your plan, but
 * never assumes you save more than you have been keeping (a default 70% jar for someone who
 * keeps 25% would otherwise draw a false "money runs out").
 */
export function saveRateOf(state, today) {
  const plan = planRate(state);
  const key = monthKey(today);
  let inc = 0;
  let out = 0;
  let n = 0;
  for (let i = 1; i <= 6 && n < 3; i++) {
    const m = monthSummary(state, addMonths(key, -i));
    if (!(m.income > 0)) continue;
    inc += m.income;
    out += m.expense;
    n++;
  }
  const kept = n ? Math.max(0, Math.min(1, (inc - out) / inc)) : null;
  return { plan, kept, rate: kept == null ? 0 : Math.min(plan, Math.max(0, Math.floor((inc - out) * 100 / inc)) / 100) };
}

// This month's savings plan not moved yet (the same sum as Safe to spend's `savingsLeft`):
// what came in for you this month × the savings jar %, minus what already went from
// spending money to other accounts this month.
function savingsLeftNow(state, today, spend, rate) {
  const key = monthKey(today);
  const plan = Math.round(personalMonth(state, key).personalIncome * rate);
  let moved = 0;
  for (const t of state.tx) {
    if (t.type !== 'transfer' || monthKey(t.date) !== key || t.date > today) continue;
    if (spend.has(t.from) && !spend.has(t.to)) moved += B(t);
    else if (!spend.has(t.from) && spend.has(t.to)) moved -= B(t);
  }
  return Math.max(0, plan - moved);
}

const saveAmount = (target, available) => Math.max(0, Math.floor(Math.min(target, available) / 10000) * 10000);

/**
 * timeline(state, today, opts). Options (all optional):
 *   days | months   the horizon (months: to the end of the n-th month ahead)
 *   scenario        a "what if" plan (cleanScenario)
 *   keep            your floor (bani; default settings.moneyFloor): a savings move takes only
 *                   what is above it, whole hundreds of lei, so it never pushes you under it.
 *   save            move the savings plan out of spending money on each payday (saveRateOf: the
 *                   jar's %, at most what you really kept lately). Default: on when that rate
 *                   is above 0 and Pay yourself is off. With Pay
 *                   yourself on it is always off: incomes go to the buffer and saving happens
 *                   there (what stays after the salary). save: false = "skip the savings move".
 *   shift           { kinds: ['invoice', 'usual'], days: 14 }: those events come n days later
 *   incomeScale     0.8 = every income (rules, usual, invoices) 20% smaller
 * Savings moves: after each income that lands in spending money (an income rule, the usual
 * income, an invoice) a `{ kind: 'save', amount: −income × saveRate, all: 0 }` event the same
 * day, plus today this month's plan not moved yet. Spending money becomes a sawtooth; all
 * money is unchanged.
 * Pay yourself on: incomes paid into an account that isn't spending money (the buffer) and
 * invoices only change all money (amount 0); spending money gets the salary (kind 'salary',
 * all 0) on each salary day (half each with settings.pay.days, js/payyourself.js).
 * Each point has `bad`: the line if estimated incomes ('usual', 'invoice') come 30% smaller
 * and 7 days later and everyday spending runs one spread high (spread × √days, the bottom of
 * the likely range).
 * Events from a rule or invoice in another currency keep `orig: { amount, currency }`.
 */
export function timeline(state, today, { days = 365, months = null, scenario = null, save = null, shift = null, incomeScale = 1, keep = null, purchase = null, delayIncome = 0, stress = null } = {}) {
  const key = monthKey(today);
  if (months != null) days = daysBetween(today, lastDay(addMonths(key, months)));
  days = Math.max(0, Math.min(MAX_DAYS, Math.round(days)));
  const end = addDays(today, days);
  const base = state.settings.currency;
  // The same rates as Safe to spend and the account totals (live, else the newest known ones),
  // so a dollar card doesn't count as 0 on a device whose rate download failed.
  const rates = knownRates(state);
  const toBase = (c, cur) => (!cur || cur === base ? c : convert(c, cur, base, rates));
  const bal = accountBalances(state, today);
  const spend = spendingIds(state, today);
  const start = state.settings.accounts.filter((a) => spend.has(a.id)).reduce((a, acc) => a + (toBase(bal[acc.id] || 0, acc.currency) || 0), 0);
  const other = totalBalance(state, { upTo: today }).total - start;
  const pay = payOn(state) ? state.settings.pay : null;
  const events = [];
  const add = (e) => events.push({ all: e.amount, late: false, ...e });
  const orig = (amount, currency) => (currency && currency !== base ? { orig: { amount, currency } } : {});

  // Recurring rules: what is due and not logged yet (today), then every date ahead.
  // (dates changed by hand count on their new day with their new amount: recurring.effective)
  const ahead = upcomingItems(state, today, daysBetween(today, end));
  for (const { rule, date, on, amount: amt } of [...dueItems(state, today), ...ahead]) {
    const income = rule.type === 'income';
    const v = ruleValue(state, rule, amt ?? rule.amount, rates);
    if (v == null) continue;
    const day = on || date;
    const amount = income ? v : -v;
    // Pay yourself: an income paid into the buffer (any account that isn't spending money) waits there.
    const buffered = income && pay && rule.account && !spend.has(rule.account);
    // What it does to your SPENDING money: a bill or an income of an account outside it (business,
    // savings) does nothing there; a move counts only when it crosses in or out.
    const outside = rule.type === 'transfer'
      ? (spend.has(rule.from) === spend.has(rule.to) ? 0 : spend.has(rule.to) ? v : -v)
      : rule.account && !spend.has(rule.account) ? 0 : amount;
    add({ date: day < today ? today : day, amount: buffered ? 0 : outside, all: rule.type === 'transfer' ? 0 : amount, label: rule.note || 'Recurring', kind: 'recurring', every: rule.every, late: day < today, rule: rule.id, slot: date, ...(income ? { income: true } : {}), ...orig(income ? (amt ?? rule.amount) : -(amt ?? rule.amount), rule.currency) });
  }
  for (const inv of state.invoices || []) {
    const st = invoiceStatus(inv, today);
    if (st !== 'sent' && st !== 'overdue') continue;
    const v = toBase(invoiceTotal(inv), inv.currency);
    if (v == null) continue;
    const date = st === 'overdue' ? addDays(today, 7) : inv.due || addDays(today, 14);
    if (date <= end) add({ date, amount: pay ? 0 : v, all: v, label: `Invoice ${inv.number}`, kind: 'invoice', late: st === 'overdue', income: true, ...orig(invoiceTotal(inv), inv.currency) });
  }
  const usual = usualIncome(state, today);
  if (usual) {
    // Twice a month (usual.days): half on each day; the second half takes the odd bani.
    const days2 = usual.days || [usual.day];
    const part = (i) => (days2.length === 1 ? usual.amount : i === 0 ? Math.round(usual.amount / 2) : usual.amount - Math.round(usual.amount / 2));
    const ev = (date, amount) => add({ date, amount, label: 'Usual income (estimate)', kind: 'usual', income: true });
    // This month: only what hasn't come in yet (most of it already arrived = nothing). The parts
    // still ahead this month get their share; what should have come already comes tomorrow.
    const left = usual.gotThisMonth >= usual.amount * 0.7 ? 0 : usual.amount - usual.gotThisMonth;
    if (left > 0) {
      const future = days2.map((d, i) => ({ date: onDay(key, d), i })).filter((x) => x.date > today);
      let rest = left;
      const later = [];
      for (const x of [...future].reverse()) { const a = Math.min(rest, part(x.i)); if (a > 0) later.unshift({ date: x.date, a }); rest -= a; }
      const tomorrow = addDays(today, 1);
      if (rest > 0 && tomorrow <= end) ev(tomorrow, rest);
      for (const x of later) if (x.date <= end) ev(x.date, x.a);
    }
    for (let n = 1; onDay(addMonths(key, n), days2[0]) <= end; n++) {
      days2.forEach((d, i) => { const date = onDay(addMonths(key, n), d); if (date <= end) ev(date, part(i)); });
    }
  }
  // Pay yourself: the salary moves from the buffer to spending money on each salary day
  // (this month's parts not paid yet; a late one today).
  if (pay) {
    const paidN = state.tx.filter((t) => t.type === 'transfer' && t.salary === key).length;
    for (const x of salaryDates(pay, `${key}-01`, end)) {
      if (x.key === key && x.part < paidN) continue;
      const late = x.date < today;
      add({ date: late ? today : x.date, amount: x.amount, all: 0, label: 'Salary (Pay yourself)', kind: 'salary', late });
    }
  }
  // Planned big expenses in their month (on the 1st; this month's unpaid ones today).
  for (const p of plannedList(state)) {
    if (!p || !/^\d{4}-\d{2}$/.test(p.month || '')) continue;
    const st = planStatus(state, p, today);
    if (st.done || !(st.amountBase > 0)) continue;
    const first = `${p.month}-01`;
    const date = first < today ? today : first;
    if (date > end) continue;
    const kept = (p.keep || 'spending') === 'spending';
    add({ date, amount: kept ? -st.amountBase : 0, all: -st.amountBase, label: p.name || 'Planned expense', kind: 'buy' });
  }
  // A "what if" plan: monthly income change on the 1st, one-offs on their day (else the 1st).
  const s = scenario ? cleanScenario(scenario) : null;
  if (s) {
    for (let i = s.from; s.income && `${addMonths(key, i)}-01` <= end; i++) {
      add({ date: `${addMonths(key, i)}-01`, amount: s.income, label: s.income > 0 ? 'Earn more (plan)' : 'Earn less (plan)', kind: 'scenario' });
    }
    for (const o of s.oneOff) {
      const date = onDay(addMonths(key, o.month), o.day || 1);
      if (date <= end) add({ date, amount: -o.amount, label: o.label || 'One-off buy', kind: 'buy' });
    }
  }

  // A temporary purchase on an exact date, before deciding how much can be saved.
  if (Number.isSafeInteger(purchase?.amount) && purchase.amount > 0 && purchase.date >= today && purchase.date <= end)
    add({ date: purchase.date, amount: -purchase.amount, label: 'Trial purchase', kind: 'buy' });

  // Savings moves (see above).
  const rate = stress?.rate ?? saveRateOf(state, today).rate;
  const saving = !pay && rate > 0 && (save == null ? true : !!save);
  const saveRate = saving ? rate : 0;
  const nowLeft = saving ? savingsLeftNow(state, today, spend, rate) : 0;
  // The what-ifs (shift, incomeScale), then the savings moves, applied to a copy of the events.
  const shape = (list, mods) => {
    let out = stress ? list.filter(e => !e.income || e.date >= stress.resume)
      .map(e => e.kind === 'scenario' && e.amount > 0 ? { ...e, income:true } : e) : list;
    for (const m of mods) {
      if (!m) continue;
      out = out.map((e) => {
        let x = e;
        if (m.scale != null && m.scale !== 1 && e.income && (!m.kinds || m.kinds.includes(e.kind))) {
          x = { ...x, amount: Math.round(x.amount * m.scale), all: Math.round(x.all * m.scale) };
        }
        if (m.days && (m.incomeOnly ? e.income || e.kind === 'salary' : (m.kinds || []).includes(e.kind))) x = { ...x, date: addDays(x.date, m.days) };
        return x;
      }).filter((e) => e.date <= end);
    }
    const rank = (e) => (e.kind === 'save' ? 2 : e.amount > 0 ? 0 : 1);
    const withSaves = nowLeft > 0 ? [{ date: today, amount: -nowLeft, all: 0, label: "Move to savings (this month's plan)", kind: 'save', late: false }] : [];
    for (const e of out) {
      withSaves.push(e);
      const x = e.income && e.amount > 0 ? Math.round(e.amount * saveRate) : 0;
      if (x > 0) withSaves.push({ date: e.date, amount: -x, all: 0, label: 'Move to savings (plan)', kind: 'save', late: false });
    }
    return withSaves.sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b));
  };
  const scale = Number(incomeScale);
  // Stress-test incoming money without moving bills that share its recurrence kind.
  const mods = [
    Number.isInteger(delayIncome) && delayIncome > 0 ? { days: delayIncome, incomeOnly: true } : null,
    Number.isFinite(scale) && scale !== 1 ? { scale: Math.max(0, scale) } : null,
    shift && Array.isArray(shift.kinds) && Math.round(Number(shift.days) || 0) ? { kinds: shift.kinds, days: Math.round(Number(shift.days)) } : null,
  ];
  const list = shape(events, mods);
  const badList = shape(events, [...mods, { kinds: ['usual', 'invoice'], scale: 0.7, days: 7 }]);

  // Everyday spending a day: your 90-day average, moved between days by your week, the
  // season and what earlier forecasts got wrong (js/spendshape.js; flat when switched off).
  const smartShape = spendShape(state, today);
  const daily = smartShape.daily;
  const spread = spendSpread(state, today);
  // A monthly spending change, spread over the month's days so the month adds up exactly.
  const extra = (date) => {
    if (!s || !s.spend) return 0;
    const k = monthKey(date);
    if (k < addMonths(key, s.from)) return 0;
    const dim = daysInMonth(k);
    const d = Number(date.slice(8, 10));
    return Math.round((s.spend * d) / dim) - Math.round((s.spend * (d - 1)) / dim);
  };
  const floorKeep = Math.max(0, Math.round(Number(keep ?? state.settings.moneyFloor) || 0));
  const points = [];
  const monthsOut = [];
  let v = start;
  let all = start + other;
  let bv = start;
  let usualSoFar = 0;
  let everyday = 0; // everyday spending taken off so far (without a what-if's change)
  let low = { date: today, value: start };
  let belowZero = null;
  let j = 0;
  let k = 0;
  for (let d = 0; d <= days; d++) {
    const date = addDays(today, d);
    if (d > 0) { const own = smartShape.perDay(date); const x = own + extra(date); v -= x; all -= x; bv -= x; everyday += own; }
    for (; j < list.length && list[j].date <= date; j++) {
      const e = list[j];
      // A savings move only takes what is above your floor: never "move to savings" and
      // "move money back from savings" on the same plan.
      if (e.kind === 'save') e.amount = -saveAmount(-e.amount, v - floorKeep);
      v += e.amount;
      all += e.all;
      if (e.kind === 'usual') usualSoFar += e.amount;
    }
    for (; k < badList.length && badList[k].date <= date; k++) {
      const e = badList[k];
      if (e.kind === 'save') e.amount = -saveAmount(-e.amount, bv - floorKeep);
      bv += e.amount;
    }
    // The likely range: day-to-day swings add up as √days; once the forecast has been checked
    // against a few real months, it is never narrower than how far those months ended off.
    const drift = Math.max(Math.round(spread * Math.sqrt(d) + usualSoFar * 0.1), Math.round(smartShape.monthErr * Math.sqrt(d / 30)));
    points.push({ date, value: v, low: v - drift, high: v + drift, total: all, bad: bv - Math.round(spread * Math.sqrt(d)) });
    if (v < low.value) low = { date, value: v };
    if (v < 0 && !belowZero) belowZero = date;
    if (date === lastDay(monthKey(date))) monthsOut.push({ key: monthKey(date), value: v, total: all, low: all - drift, high: all + drift, everyday });
  }
  const { perDay: _fn, ...smart } = smartShape;
  return { today, currency: base, start, other, daily, spread, usual, saveRate, smart, end: v, events: list.filter((e) => !(e.kind === 'save' && !e.amount)), points, low, months: monthsOut, belowZero };
}

// ---------- Pay cycles, the agenda and quick what-ifs (they read a timeline) ----------

const lei = (c) => Math.floor(c / 100) * 100; // whole lei, rounded down: never promise more
/** An income that lands in spending money (a payday): income rules, usual income, invoices, the salary. */
export const isPayday = (e) => e.amount > 0 && (!!e.income || e.kind === 'salary');

/**
 * Payday-to-payday periods from today: [{ from, to, days, start, income, bills, everyday,
 * saved, end, low: { date, value }, perDay }]. `from` is today, then each payday (a date
 * with an income into spending money, isPayday); `to` is the last day before the next payday
 * (or the timeline's last day); `days` = from..to. start = spending money at the start of
 * `from` (the first: now); income/bills/saved = that period's incomes, outgoings (bills,
 * buys) and savings moves; everyday = what everyday spending takes (the rest); end = spending
 * money on `to`; perDay = (start + income − bills − saved − floor) / days, whole lei, ≥ 0.
 * No income in the horizon: one period to the end. Money in bani.
 */
export function cycles(t, { max = 4, floor = 0 } = {}) {
  if (!t?.points?.length) return [];
  const today = t.points[0].date;
  const last = t.points.at(-1).date;
  // A small income (interest, a refund) is not a payday: only one at least a third of the biggest.
  const pays = t.events.filter((e) => isPayday(e) && e.date > today && e.date <= last);
  const top = Math.max(0, ...pays.map((e) => e.amount));
  const paydays = [...new Set(pays.filter((e) => e.kind === 'salary' || e.amount * 3 >= top).map((e) => e.date))].sort();
  const froms = [today, ...paydays].slice(0, Math.max(1, max));
  return froms.map((from, i) => {
    const toEx = paydays[i] || addDays(last, 1);
    const i0 = daysBetween(today, from);
    const i1 = daysBetween(today, toEx) - 1;
    const start = i0 === 0 ? t.start : t.points[i0 - 1].value;
    const evs = t.events.filter((e) => e.date >= from && e.date < toEx);
    const income = evs.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
    const bills = evs.filter((e) => e.amount < 0 && e.kind !== 'save').reduce((a, e) => a - e.amount, 0);
    const saved = evs.filter((e) => e.kind === 'save').reduce((a, e) => a - e.amount, 0);
    const end = t.points[i1].value;
    let low = { date: t.points[i0].date, value: t.points[i0].value };
    for (let d = i0; d <= i1; d++) if (t.points[d].value < low.value) low = { date: t.points[d].date, value: t.points[d].value };
    const days = i1 - i0 + 1;
    const pool = start + income - bills - saved - Math.max(0, floor || 0);
    return { from, to: t.points[i1].date, days, start, income, bills, everyday: start + income - bills - saved - end, saved, end, low, perDay: pool > 0 ? lei(pool / days) : 0 };
  });
}

/**
 * Each day with something on it, for a list: [{ date, items: [{ label, kind, amount, cur?, orig?, all? }],
 * balance }]. balance = spending money at the end of that day. Savings moves are included.
 * An item from a rule or invoice in another currency has `orig: { amount, currency }` and
 * `cur` (the main currency `amount` is in); `all` is there when it differs from `amount`
 * (an income kept in the Pay yourself buffer: amount 0, all = the income).
 */
export function agenda(t, { days = 90 } = {}) {
  if (!t?.points?.length) return [];
  const today = t.points[0].date;
  const stop = addDays(today, days);
  const by = new Map();
  for (const e of t.events) {
    if (e.date > stop) continue;
    if (!by.has(e.date)) by.set(e.date, []);
    by.get(e.date).push({ label: e.label, kind: e.kind, amount: e.amount, ...(e.rule ? { rule: e.rule, slot: e.slot } : {}), ...(e.orig ? { cur: t.currency, orig: e.orig } : {}), ...(e.all !== e.amount ? { all: e.all } : {}) });
  }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, items]) => ({ date, items, balance: t.points[daysBetween(today, date)]?.value ?? null }));
}

/** Quick what-ifs for Plan → Next 90 days. quickScenario(id, …) gives the timeline options. */
export const QUICK = [
  { id: 'late', label: 'Client pays 2 weeks late' },
  { id: 'nosave', label: 'Skip the savings move' },
  { id: 'trip', label: 'A trip next month' },
  { id: 'less', label: 'Income 20% lower' },
];

/**
 * Options for timeline() for one quick what-if (null for an unknown id):
 *   late   invoices and the usual income 14 days later
 *   nosave no savings moves
 *   trip   a one-off of a month of everyday spending (daily × 30) on the 10th of next month
 *   less   every income 20% smaller
 */
export function quickScenario(id, state, today) {
  if (id === 'late') return { shift: { kinds: ['invoice', 'usual'], days: 14 } };
  if (id === 'nosave') return { save: false };
  if (id === 'trip') return { scenario: { name: 'A trip', oneOff: [{ month: 1, day: 10, amount: dailySpend(state, today) * 30, label: 'A trip' }] } };
  if (id === 'less') return { incomeScale: 0.8 };
  return null;
}

/**
 * The big things worth a mark on a chart: incomes, bills of at least a tenth of
 * your spending money (or the 5 biggest), planned and one-off buys.
 * Each event gets `mark`: 'income' | 'bill' | 'buy' | 'event'.
 */
export function bigEvents(events, start, { top = 5 } = {}) {
  const bills = events.filter((e) => e.kind === 'recurring' && e.amount < 0).sort((a, b) => a.amount - b.amount);
  const topBills = new Set(bills.slice(0, top));
  const tenth = Math.abs(start) / 10;
  return events.filter((e) => {
    if (e.kind === 'buy') return true;
    if (e.amount > 0) return true;
    if (e.kind === 'recurring' && e.amount < 0) return topBills.has(e) || -e.amount >= tenth;
    return e.kind === 'scenario';
  }).map((e) => ({ ...e, mark: e.kind === 'buy' ? 'buy' : e.amount > 0 ? 'income' : e.kind === 'recurring' ? 'bill' : 'event' }));
}

// Telegram bot, the app's side (pure, tested): turns a message like
// "coffee 35", "taxi 45 maib", "+500 salary" or "120+45 groceries" into a
// record, builds the quick-button keyboard and the bot's short replies.
// The desktop main process (electron/telegram.cjs) only moves messages.

import { evalAmount, formatMoney as formatMoneyShown } from './money.js';

// Messages to your own Telegram bot always carry the real amounts (the on-screen hiding does not apply).
const formatMoney = (c, cur, o) => formatMoneyShown(c, cur, { ...o, reveal: true });
import { suggestSub, subOf } from './cattree.js';
import { personalMonth, suggestCategory, sortTx, monthSummary, totalBalance, accountValues, jarStatus, budgetAlert, category, account, B, goalStatus } from './model.js';
import { monthKey, addMonths, addDays, MONTHS, DOW_SHORT, dowIndex, monthLabel } from './dates.js';
import { blockKeyboard } from './blocks.js';
import { dueItems, upcomingItems } from './recurring.js';
import { workText } from './workhours.js';
import { safeLine, safeToSpend, shortDay, limitStatus } from './safespend.js';
import { countsAsSpending, countsAsIncome, signed } from './catshare.js';
import { linesOf } from './splits.js';
import { affordCheck, affordText } from './lifeevents.js';
import { headingLine } from './homeheading.js';
import { pairRate } from './fx.js';
import { rateAdvice } from './fxsmart.js';

export { parseAfford } from './lifeevents.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const INCOME_WORDS = /^(\+|got|earned|income|salary|salariu|venit|primit|зарплата|получил|доход)$/;
// Emoji and symbols the quick buttons start with.
const stripIcons = (s) => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').trim();

// Accounts can be named in the message: "taxi 45 maib virtual", "lunch 120 cash".
function findAccount(state, words) {
  const accs = state.settings.accounts.filter((a) => !a.archived);
  let best = null;
  for (const a of accs) {
    for (const name of [a.name, a.bank, a.kind === 'cash' ? 'cash' : null].filter(Boolean)) {
      const n = fold(name);
      if (n.length < 3) continue;
      const hit = words.join(' ').includes(n);
      if (hit && (!best || n.length > best.len)) best = { id: a.id, len: n.length, name: n };
    }
  }
  return best;
}

// Text -> record fields, or null when there's no amount in it.
export function parseQuick(text, state) {
  let t = stripIcons(String(text || '')).replace(/\s+/g, ' ').trim();
  if (!t || t.startsWith('/')) return null;
  let type = 'expense';
  // "coffee 35 yesterday": a day back.
  let daysAgo = 0;
  t = t.replace(/(^|\s)(yesterday|ieri|вчера)(?=\s|$)/i, () => { daysAgo = 1; return ' '; }).replace(/\s+/g, ' ').trim();
  if (/^\+/.test(t)) { type = 'income'; t = t.slice(1).trim(); }
  // The amount: the first run of digits and + - * / ( ) with , or .
  // A space inside a number only groups thousands ("1 200"): "iphone 15 1200" is not 151 200.
  const NUM = '(?:\\d{1,3}(?:\\s\\d{3})+(?![\\d])(?:[.,]\\d+)?|\\d[\\d.,]*)';
  const m = t.match(new RegExp(`(^|\\s)(\\(?${NUM}(?:\\s*[+\\-*/x×]\\s*\\(?${NUM}\\)?)*\\)?)(?=\\s|$|[a-zа-яăâîșț$€]|lei|mdl)`, 'i'));
  if (!m) return null;
  const amount = evalAmount(m[2].replace(/\s+/g, ''));
  if (!amount || amount <= 0) return null;
  let rest = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`.replace(/\b(lei|mdl)\b/gi, '').replace(/\s+/g, ' ').trim();
  let words = fold(rest).split(' ').filter(Boolean);
  if (words.length && INCOME_WORDS.test(words[0]) && words[0] !== 'salary' && words[0] !== 'salariu' && words[0] !== 'зарплата') {
    type = 'income';
    words = words.slice(1);
    rest = rest.split(' ').slice(1).join(' ');
  }
  if (words.some((w) => ['salary', 'salariu', 'зарплата'].includes(w))) type = 'income';
  const acc = findAccount(state, words);
  let note = rest;
  if (acc) note = rest.replace(new RegExp(acc.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '').replace(/\s+/g, ' ').trim();
  // No account named: the one you used last for this note, else your last one.
  const recent = sortTx(state.tx).filter((x) => x.type !== 'transfer');
  const same = recent.find((x) => fold(x.note) === fold(note) && account(state, x.account) && !account(state, x.account).archived);
  const accountId = acc?.id || same?.account || recent[0]?.account || state.settings.accounts[0]?.id;
  const cat = suggestCategory(state, note, type) || (type === 'income' ? 'other-in' : 'other');
  // One level deeper for spending: "kebab" -> Food › Restaurants.
  const sub = type === 'expense' ? subFor(state, note, cat) : null;
  return { type, amount, note, account: accountId, category: sub ? sub.parent : cat, ...(sub ? { sub: sub.id } : {}), ...(daysAgo ? { daysAgo } : {}) };
}

// The subcategory a spending note fits in its category (or out of Other).
export function subFor(state, note, category) {
  return suggestSub(state, note, { category })?.sub || null;
}

// The day a record belongs to: the day the message was sent, minus "yesterday".
export const recordDay = (sentDay, f) => (f?.daysAgo ? addDays(sentDay, -f.daysAgo) : sentDay);

// A full record from a Telegram message (its own id, so the same message
// is never logged twice) at the rate of the account's currency.
export function recordFromMessage(fields, { updateId, date, rate = 1, currency, now = Date.now() }) {
  return { id: `tg-${updateId}`, createdAt: now, updatedAt: now, type: fields.type, amount: fields.amount, currency, rate, base: Math.round(fields.amount * rate), date, category: fields.category, ...(fields.sub ? { sub: fields.sub } : {}), account: fields.account, note: fields.note, source: 'telegram' };
}

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

const fm = (state, c) => esc(formatMoney(Math.round(c / 100) * 100, state.settings.currency));
const spentOn = (state, from, to) => state.tx.filter((t) => countsAsSpending(t) && t.date >= from && t.date <= to).reduce((a, t) => a + signed(t, B(t)), 0);
const catName = (state, id) => { const c = category(state, id); return c ? `${c.emoji ? `${c.emoji} ` : ''}${c.name}` : 'Other'; };

// The reply to a logged record: what it was, then where you stand today and
// this month, and how its category is doing.
export function loggedText(state, t, today = null) {
  // Cash from an ATM, or a move between your accounts (js/phonepay.js): nothing was spent.
  if (t.type === 'transfer') return `🔁 <b>${esc(formatMoney(t.amount, t.currency))}</b> · ${esc(t.note || 'Move')}\n${esc(account(state, t.from)?.name || '')} → ${esc(account(state, t.to)?.name || '')}${t.date ? ` · ${dayShort(t.date)}` : ''}`;
  const c = category(state, t.category)?.name || '';
  const sc = subOf(state, t);
  const a = account(state, t.account)?.name || '';
  const sign = t.type === 'income' ? '+' : '−';
  const alert = budgetAlert(state, t);
  const work = t.type === 'expense' ? workText(state, B(t), t.date) : '';
  const lines = [`✅ <b>${sign}${esc(formatMoney(t.amount, t.currency))}</b> · ${esc(t.note || c)}`, `${esc(c)}${sc ? ` › ${esc(sc.emoji ? `${sc.emoji} ` : '')}${esc(sc.name)}` : ''} · ${esc(a)}${t.date ? ` · ${dayShort(t.date)}` : ''}`];
  if (work) lines.push(`⏱ ${esc(work)} of your work`);
  if (t.type === 'expense' && t.date) {
    const key = monthKey(t.date);
    const catMonth = linesOf(state).filter((x) => countsAsSpending(x) && x.category === t.category && monthKey(x.date) === key).reduce((s, x) => s + signed(x, B(x)), 0);
    lines.push(`\n📊 Spent that day: <b>${fm(state, spentOn(state, t.date, t.date))}</b> · month: ${fm(state, monthSummary(state, key).expense)}`);
    lines.push(`${esc(c || 'This category')} this month: ${fm(state, catMonth)}`);
  }
  if (alert) lines.push(`⚠️ ${esc(alert.text)}`);
  if (today && t.type === 'expense' && (state.recurring?.length || state.tx.length > 10)) lines.push(safeLine(state, today, (c) => fm(state, c)));
  return lines.join('\n');
}

const dayShort = (iso) => `${DOW_SHORT[dowIndex(iso)]} ${Number(iso.slice(8))}`;

export function todayText(state, today) {
  const list = state.tx.filter((t) => t.date === today && (countsAsSpending(t) || countsAsIncome(t)));
  const out = list.filter((t) => t.type === 'expense' && !t.notSpending).reduce((a, t) => a + B(t), 0);
  const inc = list.filter((t) => t.type === 'income' && !t.notIncome).reduce((a, t) => a + B(t), 0);
  const s = monthSummary(state, monthKey(today));
  const cur = state.settings.currency;
  const lines = list.slice(-8).map((t) => `${t.type === 'income' ? '+' : '−'}${formatMoney(t.amount, t.currency)} · ${esc(t.note || category(state, t.category)?.name || '')}`);
  // Where you're heading, as Home says it (js/homeheading.js): "🎯 Next: 500k MDL in about 4 months".
  const heading = headingLine(state, today, (c) => esc(formatMoney(c, cur, { compact: true })));
  return `📊 <b>Today</b>: spent ${esc(formatMoney(out, cur))}${inc ? `, earned ${esc(formatMoney(inc, cur))}` : ''}\n${lines.join('\n') || 'Nothing logged yet.'}\n\nThis month: +${esc(formatMoney(s.income, cur))} / −${esc(formatMoney(s.expense, cur))}${state.tx.length ? `\n${safeLine(state, today, (c) => fm(state, c))}` : ''}${heading ? `\n${heading}` : ''}`;
}

// All your money, then each account in its own currency.
export function balanceText(state) {
  const { total } = totalBalance(state);
  const rows = accountValues(state).filter((v) => !v.account.archived && (v.own || v.coins))
    .sort((a, b) => (b.inBase ?? 0) - (a.inBase ?? 0))
    .map((v) => `${v.account.savings || v.account.kind === 'savings' ? '🏦' : v.account.kind === 'cash' ? '💵' : v.account.kind === 'crypto' ? '🪙' : '💳'} ${esc(v.account.name)}: <b>${esc(formatMoney(v.own, v.account.currency || state.settings.currency))}</b>${v.coins && v.inBase != null ? ` (+coins ≈ ${fm(state, v.coins)})` : ''}`);
  return `💰 All my money: <b>${fm(state, total)}</b>${rows.length ? `\n\n${rows.join('\n')}` : ''}`;
}

// The month so far: totals, the same days of last month, top categories, jars.
export function monthText(state, today) {
  const key = monthKey(today);
  const s = monthSummary(state, key);
  const day = Number(today.slice(8));
  const prevKey = addMonths(key, -1);
  const prevSame = spentOn(state, `${prevKey}-01`, `${prevKey}-${String(day).padStart(2, '0')}`);
  const lines = [`📅 <b>${MONTHS[Number(key.slice(5)) - 1]}</b> so far (day ${day})`,
    `💚 Earned <b>+${fm(state, s.income)}</b>`, `💸 Spent <b>−${fm(state, s.expense)}</b>`,
    s.net >= 0 ? ((own) => `🏦 Kept <b>${fm(state, own.kept >= 0 && own.workCosts ? own.kept : s.net)}</b>${own.rate != null && own.kept >= 0 ? ` (${Math.round(own.rate * 100)}% of ${own.workCosts ? 'your own income' : 'income'})` : ''}`)(personalMonth(state, key)) : `🔻 Spent <b>${fm(state, -s.net)}</b> more than you earned`];
  if (prevSame) {
    const ch = s.expense / prevSame - 1;
    lines.push(Math.abs(ch) < 0.05 ? '↔️ About the same as last month by this day' : ch < 0 ? `👍 ${Math.round(-ch * 100)}% less than last month by this day` : `👀 ${Math.round(ch * 100)}% more than last month by this day`);
  }
  if (s.expense) {
    lines.push('', '<b>Where it went</b>');
    for (const c of s.byCategory.slice(0, 6)) {
      const share = c.amount / s.expense;
      lines.push(`${esc(catName(state, c.id))} ${fm(state, c.amount)} · ${Math.round(share * 100)}%`);
    }
  }
  const over = jarStatus(state, key, today).filter((j) => !j.savings && j.budget && j.used > j.budget);
  if (over.length) lines.push('', ...over.map((j) => `⚠️ ${esc(j.jar.name)}: over by ${fm(state, j.used - j.budget)}`));
  return lines.join('\n');
}

// The last records, newest first.
export function lastText(state, n = 10) {
  const list = sortTx(state.tx).filter((t) => t.type !== 'transfer').slice(0, n);
  if (!list.length) return 'Nothing logged yet.';
  return `🧾 <b>Last ${list.length}</b>\n${list.map((t) => `${dayShort(t.date)} · ${t.type === 'income' ? '+' : '−'}${esc(formatMoney(t.amount, t.currency))} · ${esc(t.note || category(state, t.category)?.name || '')}`).join('\n')}`;
}

// What you sent while the app was closed, in one message once it opens.
export function catchUpText(state, list, today) {
  const rows = list.slice(0, 25).map((t) => `${dayShort(t.date)} · ${t.type === 'income' ? '+' : '−'}${esc(formatMoney(t.amount, t.currency))} · ${esc(t.note || category(state, t.category)?.name || '')}`);
  return `📥 <b>Synced ${list.length} record${list.length === 1 ? '' : 's'}</b> you sent while the app was closed:\n${rows.join('\n')}${list.length > 25 ? `\n…and ${list.length - 25} more` : ''}\n\n📊 Today: spent ${fm(state, spentOn(state, today, today))} · this month: ${fm(state, monthSummary(state, monthKey(today)).expense)}`;
}

// The evening nudge.
export function reminderText(state, today) {
  const n = state.tx.filter((t) => t.date === today).length;
  return n ? `🌙 Anything else today? You logged ${n} record${n === 1 ? '' : 's'}.\n\n${todayText(state, today)}` : '🌙 Time to log today\'s spending. Tap a button or type e.g. <code>coffee 35</code>.';
}

// Bills due today or tomorrow (once a day, in the morning).
export function billsText(state, today) {
  const due = [...dueItems(state, today), ...upcomingItems(state, today, 1)];
  if (!due.length) return null;
  return `🔔 <b>Coming up</b>\n${due.map(({ rule, date }) => `${date < today ? 'Overdue' : date === today ? 'Today' : 'Tomorrow'} · ${esc(rule.note || 'payment')} ${rule.type === 'income' ? '+' : '−'}${esc(formatMoney(rule.amount, rule.currency))}`).join('\n')}`;
}

// The buttons under the message box: your blocks (js/blocks.js) and helpers.
export const quickKeyboard = (state) => blockKeyboard(state);

// Detailed Safe-to-Spend breakdown.
export function safeDetailsText(state, today) {
  const s = safeToSpend(state, today);
  const cur = state.settings.currency;
  const f = (c) => esc(formatMoney(c, cur));
  const statusEmoji = s.pool <= 0 ? '🔴' : s.leftToday >= s.perDay / 4 ? '🟢' : s.leftToday >= 0 ? '🟡' : '🟠';
  const lines = [
    `${statusEmoji} <b>Safe to spend today</b>`,
    `Left today: <b>${f(Math.max(0, s.leftToday))}</b> (of ${f(s.perDay)} daily share)`,
  ];
  if (s.spentToday > 0) lines.push(`Spent today: ${f(s.spentToday)}`);
  if (s.leftToday < 0) lines.push(`⚠️ ${f(-s.leftToday)} over today. From tomorrow: <b>${f(s.tomorrow)}/day</b>`);
  lines.push('', `👛 Liquid cards & cash: ${f(s.liquid)}`);
  if (s.billsTotal > 0) lines.push(`🔔 Bills before ${shortDay(s.payday)}: −${f(s.billsTotal)} (${s.bills.length} bill${s.bills.length === 1 ? '' : 's'})`);
  if (s.savingsLeft > 0) lines.push(`🏦 Savings plan needed: −${f(s.savingsLeft)}`);
  lines.push(`🏊 Pool: <b>${f(Math.max(0, s.pool))}</b> across ${s.days} day${s.days === 1 ? '' : 's'} until ${shortDay(s.payday)}${s.paydayFrom ? ` (${esc(s.paydayFrom)})` : ''}`);
  if (s.limit) lines.push(`🎯 Month limit: ${f(s.limit.spent)} of ${f(s.limit.amount)}, ${s.limit.left >= 0 ? `${f(s.limit.left)} left (${f(s.limit.perDay)} a day)` : `${f(-s.limit.left)} over`}${s.byLimit ? '. Your limit sets today\'s share.' : ''}`);
  return lines.join('\n');
}

// /limit: the month against your spending limit (or how to set one).
export function limitText(state, today) {
  const l = limitStatus(state, today);
  const f = (c) => esc(formatMoney(c, state.settings.currency));
  if (!l) return '🎯 No spending limit yet. Set one: <code>/limit 8000</code> (a month, for everyday spending; bills and rent don\'t count).';
  const bar = '▓'.repeat(Math.min(10, Math.round(l.ratio * 10))) + '░'.repeat(Math.max(0, 10 - Math.round(l.ratio * 10)));
  return [
    `🎯 <b>Spending limit</b>: ${f(l.amount)} a month`,
    `${bar} ${Math.round(l.ratio * 100)}%`,
    `Spent ${f(l.spent)} · ${l.left >= 0 ? `<b>${f(l.left)}</b> left for ${l.daysLeft} day${l.daysLeft === 1 ? '' : 's'}` : `<b>${f(-l.left)} over</b>`}`,
    l.left >= 0 && l.projected > l.amount ? `⚠️ At this pace: ${f(l.projected)} by the end of the month.` : '',
    '',
    'Change: <code>/limit 9000</code> · off: <code>/limit off</code>',
  ].filter((x, i, a) => x || a[i - 1]).join('\n');
}

// /afford 25000 march, "can I afford 25000 in march": the purchase on the next 12 months
// (js/lifeevents.js, with your life events that are on). `ask` is parseAfford's result.
export function affordReply(state, today, ask) {
  if (!ask?.amount) return 'Write it like <code>/afford 25000 march</code> or ask "can I afford 25000 in march?".';
  const r = affordCheck(state, today, { amount: ask.amount, month: ask.month });
  if (!r) return 'Write it like <code>/afford 25000 march</code>.';
  const cur = state.settings.currency;
  const f = (c) => esc(formatMoney(Math.round(c / 100) * 100, cur));
  const icon = r.ok ? '✅' : r.belowZero || r.alreadyBelow || r.far || r.noPace ? '🔴' : '🟡';
  const lines = [`🛍️ <b>${f(r.amount)} in ${esc(monthLabel(r.month))}?</b>`, `${icon} ${esc(affordText(r, cur, { reveal: true }))}`];
  if (!r.far && !r.noPace) {
    lines.push(`📉 Lowest point: ${f(r.lowestBefore.value)} → <b>${f(r.lowestAfter.value)}</b> (${esc(monthLabel(r.lowestAfter.key, true))})`);
    if (r.bestMonth && r.bestMonth.key !== r.month && !r.alreadyBelow) lines.push(`🗓 Best month to buy: <b>${esc(monthLabel(r.bestMonth.key))}</b>`);
  }
  return lines.join('\n');
}

// Visual status of all active goals.
export function goalsText(state, today = new Date().toISOString().slice(0, 10)) {
  const goals = state.goals || [];
  if (!goals.length) return '🎯 No goals set up yet. Add one in the app: Goals tab.';
  const cur = state.settings.currency;
  const f = (c) => esc(formatMoney(c, cur));
  const lines = ['🎯 <b>Your Goals</b>'];
  for (const g of goals) {
    const st = goalStatus(state, today, g);
    const p = Math.round(st.ratio * 100);
    const filled = Math.min(10, Math.max(0, Math.round(p / 10)));
    const bar = '■'.repeat(filled) + '□'.repeat(10 - filled);
    lines.push('', `${g.emoji || '🎯'} <b>${esc(g.name)}</b>: ${p}%`);
    lines.push(`<code>[${bar}]</code> ${f(st.current)} / ${f(st.target)}`);
    if (st.remaining === 0) lines.push('🏆 Completed!');
    else if (st.eta) lines.push(`⏱ ETA: ${monthLabel(st.eta)} at your pace (${f(st.pace)}/mo)`);
  }
  return lines.join('\n');
}

// True for /fx, /rates, "curs usd", "exchange rate", "курс евро", etc.
export function isFxQuery(text) {
  const s = fold(String(text || '').trim());
  if (!s) return false;
  if (/^\/(fx|rates?)(@\w+)?(\s+(usd|eur|ron|gbp|mdl))?$/.test(s)) return true;
  if (s === '💵 rates' || s === 'rates' || s === 'fx') return true;
  return /^(curs(\s+valutar)?|exchange\s+rates?|fx\s+rates?|rates?|курс(\s+валют|\s+доллара|\s+евро)?)(\s+(usd|eur|ron|gbp|mdl|dollar|euro|доллар\w*|евро))?[\s?!.]*$/.test(s);
}

// Exchange rates from the latest cached rates, with 90-day range & advice when history exists.
export function ratesText(state, today = new Date().toISOString().slice(0, 10)) {
  const rates = state.rates;
  const cur = state.settings.currency || 'MDL';
  if (!rates || (!rates.fiat && !rates.usd)) return '💵 No exchange rates saved yet. Open Rates in the app to fetch them.';
  const src = rates.sources?.mdl?.name ? `BNM${rates.sources.mdl.date ? ` · ${rates.sources.mdl.date}` : ''}` : (rates.sources?.fiat?.date || '');
  const lines = [`💵 <b>Exchange Rates</b>${src ? ` <i>(${esc(src)})</i>` : ''}`];
  const fmtPair = (code, flag) => {
    if (code === cur) return;
    const rate = pairRate(code, cur, rates) || (code === 'USD' ? (rates.usd?.[cur] || rates.fiat?.[cur] || rates[cur]) : rates[code.toLowerCase()]?.[cur]);
    if (!(rate > 0)) return;
    let extra = '';
    const adv = rateAdvice(state, code, today);
    if (adv && adv.verdict !== 'unknown') {
      const tag = adv.verdict === 'high' ? 'good to sell' : adv.verdict === 'low' ? 'good to buy' : 'near avg';
      extra = `\n   <i>90d avg ${adv.avg.toFixed(2)} (${adv.min.toFixed(2)}–${adv.max.toFixed(2)}) · ${tag}</i>`;
    }
    lines.push(`${flag} 1 ${code} = <b>${rate.toFixed(2)} ${esc(cur)}</b>${extra}`);
  };
  fmtPair('USD', '🇺🇸');
  fmtPair('EUR', '🇪🇺');
  const coins = rates.crypto || rates.coins;
  if (coins && Object.keys(coins).length) {
    lines.push('', '🪙 <b>Crypto</b>');
    for (const [coin, price] of Object.entries(coins).slice(0, 5)) {
      if (price > 0) lines.push(`${esc(coin.toUpperCase())}: $${Number(price).toLocaleString()}`);
    }
  }
  return lines.join('\n');
}

export const HELP = `Tap a block below to log it for today, or type: <code>coffee 35</code>, <code>taxi 45 maib</code>, <code>120+45 groceries</code>. Income starts with +: <code>+500 salary</code>. Another day: <code>coffee 35 yesterday</code>.

🟢 /safe · 🚦 /limit · ✨ /recap · 🎯 /goals · 📊 /today · 📅 /month · 💰 /balance · 💵 /fx · 🧾 /last · ↩️ /undo
🔔 /soon: bills and pay coming · 🗓 /plan: the next 30 days · 📆 /week: the week ahead
🛍️ <code>/afford 25000 march</code>: can you buy it then?
🧱 /blocks: your buttons · <code>/addblock 🍕 Pizza 120</code> · <code>/delblock pizza</code>
🧠 <code>/ask how was my week?</code>: your AI coach answers (its changes come as ✓ buttons)

PC off? Keep sending: your messages are kept and the app logs them, with the right day, when it opens.`;

// ---------- Weekly ritual ----------

const pct = (r) => `${Math.round(r * 100)}%`;

// Sunday evening: the week in a few lines.
export function weeklyText(state, r) {
  const cur = state.settings.currency;
  const f = (c) => esc(formatMoney(Math.round(c / 100) * 100, cur));
  const lines = [`🗓 <b>Your week</b> (${r.from.slice(8)}.${r.from.slice(5, 7)}–${r.to.slice(8)}.${r.to.slice(5, 7)})`];
  if (r.kept != null) lines.push(`${r.kept * 100 >= r.target ? '🏆' : '🎯'} Kept <b>${pct(Math.max(0, r.kept))}</b> of income (goal ${r.target}%)`);
  lines.push(`💸 Spent <b>${f(r.expense)}</b>${r.usual ? ` · ${r.change > 0.05 ? `${pct(r.change)} more than` : r.change < -0.05 ? `${pct(-r.change)} less than` : 'about'} a usual week (${f(r.usual)})` : ''}`);
  if (r.leak) lines.push(`🕳 Biggest leak: <b>${esc(category(state, r.leak.category)?.name || 'Other')}</b> ${f(r.leak.amount)}${r.leak.usual != null ? ` (usually ${f(r.leak.usual)})` : ''}`);
  lines.push(r.streak >= 2 ? `🔥 ${r.streak}-day logging streak` : '✍️ Log every day this week, even 5 lei');
  const grade = r.kept == null ? null : r.kept * 100 >= r.target && (r.change == null || r.change <= 0.1) ? 'Great week. Keep this rhythm!' : r.kept > 0 ? 'Not bad. Next week: a bit less on the leak above.' : 'Tough week. A fresh start on Monday 💪';
  if (grade) lines.push(`\n${grade}`);
  if (r.other.length) lines.push(`\n${r.other.length} record${r.other.length === 1 ? '' : 's'} still in "Other". Tap to file ${r.other.length === 1 ? 'it' : 'them'} 👇`);
  return lines.join('\n');
}

// One message per uncategorised record, with category buttons.
export function fixMessage(state, t) {
  const used = {};
  for (const x of state.tx) if (x.type === 'expense' && x.category !== 'other') used[x.category] = (used[x.category] || 0) + 1;
  const cats = state.settings.categories.filter((c) => c.type === 'expense' && c.id !== 'other').sort((a, b) => (used[b.id] || 0) - (used[a.id] || 0)).slice(0, 8);
  const rows = [];
  for (let i = 0; i < cats.length; i += 2) rows.push(cats.slice(i, i + 2).map((c) => ({ text: `${c.emoji || ''} ${c.name}`.trim(), callback_data: `cat:${t.id}:${c.id}` })));
  return { text: `❔ <b>${esc(t.note)}</b> · −${esc(formatMoney(t.amount, t.currency))} · ${t.date.slice(8)}.${t.date.slice(5, 7)}`, extra: { reply_markup: { inline_keyboard: rows } } };
}

export const cashQuestion = (accName) => `👛 <b>Cash check</b>: how much is in your <b>${esc(accName)}</b> right now? Just send the number, e.g. <code>1240</code>.`;

export function cashAnswer(state, r, accName) {
  const cur = state.settings.currency;
  if (!r.diff) return `✅ ${esc(accName)} matches exactly. Perfect tracking! 🏆`;
  return r.diff < 0
    ? `👛 ${esc(accName)} has ${esc(formatMoney(-r.diff, cur))} less than logged. I added it as <b>untracked cash</b>, so your balance is true again. Try logging cash right away next week 😉`
    : `👛 ${esc(accName)} has ${esc(formatMoney(r.diff, cur))} more than logged. I added it as <b>found cash</b>.`;
}

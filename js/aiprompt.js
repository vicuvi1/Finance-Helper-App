// "Ask an AI about my money": one long text, built fresh from your data every time you open it, that
// you copy and paste into any AI chat (ChatGPT, Claude, Gemini…). The app sends nothing anywhere: the
// text only leaves when you paste it. Pure and tested (tests/aiprompt.test.js).
//
// What's in it: who you are (currency, today), what to ask the AI, your money right now, every month
// since your first record (in / out / kept / rate), spending by category each month, what you buy most
// (notes), this month day by day, repeating bills, goals, debts and, if you choose, every record.

import * as M from './model.js';
import { convert } from './fx.js';
import { perMonth, describe } from './recurring.js';
import { debtList, debtStatus } from './debts.js';
import { addMonths, monthKey } from './dates.js';

// Whole units, no thousands dots: "1234.5" reads the same to every AI in every language.
const n = (bani) => {
  const v = Math.round(bani) / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
};
const clean = (s) => String(s ?? '').replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim();
const daysIn = (key) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).getUTCDate();

/** Months from your first record to this month ("YYYY-MM", oldest first). */
export function monthsOf(state, today) {
  const dates = (state.tx || []).map((t) => t.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && d <= today).sort();
  if (!dates.length) return [];
  const out = [];
  for (let k = monthKey(dates[0]), end = monthKey(today); k <= end && out.length < 1200; k = addMonths(k, 1)) out.push(k);
  return out;
}

/**
 * The text. opts.records: 'none' | 'year' (last 12 months) | 'all'.
 * Returns { text, chars, months, records } so the screen can show the size.
 */
export function buildPrompt(state, today, { records = 'none', now = Date.now() } = {}) {
  const cur = state.settings?.currency || 'MDL';
  const rates = M.knownRates(state);
  const catName = (id) => clean(M.category(state, id)?.name || id || 'Other');
  const accName = (id) => clean(M.account(state, id)?.name || id || '');
  const key = monthKey(today);
  const months = monthsOf(state, today);
  const L = [];
  // What counts as spending, exactly as in the monthly totals above: no loans to people, no
  // corrections, nothing marked "not counted"; a split record is its lines.
  const spent = (keys) => keys.flatMap((k) => M.monthSummary(state, k).expenses).filter((t) => t.date <= today);
  const csv = (v) => (/[",]/.test(v) ? `"${v.replace(/"/g, "'")}"` : v);
  const section = (title, fn) => {
    try {
      const body = fn();
      if (body && body.length) L.push('', `## ${title}`, ...body);
    } catch { /* one broken section never stops the rest */ }
  };

  const eur = cur === 'EUR' ? null : convert(100 * 100, 'EUR', cur, rates);
  const usd = cur === 'USD' ? null : convert(100 * 100, 'USD', cur, rates);
  L.push(
    '# My personal finances: data for you to analyse',
    '',
    `Exported from my money app "Finance Helper" on ${today}. All amounts are in ${cur} unless a line says otherwise.`
      + (eur ? ` Today 1 EUR ≈ ${n(eur / 100)} ${cur}.` : '') + (usd ? ` 1 USD ≈ ${n(usd / 100)} ${cur}.` : ''),
    `"In" = money that came in (income), "Out" = spending, "Kept" = In − Out. Transfers between my own accounts are not counted.`,
    '',
    '## What I would like from you',
    '- Read all of it first. Then tell me in plain words how I am doing with money and what changed over time.',
    '- Find patterns: months or categories where I overspend, things I buy often that add up, subscriptions I might not need.',
    '- Compare this month with my usual months. Say clearly what is good and what is a risk.',
    '- Give me 3 to 5 concrete things to do next, with amounts (for example "spend at most X on food this month").',
    '- If something in the data looks wrong or unclear, ask me before you assume.',
  );

  section('My money right now', () => {
    const out = [];
    const tot = M.totalBalance(state);
    out.push(`- All my money: ${n(tot.total)} ${cur}`);
    for (const v of M.accountValues(state)) {
      if (v.account.archived) continue;
      const a = v.account;
      const own = a.currency && a.currency !== cur ? ` (${n(v.own)} ${a.currency})` : '';
      out.push(`  - ${clean(a.name)}${a.kind ? ` [${clean(a.kind)}]` : ''}: ${v.inBase == null ? '?' : n(v.inBase)} ${cur}${own}`);
    }
    return out;
  });

  section(`This month so far (${key}, day ${Number(today.slice(8, 10))} of ${daysIn(key)})`, () => {
    const s = M.monthSummary(state, key);
    const out = [`- In: ${n(s.income)} · Out: ${n(s.expense)} · Kept: ${n(s.net)}${((r) => (r == null ? '' : ` · Savings rate (own money): ${Math.round(r * 100)}%`))(M.personalMonth(state, key).rate)}`];
    const lim = state.settings?.limit;
    if (lim?.on && lim.amount) out.push(`- My monthly limit for everyday spending: ${n(lim.amount)}`);
    return out;
  });

  section('Every month (oldest first)', () => {
    if (!months.length) return null;
    const out = ['| Month | In | Out | Kept | Savings rate | Records |', '|---|---|---|---|---|---|'];
    for (const k of months) {
      const s = M.monthSummary(state, k);
      out.push(`| ${k}${k === key ? ' (so far)' : ''} | ${n(s.income)} | ${n(s.expense)} | ${n(s.net)} | ${((r) => (r == null ? '–' : `${Math.round(r * 100)}%`))(M.personalMonth(state, k).rate)} | ${s.count} |`);
    }
    return out;
  });

  section('Spending by category, each month', () => {
    const out = [];
    for (const k of months) {
      const s = M.monthSummary(state, k);
      const rows = s.byCategory.filter((r) => r.amount > 0);
      if (rows.length) out.push(`- ${k}: ${rows.map((r) => `${catName(r.id)} ${n(r.amount)}`).join(', ')}`);
    }
    return out;
  });

  section('Where income came from, each month', () => {
    const out = [];
    for (const k of months) {
      const rows = M.monthSummary(state, k).bySource.filter((r) => r.amount > 0);
      if (rows.length) out.push(`- ${k}: ${rows.map((r) => `${catName(r.id)} ${n(r.amount)}`).join(', ')}`);
    }
    return out;
  });

  section('What I buy most (last 12 months, by note)', () => {
    const from = `${addMonths(key, -11)}-01`;
    const by = new Map();
    for (const t of spent(months.filter((k) => `${k}-31` >= from))) {
      const note = clean(t.note).toLowerCase().slice(0, 60);
      if (!note) continue;
      const x = by.get(note) || { note, times: 0, total: 0, cat: t.category };
      x.times++; x.total += Number.isInteger(t.base) ? t.base : t.amount || 0;
      by.set(note, x);
    }
    const rows = [...by.values()].sort((a, b) => b.total - a.total).slice(0, 40);
    if (!rows.length) return null;
    return ['| What | Times | Total | Category |', '|---|---|---|---|', ...rows.map((r) => `| ${r.note} | ${r.times} | ${n(r.total)} | ${catName(r.cat)} |`)];
  });

  section(`This month day by day (${key})`, () => {
    const by = new Map();
    for (const t of spent([key])) {
      const list = by.get(t.date) || [];
      list.push(`${clean(t.note) || catName(t.category)} ${n(Number.isInteger(t.base) ? t.base : t.amount || 0)}`);
      by.set(t.date, list);
    }
    return [...by.keys()].sort().map((d) => `- ${d}: ${by.get(d).join(', ')}`);
  });

  section('Repeating payments and income', () => {
    const rules = (state.recurring || []).filter((r) => !r.paused && r.every !== 'once');
    return rules.map((r) => `- ${clean(r.note || catName(r.category))}: ${r.type === 'income' ? '+' : ''}${n(r.amount)} ${r.currency && r.currency !== cur ? r.currency : ''} ${clean(describe(r))} (about ${n(perMonth(r))} a month, ${catName(r.category)})`.replace(/\s+\(/, ' ('));
  });

  section('My goals', () => (state.goals || []).filter((g) => !g.archived).map((g) => {
    const st = M.goalStatus(state, today, g);
    return `- ${clean(g.name)}: ${n(st.current)} of ${n(st.target)} (${Math.round((st.ratio || 0) * 100)}%)${g.doneAt ? ', reached' : st.eta ? `, on track for ${st.eta}` : ''}${g.deadline ? `, deadline ${g.deadline}` : ''}`;
  }));

  section('Debts (loans, credit cards)', () => debtList(state).map((d) => {
    const st = debtStatus(state, d, today);
    return `- ${clean(d.name)} (${d.kind === 'card' ? 'credit card' : 'loan'}): ${n(st.left)} left, ${d.rate || 0}% a year, paying ${n(d.payment || 0)} a month${st.payoff ? `, paid off ${st.payoff}` : ''}`;
  }));

  section('Money between me and people I know', () => M.peopleSummary(state).filter((p) => p.owesMe).map((p) =>
    `- ${clean(p.person.name || 'Someone')}: ${p.owesMe > 0 ? 'owes me' : 'I owe'} ${n(Math.abs(p.owesMe))}`));

  let recCount = 0;
  if (records !== 'none') {
    section(records === 'all' ? 'Every record' : 'Every record, last 12 months', () => {
      const from = records === 'all' ? '0000-00-00' : `${addMonths(key, -11)}-01`;
      const list = (state.tx || []).filter((t) => t.date >= from && t.date <= today && !t.planned).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      recCount = list.length;
      return ['(transfer = between my own accounts; loan-out / loan-in = money lent or borrowed, or paid back: none of these are spending or income.)', '```csv', 'date,type,amount,currency,category,account,note', ...list.map((t) => {
        const typ = t.transfer || t.type === 'transfer' ? 'transfer' : t.loan ? (t.type === 'expense' ? 'loan-out' : 'loan-in') : t.type;
        // A transfer has no category and two accounts: "Main card → Savings".
        const isMove = typ === 'transfer';
        const acc = isMove ? [accName(t.from), accName(t.to)].filter(Boolean).join(' → ') : accName(t.account);
        return [t.date, typ, n(t.amount || 0), t.currency || cur, isMove ? '' : csv(catName(t.category)), csv(acc), `"${clean(t.note).replace(/"/g, "'")}"`].join(',');
      }), '```'];
    });
  }

  L.push('', `(End of data. ${months.length} months${recCount ? `, ${recCount} records` : ''}.)`);
  const text = L.join('\n');
  void now;
  return { text, chars: text.length, months: months.length, records: recCount };
}

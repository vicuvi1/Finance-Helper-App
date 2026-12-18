// A report for any month or year (Reports → Report): totals, categories, the
// months, subscriptions, account balances and every record. As an Excel file
// (js/xlsx.js) or a printable page you can save as PDF. Pure and tested
// (tests/report.test.js); js/screens/report.js shows the picker and prints.

import { monthSummary, accountBalances, category } from './model.js';
import { addMonths, monthLabel, todayISO } from './dates.js';
import { formatMoney } from './money.js';
import { txRows } from './moneyexport.js';
import { subscriptionTable } from './subtable.js';
import { balanceSheet } from './assets.js';
import { fxWalletSummary } from './fxpnl.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The months from `from` to `to` ('YYYY-MM', both included). */
export function monthsBetweenKeys(from, to) {
  const out = [];
  for (let k = from; k <= to && out.length < 240; k = addMonths(k, 1)) out.push(k);
  return out;
}

/** The ready choices: this month, last month, this year, last year. */
export function periods(today = todayISO()) {
  const m = today.slice(0, 7);
  const y = Number(today.slice(0, 4));
  return [
    { id: 'this-month', label: monthLabel(m), from: m, to: m },
    { id: 'last-month', label: monthLabel(addMonths(m, -1)), from: addMonths(m, -1), to: addMonths(m, -1) },
    { id: 'this-year', label: `${y} so far`, from: `${y}-01`, to: m },
    { id: 'last-year', label: String(y - 1), from: `${y - 1}-01`, to: `${y - 1}-12` },
  ];
}

/** Everything the report shows, in the main currency (bani). */
export function reportData(state, from, to, { today = todayISO(), title = '' } = {}) {
  const months = monthsBetweenKeys(from, to).map((k) => monthSummary(state, k));
  const income = months.reduce((a, m) => a + m.income, 0);
  const expense = months.reduce((a, m) => a + m.expense, 0);
  const cats = new Map();
  for (const m of months) for (const { id, amount } of m.byCategory || []) cats.set(id, (cats.get(id) || 0) + amount);
  const categories = [...cats].filter(([, v]) => v > 0).map(([id, v]) => ({ id, name: category(state, id)?.name || 'Other', amount: v, share: expense > 0 ? v / expense : 0 })).sort((a, b) => b.amount - a.amount);
  const records = (state.tx || []).filter((t) => t.date && t.date.slice(0, 7) >= from && t.date.slice(0, 7) <= to);
  const bal = accountBalances(state);
  const accounts = (state.settings.accounts || []).filter((a) => !a.archived).map((a) => ({ name: a.name, currency: a.currency || state.settings.currency, balance: bal[a.id] || 0 }));
  const subs = subscriptionTable(state, today);
  // Compare with the immediately preceding window of the same number of months.
  const span = Math.max(1, months.length);
  const prevTo = addMonths(from, -1);
  const prevFrom = addMonths(prevTo, -(span - 1));
  const prevMonths = monthsBetweenKeys(prevFrom, prevTo).map((k) => monthSummary(state, k));
  const prevIncome = prevMonths.reduce((a, m) => a + m.income, 0);
  const prevExpense = prevMonths.reduce((a, m) => a + m.expense, 0);
  const prevHas = prevIncome > 0 || prevExpense > 0;
  const bs = balanceSheet(state, today);
  const fxScope = from.slice(0, 4) === to.slice(0, 4) && from.slice(0, 4) === today.slice(0, 4) ? 'year' : 'all';
  const fx = fxWalletSummary(state, today, { scope: fxScope });
  return {
    title: title || (from === to ? monthLabel(from) : `${monthLabel(from)} – ${monthLabel(to)}`),
    from, to, currency: state.settings.currency || 'MDL',
    income, expense, kept: income - expense, rate: income > 0 ? (income - expense) / income : null,
    previous: prevHas ? { from: prevFrom, to: prevTo, income: prevIncome, expense: prevExpense, kept: prevIncome - prevExpense } : null,
    months: months.map((m) => ({ key: m.key, income: m.income, expense: m.expense, kept: m.net })),
    categories, records, accounts,
    balanceSheet: {
      liquid: bs.liquid,
      assetsTotal: bs.assetsTotal,
      liabilitiesTotal: bs.liabilitiesTotal,
      netWorth: bs.netWorth,
      debtRatio: bs.debtRatio,
      assets: bs.assets.map((a) => ({ name: a.name, kind: a.kind, value: a.value, currency: a.currency, inBase: a.inBase, delta: a.delta })),
      debts: bs.debts.filter((x) => !x.done).map((x) => ({ name: x.name, kind: x.kind, left: x.left, payment: x.payment, currency: x.currency, inBase: x.inBase, utilPct: x.cycle?.utilization != null ? Math.round(x.cycle.utilization * 100) : null })),
    },
    fx: fx.wallets.length ? { scope: fx.scope, totals: fx.totals, wallets: fx.wallets } : null,
    subscriptions: subs.rows.filter((x) => x.status !== 'paused').map((x) => ({ name: x.name, amount: x.rule.amount, currency: x.rule.currency, every: x.rule.every, next: x.next, monthly: x.monthly })),
    subsMonth: subs.month,
  };
}

const lei = (c) => Math.round(c) / 100;

/** The Excel sheets: Summary, Categories, Months, Subscriptions, Accounts, Records. */
export function reportSheets(state, d) {
  const cur = d.currency;
  return [
    { name: 'Summary', rows: [
      ['Report', d.title], ['From', d.from], ['To', d.to], [],
      [`Earned (${cur})`, lei(d.income)], [`Spent (${cur})`, lei(d.expense)], [`Kept (${cur})`, lei(d.kept)],
      ['Kept %', d.rate == null ? '' : Math.round(d.rate * 1000) / 10], ['Records', d.records.length],
      [`Subscriptions a month (${cur})`, lei(d.subsMonth)],
    ] },
    { name: 'Categories', rows: [['Category', `Spent (${cur})`, 'Share %'], ...d.categories.map((c) => [c.name, lei(c.amount), Math.round(c.share * 1000) / 10])] },
    { name: 'Months', rows: [['Month', `Earned (${cur})`, `Spent (${cur})`, `Kept (${cur})`], ...d.months.map((m) => [monthLabel(m.key), lei(m.income), lei(m.expense), lei(m.kept)])] },
    { name: 'Subscriptions', rows: [['Name', 'Amount', 'Currency', 'How often', 'Next payment', `A month (${cur})`], ...d.subscriptions.map((s) => [s.name, lei(s.amount), s.currency, s.every, s.next || '', s.monthly == null ? '' : lei(s.monthly)])] },
    { name: 'Accounts', rows: [['Account', 'Balance now', 'Currency'], ...d.accounts.map((a) => [a.name, lei(a.balance), a.currency])] },
    { name: 'Records', rows: txRows(state, d.records), filterRows: d.records.length },
    ...(d.balanceSheet && (d.balanceSheet.assets.length || d.balanceSheet.debts.length) ? [{
      name: 'Balance sheet',
      rows: [
        ['Section', 'Item', `Amount (${cur})`, 'Notes'],
        ['Summary', 'Liquid money', lei(d.balanceSheet.liquid), 'Cash, cards & bank accounts'],
        ['Summary', 'Other assets', lei(d.balanceSheet.assetsTotal), `${d.balanceSheet.assets.length} asset(s)`],
        ['Summary', 'Debts & credit cards', -lei(d.balanceSheet.liabilitiesTotal), `${d.balanceSheet.debts.length} active`],
        ['Summary', 'True net worth', lei(d.balanceSheet.netWorth), 'Liquid + Assets - Debts'],
        ...d.balanceSheet.assets.map((a) => ['Asset', a.name, a.inBase != null ? lei(a.inBase) : lei(a.value), a.currency]),
        ...d.balanceSheet.debts.map((x) => ['Liability', x.name, -(x.inBase != null ? lei(x.inBase) : lei(x.left)), x.utilPct != null ? `${x.utilPct}% limit used` : x.kind]),
      ],
    }] : []),
  ];
}

/** The printable executive financial statement (Preview modal or Save as PDF via print dialog). */
export function reportHTML(d, { hidden = false, sections = {} } = {}) {
  const show = { balance: true, fx: true, subs: true, accounts: true, ...sections };
  const f = (c, cur = d.currency, sign = false) => (hidden ? '••••' : esc(formatMoney(c, cur, { reveal: true, sign })));
  const bar = (share) => `<span class="rp-bar"><i style="width:${Math.max(1, Math.round(share * 100))}%"></i></span>`;
  const delta = (now, prev, goodUp = true) => {
    if (!d.previous || hidden || !prev) return '';
    const pct = Math.round(((now - prev) / Math.abs(prev)) * 100);
    if (!pct) return '<small class="rp-delta">same vs prior</small>';
    const cls = (goodUp ? pct > 0 : pct < 0) ? 'pos' : 'neg';
    return `<small class="rp-delta ${cls}">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs prior</small>`;
  };
  const bs = d.balanceSheet;
  const fx = d.fx;
  return `<article class="report rp-exec" data-testid="pdf-statement">
    <header>
      <div>
        <div class="rp-kicker">Personal Financial Statement</div>
        <h1>${esc(d.title)}</h1>
        <p>Finance Helper · ${esc(d.from)}${d.to !== d.from ? ` to ${esc(d.to)}` : ''} · generated ${esc(new Date().toLocaleDateString())}</p>
      </div>
      <div class="rp-cur-pill">${esc(d.currency)}</div>
    </header>
    <section class="rp-totals">
      <div><span>Earned</span><b>${f(d.income)}</b>${delta(d.income, d.previous?.income, true)}</div>
      <div><span>Spent</span><b>${f(d.expense)}</b>${delta(d.expense, d.previous?.expense, false)}</div>
      <div><span>Kept</span><b>${f(d.kept)}</b>${delta(d.kept, d.previous?.kept, true)}</div>
      <div><span>Savings rate</span><b>${d.rate == null ? '—' : `${Math.round(d.rate * 100)}%`}</b></div>
    </section>
    ${show.balance && bs ? `<section class="rp-sec">
      <h2>Balance sheet snapshot</h2>
      <div class="rp-totals rp-bs">
        <div><span>Liquid money</span><b>${f(bs.liquid)}</b></div>
        <div><span>Other assets</span><b>${f(bs.assetsTotal)}</b></div>
        <div><span>Debts &amp; cards</span><b>${bs.liabilitiesTotal ? `−${f(bs.liabilitiesTotal)}` : f(0)}</b></div>
        <div><span>True net worth</span><b>${f(bs.netWorth)}</b></div>
      </div>
      ${bs.assets.length || bs.debts.length ? `<table class="rp-subtable"><thead><tr><th>Balance sheet item</th><th>Kind</th><th>Amount</th></tr></thead><tbody>
        ${bs.assets.map((a) => `<tr><td>${esc(a.name)}</td><td>Asset (${esc(a.kind)})</td><td>${f(a.inBase ?? a.value)}</td></tr>`).join('')}
        ${bs.debts.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.kind === 'card' ? `Credit card${x.utilPct != null ? ` · ${x.utilPct}% used` : ''}` : x.kind === 'installment' ? '0% Installment' : 'Loan'}</td><td>−${f(x.inBase ?? x.left)}</td></tr>`).join('')}
      </tbody></table>` : ''}
    </section>` : ''}
    ${show.fx && fx ? `<section class="rp-sec">
      <h2>Multi-currency FX impact</h2>
      <div class="rp-totals">
        <div><span>Unrealized FX</span><b>${f(fx.totals.unrealized, d.currency, true)}</b></div>
        <div><span>Realized FX</span><b>${f(fx.totals.realized, d.currency, true)}</b></div>
        <div><span>Bank spreads</span><b>${fx.totals.spread ? `−${f(fx.totals.spread)}` : f(0)}</b></div>
        <div><span>Net FX impact</span><b>${f(fx.totals.netImpact, d.currency, true)}</b></div>
      </div>
    </section>` : ''}
    <section class="rp-sec">
      <h2>Where the money went</h2>
      <table><thead><tr><th>Category</th><th></th><th>Spent</th><th>Share</th></tr></thead><tbody>
        ${d.categories.map((c) => `<tr><td>${esc(c.name)}</td><td>${bar(c.share)}</td><td>${f(c.amount)}</td><td>${Math.round(c.share * 100)}%</td></tr>`).join('') || '<tr><td colspan="4">Nothing spent.</td></tr>'}
      </tbody></table>
    </section>
    ${d.months.length > 1 ? `<section class="rp-sec"><h2>Month by month</h2><table><thead><tr><th>Month</th><th>Earned</th><th>Spent</th><th>Kept</th></tr></thead><tbody>${d.months.map((m) => `<tr><td>${esc(monthLabel(m.key))}</td><td>${f(m.income)}</td><td>${f(m.expense)}</td><td>${f(m.kept)}</td></tr>`).join('')}</tbody></table></section>` : ''}
    ${show.subs && d.subscriptions.length ? `<section class="rp-sec"><h2>Subscriptions</h2><table><thead><tr><th>Name</th><th>Amount</th><th>Next</th><th>A month</th></tr></thead><tbody>${d.subscriptions.map((s) => `<tr><td>${esc(s.name)}</td><td>${f(s.amount, s.currency)}</td><td>${esc(s.next || '')}</td><td>${s.monthly == null ? '—' : f(s.monthly)}</td></tr>`).join('')}<tr class="rp-sum"><td colspan="3">Total a month</td><td>${f(d.subsMonth)}</td></tr></tbody></table></section>` : ''}
    ${show.accounts ? `<section class="rp-sec"><h2>Accounts now</h2><table><tbody>${d.accounts.map((a) => `<tr><td>${esc(a.name)}</td><td>${f(a.balance, a.currency)}</td></tr>`).join('')}</tbody></table></section>` : ''}
    <p class="rp-foot">${d.records.length.toLocaleString()} records in this period. The Excel export lists every record and the Balance sheet tab.</p>
  </article>`;
}

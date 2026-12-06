// Plan → Future (#future): all your money for the next 12 months (the same forecast as
// Plan's cash-flow forecast, js/timeline.js: bills and income on their dates, planned buys), and up
// to two plans side by side ("What if I earn 3 000 more?", "What if I buy a car in
// May?"), drawn on one chart. The investing starter (investView) is shown further down
// This year (js/screens/thisyear.js), after Big plans and Planned buys. Numbers: js/future.js.
// The plans are this device's own (meta.scenarios): trying ideas changes no record.

import { ctx, esc } from '../ctx.js';
import { formatMoney, evalAmount, centsToPlain } from '../money.js';
import { todayISO, monthLabel, addMonths, monthKey, monthsBetween } from '../dates.js';
import { multiLineChart } from '../charts.js';
import { compareScenarios, investPlan } from '../future.js';
import { taxRow } from '../yearplan.js';
import { bigEvents } from '../timeline.js';

const COLORS = ['var(--gold)', 'var(--income)', 'var(--info, #6aa7ff)'];
const blank = (i) => ({ name: i ? 'Plan B' : 'Plan A', income: 0, spend: 0, from: 1, oneOff: [] });

function plans() {
  const m = ctx.state.meta || (ctx.state.meta = {});
  if (!Array.isArray(m.scenarios)) m.scenarios = [];
  return m.scenarios;
}
function save() { ctx.persist?.(); ctx.render(); }

const short = (c) => formatMoney(Math.round(c / 100) * 100, ctx.state.settings.currency, { compact: true });

function planCard(s, i, line, today) {
  const key = monthKey(today);
  const monthOpts = (sel) => Array.from({ length: 12 }, (_, k) => k + 1).map((m) => `<option value="${m}"${m === sel ? ' selected' : ''}>${esc(monthLabel(addMonths(key, m)))}</option>`).join('');
  const one = s.oneOff?.[0] || { month: 3, amount: 0, label: '' };
  const vs = line.vsBase;
  return `<section class="card fu-plan" style="--fu-c:${COLORS[i + 1]}" data-testid="fu-plan">
    <div class="fu-plan-h"><i aria-hidden="true"></i><input class="fu-name" data-fu="name" data-i="${i}" value="${esc(s.name)}" maxlength="40" aria-label="Plan name"><button type="button" class="icon-btn" data-act="fu-del" data-i="${i}" aria-label="Remove this plan">✕</button></div>
    <div class="fu-fields">
      <label class="field"><span>Earn a month (+ or −)</span><input type="text" data-fu="income" data-i="${i}" inputmode="decimal" value="${s.income ? esc(centsToPlain(s.income)) : ''}" placeholder="0"></label>
      <label class="field"><span>Spend a month (+ or −)</span><input type="text" data-fu="spend" data-i="${i}" inputmode="decimal" value="${s.spend ? esc(centsToPlain(s.spend)) : ''}" placeholder="0"></label>
      <label class="field"><span>Starting</span><select data-fu="from" data-i="${i}">${monthOpts(s.from || 1)}</select></label>
      <label class="field"><span>One big buy</span><input type="text" data-fu="oneAmount" data-i="${i}" inputmode="decimal" value="${one.amount ? esc(centsToPlain(one.amount)) : ''}" placeholder="0"></label>
      <label class="field"><span>In</span><select data-fu="oneMonth" data-i="${i}">${monthOpts(one.month || 3)}</select></label>
    </div>
    <div class="fu-res">
      <span><small>In 12 months</small><b>${esc(short(line.end))}</b></span>
      <span><small>Than as now</small><b class="${vs >= 0 ? 'income' : 'expense'}">${vs >= 0 ? '+' : '−'}${esc(short(Math.abs(vs)))}</b></span>
      <span><small>Lowest</small><b class="${line.lowest.value < 0 ? 'expense' : ''}">${esc(short(line.lowest.value))}</b><small>${esc(monthLabel(line.lowest.key, true))}</small></span>
    </div>
    ${line.belowZero ? `<p class="fu-warn">Your money would go under zero in ${esc(monthLabel(line.belowZero))}.</p>` : ''}
  </section>`;
}

/** The investing starter card (This year shows it after Big plans and Planned buys). */
export function investView(today = todayISO()) {
  const p = investPlan(ctx.state, today);
  const cur = ctx.state.settings.currency;
  const f = (c) => formatMoney(c, cur);
  const steps = [
    ['fund', 'An emergency fund first', p.target ? `${f(p.target)} (6 months of spending). You have ${f(p.have)}${p.fundOk ? ': done.' : `, ${f(p.gap)} to go${p.monthsToFund ? `, about ${p.monthsToFund} month${p.monthsToFund === 1 ? '' : 's'} at your pace` : ''}.`}` : 'Log a few months of spending to see your target.'],
    ['invest', 'Then a fixed amount every month', p.monthly ? `${f(p.monthly)} a month: half of what you keep. Move it on payday, before you spend.` : 'Once you keep money each month, half of it.'],
    ['grow', 'Let time do the work', p.monthly ? p.growth.map((g) => `${g.years} years: ${short(g.value)} (you put in ${short(g.paidIn)})`).join(' · ') : 'Small and regular beats big and rare.'],
  ];
  const at = p.fundOk ? 1 : 0;
  return `<section class="card fu-invest" data-testid="fu-invest">
    <h2>Investing starter</h2>
    <ol class="fu-steps">${steps.map(([id, t, d], k) => `<li class="${k < at ? 'done' : k === at ? 'now' : ''}"><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}</ol>
    <p class="muted small">Growth uses an example ${p.ratePct}% a year after fees, the long-run kind of number for a broad world index fund. Real returns go up and down, and some years are negative. This is a learning tool, not advice.</p>
  </section>`;
}

function futureMarkers(c, today) {
  const key = monthKey(today);
  const seen = new Set();
  const list = [c.base, ...c.scenarios].flatMap((line) => bigEvents(line.events || [], c.base.start))
    .filter((e) => e.kind !== 'usual' && e.every !== 'month' && e.kind !== 'scenario')
    .filter((e) => { const k = `${e.date}|${e.label}|${e.all}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const byMonth = new Map();
  for (const e of list) {
    const i = Math.max(1, monthsBetween(key, monthKey(e.date))); // the rest of this month shows in next month's point
    if (i > 12) continue;
    const have = byMonth.get(i);
    if (!have || Math.abs(e.all) > Math.abs(have.all)) byMonth.set(i, e);
  }
  const out = [...byMonth].sort((a, b) => a[0] - b[0])
    .map(([i, e]) => ({ i, label: `${e.label} ${e.all > 0 ? '+' : '−'}${short(Math.abs(e.all))}`, kind: e.mark }));
  // The next tax deadline (once you picked a tax situation), as a bill mark in its month.
  const tax = taxRow(ctx.state, today);
  if (tax?.next) {
    const i = Math.max(1, monthsBetween(key, monthKey(tax.next.date)));
    if (i <= 12) out.push({ i, label: `${tax.next.label}: about ${short(tax.byDeadline)}`, kind: 'bill' });
  }
  return out;
}

export function view() {
  const { state } = ctx;
  const today = todayISO();
  const list = plans();
  const c = compareScenarios(state, today, list);
  const lbl = (k) => monthLabel(k, true);
  const series = [{ name: 'As now', color: COLORS[0], points: c.base.points.map((p) => ({ label: lbl(p.key), value: p.value })) },
    ...c.scenarios.map((s, i) => ({ name: s.name, color: COLORS[i + 1], dash: true, points: s.points.map((p) => ({ label: lbl(p.key), value: p.value })) }))];
  const fmt = (v) => short(v);
  const pace = c.pace;
  // The likely range of "as now" (a band), and one mark per month for its biggest one-off:
  // a planned or "what if" buy, a yearly bill, an invoice (not the salary and rent every month).
  series[0].band = c.base.points.map((p) => ({ low: p.low ?? p.value, high: p.high ?? p.value }));
  const markers = futureMarkers(c, today);
  return `<header class="top"><div><h1>Future</h1><div class="sub">All your money for the next 12 months · try plans side by side · nothing here changes your records</div></div></header>
    <section class="card fu-main" data-testid="future">
      <div class="fu-legend">${series.map((x) => `<span><i style="background:${x.color}"></i>${esc(x.name)} <b>${esc(short(x.points.at(-1).value))}</b></span>`).join('')}</div>
      ${pace.months || pace.partial ? multiLineChart(series, fmt, { label: 'Your money over the next 12 months', axis: (v) => short(v), split: 0, markers }) : '<div class="empty"><b>Not enough months yet</b>Log at least one full month to see where your money is heading.</div>'}
      <p class="muted small">${pace.partial ? 'At this month\'s pace so far (spending stretched to the whole month):' : `At your pace of the last ${pace.months} month${pace.months === 1 ? '' : 's'}:`} ${esc(short(pace.income))} in, ${esc(short(pace.spent))} out, <b>${pace.kept >= 0 ? '+' : '−'}${esc(short(Math.abs(pace.kept)))}</b> a month.</p>
      <p class="muted small">The line is the same forecast as Plan's cash flow: your regular bills and income on their dates${c.base.events?.some((e) => e.kind === 'usual') ? ' (your usual income as an estimate, since no regular income is set up)' : ''}, unpaid invoices, planned big expenses and your everyday spending. Savings and crypto stay as they are. The likely range widens the further ahead it looks.</p>
    </section>
    <div class="fu-plans">
      ${c.scenarios.map((s, i) => planCard(list[i], i, s, today)).join('')}
      ${list.length < 2 ? `<button type="button" class="card fu-add" data-act="fu-add" data-testid="fu-add"><b>+ Try a plan</b><span>Earn more, spend less, a big buy… and see it next to "as now"</span></button>` : ''}
    </div>`;
}

export function onClick(act, el) {
  const list = plans();
  if (act === 'fu-add') { if (list.length < 2) list.push(blank(list.length)); save(); return true; }
  if (act === 'fu-del') { list.splice(Number(el.dataset.i), 1); save(); return true; }
  return false;
}

export function onChange(el) {
  const k = el.dataset.fu;
  if (!k) return false;
  const s = plans()[Number(el.dataset.i)];
  if (!s) return true;
  const money = (v) => { const t = String(v).trim(); if (!t) return 0; const neg = /^[−-]/.test(t); const c = evalAmount(t.replace(/^[−+-]/, '')); return c == null ? null : neg ? -c : c; };
  if (k === 'name') s.name = el.value.trim().slice(0, 40) || 'Plan';
  else if (k === 'income' || k === 'spend') { const c = money(el.value); if (c == null) { ctx.toast('Type a number, e.g. 3000 or -500'); return true; } s[k] = c; }
  else if (k === 'from') s.from = Number(el.value) || 1;
  else if (k === 'oneAmount' || k === 'oneMonth') {
    const one = s.oneOff?.[0] || { month: 3, amount: 0, label: '' };
    if (k === 'oneAmount') { const c = money(el.value); if (c == null) { ctx.toast('Type a number, e.g. 25000'); return true; } one.amount = c; } else one.month = Number(el.value) || 1;
    s.oneOff = one.amount ? [one] : [{ ...one, amount: 0 }];
  }
  save();
  return true;
}

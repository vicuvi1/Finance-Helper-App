// Reports for any period: a month, quarter, year or your own dates. Totals
// with "vs the period before", money over time, and breakdowns by category,
// source, account, person and currency. Exports to Excel.
//
// "Where it went" goes one level deeper: a treemap of your categories; click
// one (there, in the table or in the flow chart) to see its subcategories,
// then the records and the shops behind them. A breadcrumb (or Esc) goes
// back up. Filters (account, tag, person) and a search ("all coffee this
// year") narrow everything on the page.

import { ctx, esc } from '../ctx.js';
import { reportNames } from './brief.js';
import * as Graph from './explore.js';
import { spendingMap } from '../habits.js';
import { streaks, streakLine } from '../streaks.js';
import * as ReportSheet from './report.js';
import * as M from '../model.js';
import * as T from '../cattree.js';
import { formatMoney, isMoneyHidden } from '../money.js';
import { DOW_LONG, todayISO, monthKey, monthLabel, addMonths, daysInMonth, isValidISO, dayLabel } from '../dates.js';
import { trendChart, dailyChart, sankeyChart, lineChart } from '../charts.js';
import { paceCompare } from '../planreal.js';
import { mark } from '../arrange.js';
import * as Arrange from './arrange.js';
import { moneyFlowChart, waterfallHTML, heatYearHTML, trendCardsHTML } from '../flowcharts.js';
import { shopChanges, spendingStory, comparisonDates, compareSpending, spendingGroups, yearHeat, categoryTrends, waterfallSteps } from '../repdata.js';
import { monthSheet } from '../importer.js';
import { workbook } from '../xlsx.js';
import { parseQuery, searchTx, relRange } from '../search.js';
import { expandSplits } from '../splits.js';
import { catIcon, subColor } from './categories.js';
import * as Spending from './spending.js';
import * as IncomeSources from './incomesources.js';
import * as IS from '../incomesources.js';
import * as AiPrompt from './aiprompt.js';
import { fxExchangeSummary } from '../logextras.js';
import { formatRate } from '../fx.js';
import { countsAsSpending, signed, isRefund } from '../catshare.js';
import { withArchive, cutoffOf } from '../archive.js';

const PRESETS = [
  { id: 'month', name: 'Month' },
  { id: 'quarter', name: 'Quarter' },
  { id: 'year', name: 'Year' },
  { id: 'lastyear', name: 'Last year' },
  { id: 'all', name: 'All time' },
  { id: 'custom', name: 'Custom' },
];

const rs = {
  preset: 'month', month: null, from: null, to: null, sankeyMode: 'flow',
  drill: { cat: null, sub: null }, zoom: null, origin: null,
  q: '', acc: '', tag: '', person: '',
  groupBy: 'category', groupId: null,
};
Graph.bindExplorer(rs);

function range() {
  const today = todayISO();
  const m = rs.month || monthKey(today);
  const end = (k) => `${k}-${String(daysInMonth(k)).padStart(2, '0')}`;
  switch (rs.preset) {
    case 'quarter': {
      const q = Math.floor((Number(m.slice(5)) - 1) / 3);
      const first = `${m.slice(0, 4)}-${String(q * 3 + 1).padStart(2, '0')}`;
      return { from: `${first}-01`, to: end(addMonths(first, 2)), label: `Q${q + 1} ${m.slice(0, 4)}`, step: 3 };
    }
    case 'year': return { from: `${m.slice(0, 4)}-01-01`, to: `${m.slice(0, 4)}-12-31`, label: m.slice(0, 4), step: 12 };
    case 'lastyear': { const y = Number(today.slice(0, 4)) - 1; return { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y) }; }
    case 'all': {
      const dates = withArchive(ctx.state).tx.map((t) => t.date).sort();
      return { from: dates[0] || today, to: dates.at(-1) > today ? dates.at(-1) : today, label: 'All time' };
    }
    case 'custom': {
      const from = isValidISO(rs.from || '') ? rs.from : `${monthKey(today)}-01`;
      const to = isValidISO(rs.to || '') && rs.to >= from ? rs.to : today;
      return { from, to, label: `${from} → ${to}` };
    }
    default: return { from: `${m}-01`, to: end(m), label: monthLabel(m), step: 1 };
  }
}

// The records this page looks at (filters and search) and the period: a
// search that names one ("this year", "2025", "march") picks it.
function scope() {
  const today = todayISO();
  let r0 = range();
  // Archived years (js/archive.js) are read when the period, its year before or a search reaches back there.
  const cut = cutoffOf(ctx.state);
  const state = cut && (ctx.ui?.reportView==='explore' || `${Number(r0.from.slice(0, 4)) - 1}-01-01` < cut || rs.q.trim()) ? withArchive(ctx.state) : ctx.state;
  // Split records as their lines (js/splits.js), so a tag or search on one line finds that part.
  const all = expandSplits(state.tx);
  let list = all;
  if (rs.acc) list = list.filter((t) => t.account === rs.acc || t.from === rs.acc || t.to === rs.acc);
  if (rs.tag) list = list.filter((t) => M.tagsOf(t.note).includes(rs.tag));
  if (rs.person) list = list.filter((t) => t.person === rs.person);
  const q = rs.q.trim();
  if (q) {
    const pq = parseQuery(q);
    const rr = relRange(pq.rel, today)
      || (pq.year && !pq.months.length ? { from: `${pq.year}-01-01`, to: `${pq.year}-12-31` } : null)
      || (pq.from || pq.to ? { from: pq.from || r0.from, to: pq.to || r0.to } : null);
    if (rr) r0 = { ...rr, label: `"${q}"`, searched: true };
    list = searchTx({ ...state, tx: list }, pq, today);
  }
  const filtered = list !== all;
  return { r0, fs: filtered ? { ...state, tx: list } : state, filtered };
}

function delta(now, before, { goodWhenUp = true } = {}) {
  if (!before) return '';
  const p = Math.round(((now - before) / Math.abs(before)) * 100);
  if (!p) return '<span class="delta muted">same as before</span>';
  const good = goodWhenUp ? p > 0 : p < 0;
  return `<span class="delta ${good ? 'income' : 'expense'}">${p > 0 ? '▲' : '▼'} ${Math.abs(p)}% vs before</span>`;
}

// "▲ 12%" for spending: up is red, down is green.
function change(now, before, title = '') {
  if (!before) return now ? '<span class="muted" title="Nothing to compare with">new</span>' : '<span class="muted">–</span>';
  const p = Math.round(((now - before) / before) * 100);
  if (!p) return `<span class="muted" title="${esc(title)}">same</span>`;
  return `<span class="delta ${p > 0 ? 'expense' : 'income'}" title="${esc(title)}">${p > 0 ? '▲' : '▼'}${Math.abs(p)}%</span>`;
}

function table(head, rows, cls = '') {
  return `<div class="table-wrap"><table class="rep-table ${cls}"><thead><tr>${head.map((h, i) => `<th${i > 0 ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="muted" style="text-align:center; padding:18px;">Nothing in this period.</td></tr>`}</tbody></table></div>`;
}

// ---------- "Where it went" ----------

function drillState(state) {
  const d = rs.drill;
  const c = d.cat && M.category(state, d.cat);
  if (!c || c.type !== 'expense') return { cat: null, sub: null };
  const sub = d.sub === T.NO_SUB ? T.NO_SUB : (T.subById(state, d.sub)?.parent === c.id ? d.sub : null);
  return { cat: c.id, sub };
}

function whereItWent(state, fs, r, r0) {
  const money = ctx.money;
  const { cat, sub } = drillState(state);
  const expenses = r.list.filter((t) => countsAsSpending(t));
  const prevExpenses = r.prev.list.filter((t) => countsAsSpending(t));
  const months = Math.max(1, r.days / 30.44);
  const c = cat ? M.category(state, cat) : null;
  const s = sub && sub !== T.NO_SUB ? T.subById(state, sub) : null;
  const inCat = (t) => t.category === cat;
  const inSub = (t) => inCat(t) && (sub === T.NO_SUB ? !T.subOf(state, t) : t.sub === sub && !!T.subOf(state, t));
  const levelList = !cat ? expenses : !sub ? expenses.filter(inCat) : expenses.filter(inSub);
  const levelTotal = levelList.reduce((a, t) => a + signed(t, M.B(t)), 0);
  const subName = (id) => (id === T.NO_SUB ? 'No subcategory' : T.subById(state, id)?.name || 'Unknown');

  // Rows for the treemap and the table at this level.
  let items = [];
  if (!cat) {
    const prev = new Map(r.prev.spending.rows.map((x) => [x.id, x.amount]));
    const { avg, months: n } = T.monthlyAverage(fs, r.from, (t) => t.category);
    items = r.spending.rows.map((x) => {
      const cc = M.category(state, x.id);
      return { id: x.id, act: `data-act="rep-drill" data-cat="${esc(x.id)}"`, icon: cc?.emoji || '', name: cc?.name || 'Unknown', color: ctx.catColor(x.id), amount: x.amount, share: x.share, count: x.count, prev: prev.get(x.id) || 0, avg: n ? avg.get(x.id) || 0 : null, subs: T.subsOf(state, x.id).length };
    });
  } else if (!sub) {
    const cur = T.totalsBySub(state, expenses, cat);
    const prev = new Map(T.totalsBySub(state, prevExpenses, cat).rows.map((x) => [x.id, x.amount]));
    const { avg, months: n } = T.monthlyAverage(fs, r.from, (t) => (t.category === cat ? T.subOf(state, t)?.id || T.NO_SUB : null));
    items = cur.rows.map((x) => {
      const ss = x.id === T.NO_SUB ? null : T.subById(state, x.id);
      return { id: x.id, act: `data-act="rep-drill" data-cat="${esc(cat)}" data-sub="${esc(x.id)}"`, icon: ss?.emoji || (ss ? '' : '❔'), name: subName(x.id), color: ss ? subColor(state, ss) : 'var(--faint)', amount: x.amount, share: x.share, count: x.count, prev: prev.get(x.id) || 0, avg: n ? avg.get(x.id) || 0 : null };
    });
  } else {
    // The shops and notes inside one subcategory.
    items = T.topMerchants(levelList, 12).map((m, i) => ({ id: m.key, act: `data-act="rep-search" data-q="${esc(m.key)}"`, icon: '', name: m.label, color: `color-mix(in srgb, ${s ? subColor(state, s) : ctx.catColor(cat)} ${Math.max(40, 100 - i * 8)}%, var(--surface))`, amount: m.amount, share: levelTotal ? m.amount / levelTotal : 0, count: m.count }));
  }

  const rects = T.treemap(items.map((x) => x.amount), 2.1);
  const tiles = items.map((x, i) => {
    const rc = rects[i];
    if (!rc) return '';
    const area = rc.w * rc.h;
    const size = area < 180 ? 'xs' : area < 520 ? 's' : '';
    return `<button type="button" class="tm-tile ${size}" ${x.act} data-tm="${rc.x.toFixed(2)},${rc.y.toFixed(2)},${rc.w.toFixed(2)},${rc.h.toFixed(2)}" style="left:${rc.x.toFixed(3)}%;top:${rc.y.toFixed(3)}%;width:${rc.w.toFixed(3)}%;height:${rc.h.toFixed(3)}%;--c:${x.color};--d:${Math.min(i, 14)}" title="${esc(`${x.name}: ${money(x.amount)} · ${Math.round(x.share * 100)}%`)}">
      <span class="tm-in">${x.icon ? `<span class="tm-ic" aria-hidden="true">${esc(x.icon)}</span>` : ''}<span class="tm-n">${esc(x.name)}</span><span class="tm-v">${money(x.amount, { compact: true })} · ${Math.round(x.share * 100)}%</span></span>
    </button>`;
  }).join('');
  const zoom = rs.zoom ? ` tm-zoom-${rs.zoom}` : '';
  const origin = rs.origin ? `--ox:${rs.origin.x}%;--oy:${rs.origin.y}%;` : '';
  rs.zoom = null;

  const crumbs = [`<button type="button" class="crumb" data-act="rep-drill" ${!cat ? 'aria-current="page"' : ''}>All spending</button>`];
  if (c) crumbs.push(`<button type="button" class="crumb" data-act="rep-drill" data-cat="${esc(c.id)}" ${!sub ? 'aria-current="page"' : ''}>${c.emoji ? `${esc(c.emoji)} ` : ''}${esc(c.name)}</button>`);
  if (sub) crumbs.push(`<button type="button" class="crumb" aria-current="page">${s?.emoji ? `${esc(s.emoji)} ` : ''}${esc(subName(sub))}</button>`);

  const waiting = levelList.filter((t) => T.needsSub(state, t));
  const avgTitle = (x) => (x.avg == null ? 'No earlier months to compare with' : `Average month: ${money(x.avg)}`);
  const head = !cat ? ['Category', 'Spent', 'Share', 'vs before', 'vs avg month', 'Records'] : ['Subcategory', 'Spent', 'Share', 'vs before', 'vs avg month', 'Records'];
  const rowsHtml = items.map((x) => `<tr class="click" ${x.act} tabindex="0">
      <td><div class="rep-cat-name">${x.icon ? `<span class="ci">${esc(x.icon)}</span>` : ctx.dot(x.color)}<span>${esc(x.name)}</span>${x.subs ? `<span class="muted small rep-subcount">${x.subs}</span>` : ''}</div></td>
      <td class="num font-num"><b>${money(x.amount)}</b></td>
      <td class="num"><div class="rep-share-cell"><div class="rep-share-bar"><i style="width:${Math.round(x.share * 100)}%; background:${x.color}"></i></div><span class="font-num muted">${Math.round(x.share * 100)}%</span></div></td>
      <td class="num">${change(x.amount, x.prev, x.prev ? `Before: ${money(x.prev)}` : '')}</td>
      <td class="num">${x.avg == null ? '<span class="muted" title="No earlier months">–</span>' : change(Math.round(x.amount / months), x.avg, avgTitle(x))}</td>
      <td class="num font-num muted">${x.count}</td>
    </tr>`);

  const merchants = sub ? [] : T.topMerchants(levelList, 8);
  const maxM = merchants[0]?.amount || 1;
  const records = sub ? M.sortTx(levelList) : [];
  const empty = !items.length;

  return `<section class="card rep-where" id="rep-where">
    <div class="rep-where-head">
      <div><h2 style="margin:0">Where it went</h2>
        <nav class="crumbs" aria-label="Where you are">${crumbs.join('<span class="crumb-sep" aria-hidden="true">›</span>')}</nav></div>
      <div class="rep-where-side"><b class="expense font-num">${money(levelTotal)}</b>
        ${waiting.length ? `<button type="button" class="pill-btn" data-act="rep-needs" title="File these one level deeper">${waiting.length} need${waiting.length === 1 ? 's' : ''} a subcategory</button>` : ''}</div>
    </div>
    ${empty ? `<p class="muted" style="margin:8px 0 0">Nothing spent here in ${esc(r0.label)}.</p>` : `<div class="rep-where-grid">
      <div class="tm${zoom}" style="${origin}" role="group" aria-label="Treemap: ${cat ? (sub ? 'shops and notes' : 'subcategories') : 'categories'} by money spent"><div class="tm-box">${tiles}</div></div>
      <div class="rep-where-detail">${sub
    ? `<h3 class="rep-mini-h">${records.length} record${records.length === 1 ? '' : 's'}</h3><div class="list rep-records">${records.slice(0, 40).map((t) => ctx.txRow(t, { showDate: true })).join('')}</div>${records.length > 40 ? `<p class="muted small">…and ${records.length - 40} more. Export to Excel for all of them.</p>` : ''}`
    : table(head, rowsHtml, 'rep-where-table')}</div>
    </div>
    ${merchants.length ? `<div class="rep-merchants"><h3 class="rep-mini-h">Top shops & notes${c ? ` in ${esc(c.name)}` : ''}</h3>
      <div class="rep-merch-list">${merchants.map((m) => `<button type="button" class="rep-merch" data-act="rep-search" data-q="${esc(m.key)}" title="Search for “${esc(m.label)}”">
        <span class="rm-n">${esc(m.label)}</span><span class="rm-c muted small">${m.count}×</span><span class="rm-v font-num">${money(m.amount)}</span>
        <span class="rm-bar"><i style="transform:scaleX(${(m.amount / maxM).toFixed(3)})"></i></span></button>`).join('')}</div></div>` : ''}`}
  </section>`;
}

import { spendingChanges, lifestyleTrend } from '../decisions.js';
import { isMoneyHidden as hideFigures } from '../money.js';

function lifestyleCard(state,today) {
  const r = lifestyleTrend(state,today);
  if (!r) return '';
  const {older,newer,monthly,split,flag} = r;
  const pct = n => (100*n).toFixed(1)+'%';
  const row = p => `<div><span>${p.from} – ${p.to}</span><strong>${ctx.money(p.spend)}</strong>
    <span>${hideFigures()?'•••':pct(p.share)} of income</span>
    <small>Income ${ctx.money(p.income)}</small></div>`;
  return `<section class="card lifestyle" data-testid="lifestyle"><h2>${flag?'Possible lifestyle inflation':'Spending and income'}</h2>
    <p>${split?'Spending outside marked essentials':'Total spending'} · ${ctx.money(monthly,{sign:true})} per typical month</p>
    <div class="brief-grid">${row(older)}${row(newer)}</div>
    <p>${!split?'Mark essential categories in Emergency fund to enable lifestyle detection.':flag?
      'Spending is taking more of your higher income. If the difference continues, that is '+ctx.money(monthly*12)+' more per year. Review recurring costs and price changes.':
      'No sustained increase meeting all three conditions.'}</p>
    <details><summary>How this works</summary><p class="muted small">Each figure is the median of three completed months. We flag rising income when spending outside essentials grows by at least 5% and its share of income rises by at least 2 percentage points. Price changes can also cause this pattern.</p></details>
  </section>`;
}

function spendingReview(state,today) {
  const c = spendingChanges(state,today);
  if (!c.comparable) return '';
  const signed = n => ctx.money(n,{sign:true});
  const max = c.rises[0]?.delta || 1;
  return `<section class="card"><h2>What changed in ${c.key}?</h2>
    <p>Compared with ${c.prior} · Income ${signed(c.incomeChange)} · Spending ${signed(c.expenseChange)} · Net ${signed(c.netChange)}</p>
    ${c.rises.slice(0,3).map(r=>`<div class="rise-line"><b>${esc(r.name)} · ${signed(r.delta)}</b>
    ${hideFigures()?'':`<meter min="0" max="100" value="${Math.round(r.delta/max*100)}" aria-label="Relative increase"></meter>`}
    <span class="muted small">${r.faster?'Outpaced income growth · ':''}${ctx.money(r.delta*12)} a year if repeated</span></div>`).join('')}
    <p>${c.count} small purchases · ${ctx.money(c.small)} before refunds</p>
    <p class="muted small">${c.essential==null?'Mark essential categories in Emergency fund to see the split.':'Essential '+ctx.money(c.essential)+' · Other '+ctx.money(c.expense-c.essential)}</p></section>`;
}

function groupName(by,id) {
  if (by==='weekday') return DOW_LONG[Number(id)];
  if (by==='account') return M.account(ctx.state,id)?.name || 'Unknown account';
  return M.category(ctx.state,id)?.name || 'Uncategorized';
}

function comparisonHTML(dates,comparison) {
  if (!dates) return '<p class="muted small">Choose a period through today without a date search for a matched comparison.</p>';
  const {current,previous,delta,percent}=comparison;
  const value=x=>x.count?ctx.money(x.net):'No records';
  const diff=delta==null?'Missing history':ctx.money(delta,{sign:true})+
    (percent==null || isMoneyHidden()?'':` (${percent>0?'+':''}${percent}%)`);
  return `<section class="ex-match"><div class="ex-head"><b>${dates.days} matched day${dates.days===1?'':'s'}</b>
    <div class="chips">${rs.groupBy==='weekday'?'Same weekdays':`<button class="chip" data-act="rx-match" data-mode="period" aria-pressed="${!rs.weekdays}">Previous period</button>
      <button class="chip" data-act="rx-match" data-mode="weekday" aria-pressed="${!!rs.weekdays}">Same weekdays</button>`}</div></div>
    <div><span>${dates.from} → ${dates.to}</span><b>${value(current)}</b></div>
    <div><span>${dates.priorFrom} → ${dates.priorTo}</span><b>${value(previous)}</b></div>
    <div><span>Change in net spending</span><b>${diff}</b></div></section>`;
}

function receiptHTML(t,live) {
  return `<button type="button" class="ex-entry" data-act="rx-record" data-id="${esc(t.id)}" ${live.has(t.id)?'':'disabled'}>
    <span>${esc(t.note || groupName('category',t.category))}<small>${esc(t.date)} · ${esc(groupName('account',t.account))}${t.lineOf?' · Split':''}${isRefund(t)?' · Refund':''}${live.has(t.id)?'':' · Archived'}</small></span>
    <b>${ctx.money(signed(t,M.B(t)))}</b></button>`;
}

function receiptExplanation(row) {
  const a=row.previous?.receipts, b=row.current?.receipts;
  const money=n=>ctx.money(n);
  const summary=x=>x?.count?`${x.count} purchase${x.count===1?'':'s'} averaging ${money(x.average)}`:'';
  const effects=row.effects;
  let text;
  if (!a?.count || !b?.count) {
    text=!a?.count && !b?.count?'Only refunds were recorded.':
      !b?.count?`No purchases recorded in the current period. The previous period had ${summary(a)}.`:
        `No purchases recorded in the previous period. The current period had ${summary(b)}.`;
  } else {
    text=a.count===b.count?`${a.count} purchase${a.count===1?'':'s'} in each period.`:
      `Purchases went from ${a.count} to ${b.count}.`;
    text+=a.average===b.average?` The average was ${money(b.average)} in both periods.`:
      ` The average went from ${money(a.average)} to ${money(b.average)}.`;
  }
  if (effects.refunds) text+=effects.refunds<0?
    ` Higher refunds reduced net spending by ${money(-effects.refunds)}.`:
    ` Lower refunds increased net spending by ${money(effects.refunds)}.`;
  return `<section class="ex-story ex-why"><small>Offline coach</small><br><b>${row.delta?'Why did spending change?':'Why did net spending stay the same?'}</b>
    <p>${text}</p>
    ${effects.count!==null && a.count!==b.count?`<p class="small">At the previous average, the change in purchase count accounts for ${ctx.money(effects.count,{sign:true})}. The change in receipt size accounts for ${ctx.money(effects.size,{sign:true})}.</p>`:''}
  </section>`;
}

function changesHTML(comparison,dates) {
  if (comparison?.delta==null || isMoneyHidden()) return '';
  const rows=shopChanges(comparison);
  if (!rows.length) return '<p class="small muted">Recorded purchases and refunds were unchanged at every shop.</p>';
  const change=n=>ctx.money(n,{sign:true});
  const biggest=Math.abs(rows[0].delta) || 1;
  const evidence=row=>{
    const live=new Set(ctx.state.tx.map(t=>t.id));
    const period=(group,from,to)=>`<div class="ex-driver"><span>${from} → ${to}</span>
      <b>${group?ctx.money(group.net):'No records'}</b></div>
      ${group?.lines.map(t=>receiptHTML(t,live)).join('') || ''}`;
    return `<div class="ex-match">
      <div><span>Change in purchases</span><b>${change(row.purchases)}</b></div>
      <div><span>Change in refunds</span><b>${change(row.refunds)}</b></div>
      ${receiptExplanation(row)}
      ${period(row.current,dates.from,dates.to)}
      ${period(row.previous,dates.priorFrom,dates.priorTo)}
    </div>`;
  };
  return `<section class="ex-changes">
    <h3>What changed?</h3>
    <p class="small muted">Largest changes in net spending first. Choose a shop to compare receipts. Refunds reduce spending.</p>
    <div class="ex-groups">${rows.map(row=>{
      const open=rs.changeId===row.id;
      return `<button type="button" data-act="rx-change" data-id="${esc(row.id)}" aria-expanded="${open}">
        <span>${esc(row.label || 'No note')}</span><b>${change(row.delta)}</b>
        <i><i style="width:${100*Math.abs(row.delta)/biggest}%;background:var(${row.delta<0?'--income':'--gold'})"></i></i>
      </button>${open?evidence(row):''}`;
    }).join('')}</div></section>`;
}

function storyHTML(data,comparison,dates,label,active) {
  const story=spendingStory(data,comparison);
  const change=n=>ctx.money(n,{sign:true});
  const drivers=story.drivers.slice(0,3);
  const peak=story.peak;
  return `<div class="ex-story">
    <button type="button" class="chip" data-act="rx-explain" aria-expanded="${!!rs.explain}">Explain this selection</button>
    <span class="small muted">Offline coach</span>
    ${rs.explain?`<div aria-live="polite">
      <b>${esc(label)}</b>
      <p>${data.count?`Purchases of ${ctx.money(data.purchases)} less ${ctx.money(data.refunds)} in refunds leave ${ctx.money(data.net)} in net spending.`:'No recorded purchases or refunds in this selection.'}</p>
      ${data.net<0?'<p>Refunds exceeded purchases in this period. The difference reduces spending.</p>':''}
      ${comparison?.delta!=null?`<p>Across the ${dates.days} matched days, net spending changed by <b>${change(comparison.delta)}</b>. Purchases changed by ${change(story.purchaseChange)} and refunds by ${change(story.refundChange)}.</p>
        ${drivers.length?`<p>Largest category changes</p>${drivers.map(d=>`<div class="ex-driver"><span>${esc(groupName('category',d.id))}</span><b>${change(d.delta)}</b></div>`).join('')}`:''}`:
        `<p class="muted">${active?'Choose All dates for a period comparison.':'A change needs spending records in both matched periods.'}</p>`}
      ${peak?`<p>Highest purchase total before refunds · ${ctx.money(peak.amount)} on ${peak.date}</p>
        ${active?'':`<button type="button" class="chip" data-act="rx-peak" data-date="${peak.date}">Review this date range</button>`}`:''}
    </div>`:''}
  </div>`;
}

function trendHTML(selected,r0,comparison,dates,name,context) {
  if (isMoneyHidden()) return '';
  if (!selected.count) return Graph.emptyFlows(context.records);
  // Keep future entries if already recorded, without drawing empty future days.
  const last=selected.groups.reduce((date,g)=>g.lines.reduce((d,t)=>t.date>d?t.date:d,date),todayISO());
  const sel=Graph.selection(rs,selected,r0.from,r0.to<last?r0.to:last);
  const {rows,active,focus,totals}=sel;
  if (!rows.length) return '';
  const peak=rows.reduce((a,b)=>Math.abs(a.net)>=Math.abs(b.net)?a:b);
  const high=Math.max(0,...rows.map(x=>x.net));
  const low=Math.min(0,...rows.map(x=>x.net));
  const span=high-low || 1;
  const zero=-low/span*100;
  const label=x=>x.from===x.to?x.from:x.from+' → '+x.to;
  const lines=sel.subset.slice()
    .sort((a,b)=>b.date.localeCompare(a.date) || M.B(b)-M.B(a));
  const limit=rs.lineLimit || 10;
  const live=new Set(ctx.state.tx.map(t=>t.id));
  const pos=rows.indexOf(active);
  const step=(n,label)=>`<button type="button" class="chip" data-act="rx-step" data-step="${n}" aria-label="${label} bar" ${pos>=0 && !rows[pos+n]?'disabled':''}>${n<0?'‹':'›'}</button>`;
  const ticks=[...new Set([0,Math.floor((rows.length-1)/2),rows.length-1])];
  const tick=d=>rows[0].unit==='year'?d.slice(0,4):rows[0].unit==='month'?monthLabel(d.slice(0,7),true):dayLabel(d).split(', ')[1];
  const story=storyHTML(totals,focus?null:comparison,dates,
    name+' · '+(focus?sel.title:r0.label),focus);
  const metric=(title,value)=>`<div><span>${title}</span><b>${ctx.money(value)}</b></div>`;
  return `<div class="ex-trend">
    <div class="ex-head"><b>By ${rows[0].unit} · ${ctx.money(totals.net)}</b>
      <div class="chips">${step(-1,'Previous')}<button type="button" class="chip" data-act="rx-bucket" aria-pressed="${!focus}">All dates</button>${step(1,'Next')}</div></div>
    <div class="ex-scale"><span>High ${ctx.money(high)}</span><span>Low ${ctx.money(low)}</span></div>
    <div class="ex-plot${rs.line?' gx-curve':''}" data-from="${sel.visible.from}" data-to="${sel.visible.to}" role="group" aria-label="Select a date range" style="--axis:${zero}%">
      ${rs.line?Graph.lineOverlay(rows,low,span):''}
      ${rows.map(x=>{
        const title=label(x)+' · '+ctx.money(x.net)+(x.lines.length?'':' · No records');
        return `<button type="button" data-act="rx-bucket" data-date="${x.from}" data-end="${x.to}" aria-label="${esc(title)}" data-hint="${esc(title)}" aria-pressed="${active===x || !!rs.picks?.some(d=>d>=x.from&&d<=x.to) || rs.anchor?.from===x.from}"
          tabindex="${(active||peak)===x?0:-1}"><i style="bottom:${(Math.min(x.net,0)-low)*100/span}%;height:${Math.abs(x.net)*100/span}%;background:var(${x.net<0?'--income':'--gold'})"></i></button>`;
      }).join('')}
    </div>
    <div class="ex-axis">${ticks.map(i=>`<span>${esc(tick(rows[i].from))}</span>`).join('')}</div>
    ${Graph.strips(rows)}
    ${Graph.graphTools(rs,sel)}
    <p class="small muted">${rs.anchor?(rs.anchor==='start'?'Choose a start date.':'Choose the last date.'):'Drag across dates or use Select range. Shift + wheel to zoom. Double-click to reset.'}</p>
    <div class="ex-head" aria-live="polite"><b>${sel.title} · ${ctx.money(totals.net)}</b>
      <span class="small muted">${lines.length} line${lines.length===1?'':'s'}</span></div>
    <div class="ex-metrics">${metric('Purchases',totals.purchases)}${metric('Refunds',totals.refunds)}${metric('Net spending',totals.net)}</div>
    ${story}
    ${focus?'<p class="small muted">Choose All dates for period comparisons, or pin this selection to compare ranges.</p>':comparisonHTML(dates,comparison)}
    ${context.by==='shop' && !context.group && !focus?changesHTML(comparison,dates):''}
    ${Graph.insights(rs,sel,{...context,comparison,dates,r0})}
    <h4>Matching records</h4>
    ${lines.slice(0,limit).map(t=>receiptHTML(t,live)).join('') || '<p>No purchases or refunds on these dates.</p>'}
    ${lines.length>limit?`<button type="button" class="chip" data-act="rx-more">Show ${Math.min(20,lines.length-limit)} more</button>`:''}
  </div>`;
}

function explorerHTML(r,fs,r0,today,filtered) {
  const privateShop=rs.groupBy==='shop' && isMoneyHidden();
  const by=privateShop?'category':rs.groupBy;
  const data=spendingGroups(r.list,by);
  const group=!privateShop && data.groups.find(g=>g.id===rs.groupId);
  const selected=group?spendingGroups(group.lines,by):data;
  const dates=rs.preset==='all' || r0.searched ? null : comparisonDates({
    from:r0.from,to:r0.to,months:rs.preset==='lastyear'?12:r0.step,
    weekdays:rs.weekdays || by==='weekday'
  },today);
  const all=expandSplits(fs.tx);
  const comparison=dates && compareSpending(all,dates,by,group?.id);
  const title=g=>by==='shop'?(g.label || 'No note'):groupName(by,g.id);
  const name=group?title(group):'All spending';
  const max=data.groups.reduce((v,g)=>Math.max(v,Math.abs(g.net)),1);
  const row=(id,label,value,count)=>`<button type="button" data-act="rx-group" ${id===null?'':`data-id="${esc(id)}"`} aria-pressed="${id===(group?.id??null)}">
    <span>${esc(label)} <small>${count}</small></span><b>${ctx.money(value)}</b>
    ${id!==null && !isMoneyHidden()?`<i><i style="width:${100*Math.abs(value)/max}%;background:var(${value<0?'--income':'--gold'})"></i></i>`:''}</button>`;
  return `<section class="card ex-panel" data-testid="explorer">
    <div class="ex-head"><h2>Spending explorer</h2><div class="chips" role="group" aria-label="Group spending by">
    ${['category','account','weekday','shop'].map(key=>`<button class="chip" data-act="rx-by" data-by="${key}" aria-pressed="${by===key}" ${key==='shop' && isMoneyHidden()?'disabled':''}>${key==='shop'?'Shops &amp; notes':key[0].toUpperCase()+key.slice(1)}</button>`).join('')}</div></div>
    <div class="ex-grid"><div class="ex-groups" role="group" aria-label="Spending groups">
      ${row(null,'All spending',data.net,data.count)}
      ${data.groups.map(g=>row(g.id,title(g),g.net,g.count)).join('')}
    </div><div class="ex-focus">
      <div class="gx-overview"><h3>${esc(name)} · ${selected.count} record${selected.count===1?'':'s'}</h3>${filtered?'<small class="gx-active">Filtered</small>':''}</div>
      ${trendHTML(selected,r0,comparison,dates,name,{all,records:r.list,by,group,today,filtered})}
      ${by==='shop'?'<p class="small muted">Notes are grouped without #tags, extra spaces or capitalization.</p>':''}
      ${!selected.count?'<p>No purchases or refunds match. Try a different period or clear the filters.</p><button class="chip" data-act="rep-clear">Clear filters</button>':''}
    </div></div></section>`;
}

export function view() {
  const { state } = ctx;
  const { r0, fs, filtered } = scope();
  const today = todayISO();
  const r = M.report(fs, r0.from, r0.to, { today });
  const tags = M.allTags(state);
  const opt = (v, label, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(label)}</option>`;
  const anyFilter = rs.acc || rs.tag || rs.person || rs.q;

  ReportSheet.init();
  const view = ctx.ui?.reportView || (state.meta?.pageLayout?.reports ? 'all' : 'overview');
  const pinned=state.meta?.reportPins?.includes(view);
  const sections = {explore:[],overview:['tips','where','biggest','habits','fx'], charts:['flow','pace','waterfall','trends','heat'], details:['sources','fx','tables']};
  const omit = view==='all' ? [] : REPORT_SECTIONS.map(([id])=>id).filter(id=>!sections[view].includes(id));
  const header = `<header class="top"><div><h1>Reports</h1><div class="sub">${esc(r0.label)} · ${r.days} day${r.days === 1 ? '' : 's'} · ${r.count} record${r.count === 1 ? '' : 's'}${filtered ? ' · filtered' : ''}</div></div>
    <div class="btns rep-head-btns"><button class="btn" data-act="recap-open" data-key="${rs.preset === 'month' ? rs.month || monthKey(today) : addMonths(monthKey(today), -1)}">✨ ${rs.preset === 'month' && (rs.month || monthKey(today)) === monthKey(today) ? 'Recap so far' : 'Month recap'}</button><button class="btn" data-act="rep-export">Export to Excel</button><button class="btn primary" data-rep-open data-testid="report-open">📄 Report</button></div></header>
  <div class="rep-bar">
    <select id="rep-period-select" aria-label="Report period">${PRESETS.map(x=>opt(x.id,x.name,rs.preset)).join('')}</select>
    <div class="chips">${PRESETS.map((x) => `<button class="chip" data-act="rep-preset" data-preset="${x.id}" aria-pressed="${rs.preset === x.id && !r0.searched}">${x.name}</button>`).join('')}</div>
    ${r0.step && !r0.searched ? `<div class="month-switch"><button class="icon-btn" data-act="rep-step" data-step="-1" aria-label="Previous">‹</button><b>${esc(r0.label)}</b><button class="icon-btn" data-act="rep-step" data-step="1" aria-label="Next">›</button></div>` : ''}
    ${rs.preset === 'custom' && !r0.searched ? `<div class="rep-dates"><input type="date" id="rep-from" value="${r0.from}" aria-label="From"><span class="muted">to</span><input type="date" id="rep-to" value="${r0.to}" aria-label="To"></div>` : ''}
  </div>
  <details class="report-options"${anyFilter || rs.filters ? ' open' : ''}><summary>Search & filters${anyFilter?' · active':''}</summary>
  <div class="rep-filters">
    <label class="rep-search"><span aria-hidden="true">🔎</span><input type="search" id="rep-q" value="${esc(rs.q)}" placeholder="Search, e.g. all coffee this year" aria-label="Search records in this report" enterkeyhint="search"></label>
    <select id="rep-acc" aria-label="Account">${opt('', 'All accounts', rs.acc)}${M.activeAccounts(state).map((a) => opt(a.id, a.name, rs.acc)).join('')}</select>
    ${tags.length ? `<select id="rep-tag" aria-label="Tag">${opt('', 'Any tag', rs.tag)}${tags.map((g) => opt(g.tag, `#${g.tag}`, rs.tag)).join('')}</select>` : ''}
    ${state.people.length ? `<select id="rep-person" aria-label="Person">${opt('', 'Anyone', rs.person)}${state.people.map((x) => opt(x.id, x.name, rs.person)).join('')}</select>` : ''}
    ${anyFilter ? '<button type="button" class="btn small" data-act="rep-clear">Clear</button>' : ''}
  </div></details>
  <div class="report-views" role="group" aria-label="Report view">${Object.keys(reportNames).map(v=>`<button class="chip" data-act="report-view" data-view="${v}" aria-pressed="${v===view}">${v==='all'?'Show all':v[0].toUpperCase()+v.slice(1)}</button>`).join('')}
    <button class="chip report-pin" data-act="report-pin" data-view="${view}" aria-pressed="${!!pinned}" aria-label="Pin this report view to Home" title="Pin this report view to Home">${pinned?'★':'☆'}<span> Home</span></button></div>
  `;
  if (view==='explore') return header+explorerHTML(r,fs,r0,today,filtered);
  const p = r.prev;
  const money = ctx.money;
  const catName = (id) => M.category(state, id)?.name || 'Unknown';
  const withIcon = (id) => { const c = M.category(state, id); return c ? `${c.emoji ? `${c.emoji} ` : ''}${c.name}` : 'Unknown'; };
  const acc = (id) => M.account(state, id)?.name || 'Unknown';
  const who = (id) => M.person(state, id)?.name || 'Unknown';
  const series = M.reportSeries(fs, r0.from, r0.to);
  const chart = series.unit === 'day'
    ? dailyChart(series.rows.map((x, i) => ({ day: i + 1, iso: x.key, amount: x.expense, future: x.key > today })), (c) => money(c))
    : trendChart(series.rows.map((x) => ({ key: x.key, income: x.income, expense: x.expense })), (c) => money(c));

  const kpi = (k, v, d, cls = '') => `<div class="rep-kpi-card ${cls}">
    <div class="rep-kpi-head"><span class="k">${k}</span></div>
    <b class="rep-kpi-val ${cls}">${v}</b>
    <div class="rep-kpi-sub">${d || ''}</div>
  </div>`;

  const savingsPct = r.savingsRate == null ? null : Math.round(r.savingsRate * 100);
  const savingsClass = savingsPct != null && savingsPct < 0 ? 'deficit' : (savingsPct >= (M.savingsJar(state)?.pct ?? 0) ? 'income' : '');
  const netClass = r.net < 0 ? 'deficit' : (r.net > 0 ? 'income' : '');

  const tips = rs.preset === 'month' && !filtered && !r0.searched ? M.insights(state, r0.from.slice(0, 7), today) : [];
  const year = !filtered && (rs.preset === 'year' || rs.preset === 'lastyear') ? M.yearOverview(state, Number(r0.from.slice(0, 4))) : null;

  const expenses = r.list.filter((t) => countsAsSpending(t));
  const sankeyData = {
    income: r.income,
    expense: r.expense,
    sources: r.sources.rows.map((x) => ({ id: x.id, name: withIcon(x.id), amount: x.amount, color: ctx.catColor(x.id) })),
    jars: state.settings.jars.map((j, i) => ({ id: j.id, name: j.name, emoji: j.emoji, pct: j.pct, savings: j.savings, color: j.savings ? 'var(--gold)' : `var(--c${(i % 8) + 1})` })),
    categories: r.spending.rows.map((x) => {
      const c = M.category(state, x.id);
      return { id: x.id, name: rs.sankeyMode === 'detailed' ? catName(x.id) : withIcon(x.id), emoji: c?.emoji || '', amount: x.amount, jarId: M.jarOf(state, x.id), color: ctx.catColor(x.id) };
    }),
    subs: T.totalsAllSubs(state, expenses).map((x) => ({ id: x.id, parent: x.parent, name: x.sub ? x.sub.name : `${catName(x.parent)} · not sorted`, emoji: x.sub?.emoji || '', amount: x.amount, color: x.sub ? subColor(state, x.sub) : ctx.catColor(x.parent) })),
  };
  const flowMode = rs.sankeyMode || 'flow';
  const sankey = flowMode === 'flow' ? moneyFlowChart(sankeyData, (c) => money(c)) : sankeyChart(sankeyData, (c) => money(c), { mode: flowMode });
  // From what came in to what was kept, one step per big category (repdata.waterfallSteps).
  const wfSteps = r.income > 0 || r.expense > 0 ? waterfallSteps(r.income, r.spending.rows.map((x) => ({ id: x.id, name: catName(x.id), amount: x.amount }))) : [];
  const waterfall = wfSteps.length > 2 ? waterfallHTML(wfSteps.map((x) => (x.id ? { ...x, act: `data-act="rep-cat" data-cat="${esc(x.id)}" data-type="expense"` } : x)), (c) => formatMoney(Math.round(c / 100) * 100, state.settings.currency, { compact: Math.abs(c) >= 10000000 }), { label: 'From what came in to what you kept' }) : '';
  // Spending added up day by day: this period against the one just before it (planreal.paceCompare).
  const pc = !r0.searched && rs.preset !== 'all' ? paceCompare(fs, r0.from, r0.to, today) : null;
  const paceCard = pc && pc.days <= 370 ? (() => {
    const cmp = (c) => formatMoney(Math.round(c / 100) * 100, state.settings.currency, { compact: true });
    const pts = pc.before.map((v, i) => ({ label: `Day ${i + 1}`, value: v }));
    const chart = lineChart(pts, (v) => money(v), { color: 'var(--muted)', label: 'Spending pace against the period before', primary: 'Previous period', yAxis: true, axis: cmp, height: 220, width: 900,
      extra: [{ points: pc.before.map((_, i) => (i < pc.upTo ? pc.now[i] : null)), label: 'This period', color: 'var(--gold)' }] });
    const running = pc.upTo < pc.days;
    const d = pc.diff;
    const line = `${running ? `By day ${pc.upTo} you spent` : 'You spent'} <b>${money(pc.spent)}</b>. The period before${running ? ', by the same day' : ''}: ${money(pc.sameDay)}. <b class="${d > 0 ? 'expense' : 'income'}">${d === 0 ? 'The same.' : `${money(Math.abs(d))} ${d > 0 ? 'more' : 'less'}.`}</b>${running ? ` It ended at ${money(pc.prevTotal)}.` : ''}`;
    return `<section class="card rep-pace-card" data-testid="rep-pace">
      <h2 style="margin:0 0 2px;">This period against the one before</h2>
      <p class="rep-pace-line">${line}</p>
      ${chart}
      <div class="legend"><span><i style="background:var(--gold)"></i>This period</span><span><i style="background:var(--muted)"></i>The period before (${esc(pc.prev.from)} to ${esc(pc.prev.to)})</span></div>
    </section>`;
  })() : '';
  // The year as days, and the biggest categories month by month (whole records, not the filter's period).
  const heat = !r0.searched ? yearHeat(fs, Number(r0.to.slice(0, 4)), today) : null;
  const trends = !r0.searched ? categoryTrends(fs, today).map((x) => ({ ...x, name: catName(x.id), emoji: M.category(state, x.id)?.emoji || '', color: ctx.catColor(x.id) })) : [];

  // Drill-down also narrows "Biggest expenses".
  const d = drillState(state);
  const noRefunds = expenses.filter((t) => !isRefund(t));
  const bigList = d.cat ? noRefunds.filter((t) => t.category === d.cat && (!d.sub || (d.sub === T.NO_SUB ? !T.subOf(state, t) : t.sub === d.sub))) : noRefunds;
  const biggest = [...bigList].sort((a, b) => M.B(b) - M.B(a)).slice(0, 10);
  const bigWhere = d.cat ? ` in ${d.sub && d.sub !== T.NO_SUB ? T.subById(state, d.sub)?.name : catName(d.cat)}` : '';

  const page = header+`${summaryCard(r, savingsPct, money, kpi, netClass, savingsClass, state)}

  ${mark('tips')}${tipsCard(tips)}

  ${mark('where')}${whereItWent(state, fs, r, r0)}

  ${mark('biggest')}<div class="rep-row-visuals">
      <section class="card rep-big-card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
          <h2 style="margin:0;">Biggest expenses${esc(bigWhere)}</h2>
          <span class="sub muted">Top 10</span>
        </div>
        ${biggest.length ? (() => {
          const row = (t, idx) => `<div class="rep-top-tx"><span class="rep-tx-rank">#${idx + 1}</span><div class="rep-tx-main">${ctx.txRow(t, { showDate: true })}</div></div>`;
          const more = biggest.slice(5);
          return `<div class="rep-top-list">${biggest.slice(0, 5).map(row).join('')}</div>${more.length ? `<details class="rep-tips-more"><summary>${more.length} more</summary><div class="rep-top-list">${more.map((t, i) => row(t, i + 5)).join('')}</div></details>` : ''}`;
        })() : '<p class="muted" style="margin:0">None in this period.</p>'}
      </section>

    <section class="card rep-activity-card">
      <div>
        <h2 style="margin:0 0 4px 0;">${series.unit === 'day' ? 'Spending per day' : 'Earned and spent per month'}</h2>
        <span class="sub muted">${series.unit === 'day' ? 'Daily expenses timeline' : 'Monthly trend comparison'}</span>
      </div>
      <div style="margin: 14px 0;">${chart}</div>
      ${series.unit === 'month' ? '<div class="legend"><span><i style="background:var(--chart-in, var(--income))"></i>Earned</span><span><i style="background:var(--chart-out, var(--expense))"></i>Spent</span></div>' : ''}
    </section>
  </div>

  ${mark('flow')}<section class="card rep-sankey-card">
      <div class="rep-card-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
        <div>
          <h2 style="margin:0;">Where it came from, where it went</h2>
          <span class="sub muted">${flowMode === 'detailed' ? 'Income, categories and the subcategories they end in' : flowMode === 'jars' ? 'Income through your jars to spending' : 'As thick as the amount. Click a name for its records.'}</span>
        </div>
        <div class="chips small">
          <button class="chip" data-act="rep-sankey-mode" data-mode="flow" aria-pressed="${flowMode === 'flow'}" data-testid="rep-flow-simple">Simple</button>
          <button class="chip" data-act="rep-sankey-mode" data-mode="jars" aria-pressed="${flowMode === 'jars'}">Through jars</button>
          <button class="chip" data-act="rep-sankey-mode" data-mode="detailed" aria-pressed="${flowMode === 'detailed'}">Detailed</button>
        </div>
      </div>
      <div class="rep-sankey-wrap">
        ${sankey}
      </div>
    </section>


  ${mark('pace')}${paceCard}

  ${mark('waterfall')}${waterfall ? `<section class="card rep-wf-card" data-testid="rep-waterfall">
      <h2 style="margin:0 0 2px;">From what came in to what you kept</h2>
      <span class="sub muted">Each step takes one category off. Click a step for its records.</span>
      ${waterfall}
    </section>` : ''}

  ${mark('trends')}${trends.length ? `<section class="card rep-trend-card">
      <h2 style="margin:0 0 2px;">Your biggest categories, month by month</h2>
      <span class="sub muted">The last 12 months. The arrow compares last month with the three before it.</span>
      ${trendCardsHTML(trends, (c) => money(Math.round(c / 100) * 100))}
    </section>` : ''}

  ${mark('heat')}${heat && heat.days ? `<section class="card rep-heat-card">
      <div class="rep-card-header" style="display:flex; justify-content:space-between; align-items:baseline; flex-wrap:wrap; gap:6px 16px; margin-bottom:12px;">
        <div><h2 style="margin:0 0 2px;">${heat.year} day by day</h2><span class="sub muted">Darker = more spent that day. Click a day for its records.</span></div>
        <span class="muted small">${heat.days} days with spending${heat.busiest ? ` · most on ${esc(dayLabel(heat.busiest.date))}: ${money(heat.busiest.amount)}` : ''}</span>
      </div>
      ${heatYearHTML(heat, (c) => money(c))}
    </section>` : ''}

  ${mark('habits')}${habitsCard(fs, r0)}
  ${state.tx.length ? `<p class="muted small" data-testid="comparison-scope">Spending comparisons · all accounts · latest completed months${filtered ? ' · excludes your report filters' : ''}</p>` : ''}
  ${lifestyleCard(state,today)}${spendingReview(state,today)}

  ${mark('sources')}${IncomeSources.reportCard(today)}
  ${mark('fx')}${fxExchangesCard(state, fs, r0, money)}

  ${mark('tables')}<div class="rep-row-tables">
    <div class="rep-col-left">
      <div class="rep-sub-grid">
        <section class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
            <h2 style="margin:0;">Income by category</h2>
            <b class="income">${money(r.income)}</b>
          </div>
          ${table(['Category', 'Earned', 'Share', 'Records'], r.sources.rows.map((x) => {
            const sharePct = Math.round(x.share * 100);
            const c = M.category(state, x.id);
            return `<tr class="click" data-act="rep-cat" data-cat="${esc(x.id)}" data-type="income">
              <td><div class="rep-cat-name">${catIcon(c || { id: x.id })}<span>${esc(catName(x.id))}</span></div></td>
              <td class="num income font-num"><b>${money(x.amount)}</b></td>
              <td class="num"><div class="rep-share-cell"><div class="rep-share-bar"><i style="width:${sharePct}%; background:${ctx.catColor(x.id)}"></i></div><span class="font-num muted">${sharePct}%</span></div></td>
              <td class="num font-num muted">${x.count}</td>
            </tr>`;
          }))}
        </section>

        <section class="card">
          <h2 style="margin:0 0 12px 0;">By account</h2>
          ${table(['Account', 'In', 'Out', 'Records'], r.byAccount.map((x) => `<tr class="click" data-act="acc-open" data-id="${esc(x.id)}">
            <td><b>${esc(acc(x.id))}</b></td>
            <td class="num income font-num">${x.income ? money(x.income) : '<span class="muted">–</span>'}</td>
            <td class="num expense font-num">${x.expense ? money(x.expense) : '<span class="muted">–</span>'}</td>
            <td class="num font-num muted">${x.count}</td>
          </tr>`))}
        </section>

      ${r.byPerson.length ? `<section class="card">
        <h2 style="margin:0 0 12px 0;">With people</h2>
        ${table(['Person', 'Received', 'Given', 'Records'], r.byPerson.map((x) => `<tr class="click" data-act="person-open" data-id="${esc(x.id)}">
          <td><b>${esc(who(x.id))}</b></td>
          <td class="num income font-num">${x.income ? money(x.income) : '<span class="muted">–</span>'}</td>
          <td class="num expense font-num">${x.expense ? money(x.expense) : '<span class="muted">–</span>'}</td>
          <td class="num font-num muted">${x.count}</td>
        </tr>`))}
      </section>` : ''}

      ${r.byCurrency.length > 1 || (r.byCurrency[0] && r.byCurrency[0].id !== state.settings.currency) ? `<section class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
          <h2 style="margin:0;">By currency</h2>
          <span class="sub muted">in each currency</span>
        </div>
        ${table(['Currency', 'In', 'Out'], r.byCurrency.map((x) => `<tr>
          <td><b>${esc(x.id)}</b></td>
          <td class="num income font-num">${formatMoney(x.income, '')}</td>
          <td class="num expense font-num">${formatMoney(x.expense, '')}</td>
        </tr>`))}
      </section>` : ''}
      </div>
    </div>

    <div class="rep-col-right">
      ${year ? `<section class="card">
        <h2 style="margin:0 0 12px 0;">Month by month · ${esc(r0.from.slice(0, 4))}</h2>
        ${table(['Month', 'Earned', 'Spent', 'Kept', '%'], year.rows.map((x) => `<tr class="${x.income || x.expense ? '' : 'dim'}">
          <td><b>${monthLabel(x.key, true).slice(0, 3)}</b></td>
          <td class="num income font-num">${x.income ? formatMoney(x.income, '', { compact: true }) : '<span class="muted">–</span>'}</td>
          <td class="num expense font-num">${x.expense ? formatMoney(x.expense, '', { compact: true }) : '<span class="muted">–</span>'}</td>
          <td class="num font-num">${x.income || x.expense ? formatMoney(x.net, '', { compact: true }) : '<span class="muted">–</span>'}</td>
          <td class="num font-num">${x.savingsRate == null ? '<span class="muted">–</span>' : `${Math.round(x.savingsRate * 100)}%`}</td>
        </tr>`))}
      </section>` : ''}
      ${AiPrompt.card()}
    </div>
  </div>`;
  return `${Arrange.pageHTML('reports', page, omit)}${Arrange.footHTML('reports')}`;
}

function fxExchangesCard(state, fs, r0, money) {
  const periodTx = (fs.tx || []).filter((t) => t.type === 'transfer' && t.date >= r0.from && t.date <= r0.to);
  const fx = fxExchangeSummary(state, periodTx);
  if (!fx.count) return '';
  const totalSpreadLine = fx.totalSpreadBase != null
    ? (Math.abs(fx.totalSpreadBase) < 100
      ? `Matches ${esc(fx.source)} rates overall`
      : fx.totalSpreadBase < 0
        ? `Spread cost vs ${esc(fx.source)}: <b class="expense">${money(Math.abs(fx.totalSpreadBase))}</b>`
        : `Saved vs ${esc(fx.source)}: <b class="income">+${money(fx.totalSpreadBase)}</b>`)
    : `${fx.count} exchange${fx.count === 1 ? '' : 's'}`;
  return `<section class="card" data-testid="rep-fx-exchanges">
    <div style="display:flex; justify-content:space-between; align-items:baseline; flex-wrap:wrap; gap:6px 14px;">
      <h2 style="margin:0;">Currency exchanges</h2>
      <span class="muted small">${totalSpreadLine}</span>
    </div>
    <div class="fx-rep-grid">
      ${fx.pairs.map((g) => {
        const rateTxt = g.weightedRate ? `Avg: 1 ${esc(g.unitFrom)} = ${esc(formatRate(g.weightedRate))} ${esc(g.unitTo)}` : '';
        const refTxt = g.weightedRef ? ` · ${esc(fx.source)}: ${esc(formatRate(g.weightedRef))}` : '';
        let spreadHtml = '<span class="muted">—</span>';
        let tone = '';
        if (g.spreadPct != null) {
          const abs = Math.abs(g.spreadPct);
          if (abs < 0.05) spreadHtml = `≈ ${esc(fx.source)}`;
          else if (g.spreadPct > 0) {
            tone = g.spreadPct >= 1.0 ? ' warn' : '';
            spreadHtml = `−${abs.toFixed(2)}% (${esc(formatMoney(Math.abs(g.diffTo), g.toCur))} spread)`;
          } else {
            tone = ' good';
            spreadHtml = `+${abs.toFixed(2)}% (+${esc(formatMoney(Math.abs(g.diffTo), g.toCur))})`;
          }
        }
        return `<div class="fx-rep-row">
          <div>
            <div class="fx-rep-pair">${esc(g.fromCur)} → ${esc(g.toCur)} <span class="muted small">· ${g.count}×</span></div>
            <div class="fx-rep-sub">${esc(formatMoney(g.totalFrom, g.fromCur))} → ${esc(formatMoney(g.totalTo, g.toCur))}</div>
          </div>
          <div class="fx-rep-sub">${rateTxt}${refTxt}</div>
          <div class="fx-rep-spread${tone}">${spreadHtml}</div>
        </div>`;
      }).join('')}
    </div>
  </section>`;
}

/** The parts "Arrange this page" lists, in their usual order. */
const REPORT_SECTIONS = [['tips', 'What your money says'], ['where', 'Where it went'], ['biggest', 'Biggest expenses and spending per day'], ['flow', 'Where it came from, where it went'],
  ['pace', 'This period against the one before'], ['waterfall', 'From what came in to what you kept'], ['trends', 'Biggest categories, month by month'], ['heat', 'The year day by day'],
  ['habits', 'Your spending habits'], ['sources', 'Income sources'], ['fx', 'Currency exchanges'], ['tables', 'Tables: income, accounts, people, currencies']];

function exportReport() {
  const { state } = ctx;
  const { r0, fs } = scope();
  const r = M.report(fs, r0.from, r0.to, { today: todayISO() });
  const b = state.settings.currency;
  const v = (c) => ({ v: c / 100, t: 'money' });
  const cat = (id) => M.category(state, id)?.name || 'Unknown';
  const expenses = r.list.filter((t) => countsAsSpending(t));
  const subRows = T.totalsAllSubs(state, expenses);
  const srcTot = IS.sourceTotals(state, r0.from, r0.to);
  const sheets = [
    { name: 'Summary', header: false, cols: [24, 18, 18], rows: [
      [{ v: `Report ${r0.label}`, bold: true }], [`${r0.from} to ${r0.to}`], [],
      ['', { v: 'This period', bold: true }, { v: 'Period before', bold: true }],
      [`Earned (${b})`, v(r.income), v(r.prev.income)], [`Spent (${b})`, v(r.expense), v(r.prev.expense)], [`Kept (${b})`, v(r.net), v(r.prev.net)],
      ['Saved %', r.savingsRate == null ? '' : `${Math.round(r.savingsRate * 100)}%`, r.prev.savingsRate == null ? '' : `${Math.round(r.prev.savingsRate * 100)}%`],
      [`Spent per day (${b})`, v(r.perDay), v(r.prev.perDay)], ['No-spend days', r.noSpendDays, r.prev.noSpendDays], ['Records', r.count, r.prev.count],
    ] },
    { name: 'Records', ...monthSheet(state, r0.label, r.list) },
    { name: 'Categories', cols: [26, 16, 10, 10], rows: [['Category', `Spent (${b})`, 'Share', 'Records'], ...r.spending.rows.map((x) => [cat(x.id), v(x.amount), `${Math.round(x.share * 100)}%`, x.count])], filterRows: r.spending.rows.length },
    { name: 'Subcategories', cols: [22, 24, 16, 10, 10], rows: [['Category', 'Subcategory', `Spent (${b})`, 'Share', 'Records'], ...subRows.map((x) => [cat(x.parent), x.sub ? x.sub.name : '(none)', v(x.amount), r.expense ? `${Math.round((x.amount / r.expense) * 100)}%` : '', x.count])], filterRows: subRows.length },
    { name: 'Income sources', cols: [26, 16, 10, 10], rows: [['Source', `Earned (${b})`, 'Share', 'Records'], ...r.sources.rows.map((x) => [cat(x.id), v(x.amount), `${Math.round(x.share * 100)}%`, x.count])] },
    ...(srcTot.rows.some((x) => x.id !== IS.NONE) ? [{ name: 'Income by source', cols: [26, 16, 10, 10], rows: [['Source', `Earned (${b})`, 'Share', 'Records'], ...srcTot.rows.map((x) => [x.id === IS.NONE ? 'No source' : IS.sourceName(state, x.id), v(x.amount), `${Math.round(x.share * 100)}%`, x.count])] }] : []),
    { name: 'People', cols: [24, 16, 16, 10], rows: [['Person', `Received (${b})`, `Given (${b})`, 'Records'], ...r.byPerson.map((x) => [M.person(state, x.id)?.name || '', v(x.income), v(x.expense), x.count])] },
  ];
  ctx.download(`finance-report-${r0.from}_${r0.to}.xlsx`, workbook(sheets), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

// Opens Reports on one category (or subcategory), e.g. from Home.
export function drillTo(cat, sub = null) {
  ctx.ui.reportView='overview';
  rs.drill = { cat: cat || null, sub: sub || null };
  rs.zoom = 'in';
  rs.origin = null;
}

function drill(el) {
  const before = (rs.drill.cat ? 1 : 0) + (rs.drill.sub ? 1 : 0);
  const next = { cat: el.dataset.cat || null, sub: el.dataset.sub || null };
  const after = (next.cat ? 1 : 0) + (next.sub ? 1 : 0);
  if (next.cat === rs.drill.cat && next.sub === rs.drill.sub && el.closest('#rep-where')) return;
  rs.drill = next;
  rs.zoom = after > before ? 'in' : after < before ? 'out' : 'in';
  // Zoom from the tile you clicked.
  const tm = el.dataset.tm?.split(',').map(Number);
  rs.origin = tm ? { x: (tm[0] + tm[2] / 2).toFixed(1), y: (tm[1] + tm[3] / 2).toFixed(1) } : null;
  const fromBelow = !el.closest('#rep-where');
  if(fromBelow && ctx.ui.reportView==='charts') ctx.ui.reportView='overview';
  ctx.render();
  if (fromBelow) document.getElementById('rep-where')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export function onClick(act, el) {
  if ((act.startsWith('gx-') || act==='rx-bucket' && rs.anchor) && Graph.action(rs,act,el)) return true;
  if(act==='report-pin'){
    const meta=(ctx.state.meta ||= {}), pins=new Set(meta.reportPins || []);
    const view=el.dataset.view;
    if(pins.has(view)) pins.delete(view); else pins.add(view);
    meta.reportPins=[...pins];
    ctx.persist({quiet:true});
    ctx.render();
    document.querySelector('.report-pin')?.focus({preventScroll:true});
    return true;
  }
  if (act==='rx-change') {
    const id=el.dataset.id;
    rs.changeId=rs.changeId===id?null:id;
    ctx.render();
    const button=document.querySelector(`[data-act="rx-change"][data-id="${CSS.escape(id)}"]`);
    button?.focus({preventScroll:true});
    if (button && rs.changeId!==null) {
      const list=button.parentElement;
      list.scrollTop+=button.getBoundingClientRect().top-list.getBoundingClientRect().top-4;
    }
    button?.scrollIntoView({block:'nearest'});
    return true;
  }
  if (act==='rx-explain') {
    rs.explain=!rs.explain;
    ctx.render();
    document.querySelector('[data-act="rx-explain"]')?.focus({preventScroll:true});
    return true;
  }
  if (act==='rx-peak') {
    const bars=[...el.closest('.ex-focus').querySelectorAll('.ex-plot button')];
    bars.reverse().find(b=>b.dataset.date<=el.dataset.date)?.click();
    document.querySelector('.ex-trend [aria-live]')?.scrollIntoView({block:'center'});
    return true;
  }
  if (act==='rx-step') {
    const bars=[...el.closest('.ex-trend').querySelectorAll('.ex-plot button')];
    const i=bars.findIndex(b=>b.getAttribute('aria-pressed')==='true');
    const step=Number(el.dataset.step);
    bars[i<0?(step>0?0:bars.length-1):i+step]?.click();
    document.querySelector(`[data-act="rx-step"][data-step="${step}"]:not(:disabled)`)?.focus({preventScroll:true});
    return true;
  }
  if (act==='rx-record') {
    const t=ctx.state.tx.find(t=>t.id===el.dataset.id);
    if (t) ctx.openTxSheet(t);
    return true;
  }
  if (act==='rx-bucket' || act==='rx-more') {
    const host=el.closest('.ex-panel');
    const top=host.querySelector('.ex-groups').scrollTop;
    const plotY=host.querySelector('.ex-plot').getBoundingClientRect().top;
    const more=act==='rx-more';
    if (!more) {
      rs.bucket=el.dataset.date || null;
      rs.anchor=null;
      rs.picks=[];
      if(!rs.bucket)rs.window=null;
    }
    rs.lineLimit=more?(rs.lineLimit||10)+20:10;
    ctx.render();
    const panel=document.querySelector('.ex-panel');
    panel.querySelector('.ex-groups').scrollTop=top;
    // The coach's explanation changes height when selecting a bar.
    const offset=panel.querySelector('.ex-plot').getBoundingClientRect().top-plotY;
    if (offset && !more) (panel.classList.contains('plot-wide')?panel:window).scrollBy({top:offset,behavior:'instant'});
    const focus=more?panel.querySelectorAll('.ex-trend > .ex-entry')[rs.lineLimit-20]:panel.querySelector('[data-act="rx-bucket"][aria-pressed=true]');
    focus?.focus({preventScroll:true});
    return true;
  }
  if (act==='rx-match') {
    rs.weekdays=el.dataset.mode==='weekday';
    ctx.render();
    document.querySelector('[data-act="rx-match"][aria-pressed=true]')?.focus({preventScroll:true});
    return true;
  }
  if (act==='rx-by' || act==='rx-group') {
    Graph.clearRange(rs);
    rs.bucket=null;
    rs.lineLimit=10;
    if (act==='rx-by') rs.groupBy=el.dataset.by;
    rs.groupId=el.dataset.id??null;
    const top=el.closest('.ex-groups')?.scrollTop || 0;
    ctx.render();
    const list=document.querySelector('.ex-groups');
    if (list) {
      list.scrollTop=top;
      const current=list.querySelector('[aria-pressed=true]');
      if(current && list.scrollWidth>list.clientWidth) list.scrollLeft=current.getBoundingClientRect().left-list.getBoundingClientRect().left;
    }
    document.querySelector(`[data-act="${act}"][aria-pressed="true"]`)?.focus({preventScroll:true});
    return true;
  }
  if(act==='report-view') {
    ctx.ui.reportView=el.dataset.view;
    rs.filters=document.querySelector('.report-options')?.open;
    ctx.render();
    document.querySelector('[data-act="report-view"][aria-pressed="true"]')?.focus({preventScroll:true});
    return true;
  }
  if (IncomeSources.onClick(act, el)) return true;
  if (AiPrompt.onClick(act, el)) return true;
  if (['rep-preset','rep-step','rep-clear','rep-search'].includes(act)) Graph.clearRange(rs);
  if (act === 'rep-preset') {
    rs.preset = el.dataset.preset;
    if (rs.q && relRange(parseQuery(rs.q).rel, todayISO())) rs.q = '';
    if (rs.preset === 'custom' && !rs.from) { const r0 = range(); rs.from = r0.from; rs.to = r0.to; }
    ctx.render({ enter: true });
    return true;
  }
  if (act === 'rep-step') {
    const r0 = range();
    rs.month = addMonths(rs.month || monthKey(todayISO()), Number(el.dataset.step) * (r0.step || 1));
    ctx.render({ enter: true });
    return true;
  }
  if (act === 'rep-drill') { drill(el); return true; }
  if (act === 'arrange-open' && el.dataset.page === 'reports') { Arrange.open('reports', REPORT_SECTIONS); return true; }
  if (act === 'rep-cat') {
    // Spending opens the drill-down; income keeps its sheet of records.
    if (el.dataset.type === 'expense') { drill(el); return true; }
    const { r0 } = scope();
    Spending.openCategory(el.dataset.cat, r0, el.dataset.type);
    return true;
  }
  if (act === 'rep-needs') {
    const { r0, fs } = scope();
    const r = M.report(fs, r0.from, r0.to, { withPrev: false });
    const d = drillState(ctx.state);
    const list = r.list.filter((t) => T.needsSub(ctx.state, t) && (!d.cat || t.category === d.cat));
    ctx.openNeedsSub(list);
    return true;
  }
  if (act === 'rep-search') {
    rs.q = el.dataset.q || '';
    ctx.render({ enter: true });
    return true;
  }
  if (act === 'rep-clear') {
    Object.assign(rs, { q: '', acc: '', tag: '', person: '' });
    ctx.render({ enter: true });
    return true;
  }
  if (act === 'rep-sankey-mode') {
    rs.sankeyMode = el.dataset.mode;
    ctx.render({ enter: true });
    return true;
  }
  if (act === 'rep-export') { exportReport(); return true; }
  return false;
}

export function onChange(el) {
  if (el.id?.startsWith('rep-')) Graph.clearRange(rs);
  if(el.id==='rep-period-select') return onClick('rep-preset',{dataset:{preset:el.value}});
  if (el.id === 'rep-from' || el.id === 'rep-to') {
    rs[el.id === 'rep-from' ? 'from' : 'to'] = el.value;
    ctx.render({ enter: true });
    return true;
  }
  if (el.id === 'rep-q' || el.id === 'rep-acc' || el.id === 'rep-tag' || el.id === 'rep-person') {
    rs[el.id.slice(4)] = el.value.trim();
    ctx.render({ enter: true });
    if (el.id === 'rep-q') document.getElementById('rep-q')?.focus();
    return true;
  }
  return false;
}

// Esc goes one level up in "Where it went"; Enter in the search box searches.
export function onKey(e) {
  if (ctx.ui?.tab !== 'reports') return false;
  if (e.target.matches?.('.ex-plot button') && ['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) {
    const button=e.target;
    const next=e.key==='Home'?button.parentElement.querySelector('button'):e.key==='End'?button.parentElement.lastElementChild:
      e.key==='ArrowLeft'?button.previousElementSibling:button.nextElementSibling;
    e.preventDefault();
    if(next?.matches('button'))next.click();
    return true;
  }
  if (e.key === 'Enter' && e.target.id === 'rep-q') { e.preventDefault(); onChange(e.target); return true; }
  if (e.key === 'Escape' && rs.drill.cat && !document.querySelector('.sheet') && !/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName || '')) {
    rs.drill = rs.drill.sub ? { cat: rs.drill.cat, sub: null } : { cat: null, sub: null };
    rs.zoom = 'out';
    rs.origin = null;
    ctx.render();
    return true;
  }
  return false;
}

// The top of the page: one sentence, then Earned / Spent / Kept / a day.
function summaryCard(r, savingsPct, money, kpi, netClass, savingsClass, state) {
  const plan = M.savingsJar(state)?.pct ?? 0;
  const p = r.prev;
  let line;
  if (!r.income && !r.expense) line = 'Nothing recorded in this period yet.';
  else if (r.net < 0) line = `You spent <b class="expense">${money(-r.net)}</b> more than came in.`;
  else if (!r.income) line = `You spent <b>${money(r.expense)}</b>, with no income recorded yet.`;
  else line = `You kept <b class="income">${money(r.net)}</b>: ${savingsPct}% of what came in${plan ? ` (your plan is ${plan}%)` : ''}.`;
  const keptSub = r.net < 0
    ? `<span class="delta expense">Deficit: ${money(Math.abs(r.net))}</span>`
    : savingsPct == null ? delta(r.net, p.net) : `<span class="delta ${savingsClass === 'income' ? 'income' : 'muted'}">${savingsPct}% of income${plan ? ` · plan ${plan}%` : ''}</span>`;
  const extra = [
    r.counted ? `${r.noSpendDays} no-spend day${r.noSpendDays === 1 ? '' : 's'} of ${r.counted}${r.counted < r.days ? ' so far' : ''}` : '',
    r.loansOut || r.loansIn ? `Lent ${money(r.loansOut)} · ${money(r.loansIn)} back` : '',
  ].filter(Boolean);
  return `<section class="card rep-sum" data-testid="rep-summary">
    <p class="rep-sum-line">${line}</p>
    <div class="rep-kpi-grid rep-kpis">
      ${kpi('Earned', ctx.countUp(r.income, 'r-in'), delta(r.income, p.income), 'income')}
      ${kpi('Spent', ctx.countUp(r.expense, 'r-out'), delta(r.expense, p.expense, { goodWhenUp: false }), 'expense')}
      ${kpi(r.net < 0 ? 'Spent more than earned' : 'Kept', ctx.countUp(r.net, 'r-net'), keptSub, netClass)}
      ${kpi(r.counted < r.days ? 'A day so far' : 'A day', money(Math.round(r.perDay / 100) * 100), delta(r.perDay, p.perDay, { goodWhenUp: false }))}
    </div>
    ${extra.length ? `<p class="rep-sum-foot muted small">${extra.join(' · ')}</p>` : ''}
  </section>`;
}

// "What your money says" (model.js insights): the 3 most important, the rest folded away.
function tipsCard(tips) {
  if (!tips.length) return '';
  const rest = tips.slice(3);
  return `<section class="card rep-tips" data-testid="rep-tips">
    <h2 style="margin:0 0 12px">What your money says</h2>
    <div class="rep-tips-list">${tips.slice(0, 3).map(ctx.tipCard).join('')}</div>
    ${rest.length ? `<details class="rep-tips-more"><summary>${rest.length} more</summary><div class="rep-tips-list">${rest.map(ctx.tipCard).join('')}</div></details>` : ''}
  </section>`;
}

// Your spending habits: weekdays and time of day (js/habits.js).
function habitsCard(state, r0) {
  const m = spendingMap(state, r0.from, r0.to);
  if (m.count < 5) return '';
  const max = Math.max(...m.weekdays.map((w) => w.perDay), 1);
  const cur = state.settings.currency;
  const days = m.weekdays.map((w) => `<div class="hb-day${w.ratio >= 1.4 ? ' hot' : ''}" title="${esc(w.name)}: about ${esc(formatMoney(Math.round(w.perDay), cur))} a day"><i style="height:${Math.max(3, (w.perDay / max) * 100).toFixed(0)}%"></i><span>${esc(w.name.slice(0, 2))}</span></div>`).join('');
  const times = m.timed ? m.times.map((t) => `<div class="hb-time"><span>${esc(t.label)} <small>${esc(t.hours)}</small></span><span class="hb-bar"><i style="width:${Math.max(1, Math.round(t.share * 100))}%"></i></span><b>${Math.round(t.share * 100)}%</b></div>`).join('') : '<p class="muted small">Log records on the day you spend and the time of day shows here.</p>';
  return `<section class="card hb-card" data-testid="habits-card"><h2 style="margin:0 0 4px">Your spending habits</h2>
    <p class="muted small" style="margin:0 0 12px">Everyday spending (bills and repeating payments left out). Time of day comes from when you logged it.</p>
    ${(() => { const sl = streakLine(streaks(state, todayISO())); return sl ? `<p class="hb-streak" data-testid="streak-line">${esc(sl)}</p>` : ''; })()}
    ${m.insights.length ? `<ul class="hb-insights">${m.insights.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    <div class="hb-grid"><div><b class="small">By weekday (a day on average)</b><div class="hb-days">${days}</div></div><div><b class="small">By time of day</b>${times}</div></div>
  </section>`;
}

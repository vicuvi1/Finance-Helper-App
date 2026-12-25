// Past & future (#journey, first under Insights in the sidebar): how you did so far,
// where you are heading if you go on like this, and three sliders to try a change.
// Top to bottom: one figure, one chart (solid = the last 12 months, dashed = ahead, rings =
// round numbers you pass, a second line with your change), "What if" (type an amount, a
// percent, a ready-made change, months with no income), this year so far, then links to the
// details (Reports, You over time, Plan) and to the bigger plans on Plan → This year.
// Numbers: js/journey.js. Trying a change is kept only on this page until you leave
// the app: it changes no record. Styles: css/journey.css (loaded once, below).

import { ctx, esc } from '../ctx.js';
import { formatMoney, evalAmount } from '../money.js';
import * as M from '../model.js';
import { todayISO, monthLabel, addMonths, monthKey } from '../dates.js';
import { lineChart } from '../charts.js';
import { SPANS, milestoneLabel, milestoneBadge, inWords } from '../future.js';
import { goalsOnLine } from '../planreal.js';
import { odds, oddsWords, drivers, runway } from '../outlook.js';
import { dayLabel } from '../dates.js';
import { journey, journeyWords, sliderRange, isChanged, presets, GAP_MAX } from '../journey.js';

const jr = { change: { income: 0, spend: 0, buy: 0, buyIn: 3, gap: 0 }, years: 1 };

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById('jr-css')) return;
  const link = document.createElement('link');
  link.id = 'jr-css';
  link.rel = 'stylesheet';
  link.href = 'css/journey.css';
  document.head.appendChild(link);
}

const cur = () => ctx.state.settings.currency;
// Whole units: the bani belong on single records.
const money = (c, o) => formatMoney(Math.round(c / 100) * 100, cur(), o);
const short = (c) => formatMoney(Math.round(c / 100) * 100, cur(), { compact: true });
const signedMoney = (c) => `${c > 0 ? '+' : c < 0 ? '−' : ''}${money(Math.abs(c))}`;
const spanWords = (y) => (y === 1 ? '1 year' : `${y} years`);

// The slider's own words while it moves (before it is let go).
function sliderText(kind, v) {
  if (kind === 'buy') return v ? money(v) : 'None';
  if (!v) return 'As now';
  const word = kind === 'income' ? (v > 0 ? 'more' : 'less') : (v > 0 ? 'more' : 'less');
  return `${money(Math.abs(v))} ${word} a month`;
}

// The top of the page: one figure (where the line ends), how far that is from today,
// and three small facts. The sentence stays for screen readers.
function heroHTML(j, w) {
  const gain = j.end - j.now;
  const k = j.pace.kept;
  const hasPace = j.pace.months || j.pace.partial;
  const since = j.from ? j.now - j.from.value : null;
  const stat = (label, value, cls = '') => `<div class="jr-stat"><span>${esc(label)}</span><b class="${cls}">${esc(value)}</b></div>`;
  return `<div class="jr-hero">
    <div class="jr-head">
      <span class="jr-eyebrow">If you go on like this · by ${esc(monthLabel(j.endKey))}</span>
      <div class="jr-big" aria-hidden="true">${esc(money(j.end))}</div>
      <span class="jr-delta ${gain >= 0 ? 'up' : 'down'}">${gain >= 0 ? '▲' : '▼'} ${esc(money(Math.abs(gain)))} ${gain >= 0 ? 'more' : 'less'} than today</span>
      <p class="sr-only">${esc(w.ahead)}</p>
    </div>
    <div class="jr-stats">
      ${stat('Today', money(j.now))}
      ${hasPace ? stat(k >= 0 ? 'You keep a month' : 'Short a month', money(Math.abs(k)), k >= 0 ? 'income' : 'expense') : ''}
      ${since == null ? '' : stat(`Since ${monthLabel(j.from.key, true)}`, signedMoney(since), since >= 0 ? 'income' : 'expense')}
    </div>
  </div>`;
}

function chartHTML(j) {
  const past = j.past.map((p) => ({ label: monthLabel(p.key, true), value: p.value }));
  const ahead = j.ahead.map((p) => ({ label: monthLabel(p.key, true), value: p.value }));
  const points = [...past, ...ahead];
  const band = [...past.map(() => null), ...j.ahead.map((p, i) => (i && Number.isFinite(p.low) ? { low: p.low, high: p.high } : null))];
  const extra = j.changed ? [{ points: [...j.past.map((p) => p.value), ...j.changed.map((p) => p.value)], label: 'With your change', color: 'var(--second, var(--income))', dash: false }] : null;
  const bare = (c) => formatMoney(Math.round(c / 100) * 100, '', { compact: true }).trim();
  const marks = j.milestones.filter((m) => m.i != null && m.i > 0);
  const markers = marks.map((m) => ({ i: past.length + m.i, label: milestoneLabel(m, short), badge: milestoneBadge(m, bare), kind: 'milestone' }));
  // Your goals, on the month you reach each at your pace (when that is inside the view).
  for (const g of goalsOnLine(ctx.state, todayISO())) {
    if (g.months != null && g.months > 0 && g.months < j.ahead.length) markers.push({ i: past.length + g.months, label: `${g.name}: ${short(g.target)} reached`, badge: `${g.emoji} ${g.name}`.slice(0, 22), kind: 'goal' });
  }
  const opts = { label: 'Past and future', split: past.length, band, extra, yAxis: true, axis: short, markers: markers.length ? markers : null };
  return `<div class="jr-live" data-jr-live="chart"><div class="jr-chart" data-testid="jr-chart">${lineChart(points, (v) => formatMoney(v,cur()), { ...opts, width: 1200, height: 340 })}</div>
    <div class="jr-legend muted small"><span><i class="solid"></i>So far</span><span><i class="dash"></i>If you go on like this</span>${j.ahead.some((p, i) => i && Number.isFinite(p.low)) ? '<span><i class="rng"></i>Likely range</span>' : ''}</div>
    ${marks.length ? `<div class="jr-miles" data-testid="jr-miles"><span class="jr-miles-k">Milestones</span>${marks.map((m) => `<span class="jr-mile"><b>${esc(money(m.amount))}</b><span>${esc(monthLabel(m.key))} · ${esc(inWords(m.months))}</span></span>`).join('')}</div>` : ''}</div>`;
}

// Your goals as rows: how far, when at your pace, and what a date would need.
function goalsHTML(today) {
  const rows = goalsOnLine(ctx.state, today);
  if (!rows.length) return '';
  return `<div class="jr-goals" data-testid="jr-goals"><div class="jr-h"><h2>Goals on your way</h2><button type="button" class="card-link" data-go="goals">All goals →</button></div>
    ${rows.slice(0, 4).map((g) => {
    const when = g.remaining === 0 ? 'Reached' : g.eta ? `${monthLabel(g.eta)} at your pace${g.months ? ` (${inWords(g.months)})` : ''}` : 'No pace yet: nothing was added lately';
    const need = g.deadline && g.perMonth ? `Needs ${money(g.perMonth)} a month to make ${monthLabel(g.deadline, true)}${g.onTrack == null ? '' : g.onTrack ? ': on track' : ': behind'}` : '';
    return `<div class="jr-goal${g.onTrack === false ? ' late' : ''}"><span class="jr-goal-n">${esc(g.emoji)} <b>${esc(g.name)}</b></span>
      <span class="jr-goal-bar"><i style="width:${Math.round(g.ratio * 100)}%"></i></span>
      <span class="jr-goal-f"><b>${esc(money(g.current))}</b> of ${esc(money(g.target))} · ${Math.round(g.ratio * 100)}%</span>
      <span class="jr-goal-w">${esc(when)}${need ? `<small>${esc(need)}</small>` : ''}</span></div>`;
  }).join('')}</div>`;
}

const plain = (c) => (c ? String(Math.round(c / 100)) : '');
// A typed amount in lei, with or without a minus: bani, or null when it is not a number.
function typed(text) {
  const t = String(text || '').trim().replace(/^[−–]/, '-');
  if (!t) return 0;
  const neg = t.startsWith('-');
  const v = evalAmount(neg ? t.slice(1) : t.replace(/^\+/, ''));
  return v == null ? null : (neg ? -v : v);
}

// One money control: type the amount, tap a share of your usual month, or drag.
function control(kind, label, hint, min, max, step, value, usual) {
  const pcts = kind === 'buy' ? '' : `<div class="jr-pcts" role="group" aria-label="${esc(label)} by percent">${[-20, -10, 10, 20].map((p) => {
    const v = Math.round((usual * p) / 100 / 10000) * 10000;
    return `<button type="button" class="chip" data-act="jr-pct" data-k="${kind}" data-v="${v}" aria-pressed="${v !== 0 && v === value}"${usual ? '' : ' disabled'}>${p > 0 ? '+' : '−'}${Math.abs(p)}%</button>`;
  }).join('')}</div>`;
  return `<div class="jr-ctl">
    <span class="jr-sl-h"><span>${esc(label)}</span><b data-jr-out="${kind}">${esc(sliderText(kind, value))}</b></span>
    <label class="jr-num"><input type="text" inputmode="decimal" data-jr-num="${kind}" value="${esc(plain(value))}" placeholder="0" aria-label="${esc(label)}: amount" data-testid="jr-num-${kind}"><span>${esc(cur())}${kind === 'buy' ? '' : ' a month'}</span></label>
    ${pcts}
    <input type="range" data-jr="${kind}" min="${min}" max="${Math.max(max, Math.abs(value))}" step="${step}" value="${value}" aria-label="${esc(label)}" data-testid="jr-${kind}">
    <span class="jr-hint muted small">${esc(hint)}</span>
  </div>`;
}

function changeHTML(j, today) {
  const r = sliderRange(j.pace);
  const c = j.change;
  const buyMax = Math.max(5000000, Math.ceil(Math.abs(j.now) / 100000) * 100000);
  const key = monthKey(today);
  const months = Array.from({ length: 12 }, (_, k) => k + 1).map((m) => `<option value="${m}"${m === c.buyIn ? ' selected' : ''}>${esc(monthLabel(addMonths(key, m)))}</option>`).join('');
  const inc = Math.max(0, j.pace.income || 0);
  const sp = Math.max(0, j.pace.spent || 0);
  const ready = presets(j.pace);
  const same = (a) => ['income', 'spend', 'buy', 'gap'].every((k) => (a[k] || 0) === (c[k] || 0));
  const gaps = [0, 1, 3, GAP_MAX];
  return `<div class="jr-change" data-testid="jr-change">
    <div class="jr-h"><h2>What if…</h2>${isChanged(c) ? '<button type="button" class="card-link" data-act="jr-reset" data-testid="jr-reset">Back to as now</button>' : ''}</div>
    ${ready.length ? `<div class="jr-presets" role="group" aria-label="Ready-made changes">${ready.map((x) => `<button type="button" class="chip" data-act="jr-preset" data-id="${x.id}" aria-pressed="${same(x.change)}" data-testid="jr-preset-${x.id}">${esc(x.label)}</button>`).join('')}</div>` : ''}
    <div class="jr-sliders">
      ${control('income', 'Earn', inc ? `Now about ${money(inc)} a month` : 'More or less than now, each month', -r.income, r.income, r.step, c.income, inc)}
      ${control('spend', 'Spend', sp ? `Now about ${money(sp)} a month` : 'More or less than now, each month', -r.spend, r.spend, r.step, c.spend, sp)}
      <div class="jr-buy">
        ${control('buy', 'One big buy', 'A car, a trip, a repair: paid once', 0, buyMax, 100000, c.buy, 0)}
        <label class="jr-in"><span>In</span><select data-jr="buyIn" aria-label="When">${months}</select></label>
      </div>
      <div class="jr-ctl jr-gap" data-testid="jr-gap">
        <span class="jr-sl-h"><span>No income for</span><b>${c.gap ? `${c.gap} month${c.gap === 1 ? '' : 's'}` : 'Never'}</b></span>
        <div class="jr-pcts" role="group" aria-label="Months with no income">${gaps.map((n) => `<button type="button" class="chip" data-act="jr-gap" data-n="${n}" aria-pressed="${c.gap === n}"${inc || !n ? '' : ' disabled'}>${n ? `${n} mo` : 'None'}</button>`).join('')}</div>
        <span class="jr-hint muted small">${inc ? `A lost job or a break, starting next month: about ${money(inc)} a month doesn't come in.` : 'Log some income first, so the app knows what would be missing.'}</span>
      </div>
    </div>
    ${resultHTML(j)}
  </div>`;
}

function resultHTML(j) {
  const w = journeyWords(j, money);
  if (j.endChanged == null) return '<div class="jr-result off" data-testid="jr-result"><span class="muted">Move a slider, type an amount or pick a ready-made change: a green line shows where you end up instead.</span></div>';
  const low = j.lowChanged;
  const fig = (k, v, cls = '', sub = '') => `<span><small>${esc(k)}</small><b class="${cls}">${esc(v)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>`;
  return `<div class="jr-result ${j.diff >= 0 ? 'up' : 'down'}" data-testid="jr-result">
      ${fig(`In ${spanWords(j.years)}`, money(j.endChanged))}
      ${fig('Than going on like this', signedMoney(j.diff), j.diff >= 0 ? 'income' : 'expense')}
      ${low ? fig('Lowest point', money(low.value), low.value < 0 ? 'expense' : '', monthLabel(low.key)) : ''}
      <p class="small">${esc(w.changed)}${low && low.value < 0 ? ` You would run out of money in ${esc(monthLabel(low.key))}: ${esc(money(-low.value))} short.` : ''}</p>
    </div>`;
}

function yearHTML(j, today) {
  const y = j.year;
  const tile = (k, v, cls = '', sub = '') => `<div class="jr-tile"><span class="k">${esc(k)}</span><b class="${cls}">${esc(v)}</b>${sub ? `<span class="s">${esc(sub)}</span>` : ''}</div>`;
  const max = Math.max(1, ...y.months.flatMap((m) => [m.income, m.spent]));
  const compact = (c) => formatMoney(Math.round(Math.abs(c) / 100) * 100, '', { compact: true }).trim();
  const bars = y.months.map((m) => {
    const any = m.income || m.spent;
    return `<button type="button" class="jr-bar" data-act="open-month" data-key="${m.key}"${any ? '' : ' disabled'} title="${esc(`${monthLabel(m.key)}: earned ${money(m.income)}, spent ${money(m.spent)}, kept ${signedMoney(m.kept)}. Open the month's records`)}"><div class="jr-bar-in"><i class="in" style="height:${((m.income / max) * 100).toFixed(1)}%"></i><i class="out" style="height:${((m.spent / max) * 100).toFixed(1)}%"></i></div><span>${esc(monthLabel(m.key, true).slice(0, 3))}</span><em class="${any ? (m.kept >= 0 ? 'income' : 'expense') : ''}">${any ? `${m.kept >= 0 ? '+' : '−'}${esc(compact(m.kept))}` : '·'}</em></button>`;
  }).join('');
  const any = y.months.some((m) => m.income || m.spent);
  const vsLast = y.lastYear && y.end ? y.end.kept - y.lastYear.kept : null;
  const fact = (k, v, sub = '') => `<div class="jr-fact"><span>${esc(k)}</span><b>${v}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
  const facts = [
    y.avg && y.count > 1 ? fact('A usual month', `${esc(money(y.avg.income))} in · ${esc(money(y.avg.spent))} out`, `kept ${signedMoney(y.avg.kept)} on average over ${y.count} months`) : '',
    y.best ? fact('Best month', `${esc(monthLabel(y.best.key))}`, `kept ${signedMoney(y.best.kept)}`) : '',
    y.worst && y.worst.key !== y.best?.key ? fact('Hardest month', `${esc(monthLabel(y.worst.key))}`, `${y.worst.kept >= 0 ? 'kept' : 'short'} ${money(Math.abs(y.worst.kept))}`) : '',
    y.end ? fact(`${y.year} at this pace`, `${esc(money(y.end.kept))} kept`, `earned ${money(y.end.earned)}, spent ${money(y.end.spent)}`) : '',
    vsLast != null ? fact(`Against ${y.year - 1}`, `<span class="${vsLast >= 0 ? 'income' : 'expense'}">${esc(signedMoney(vsLast))}</span>`, `${y.year - 1}: kept ${money(y.lastYear.kept)}`) : '',
  ].filter(Boolean).join('');
  // Where the year's spending went: the five biggest categories (model.report).
  const rep = any ? M.report(ctx.state, `${y.year}-01-01`, today, { withPrev: false }) : null;
  const rows = rep ? rep.spending.rows.filter((x) => x.amount > 0).slice(0, 5) : [];
  const top = rows[0]?.amount || 1;
  const cats = rows.map((x) => {
    const c = M.category(ctx.state, x.id) || { name: 'Other', emoji: '•' };
    return `<div class="jr-cat"><span class="jr-cat-n">${esc(c.emoji || '•')} ${esc(c.name)}</span><span class="jr-cat-bar"><i style="width:${Math.max(2, (x.amount / top) * 100).toFixed(1)}%;background:${ctx.catColor(x.id)}"></i></span><b>${esc(money(x.amount))}</b><span class="muted">${Math.round(x.share * 100)}%</span></div>`;
  }).join('');
  return `<section class="card jr-year${any ? '' : ' flat'}" data-testid="jr-year">
    <div class="jr-h"><h2>${y.year} so far</h2><button type="button" class="card-link" data-go="reports">See it by category →</button></div>
    <div class="jr-year-in">
      <div class="jr-tiles">
        ${tile('Earned', money(y.earned), 'income', y.count > 1 ? `${money(y.avg.income)} a month` : '')}
        ${tile('Spent', money(y.spent), 'expense', y.count > 1 ? `${money(y.avg.spent)} a month` : '')}
        ${tile('Kept', money(y.kept), y.kept >= 0 ? 'income' : 'expense', y.count > 1 ? `${signedMoney(y.avg.kept)} a month` : '')}
        ${tile('Savings rate', y.rate == null ? '–' : `${Math.round(y.rate * 100)}%`, '', y.rate == null ? '' : 'of what came in')}
      </div>
      ${any ? `<div class="jr-yr-chart"><div class="jr-bars" role="img" aria-label="Earned, spent and kept each month">${bars}</div><div class="jr-legend muted small"><span><i class="b-in"></i>Earned</span><span><i class="b-out"></i>Spent</span><span>Under each month: kept · click a month for its records</span></div></div>` : ''}
    </div>
    ${facts ? `<div class="jr-facts" data-testid="jr-facts">${facts}</div>` : ''}
    ${cats ? `<div class="jr-cats" data-testid="jr-cats"><h3>Where it went in ${y.year}</h3>${cats}</div>` : ''}
  </section>`;
}

// "How sure is this?": the odds over the next 90 days, how long your money lasts with no
// income, what the year depends on most, and prices rising (numbers: js/outlook.js).
const RISES = [0, 3, 5, 10];
function sureHTML(j, today) {
  const state = ctx.state;
  const floor = Math.max(0, Number(state.settings.moneyFloor) || 0);
  const od = odds(state, today, { days: 90, floor });
  const rw = runway(state, today);
  const dr = drivers(state, today, { f: (c) => money(c) });
  if (!od && !dr.length) return '';
  const pct = (x) => `${Math.round(x * 100)}%`;
  const line = floor > 0 ? 'above your floor' : 'above zero';
  const tone = !od ? '' : od.stay >= 0.9 ? 'good' : od.stay >= 0.7 ? 'warn' : 'bad';
  const top = dr[0]?.impact || 1;
  const rise = j.rise || 0;
  return `<section class="card jr-sure" data-testid="jr-sure">
    <div class="jr-h"><h2>How sure is this?</h2><span class="muted small">Not one line but ${od ? od.runs : 'many'} possible futures, built from how your own days vary</span></div>
    <div class="jr-sure-top">
      ${od ? `<div class="jr-odd ${tone}" data-testid="jr-odds"><span class="k">You stay ${line} for the next ${od.days} days</span><b>${esc(oddsWords(od.stay))}</b><span class="s">${pct(od.stay)} of the futures${od.worst && od.stay < 0.985 ? ` · tightest around ${esc(dayLabel(od.worst.date).replace(/^\w+, /, ''))}` : ''}</span></div>
      <div class="jr-odd"><span class="k">Spending money in ${od.days} days</span><b>${esc(short(od.end.p50))}</b><span class="s">most likely between ${esc(short(od.end.p10))} and ${esc(short(od.end.p90))}</span></div>
      <div class="jr-odd${od.zero > 0.1 ? ' bad' : ''}"><span class="k">You run out at some point</span><b>${esc(oddsWords(od.zero))}</b><span class="s">${pct(od.zero)} of the futures go under zero</span></div>` : ''}
      ${rw ? `<div class="jr-odd" data-testid="jr-runway"><span class="k" title="All your money, with your bills and everyday spending still going out and no income coming in">If income stopped today</span><b>${rw.months == null ? 'No spending yet' : rw.more ? 'Over 5 years' : `${String(rw.months).replace('.', ',')} months`}</b><span class="s">${rw.burn > 0 ? `all your money at about ${esc(money(rw.burn))} a month${rw.until ? `, until ${esc(monthLabel(rw.until.slice(0, 7)))}` : ''}` : 'nothing goes out regularly'}</span></div>` : ''}
    </div>
    ${dr.length ? `<div class="jr-drivers" data-testid="jr-drivers"><h3>What your year depends on most</h3>
      ${dr.map((x) => `<div class="jr-driver"><span class="jr-driver-n">${esc(x.label)}</span><span class="jr-driver-bar"><i style="width:${Math.max(4, (x.impact / top) * 100).toFixed(1)}%"></i></span><b>${esc(money(x.impact))}</b><span class="jr-driver-w">${esc(x.words)}</span></div>`).join('')}</div>` : ''}
    <div class="jr-rise" data-testid="jr-rise"><div><b>Prices rising</b><span class="muted small">Everyday spending costs more each year; income stays as it is. Changes the line above and every figure on this page.</span></div>
      <div class="jr-rise-pick" role="group" aria-label="Prices rise a year">${RISES.map((r) => `<button type="button" class="chip" data-act="jr-rise" data-v="${r}" aria-pressed="${rise === r}" data-testid="jr-rise-${r}">${r ? `${r}% a year` : 'Off'}</button>`).join('')}</div>
      ${rise > 0 ? `<p class="jr-rise-cost">At ${rise}% a year that takes <b class="expense">${esc(money(j.riseCost))}</b> off where you end up by ${esc(monthLabel(j.endKey))}.</p>` : ''}</div>
    <p class="muted small">In each future a day of spending is a real day from your last 90, estimated income is 15% up or down, an unpaid invoice comes two weeks late one time in four, and other currencies drift about 2% a month. Bills and regular pay are taken as fixed.</p>
  </section>`;
}

const MORE = [
  ['life-events', 'Life events', 'A move, a baby, a new job: what they do to the line', '🧭'],
  ['big-plans', 'Big plans', 'Planned big expenses, the future planner, debts', '🏔️'],
  ['wishlist', 'Planned buys', 'Things you want to buy and when you can', '🛍️'],
  ['fu-invest', 'Investing starter', 'Safety first, then a monthly amount', '🌱'],
];
const linkIn = (icon, title, sub) => `<i class="jr-ic" aria-hidden="true">${icon}</i><span class="jr-lt"><b>${esc(title)}</b><span>${esc(sub)}</span></span><i class="jr-arrow" aria-hidden="true">→</i>`;

function linksHTML(j) {
  const go = (tab, title, sub, icon, fig = '') => `<a class="jr-link${fig ? ' big' : ''}" href="#${tab}">${linkIn(icon, title, sub)}${fig ? `<span class="jr-fig">${fig}</span>` : ''}</a>`;
  const since = j.from ? j.now - j.from.value : null;
  const k = j.pace.kept;
  return `<section class="jr-more" data-testid="jr-more">
    <h2>Go deeper</h2>
    <div class="jr-links">
      ${go('reports', 'Reports', 'Any period, where the money went, export', '📊', `<b>${esc(money(j.year.spent))}</b><small>spent in ${j.year.year}</small>`)}
      ${go('longview', 'You over time', 'Net worth month by month, per account', '📈', `<b>${esc(money(j.now))}</b><small>${since == null ? 'today' : `${esc(signedMoney(since))} since ${esc(monthLabel(j.from.key, true))}`}</small>`)}
      ${go('plan', 'Plan · next 90 days', 'Bills, paydays, safe to spend', '🗓️', `<b class="${k >= 0 ? '' : 'expense'}">${esc(signedMoney(k))}</b><small>a month at your pace</small>`)}
    </div>
    <h2>More plans</h2>
    <div class="jr-links">${MORE.map(([id, title, sub, icon]) => `<button type="button" class="jr-link" data-act="jr-more" data-id="${id}">${linkIn(icon, title, sub)}</button>`).join('')}</div>
  </section>`;
}

import { indicators } from '../decisions.js';
import { isMoneyHidden } from '../money.js';

function health(today) {
  const h = indicators(ctx.state,today);
  const fmt = ctx.money;
  const rows = [
    ['Emergency fund', h.fund.ok ? h.fund.months.toFixed(1)+' months' : 'Need spending history', 'Reserves '+fmt(h.fund.savings)+' divided by monthly '+h.fund.basis+' spending '+fmt(h.fund.monthly)+'. Review essential categories.'],
    ['Income range', h.months ? fmt(Math.min(...h.incomes))+' – '+fmt(Math.max(...h.incomes)) : 'No income history', 'Lowest to highest monthly income. Try the low month in Plan.'],
    ['Spending sustainability',h.months ? fmt(h.net,{sign:true}) : 'No recorded activity','Total income less spending. Check rising costs in Reports.'],
    ['Saving consistency',h.months ? h.positive+' of '+h.months : 'No activity','Months with income above spending. Review savings on payday.'],
    ['Tracked debt',Object.entries(h.debts).map(([c,n])=>formatMoney(n,c)).join(' · ') || 'No tracked loans','Remaining loan balances after recorded payments. Verify against statements.'],
    ['Currency exposure',h.exposure==null?'Missing rates':fmt(h.exposure),'Sum of absolute foreign account values. Test rate changes in Plan.'],
    ['Forecast reliability',h.forecast?h.forecast.pct+'% · '+h.forecast.months+(h.forecast.months===1?' month':' months'):'Awaiting completed forecasts','100 minus average absolute percentage error in closing balance, capped per month at 100%. Review missed bills.']
  ];
  return `<details class="card"><summary>Financial health · seven checks</summary>
    <p class="muted">Income, spending and saving use active months in the last three completed months.</p>
    <div class="brief-grid">${rows.map(([title,value,note])=>`<div><b>${title}</b><h3>${isMoneyHidden()?'•••':esc(value)}</h3><p class="muted small">${esc(note)}</p></div>`).join('')}</div></details>`;
}

export function view() {
  ensureStyles();
  const today = todayISO();
  const j = journey(ctx.state, today, { change: jr.change, years: jr.years });
  const w = journeyWords(j, money);
  const hasData = ctx.state.tx.some((t) => t && !t.deleted);
  return `<header class="top"><div><h1>Past &amp; future</h1><div class="sub">How you did so far, where you are heading, and what a change would do · trying changes no record</div></div>
    <div class="seg jr-span" role="group" aria-label="How far ahead" style="grid-template-columns:repeat(${SPANS.length},1fr)">${SPANS.map((y) => `<button type="button" data-act="jr-span" data-y="${y}" aria-pressed="${y === j.years}" data-testid="jr-span-${y}">${esc(spanWords(y))}</button>`).join('')}</div></header>
  <section class="card jr-main" data-testid="jr-main">
    ${heroHTML(j, w)}
    ${hasData ? chartHTML(j) : '<div class="empty"><b>Nothing logged yet</b>Add your first records and your line starts here.</div>'}
    ${goalsHTML(today)}
    ${changeHTML(j, today)}
    <details class="jr-how"><summary>How this is worked out</summary>
      <p class="muted small">${esc(w.past)} ${esc(w.year)}</p>
      <p class="muted small">The first 12 months are the same forecast as Plan: your regular bills and income on their dates and your everyday spending, which follows your week, the seasons of last year and what earlier forecasts got wrong once there is enough history (Plan shows what it learned). After that, your pace of the last 3 months. The shaded area is the likely range.</p>
    </details>
  </section>
  ${hasData ? health(today) : ''}
  ${foldSection('confidence','Forecast confidence and risks',sureHTML(j,today))}
  ${foldSection('year','Income and spending by month',yearHTML(j,today))}
  ${foldSection('links','More plans and tools',linksHTML(j))}`;
}

function foldSection(key,label,html) {
  if (!html || !matchMedia('(max-width:719px)').matches) return html;
  return `<details class="journey-fold"${jr[key+'Open']?' open':''}><summary data-act="jr-fold" data-key="${key}">${label}</summary>${html}</details>`;
}

export function onClick(act, el) {
  if (act==='jr-fold') { jr[el.dataset.key+'Open']=!el.parentElement.open; return true; }
  if (act === 'jr-span') { jr.years = Number(el.dataset.y) || 1; ctx.render(); return true; }
  if (act === 'jr-reset') { jr.change = { income: 0, spend: 0, buy: 0, buyIn: jr.change.buyIn, gap: 0 }; ctx.render(); return true; }
  if (act === 'jr-pct') {
    const k = el.dataset.k;
    const v = Number(el.dataset.v) || 0;
    jr.change = { ...jr.change, [k]: jr.change[k] === v ? 0 : v }; // a second tap takes it off
    ctx.render();
    return true;
  }
  if (act === 'jr-rise') {
    const st = ctx.state.settings;
    st.priceRise = Number(el.dataset.v) || 0;
    st.updatedAt = Date.now();
    ctx.commit();
    return true;
  }
  if (act === 'jr-gap') { jr.change = { ...jr.change, gap: Number(el.dataset.n) || 0 }; ctx.render(); return true; }
  if (act === 'jr-preset') {
    const j = journey(ctx.state, todayISO(), { years: jr.years });
    const x = presets(j.pace).find((q) => q.id === el.dataset.id);
    if (x) { jr.change = { ...x.change, buyIn: jr.change.buyIn }; ctx.render(); }
    return true;
  }
  if (act === 'jr-more') {
    const id = el.dataset.id;
    location.hash = '#future';
    setTimeout(() => document.querySelector(`[data-testid="${id}"]`)?.scrollIntoView({ block: 'start' }), 350);
    return true;
  }
  return false;
}

// While a slider moves, the line and the result follow it: only those two parts are
// drawn again (once a frame), so the slider keeps its grip. Let go: the whole page.
let frame = 0;
function redrawLive() {
  frame = 0;
  if (typeof document === 'undefined') return;
  const chart = document.querySelector('[data-jr-live="chart"]');
  const result = document.querySelector('[data-testid="jr-result"]');
  if (!chart && !result) return;
  const j = journey(ctx.state, todayISO(), { change: jr.change, years: jr.years });
  if (chart) chart.outerHTML = chartHTML(j);
  if (result) result.outerHTML = resultHTML(j);
}

export function onInput(el) {
  const num = el.dataset?.jrNum;
  if (num) {
    const v = typed(el.value);
    el.classList.toggle('bad', v == null);
    if (v == null) return true;
    const val = num === 'buy' ? Math.max(0, v) : v;
    jr.change = { ...jr.change, [num]: val };
    const range = document.querySelector(`[data-jr="${num}"]`);
    if (range) { if (Math.abs(val) > Number(range.max)) range.max = String(Math.abs(val)); range.value = String(val); }
    const out = document.querySelector(`[data-jr-out="${num}"]`);
    if (out) out.textContent = sliderText(num, val);
    if (!frame) frame = (globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16)))(redrawLive);
    return true;
  }
  const k = el.dataset?.jr;
  if (!k || k === 'buyIn') return false;
  const v = Number(el.value) || 0;
  const out = document.querySelector(`[data-jr-out="${k}"]`);
  if (out) out.textContent = sliderText(k, v);
  const box = document.querySelector(`[data-jr-num="${k}"]`);
  if (box) box.value = plain(v);
  jr.change = { ...jr.change, [k]: v };
  if (!frame) frame = (globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16)))(redrawLive);
  return true;
}

export function onChange(el) {
  const num = el.dataset?.jrNum;
  if (num) {
    const v = typed(el.value);
    if (v != null) jr.change = { ...jr.change, [num]: num === 'buy' ? Math.max(0, v) : v };
    ctx.render();
    return true;
  }
  const k = el.dataset?.jr;
  if (!k) return false;
  jr.change = { ...jr.change, [k]: Number(el.value) || 0 };
  ctx.render();
  return true;
}

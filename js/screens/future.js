// Plan → Future (#future): all your money ahead (the same forecast as Plan's cash-flow
// forecast, js/timeline.js: bills and income on their dates, planned buys) over 1, 3 or 10
// years (meta.futureSpan, this device's own), drawn on one chart. Plans to compare with it are
// the saved plans in the next card (js/screens/plans.js). Also:
//   - when the line reaches the next round numbers ("1 million in about Aug 2027"), as marks;
//   - "Total / By what it's for" (meta.futureMode): the line split into layers (js/layers.js);
//   - your money goal on the line (settings.wealthGoal, synced): ahead / behind / on track.
// The investing starter (investView) is shown further down This year (js/screens/thisyear.js),
// after Big plans and Planned buys. Numbers: js/future.js.
// (Quick plans kept in meta.scenarios by older versions are turned into saved plans: js/plans.js adoptOldPlans.)

import { ctx, esc } from '../ctx.js';
import { formatMoney, evalAmount, centsToPlain, isMoneyHidden } from '../money.js';
import { todayISO, monthLabel, addMonths, monthKey, monthsBetween } from '../dates.js';
import { multiLineChart } from '../charts.js';
import { longCompare, investPlan, milestones, layerPoints, cleanGoal, goalProgress, FUTURE_SPANS, EXAMPLE_RATE, projectDetailed, aboutWords, inWords, milestoneBadge, milestoneLabel, milestoneSentence } from '../future.js';
import { LAYERS } from '../layers.js';
import { taxRow } from '../yearplan.js';
import { bigEvents } from '../timeline.js';
import { lifeEvents, toScenario } from '../lifeevents.js';
import { savedPlans, comparePlans } from '../plans.js';

const COLORS = ['var(--gold)', 'var(--second, var(--income))', 'var(--third, var(--info, #6aa7ff))', 'var(--c5, #c58af9)', 'var(--warn)'];
const LAYER_COLORS = { spending: 'var(--income)', safety: 'var(--c1)', goals: 'var(--second, var(--gold))', invest: 'var(--c7)', business: 'color-mix(in srgb, var(--text) 35%, transparent)' };
const RATES = [0, 4, 6, 8, 10];
const INFLATIONS = [0, 3, 5, 7];
const INV_SHARES = [0, 50, 80, 100];

function meta() { return ctx.state.meta || (ctx.state.meta = {}); }
function assump() {
  const m = meta();
  const a = m.futureAssump || {};
  return {
    ratePct: RATES.includes(Number(a.ratePct)) ? Number(a.ratePct) : EXAMPLE_RATE,
    inflationPct: INFLATIONS.includes(Number(a.inflationPct)) ? Number(a.inflationPct) : 0,
    investSharePct: INV_SHARES.includes(Number(a.investSharePct)) ? Number(a.investSharePct) : 0,
    realTerms: Boolean(a.realTerms && (Number(a.inflationPct) || 0) > 0),
    ovEvents: Boolean(a.ovEvents),
    ovPlans: Boolean(a.ovPlans),
  };
}
function setAssump(patch) {
  const m = meta();
  m.futureAssump = { ...assump(), ...patch };
  if (!(m.futureAssump.inflationPct > 0)) m.futureAssump.realTerms = false;
  save();
}
const spanOf = () => (FUTURE_SPANS.includes(Number(meta().futureSpan)) ? Number(meta().futureSpan) : 1);
const modeOf = () => (meta().futureMode === 'layers' ? 'layers' : 'total');
const spanWords = (y) => (y === 1 ? '12 months' : `${y} years`);
function save() { ctx.persist?.(); ctx.render(); }

const short = (c) => formatMoney(Math.round(c / 100) * 100, ctx.state.settings.currency, { compact: true });
const whole = (c, o) => formatMoney(Math.round(c / 100) * 100, ctx.state.settings.currency, o);
// "1 million MDL", "2 million MDL"; other round numbers short ("1,5M MDL", "400k MDL"); masked when amounts are hidden.
const bigWords = (c) => (!isMoneyHidden() && c >= 100000000 && c % 100000000 === 0 ? `${c / 100000000} million ${ctx.state.settings.currency}` : short(c));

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

function futureMarkers(events, start, today) {
  const key = monthKey(today);
  const seen = new Set();
  const list = bigEvents(events || [], start)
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

// x labels: 1 year = every few months (the chart picks); 3-5 years = each quarter/year; 10-20 years = years.
function pointLabel(k, years) {
  const m = Number(k.slice(5, 7));
  const yr = Number(k.slice(0, 4));
  const label = monthLabel(k, true);
  if (years === 1) return { label };
  if (m === 1) {
    if (years >= 20 && yr % 2 !== 0) return { label };
    return { label, tick: String(yr), major: true };
  }
  if (years === 3 && (m - 1) % 3 === 0) return { label, tick: monthLabel(k, true).slice(0, 3) };
  return { label };
}

/** One sentence for the goal, or null: "On track: in about 3 years 2 months (Feb 2030)." */
function goalWords(g, gp) {
  if (!g || !gp) return null;
  const what = `${short(g.amount)} by ${monthLabel(g.date)}${g.years ? ` (${g.years} year${g.years === 1 ? '' : 's'} of spending)` : ''}`;
  const more = gp.perMonth > 0 ? ` About ${short(gp.perMonth)} more kept a month would make it.` : '';
  const when = gp.reach ? `${aboutWords(gp.away)} (${monthLabel(gp.reach)})` : '';
  const text = {
    done: 'You are already there.',
    ahead: `Ahead by ${gp.months} month${gp.months === 1 ? '' : 's'}: at your pace you get there ${when}.`,
    on: `On track: you get there ${when}.`,
    behind: `Behind by ${gp.months} month${gp.months === 1 ? '' : 's'}: at your pace you get there ${when}.${more}`,
    never: `Not within 10 years at your pace.${more}`,
  }[gp.status];
  return { what, text, good: gp.status === 'done' || gp.status === 'ahead' || gp.status === 'on' };
}

// "<b>250k MDL</b> in about 1 month (January 2027), then 500k in 4 months (April), …" (js/future.js milestoneSentence).
const bareWords = (c) => bigWords(c).replace(new RegExp(`[\\s\\u00a0\\u202f]*${ctx.state.settings.currency}$`), '');
function milestoneWords(ms) {
  const text = milestoneSentence(ms, { money: bigWords, moneyShort: bareWords });
  const first = ms.length ? bigWords(ms[0].amount) : '';
  return first && text.startsWith(first) ? `<b>${esc(first)}</b>${esc(text.slice(first.length))}` : esc(text);
}

function kpisHTML(proj, a) {
  const s = proj.summary;
  const val = a.realTerms ? s.realEnd : s.end;
  const gain = val - s.start;
  const growthPart = s.totalGrowth > 0 ? ` · ${short(s.totalGrowth)} growth` : '';
  const realSub = a.inflationPct > 0
    ? (a.realTerms ? `Nominal: ${short(s.end)}` : `Today's power: ${short(s.realEnd)}`)
    : `From ${short(s.start)} today`;
  const runway = s.freedomEnd != null ? `${s.freedomNow} → ${s.freedomEnd} mo` : '—';
  const fiSub = s.fiProgressPct != null
    ? (s.fiReachKey ? `FI 25× reached ${monthLabel(s.fiReachKey, true)}` : `${s.fiProgressPct}% of FI target (${short(s.fiTarget)})`)
    : 'Log spending to track FI';
  return `<div class="fu-kpis" data-testid="fu-kpis">
    <div class="fu-kpi"><span class="k">In ${esc(spanWords(proj.years))}${a.realTerms ? " (today's money)" : ''}</span><b class="v">${esc(short(val))}</b><span class="s">${esc(realSub)}</span></div>
    <div class="fu-kpi"><span class="k">Projected change</span><b class="v ${gain >= 0 ? 'income' : 'expense'}">${gain >= 0 ? '+' : '−'}${esc(short(Math.abs(gain)))}</b><span class="s">Saved ${s.totalSaved >= 0 ? '+' : '−'}${esc(short(Math.abs(s.totalSaved)))}${esc(growthPart)}</span></div>
    <div class="fu-kpi"><span class="k">Monthly surplus</span><b class="v ${proj.pace.kept >= 0 ? 'income' : 'expense'}">${proj.pace.kept >= 0 ? '+' : '−'}${esc(short(Math.abs(proj.pace.kept)))}</b><span class="s">${s.savingsRate != null ? `${s.savingsRate}% savings rate` : 'Current pace'}</span></div>
    <div class="fu-kpi"><span class="k" title="How many months all your money would last with no income: today, then at the end of this plan">Freedom, now → then</span><b class="v">${esc(runway)}</b><span class="s">${esc(fiSub)}</span></div>
  </div>`;
}

function assumptionsHTML(a, hasEvents, hasPlans) {
  const chip = (act, cur, v, lbl) => `<button type="button" class="chip" data-act="${act}" data-v="${v}" aria-pressed="${String(cur) === String(v)}" data-testid="${act}-${v}">${esc(lbl)}</button>`;
  return `<div class="fu-assump" data-testid="fu-assump">
    <div class="fu-ag"><span class="muted small">Return/yr</span><div class="chips">${RATES.map((r) => chip('fu-rate', a.ratePct, r, `${r}%`)).join('')}</div></div>
    <div class="fu-ag"><span class="muted small">Inflation</span><div class="chips">${INFLATIONS.map((r) => chip('fu-infl', a.inflationPct, r, r ? `${r}%` : 'Off')).join('')}${a.inflationPct > 0 ? `<button type="button" class="chip" data-act="fu-real" aria-pressed="${a.realTerms}" data-testid="fu-real">Today's money</button>` : ''}</div></div>
    <div class="fu-ag"><span class="muted small">Invest surplus</span><div class="chips">${INV_SHARES.map((p) => chip('fu-invshare', a.investSharePct, p, `${p}%`)).join('')}</div></div>
    ${hasEvents || hasPlans ? `<div class="fu-ag"><span class="muted small">Overlay</span><div class="chips">
      ${hasEvents ? `<button type="button" class="chip" data-act="fu-ov-events" aria-pressed="${a.ovEvents}" data-testid="fu-ov-events">Life events</button>` : ''}
      ${hasPlans ? `<button type="button" class="chip" data-act="fu-ov-plans" aria-pressed="${a.ovPlans}" data-testid="fu-ov-plans">Active plans</button>` : ''}
    </div></div>` : ''}
  </div>`;
}

function ledgerHTML(proj, a) {
  if (!proj.rows.length) return '';
  const showReal = a.inflationPct > 0;
  const compact = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 719px)').matches;
  return `<details class="fu-ledger" data-testid="fu-ledger"${compact ? '' : ' open'}>
    <summary><span>${proj.years === 1 ? 'Month-by-month projection' : 'Year-by-year projection'}</span><span class="muted small">${proj.rows.length} ${proj.years === 1 ? 'months' : 'years'} · Opening, saved, compounding &amp; runway</span></summary>
    <div class="pl-scroll"><table class="pl-table">
      <thead><tr><th>Period</th><th class="num">Opening</th><th class="num">Cash saved</th><th class="num">Inv. growth</th><th class="num">Closing</th>${showReal ? '<th class="num">Today\'s value</th>' : ''}<th class="num">Runway</th></tr></thead>
      <tbody>${proj.rows.map((r) => `<tr>
        <td><b>${esc(r.label)}</b></td>
        <td class="num muted">${esc(short(r.opening))}</td>
        <td class="num ${r.saved >= 0 ? 'income' : 'expense'}">${r.saved >= 0 ? '+' : '−'}${esc(short(Math.abs(r.saved)))}</td>
        <td class="num ${r.growth > 0 ? 'income' : 'muted'}">${r.growth > 0 ? `+${esc(short(r.growth))}` : '—'}</td>
        <td class="num"><b>${esc(short(r.closing))}</b></td>
        ${showReal ? `<td class="num muted">${esc(short(r.realClosing))}</td>` : ''}
        <td class="num muted">${r.freedomMonths != null ? `${r.freedomMonths} mo` : '—'}</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </details>`;
}

export function view() {
  const { state } = ctx;
  const today = todayISO();
  const years = spanOf();
  const mode = modeOf();
  const a = assump();
  const proj = projectDetailed(state, today, { years, ratePct: a.ratePct, inflationPct: a.inflationPct, investSharePct: a.investSharePct });
  const farProj = years >= 10 ? proj : projectDetailed(state, today, { years: 10, ratePct: a.ratePct, inflationPct: a.inflationPct, investSharePct: a.investSharePct });
  const pace = proj.pace;
  const valOf = (p) => (a.realTerms ? p.realValue : p.value);
  const lowOf = (p) => (a.realTerms ? p.realLow : p.low);
  const highOf = (p) => (a.realTerms ? p.realHigh : p.high);
  const n = proj.points.length;
  const pt = (p) => ({ ...pointLabel(p.key, years), value: valOf(p) });
  const fmt = (v) => short(v);
  const goal = cleanGoal(state.settings.wealthGoal);
  const farPts = farProj.points.map((p) => ({ key: p.key, value: valOf(p) }));
  const gp = goal ? goalProgress(farPts, goal) : null;
  const gw = goalWords(goal, gp);
  const lineMax = Math.max(...proj.points.map((p) => highOf(p) ?? valOf(p)));
  const ms = milestones(farPts, { perMonth: pace.kept, upTo: Math.max(...proj.points.map((p) => valOf(p))) });
  const endKey = proj.points.at(-1).key;

  const evList = lifeEvents(state).filter((e) => e.on !== false);
  const planList = savedPlans(state).filter((p) => p.on !== false);
  const hasEvents = evList.length > 0;
  const hasPlans = planList.length > 0;

  // Optional overlays on the main Future chart (Total mode).
  const overlays = [];
  if (mode === 'total') {
    if (a.ovEvents && hasEvents) {
      const sc = toScenario(evList, today);
      const evProj = projectDetailed(state, today, { years, ratePct: a.ratePct, inflationPct: a.inflationPct, investSharePct: a.investSharePct, scenario: sc });
      overlays.push({ name: 'With life events', points: evProj.points.map(pt), end: valOf(evProj.points.at(-1)) });
    }
    if (a.ovPlans && hasPlans && years <= 10) {
      const cp = comparePlans(state, today, { years: [1, 3, 5, 10].includes(years) ? years : 10 });
      const baseEnd = cp.base.points.at(-1).value;
      for (const r of cp.rows.filter((x) => x.on).slice(0, 2)) {
        const pts = r.points.map((p, i) => {
          const delta = p.value - cp.base.points[i].value;
          const adj = proj.points[i] ? valOf(proj.points[i]) + (a.inflationPct > 0 && a.realTerms && i > 0 ? Math.round(delta / ((1 + a.inflationPct / 100) ** (i / 12))) : delta) : p.value;
          return { ...pointLabel(p.key, years), value: adj };
        });
        overlays.push({ name: r.name, points: pts, end: pts.at(-1).value, diff: r.end - baseEnd });
      }
    }
  }

  // Markers: the biggest one-offs of the first 12 months, the round numbers reached, the goal's month.
  const markers = futureMarkers(proj.events, proj.summary.start, today);
  for (const m of ms) if (m.i != null && m.i < n) markers.push({ i: m.i, label: milestoneLabel(m, bigWords), badge: milestoneBadge(m, bareWords), kind: 'milestone' });
  const goalI = goal ? monthsBetween(proj.points[0].key, goal.date) : null;
  if (goal && goalI >= 1 && goalI < n) markers.push({ i: goalI, label: `Your goal: ${short(goal.amount)}`, kind: 'goal' });
  const target = goal && ((goalI >= 1 && goalI < n) || goal.amount <= lineMax * 1.15) ? { value: goal.amount, label: `Goal ${short(goal.amount)}` } : null;

  let series;
  let chartOpts;
  let legend;
  let layerNote = '';
  if (mode === 'layers') {
    const rows = layerPoints(proj.points.map((p) => ({ key: p.key, value: valOf(p), growth: p.growth })), proj.layersNow);
    const used = LAYERS.filter((l) => rows.some((r) => r[l.id] !== 0));
    const negative = used.some((l) => rows.some((r) => r[l.id] < 0));
    series = used.map((l) => ({ name: l.name, color: LAYER_COLORS[l.id], points: proj.points.map((p, i) => ({ ...pointLabel(p.key, years), value: rows[i][l.id] })) }));
    chartOpts = negative ? { zero: true } : { stack: true };
    legend = series.map((x) => `<span><i style="background:${x.color}"></i>${esc(x.name)} <b>${esc(short(x.points.at(-1).value))}</b></span>`).join('');
    layerNote = `By what each account is for (Accounts → What is each account for?). The forecast moves your spending money; safety, goals and business money stay as they are${years > 1 && proj.investedStart > 0 ? `, invested money grows at ${a.ratePct}%/yr` : ''}. Values at ${monthLabel(endKey, true)}.`;
  } else {
    const baseEndVal = valOf(proj.points.at(-1));
    series = [
      { name: a.realTerms ? "As now (today's money)" : 'As now', color: COLORS[0], points: proj.points.map(pt), band: proj.points.map((p) => ({ low: lowOf(p) ?? valOf(p), high: highOf(p) ?? valOf(p) })) },
      ...overlays.map((o, i) => ({ name: o.name, color: COLORS[(i + 1) % COLORS.length], dash: true, points: o.points })),
    ];
    chartOpts = { zero: 'auto', target };
    legend = series.map((x, i) => {
      const vs = i ? (x.points.at(-1).value - baseEndVal) : null;
      return `<span><i style="background:${x.color}"></i>${esc(x.name)} <b>${esc(short(x.points.at(-1).value))}</b>${vs != null ? ` <small class="${vs >= 0 ? 'income' : 'expense'}">${vs >= 0 ? '+' : '−'}${esc(short(Math.abs(vs)))} vs as now</small>` : ''}</span>`;
    }).join('') + (target ? `<span><i class="fu-goal-i"></i>Goal <b>${esc(short(goal.amount))}</b></span>` : '');
  }

  const seg = (act, cur, opts, label) => `<div class="seg fu-seg" role="group" aria-label="${esc(label)}">${opts.map(([v, t]) => `<button type="button" data-act="${act}" data-v="${v}" aria-pressed="${String(cur) === String(v)}" data-testid="${act}-${v}">${esc(t)}</button>`).join('')}</div>`;
  const known = pace.months || pace.partial;
  const farNote = years > 1
    ? ` After the first 12 months the line continues at your pace (${pace.kept >= 0 ? '+' : '−'}${esc(short(Math.abs(pace.kept)))}/mo)${a.investSharePct > 0 ? `, investing ${a.investSharePct}% of monthly surplus` : ''}${a.ratePct > 0 && (proj.investedStart > 0 || a.investSharePct > 0) ? ` at ${a.ratePct}%/yr compounded monthly` : ''}${a.inflationPct > 0 ? `, with ${a.inflationPct}%/yr inflation${a.realTerms ? ' (shown in today\'s purchasing power)' : ''}` : ''}.`
    : ' The likely range widens the further ahead it looks.';
  const label = mode === 'layers' ? `Your money by what it's for, next ${spanWords(years)}` : `Your money over the next ${spanWords(years)}`;

  return `<header class="top"><div><h1>Future</h1><div class="sub">All your money ahead · try plans side by side · nothing here changes your records</div></div></header>
    <section class="card fu-main" data-testid="future">
      <div class="fu-bar">
        ${seg('fu-span', years, FUTURE_SPANS.map((y) => [y, y === 1 ? '1 year' : `${y} years`]), 'How far ahead')}
        ${seg('fu-mode', mode, [['total', 'Total'], ['layers', 'By what it\'s for']], 'Show')}
      </div>
      ${known ? kpisHTML(proj, a) : ''}
      ${known ? assumptionsHTML(a, hasEvents, hasPlans) : ''}
      <div class="fu-legend">${legend}</div>
      ${known ? multiLineChart(series, fmt, { label, axis: (v) => short(v), split: 0, markers, ...chartOpts }) : '<div class="empty"><b>Not enough months yet</b>Log at least one full month to see where your money is heading.</div>'}
      ${known ? `<p class="fu-ms" data-testid="fu-milestones">${milestoneWords(ms)}</p>` : ''}
      <div class="fu-goal${gw ? (gw.good ? ' good' : ' behind') : ''}" data-testid="fu-goal">
        ${gw ? `<span><small>Your goal: ${esc(gw.what)}</small><b>${esc(gw.text)}</b></span><button type="button" class="btn sm" data-act="fu-goal">Change</button>`
    : `<span><small>A goal on the line</small><b>Set a money target and a date, e.g. 2 million by 2030, or years of spending.</b></span><button type="button" class="btn sm" data-act="fu-goal" data-testid="fu-goal-set">Set a goal</button>`}
      </div>
      ${known ? ledgerHTML(proj, a) : ''}
      ${layerNote ? `<p class="muted small">${esc(layerNote)}</p>` : ''}
      <p class="muted small">${pace.partial ? 'At this month\'s pace so far (spending stretched to the whole month):' : `At your pace of the last ${pace.months} month${pace.months === 1 ? '' : 's'}:`} ${esc(short(pace.income))} in, ${esc(short(pace.spent))} out, <b>${pace.kept >= 0 ? '+' : '−'}${esc(short(Math.abs(pace.kept)))}</b> a month.${farNote}</p>
    </section>`;
}

// ---------- The goal sheet ----------

export function openGoalSheet() {
  const { state } = ctx;
  const today = todayISO();
  const cur = state.settings.currency;
  const key = monthKey(today);
  const old = cleanGoal(state.settings.wealthGoal);
  const c = longCompare(state, today, [], { years: 1 });
  const monthly = c.monthlySpend;
  const ms = milestones(c.far.points, { perMonth: c.pace.kept, upTo: c.far.points[60]?.value }); // round numbers within about 5 years
  const by = old?.date || `${Number(key.slice(0, 4)) + 3}-12`;
  const yearNow = Number(key.slice(0, 4));
  const years = Array.from({ length: 11 }, (_, k) => yearNow + k);
  const MONTHS = Array.from({ length: 12 }, (_, k) => monthLabel(`2000-${String(k + 1).padStart(2, '0')}`).replace(' 2000', ''));
  const chips = [
    ...ms.map((m) => ({ amount: m.amount, label: m.key ? `${bigWords(m.amount)} · ${inWords(m.months, { short: true })}` : bigWords(m.amount) })),
    ...(monthly > 0 ? [1, 3, 5].map((y) => ({ amount: Math.ceil((monthly * 12 * y) / 1000000) * 1000000, years: y, label: `Freedom: ${y} year${y === 1 ? '' : 's'} of spending` })) : []),
  ];
  ctx.openSheet(`<h3>A goal on the line <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">All your money by a date. The line tells you if you are ahead or behind at your pace. Synced to your other devices.</p>
    <form id="fu-goal-form" autocomplete="off">
      <label class="field"><span>Amount (${esc(cur)})</span><input id="fu-goal-amount" type="text" inputmode="decimal" value="${old ? esc(centsToPlain(old.amount)) : ''}" placeholder="e.g. 2000000"></label>
      ${chips.length ? `<div class="picks fu-goal-chips">${chips.map((ch) => `<button type="button" class="pick" data-amt="${ch.amount}" data-years="${ch.years || ''}">${esc(ch.label)}${ch.years ? ` <b>${esc(short(ch.amount))}</b>` : ''}</button>`).join('')}</div>` : ''}
      <div class="fu-goal-when">
        <label class="field"><span>By</span><select id="fu-goal-month" aria-label="Month">${MONTHS.map((m, k) => `<option value="${String(k + 1).padStart(2, '0')}"${Number(by.slice(5, 7)) === k + 1 ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
        <label class="field"><span>Year</span><select id="fu-goal-year" aria-label="Year">${years.map((y) => `<option value="${y}"${Number(by.slice(0, 4)) === y ? ' selected' : ''}>${y}</option>`).join('')}</select></label>
      </div>
      <p class="lock-msg" id="fu-goal-err" hidden></p>
      <div class="btns">${old ? '<button type="button" class="btn danger" id="fu-goal-off">Remove</button>' : '<button type="button" class="btn" data-close>Not now</button>'}<button class="btn primary" type="submit" data-testid="fu-goal-save">${old ? 'Save' : 'Set the goal'}</button></div>
    </form>`, (sheet) => {
    const input = sheet.querySelector('#fu-goal-amount');
    let yearsPick = old?.years || null;
    input.addEventListener('input', () => { yearsPick = null; });
    sheet.querySelectorAll('[data-amt]').forEach((b) => b.addEventListener('click', () => { input.value = centsToPlain(Number(b.dataset.amt)); yearsPick = Number(b.dataset.years) || null; }));
    sheet.querySelector('#fu-goal-off')?.addEventListener('click', () => {
      state.settings.wealthGoal = null;
      state.settings.updatedAt = Date.now();
      ctx.commit(); ctx.closeSheet(); ctx.toast('Goal removed');
    });
    sheet.querySelector('#fu-goal-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = evalAmount(input.value);
      const date = `${sheet.querySelector('#fu-goal-year').value}-${sheet.querySelector('#fu-goal-month').value}`;
      const err = sheet.querySelector('#fu-goal-err');
      if (!(amount > 0)) { err.textContent = 'Type the amount, e.g. 2000000.'; err.hidden = false; return; }
      if (date <= key) { err.textContent = 'Pick a month after this one.'; err.hidden = false; return; }
      const now = Date.now();
      state.settings.wealthGoal = { amount, date, ...(yearsPick ? { years: yearsPick } : {}), updatedAt: now };
      state.settings.updatedAt = now;
      ctx.commit();
      ctx.closeSheet();
      const gp = goalProgress(c.far.points, state.settings.wealthGoal);
      const w = goalWords(cleanGoal(state.settings.wealthGoal), gp);
      ctx.toast(w ? w.text : 'Goal set');
    });
  });
}

export function onClick(act, el) {
  if (act === 'fu-span') { meta().futureSpan = FUTURE_SPANS.includes(Number(el.dataset.v)) ? Number(el.dataset.v) : 1; save(); return true; }
  if (act === 'fu-mode') { meta().futureMode = el.dataset.v === 'layers' ? 'layers' : 'total'; save(); return true; }
  if (act === 'fu-rate') { setAssump({ ratePct: Number(el.dataset.v) }); return true; }
  if (act === 'fu-infl') { const v = Number(el.dataset.v); setAssump({ inflationPct: v, ...(v === 0 ? { realTerms: false } : {}) }); return true; }
  if (act === 'fu-real') { setAssump({ realTerms: !assump().realTerms }); return true; }
  if (act === 'fu-invshare') { setAssump({ investSharePct: Number(el.dataset.v) }); return true; }
  if (act === 'fu-ov-events') { setAssump({ ovEvents: !assump().ovEvents }); return true; }
  if (act === 'fu-ov-plans') { setAssump({ ovPlans: !assump().ovPlans }); return true; }
  if (act === 'fu-goal') { openGoalSheet(); return true; }
  return false;
}

/** Nothing on this card is typed into any more (the plans moved to js/screens/plans.js). */
export function onChange() { return false; }

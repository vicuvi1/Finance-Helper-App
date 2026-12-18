// What makes the coach smarter before it says a word (pure, tested: tests/coachbrain.test.js,
// tests/coacheval.test.js). No DOM, no network, no clock: every function takes `today`.
//
//  - coachBrief: the owner's situation worked out by the app's own tested functions (Safe to
//    spend, Free to plan with, the forecast's lowest point, next income, pace, income sources and
//    how regular they are, goals, debts, planned buys, what to check) as one compact, dated text
//    the coach reads with every question, plus "known gaps": why a number may look odd and the
//    fix to propose. The AI never does this math: it quotes these lines.
//  - classify / playbookFor: what kind of question it is (EN/RO/RU keywords, like js/botask.js)
//    and a short checklist for that kind (afford: get the real cost or a labelled range, run
//    afford_check, low/likely/high, which money pays, offer a planned buy).
//  - answerCheck / retryNote / withAdviceReply: checks on the answer: "I can't see / I don't have
//    access" when the app gives it that (one retry with a reminder of its tools), and an answer
//    with no recommendation (a "What should I do?" button).
//
// Amounts in the text are whole units ("1234.5"), the same as the rest of the coach's context,
// so the number check (uncheckedNumbers in js/ai.js) knows them.

import * as M from './model.js';
import { safeToSpend, limitStatus } from './safespend.js';
import { pace, clientShare, taxPlan, nextMilestone, aboutWords } from './future.js';
import { timeline } from './timeline.js';
import { moneyLayers, ownRole, SAFETY_MONTHS } from './layers.js';
import { usualIncome } from './forecast.js';
import { regularCandidates } from './recurring.js';
import { spikes, billChecks } from './coachplus.js';
import { fxGaps } from './fxgap.js';
import { balancesDue, arrivedRecords } from './inbox.js';
import { toCheckIn } from './logcheck.js';
import { debtList, debtStatus } from './debts.js';
import { plannedList, planStatus } from './planned.js';
import { activeGoals } from './afford.js';
import { lifeEvents } from './lifeevents.js';
import { fold } from './botask.js';
import { recordQuestions } from './ai.js';
import { addDays, addMonths, daysBetween, daysInMonth, monthKey, monthLabel } from './dates.js';

export const BRIEF_MAX = 6000; // characters, about 1 500 tokens
export const STALE_DAYS = 30; // a balance not compared with the bank for this long is a gap

const n = (bani) => { const v = Math.round(Number(bani) || 0) / 100; return Number.isInteger(v) ? String(v) : v.toFixed(2); };
const clip = (s, max = 40) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2)) : 0; };
const catName = (state, id) => M.category(state, id)?.name || id || 'Other';
const pct = (x) => `${Math.round(x * 100)}%`;
const safe = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };

// ---------- Income sources and how regular they are ----------

/**
 * Each income category over the last `months` full months: in how many months it came,
 * the average of those months, how much it varies, and the usual day of its biggest payment.
 * regular = came in at least 5 of 6 months (or every month when there are fewer) and varies under 25%.
 */
export function incomeSources(state, today, { months = 6 } = {}) {
  const key = monthKey(today);
  const keys = Array.from({ length: months }, (_, i) => addMonths(key, -(i + 1)));
  const by = new Map();
  let seen = 0;
  for (const k of keys) {
    const s = M.monthSummary(state, k);
    if (s.count) seen++;
    for (const t of s.incomes) {
      const x = by.get(t.category) || { id: t.category, perMonth: new Map(), days: new Map() };
      x.perMonth.set(k, (x.perMonth.get(k) || 0) + M.B(t));
      const big = x.days.get(k);
      if (!big || M.B(t) > big.v) x.days.set(k, { v: M.B(t), day: Number(t.date.slice(8, 10)) });
      by.set(t.category, x);
    }
  }
  const out = [...by.values()].map((x) => {
    const vals = [...x.perMonth.values()];
    const avg = Math.round(vals.reduce((a, v) => a + v, 0) / vals.length);
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - avg) ** 2, 0) / vals.length);
    const varies = avg > 0 ? sd / avg : 0;
    const need = Math.min(5, Math.max(1, seen));
    return {
      id: x.id, name: catName(state, x.id), work: M.isWorkIncome(state, x.id), months: vals.length, of: seen, avg, varies,
      day: median([...x.days.values()].map((d) => d.day)), regular: vals.length >= need && seen >= 2 && varies < 0.25,
    };
  });
  return out.sort((a, b) => b.avg * b.months - a.avg * a.months);
}

/** Last full month against the month before, per spending category: the biggest changes. */
export function categoryChanges(state, today, { top = 3, min = 30000 } = {}) {
  const last = addMonths(monthKey(today), -1);
  const prev = addMonths(last, -1);
  const a = new Map(M.monthSummary(state, prev).byCategory.map((r) => [r.id, r.amount]));
  const b = new Map(M.monthSummary(state, last).byCategory.map((r) => [r.id, r.amount]));
  const ids = new Set([...a.keys(), ...b.keys()]);
  return [...ids].map((id) => ({ id, name: catName(state, id), before: a.get(id) || 0, after: b.get(id) || 0, change: (b.get(id) || 0) - (a.get(id) || 0) }))
    .filter((x) => Math.abs(x.change) >= min).sort((x, y) => Math.abs(y.change) - Math.abs(x.change)).slice(0, top)
    .map((x) => ({ ...x, from: prev, to: last }));
}

/** The next money coming in, from the one forecast: a recurring income, an invoice, or the usual-income estimate. */
export function nextIncome(state, today, t = null) {
  const tl = t || timeline(state, today, { days: 90 });
  const e = tl.events.find((x) => x.amount > 0 && x.date >= today);
  if (!e) return null;
  return { date: e.date, amount: e.amount, label: e.label, kind: e.kind, estimate: e.kind === 'usual' };
}

// ---------- Known gaps ----------

/**
 * What makes the app's numbers less sure, each with the fix the coach can propose.
 * [{ id, text, fix }]
 */
export function knownGaps(state, today, facts = {}) {
  const out = [];
  const add = (id, text, fix) => out.push({ id, text, fix });
  const rules = (state.recurring || []).filter((r) => !r.paused && r.every !== 'once');
  const payOn = M.payOn(state);
  if (!payOn && !rules.some((r) => r.type === 'income')) {
    const u = facts.usual ?? safe(() => usualIncome(state, today));
    add('no-income-rule', `No regular income is set up: Safe to spend counts the days to the 1st of next month (a fallback payday)${u ? `, and the forecast uses an estimate of your usual income (${n(u.amount)} around day ${u.day})` : ' and the forecast has no income at all, so it only goes down'}.`,
      'confirm the regular income (Plan → Confirm what\'s regular) or propose it as a monthly income rule');
  }
  const cands = safe(() => regularCandidates(state, today), []) || [];
  if (cands.length) {
    const inc = cands.filter((c) => c.type === 'income').length;
    add('regular-unconfirmed', `${cands.length} payment${cands.length > 1 ? 's look' : ' looks'} regular but ${cands.length > 1 ? 'are' : 'is'} not set up as repeating (income: ${inc}, bills: ${cands.length - inc}): the forecast and Safe to spend don't plan for ${cands.length > 1 ? 'them' : 'it'} by date.`,
      'Plan → Confirm what\'s regular');
  }
  for (const g of (safe(() => fxGaps(state, today), []) || []).slice(0, 2)) {
    add(`fx-gap:${g.account}`, `${clip(g.accountName, 30)} is at -${n(g.deficit)} ${g.currency} since ${g.since}, while ${clip(g.fromName, 30)} still holds ${g.fromCurrency} worth about that: an exchange ${g.fromCurrency} → ${g.currency} is probably missing (${n(g.amount)} ${g.fromCurrency}${g.all ? ', all of it' : ''}).`,
      `say so first, then propose_move_money from "${g.fromName}" to "${g.accountName}", amount ${n(g.amount)}, date ${g.since}, leaving received out (the app estimates it); ask what arrived only if they know`);
  }
  const stale = safe(() => balancesDue(state, today, STALE_DAYS), []) || [];
  if (stale.length) {
    add('balances-stale', `${stale.length} account${stale.length > 1 ? 's' : ''} not compared with the bank for ${STALE_DAYS}+ days (${stale.slice(0, 4).map((x) => clip(x.account.name, 20)).join(', ')}): balances may be off.`,
      'compare balances in To check');
  }
  const missing = facts.layers?.missing || [];
  if (missing.length) add('no-rate', `No exchange rate for ${missing.slice(0, 3).map((x) => clip(x, 20)).join(', ')}: totals leave ${missing.length > 1 ? 'them' : 'it'} out.`, 'refresh rates (needs internet) or type a rate');
  const arrived = safe(() => arrivedRecords(state, today).length, 0);
  if (arrived) add('arrived', `${arrived} record${arrived > 1 ? 's' : ''} came in by themselves (phone, bank) and wait for a check.`, 'To check');
  const blank = safe(() => toCheckIn(state, state.tx.filter((t) => t.date >= addDays(today, -90) && t.date <= today && t.review !== true)).length, 0);
  if (blank) add('to-check', `${blank} record${blank > 1 ? 's' : ''} in the last 90 days ${blank > 1 ? 'are' : 'is'} "Other" with no note or in a deleted category.`, 'recategorize them (propose_recategorize / propose_edit_record)');
  const full = facts.pace?.months ?? safe(() => pace(state, today).months, 0);
  if (full < 3) add('short-history', `Only ${full} full month${full === 1 ? '' : 's'} of records: averages, pace and the forecast are rough.`, 'keep logging; say "rough" when you use them');
  const recent = state.tx.some((t) => t.date > addDays(today, -7) && t.date <= today);
  if (state.tx.length && !recent) add('quiet-week', 'Nothing logged in the last 7 days: this month\'s figures are probably incomplete.', 'ask whether anything was spent and not logged');
  const u = facts.usual;
  if (u && u.gotThisMonth === 0 && Number(today.slice(8, 10)) > u.day + 3) add('income-late', `Your usual income (around day ${u.day}) is not logged this month yet.`, 'ask whether it came; if yes, propose the record');
  if (!activeGoals(state).length) add('no-goal', 'No savings goal is set.', 'propose_goal once they say what they save for');
  const L = facts.layers;
  if (L && L.monthly > 0 && !(L.safetyMonths >= 1)) add('no-safety', `Safety money covers ${L.safetyMonths == null ? 0 : L.safetyMonths.toFixed(1)} months of spending (target ${n(L.safetyTarget)}).`, 'build the emergency fund first (propose_plan / propose_move_money)');
  const roles = state.settings.accounts.filter((a) => !a.archived);
  if (roles.length > 1 && !roles.some((a) => ownRole(a))) add('roles-guessed', 'Account roles are guessed (Money by what it\'s for): Free to plan with may count an account wrongly.', 'Plan → Money by what it\'s for → set roles');
  return out;
}

// ---------- The brief ----------

/**
 * The owner's situation in one compact text (≤ BRIEF_MAX characters), every line dated or
 * labelled with where it comes from. Each section is built on its own: one that fails is left out.
 */
export function coachBrief(state, today, { max = BRIEF_MAX } = {}) {
  if (!state?.settings || state._sealed) return '';
  const cur = state.settings.currency || 'MDL';
  const m = (bani) => `${n(bani)} ${cur}`;
  const key = monthKey(today);
  const L = [];
  const section = (title, fn) => {
    const body = safe(fn, null);
    if (body && body.length) L.push(`### ${title}`, ...body.filter(Boolean).map((x) => `- ${x}`));
  };
  const sf = safe(() => safeToSpend(state, today));
  const tl = safe(() => timeline(state, today, { days: 90 }));
  const layers = safe(() => moneyLayers(state, today));
  const pc = safe(() => pace(state, today));
  const usual = safe(() => usualIncome(state, today));
  const next = safe(() => nextIncome(state, today, tl));

  L.push(`## Financial brief (worked out by the app from the records on ${today}; amounts in ${cur})`,
    'Quote these figures, don\'t redo the math. You DO have income dates, bills, balances and the forecast: they are here and in your read tools. Where a figure looks odd, the "Known gaps" say why and what to propose.');

  section('Today', () => {
    if (!sf) return null;
    const why = sf.paydayFrom === 'salary' ? 'your salary day (Pay yourself)' : sf.paydayFrom ? `next income "${clip(sf.paydayFrom)}"` : '1st of next month: fallback, no regular income set up';
    return [
      `Safe to spend today: ${m(sf.perDay)} a day (${m(sf.leftToday)} left today), for ${sf.days} days until ${sf.payday} (${why})${sf.byLimit ? '; capped by the spending limit' : ''}.`,
      `Spending money now: ${m(sf.liquid)}; bills before then: ${m(sf.billsTotal)}${sf.bills.length ? ` (${sf.bills.length})` : ''}${sf.savingsLeft ? `; savings still to move this month: ${m(sf.savingsLeft)}` : ''}${sf.planned ? `; held for planned buys: ${m(sf.planned)}` : ''}${sf.short ? `; SHORT by ${m(sf.short)}` : ''}.`,
      safe(() => { const l = limitStatus(state, today); return l ? `Spending limit ${m(l.amount)} this month: spent ${m(l.spent)}, ${m(l.left)} left, ${m(l.perDay)} a day.` : null; }),
    ];
  });

  section(`Money by what it's for (on ${today})`, () => {
    if (!layers) return null;
    const by = Object.fromEntries(layers.layers.map((x) => [x.id, x.amount]));
    return [
      `All money: ${m(layers.total)}. Free to plan with: ${m(layers.free)} (after business, invested, what spending needs until ${layers.payday}, the safety target and goals).`,
      `Safety: ${m(by.safety || 0)} = ${layers.safetyMonths == null ? '?' : layers.safetyMonths.toFixed(1)} months of spending (target ${m(layers.safetyTarget)}, ${SAFETY_MONTHS} months); goals set aside: ${m(layers.goalsSetAside)}${by.invest ? `; invested: ${m(by.invest)}` : ''}${by.business ? `; business: ${m(by.business)}` : ''}.`,
    ];
  });

  section('Next 90 days (forecast of spending money)', () => {
    if (!tl) return null;
    const out = [`Lowest point: ${m(tl.low.value)} on ${tl.low.date}; ${tl.belowZero ? `goes BELOW ZERO on ${tl.belowZero}` : 'never below zero'}; in 90 days: ${m(tl.end)}. Everyday spending at your pace: ${m(tl.daily)} a day.`];
    if (next) out.push(`Next income: ${m(next.amount)} on ${next.date} (${next.estimate ? 'ESTIMATE from usual income, no rule' : `${next.kind === 'invoice' ? 'invoice' : 'repeating rule'} "${clip(next.label)}"`}).`);
    else out.push('Next income: none known in the next 90 days.');
    const bills = tl.events.filter((e) => e.amount < 0 && e.date <= addDays(today, 30)).sort((a, b) => a.amount - b.amount).slice(0, 3);
    if (bills.length) out.push(`Biggest bills in 30 days: ${bills.map((e) => `${clip(e.label, 24)} ${m(-e.amount)} on ${e.date}${e.late ? ' (late)' : ''}`).join('; ')}.`);
    return out;
  });

  section(`Pace (average of the last ${pc?.months || 0} full months)`, () => {
    if (!pc || (!pc.income && !pc.spent)) return null;
    const nm = safe(() => nextMilestone(state, today));
    return [`Income ${m(pc.income)}, spent ${m(pc.spent)}, kept ${m(pc.kept)} a month${pc.income > 0 ? ` (savings rate ${pct(pc.kept / pc.income)})` : ''}${pc.partial ? ' (only this month so far, stretched)' : ''}.`,
      nm ? `Next round number: ${m(nm.amount)} ${aboutWords(nm.months)} (${monthLabel(nm.key)}) at your pace (all money, as Plan → This year shows it).` : null];
  });

  section(`This month (${key}, day ${Number(today.slice(8, 10))} of ${daysInMonth(key)})`, () => {
    const p = M.personalMonth(state, key);
    const out = [`For you: income ${m(p.personalIncome)}, spent ${m(p.personalSpent)}, kept ${m(p.kept)}.`];
    if (p.workIncome || p.workCosts) out.push(`Work: income ${m(p.workIncome)}, costs ${m(p.workCosts)}, profit ${m(p.profit)}.`);
    const sp = safe(() => spikes(state, today), []) || [];
    if (sp.length) out.push(`Running hot: ${sp.slice(0, 3).map((x) => `${clip(x.name, 24)} ${m(x.spent)} vs usual ${m(x.usual)} by now (+${x.pct}%)`).join('; ')}.`);
    const ch = safe(() => categoryChanges(state, today), []) || [];
    if (ch.length) out.push(`${ch[0].to} vs ${ch[0].from}: ${ch.map((x) => `${clip(x.name, 24)} ${x.change > 0 ? '+' : '−'}${m(Math.abs(x.change))} (${m(x.before)} → ${m(x.after)})`).join('; ')}.`);
    return out;
  });

  section('Income sources (last 6 full months)', () => {
    const src = incomeSources(state, today).slice(0, 4);
    if (!src.length) return null;
    const out = src.map((x) => `${clip(x.name, 24)}${x.work ? ' (work)' : ''}: ${x.months} of ${x.of} months, average ${m(x.avg)} when it comes, ${x.regular ? 'REGULAR' : 'IRREGULAR'} (varies ${pct(x.varies)}), usually around day ${x.day}.`);
    const cs = safe(() => clientShare(state, today));
    if (cs?.top) out.push(`Top client ${clip(cs.top.name, 24)}: ${cs.top.pct}% of work income (12 months)${cs.warn ? `, RISKY; a 2nd client would need ${m(cs.needed)} a month` : ''}.`);
    if (usual) out.push(`Usual income estimate (no income rule): ${m(usual.amount)} a month around day ${usual.day}; got ${m(usual.gotThisMonth)} this month so far.`);
    return out;
  });

  section('Goals, debts, plans', () => {
    const out = [];
    for (const g of activeGoals(state).slice(0, 4)) {
      const st = safe(() => M.goalStatus(state, today, g));
      if (!st) continue;
      out.push(`Goal ${clip(g.name, 24)}: ${m(st.current)} of ${m(st.target)}${st.pace ? `, ${m(st.pace)} a month` : ', no pace yet'}${st.eta ? `, reached about ${st.eta}` : ''}${st.onTrack === false ? `, BEHIND (needs ${m(st.perMonth)} a month)` : ''}.`);
    }
    for (const d of debtList(state).slice(0, 3)) {
      const st = safe(() => debtStatus(state, d, today));
      if (st && !st.done) out.push(`Debt ${clip(d.name, 24)}: ${m(st.left)} left at ${Number(d.rate) || 0}%, ${m(d.payment)} a month${st.payoff ? `, paid off ${st.payoff}` : st.never ? ', NEVER paid off at this payment' : ''}.`);
    }
    for (const p of plannedList(state).slice(0, 3)) {
      const st = safe(() => planStatus(state, p, today));
      if (st && !st.done) out.push(`Planned buy ${clip(p.name, 24)}: ${m(st.amountBase)} in ${p.month}, ${m(st.perMonth)} a month, ${m(st.byNow)} put aside by now.`);
    }
    const ev = safe(() => lifeEvents(state), []) || [];
    if (ev.length) out.push(`Life events planned: ${ev.slice(0, 3).map((e) => clip(e.name || e.kind, 24)).join(', ')}.`);
    const tax = safe(() => taxPlan(state, today));
    if (tax?.next) out.push(`Tax ${tax.year}: about ${m(tax.soFar)} so far, put aside ${m(tax.perMonth)} a month; next deadline ${tax.next.date} (${clip(tax.next.label, 40)}).`);
    return out;
  });

  section('Records to look at', () => {
    const out = [];
    const qs = safe(() => recordQuestions(state, today, { max: 20 }), []) || [];
    if (qs.length) {
      const kinds = {};
      for (const q of qs) kinds[q.kind] = (kinds[q.kind] || 0) + 1;
      out.push(`Questions about records: ${qs.length} (${Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(', ')}).`);
    }
    for (const b of (safe(() => billChecks(state, today), []) || []).slice(0, 2)) out.push(`Bill ${clip(b.note, 24)} ${n(b.amount)} ${b.currency} on ${b.date}: ${clip(b.accountName, 20)} after earlier bills ${n(b.has)} ${b.currency}, gap ${n(b.gap)} ${b.currency}${b.fromName ? `; ${clip(b.fromName, 20)} can cover it` : ''}.`);
    return out;
  });

  const gaps = safe(() => knownGaps(state, today, { usual, layers, pace: pc }), []) || [];
  if (gaps.length) L.push('### Known gaps (why a number may look odd → the fix to propose)', ...gaps.map((g) => `- ${g.text} Fix: ${g.fix}.`));

  let text = L.join('\n');
  if (text.length > max) text = `${text.slice(0, max - 2).replace(/\n[^\n]*$/, '')}\n…`;
  return text;
}

/** The data summary with the brief after it (js/ai.js dataContext calls this). */
export function withBrief(base, state, today) {
  const brief = safe(() => coachBrief(state, today), '');
  return brief ? (base ? `${base}\n\n${brief}` : brief) : base;
}

// ---------- What kind of question ----------

// Word starts (folded: no accents, ё → е). A match is at the start of a word; stems match longer words.
const KEYWORDS = {
  fix: ['wrong', 'mistake', 'duplicate', 'twice', 'fix ', 'fix the', 'correct this', 'recategor', 'typo', 'wrong category', 'delete the record', 'delete this', 'edit the record', 'logged two',
    'gresit', 'greseal', 'dublu', 'de doua ori', 'corecteaz', 'sterge',
    'ошиб', 'дубл', 'дважды', 'исправ', 'удали', 'неправильн'],
  debt: ['debt', 'loan', 'credit', 'owe ', 'i owe', 'interest rate', 'mortgage', 'installment', 'instalment', 'borrow', 'pay off', 'payoff',
    'datori', 'credit', 'imprumut', 'dobanda', 'ipoteca', 'rata la',
    'долг', 'кредит', 'займ', 'ипотек', 'рассрочк', 'одолж', 'процент по'],
  tax: ['tax', 'taxes', 'fiscal', 'declaration', 'social contribution', 'cnas', 'cnam',
    'impozit', 'taxa', 'declarati', 'fisc', 'contributi',
    'налог', 'декларац', 'взнос'],
  afford: ['afford', 'can i buy', 'should i buy', 'worth buying', 'buy a ', 'buy an ', 'purchase', 'trip', 'travel', 'vacation', 'holiday', 'flight', 'ticket', 'hotel', 'week in', 'weekend in', 'go to ', 'new car', 'laptop', 'iphone', 'new phone', 'wedding', 'renovat',
    'imi permit', 'pot sa cumpar', 'sa cumpar', 'cumpar', 'calatori', 'vacant', 'concediu', 'excursi', 'bilet', 'avion', 'masina', 'nunta',
    'позвол', 'купить', 'покупк', 'поездк', 'путешеств', 'отпуск', 'отдых', 'билет', 'отел', 'машин', 'свадьб', 'ремонт'],
  income: ['income', 'salary', 'payday', 'pay day', 'get paid', 'paid', 'earn', 'client', 'invoice', 'irregular', 'freelance', 'raise', 'revenue', 'when do i get', 'money come in', 'comes in',
    'venit', 'salari', 'castig', 'client', 'factur', 'cand primesc', 'leafa',
    'доход', 'зарплат', 'заработ', 'клиент', 'когда получ', 'аванс', 'поступлени'],
  leak: ['where does my money', 'where did my money', 'where is my money going', 'money go', 'leak', 'overspend', 'spending too much', 'spend too much', 'spent too much', 'waste', 'cut back', 'cut down', 'reduce', 'save on', 'too expensive', 'why did i spend', 'biggest expense', 'subscriptions',
    'unde se duc', 'unde s-au dus', 'risip', 'cheltui prea', 'cheltuiesc prea', 'reduc', 'abonament',
    'куда уход', 'куда ушл', 'трачу', 'слишком много', 'сократ', 'лишн', 'подписк'],
  savings: ['save', 'saving', 'emergency fund', 'goal', 'invest', 'deposit', 'put aside', 'set aside', 'retire', 'pension', 'rich', 'wealth', 'net worth', 'index fund', 'etf', 'bond',
    'economis', 'econom', 'pun deoparte', 'depozit', 'invest', 'fond de urgenta', 'obiectiv', 'pensie', 'bogat',
    'копить', 'коплю', 'накоп', 'сбереж', 'отлож', 'вклад', 'инвест', 'подушк', 'цель', 'пенси', 'богат'],
  status: ['how am i doing', 'how am i', 'how is my month', 'how was my month', 'how\'s my', 'am i ok', 'am i doing', 'doing well', 'on track', 'overview', 'summary', 'review my', 'check-up', 'checkup', 'progress', 'how did i do',
    'cum stau', 'cum merg', 'cum a fost luna', 'rezumat', 'situati',
    'как дела', 'как у меня', 'как прошел', 'итог', 'обзор', 'ситуаци'],
  howto: ['how do i', 'how to', 'how can i set', 'where is the', 'where do i', 'where can i', 'setting', 'set up', 'setup', 'configure', 'sync', 'backup', 'telegram', 'the bot', 'export', 'import', 'button', 'screen', 'in the app', 'feature', 'turn on', 'turn off', 'shortcut',
    'cum adaug', 'cum setez', 'cum fac', 'unde gasesc', 'setari', 'aplicati',
    'как добав', 'как настро', 'как сделать', 'где найти', 'настройк', 'приложени'],
};
// On a tie the earlier kind wins (a fix or a debt is more specific than "how am I doing").
const ORDER = ['fix', 'debt', 'tax', 'afford', 'income', 'leak', 'savings', 'status', 'howto'];
const TRIP = /(?<![\p{L}])(trip|travel|vacation|holiday|flight|hotel|week in|weekend in|calatori|vacant|concediu|excursi|avion|поездк|путешеств|отпуск|отдых|отел)/u;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RES = Object.fromEntries(Object.entries(KEYWORDS).map(([k, words]) => [k, words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(fold(w))}`, 'u'))]));

/** Only the owner's words: the app's notes in brackets ("(Asked from the Plan page…)") are left out. */
export function ownWords(text) {
  return String(text || '').split(/\n\s*\n/).filter((p) => !/^\s*\([\s\S]*\)\s*$/.test(p)).join('\n\n').trim();
}

/**
 * The kind of question: { type, trip, scores }. type is one of ORDER or 'general'.
 * Cheap and offline: keyword starts in English, Romanian and Russian.
 */
export function classify(text) {
  const t = ` ${fold(ownWords(text)).replace(/[’`]/g, '\'')} `;
  const scores = {};
  for (const k of ORDER) scores[k] = RES[k].reduce((a, re) => a + (re.test(t) ? 1 : 0), 0);
  // "save on food" is a leak, not a savings plan; "invoice"/"client" alone with "late" is income.
  if (scores.leak && /save on|cut|reduce|сократ|reduc/.test(t)) scores.savings = Math.max(0, scores.savings - 1);
  // "how am I doing / how is my month" also says "my month": status beats howto's "how".
  if (scores.status) scores.howto = Math.max(0, scores.howto - 1);
  let type = 'general';
  let best = 0;
  for (const k of ORDER) if (scores[k] > best) { best = scores[k]; type = k; }
  return { type, trip: TRIP.test(t), scores };
}

// ---------- Playbooks: a short checklist per kind (≤ 8 lines each) ----------

const ESTIMATE = 'No real price yet? Ask for it in ONE question (reply buttons with likely ranges). If you give your own estimate, show it as a RANGE (low–high), labelled "estimate, not from your records", say what it is built from, and ask for the real number. An estimate is never "sure" or "fairly sure": Confidence: guessing.';

export const PLAYBOOKS = {
  afford: [
    'Get the cost: use the owner\'s number. ' + ESTIMATE,
    'Run afford_check with the price (and the month when it is later); for a range, check the high end too. Use purchase_timing for a day and a one-week delay, solve kind best_month for a month.',
    'Read the brief: Safe to spend today, Free to plan with, the next income date and the lowest point in the next 90 days.',
    'Answer low / likely / high: yes, yes if…, or not yet (and from when), with the deciding figure.',
    'Say which money pays: spending money or Free to plan with; never the safety money or business money.',
    'Not now but soon: offer propose_planned_buy for that month so the app sets it aside.',
  ],
  trip: [
    'Break the trip into parts: travel there and back, stay (nights), food a day, local transport and activities, a 10-15% buffer.',
    'Missing dates, nights or number of people? Ask that one question first.',
  ],
  status: [
    'Call daily_brief for the priority and spending_evidence for matched days. Start from the brief: this month for you (income, spent, kept) against your pace, and Safe to spend. "Why do I have less/more?": explain_change.',
    'One win and one risk, each with its figure (month_summary or show_card kind "month" for the proof).',
    'Check the Known gaps first: if a figure is off because of a gap, say so and propose the fix.',
    'End with ONE action for this week.',
  ],
  leak: [
    'Use "Running hot" and the month-over-month changes in the brief; deep_dive on the biggest category or shop, subscriptions for repeating payments.',
    'Name the top 1-3 leaks with amounts and how often they happen.',
    'Suggest a concrete cut (a budget with propose_budget, a limit, cancelling a subscription), with what it saves a month.',
    'Bills and work costs are not leaks unless they grew.',
  ],
  savings: [
    'Ladder first: safety money (months covered in the brief) before goals and investing.',
    'Base the amount on pace (kept a month) and Free to plan with, not on hopes: solve (monthly_saving_needed, target_date, max_monthly_spend) and simulate for what-ifs.',
    'Give a monthly amount and where it goes (an account or a goal); offer propose_move_money / propose_goal / propose_plan.',
    'Investing: only after the emergency fund; low-cost and long-term; never advice to buy one product.',
  ],
  income: [
    'Use the brief: next income date and whether it is a rule or an ESTIMATE, income sources (regular or irregular, usual day), top client share.',
    'Irregular income: plan on the low months, keep a bigger buffer, pay yourself a fixed salary (Pay yourself).',
    'No income rule set: say Safe to spend uses a fallback payday and propose confirming the regular income.',
    'Late invoice or client risk: say it with the figure and one step (stress_test for losing a client or the dollar falling, fx_impact for USD income).',
  ],
  debt: [
    'Use the debts in the brief (left, rate, payoff month); ask for the rate or payment if missing, don\'t assume.',
    'Highest rate first (avalanche) unless a small one can be closed this month.',
    'Show what paying a bit more a month saves; keep the safety money before paying faster.',
    'Never propose a new loan for spending.',
  ],
  tax: [
    'Run the tax tool (so far, the share of each payment to put aside, next deadline); no tax profile set → say so and point to Reports → Taxes.',
    'You are not a tax adviser: give the app\'s estimate and the deadline, and tell them to check the exact rules.',
    'Offer propose_move_money / propose_planned_buy to put the tax aside before the deadline.',
  ],
  howto: [
    'This is about using the app: answer with where it is (the screen and the button, e.g. "Settings → General"), in 1-3 steps.',
    'If it changes data, offer the matching propose_ tool instead of telling them to do it by hand.',
    'Don\'t guess a screen that may not exist; say if you are not sure.',
  ],
  fix: [
    'find_records to see the record(s) first; never guess an id.',
    'Clear case (same day duplicate, obvious typo or category): propose the fix right away with a short reason.',
    'Unclear: ask ONE question with ask_about_record or reply buttons.',
    'A pattern ("this shop is always Food"): propose_category_rule, and propose_remember after their answer.',
  ],
};
const NAMES = { afford: 'a "Can I afford it?"', status: 'a "How am I doing?"', leak: 'a "Where is my money leaking?"', savings: 'a savings / investing', income: 'an income', debt: 'a debt', tax: 'a tax', howto: 'a how-to-use-the-app', fix: 'a record fix' };

/** The checklist for a question, as an app note in brackets ('' when it fits no kind). */
export function playbookFor(text) {
  const { type, trip } = classify(text);
  if (type === 'general') return '';
  const steps = type === 'afford' && trip ? [...PLAYBOOKS.afford.slice(0, 1), ...PLAYBOOKS.trip, ...PLAYBOOKS.afford.slice(1)] : PLAYBOOKS[type];
  return `(The app: this is ${NAMES[type]} question${trip && type === 'afford' ? ' (a trip)' : ''}. Checklist for your answer:\n${steps.slice(0, 8).map((s, i) => `${i + 1}. ${s}`).join('\n')})`;
}

/** The owner's question with its checklist in front (js/ai.js runTurn calls this). */
export function withPlaybook(text) {
  const p = safe(() => playbookFor(text), '');
  return p ? `${p}\n\n${text}` : text;
}

// ---------- Checking the answer ----------

const CANT = [
  /\bi\s*(?:can ?not|can't|cannot|am unable to|'m unable to|am not able to|'m not able to)\s+(?:see|access|view|read|look at|look up|get to|check|tell when|know when)\b/,
  /\bi\s*(?:don't|do not|didn't|did not)\s+(?:have|get|see)\s+(?:any\s+)?(?:access|visibility|information|info|data|details|insight)\b/,
  /\b(?:no|without)\s+access\s+to\b/,
  /\b(?:isn't|is not|aren't|are not|not)\s+(?:available|visible|accessible)\s+to\s+me\b/,
  /\bi have no (?:way to (?:see|know|access)|access|information|data)\b/,
  /\boutside (?:of )?(?:my|what i can) (?:access|see)\b/,
];
// A recommendation: advice words, or a sentence that starts with an action verb.
const ADVICE = /\b(i recommend|i suggest|i'd suggest|my advice|you should|you need to|you could|next step|your move|action:|do this|this week|start by|the fix|try to|aim for|consider|propose|keep|don't|do not)\b/;
const ACTION = /(?:^|[.!?\n]\s*|^\s*[-*\d.]+\s*)(move|put|set|cut|spend|save|keep|log|add|check|cancel|pay|transfer|wait|buy|start|stop|try|raise|ask|open|tap|confirm|accept|build|skip|plan|book|compare|budget|limit|delay|postpone|go|choose|pick)\b/m;

const sentences = (text) => String(text || '').replace(/[’`]/g, '\'').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/**
 * Checks an answer: { claims: sentences that say it can't see something, noAdvice, words }.
 * noAdvice: a real answer (40+ words) with no recommendation and not ending on a question.
 */
export function answerCheck(text) {
  const all = sentences(text);
  const claims = all.filter((s) => CANT.some((re) => re.test(s.toLowerCase())));
  const words = String(text || '').split(/\s+/).filter(Boolean).length;
  const low = String(text || '').toLowerCase().replace(/[’`]/g, '\'');
  const asks = /\?\s*$/.test(String(text || '').replace(/\s*Confidence:.*$/is, '').trim());
  const noAdvice = words >= 40 && !asks && !ADVICE.test(low) && !ACTION.test(low);
  return { claims, noAdvice, words };
}

/**
 * The reminder for one retry when the answer says it can't see something the app gives it
 * (null when the answer is fine). `tools`: js/ai.js TOOLS, so new read tools are listed too.
 */
export function retryNote(text, tools = []) {
  const { claims } = answerCheck(text);
  if (!claims.length) return null;
  const read = tools.filter((t) => t.kind === 'read').map((t) => t.name);
  return `(The app: you said "${clip(claims[0], 140)}". You do have it: the Financial brief in your instructions has Safe to spend, the next income date, bills, the forecast's lowest point, income sources with their usual days, goals and the known gaps${read.length ? `, and you can call these read tools: ${read.join(', ')}` : ''}. Answer my question again using them. If something is truly not recorded in the app, say exactly what is missing and how I can add it, or propose it.)`;
}

/** Whether an answer recommends something (advice words or a sentence that starts with an action). */
export function hasAdvice(text) {
  const low = String(text || '').toLowerCase().replace(/[’`]/g, '\'');
  return ADVICE.test(low) || ACTION.test(low);
}

/** Reply buttons with "What should I do now?" added when the answer gave no recommendation. */
export function withAdviceReply(text, replies = []) {
  const list = Array.isArray(replies) ? replies : [];
  if (!answerCheck(text).noAdvice || list.length >= 4 || list.some((r) => /what should i do/i.test(r))) return list;
  return [...list, 'What should I do now?'];
}

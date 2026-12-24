// How the coach runs one question (pure, tested: tests/coachrun.test.js). No DOM, no network,
// no clock: js/ai.js runTurn calls these, the screen passes in what needs the outside world.
//
//  - routeModel: Auto's cheap first step (no AI): the kind of question (coachbrain classify),
//    its length and whether it is a big decision pick Haiku for look-ups and small edits, Sonnet
//    for normal questions, Opus/Fable only for big decisions, plans and long reviews; `up` is the
//    one bigger model runTurn may escalate to once (an answer that still says "I can't see", or
//    proposals that fail the self-check twice).
//  - checkImpact / makeVerify / verifyNote: the self-check of a proposal before the owner sees
//    it. The screen wires `verify` to the app's own before→after numbers (coachimpact.js
//    impactOf); a failing proposal goes back to the model once with the problem.
//  - bigDecision / reviewPlan / reviewBody / readReview: a second opinion from another model
//    for big decisions (a buy of about a month of spending or more, investing, debt, moving),
//    only when it is on (meta.ai.secondOpinion, default on with Auto) and the AI budget allows.
//  - confidenceCap / capLine / clampConfidence: how sure an answer can be at most, from the
//    data's known gaps (coachbrain knownGaps), told to the model and applied to its answer.
//  - Memory types and expiry: a note is a fact, a preference or temporary (until a day).
//    Old notes without a type are facts.
//
// The AI never writes data and never does the math: everything here only decides which model
// answers, what it is told and how its answer is labelled.

import { classify, ownWords, hasAdvice } from './coachbrain.js';
import { pace } from './future.js';
import { budgetState, estimateCost } from './coachplus.js';
import { modelsOf, modelInfo, pickAuto, spendIn, openaiLike, AUTO } from './ai.js';
import { addDays, daysBetween } from './dates.js';

const clip = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const safe = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };
const low = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`]/g, '\'');
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : x && typeof x === 'object' ? num(x.value ?? x.amount ?? x.perDay) : null);
const fmt = (bani) => { const v = Math.round(Number(bani) || 0) / 100; return (Number.isInteger(v) ? String(v) : v.toFixed(2)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); };

// ---------- Big decisions ----------

const MOVE = /(?<![\p{L}])(moving (to|abroad|out|house|home|country)|move (to|abroad|out|house|home|country)|relocat|emigrat|ma mut|mutare|mutam|переезд|переех)/u;
const INVEST = /(?<![\p{L}])(invest|portfolio|index fund|etf|stocks?|shares|bonds?|broker|crypto|bitcoin|state securit|valori mobiliare|actiuni|инвест|акци|облигац|брокер|крипт)/u;
const BUY = /(?<![\p{L}])(buy|purchase|afford|cumpar|permit|купить|позвол|покупк)/u;
const MULT = { k: 1e3, mii: 1e3, 'тыс': 1e3, m: 1e6, mln: 1e6, 'млн': 1e6 };

/** The amounts in a question, in whole units ("15 000", "15k", "1.2m"), leaving out years, days and percents. */
export function amountsIn(text) {
  const t = low(text);
  const out = [];
  const re = /(\d{1,3}(?:[  ,]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|mii|тыс|mln|млн|m)?(?![\p{L}\d])\s*(%|months?|years?|days?|weeks?|luni|ani|zile|месяц|лет|год|дн)?/gu;
  for (const m of t.matchAll(re)) {
    if (m[3]) continue;
    const raw = m[1];
    let v = /[  ]|,\d{3}$/.test(raw) && !/[.]/.test(raw) ? Number(raw.replace(/[  ,]/g, '')) : Number(raw.replace(',', '.'));
    if (!Number.isFinite(v)) continue;
    if (!m[2] && /^(19|20)\d\d$/.test(raw)) continue; // a year
    if (m[2]) v *= MULT[m[2]] || 1;
    out.push(v);
  }
  return out;
}

/**
 * Whether a question is a big money decision: { big, kind, why, amount? }. kind: 'moving',
 * 'investing', 'debt' or 'big buy' (a buy of about a month of spending or more: pace() from
 * future.js, the app's own number). Without a state, a buy's size is unknown: not big.
 */
export function bigDecision(state, today, text) {
  const own = ownWords(text) || String(text || '');
  const t = low(own);
  const { type } = classify(own);
  if (MOVE.test(t)) return { big: true, kind: 'moving', why: 'moving home or country' };
  if (type === 'debt') return { big: true, kind: 'debt', why: 'a loan or debt' };
  if (INVEST.test(t)) return { big: true, kind: 'investing', why: 'investing' };
  if (type === 'afford' || BUY.test(t)) {
    const amount = Math.max(0, ...amountsIn(own));
    const month = state ? safe(() => pace(state, today).spent, 0) : 0;
    if (amount > 0 && month > 0 && amount * 100 >= month * 0.9) return { big: true, kind: 'big buy', why: `a buy of about ${Math.max(1, Math.round((amount * 100) / month))} month${Math.round((amount * 100) / month) > 1 ? 's' : ''} of spending`, amount: Math.round(amount * 100) };
  }
  return { big: false, kind: '', why: '' };
}

// ---------- Auto: the first step picks the model ----------

const SMALL = /^(add|log|fix|change|rename|delete|remove|mark|set|move|put|make)\b/i;
const LOOKUP = /^(what|what's|whats|how much|how many|when|which|did i|have i|show|list|is my|was my|where is|cat|cand|ce|сколько|когда|что|какой|покажи)\b/i;
const LOOKUP_TYPES = ['general', 'status', 'howto', 'income', 'fix'];

const byTier = (provider) => modelsOf(provider).slice().sort((a, b) => b.tier - a.tier);
/** The model at a tier: the biggest one not above it (else the smallest there is). */
export function modelAt(provider, tier) {
  const list = byTier(provider);
  return list.find((m) => m.tier <= tier) || list.at(-1) || null;
}
/** The next bigger model of the same provider, or null when this is already the biggest. */
export function biggerModel(provider, model) {
  const me = modelInfo(model);
  if (!me) return null;
  const up = byTier(provider).filter((m) => m.tier > me.tier);
  return up.length ? up.at(-1).id : null;
}

/**
 * Auto's model for a question, without asking any AI: { model, effort, tier, why, kind, big, up }.
 * Big decisions and plans → the top (Fable for a big plan, else Opus); long reviews → Opus; look-ups
 * and small edits → Haiku; the rest → Sonnet. `up` is the one escalation step (null at the top).
 */
export function routeModel(provider, text, { state = null, today = '', history = [] } = {}) {
  const list = byTier(provider);
  if (!list.length) return { model: '', effort: 'high', tier: 0, why: '', kind: 'general', big: false, up: null };
  const own = (ownWords(text) || String(text || '')).trim();
  const { type } = classify(own);
  const autoTier = modelInfo(pickAuto(provider, own).model)?.tier || 2;
  const big = bigDecision(state, today, own);
  let tier;
  let why;
  if (autoTier >= 4) { tier = 4; why = big.big ? `a big decision (${big.why}) with a plan` : 'a big plan or a deep review'; }
  else if (big.big) { tier = 3; why = `a big decision (${big.why})`; }
  else if (autoTier >= 3 && own.length > 120) { tier = 3; why = 'a long review'; }
  else if (SMALL.test(own) && own.length <= 80 && !/\?/.test(own)) { tier = 1; why = 'a small change'; }
  else if (own.length <= 25 && history.length) { tier = 2; why = 'a follow-up'; }
  else if (LOOKUP.test(own) && own.length <= 90 && LOOKUP_TYPES.includes(type) && !/\b(why|should|plan|advice|review)\b/i.test(own)) { tier = 1; why = 'a simple look-up'; }
  else { tier = 2; why = 'a normal question'; }
  const m = modelAt(provider, tier);
  return { model: m.id, effort: m.effort, tier: m.tier, why, kind: type, big: big.big, up: biggerModel(provider, m.id) };
}

// ---------- The self-check of a proposal ----------

export const GOAL_DELAY_MONTHS = 2;
const monthsLate = (a, b) => {
  if (!isDay(a) && !/^\d{4}-\d{2}/.test(a || '')) return 0;
  if (!isDay(b) && !/^\d{4}-\d{2}/.test(b || '')) return 0;
  const [ya, ma] = String(a).split('-').map(Number);
  const [yb, mb] = String(b).split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
};
const lowestOf = (x) => num(x?.lowest ?? x?.lowestPoint ?? x?.low);
const safeOf = (x) => num(x?.safe ?? x?.safeToday ?? x?.safeToSpend);
const goalsOf = (x) => (Array.isArray(x?.goals) ? x.goals : x?.goal ? [{ name: x.goal.name, date: x.goal.done ? '' : x.goal.key, done: x.goal.done ? x.goal.key : '' }] : []); // coachimpact.snapshot has one `goal` {name, key, done}
const goalDate = (g) => g?.date || g?.eta || g?.done || g?.reach || '';

/**
 * The default check of one proposal from its before→after numbers (the impact the app worked
 * out, e.g. coachimpact.js impactOf). Understands { before, after } each with
 * lowest (the forecast's lowest point, bani), safe (Safe to spend today, bani) and
 * goals [{ id, name, date, target? }]. Fails when: the lowest point goes below zero (and was not
 * already), Safe to spend drops to 0, or a goal ends up more than `goalDelay` months later than
 * before, or later than the date the owner asked for (`asked.goalBy`, or the goal's own target).
 * → { ok, problem }
 */
export function checkImpact(impact, { goalDelay = GOAL_DELAY_MONTHS, asked = {} } = {}) {
  if (!impact || typeof impact !== 'object') return { ok: true, problem: '' };
  const before = impact.before || {};
  const after = impact.after || impact;
  const lb = lowestOf(before);
  const la = lowestOf(after);
  if (la != null && la < 0 && !(lb != null && lb < 0)) return { ok: false, problem: `take your money below zero (lowest point ${fmt(la)}${after.lowestDate || after.lowest?.date ? ` on ${after.lowestDate || after.lowest.date}` : ''})` };
  if (la != null && lb != null && lb < 0 && la < lb) return { ok: false, problem: `push the lowest point further below zero (${fmt(lb)} → ${fmt(la)})` };
  const sb = safeOf(before);
  const sa = safeOf(after);
  if (sa != null && sa <= 0 && !(sb != null && sb <= 0)) return { ok: false, problem: 'drop Safe to spend today to 0' };
  const bGoals = goalsOf(before);
  for (const g of goalsOf(after)) {
    const was = bGoals.find((x) => (g.id && x.id === g.id) || (!g.id && x.name === g.name));
    const by = asked.goalBy && (!asked.goal || asked.goal === g.id || asked.goal === g.name) ? asked.goalBy : g.target;
    if (by && goalDate(g) && monthsLate(by, goalDate(g)) > 0) return { ok: false, problem: `reach "${clip(g.name || g.id, 40)}" in ${String(goalDate(g)).slice(0, 7)}, later than asked (${String(by).slice(0, 7)})` };
    if (was && goalDate(was) && goalDate(g) && monthsLate(goalDate(was), goalDate(g)) > goalDelay) return { ok: false, problem: `delay "${clip(g.name || g.id, 40)}" by ${monthsLate(goalDate(was), goalDate(g))} months (${String(goalDate(was)).slice(0, 7)} → ${String(goalDate(g)).slice(0, 7)})` };
    if (was && goalDate(was) && !goalDate(g)) return { ok: false, problem: `stop "${clip(g.name || g.id, 40)}" from being reached at all` };
  }
  return { ok: true, problem: '' };
}

/**
 * A `verify` for runTurn: works out the impact with the app's own function and checks it.
 * impactFn(state, proposal, today, applyFn) is coachimpact.js impactOf (the screen passes it).
 * Never throws: a proposal the app can't measure passes.
 */
export function makeVerify(state, today, impactFn, applyFn, opts = {}) {
  return (item) => {
    const impact = safe(() => impactFn(state, item?.proposal, today, applyFn), null);
    return impact ? checkImpact(impact, opts) : { ok: true, problem: '' };
  };
}

/** What the model hears when its proposal fails the check (first time: fix it; later: explain). */
export function verifyNote(title, problem, first = true) {
  const what = `The app checked your proposal "${clip(title, 80)}": it would ${clip(problem, 200)}.`;
  return first
    ? `${what} Fix it (propose a corrected version) or explain to the owner why it is still right.`
    : `${what} Don't propose it again: tell the owner plainly what the risk is.`;
}

// ---------- A second opinion for big decisions ----------

/** Whether the second opinion is on: meta.ai.secondOpinion, else on with Auto; off at 80% of the AI budget. */
export function secondOpinionOn(prefs = {}, { spent = 0, budget = 0 } = {}) {
  const want = typeof prefs?.secondOpinion === 'boolean' ? prefs.secondOpinion : prefs?.model === AUTO;
  if (!want) return false;
  return !budgetState(spent, budget).warn;
}

/**
 * Who gives the second opinion: another provider you have a key for (`alt`: [{ provider, model }]),
 * else a different tier of the same one (big model answered → one tier lower but not the smallest;
 * a smaller one answered → the next bigger). { provider, model } or null.
 */
export function pickReviewer(provider, model, { alt = [] } = {}) {
  const other = (Array.isArray(alt) ? alt : []).find((a) => a && a.provider && a.provider !== provider && a.model);
  if (other) return { provider: other.provider, model: other.model };
  const list = byTier(provider);
  if (list.length < 2) return null;
  const tier = modelInfo(model)?.tier || 2;
  const below = list.filter((m) => m.tier < tier && m.tier >= 2);
  const above = list.filter((m) => m.tier > tier).reverse();
  const pick = tier >= 3 ? below[0] || above[0] : above[0] || below[0];
  return pick ? { provider, model: pick.id } : null;
}

/**
 * The second opinion to ask for this answer, or null: on (secondOpinionOn), a reviewer exists, and
 * one review would not push this month's AI spending over the budget.
 * state.meta.ai: { model, secondOpinion, budget }. `month` is 'YYYY-MM'.
 */
export function reviewPlan(state, provider, model, { month = '', alt = [] } = {}) {
  const p = state?.meta?.ai || {};
  const spent = spendIn(state, month).usd || 0;
  const budget = Number(p.budget) || 0;
  if (!secondOpinionOn(p, { spent, budget })) return null;
  const rv = pickReviewer(provider, model, { alt });
  if (!rv) return null;
  const est = modelInfo(rv.model) ? estimateCost(rv.model, { context: 3000, history: 0, steps: 1, out: 300 }) : 0;
  if (budget > 0 && spent + est > budget) return null;
  return { ...rv, est };
}

const REVIEW_SYSTEM = 'You double-check another money coach\'s answer to a BIG decision for its owner. Use only the data and the answer below; never invent numbers or do new arithmetic. Look for: advice that spends the safety or business money, ignores a bill or the lowest point, a wrong figure, or a risk left out. Reply in at most 60 words. First line exactly "VERDICT: OK" or "VERDICT: WARN". Then one or two plain sentences: the problem (WARN) or why it holds (OK).';

/** The request for the review (no tools, short), in the reviewer's provider's shape. */
export function reviewBody(provider, model, { brief = '', question = '', answer = '', proposals = [] } = {}) {
  const props = proposals.length ? `\n\nProposed changes:\n${proposals.map((p) => `- ${clip(p.title, 120)}`).join('\n')}` : '';
  const user = `The owner's data:\n${String(brief).slice(0, 12000)}\n\nTheir question:\n${clip(question, 1500)}\n\nThe coach's answer:\n${String(answer).slice(0, 4000)}${props}`;
  if (provider === 'gemini') return { systemInstruction: { parts: [{ text: REVIEW_SYSTEM }] }, contents: [{ role: 'user', parts: [{ text: user }] }] };
  if (provider === 'openai') return { model, instructions: REVIEW_SYSTEM, input: user, max_output_tokens: 3000, store: false };
  if (openaiLike(provider)) return { model, messages: [{ role: 'system', content: REVIEW_SYSTEM }, { role: 'user', content: user }], ...(provider === 'openrouter' ? { max_tokens: 800, usage: { include: true } } : {}) };
  return { model, max_tokens: 800, system: REVIEW_SYSTEM, messages: [{ role: 'user', content: [{ type: 'text', text: user }] }] };
}

/** The reviewer's words → { ok, note } ("Reviewed ✓" or a warning), or null when it gave no verdict. */
export function readReview(text) {
  const s = String(text || '');
  const m = s.match(/VERDICT:\s*\**\s*(OK|WARN)\b/i);
  if (!m) return null;
  const note = clip(s.replace(m[0], '').replace(/^[\s*:.—–-]+/, ''), 280);
  return { ok: m[1].toUpperCase() === 'OK', note };
}

/** Whether runTurn asks for the second opinion on this answer. */
export function wantsReview(state, today, question, answer) {
  const d = bigDecision(state, today, question);
  return d.big && hasAdvice(answer) ? d : null;
}

// ---------- How sure an answer can be ----------

const RANK = { guess: 0, fairly: 1, sure: 2 };
const CAP_GAPS = {
  'short-history': 'less than 3 months of records',
  'no-income-rule': 'no regular income is set up',
  'balances-stale': 'balances not compared with the bank for 30+ days',
  'no-rate': 'an exchange rate is missing',
  'to-check': 'some records still need a check',
  arrived: 'some records still need a check',
};

/**
 * The most an answer can be sure of, from the data's known gaps (coachbrain knownGaps):
 * { max: 'sure' | 'fairly' | 'guess', why, ids }. No gaps → sure; under one full month of
 * records or 3+ gaps → guessing; otherwise fairly sure.
 */
export function confidenceCap(gaps = []) {
  const hit = (Array.isArray(gaps) ? gaps : []).filter((g) => CAP_GAPS[g?.id]);
  if (!hit.length) return { max: 'sure', why: '', ids: [] };
  const reasons = [...new Set(hit.map((g) => CAP_GAPS[g.id]))];
  const short = hit.find((g) => g.id === 'short-history');
  const veryShort = short && /\bOnly [01] full month/.test(short.text || '');
  const max = veryShort || reasons.length >= 3 ? 'guess' : 'fairly';
  return { max, why: reasons.slice(0, 3).join(', '), ids: hit.map((g) => g.id) };
}

/** The line added to the coach's context ('' when it may be sure). */
export function capLine(cap) {
  if (!cap || cap.max === 'sure') return '';
  const word = cap.max === 'guess' ? 'low ("Confidence: guessing")' : 'medium ("Confidence: fairly sure" at most)';
  return `(The app: max confidence for answers about these numbers: ${word}, because ${cap.why}. Say so in the confidence line's few words.)`;
}

/** The answer's confidence, lowered to the cap; `cap` holds the reason, `capped` when it was lowered. */
export function clampConfidence(conf, cap) {
  if (!conf || !cap || cap.max === 'sure') return conf;
  if (RANK[conf.level] > RANK[cap.max]) return { ...conf, level: cap.max, capped: true, cap: cap.why };
  return { ...conf, cap: cap.why };
}

// ---------- Memory: facts, preferences and temporary notes ----------

export const NOTE_TYPES = ['fact', 'preference', 'temporary'];
export const TEMP_DAYS = 30; // a temporary note without an end day lasts this long
/** A note's type (old notes without one are facts). */
export const noteType = (x) => (NOTE_TYPES.includes(x?.type) ? x.type : 'fact');
/** Whether a note still counts today (a temporary one past its day does not). */
export const noteLive = (x, today) => !(noteType(x) === 'temporary' && isDay(x?.until) && today && x.until < today);

/**
 * The type and end day for a new note from what the AI or the owner gave: { ok, type, until } or
 * { ok: false, error }. An end day makes it temporary; a temporary note without one lasts TEMP_DAYS.
 */
export function noteMeta(input = {}, today = '') {
  let type = NOTE_TYPES.includes(input?.type) ? input.type : 'fact';
  let until = '';
  if (input?.until != null && input.until !== '') {
    if (!isDay(input.until)) return { ok: false, error: 'until must be a day, YYYY-MM-DD' };
    if (today && input.until < today) return { ok: false, error: 'until is already past' };
    until = input.until;
    type = 'temporary';
  }
  if (type === 'temporary' && !until && today) until = addDays(today, TEMP_DAYS);
  return { ok: true, type, until };
}

/** Today's notes by type: { fact, preference, temporary } (expired temporary notes left out). */
export function notesByType(notes = [], today = '') {
  const out = { fact: [], preference: [], temporary: [] };
  for (const x of Array.isArray(notes) ? notes : []) if (noteLive(x, today)) out[noteType(x)].push(x);
  out.temporary.sort((a, b) => String(a.until || '9').localeCompare(String(b.until || '9')));
  return out;
}

/** Temporary notes that end within `days` (today included), soonest first, each with daysLeft. */
export function notesExpiring(notes = [], today, days = 7) {
  return (Array.isArray(notes) ? notes : [])
    .filter((x) => noteType(x) === 'temporary' && isDay(x.until) && x.until >= today && x.until <= addDays(today, days))
    .map((x) => ({ ...x, daysLeft: daysBetween(today, x.until) }))
    .sort((a, b) => a.until.localeCompare(b.until));
}

// ---------- If one AI fails, the next answers ----------
const AI_ORDER = ['claude', 'openai', 'gemini', 'openrouter', 'other'];

/**
 * Why an AI could not answer, when another AI could: 'key' (no key, or a refused one), 'credit'
 * (no credit or quota left), 'busy' (too many requests) or 'down' (the company's outage, no
 * connection). Null for anything else (a question the AI refused, a request that was wrong).
 */
export function failKind(err) {
  const status = Number(err?.status) || 0;
  const msg = String(err?.message || err || '').toLowerCase();
  if (/credit|billing|quota|insufficient|payment|balance is too low/.test(msg) || status === 402) return 'credit';
  if (status === 401 || status === 403 || /api key|invalid x-api-key|unauthorized|authentication/.test(msg)) return 'key';
  if (status === 429 || /rate limit|too many requests/.test(msg)) return 'busy';
  if (status >= 500 || status === 529 || /overloaded|no connection|failed to fetch|network|timed? ?out|not reachable/.test(msg)) return 'down';
  return null;
}

/** The AI to try after `failed`: your second choice when it has a key, else the first other one with a key. */
export function nextProvider(failed, hasKey, { second = '', tried = [] } = {}) {
  const skip = new Set([failed, ...tried]);
  if (second && !skip.has(second) && hasKey(second)) return second;
  return AI_ORDER.find((id) => !skip.has(id) && hasKey(id)) || null;
}

const FAIL_WORDS = { key: 'its key was refused', credit: 'it has no credit left', busy: 'it is taking too many requests right now', down: 'it is not reachable right now' };
/** "Claude could not answer (it has no credit left), so GPT answered." */
export const fellWords = (fromName, kind, toName) => `${fromName} could not answer (${FAIL_WORDS[kind] || 'it failed'}), so ${toName} answered.`;

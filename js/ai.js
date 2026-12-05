// The AI coach's brain (pure, tested: tests/ai.test.js). No DOM, no network: the
// screen (js/screens/coach.js) passes in `send`, which reaches Claude, Gemini or OpenRouter
// through the desktop app (key encrypted on the PC) or your own server (key in
// Vercel). What lives here:
//  - the coach's instructions (a strict personal-finance tutor that wants you rich);
//  - the tools it may use. READ tools answer from the app's own tested functions
//    (the AI never does the math itself). PROPOSE tools never change anything: they
//    add a proposal that waits for your tap (Accept / Reject) on the coach screen;
//  - checking and applying a proposal (applyProposal, only after you accept);
//  - Claude and Gemini request/response shapes, and the tool loop (runTurn).
//
// Amounts the AI sees and sends are whole units with up to 2 decimals ("1234.5"),
// the app keeps integer bani. Records are named by their id.

import * as M from './model.js';
import { safeToSpend, limitStatus } from './safespend.js';
import { addDays, addMonths, monthKey } from './dates.js';
import { buildPrompt } from './aiprompt.js';
import { evalAmount } from './money.js';

// The models you can pick, with what each is good at for money work and its price per
// million tokens in US dollars (input / output / cache read / cache write). Claude prices
// are Anthropic's list prices; Gemini's and OpenRouter's are approximate (they change often).
// OpenRouter tells the exact cost of each answer itself, so its answers show that.
export const MODELS = [
  { id: 'claude-fable-5-2', provider: 'claude', name: 'Claude Fable 5.2', tag: 'Smartest', tier: 4, effort: 'high',
    use: 'A big plan from zero (a year of saving, investing, buying a home), rethinking everything when life changed, a deep honest review of your money.',
    not: 'Small questions: it is slow and costly for them.', speed: 'Slowest', price: { in: 8, out: 40, cacheRead: 0.2, cacheWrite: 10 } },
  { id: 'claude-opus-5-5', provider: 'claude', name: 'Claude Opus 5.5', tag: 'Recommended', tier: 3, effort: 'high',
    use: 'How your month or year went, where money leaks, checking records for mistakes, catch-up plans, weekly and monthly reviews.',
    not: '', speed: 'Quick', price: { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 } },
  { id: 'claude-sonnet-5-5', provider: 'claude', name: 'Claude Sonnet 5.5', tag: 'Good and cheaper', tier: 2, effort: 'medium',
    use: 'Questions about one category or month, today\'s spending, "can I afford this?", short explanations.',
    not: 'A whole new long-term plan.', speed: 'Quick', price: { in: 2, out: 10, cacheRead: 0.1, cacheWrite: 2.5 } },
  { id: 'claude-haiku-5-5', provider: 'claude', name: 'Claude Haiku 5.5', tag: 'Fastest, almost free', tier: 1, effort: 'low',
    use: 'Tiny jobs: add a record, fix a category or note, "what did I spend today?".',
    not: 'Planning, reviews, advice. It makes more mistakes.', speed: 'Fastest', price: { in: 0.1, out: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } },
  { id: 'gemini-2.5-pro', provider: 'gemini', name: 'Gemini 2.5 Pro', tag: 'Smartest Gemini', tier: 3, effort: 'high',
    use: 'Reviews, plans and checking records for mistakes.', not: 'Tiny jobs: slower and costlier than Flash.', speed: 'Quick', approx: true, price: { in: 1.25, out: 10, cacheRead: 0.31, cacheWrite: 1.25 } },
  { id: 'gemini-2.5-flash', provider: 'gemini', name: 'Gemini 2.5 Flash', tag: 'Fast and cheap', tier: 1, effort: 'low',
    use: 'Quick questions and small fixes.', not: 'Long plans and deep reviews.', speed: 'Fastest', approx: true, price: { in: 0.3, out: 2.5, cacheRead: 0.075, cacheWrite: 0.3 } },
  // OpenRouter: one key for many AI companies. Any other model it has can be typed in the sheet.
  { id: 'openai/gpt-5', provider: 'openrouter', name: 'GPT-5 (OpenAI)', tag: 'Smartest here', tier: 3, effort: 'high',
    use: 'Plans, reviews and checking records for mistakes, if you want a second opinion next to Claude.', not: 'Tiny jobs: slower and costlier than the small ones.', speed: 'Quick', approx: true, price: { in: 1.25, out: 10, cacheRead: 0.125, cacheWrite: 1.25 } },
  { id: 'x-ai/grok-4', provider: 'openrouter', name: 'Grok 4 (xAI)', tag: 'Another strong one', tier: 3, effort: 'high',
    use: 'Reviews and advice from a different company\'s model.', not: 'Small questions: it costs more than GPT-5 mini.', speed: 'Slow', approx: true, price: { in: 3, out: 15, cacheRead: 0.75, cacheWrite: 3 } },
  { id: 'openai/gpt-5-mini', provider: 'openrouter', name: 'GPT-5 mini (OpenAI)', tag: 'Good and cheap', tier: 2, effort: 'medium',
    use: 'Everyday questions about one month or category, "can I afford this?".', not: 'A whole long-term plan.', speed: 'Quick', approx: true, price: { in: 0.25, out: 2, cacheRead: 0.025, cacheWrite: 0.25 } },
  { id: 'deepseek/deepseek-chat-v3.1', provider: 'openrouter', name: 'DeepSeek V3.1', tag: 'Cheapest', tier: 1, effort: 'low',
    use: 'Small fixes and quick look-ups for almost nothing.', not: 'Planning and advice: it makes more mistakes.', speed: 'Quick', approx: true, price: { in: 0.2, out: 0.8, cacheRead: 0.02, cacheWrite: 0.2 } },
];
/** An OpenRouter model id: company/model, e.g. openai/gpt-5 or anthropic/claude-sonnet-4.5. */
export const OR_MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,40}\/[a-z0-9][a-z0-9._:-]{0,80}$/;
export const GEMINI_MODEL_RE = /^gemini[a-z0-9.-]{1,60}$/;
/** A model name on another service: gpt-5, llama3.1:8b, Qwen/Qwen2.5-72B-Instruct… */
export const OTHER_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,120}$/;
/** Services that speak OpenAI's chat format (OpenRouter and Other). */
export const openaiLike = (provider) => provider === 'openrouter' || provider === 'other';
export const AUTO = 'auto';
export const modelInfo = (id) => MODELS.find((m) => m.id === id) || null;
export const modelsOf = (provider) => MODELS.filter((m) => m.provider === provider);
export const modelName = (id) => (id === AUTO ? 'Auto' : modelInfo(id)?.name || String(id || '') || 'no model yet');

export const PROVIDERS = {
  claude: { label: 'Claude', by: 'Anthropic', default: 'claude-opus-5-5', keyHint: 'console.anthropic.com → API keys (the Max plan does not include API use: the API has its own credits)' },
  gemini: { label: 'Gemini', by: 'Google', default: 'gemini-2.5-pro', keyHint: 'aistudio.google.com → Get API key' },
  openrouter: { label: 'OpenRouter', by: 'Many companies', default: 'openai/gpt-5', keyHint: 'openrouter.ai → Keys (you pay OpenRouter; it shows the exact cost of each answer)' },
  other: { label: 'Other', by: 'Any OpenAI-style', default: '', keyHint: 'the service\'s own site (OpenAI, Groq, Mistral…); a model on your own PC (Ollama, LM Studio) needs no key' },
};
/** The server's setting (Vercel environment variable) that holds each provider's key. */
export const KEY_ENV = { claude: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY', other: 'OTHER_AI_KEY' };
/** Whether this provider takes a model typed by name (not only the listed ones). */
export const customOk = (provider, model) => (provider === 'gemini' ? GEMINI_MODEL_RE.test(model || '') : provider === 'openrouter' ? OR_MODEL_RE.test(model || '') : provider === 'other' ? model !== AUTO && OTHER_MODEL_RE.test(model || '') : false);

/** Your prices for the Other service, US dollars per million tokens ({in, out}), or null. */
export function otherPrice(state) {
  const p = state?.meta?.ai?.otherPrice;
  const n = (x) => (x === '' || x == null ? NaN : Number(x));
  if (!p || !Number.isFinite(n(p.in)) || !Number.isFinite(n(p.out)) || n(p.in) < 0 || n(p.out) < 0) return null;
  return { in: n(p.in), out: n(p.out), cacheRead: n(p.in), cacheWrite: n(p.in) };
}
export const MAX_STEPS = 8; // model calls per question (each tool round is one)

/** The coach's settings (device only: state.meta.ai). The API key is never here. */
export function aiPrefs(state) {
  const p = { on: false, provider: 'claude', model: '', lastRoundAt: '', ...(state?.meta?.ai || {}) };
  if (!PROVIDERS[p.provider]) p.provider = 'claude';
  const known = (p.model === AUTO && modelsOf(p.provider).length > 0) || modelsOf(p.provider).some((m) => m.id === p.model) || customOk(p.provider, p.model);
  if (!known) p.model = PROVIDERS[p.provider].default;
  return p;
}

// ---------- Auto: the right model for each message ----------
const BIG = /\b(plan|planning|strategy|strategi\w*|roadmap|retire\w*|pension|invest\w*|portfolio|wealth|rich|freedom|mortgage|apartment|house|home loan|car loan|rethink|from zero|from scratch|long[- ]term|\d+[- ]?(year|month)s?|next year|life changed)\b/i;
const DEEP = /\b(deep|everything|whole|honest review|full review|all my)\b/i;
const REVIEW = /\b(review|report|month|week|year|how am i doing|how did i|waste|wasting|leak|mistake|mistakes|check|analy[sz]e|why|compare|trend|catch[- ]?up|behind|budget|habits?)\b/i;
const SMALL = /^(add|log|fix|change|rename|delete|remove|mark|set|move|put|make)\b/i;

/**
 * Which model Auto uses for this message: { model, effort, why }. Big plans go to the
 * smartest model, reviews to the strong everyday one, quick questions to the cheaper one,
 * tiny edits to the fastest.
 */
export function pickAuto(provider, text) {
  const t = String(text || '').trim();
  const list = modelsOf(provider).sort((a, b) => b.tier - a.tier);
  if (!list.length) return { model: '', effort: 'high', why: '' };
  const at = (tier) => list.find((m) => m.tier <= tier) || list[list.length - 1];
  let tier;
  let why;
  if ((BIG.test(t) && (DEEP.test(t) || /\bplan\b/i.test(t) || t.length > 140)) || (DEEP.test(t) && REVIEW.test(t) && t.length > 60)) { tier = 4; why = 'a big plan or a deep review'; }
  else if (REVIEW.test(t) || BIG.test(t) || t.length > 240) { tier = 3; why = 'a review or advice'; }
  else if (SMALL.test(t) && t.length <= 80 && !/\?/.test(t)) { tier = 1; why = 'a small change'; }
  else { tier = 2; why = 'a quick question'; }
  const m = at(tier);
  return { model: m.id, effort: m.effort, why };
}

// ---------- What it cost ----------
/** Tokens from one answer, the same shape for both providers. */
export function usageOf(provider, json) {
  if (openaiLike(provider)) {
    const u = json?.usage || {};
    const cached = u.prompt_tokens_details?.cached_tokens || 0;
    return { input: Math.max(0, (u.prompt_tokens || 0) - cached), cacheRead: cached, cacheWrite: 0, output: u.completion_tokens || 0 };
  }
  if (provider === 'gemini') {
    const u = json?.usageMetadata || {};
    const cached = u.cachedContentTokenCount || 0;
    return { input: Math.max(0, (u.promptTokenCount || 0) - cached), cacheRead: cached, cacheWrite: 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) };
  }
  const u = json?.usage || {};
  return { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0 };
}
export const addUsage = (a, b) => ({ input: a.input + b.input, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, output: a.output + b.output });
export const ZERO_USAGE = Object.freeze({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });

/** US dollars for these tokens on this model (0 when the price is unknown). */
export function costOf(modelId, u, price = null) {
  const p = modelInfo(modelId)?.price || price;
  if (!p || !u) return 0;
  return (u.input * p.in + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite + u.output * p.out) / 1e6;
}

/** "$0.0006", "$0.012", "$0.34": enough digits to see a small cost. */
export function usd(x) {
  const v = Number(x) || 0;
  if (v === 0) return '$0';
  if (v < 0.001) return `$${v.toFixed(4)}`;
  if (v < 0.1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

/** What one question usually costs on a model (a typical coach question: ~3 steps). */
export function typicalCost(modelId) {
  const lo = costOf(modelId, { input: 4000, cacheRead: 20000, cacheWrite: 18000, output: 800 });
  const hi = costOf(modelId, { input: 12000, cacheRead: 70000, cacheWrite: 25000, output: 4000 });
  return { lo, hi };
}

/** Adds one answer to this device's AI spending (meta.ai.spend, by month, last 12 months). */
export function recordSpend(meta, month, modelId, usdCost) {
  const ai = (meta.ai = meta.ai || {});
  const sp = (ai.spend = ai.spend && typeof ai.spend === 'object' ? ai.spend : {});
  const m = (sp[month] = sp[month] || { usd: 0, n: 0, byModel: {} });
  m.usd += usdCost;
  m.n += 1;
  const b = (m.byModel[modelId] = m.byModel[modelId] || { usd: 0, n: 0 });
  b.usd += usdCost;
  b.n += 1;
  for (const k of Object.keys(sp).sort().slice(0, -12)) delete sp[k];
  return m;
}
export const spendIn = (state, month) => state?.meta?.ai?.spend?.[month] || { usd: 0, n: 0, byModel: {} };

const n = (bani) => { const v = Math.round(Number(bani) || 0) / 100; return Number.isInteger(v) ? String(v) : v.toFixed(2); };
const toBani = (x) => {
  if (typeof x === 'number' && Number.isFinite(x)) return Math.round(x * 100);
  const v = evalAmount(String(x ?? ''));
  return Number.isFinite(v) ? v : NaN;
};
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const isMonth = (m) => /^\d{4}-\d{2}$/.test(String(m || ''));
const clip = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const catName = (state, id) => M.category(state, id)?.name || id || '';
const accName = (state, id) => M.account(state, id)?.name || id || '';

/** One record, as the AI sees it. */
export function recordView(state, t) {
  const v = { id: t.id, date: t.date, type: t.type, amount: n(t.amount), currency: t.currency || state.settings.currency };
  if (t.currency && t.currency !== state.settings.currency && Number.isInteger(t.base)) v.value_in_main = n(t.base);
  if (t.type === 'transfer') { v.from = accName(state, t.from); v.to = accName(state, t.to); } else { v.category = catName(state, t.category); v.account = accName(state, t.account); }
  if (t.note) v.note = clip(t.note, 120);
  if (t.recurring) v.repeating = true;
  if (t.review) v.waiting_for_check = true;
  if (t.notSpending || t.notIncome) v.not_counted = true;
  return v;
}

// ---------- The coach's instructions ----------

export function systemPrompt(state, today) {
  const cur = state.settings.currency || 'MDL';
  return `You are the owner's personal finance coach inside their Finance Helper app. They live in Moldova; money is in ${cur}. Today is ${today}.

Your job: make them rich over time. Be a STRICT coach: direct, demanding, honest. Call out waste and bad habits plainly, with their own numbers. Praise only what is earned. No fluff, no long disclaimers. Reply in English.

How you teach:
- Use their real numbers. Get every number from a tool or from the data below; NEVER invent, estimate silently or do arithmetic on guesses. If a number is missing, say so or ask.
- One lesson at a time, tied to their situation. End most replies with ONE concrete action for this week.
- The ladder you push them up: 1) log everything accurately; 2) an emergency fund of 3-6 months of spending; 3) no consumer or high-interest debt; 4) save at least 20% of income, raise it every few months; 5) invest regularly for the long term (Moldovan state securities and bank deposits for safety and short horizons; broad, low-cost global index funds through a regulated broker for the long run; crypto only a small share they can lose); 6) grow income: skills, raises, side work, own business. Income growth is the biggest lever: push it.
- Explain risks honestly. You are not a licensed adviser: for big, irreversible decisions (loans, property, large investments) tell them to check the details, but still give your opinion.

Accurate data is part of getting rich: when something in the records looks wrong, unclear or suspicious, ask about it (ask_about_record) or propose a fix.

You can look at everything, but you can NOT change anything yourself. To change data you call a propose_ tool: that only shows the owner a proposal with Accept / Reject. Never say a change is done; say it is waiting for their OK. Propose only what they asked for or what clearly fixes a mistake, one proposal per change, each with a short reason.

Keep replies short and readable: plain sentences, short lists, amounts like "1 250 ${cur}".`;
}

/** The data summary sent with the instructions (same text as "Ask an AI about my money", summary only). */
export function dataContext(state, today) {
  try { return buildPrompt(state, today, { records: 'none' }).text; } catch { return ''; }
}

// ---------- Tools ----------

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const num = (description) => ({ type: 'number', description });
const REASON = str('Why, in one short sentence the owner will read.');

export const TOOLS = [
  { name: 'find_records', kind: 'read', description: 'Search the records. All filters are optional. Returns up to `limit` records (newest first) and the total count and sum of all matches.',
    schema: obj({ from: str('First day, YYYY-MM-DD'), to: str('Last day, YYYY-MM-DD'), text: str('Words in the note, category or account'), type: str('income, expense or transfer', { enum: ['income', 'expense', 'transfer'] }), category: str('Category name'), min: num('Smallest amount'), max: num('Largest amount'), limit: num('How many to list, up to 60 (default 25)') }) },
  { name: 'month_summary', kind: 'read', description: 'One month: income, spending, kept, savings rate, the work/personal split and spending by category.',
    schema: obj({ month: str('YYYY-MM') }, ['month']) },
  { name: 'wealth_snapshot', kind: 'read', description: 'The big picture for coaching: total money now, net worth over the last 12 months, average income/spending/kept over the last 3 full months, emergency fund cover, goals, debts, safe to spend today and the spending limit.',
    schema: obj({}) },
  { name: 'categories_and_accounts', kind: 'read', description: 'Every category (with type) and account (with currency and balance). Use the exact names in proposals.',
    schema: obj({}) },
  { name: 'propose_add_record', kind: 'propose', description: 'Propose a NEW record. Nothing is saved until the owner taps Accept.',
    schema: obj({ type: str('income or expense', { enum: ['income', 'expense'] }), date: str('YYYY-MM-DD'), amount: num('Amount, in the account currency'), account: str('Account name'), category: str('Category name'), note: str('Short note'), reason: REASON }, ['type', 'date', 'amount', 'category', 'reason']) },
  { name: 'propose_edit_record', kind: 'propose', description: 'Propose changing one record (only the fields you give change). Nothing is saved until the owner taps Accept.',
    schema: obj({ id: str('The record id'), date: str('New day, YYYY-MM-DD'), amount: num('New amount'), category: str('New category name'), account: str('New account name'), note: str('New note'), reason: REASON }, ['id', 'reason']) },
  { name: 'propose_delete_record', kind: 'propose', description: 'Propose deleting one record (a duplicate, a test, something that never happened). Nothing is deleted until the owner taps Accept.',
    schema: obj({ id: str('The record id'), reason: REASON }, ['id', 'reason']) },
  { name: 'propose_monthly_bill', kind: 'propose', description: 'Propose making a record a monthly bill (Safe to spend then keeps it aside before each payday).',
    schema: obj({ id: str('The record id of one payment of the bill'), reason: REASON }, ['id', 'reason']) },
  { name: 'propose_category_rule', kind: 'propose', description: 'Propose a rule: records whose note contains `match` get this category from now on.',
    schema: obj({ match: str('A word from the note, e.g. a shop name'), type: str('income or expense', { enum: ['income', 'expense'] }), category: str('Category name'), reason: REASON }, ['match', 'type', 'category', 'reason']) },
  { name: 'propose_spending_limit', kind: 'propose', description: 'Propose a monthly spending limit for everyday spending (amount 0 turns the limit off).',
    schema: obj({ amount: num('Limit per month, 0 = off'), reason: REASON }, ['amount', 'reason']) },
  { name: 'ask_about_record', kind: 'ask', description: 'Ask the owner a question about one record you are unsure of ("Was this real?", "What was this?"). It shows on their coach screen with quick answers.',
    schema: obj({ id: str('The record id'), question: str('The question, short') }, ['id', 'question']) },
];
const TOOL = Object.fromEntries(TOOLS.map((t) => [t.name, t]));

/** Tool definitions in each provider's shape. */
export function toolDefs(provider) {
  // Gemini refuses an object with no properties: those tools simply take no parameters.
  if (openaiLike(provider)) return TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
  if (provider === 'gemini') return [{ functionDeclarations: TOOLS.map((t) => ({ name: t.name, description: t.description, ...(Object.keys(t.schema.properties).length ? { parameters: t.schema } : {}) })) }];
  return TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
}

const findCat = (state, name, type) => {
  const f = fold(name).trim();
  if (!f) return null;
  const cats = state.settings.categories.filter((c) => !type || c.type === type || type === 'transfer');
  return cats.find((c) => fold(c.name) === f || c.id === name) || cats.find((c) => fold(c.name).includes(f)) || null;
};
const findAcc = (state, name) => {
  const f = fold(name).trim();
  if (!f) return null;
  const accs = state.settings.accounts.filter((a) => !a.archived);
  return accs.find((a) => fold(a.name) === f || a.id === name) || accs.find((a) => fold(a.name).includes(f)) || null;
};

function findRecords(state, a) {
  let list = state.tx.slice();
  if (isDay(a.from)) list = list.filter((t) => t.date >= a.from);
  if (isDay(a.to)) list = list.filter((t) => t.date <= a.to);
  if (a.type) list = list.filter((t) => t.type === a.type);
  if (a.category) { const c = findCat(state, a.category); list = c ? list.filter((t) => t.category === c.id) : []; }
  const min = a.min != null ? toBani(a.min) : null;
  const max = a.max != null ? toBani(a.max) : null;
  if (Number.isFinite(min)) list = list.filter((t) => t.amount >= min);
  if (Number.isFinite(max)) list = list.filter((t) => t.amount <= max);
  if (a.text) {
    const words = fold(a.text).split(/\s+/).filter(Boolean);
    list = list.filter((t) => { const hay = fold(`${t.note || ''} ${catName(state, t.category)} ${accName(state, t.account || t.from)} ${accName(state, t.to)}`); return words.every((w) => hay.includes(w)); });
  }
  list.sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : (y.createdAt || 0) - (x.createdAt || 0)));
  const limit = Math.max(1, Math.min(60, Number(a.limit) || 25));
  const total = list.filter((t) => t.type !== 'transfer').reduce((s, t) => s + (t.type === 'income' ? 1 : -1) * M.B(t), 0);
  return { count: list.length, net_in_main: n(total), records: list.slice(0, limit).map((t) => recordView(state, t)) };
}

function monthTool(state, month) {
  if (!isMonth(month)) return { error: 'month must be YYYY-MM' };
  const s = M.monthSummary(state, month);
  const p = M.personalMonth(state, month);
  const by = Object.entries(s.byCategory || {}).map(([id, v]) => [catName(state, id), v]).sort((a, b) => b[1] - a[1]);
  return { month, records: s.count, income: n(s.income), spent: n(s.expense), kept: n(s.net), savings_rate: s.savingsRate == null ? null : `${Math.round(s.savingsRate * 100)}%`,
    work: { income: n(p.workIncome), costs: n(p.workCosts), profit: n(p.profit) }, personal: { income: n(p.personalIncome), spent: n(p.personalSpent), kept: n(p.kept) },
    spending_by_category: Object.fromEntries(by.map(([k, v]) => [k, n(v)])) };
}

function wealthTool(state, today) {
  const out = { currency: state.settings.currency };
  const safe = (f) => { try { return f(); } catch { return null; } };
  const total = safe(() => M.totalBalance(state).total);
  out.total_money_now = total == null ? null : n(total);
  out.net_worth_by_month = safe(() => M.netWorthSeries(state, today, 12).map((p) => ({ month: p.key, total: n(p.value) })));
  const key = monthKey(today);
  const months = [1, 2, 3].map((i) => M.personalMonth(state, addMonths(key, -i))).filter((p) => p.personalIncome || p.personalSpent);
  if (months.length) {
    const avg = (f) => Math.round(months.reduce((a, p) => a + f(p), 0) / months.length);
    const inc = avg((p) => p.personalIncome);
    const spent = avg((p) => p.personalSpent);
    out.last_full_months_average = { months: months.length, income: n(inc), spent: n(spent), kept: n(inc - spent), savings_rate: inc > 0 ? `${Math.round(((inc - spent) / inc) * 100)}%` : null };
    if (spent > 0 && total != null) out.months_of_spending_covered_by_all_money = Math.round((total / spent) * 10) / 10;
  }
  out.this_month_so_far = safe(() => monthTool(state, key));
  out.emergency_fund_target_6_months = safe(() => n(M.emergencyTarget(state, today)));
  out.goals = (state.goals || []).filter((g) => !g.archived).map((g) => { const s = safe(() => M.goalStatus(state, today, g)) || {}; return { name: g.name, target: n(s.target ?? g.target ?? 0), saved: n(s.current ?? 0), done: !!g.doneAt }; });
  out.debts = (Array.isArray(state.settings.debts) ? state.settings.debts : []).map((d) => ({ name: d.name, balance: n(d.balance), rate_pct: d.rate, payment: n(d.payment) }));
  const sf = safe(() => safeToSpend(state, today));
  if (sf) out.safe_to_spend = { per_day: n(sf.perDay), left_today: n(sf.leftToday), bills_before_payday: n(sf.billsTotal || 0), next_payday: sf.payday };
  const lim = state.settings.limit?.on ? safe(() => limitStatus(state, today)) : null;
  out.spending_limit = lim ? { per_month: n(state.settings.limit.amount), spent: n(lim.spent), left: n(lim.left) } : 'off';
  return out;
}

function catsAndAccounts(state) {
  const bal = M.accountBalances(state);
  return {
    categories: state.settings.categories.filter((c) => !c.archived).map((c) => ({ name: c.name, type: c.type })),
    accounts: M.activeAccounts(state).map((a) => ({ name: a.name, currency: a.currency || state.settings.currency, kind: a.kind, balance: n(bal[a.id] || 0) })),
  };
}

let seq = 0;
const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * Checks one proposal against today's data. Returns { ok, error?, title, lines[], proposal }
 * where `proposal` is the cleaned version applyProposal uses (ids, bani, real categories).
 * `rateOf(currency)` gives the main-currency rate for another currency (null when unknown).
 */
export function checkProposal(state, name, input = {}, { rateOf = () => 1 } = {}) {
  const fail = (error) => ({ ok: false, error });
  const reason = clip(input.reason, 240);
  const main = state.settings.currency;
  const txById = (id) => state.tx.find((t) => t.id === id);
  if (name === 'propose_add_record') {
    const type = input.type === 'income' ? 'income' : input.type === 'expense' ? 'expense' : null;
    if (!type) return fail('type must be income or expense');
    if (!isDay(input.date)) return fail('date must be YYYY-MM-DD');
    const amount = toBani(input.amount);
    if (!(amount > 0)) return fail('amount must be more than 0');
    const cat = findCat(state, input.category, type);
    if (!cat) return fail(`no ${type} category called "${input.category}"`);
    const acc = input.account ? findAcc(state, input.account) : M.account(state, M.defaultAccount(state, type, cat.id));
    if (!acc) return fail(`no account called "${input.account}"`);
    const currency = acc.currency || main;
    const rate = currency === main ? 1 : Number(rateOf(currency));
    if (!(rate > 0)) return fail(`no ${currency} rate yet`);
    const note = clip(input.note, 120);
    return { ok: true, title: `Add ${type === 'income' ? 'income' : 'spending'}: ${n(amount)} ${currency}`, lines: [`${input.date} · ${cat.name} · ${acc.name}${note ? ` · ${note}` : ''}`],
      proposal: { name, reason, tx: { type, date: input.date, amount, currency, rate, base: Math.round(amount * rate), account: acc.id, category: cat.id, note } } };
  }
  if (name === 'propose_edit_record') {
    const t = txById(input.id);
    if (!t) return fail(`no record with id ${input.id}`);
    const patch = {};
    const lines = [];
    if (input.date != null && input.date !== t.date) { if (!isDay(input.date)) return fail('date must be YYYY-MM-DD'); patch.date = input.date; lines.push(`Day: ${t.date} → ${input.date}`); }
    if (input.amount != null) {
      const amount = toBani(input.amount);
      if (!(amount > 0)) return fail('amount must be more than 0');
      if (amount !== t.amount) { patch.amount = amount; lines.push(`Amount: ${n(t.amount)} → ${n(amount)} ${t.currency || main}`); }
    }
    if (input.category != null && t.type !== 'transfer') {
      const cat = findCat(state, input.category, t.type);
      if (!cat) return fail(`no ${t.type} category called "${input.category}"`);
      if (cat.id !== t.category) { patch.category = cat.id; lines.push(`Category: ${catName(state, t.category)} → ${cat.name}`); }
    }
    if (input.account != null && t.type !== 'transfer') {
      const acc = findAcc(state, input.account);
      if (!acc) return fail(`no account called "${input.account}"`);
      if ((acc.currency || main) !== (t.currency || main)) return fail('that account is in another currency: propose a new record instead');
      if (acc.id !== t.account) { patch.account = acc.id; lines.push(`Account: ${accName(state, t.account)} → ${acc.name}`); }
    }
    if (input.note != null && clip(input.note, 120) !== (t.note || '')) { patch.note = clip(input.note, 120); lines.push(`Note: "${t.note || ''}" → "${patch.note}"`); }
    if (!lines.length) return fail('nothing would change');
    return { ok: true, title: `Change: ${t.note || catName(state, t.category)} (${n(t.amount)} ${t.currency || main}, ${t.date})`, lines, proposal: { name, reason, id: t.id, patch } };
  }
  if (name === 'propose_delete_record') {
    const t = txById(input.id);
    if (!t) return fail(`no record with id ${input.id}`);
    return { ok: true, title: `Delete: ${t.note || catName(state, t.category)}`, lines: [`${t.date} · ${t.type} · ${n(t.amount)} ${t.currency || main} · ${t.type === 'transfer' ? `${accName(state, t.from)} → ${accName(state, t.to)}` : `${catName(state, t.category)} · ${accName(state, t.account)}`}`], proposal: { name, reason, id: t.id } };
  }
  if (name === 'propose_monthly_bill') {
    const t = txById(input.id);
    if (!t) return fail(`no record with id ${input.id}`);
    if (t.type !== 'expense') return fail('only spending can be a monthly bill');
    if (t.recurring) return fail('that record is already a repeating one');
    return { ok: true, title: `Make it a monthly bill: ${t.note || catName(state, t.category)}`, lines: [`${n(t.amount)} ${t.currency || main} every month from ${t.date} · ${catName(state, t.category)}`], proposal: { name, reason, id: t.id } };
  }
  if (name === 'propose_category_rule') {
    const type = input.type === 'income' ? 'income' : 'expense';
    const match = clip(input.match, 40);
    if (!match) return fail('match is empty');
    const cat = findCat(state, input.category, type);
    if (!cat) return fail(`no ${type} category called "${input.category}"`);
    return { ok: true, title: `New rule: "${match}" → ${cat.name}`, lines: [`From now on, ${type === 'income' ? 'income' : 'spending'} with "${match}" in the note goes to ${cat.name}.`], proposal: { name, reason, match, type, category: cat.id } };
  }
  if (name === 'propose_spending_limit') {
    const amount = toBani(input.amount);
    if (!(amount >= 0)) return fail('amount must be 0 or more');
    const now = state.settings.limit?.on ? `${n(state.settings.limit.amount)} ${main}` : 'off';
    return { ok: true, title: amount ? `Spending limit: ${n(amount)} ${main} a month` : 'Turn the spending limit off', lines: [`Now: ${now}`], proposal: { name, reason, amount } };
  }
  return fail(`unknown proposal ${name}`);
}

/** Applies an accepted proposal. Returns a short text of what changed, or throws. */
export function applyProposal(state, p, now = Date.now()) {
  const t = p.id ? state.tx.find((x) => x.id === p.id) : null;
  if (p.id && !t) throw new Error('That record is gone (deleted or changed on another device).');
  switch (p.name) {
    case 'propose_add_record': {
      const tx = { id: M.uid(), createdAt: now, updatedAt: now, ...p.tx, by: 'ai' };
      state.tx.push(tx);
      return { text: 'Record added', txId: tx.id };
    }
    case 'propose_edit_record': {
      const patch = { ...p.patch };
      if (patch.amount != null) {
        const rate = t.rate > 0 ? t.rate : 1;
        patch.base = Math.round(patch.amount * rate);
      }
      if (patch.category) delete t.sub;
      Object.assign(t, patch);
      t.aiOk = now;
      M.touch(t, now);
      return { text: 'Record changed', txId: t.id };
    }
    case 'propose_delete_record':
      M.removeTx(state, t.id, now);
      return { text: 'Record deleted' };
    case 'propose_monthly_bill': {
      const id = M.uid();
      state.recurring.push({ id, createdAt: now, updatedAt: now, type: 'expense', amount: t.amount, currency: t.currency, account: t.account, category: t.category, note: t.note, every: 'month', start: t.date, lastDone: t.date, auto: false, paused: false });
      M.touch(t, now).recurring = id;
      return { text: 'Monthly bill added' };
    }
    case 'propose_category_rule':
      if (!M.addRule(state, { match: p.match, type: p.type, category: p.category }, now)) throw new Error('The rule could not be added.');
      return { text: 'Rule added' };
    case 'propose_spending_limit':
      state.settings.limit = p.amount > 0 ? { on: true, amount: p.amount } : { ...(state.settings.limit || {}), on: false };
      state.settings.updatedAt = now;
      return { text: p.amount > 0 ? 'Spending limit set' : 'Spending limit off' };
    default:
      throw new Error(`Unknown proposal ${p.name}`);
  }
}

/** Runs a READ tool. */
export function runReadTool(state, name, input = {}, today) {
  if (name === 'find_records') return findRecords(state, input || {});
  if (name === 'month_summary') return monthTool(state, input?.month);
  if (name === 'wealth_snapshot') return wealthTool(state, today);
  if (name === 'categories_and_accounts') return catsAndAccounts(state);
  return { error: `unknown tool ${name}` };
}

// ---------- Providers (request bodies and responses) ----------
// The page builds the body; the desktop app or the server adds the address and the key.

export function requestBody(provider, { model, system, context, history, effort = 'high' }) {
  if (provider === 'openrouter') {
    return {
      model,
      max_tokens: 16000,
      messages: [{ role: 'system', content: context ? `${system}\n\n${context}` : system }, ...history],
      tools: toolDefs('openrouter'),
      reasoning: { effort },
      usage: { include: true }, // OpenRouter adds the exact cost of the answer
    };
  }
  if (provider === 'other') {
    // Only the standard fields, so any OpenAI-style service (or a model on your PC) takes it.
    return { model, messages: [{ role: 'system', content: context ? `${system}\n\n${context}` : system }, ...history], tools: toolDefs('other') };
  }
  if (provider === 'gemini') {
    return { systemInstruction: { parts: [{ text: system }, ...(context ? [{ text: context }] : [])] }, contents: [...history], tools: toolDefs('gemini') };
  }
  return {
    model,
    max_tokens: 16000,
    // Instructions and the data summary stay the same through a conversation: cached, so each step is cheaper.
    system: [{ type: 'text', text: system }, ...(context ? [{ type: 'text', text: context, cache_control: { type: 'ephemeral' } }] : [])],
    messages: [...history],
    tools: toolDefs('claude'),
    thinking: { type: 'adaptive' },
    output_config: { effort },
    // A declined answer is retried on another Claude model (Haiku has no server-side fallback).
    ...(/^claude-haiku/.test(model || '') ? {} : { fallbacks: 'default' }),
  };
}

export const userMessage = (provider, text) => (provider === 'gemini' ? { role: 'user', parts: [{ text }] } : openaiLike(provider) ? { role: 'user', content: text } : { role: 'user', content: [{ type: 'text', text }] });

const parseArgs = (s) => {
  if (s && typeof s === 'object') return s;
  try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
};

/** A provider's answer, in one shape: { text, calls: [{id, name, input}], message (append as is), stop }. */
export function readResponse(provider, json) {
  if (openaiLike(provider)) {
    const ch = json?.choices?.[0];
    const msg = ch?.message || { role: 'assistant', content: '' };
    const calls = (msg.tool_calls || []).map((c) => ({ id: c.id, name: c.function?.name, input: parseArgs(c.function?.arguments) }));
    const text = String(msg.content || '').trim();
    const fin = ch?.finish_reason;
    const stop = fin === 'content_filter' ? 'refusal' : calls.length ? 'tool' : fin === 'length' ? 'max' : 'end';
    const cost = Number(json?.usage?.cost);
    return { text, calls, message: { ...msg, role: 'assistant', content: msg.content ?? '' }, stop, usage: usageOf(provider, json), served: json?.model || '', ...(Number.isFinite(cost) ? { cost } : {}) };
  }
  if (provider === 'gemini') {
    const cand = json?.candidates?.[0];
    const parts = cand?.content?.parts || [];
    const calls = parts.filter((p) => p.functionCall).map((p, i) => ({ id: `g${i}`, name: p.functionCall.name, input: p.functionCall.args || {} }));
    const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
    const blocked = cand?.finishReason === 'SAFETY' || json?.promptFeedback?.blockReason;
    return { text, calls, message: { role: 'model', parts: parts.length ? parts : [{ text: text || '' }] }, stop: blocked ? 'refusal' : calls.length ? 'tool' : cand?.finishReason === 'MAX_TOKENS' ? 'max' : 'end', usage: usageOf('gemini', json), served: json?.modelVersion || '' };
  }
  const content = Array.isArray(json?.content) ? json.content : [];
  const calls = content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input || {} }));
  const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  const stop = json?.stop_reason === 'refusal' ? 'refusal' : json?.stop_reason === 'tool_use' || calls.length ? 'tool' : json?.stop_reason === 'max_tokens' ? 'max' : 'end';
  return { text, calls, message: { role: 'assistant', content }, stop, usage: usageOf('claude', json), served: json?.model || '' };
}

/** The tool answers to send back: one message (Claude, Gemini) or a list of them (OpenRouter). */
export function toolResults(provider, results) {
  if (openaiLike(provider)) return results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: JSON.stringify(r.output) }));
  if (provider === 'gemini') return { role: 'user', parts: results.map((r) => ({ functionResponse: { name: r.name, response: { result: r.output } } })) };
  return { role: 'user', content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: JSON.stringify(r.output), ...(r.error ? { is_error: true } : {}) })) };
}

/**
 * One question to the coach, with the tool loop. `send(body)` returns the provider's JSON
 * (or throws). Nothing in `state` changes here: proposals and questions come back for the
 * screen to show. Returns { history, text, proposals, questions, stop }.
 */
export async function runTurn({ state, today, provider, model, effort, history = [], text, send, rateOf, maxSteps = MAX_STEPS, now = () => Date.now(), price = null }) {
  const t0 = now();
  let usage = { ...ZERO_USAGE };
  let cost = 0;
  let served = model;
  let exact = provider === 'openrouter'; // every step's cost came from OpenRouter itself
  const h = [...history, userMessage(provider, text)];
  const system = systemPrompt(state, today);
  const context = dataContext(state, today);
  const proposals = [];
  const questions = [];
  const said = [];
  let stop = 'end';
  for (let step = 0; step < maxSteps; step++) {
    const r = readResponse(provider, await send(requestBody(provider, { model, system, context, history: h, effort: effort || modelInfo(model)?.effort || 'high' })));
    // A declined answer may be finished by a fallback model: price each step by the model that answered.
    const by = modelInfo(r.served) ? r.served : model;
    if (by !== model) served = by;
    usage = addUsage(usage, r.usage || ZERO_USAGE);
    // OpenRouter says what the answer cost; otherwise it is worked out from the price list.
    if (r.cost == null) exact = false;
    cost += r.cost ?? costOf(by, r.usage, price);
    h.push(r.message);
    if (r.text) said.push(r.text);
    stop = r.stop;
    if (r.stop !== 'tool') break;
    const results = r.calls.map((c) => {
      const def = TOOL[c.name];
      if (!def) return { id: c.id, name: c.name, output: { error: 'unknown tool' }, error: true };
      try {
        if (def.kind === 'read') return { id: c.id, name: c.name, output: runReadTool(state, c.name, c.input, today) };
        if (def.kind === 'ask') {
          const t = state.tx.find((x) => x.id === c.input?.id);
          if (!t) return { id: c.id, name: c.name, output: { error: `no record with id ${c.input?.id}` }, error: true };
          questions.push({ id: `ai:${t.id}`, kind: 'ai', txIds: [t.id], text: clip(c.input.question, 200) });
          return { id: c.id, name: c.name, output: { shown: true, note: 'The question is on the owner\'s screen; their answer comes later.' } };
        }
        const chk = checkProposal(state, c.name, c.input, { rateOf });
        if (!chk.ok) return { id: c.id, name: c.name, output: { error: chk.error }, error: true };
        const id = newId('p');
        proposals.push({ id, title: chk.title, lines: chk.lines, reason: chk.proposal.reason, proposal: chk.proposal });
        return { id: c.id, name: c.name, output: { proposed: id, status: 'waiting for the owner to tap Accept; not done yet' } };
      } catch (e) {
        return { id: c.id, name: c.name, output: { error: String(e?.message || e) }, error: true };
      }
    });
    const back = toolResults(provider, results);
    if (Array.isArray(back)) h.push(...back); else h.push(back);
    if (step === maxSteps - 1) stop = 'steps';
  }
  let out = said.join('\n\n');
  if (stop === 'refusal') out = out || 'The AI declined to answer this one. Try asking it another way.';
  if (stop === 'steps' && !out) out = 'That took too many steps. Ask a narrower question.';
  // A conversation must end on the model's turn for the next question; a cut-off tool round is dropped.
  while (h.length && (h.at(-1).role === 'user' || h.at(-1).role === 'tool')) h.pop();
  return { history: h, text: out, proposals, questions, stop, usage, cost, exact, ms: now() - t0, model: served };
}

// ---------- Questions about your records ("Was this real?") ----------
// Found locally (no AI needed, nothing sent): records at least 2 days old, from the last
// 90 days, that the coach is unsure of. Answering "It's right" stamps `aiOk` on the record
// (synced), so it is never asked again.

export const QUESTION_DAYS = 90;
export const ROUND_DAYS = 7;
export const ROUND_MAX = 8;

const skip = (t) => !t || t.aiOk || t.guardOk || t.amount <= 0 || t.reconcile || t.checkup || t.cashCheck || t.cashCount || t.adjustment || String(t.id).startsWith('life-reward-');
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function recordQuestions(state, today, { max = ROUND_MAX } = {}) {
  const main = state.settings.currency;
  const since = addDays(today, -QUESTION_DAYS);
  const ripe = addDays(today, -2);
  const money = (t) => `${n(t.amount)} ${t.currency || main}`;
  const what = (t) => (t.note ? `"${clip(t.note, 40)}"` : catName(state, t.category));
  const recent = state.tx.filter((t) => !skip(t) && t.date >= since && t.date <= today);
  const out = [];
  const seen = new Set();
  const push = (q) => { if (q.txIds.some((id) => seen.has(id))) return; q.txIds.forEach((id) => seen.add(id)); out.push(q); };

  // 1. The same payment twice (same account, amount, day ±1, similar note).
  const dup = new Map();
  for (const t of recent) {
    if (t.type === 'transfer' || t.notDupe || t.splitOf) continue;
    const k = `${t.type}|${t.account}|${t.currency || ''}|${t.amount}`;
    (dup.get(k) || dup.set(k, []).get(k)).push(t);
  }
  for (const list of dup.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => (a.date < b.date ? -1 : 1));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1];
      const b = list[i];
      const days = Math.abs((Date.parse(b.date) - Date.parse(a.date)) / 864e5);
      if (days <= 1 && b.date <= ripe && fold(a.note).slice(0, 6) === fold(b.note).slice(0, 6)) {
        push({ id: `dupe:${a.id}:${b.id}`, kind: 'dupe', txIds: [a.id, b.id], text: `${what(a)} ${money(a)} is logged twice (${a.date} and ${b.date}). Did you really pay it twice?` });
      }
    }
  }
  // 2. Far above what this category usually costs.
  const usual = new Map();
  for (const t of state.tx) {
    if (t.type === 'transfer' || t.date < addDays(today, -365) || !Number.isInteger(M.B(t))) continue;
    const k = `${t.type}|${t.category}`;
    (usual.get(k) || usual.set(k, []).get(k)).push(M.B(t));
  }
  for (const t of recent) {
    if (t.type === 'transfer' || t.date > ripe) continue;
    const xs = usual.get(`${t.type}|${t.category}`) || [];
    if (xs.length < 6) continue;
    const med = median(xs);
    if (M.B(t) > med * 4 && M.B(t) - med >= 50000) push({ id: `big:${t.id}`, kind: 'big', txIds: [t.id], text: `${what(t)} ${money(t)} on ${t.date} is about ${Math.round(M.B(t) / med)}× your usual ${catName(state, t.category)}. Was it real, and is the amount right?` });
  }
  // 3. A big amount with no note: what was it?
  for (const t of recent) {
    if (t.type === 'transfer' || t.date > ripe || (t.note || '').trim() || M.B(t) < 50000) continue;
    push({ id: `nonote:${t.id}`, kind: 'nonote', txIds: [t.id], text: `What was this ${t.type === 'income' ? 'income' : 'payment'} of ${money(t)} on ${t.date} (${catName(state, t.category)}, ${accName(state, t.account)})?` });
  }
  // 4. Filed as "Other".
  for (const t of recent) {
    if (t.type === 'transfer' || t.date > ripe || M.B(t) < 10000) continue;
    const c = M.category(state, t.category);
    if (!c || /^other/i.test(c.id) || /^other$/i.test(c.name || '')) push({ id: `other:${t.id}`, kind: 'other', txIds: [t.id], text: `${what(t)} ${money(t)} on ${t.date} is under "Other". Which category is it really?` });
  }
  // 5. Came in by itself (phone, bank) and never checked.
  for (const t of recent) {
    if (!t.review || t.date > ripe) continue;
    push({ id: `review:${t.id}`, kind: 'review', txIds: [t.id], text: `${what(t)} ${money(t)} on ${t.date} arrived by itself and was never checked. Is it right?` });
  }
  // 6. Paid every month but not a monthly bill.
  const byNote = new Map();
  for (const t of state.tx) {
    if (t.type !== 'expense' || t.recurring || !t.note || t.date < addDays(today, -100) || t.date > today) continue;
    const k = `${t.category}|${fold(t.note).trim()}`;
    (byNote.get(k) || byNote.set(k, []).get(k)).push(t);
  }
  const billed = new Set((state.recurring || []).map((r) => `${r.category}|${fold(r.note).trim()}`));
  for (const [k, list] of byNote) {
    if (billed.has(k)) continue;
    const months = new Set(list.map((t) => monthKey(t.date)));
    const amts = list.map((t) => t.amount);
    if (months.size < 3 || Math.max(...amts) > Math.min(...amts) * 1.2) continue;
    const last = list.sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    if (skip(last)) continue;
    push({ id: `bill:${last.id}`, kind: 'bill', txIds: [last.id], text: `You paid ${what(last)} (about ${money(last)}) in ${months.size} different months. Is it a monthly bill?` });
  }
  return out.slice(0, max);
}

/** Quick answers per kind (the screen draws them as buttons). */
export function answersFor(q) {
  const ok = { id: 'ok', label: 'Yes, it\'s right' };
  const fix = { id: 'edit', label: 'Fix it' };
  const del = { id: 'delete', label: 'Not real: delete' };
  if (q.kind === 'dupe') return [{ id: 'dupe-keep', label: 'Paid once: delete the copy' }, { id: 'notdupe', label: 'Paid twice, both real' }];
  if (q.kind === 'bill') return [{ id: 'bill', label: 'Yes, make it monthly' }, { id: 'ok', label: 'No, not monthly' }];
  if (q.kind === 'other' || q.kind === 'nonote') return [fix, ok, del];
  return [ok, fix, del];
}

/** "It's right" (or "not a bill"): these records are not asked about again. */
export function markAnswered(state, ids, now = Date.now()) {
  let k = 0;
  for (const t of state.tx) if (ids.includes(t.id) && !t.aiOk) { t.aiOk = now; M.touch(t, now); k++; }
  return k;
}

/** Is a weekly round due? (coach on, a week since the last round, something to ask) */
export function roundDue(state, today) {
  const p = aiPrefs(state);
  if (!p.on || state._sealed) return 0;
  if (p.lastRoundAt && p.lastRoundAt > addDays(today, -ROUND_DAYS)) return 0;
  return recordQuestions(state, today).length;
}

/** Starter questions (chips on the coach screen). */
export const STARTERS = [
  'How am I doing this month? Be honest.',
  'Where am I wasting money?',
  'Teach me the one thing that would make me richer, from my numbers.',
  'Make me a 12-month plan to grow my savings.',
  'Check my records for mistakes.',
];

export const _internal = { toBani, findCat, findAcc };

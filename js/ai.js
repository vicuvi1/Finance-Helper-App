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
import { affordCard, whatIfMonth, paydayPlan, splitConfidence } from './coachplus.js';
import { planText, timelineAt } from './planbrief.js';
import { addPlan } from './planned.js';
import { affordCheck as affordAhead, lifeEvents } from './lifeevents.js';
import { withBrief, withPlaybook, retryNote } from './coachbrain.js';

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
  if (!known) p.model = modelsOf(p.provider).length ? AUTO : PROVIDERS[p.provider].default;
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

Accurate data is part of getting rich: when something in the records looks wrong, unclear or suspicious, propose a fix or ask about it.

Don't make the owner confirm things you can decide yourself:
- When the records make the answer clear (an exact duplicate on the same day, an obvious typo, a shop that is clearly Food), propose the fix straight away with a short reason. The Accept button IS the confirmation: never ask "shall I?" first.
- Ask only when you truly cannot tell, ONE question at a time, the most important first, with the likely answers as reply buttons. Two purchases of the same amount on different days are usually both real: don't ask about those.
- Never ask again about a record the owner already answered, accepted, rejected or marked right, nor about anything the memory below answers. After an answer that is a pattern ("same amount on different days is real", "Bursa is income"), call propose_remember once.
- After the owner answers or accepts, don't repeat back what they decided; go straight to the next thing or say you are done.

You can look at everything, but you can NOT change anything yourself. To change data you call a propose_ tool: that only shows the owner a proposal with Accept / Reject. Never say a change is done; say it is waiting for their OK. Propose only what they asked for or what clearly fixes a mistake, one proposal per change, each with a short reason.

How you answer (the app shows your words in a chat):
- SHORT by default: at most about 120 words, the most important thing first. Long only when they ask for a plan, a report or "more".
- When an answer must be longer than about 80 words, its FIRST line is the whole answer in one **bold** sentence, then a blank line, then the details (the app folds them under "Read all").
- A photo of a receipt or a bill: read the shop, the date and the total (and the lines when they belong to different categories), then call propose_add_record once per category (amounts as printed, the receipt's date, the shop as the note). Say what you could not read.
- "Can I afford X?": show_card kind "afford" with the price. In a later month ("in March"): afford_check with the month first, then answer from it. "What if I spent less on…": show_card kind "whatif". Money just came in (a salary): show_card kind "payday", then propose_move_money for the savings part.
- Answers look like a card: the bold first line is the verdict, then (when numbers matter) show_card kind "numbers" with the 2-3 figures that prove it, then the details. Don't repeat those figures in the text.
- Don't write tables of numbers in text: call show_card and the app draws them from the records (tiles, bars, a trend line, a list of records). Mention only the 1-3 numbers that matter in your words.
- ALWAYS answer in words. Cards, buttons and proposals go WITH your words, never instead of them: the owner asked a question and wants your answer and your opinion, not just a chart. Write the words first, in the same turn as the tools.
- When your answer states numbers, facts or advice, its LAST line is how sure you are: "Confidence: sure" (straight from the records), "Confidence: fairly sure" (worked out, a few months only, or an estimate) or "Confidence: guessing" (little data, or about the future), then a few words why. The app shows it as a small mark. Skip it for small talk.
- End every reply with suggest_replies: 2-4 short things they may tap next ("Tell me more", "Make it a plan", "Show the records"). When you ask them a question, the replies ARE the likely answers ("Yes, real income", "No, a transfer").
- Markdown is fine: **bold**, short lists, nested lists with two spaces, ### small headings.
- When they tell you a lasting fact or preference (what a category means, a goal, "keep the AI subscriptions"), call propose_remember so you don't ask again. Don't ask what the memory below already answers.
- When they answer a question about a record, propose the fix right away (edit, recategorize, delete).
- For a plan with steps (a savings plan, a catch-up plan), call propose_plan: the app keeps it and follows up. Check their plans below and ask about steps that are due.
- Amounts like "1 250 ${cur}".`;
}

/** What the coach remembers and the plans it follows (both synced, owner-confirmed). */
export function memoryContext(state, today) {
  const notes = coachNotes(state);
  const plans = coachPlans(state).filter((p) => !p.doneAt);
  if (!notes.length && !plans.length) return '';
  let out = '';
  if (notes.length) out += `What you remember about the owner (they confirmed each one):\n${notes.map((x) => `- [${x.id}] ${x.text}`).join('\n')}\n`;
  if (plans.length) {
    out += `${out ? '\n' : ''}Their plans (follow up on due steps):\n${plans.map((p) => `- ${p.title}:\n${p.steps.map((st) => `  - [${st.done ? 'x' : st.due && st.due < today ? 'LATE' : ' '}] ${st.text}${st.due ? ` (due ${st.due})` : ''}`).join('\n')}`).join('\n')}\n`;
  }
  return out;
}
export const coachNotes = (state) => (Array.isArray(state?.settings?.coachNotes) ? state.settings.coachNotes : []);
export const coachPlans = (state) => (Array.isArray(state?.settings?.coachPlans) ? state.settings.coachPlans : []);

/** The data summary sent with the instructions (same text as "Ask an AI about my money", summary only). */
export function dataContext(state, today) {
  let base = '';
  try { base = buildPrompt(state, today, { records: 'none' }).text; } catch { base = ''; }
  base = withBrief(base, state, today); // the financial brief and known gaps (js/coachbrain.js)
  const mem = memoryContext(state, today);
  return mem ? `${base}\n\n${mem}` : base;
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
  { name: 'afford_check', kind: 'read', description: 'Can they afford `price` in `month` (YYYY-MM, this month up to 12 months ahead)? Their money month by month for the next 12 months at their pace, with their life events that are switched on: ok, the lowest point before and after buying, the month the money would go under zero, how many weeks later the main goal is reached, the best month to buy, and one plain sentence. For "can I afford X in <month>?". It changes nothing.',
    schema: obj({ price: num('The price in the main currency'), month: str('YYYY-MM, when they would buy it (default this month)') }, ['price']) },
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
  { name: 'propose_budget', kind: 'propose', description: 'Propose a monthly budget for one spending category (amount 0 removes it). The app warns at 80%.',
    schema: obj({ category: str('Category name'), amount: num('Budget per month in the main currency, 0 = none'), reason: REASON }, ['category', 'amount', 'reason']) },
  { name: 'propose_goal', kind: 'propose', description: 'Propose a new savings goal.',
    schema: obj({ name: str('Short name, e.g. "Car"'), target: num('Target amount in the main currency'), deadline: str('YYYY-MM-DD, optional'), emoji: str('One emoji, optional'), reason: REASON }, ['name', 'target', 'reason']) },
  { name: 'propose_recategorize', kind: 'propose', description: 'Propose moving several records to one category at once (up to 200 ids, e.g. from find_records).',
    schema: obj({ ids: { type: 'array', items: { type: 'string' }, description: 'Record ids' }, category: str('Category name'), reason: REASON }, ['ids', 'category', 'reason']) },
  { name: 'propose_merge_names', kind: 'propose', description: 'Propose writing one shop or payer the same way everywhere: records whose note is exactly one of `names` get the note `to`.',
    schema: obj({ names: { type: 'array', items: { type: 'string' }, description: 'The spellings to replace' }, to: str('The one spelling to keep'), reason: REASON }, ['names', 'to', 'reason']) },
  { name: 'propose_move_money', kind: 'propose', description: 'Propose a transfer between two of their accounts in the same currency (e.g. move savings out of the spending card).',
    schema: obj({ from: str('Account name money leaves'), to: str('Account name money goes to'), amount: num('Amount'), date: str('YYYY-MM-DD'), note: str('Short note, optional'), reason: REASON }, ['from', 'to', 'amount', 'date', 'reason']) },
  { name: 'propose_remember', kind: 'propose', description: 'Propose remembering one lasting fact or preference about the owner, so you never ask again. One short sentence.',
    schema: obj({ note: str('The fact, e.g. "Work fees are business costs, paid back by clients"'), reason: REASON }, ['note', 'reason']) },
  { name: 'propose_forget', kind: 'propose', description: 'Propose forgetting a remembered fact that is wrong or out of date (its [id] from the memory list).',
    schema: obj({ id: str('The note id'), reason: REASON }, ['id', 'reason']) },
  { name: 'propose_plan', kind: 'propose', description: 'Propose a plan with 2-8 concrete steps, each with an optional due day. The app keeps it, shows checkboxes and you follow up on due steps.',
    schema: obj({ title: str('Short title, e.g. "Emergency money into a deposit"'), steps: { type: 'array', items: obj({ text: str('One concrete step'), due: str('YYYY-MM-DD, optional') }, ['text']), description: 'The steps in order' }, reason: REASON }, ['title', 'steps', 'reason']) },
  // The plan (js/planbrief.js, the one forecast): read a day or the next weeks, propose a planned buy.
  { name: 'timeline_at', kind: 'read', description: 'The forecast on one future day (up to about 13 months ahead): spending money (cards and cash), all money, the likely range, what is due that day, and the lowest point of spending money until then. From the app\'s own forecast: bills, incomes, planned buys and everyday spending.',
    schema: obj({ date: str('YYYY-MM-DD, today or later') }, ['date']) },
  { name: 'plan_summary', kind: 'read', description: 'The next days in a few plain lines (the same text the Telegram bot sends for /plan): fine or tight, the next income, the biggest bills, where spending money ends.',
    schema: obj({ days: num('How many days ahead, 7-90 (default 30)') }) },
  { name: 'propose_planned_buy', kind: 'propose', description: 'Propose a planned big expense (Plan → Planned) in a future month: the app spreads it over the months until then and Safe to spend keeps that share back. Nothing is saved until the owner taps Accept.',
    schema: obj({ name: str('Short name, e.g. "Car insurance"'), amount: num('Amount in the main currency'), month: str('YYYY-MM, this month or later'), keep: str('Where the money waits: spending (held back from Safe to spend, the default) or savings (they move it themselves)', { enum: ['spending', 'savings'] }), reason: REASON }, ['name', 'amount', 'month', 'reason']) },
  { name: 'show_card', kind: 'show', description: 'Show a card the app draws from the records under your message (never type these numbers yourself). kind: "month" = income/spent/kept/savings tiles for `month`; "categories" = spending by category bars for `month`; "trend" = income and spending over the last `months` months (3-24); "records" = a list of records matching `text`/`category`/`from`/`to`; "goals" = goals and progress; "plan" = their open plans; "afford" = can they afford `price` on `date` (yes/no, Safe to spend before and after, goal delays, ways to pay); "whatif" = this month to its end with sliders (spend less per category, more income); "payday" = how to split the money that just came in; "numbers" = up to 3 key figures as big tiles right under your first line (`metrics`: any of all_money, safe_today, spent_month, income_month, kept_month, savings_rate, work_income_month, avg_income, avg_spent, avg_work_income, runway, emergency_target).',
    schema: obj({ kind: str('month, categories, trend, records, goals, plan, afford, whatif, payday or numbers', { enum: ['month', 'categories', 'trend', 'records', 'goals', 'plan', 'afford', 'whatif', 'payday', 'numbers'] }), metrics: { type: 'array', items: { type: 'string', enum: ['all_money', 'safe_today', 'spent_month', 'income_month', 'kept_month', 'savings_rate', 'work_income_month', 'avg_income', 'avg_spent', 'avg_work_income', 'runway', 'emergency_target'] }, description: 'Up to 3 figures (numbers)' }, price: num('The price (afford)'), date: str('YYYY-MM-DD, when they would buy it (afford)'), month: str('YYYY-MM (month, categories)'), months: num('How many months (trend)'), text: str('Words in the note (records)'), category: str('Category name (records)'), from: str('YYYY-MM-DD (records)'), to: str('YYYY-MM-DD (records)'), title: str('A short title for the card, optional') }, ['kind']) },
  { name: 'suggest_replies', kind: 'show', description: 'Buttons under your message the owner can tap instead of typing: 2-4 short replies (max 40 characters each). Call it at the end of every reply.',
    schema: obj({ replies: { type: 'array', items: { type: 'string' }, description: '2-4 short replies' } }, ['replies']) },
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
  const by = (s.byCategory || []).map((c) => [catName(state, c.id), c.amount]).sort((a, b) => b[1] - a[1]);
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
export function checkProposal(state, name, input = {}, { rateOf = () => 1, today = null } = {}) {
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
  if (name === 'propose_budget') {
    const cat = findCat(state, input.category, 'expense');
    if (!cat) return fail(`no spending category called "${input.category}"`);
    const amount = toBani(input.amount);
    if (!(amount >= 0)) return fail('amount must be 0 or more');
    const was = cat.budget > 0 ? `${n(cat.budget)} ${main}` : 'none';
    return { ok: true, title: amount ? `Budget for ${cat.name}: ${n(amount)} ${main} a month` : `Remove the budget for ${cat.name}`, lines: [`Now: ${was}`], proposal: { name, reason, category: cat.id, amount } };
  }
  if (name === 'propose_goal') {
    const gname = clip(input.name, 60);
    if (!gname) return fail('the goal needs a name');
    const target = toBani(input.target);
    if (!(target > 0)) return fail('target must be more than 0');
    if (input.deadline && !isDay(input.deadline)) return fail('deadline must be YYYY-MM-DD');
    const emoji = clip(input.emoji, 4) || '🎯';
    return { ok: true, title: `New goal: ${emoji} ${gname}`, lines: [`${n(target)} ${main}${input.deadline ? ` by ${input.deadline}` : ''}`], proposal: { name, reason, goal: { name: gname, target, deadline: input.deadline || null, emoji } } };
  }
  if (name === 'propose_recategorize') {
    const ids = [...new Set((Array.isArray(input.ids) ? input.ids : []).map(String))].slice(0, 200);
    const list = ids.map(txById).filter((t) => t && t.type !== 'transfer');
    if (!list.length) return fail('none of those ids is an income or spending record');
    const types = new Set(list.map((t) => t.type));
    if (types.size > 1) return fail('mix of income and spending: propose them separately');
    const cat = findCat(state, input.category, list[0].type);
    if (!cat) return fail(`no ${list[0].type} category called "${input.category}"`);
    const moving = list.filter((t) => t.category !== cat.id);
    if (!moving.length) return fail('they are all in that category already');
    const sum = moving.reduce((a, t) => a + M.B(t), 0);
    return { ok: true, title: `Move ${moving.length} record${moving.length === 1 ? '' : 's'} to ${cat.name}`, lines: [`${n(sum)} ${main} in all`, ...moving.slice(0, 3).map((t) => `${t.date} · ${t.note || catName(state, t.category)} · ${n(t.amount)} ${t.currency || main}`), ...(moving.length > 3 ? [`and ${moving.length - 3} more`] : [])], proposal: { name, reason, ids: moving.map((t) => t.id), category: cat.id } };
  }
  if (name === 'propose_merge_names') {
    const to = clip(input.to, 120);
    if (!to) return fail('`to` is empty');
    const names = new Set((Array.isArray(input.names) ? input.names : []).map((x) => clip(x, 120)).filter((x) => x && x !== to));
    const hit = state.tx.filter((t) => t.note && names.has(t.note));
    if (!hit.length) return fail('no record has exactly one of those notes');
    return { ok: true, title: `Write it one way: "${to}"`, lines: [`${hit.length} record${hit.length === 1 ? '' : 's'}: ${[...names].slice(0, 4).map((x) => `"${x}"`).join(', ')} → "${to}"`], proposal: { name, reason, ids: hit.map((t) => t.id), to } };
  }
  if (name === 'propose_move_money') {
    const from = findAcc(state, input.from);
    const to = findAcc(state, input.to);
    if (!from) return fail(`no account called "${input.from}"`);
    if (!to) return fail(`no account called "${input.to}"`);
    if (from.id === to.id) return fail('from and to are the same account');
    if ((from.currency || main) !== (to.currency || main)) return fail('the accounts are in different currencies');
    const amount = toBani(input.amount);
    if (!(amount > 0)) return fail('amount must be more than 0');
    if (!isDay(input.date)) return fail('date must be YYYY-MM-DD');
    const currency = from.currency || main;
    const rate = currency === main ? 1 : Number(rateOf(currency));
    if (!(rate > 0)) return fail(`no ${currency} rate yet`);
    const note = clip(input.note, 120);
    return { ok: true, title: `Move ${n(amount)} ${currency}: ${from.name} → ${to.name}`, lines: [`${input.date}${note ? ` · ${note}` : ''}`], proposal: { name, reason, tx: { type: 'transfer', date: input.date, amount, currency, rate, base: Math.round(amount * rate), from: from.id, to: to.id, note } } };
  }
  if (name === 'propose_remember') {
    const note = clip(input.note, 200);
    if (!note) return fail('note is empty');
    if (coachNotes(state).some((x) => fold(x.text) === fold(note))) return fail('already remembered');
    return { ok: true, title: 'Remember this', lines: [note], proposal: { name, reason, note } };
  }
  if (name === 'propose_forget') {
    const x = coachNotes(state).find((y) => y.id === input.id);
    if (!x) return fail(`no remembered note ${input.id}`);
    return { ok: true, title: 'Forget this', lines: [x.text], proposal: { name, reason, id: x.id } };
  }
  if (name === 'propose_plan') {
    const title = clip(input.title, 80);
    if (!title) return fail('the plan needs a title');
    const steps = (Array.isArray(input.steps) ? input.steps : []).map((st) => ({ text: clip(st?.text, 160), due: isDay(st?.due) ? st.due : '' })).filter((st) => st.text).slice(0, 8);
    if (!steps.length) return fail('the plan needs steps');
    return { ok: true, title: `Plan: ${title}`, lines: steps.map((st, i) => `${i + 1}. ${st.text}${st.due ? ` (by ${st.due})` : ''}`), proposal: { name, reason, title, steps } };
  }
  if (name === 'propose_planned_buy') {
    const pname = clip(input.name, 60);
    if (!pname) return fail('the planned buy needs a name');
    const amount = toBani(input.amount);
    if (!(amount > 0)) return fail('amount must be more than 0');
    if (!isMonth(input.month)) return fail('month must be YYYY-MM');
    if (today && input.month < monthKey(today)) return fail('that month is over: plan this month or later');
    const keep = input.keep === 'savings' ? 'savings' : 'spending';
    return { ok: true, title: `Plan a buy: ${pname}, ${n(amount)} ${main} in ${monthWord(input.month)}`, lines: [keep === 'savings' ? 'You put the money aside in savings yourself.' : 'Spread over the months until then; Safe to spend keeps that share back.'], proposal: { name, reason, plan: { name: pname, amount, month: input.month, keep } } };
  }
  return fail(`unknown proposal ${name}`);
}

/** Applies an accepted proposal. Returns a short text of what changed, or throws. */
export function applyProposal(state, p, now = Date.now()) {
  // "Forget this" names a remembered note by its id, not a record.
  const t = p.id && p.name !== 'propose_forget' ? state.tx.find((x) => x.id === p.id) : null;
  if (p.id && p.name !== 'propose_forget' && !t) throw new Error('That record is gone (deleted or changed on another device).');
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
    case 'propose_budget': {
      const cat = state.settings.categories.find((c) => c.id === p.category);
      if (!cat) throw new Error('That category is gone.');
      if (p.amount > 0) cat.budget = p.amount; else delete cat.budget;
      M.touch(cat, now);
      state.settings.updatedAt = now;
      return { text: p.amount > 0 ? 'Budget set' : 'Budget removed' };
    }
    case 'propose_goal': {
      const list = state.goals || (state.goals = []);
      list.push({ ...p.goal, account: 'manual', saved: 0, id: `g-${M.uid()}`, createdAt: now, updatedAt: now, doneAt: null, by: 'ai' });
      return { text: 'Goal added (see Goals)' };
    }
    case 'propose_recategorize': {
      let k = 0;
      for (const id of p.ids) { const x = state.tx.find((y) => y.id === id); if (x && x.type !== 'transfer') { x.category = p.category; delete x.sub; x.aiOk = now; M.touch(x, now); k++; } }
      if (!k) throw new Error('Those records are gone.');
      return { text: `${k} record${k === 1 ? '' : 's'} moved` };
    }
    case 'propose_merge_names': {
      let k = 0;
      for (const id of p.ids) { const x = state.tx.find((y) => y.id === id); if (x) { x.note = p.to; M.touch(x, now); k++; } }
      if (!k) throw new Error('Those records are gone.');
      return { text: `${k} note${k === 1 ? '' : 's'} renamed` };
    }
    case 'propose_move_money': {
      const tx = { id: M.uid(), createdAt: now, updatedAt: now, ...p.tx, by: 'ai' };
      state.tx.push(tx);
      return { text: 'Transfer added', txId: tx.id };
    }
    case 'propose_remember': {
      const list = Array.isArray(state.settings.coachNotes) ? state.settings.coachNotes : (state.settings.coachNotes = []);
      list.push({ id: `n${now.toString(36)}${(seq++).toString(36)}`, text: p.note, at: now, updatedAt: now });
      state.settings.updatedAt = now;
      return { text: 'Remembered' };
    }
    case 'propose_forget':
      if (!coachNotes(state).some((x) => x.id === p.id)) throw new Error('That note is already forgotten.');
      forgetNote(state, p.id, now);
      return { text: 'Forgotten' };
    case 'propose_plan': {
      const list = Array.isArray(state.settings.coachPlans) ? state.settings.coachPlans : (state.settings.coachPlans = []);
      const id = `pl${now.toString(36)}${(seq++).toString(36)}`;
      list.push({ id, title: p.title, steps: p.steps.map((st, i) => ({ id: `${id}s${i}`, text: st.text, due: st.due || '', done: 0 })), at: now, updatedAt: now, doneAt: 0 });
      state.settings.updatedAt = now;
      return { text: 'Plan saved: find it on the coach page' };
    }
    case 'propose_planned_buy': {
      const plan = addPlan(state, { ...p.plan, currency: state.settings.currency }, { id: M.uid(), now, today: new Date(now).toISOString().slice(0, 10) });
      plan.by = 'ai';
      return { text: 'Planned buy added (see Plan → Planned)' };
    }
    default:
      throw new Error(`Unknown proposal ${p.name}`);
  }
}

/** Owner edits to memory and plans (synced lists: id + updatedAt, deletions in state.deleted). */
const gone = (state, id, now) => { if (!state.deleted || typeof state.deleted !== 'object') state.deleted = {}; state.deleted[id] = now; };
export function forgetNote(state, id, now = Date.now()) {
  state.settings.coachNotes = coachNotes(state).filter((x) => x.id !== id);
  gone(state, id, now);
  state.settings.updatedAt = now;
}
export function editNote(state, id, text, now = Date.now()) {
  const x = coachNotes(state).find((y) => y.id === id);
  const t = clip(text, 200);
  if (!x || !t) return false;
  x.text = t;
  x.updatedAt = now;
  state.settings.updatedAt = now;
  return true;
}
export function addNote(state, text, now = Date.now()) {
  const t = clip(text, 200);
  if (!t) return false;
  (Array.isArray(state.settings.coachNotes) ? state.settings.coachNotes : (state.settings.coachNotes = [])).push({ id: `n${now.toString(36)}${(seq++).toString(36)}`, text: t, at: now, updatedAt: now });
  state.settings.updatedAt = now;
  return true;
}
export function tickStep(state, planId, stepId, done, now = Date.now()) {
  const p = coachPlans(state).find((x) => x.id === planId);
  const st = p?.steps.find((x) => x.id === stepId);
  if (!st) return false;
  st.done = done ? now : 0;
  p.doneAt = p.steps.every((x) => x.done) ? now : 0;
  p.updatedAt = now;
  state.settings.updatedAt = now;
  return true;
}
export function removePlan(state, planId, now = Date.now()) {
  state.settings.coachPlans = coachPlans(state).filter((x) => x.id !== planId);
  gone(state, planId, now);
  state.settings.updatedAt = now;
}
/** Plan steps whose day has come and that aren't done: [{plan, step}]. */
export function dueSteps(state, today) {
  return coachPlans(state).filter((p) => !p.doneAt).flatMap((p) => p.steps.filter((st) => !st.done && st.due && st.due <= today).map((step) => ({ plan: p, step })));
}

/** timeline_at in the AI's units (whole units, not bani). */
function timelineTool(state, today, date) {
  const r = timelineAt(state, today, date);
  if (r.error) return r;
  return { date: r.date, currency: state.settings.currency, spending_money: n(r.spending), all_money: n(r.total), likely_range: { low: n(r.low), high: n(r.high) },
    due_that_day: r.events.map((e) => ({ what: e.label, amount: n(e.amount || e.all), kind: e.kind })), lowest_until_then: { date: r.lowest.date, spending_money: n(r.lowest.value) } };
}

/** afford_check: js/lifeevents.js affordCheck, in whole units. */
function affordTool(state, input, today) {
  const price = toBani(input.price);
  if (!(price > 0)) return { error: 'price must be a positive amount' };
  if (input.month != null && !isMonth(input.month)) return { error: 'month must be YYYY-MM' };
  const r = affordAhead(state, today, { amount: price, month: input.month || null });
  const pt = (p) => (p ? { month: p.key, money: n(p.value) } : null);
  return {
    currency: state.settings.currency,
    price: n(price), month: r.month, ok: r.ok, answer: r.text,
    too_far: r.far, not_enough_records: r.noPace,
    lowest_before: pt(r.lowestBefore), lowest_after: pt(r.lowestAfter),
    goes_under_zero_in: r.belowZero, already_under_zero_in: r.alreadyBelow,
    main_goal: r.goal?.name || null, main_goal_weeks_later: r.goalDelayWeeks,
    best_month: r.bestMonth ? { month: r.bestMonth.key, lowest: n(r.bestMonth.lowest) } : null,
    this_month: r.now ? { verdict: r.now.verdict, safe_today_after: n(r.now.after?.leftToday || 0) } : null,
    life_events_on: lifeEvents(state).filter((e) => e.on !== false).map((e) => e.name),
  };
}

/** Runs a READ tool. */
export function runReadTool(state, name, input = {}, today) {
  if (name === 'timeline_at') return timelineTool(state, today, input?.date);
  if (name === 'plan_summary') return { text: planText(state, today, { days: Math.max(7, Math.min(90, Math.round(Number(input?.days) || 30))) }) };
  if (name === 'find_records') return findRecords(state, input || {});
  if (name === 'month_summary') return monthTool(state, input?.month);
  if (name === 'wealth_snapshot') return wealthTool(state, today);
  if (name === 'categories_and_accounts') return catsAndAccounts(state);
  if (name === 'afford_check') return affordTool(state, input || {}, today);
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
    messages: cacheTail(dropOldThinking(history)),
    tools: toolDefs('claude'),
    thinking: { type: 'adaptive' },
    output_config: { effort },
    // A declined answer is retried on another Claude model (Haiku has no server-side fallback).
    ...(/^claude-haiku/.test(model || '') ? {} : { fallbacks: 'default' }),
  };
}

/**
 * Claude ties each thinking block to the exact instructions it was written with. The data summary and
 * the memory are part of those and change between questions (a new record, a fact it remembered), so
 * thinking from earlier questions would be refused ("bound to a different conversation"). Only the
 * current question's thinking goes back (it is needed between its tool calls); the words stay.
 */
export function dropOldThinking(history) {
  const isQuestion = (m) => m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b.type === 'text');
  let start = -1;
  for (let i = history.length - 1; i >= 0; i--) if (isQuestion(history[i])) { start = i; break; }
  return history.map((m, i) => {
    if (i >= start || m.role !== 'assistant' || !Array.isArray(m.content)) return m;
    const content = m.content.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking');
    if (content.length === m.content.length) return m;
    return { ...m, content: content.length ? content : [{ type: 'text', text: '(…)' }] };
  });
}

/** The conversation so far is cached too (Claude): each follow-up reads it at a tenth of the price. */
export function cacheTail(history) {
  const h = [...history];
  const last = h.at(-1);
  if (!last || last.role !== 'user' || !Array.isArray(last.content) || !last.content.length) return h;
  const blocks = last.content.map((b, i) => (i === last.content.length - 1 && (b.type === 'text' || b.type === 'tool_result') ? { ...b, cache_control: { type: 'ephemeral' } } : b));
  h[h.length - 1] = { ...last, content: blocks };
  return h;
}

export const userMessage = (provider, text, image = null) => {
  if (!image?.data) return provider === 'gemini' ? { role: 'user', parts: [{ text }] } : openaiLike(provider) ? { role: 'user', content: text } : { role: 'user', content: [{ type: 'text', text }] };
  const mime = /^image\/(png|jpeg|webp|gif)$/.test(image.mime) ? image.mime : 'image/jpeg';
  if (provider === 'gemini') return { role: 'user', parts: [{ inline_data: { mime_type: mime, data: image.data } }, { text }] };
  if (openaiLike(provider)) return { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:${mime};base64,${image.data}` } }, { type: 'text', text }] };
  return { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime, data: image.data } }, { type: 'text', text }] };
};
/** The photo is sent once; the kept chat says "(photo)" instead, so it stays small. */
export function dropImages(history) {
  const isImg = (b) => b && (b.type === 'image' || b.type === 'image_url' || b.inline_data);
  return history.map((m) => {
    const list = Array.isArray(m.content) ? m.content : Array.isArray(m.parts) ? m.parts : null;
    if (!list || !list.some(isImg)) return m;
    const kept = list.map((b) => (isImg(b) ? (m.parts ? { text: '(a photo was attached)' } : { type: 'text', text: '(a photo was attached)' }) : b));
    return m.parts ? { ...m, parts: kept } : { ...m, content: kept };
  });
}

/**
 * The newest part of a conversation, at most `max` messages, for keeping on the device. It
 * starts at one of your questions: cut anywhere else it could begin with a tool's answer whose
 * call is gone, and the AI service would refuse every next question in that chat.
 */
export function trimHistory(history, max = 60) {
  const h = Array.isArray(history) ? history : [];
  const isQuestion = (m) => m?.role === 'user' && (typeof m.content === 'string'
    || (Array.isArray(m.content) && !m.content.some((b) => b.type === 'tool_result'))
    || (Array.isArray(m.parts) && !m.parts.some((p) => p.functionResponse)));
  for (let i = Math.max(0, h.length - max); i < h.length; i++) if (isQuestion(h[i])) return i ? h.slice(i) : h;
  return [];
}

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

/** The model's turn as plain words, in each provider's shape. */
const wordsMessage = (provider, text) => (provider === 'gemini' ? { role: 'model', parts: [{ text }] } : openaiLike(provider) ? { role: 'assistant', content: text } : { role: 'assistant', content: [{ type: 'text', text }] });
/** Sent when the AI stopped without writing anything: the owner would see only a card. */
export const NUDGE = '(The app: you have not written an answer yet; I see nothing but cards and buttons. Answer my question now in words, the most important thing first. Call suggest_replies again if you like.)';
/** Adds the app's words to the owner's side of the conversation (after tool results if they are last). */
function addWords(provider, h, text) {
  const last = h.at(-1);
  if (openaiLike(provider) || !last || last.role !== 'user') { h.push(provider === 'gemini' ? { role: 'user', parts: [{ text }] } : { role: 'user', content: openaiLike(provider) ? text : [{ type: 'text', text }] }); return; }
  if (provider === 'gemini') h[h.length - 1] = { ...last, parts: [...(last.parts || []), { text }] };
  else h[h.length - 1] = { ...last, content: [...(typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content || []), { type: 'text', text }] };
}
/** An answer with no words and no tool call: every service refuses it inside a conversation. */
function emptyAnswer(provider, m) {
  if (!m) return false;
  if (provider === 'gemini') return m.role === 'model' && !(m.parts || []).some((p) => p.functionCall || (typeof p.text === 'string' && !p.thought && p.text.trim()));
  if (openaiLike(provider)) return m.role === 'assistant' && !m.tool_calls?.length && !(typeof m.content === 'string' ? m.content.trim() : m.content?.length);
  return m.role === 'assistant' && Array.isArray(m.content) && !m.content.some((b) => b.type === 'tool_use' || (b.type === 'text' && String(b.text || '').trim()));
}

/**
 * One question to the coach, with the tool loop. `send(body)` returns the provider's JSON
 * (or throws). Nothing in `state` changes here: proposals and questions come back for the
 * screen to show. Returns { history, text, proposals, questions, stop }.
 */
export async function runTurn({ state, today, provider, model, effort, history = [], text, image = null, send, rateOf, maxSteps = MAX_STEPS, now = () => Date.now(), price = null, onStep = null }) {
  const tell = (e) => { try { onStep?.(e); } catch { /* the screen's problem, not the turn's */ } };
  const t0 = now();
  let usage = { ...ZERO_USAGE };
  let cost = 0;
  let served = model;
  let exact = provider === 'openrouter'; // every step's cost came from OpenRouter itself
  const h = [...history, userMessage(provider, withPlaybook(text), image)]; // with the checklist for this kind of question
  const system = systemPrompt(state, today);
  const context = dataContext(state, today);
  const proposals = [];
  const questions = [];
  const said = [];
  const cards = [];
  let replies = [];
  const sources = [context];
  let stop = 'end';
  let nudged = false;
  let retried = false;
  for (let step = 0; step < maxSteps; step++) {
    // A streaming `send` reports the words as they come (onText); the full answer comes back as usual.
    const onText = (t) => { if (t) tell({ type: 'text', text: [...said, t].join('\n\n') }); };
    const r = readResponse(provider, await send(requestBody(provider, { model, system, context, history: h, effort: effort || modelInfo(model)?.effort || 'high' }), { onText }));
    // A declined answer may be finished by a fallback model: price each step by the model that answered.
    const by = modelInfo(r.served) ? r.served : model;
    if (by !== model) served = by;
    usage = addUsage(usage, r.usage || ZERO_USAGE);
    // OpenRouter says what the answer cost; otherwise it is worked out from the price list.
    if (r.cost == null) exact = false;
    cost += r.cost ?? costOf(by, r.usage, price);
    h.push(r.message);
    if (r.text) { said.push(r.text); tell({ type: 'text', text: said.join('\n\n') }); }
    stop = r.stop;
    // Finished with cards or buttons but not a word to the owner: ask once more for the answer itself.
    if (r.stop === 'end' && !said.length && !nudged && step < maxSteps - 1) {
      nudged = true;
      if (emptyAnswer(provider, h.at(-1))) h.pop();
      addWords(provider, h, NUDGE);
      continue;
    }
    // "I can't see…" about something the app gives it: once more, with a reminder of what it has (js/coachbrain.js).
    if (r.stop === 'end' && !retried && step < maxSteps - 1) { const fix = retryNote(r.text, TOOLS); if (fix) { retried = true; said.pop(); addWords(provider, h, fix); continue; } }
    if (r.stop !== 'tool') break;
    const results = r.calls.map((c) => {
      const def = TOOL[c.name];
      if (!def) return { id: c.id, name: c.name, output: { error: 'unknown tool' }, error: true };
      tell({ type: 'tool', name: c.name, label: stepLabel(c.name, c.input) });
      try {
        if (def.kind === 'read') {
          const output = runReadTool(state, c.name, c.input, today);
          sources.push(JSON.stringify(output));
          return { id: c.id, name: c.name, output };
        }
        if (c.name === 'suggest_replies') {
          replies = (Array.isArray(c.input?.replies) ? c.input.replies : []).map((x) => clip(x, 60)).filter(Boolean).slice(0, 4);
          return { id: c.id, name: c.name, output: { shown: replies.length } };
        }
        if (c.name === 'show_card') {
          const card = cardSpec(c.input);
          if (!card) return { id: c.id, name: c.name, output: { error: 'unknown card kind' }, error: true };
          cards.push(card);
          // The card's numbers count as said by the app, so the check below knows them.
          try { sources.push(JSON.stringify(cardData(state, card, today))); } catch { /* drawn later anyway */ }
          return { id: c.id, name: c.name, output: { shown: true, note: 'The card is under your message. Don\'t repeat all its numbers, but do say in your words what it means for the owner.' } };
        }
        if (def.kind === 'ask') {
          const t = state.tx.find((x) => x.id === c.input?.id);
          if (!t) return { id: c.id, name: c.name, output: { error: `no record with id ${c.input?.id}` }, error: true };
          questions.push({ id: `ai:${t.id}`, kind: 'ai', txIds: [t.id], text: clip(c.input.question, 200) });
          return { id: c.id, name: c.name, output: { shown: true, note: 'The question is on the owner\'s screen; their answer comes later.' } };
        }
        const chk = checkProposal(state, c.name, c.input, { rateOf, today });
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
  // Copies of the app's filler from an older turn ("(…)", "[the app showed…]") are not words for the owner.
  let out = said.map((t) => t.replace(/^\s*(\(…\)|\(\.\.\.\)|\[the app showed[^\]]*\]|\[no answer\])\s*$/gm, '').trim()).filter(Boolean).join('\n\n');
  if (stop === 'refusal') out = out || 'The AI declined to answer this one. Try asking it another way.';
  if (stop === 'steps' && !out) out = 'That took too many steps. Ask a narrower question.';
  // The kept conversation must be one the AI takes back at the next question: it ends on the
  // model's turn, every tool call has its result, and no answer is empty. Out of steps: the last
  // tool round stays (calls with their results) and the closing words are added as the answer.
  if (stop === 'steps' && h.length && (h.at(-1).role === 'user' || h.at(-1).role === 'tool')) h.push(wordsMessage(provider, out));
  while (h.length && (h.at(-1).role === 'user' || h.at(-1).role === 'tool')) h.pop();
  // Nothing more to say after the reply buttons, or declined without a word: kept as words.
  if (h.length > history.length && emptyAnswer(provider, h.at(-1))) h[h.length - 1] = wordsMessage(provider, said.length ? '[the app showed your cards and reply buttons]' : out || '[no answer]');
  const conf = splitConfidence(out);
  out = conf.text;
  const unchecked = uncheckedNumbers(out, sources);
  // "Sure" with numbers the records don't have is at most "fairly sure".
  const confidence = conf.confidence && unchecked.length && conf.confidence.level === 'sure' ? { ...conf.confidence, level: 'fairly' } : conf.confidence;
  return { history: image ? dropImages(h) : h, text: out, confidence, proposals, questions, cards, replies, unchecked, stop, usage, cost, exact, ms: now() - t0, model: served };
}

// ---------- What the screen shows while it works, cards, and the number check ----------

const monthWord = (m) => { try { const [y, mo] = m.split('-').map(Number); return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][mo - 1]} ${y}`; } catch { return m; } };
/** "Looking at November 2026…" while a tool runs. */
export function stepLabel(name, input = {}) {
  const i = input || {};
  switch (name) {
    case 'find_records': return `Searching your records${i.text ? ` for "${clip(i.text, 30)}"` : i.category ? ` in ${clip(i.category, 30)}` : ''}`;
    case 'month_summary': return `Looking at ${isMonth(i.month) ? monthWord(i.month) : 'the month'}`;
    case 'wealth_snapshot': return 'Checking your whole picture';
    case 'categories_and_accounts': return 'Reading your categories and accounts';
    case 'afford_check': return `Checking if you can afford it${isMonth(i.month) ? ` in ${monthWord(i.month)}` : ''}`;
    case 'show_card': return 'Drawing a card';
    case 'suggest_replies': return 'Writing reply buttons';
    case 'ask_about_record': return 'Noting a question about a record';
    case 'propose_remember': return 'Noting something to remember';
    case 'propose_plan': return 'Writing a plan';
    case 'timeline_at': return `Looking ahead to ${isDay(i.date) ? i.date : 'that day'}`;
    case 'plan_summary': return 'Reading your plan';
    case 'propose_planned_buy': return 'Planning a buy';
    default: return name.startsWith('propose_') ? 'Preparing a change for you' : 'Working';
  }
}

/** A card the AI asked for, cleaned. The numbers are drawn from the records when shown. */
export function cardSpec(input = {}) {
  const kinds = ['month', 'categories', 'trend', 'records', 'goals', 'plan', 'afford', 'whatif', 'payday', 'numbers'];
  if (!kinds.includes(input?.kind)) return null;
  const c = { kind: input.kind };
  if (input.kind === 'afford') {
    const price = toBani(input.price);
    if (!(price > 0)) return null;
    c.price = price;
    if (isDay(input.date)) c.date = input.date;
  }
  if (isMonth(input.month)) c.month = input.month;
  if (input.kind === 'trend') c.months = Math.max(3, Math.min(24, Math.round(Number(input.months) || 12)));
  for (const k of ['text', 'category']) if (input[k]) c[k] = clip(input[k], 60);
  for (const k of ['from', 'to']) if (isDay(input[k])) c[k] = input[k];
  if (input.title) c.title = clip(input.title, 60);
  if (input.kind === 'numbers') {
    const ids = (Array.isArray(input.metrics) ? input.metrics : []).filter((x) => METRICS[x]);
    if (!ids.length) return null;
    c.metrics = [...new Set(ids)].slice(0, 3);
  }
  return c;
}

/**
 * The figures a "numbers" card can show (the AI names them, the app works them out):
 * [label, value(state, today), kind] with kind 'money' (bani), 'pct' (0-1) or 'months'.
 */
const last3 = (state, today) => [1, 2, 3].map((i) => M.personalMonth(state, addMonths(monthKey(today), -i))).filter((p) => p.personalIncome || p.personalSpent);
const avgOf = (list, f) => (list.length ? Math.round(list.reduce((a, p) => a + f(p), 0) / list.length) : null);
export const METRICS = {
  all_money: ['All your money', (st) => M.totalBalance(st).total, 'money'],
  safe_today: ['Safe to spend today', (st, t) => Math.max(0, safeToSpend(st, t)?.leftToday ?? 0), 'money'],
  spent_month: ['Spent this month', (st, t) => M.personalMonth(st, monthKey(t)).personalSpent, 'money'],
  income_month: ['Income this month', (st, t) => M.personalMonth(st, monthKey(t)).personalIncome, 'money'],
  kept_month: ['Kept this month', (st, t) => M.personalMonth(st, monthKey(t)).kept, 'money'],
  savings_rate: ['Savings rate', (st, t) => M.personalMonth(st, monthKey(t)).rate, 'pct'],
  work_income_month: ['Work income this month', (st, t) => M.personalMonth(st, monthKey(t)).workIncome, 'money'],
  avg_income: ['Income a month (last 3)', (st, t) => avgOf(last3(st, t), (p) => p.personalIncome), 'money'],
  avg_spent: ['Spent a month (last 3)', (st, t) => avgOf(last3(st, t), (p) => p.personalSpent), 'money'],
  avg_work_income: ['Work income a month (last 3)', (st, t) => avgOf(last3(st, t), (p) => p.workIncome), 'money'],
  runway: ['Months your money covers', (st, t) => { const sp = avgOf(last3(st, t), (p) => p.personalSpent); return sp > 0 ? M.totalBalance(st).total / sp : null; }, 'months'],
  emergency_target: ['Emergency fund target', (st, t) => M.emergencyTarget(st, t), 'money'],
};
/** One "numbers" card: [{ id, label, value, kind }] (value null when it can't be worked out). */
export function metricValues(state, ids, today) {
  return (ids || []).filter((id) => METRICS[id]).map((id) => {
    const [label, f, kind] = METRICS[id];
    let value = null;
    try { value = f(state, today); } catch { value = null; }
    return { id, label, value: Number.isFinite(value) ? value : null, kind };
  });
}

/** The numbers behind a card (bani), from the app's own functions. */
export function cardData(state, c, today) {
  const key = c.month || monthKey(today);
  if (c.kind === 'numbers') return { rows: metricValues(state, c.metrics, today) };
  if (c.kind === 'month') {
    const s = M.monthSummary(state, key);
    return { month: key, income: s.income, spent: s.expense, kept: s.net, rate: s.savingsRate };
  }
  if (c.kind === 'categories') {
    const s = M.monthSummary(state, key);
    const rows = (s.byCategory || []).map((c) => ({ id: c.id, name: catName(state, c.id), value: c.amount, budget: M.category(state, c.id)?.budget || 0 })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
    return { month: key, total: s.expense, rows: rows.slice(0, 8), more: Math.max(0, rows.length - 8) };
  }
  if (c.kind === 'trend') {
    const points = [];
    for (let i = c.months - 1; i >= 0; i--) { const m = addMonths(monthKey(today), -i); const s = M.monthSummary(state, m); points.push({ month: m, income: s.income, spent: s.expense }); }
    return { points };
  }
  if (c.kind === 'records') {
    const r = findRecords(state, { text: c.text, category: c.category, from: c.from, to: c.to, limit: 12 });
    return { count: r.count, net: toBani(r.net_in_main), ids: r.records.map((x) => x.id) };
  }
  if (c.kind === 'goals') {
    return { goals: (state.goals || []).filter((g) => !g.archived).map((g) => { let st = {}; try { st = M.goalStatus(state, today, g) || {}; } catch { st = {}; } return { id: g.id, name: g.name, emoji: g.emoji || '🎯', target: st.target ?? g.target ?? 0, saved: st.current ?? g.saved ?? 0, done: !!g.doneAt }; }) };
  }
  if (c.kind === 'plan') return { plans: coachPlans(state).filter((p) => !p.doneAt).map((p) => p.id) };
  if (c.kind === 'afford') return affordCard(state, today, c.price, c.date && c.date > today ? c.date : today);
  if (c.kind === 'whatif') return whatIfMonth(state, today, { cuts: c.cuts || {}, extra: c.extra || 0 });
  if (c.kind === 'payday') return paydayPlan(state, today) || { none: true };
  return {};
}

// Numbers in the answer that appear nowhere in what the app gave the AI (records, cards,
// summaries): shown as a small warning, so a made-up figure doesn't pass as a fact.
const NUM_RE = /(?<![\w.,])(\d{1,3}(?:[ \u00a0\u202f,]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\w%])/g;
const numsIn = (text) => {
  const out = [];
  for (const m of String(text || '').matchAll(NUM_RE)) {
    const whole = Number(m[1].replace(/[ \u00a0\u202f,]/g, ''));
    const v = m[2] ? Number(`${whole}.${m[2]}`) : whole;
    if (Number.isFinite(v)) out.push({ v, raw: m[0] });
  }
  return out;
};
export function uncheckedNumbers(text, sources = []) {
  const known = new Set();
  for (const src of sources) for (const { v } of numsIn(src)) { known.add(Math.round(v)); known.add(Math.round(v / 100)); }
  // Amounts in bani inside JSON ("123456" = 1 234.56): their whole part counts too.
  const near = (v) => { const r = Math.round(v); for (const k of [r, r - 1, r + 1]) if (known.has(k)) return true; return false; };
  const out = [];
  for (const { v, raw } of numsIn(text)) {
    if (v < 100) continue; // small numbers: days, counts, percents
    if (v >= 1900 && v <= 2100 && !/\s/.test(raw)) continue; // a year
    if (near(v)) continue;
    // "about 242 000": a rounded figure is fine when a known number rounds to it.
    const step = v >= 100000 ? 1000 : v >= 10000 ? 100 : 10;
    if (v % step === 0 && [...known].some((k) => Math.abs(k - v) < step / 2 + 1)) continue;
    // "about 43 000" for 43 096 and 43 400: a round figure (two zeros or more) within 3% of a known one.
    if (v % 100 === 0 && [...known].some((k) => k > 0 && Math.abs(k - v) <= k * 0.03)) continue;
    if (!out.includes(raw.trim())) out.push(raw.trim());
  }
  return out.slice(0, 5);
}

// ---------- The coach on its own: weekly review, month review, limit alert ----------

/** The cheapest model of a provider (background jobs); Other keeps your model. */
export function cheapModel(provider, current = '') {
  const list = modelsOf(provider).slice().sort((a, b) => a.tier - b.tier);
  return list[0]?.id || current;
}
const isoWeek = (d) => { const t = new Date(`${d}T12:00:00Z`); const day = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - day + 3); const y = t.getUTCFullYear(); const w1 = new Date(Date.UTC(y, 0, 4)); return `${y}-W${String(1 + Math.round(((t - w1) / 86400000 - 3 + ((w1.getUTCDay() + 6) % 7)) / 7)).padStart(2, '0')}`; };
/** What the coach should write by itself now, if anything: { kind, key, title, prompt } or null. */
export function autoDue(state, today, meta = {}) {
  if (!state?.tx?.length) return null;
  const key = monthKey(today);
  const day = Number(today.slice(8));
  const prev = addMonths(key, -1);
  if (day <= 7 && meta.autoMonth !== key && state.tx.some((t) => t.date?.startsWith(prev))) {
    return { kind: 'month', key, title: `Your ${monthWord(prev)} in review`, prompt: `Write my review of ${monthWord(prev)} (${prev}). Show the month card and the categories card for ${prev}. In under 150 words: how it went against the month before, the biggest win, the biggest leak, and the ONE thing to change in ${monthWord(key)}. End with suggest_replies.` };
  }
  const lim = state.settings?.limit;
  if (lim?.on && lim.amount > 0 && day < 25 && meta.autoLimit !== key) {
    let st = null;
    try { st = limitStatus(state, today); } catch { st = null; }
    if (st && st.spent >= lim.amount * 0.8) return { kind: 'limit', key, title: 'Spending limit check', prompt: `I have used ${Math.round((st.spent / lim.amount) * 100)}% of my spending limit and it is day ${day}. Look at what I spent this month, show the categories card, and tell me in under 100 words exactly what to skip until the month ends. End with suggest_replies.` };
  }
  const week = isoWeek(today);
  const weekAgo = addDays(today, -7);
  if (meta.autoWeek !== week && state.tx.some((t) => t.date >= weekAgo && t.date <= today)) {
    return { kind: 'week', key: week, title: `Weekly review · ${today}`, prompt: `Write my weekly review for the 7 days up to ${today}. In under 120 words: what I spent and on what, whether I am on track this month, how my plans are going (due steps), and ONE thing to do this week. Show one card if it helps. End with suggest_replies.` };
  }
  return null;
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

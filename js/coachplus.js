// The coach's helpers that need no AI (pure, tested in tests/coachplus.test.js):
// nudges it raises by itself (payday plan, spending spike, a bill the card can't
// cover), the numbers behind its "Can I afford it?", "What if" and payday cards,
// what a question will cost before it is sent, the answer read as it streams
// (Claude), and undoing one accepted change.

import { convert, pairRate } from './fx.js';
import { forRange } from './archive.js';
import { countsAsIncome, countsAsSpending, signed } from './catshare.js';
import { fxFee, withFee } from './fees.js';
import * as M from './model.js';
import { expandSplits } from './splits.js';
import { safeToSpend, isEveryday } from './safespend.js';
import { upcomingItems, dueItems } from './recurring.js';
import { addDays, addMonths, daysInMonth, monthKey } from './dates.js';
import { affordCheck } from './afford.js';
import { modelInfo, modelsOf, costOf, pickAuto } from './ai.js';

const lei = (x) => Math.round(x / 100) * 100; // whole lei
const catName = (state, id) => M.category(state, id)?.name || 'Other';
const accName = (state, id) => state.settings.accounts.find((a) => a.id === id)?.name || 'an account';

// ---------- Payday plan ----------
/**
 * Money came in during the last 3 days (a salary, a client paying): how to split it.
 * Bills before the next income first, then this month's savings, then a small buffer,
 * the rest to live on. Null when nothing big came in.
 */
export function paydayPlan(state, today) {
  const from = addDays(today, -2);
  const key = monthKey(today);
  let usual = 0;
  try { usual = M.expectedIncome(state, key); } catch { usual = 0; }
  const big = state.tx.filter((t) => countsAsIncome(t) && t.date >= from && t.date <= today)
    .sort((a, b) => M.B(b) - M.B(a))[0];
  if (!big) return null;
  const amount = M.B(big);
  if (amount < Math.max(100000, usual * 0.3)) return null; // at least 1 000 and a real share of a month
  let sf = null;
  try { sf = safeToSpend(state, today); } catch { sf = null; }
  const jar = M.savingsJar(state);
  const pct = jar?.savings ? jar.pct : 20;
  let left = amount;
  const take = (v) => { const x = Math.max(0, Math.min(left, lei(v))); left -= x; return x; };
  const bills = take(sf?.billsTotal || 0);
  const savings = take(sf?.savingsLeft > 0 ? sf.savingsLeft : (amount * pct) / 100);
  const buffer = take(amount * 0.1);
  const spending = left;
  const parts = [
    { key: 'bills', label: 'Bills before the next income', amount: bills },
    { key: 'savings', label: 'Savings', amount: savings },
    { key: 'buffer', label: 'Buffer for surprises', amount: buffer },
    { key: 'spending', label: 'To live on', amount: spending },
  ].filter((p) => p.amount > 0);
  return { id: big.id, date: big.date, note: big.note || catName(state, big.category), amount, parts, savingsPct: pct, payday: sf?.payday || null };
}

// ---------- Spending spikes ----------
/**
 * Everyday categories running well above your usual pace this month: at least 40% and
 * 300 more than the last 3 months at this point of the month. Biggest first.
 */
export function spikes(state, today) {
  const key = monthKey(today);
  const day = Number(today.slice(8));
  if (day < 6) return [];
  const share = day / daysInMonth(key);
  const sum = (m, upTo = null) => {
    const out = {};
    for (const t of state.tx) {
      if (!t.date?.startsWith(m) || (upTo && t.date > upTo) || !isEveryday(state, t)) continue;
      out[t.category] = (out[t.category] || 0) + M.B(t) * (t.type === 'income' ? -1 : 1);
    }
    return out;
  };
  const now = sum(key, today);
  const past = [1, 2, 3].map((i) => sum(addMonths(key, -i)));
  const out = [];
  for (const [cat, spent] of Object.entries(now)) {
    const months = past.filter((p) => p[cat] > 0);
    if (months.length < 2) continue; // not enough history to call it unusual
    const usual = Math.round((months.reduce((a, p) => a + p[cat], 0) / months.length) * share);
    if (usual > 0 && spent >= usual * 1.4 && spent - usual >= 30000) {
      out.push({ category: cat, name: catName(state, cat), spent, usual, pct: Math.round((spent / usual - 1) * 100) });
    }
  }
  return out.sort((a, b) => (b.spent - b.usual) - (a.spent - a.usual));
}

// ---------- A bill the card can't cover ----------
/**
 * Scheduled bills due today or in the next 2 days whose account holds less than the bill,
 * with the account that could cover the gap (same currency, most money, not the bill's).
 */
export function billChecks(state, today) {
  const bal = M.accountBalances(state, today);
  const base = state.settings.currency;
  const rates = M.knownRates(state);
  const accounts = state.settings.accounts.filter(a => !a.archived);
  const free = { ...bal };
  const kept = (a) => (a.savings || a.kind === 'savings' || a.kind === 'business' || a.kind === 'crypto' || a.id === state.settings.savingsAccount || a.id === state.settings.pay?.buffer ? 1 : 0);
  // Late bills not paid yet count too (they still have to leave the account), then today's and the next two days'.
  const items = [...dueItems(state,today), ...upcomingItems(state,today,2)];
  const bills = [];
  for (const {rule,on,amount} of items) {
    const acc = accounts.find(a => a.id === rule.account);
    if (!acc || rule.type === 'income') continue;
    const currency = acc.currency || base;
    const source = rule.currency || base;
    const raw = convert(amount,source,currency,rates);
    if (raw == null) {
      // An unknown debit means we cannot promise this account as a donor.
      free[acc.id] = 0;
      continue;
    }
    const cost = source === currency || rule.type === 'transfer' ? raw : withFee(raw,fxFee(state),false);
    free[acc.id] -= cost;
    bills.push({rule,acc,currency,date:on,amount:cost});
  }
  const out = [];
  for (const {rule,acc,currency,date,amount} of bills) {
    const has = bal[acc.id];
    bal[acc.id] -= amount;
    if (has >= amount) continue;
    const gap = amount - has;
    const short = Math.ceil(gap / 10000) * 10000;
    const from = pairRate(currency,base,rates) && accounts
      .filter(a => a.id !== acc.id && (a.currency || base) === currency && free[a.id] >= short)
      // Everyday money first (cash, another card); your savings, the Pay-yourself buffer, work money
      // or crypto only when nothing else can cover it.
      .sort((a,b) => kept(a) - kept(b) || free[b.id] - free[a.id])[0];
    if (from) free[from.id] -= short;
    out.push({ruleId:rule.id, note:rule.note || catName(state,rule.category), date,amount,currency,
      account:acc.id, accountName:acc.name, has,gap,short,from:from?.id || null,fromName:from?.name || ''});
  }
  return out;
}

export function coverTransfer(state, check, today, now = Date.now()) {
  const rate = pairRate(check.currency,state.settings.currency,M.knownRates(state));
  if (!rate || !check.from) return null;
  return M.touch({ id:M.uid(), createdAt:now, type:'transfer', date:today, amount:check.short,
    currency:check.currency, rate, base:Math.round(check.short * rate), from:check.from, to:check.account,
    note:`For ${check.note}` },now);
}

// ---------- "Can I afford it?" and "What if" ----------
/** The afford card: the verdict and what the purchase does (from js/afford.js). */
export function affordCard(state, today, price, date = today) {
  const r = affordCheck(state, today, { price, date });
  return {
    price, date: r.date, verdict: r.verdict, tone: r.tone,
    safeBefore: Math.max(0, r.before.perDay), safeAfter: Math.max(0, r.after.perDay),
    endLeft: r.endLeft, tightUntil: r.tightUntil, overLimit: r.overLimit,
    goals: r.goals.filter((g) => g.weeks).slice(0, 3), when: r.when?.text || '',
  };
}

/**
 * This month projected to its end, with "spend X% less on a category" and "add income".
 * Everyday categories keep their pace for the days left; bills count as they are.
 */
export function whatIfMonth(state, today, { cuts = {}, extra = 0 } = {}) {
  const key = monthKey(today);
  const day = Number(today.slice(8));
  const days = daysInMonth(key);
  const s = M.monthSummary(state, key);
  let expected = 0;
  try { expected = M.expectedIncome(state, key); } catch { expected = 0; }
  const income = Math.max(s.income, expected);
  const every = {};
  let other = 0;
  for (const t of expandSplits(state.tx)) {
    if (!t.date?.startsWith(key) || t.date > today) continue;
    if (!countsAsSpending(t)) continue;
    const v = signed(t, M.B(t));
    if (isEveryday(state, t)) every[t.category] = (every[t.category] || 0) + v;
    else other += v;
  }
  const rows = Object.entries(every).map(([id, spent]) => {
    const pace = Math.round((spent / day) * days);
    const cut = Math.max(-90, Math.min(90, Number(cuts[id]) || 0));
    const projected = Math.round(spent + (pace - spent) * (1 - cut / 100)); // cut 20 = 20% less from now on
    return { id, name: catName(state, id), spent, pace, cut, projected };
  }).sort((a, b) => b.pace - a.pace);
  const base = rows.reduce((a, r) => a + r.pace, 0) + other;
  const projected = rows.reduce((a, r) => a + r.projected, 0) + other;
  return { month: key, income, extra, base, projected, keptBase: income - base, kept: income + extra - projected, rows: rows.slice(0, 5) };
}

// ---------- What a question will cost ----------
/** Rough tokens in a text (about 4 characters each). */
export const tokensIn = (text) => Math.ceil(String(text || '').length / 4);
/**
 * About what one question costs on a model: the instructions and data (written to the
 * cache once, then read), the chat so far, a few tool rounds and the answer.
 */
export function estimateCost(modelId, { context = 0, history = 0, steps = 3, out = 900 } = {}) {
  const u = { input: history + 300 * steps, cacheWrite: context, cacheRead: context * Math.max(0, steps - 1) + history * Math.max(0, steps - 1), output: out * steps * 0.6 + 400 };
  return costOf(modelId, u);
}
/** A big job (a big plan, a deep review, a long message): worth showing the cost first. */
export function bigJob(provider, text, { auto = true, model = '' } = {}) {
  const tier = auto ? (modelInfo(pickAuto(provider, text).model)?.tier || 0) : (modelInfo(model)?.tier || 0);
  return tier >= 4 || String(text || '').length > 400;
}
/** The cost on each listed model of a provider, priciest first. */
export function costChoices(provider, sizes) {
  return modelsOf(provider).slice().sort((a, b) => b.tier - a.tier).map((m) => ({ id: m.id, name: m.name, usd: estimateCost(m.id, sizes) }));
}

/** This month's AI money against your budget: {spent, budget, share, warn, over}. */
export function budgetState(spentUsd, budget) {
  const b = Number(budget) || 0;
  if (!(b > 0)) return { spent: spentUsd, budget: 0, share: 0, warn: false, over: false };
  const share = spentUsd / b;
  return { spent: spentUsd, budget: b, share, warn: share >= 0.8, over: share >= 1 };
}

// ---------- Claude's answer as it streams ----------
/**
 * Claude streams an answer as events. This puts them back together into the same answer
 * the plain call returns: text, thinking (with its signature), tool calls (their input
 * comes in pieces of JSON), the reason it stopped and the tokens used.
 */
export function assembleStream(events) {
  let msg = { id: '', type: 'message', role: 'assistant', model: '', content: [], stop_reason: null, usage: {} };
  const json = [];
  for (const e of events) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'error') return { error: e.error || { message: 'The answer stopped with an error.' } };
    if (e.type === 'message_start') msg = { ...msg, ...e.message, content: [], usage: { ...(e.message?.usage || {}) } };
    else if (e.type === 'content_block_start') { msg.content[e.index] = { ...e.content_block }; json[e.index] = ''; }
    else if (e.type === 'content_block_delta') {
      const b = msg.content[e.index];
      const d = e.delta || {};
      if (!b) continue;
      if (d.type === 'text_delta') b.text = (b.text || '') + d.text;
      else if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + d.thinking;
      else if (d.type === 'signature_delta') b.signature = (b.signature || '') + d.signature;
      else if (d.type === 'input_json_delta') json[e.index] += d.partial_json || '';
      else if (d.type === 'citations_delta') b.citations = [...(b.citations || []), d.citation];
    } else if (e.type === 'content_block_stop') {
      const b = msg.content[e.index];
      if (b && (b.type === 'tool_use' || b.type === 'server_tool_use') && json[e.index] != null) {
        try { b.input = json[e.index] ? JSON.parse(json[e.index]) : (b.input || {}); } catch { b.input = {}; }
      }
    } else if (e.type === 'message_delta') {
      if (e.delta?.stop_reason !== undefined) msg.stop_reason = e.delta.stop_reason;
      msg.usage = { ...msg.usage, ...(e.usage || {}) };
    }
  }
  msg.content = msg.content.filter(Boolean);
  return msg;
}
/**
 * Can a streamed answer (from assembleStream) be used as it is? Yes when Claude finished it,
 * even with nothing in it: after its reply buttons it often has nothing more to say, and asking
 * again would only pay for the same nothing twice. When the stream broke off (no reason it
 * stopped): yes only if words came and no tool call (a half-written tool call has no input).
 * No: the screen asks again without streaming.
 */
export function streamUsable(msg) {
  if (!msg || msg.error || !Array.isArray(msg.content)) return false;
  if (msg.stop_reason != null) return true;
  return msg.content.some((b) => b.type === 'text' && b.text) && !msg.content.some((b) => b.type === 'tool_use');
}
/** The text written so far in a stream (for the live answer). */
export function streamText(events) {
  let out = '';
  for (const e of events) if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') out += e.delta.text;
  return out;
}
/** Server-sent events → objects: "event: x\ndata: {...}\n\n" blocks; returns [events, rest]. */
export function parseSSE(buffer) {
  const out = [];
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop();
  for (const p of parts) {
    const data = p.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') continue;
    try { out.push(JSON.parse(data)); } catch { /* a broken line is skipped */ }
  }
  return [out, rest];
}

// ---------- Undo one accepted change ----------
const LISTS = [
  ['tx', (s) => s.tx],
  ['goals', (s) => s.goals],
  ['recurring', (s) => s.recurring],
  ['invoices', (s) => s.invoices],
  ['categories', (s) => s.settings.categories],
  ['accounts', (s) => s.settings.accounts],
];
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
/** What a change can touch, copied before it is applied. */
export const snapshotOf = (state) => clone({ tx: state.tx, goals: state.goals || [], recurring: state.recurring || [], invoices: state.invoices || [], settings: state.settings });
/** What changed between the copy and now: records added, changed or removed, settings changed. */
export function changeOf(before, state) {
  const out = { lists: {}, settings: {} };
  for (const [k, get] of LISTS) {
    const was = new Map((get(before) || []).map((x) => [x.id, x]));
    const now = new Map((get(state) || []).map((x) => [x.id, x]));
    const added = [...now.keys()].filter((id) => !was.has(id));
    const changed = [...was.values()].filter((x) => now.has(x.id) && JSON.stringify(now.get(x.id)) !== JSON.stringify(x));
    const removed = [...was.values()].filter((x) => !now.has(x.id));
    if (added.length || changed.length || removed.length) out.lists[k] = { added, changed, removed };
  }
  for (const key of new Set([...Object.keys(before.settings), ...Object.keys(state.settings)])) {
    if (['categories', 'accounts', 'updatedAt'].includes(key)) continue;
    if (JSON.stringify(before.settings[key]) === JSON.stringify(state.settings[key])) continue;
    // Lists kept by id (remembered facts, plans, rules…): item by item, so undoing this change
    // later doesn't take away what was added to the same list after it.
    if (idList(before.settings[key]) && idList(state.settings[key])) {
      const was = new Map((before.settings[key] || []).map((x) => [x.id, x]));
      const now = new Map((state.settings[key] || []).map((x) => [x.id, x]));
      (out.settingLists ||= {})[key] = {
        added: [...now.keys()].filter((id) => !was.has(id)),
        changed: clone([...was.values()].filter((x) => now.has(x.id) && JSON.stringify(now.get(x.id)) !== JSON.stringify(x))),
        removed: clone([...was.values()].filter((x) => !now.has(x.id))),
      };
    } else if (before.settings[key] === undefined) (out.gone ||= []).push(key); // a setting made for the first time: undoing removes it ("undefined" does not survive being stored)
    else out.settings[key] = clone(before.settings[key]);
  }
  return out;
}
const idList = (v) => v === undefined || (Array.isArray(v) && v.every((x) => x && typeof x === 'object' && typeof x.id === 'string'));
/** Puts it back: added records go (with a deletion marker), changed and removed ones return. */
export function revertChange(state, ch, now = Date.now()) {
  for (const [k, get] of LISTS) {
    const c = ch.lists?.[k];
    if (!c) continue;
    if (!get(state)) { if (k === 'goals') state.goals = []; if (k === 'recurring') state.recurring = []; if (k === 'invoices') state.invoices = []; }
    const list = get(state);
    for (const id of c.added) {
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list.splice(i, 1);
      if (k === 'tx' || k === 'goals' || k === 'recurring' || k === 'invoices') state.deleted = { ...(state.deleted || {}), [id]: now };
    }
    for (const old of [...c.changed, ...c.removed]) {
      const i = list.findIndex((x) => x.id === old.id);
      const back = { ...old, updatedAt: now };
      if (i >= 0) list[i] = back; else list.push(back);
      if (state.deleted?.[old.id]) { const d = { ...state.deleted }; delete d[old.id]; state.deleted = d; }
    }
  }
  for (const key of ch.gone || []) delete state.settings[key];
  const keys = Object.keys(ch.settings || {});
  for (const key of keys) {
    if (ch.settings[key] === undefined) delete state.settings[key];
    else state.settings[key] = clone(ch.settings[key]);
  }
  const listKeys = Object.keys(ch.settingLists || {});
  for (const key of listKeys) {
    const c = ch.settingLists[key];
    const list = Array.isArray(state.settings[key]) ? state.settings[key].slice() : [];
    for (const id of c.added || []) {
      const i = list.findIndex((x) => x?.id === id);
      if (i >= 0) list.splice(i, 1);
      state.deleted = { ...(state.deleted || {}), [id]: now };
    }
    for (const old of [...(c.changed || []), ...(c.removed || [])]) {
      const i = list.findIndex((x) => x?.id === old.id);
      const back = { ...clone(old), updatedAt: now };
      if (i >= 0) list[i] = back; else list.push(back);
      if (state.deleted?.[old.id]) { const d = { ...state.deleted }; delete d[old.id]; state.deleted = d; }
    }
    state.settings[key] = list;
  }
  if (keys.length || listKeys.length || ch.lists?.categories || ch.lists?.accounts) state.settings.updatedAt = now;
  return state;
}

/** A transfer note for the payday plan's savings part. */
export const paydayAccounts = (state) => {
  const savings = state.settings.accounts.filter((a) => !a.archived && /sav|economi|депоз|deposit|rezerv|reserve/i.test(a.name || ''));
  return { savings: savings[0]?.id || null, savingsName: savings[0] ? accName(state, savings[0].id) : '' };
};

// ---------- The coach in Telegram ----------
/** The coach's markdown as Telegram HTML: **bold**, *italic*, `code`, headings, bullets. */
export function tgHTML(md, max = 3500) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let src = String(md || '').replace(/\u0000/g, '');
  if (src.length > max) src = `${src.slice(0, max).replace(/\s+\S*$/, '')}…`;
  // Telegram refuses a whole message when its tags cross, so `code` is set aside first (kept as
  // typed, stars and all) and put back last: bold and italic can only wrap it, never cut into it.
  return src.split('\n').map((line) => {
    const code = [];
    return esc(line)
      .replace(/`([^`\n]+)`/g, (m, c) => `\u0000${code.push(c) - 1}\u0000`)
      .replace(/^#{1,6}\s+(.*)$/, (m, t) => `<b>${t.replace(/\*\*/g, '')}</b>`)
      .replace(/^(\s*)[-*]\s+/, (m, sp) => `${sp}• `)
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<i>$2</i>')
      .replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${code[i]}</code>`);
  }).join('\n');
}
/**
 * A coach answer for Telegram with its open proposals: the text (HTML), a short list of
 * what would change, and ✓ / ✕ buttons for each (proposalButtons). `head` goes first, bold.
 * Returns { text, extra } for the bot's send.
 */
export function tgAnswer(head, text, proposals = []) {
  const open = (proposals || []).filter((p) => p && p.id).slice(0, 6);
  const top = head ? `<b>${tgHTML(head)}</b>\n\n` : '';
  const list = open.length ? `\n\n<b>${open.length === 1 ? '1 change' : `${open.length} changes`} waiting for your OK:</b>\n${open.map((p) => `• ${tgHTML(String(p.title || 'Change'))}`).join('\n')}\n<i>Nothing changes until you tap ✓.</i>` : '';
  return { text: `${top}${tgHTML(text || '')}${list}`, extra: open.length ? { reply_markup: { inline_keyboard: proposalButtons(open) } } : undefined };
}

/** Accept / Reject buttons under a Telegram answer, one row per proposal (callback aiy:<id> / ain:<id>). */
export function proposalButtons(proposals) {
  return proposals.slice(0, 6).map((p) => [{ text: `✓ ${String(p.title || 'Accept').slice(0, 40)}`, callback_data: `aiy:${p.id}` }, { text: '✕', callback_data: `ain:${p.id}` }]);
}
/** The AI the bot uses: the first with a key (Claude, OpenRouter, Gemini, GPT) and an everyday model. */
export function botModel(keys) {
  const provider = ['claude', 'openrouter', 'gemini', 'openai'].find((p) => keys[p]);
  if (!provider) return null;
  const list = modelsOf(provider).slice().sort((a, b) => b.tier - a.tier);
  const m = list.find((x) => x.tier <= 2) || list.at(-1);
  return m ? { provider, model: m.id, effort: m.effort } : null;
}

// ---------- Trusted fixes: kinds of change the owner lets through without a tap ----------

/** The kinds the owner can trust, in the order the settings show them. Deleting, adding and moving money never are. */
export const TRUST_KINDS = [
  { id: 'category', label: 'Change a record\'s category', sub: 'e.g. "Linella" from Other to Food' },
  { id: 'note', label: 'Fix a note\'s spelling', sub: 'one record\'s note, or one shop written the same way everywhere' },
  { id: 'remember', label: 'Remember a fact about you', sub: 'what the coach keeps in its memory' },
];
/** Which trusted kind a proposal is, or '' when it always needs your tap. */
export function trustKind(p) {
  const x = p?.proposal || p || {};
  if (x.name === 'propose_recategorize') return 'category';
  if (x.name === 'propose_merge_names') return 'note';
  if (x.name === 'propose_remember') return 'remember';
  if (x.name === 'propose_edit_record') {
    const keys = Object.keys(x.patch || {});
    if (keys.length === 1 && keys[0] === 'category') return 'category';
    if (keys.length === 1 && keys[0] === 'note') return 'note';
  }
  return '';
}
/** The proposals to apply by themselves now (`trust` = { category: true, … }) and the rest. */
export function splitTrusted(proposals, trust = {}) {
  const auto = [];
  const ask = [];
  for (const p of proposals || []) (trust[trustKind(p)] ? auto : ask).push(p);
  return { auto, ask };
}

// ---------- It learns from your answers: a record answer that is a pattern becomes a memory ----------

/** The fact to remember after you answer a question about a record, or '' when it's a one-off. */
export function learnNote(state, q, answer) {
  const recs = (q?.txIds || []).map((id) => state.tx.find((t) => t.id === id)).filter(Boolean);
  const t = recs[0];
  if (!t) return '';
  const cat = M.category(state, t.category)?.name || '';
  const shop = String(t.note || '').trim();
  if (q.kind === 'dupe' && answer === 'notdupe') return `Two records with the same amount${shop ? ` at "${shop}"` : ''} are usually both real: don't ask about them as duplicates.`;
  if (q.kind === 'big' && answer === 'ok') return `Big amounts in ${cat || 'this category'}${shop ? ` (like "${shop}")` : ''} are normal for me: don't ask about them.`;
  if (q.kind === 'bill' && answer === 'ok' && shop) return `"${shop}" is not a monthly bill, even when it repeats.`;
  if (q.kind === 'bill' && answer === 'bill' && shop) return `"${shop}" is a monthly bill.`;
  if (q.kind === 'nonote' && answer === 'ok') return `Records in ${cat || 'this category'} without a note are fine: don't ask me for notes there.`;
  return '';
}

// ---------- The records behind a number in an answer ----------

/**
 * What adds up to `value` (whole units of the main currency) in the last 13 months: one record,
 * a month's income or spending, or one category in one month. null when the number isn't one of these
 * (an average, an estimate). Returns { label, txIds, total }.
 */
export function recordsBehind(state, value, today) {
  const v = Math.round(Number(value));
  if (!(v >= 10)) return null;
  const since = `${addMonths(monthKey(today), -12)}-01`;
  const tx = (state.tx || []).filter((t) => t.date >= since && t.date <= today && t.type !== 'transfer');
  const whole = (b) => Math.round((b ?? 0) / 100);
  const baseOf = (t) => (t.base ?? t.amount ?? 0);
  // 1. One record (in its own currency or the main one).
  const one = tx.filter((t) => whole(baseOf(t)) === v || whole(t.amount) === v);
  if (one.length && one.length <= 12) return { label: one.length === 1 ? 'This record' : `${one.length} records of this amount`, txIds: one.map((t) => t.id), total: v * 100 };
  // 2. A month's income or spending, then 3. one category in one month.
  const months = new Map();
  for (const t of tx) { const k = t.date.slice(0, 7); (months.get(k) || months.set(k, []).get(k)).push(t); }
  for (const [k, list] of [...months].sort((a, b) => (a[0] < b[0] ? 1 : -1))) {
    let s = null;
    try { s = M.monthSummary(state, k); } catch { s = null; }
    for (const type of ['expense', 'income']) {
      const total = type === 'expense' ? s?.expense : s?.income;
      if (total != null && whole(total) === v) {
        const ids = list.filter((t) => t.type === type).map((t) => t.id);
        if (ids.length) return { label: `${type === 'expense' ? 'Spending' : 'Income'} in ${k}`, txIds: ids, total };
      }
    }
    const byCat = new Map();
    for (const t of list) { const key = `${t.type}|${t.category}`; byCat.set(key, (byCat.get(key) || 0) + baseOf(t)); }
    for (const [key, sum] of byCat) {
      if (whole(sum) !== v) continue;
      const [type, cat] = key.split('|');
      return { label: `${M.category(state, cat)?.name || 'A category'} in ${k}`, txIds: list.filter((t) => t.type === type && t.category === cat).map((t) => t.id), total: sum };
    }
  }
  return null;
}

// ---------- Confidence: the last line of an answer says how sure it is ----------

const CONF = { sure: 'sure', 'fairly sure': 'fairly', guessing: 'guess' };
/** Splits "…\n\nConfidence: fairly sure · from 3 months only" off an answer: { text, confidence: { level, why } | null }. */
export function splitConfidence(text) {
  const s = String(text || '');
  const re = /^[ \t>*_-]*Confidence:?\**[ \t]*(sure|fairly sure|guessing)\b\**[ \t.:·—–-]*([^\n]*)$/gim;
  const all = [...s.matchAll(re)];
  if (!all.length) return { text: s, confidence: null };
  const m = all.at(-1);
  return { text: s.replace(re, '').replace(/\n{3,}/g, '\n\n').trim(), confidence: { level: CONF[m[1].toLowerCase()], why: m[2].replace(/^[\s(]+|[\s).*_]+$/g, '').slice(0, 120) } };
}

// ---------- Balances before → after a bundle of proposals ----------

/**
 * How each account's balance moves if the owner accepts these proposals: applied to a copy
 * (`apply(state, proposal, now)` is ai.js applyProposal, passed in), never to the real data.
 * → [{ id, name, currency, before, after }] (bani, in each account's currency), only the accounts that move.
 */
export function bundleBalances(state, proposals, apply) {
  const list = (proposals || []).map((x) => x?.proposal || x).filter((p) => p && p.name);
  if (!list.length || typeof apply !== 'function') return [];
  const copy = JSON.parse(JSON.stringify(state));
  let now = Date.now();
  for (const p of list) {
    try { apply(copy, JSON.parse(JSON.stringify(p)), now++); } catch { /* a proposal that no longer fits changes nothing */ }
  }
  const before = M.accountBalances(state);
  const after = M.accountBalances(copy);
  const main = state.settings.currency || 'MDL';
  return state.settings.accounts
    .filter((a) => (before[a.id] || 0) !== (after[a.id] || 0))
    .map((a) => ({ id: a.id, name: a.name, currency: a.currency || main, before: before[a.id] || 0, after: after[a.id] || 0 }));
}

// ---------- Simple records without the AI ----------

// Words that make a message a question or a story for the AI, not a list of records.
const ASKY = /\?|\b(how|what|why|when|where|which|can|should|could|would|did|does|is|are|cum|ce|cat|cât|cand|când|unde|de ce|pot|am (?:schimbat|convertit|scos|platit|plătit|primit|retras)|как|что|сколько|почему|когда|где|можно|was|were|it's|its|that|this|not|este|era|sunt|nu|был|была|было|это|не)\b/i;
const SEGMENT = /^\+?[\p{L}][\p{L}\s.'&-]{0,40}\s\(?\d[\d\s.,+*\/x×()-]*(?:\s?(?:lei|mdl))?$|^\+?\(?\d[\d\s.,+*\/x×()-]*(?:\s?(?:lei|mdl))?\s[\p{L}][\p{L}\s.'&-]{0,40}$/iu;

/**
 * "cafea 35, taxi 60, linella 412" → the records' fields, read by the app itself (no AI, free,
 * instant), with `parse` = telegram.js parseQuick. null when it is anything else: a question,
 * a story, more than 8 parts, or one part that isn't "words + amount".
 */
export function quickRecords(text, state, parse) {
  const t = String(text || '').replace(/(^|\s)(yesterday|ieri|вчера)(?=\s|$)/gi, ' $2 ').trim();
  if (!t || t.length > 200 || ASKY.test(t) || typeof parse !== 'function') return null;
  const day = /(^|\s)(yesterday|ieri|вчера)(\s|$)/i.test(t);
  const parts = t.replace(/(^|\s)(yesterday|ieri|вчера)(?=\s|$)/gi, ' ').split(/\s*(?:[,;\n]|\s(?:and|si|și|и)\s)\s*/i).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!parts.length || parts.length > 8) return null;
  const out = [];
  for (const part of parts) {
    if (!SEGMENT.test(part)) return null;
    // Two numbers ("iphone 15 1200") are not one amount: the AI reads those. "1 200" (thousands) and "120+45" are.
    const nums = part.replace(/(\d)\s*[+*\/x×-]\s*(?=\(?\d)/g, '$1').match(/\d[\d.,]*/g) || [];
    if (nums.length > 1 && !nums.slice(1).every((x) => /^\d{3}(?:[.,]\d+)?$/.test(x))) return null;
    const f = parse(part, state);
    if (!f || !(f.amount > 0) || !f.note) return null;
    out.push(day ? { ...f, daysAgo: 1 } : f);
  }
  return out;
}

// ---------- After an estimated exchange: does the bank show the same? ----------

/**
 * The owner read `shown` (bani) on the bank's screen for the account an exchange went to.
 * The difference from the app's balance goes into what arrived (the estimate becomes exact).
 * → { ok, changed, before, after, error? }; changes `state` (the caller commits, with Undo).
 */
export function fixArrived(state, txId, shown, now = Date.now()) {
  const t = state.tx.find((x) => x.id === txId);
  if (!t || t.type !== 'transfer' || !Number.isInteger(t.toAmount)) return { ok: false, error: 'That exchange is gone.' };
  const v = Math.round(Number(shown));
  if (!Number.isFinite(v)) return { ok: false, error: 'Type the amount the bank shows.' };
  const bal = M.accountBalances(state)[t.to] || 0;
  const diff = v - bal;
  if (!diff) return { ok: true, changed: false, before: t.toAmount, after: t.toAmount };
  const after = t.toAmount + diff;
  if (!(after > 0)) return { ok: false, error: 'With that balance less than nothing would have arrived: check the account, or fix it in Log.' };
  const before = t.toAmount;
  t.toAmount = after;
  M.touch(t, now);
  return { ok: true, changed: true, before, after };
}

/** The account was compared with the bank today (the same mark as Reality check's "Matches";
 * only the day: sync keeps the later day per account, the shared settings time is not touched). */
export function markChecked(state, accountId, day) {
  state.settings.checkupLast = { ...(state.settings.checkupLast || {}), [accountId]: day };
}

// Local and connected answers share the same priority and balance snapshot.
export function dailyBrief(state,today) {
  const s = safeToSpend(state,today);
  const bill = billChecks(state,today)[0] || null;
  const empty = !state.tx.length && !state.recurring?.length && !state.settings.accounts.some(a => a.start);
  const priority = bill ? 'bill' : empty ? 'setup' : s.short > 0 ? 'gap'
    : s.leftToday < 0 ? 'over' : !s.paydayFrom ? 'payday' : s.byLimit ? 'limit' : 'daily';
  return {priority,bill,s,available:Math.max(0,s.leftToday),paydayBasis:s.paydayFrom ? 'scheduled' : 'fallback'};
}

// Compare exactly the days available in both months, including archived records.
// Use monthSummary for the same filters, split allocation and refund signs as Reports.
export function spendingEvidence(state,today) {
  const key = monthKey(today), prior = addMonths(key,-1);
  const days = Math.min(Number(today.slice(8)),daysInMonth(prior));
  const full = forRange(state,prior+'-01');
  const scoped = {...full,tx:full.tx.filter(t=>t.date>=prior+'-01' && t.date<=today && Number(t.date.slice(8))<=days)};
  const current = M.monthSummary(scoped,key), previous = M.monthSummary(scoped,prior);
  const categories = new Map();
  for (const period of [current,previous]) {
    for (const t of [...period.expenses,...period.refunds]) {
      const id = t.category;
      if (!categories.has(id)) categories.set(id,{id,name:catName(state,id),current:0,previous:0,records:[]});
      const group = categories.get(id);
      const amount = signed(t,M.B(t));
      group[period===current?'current':'previous'] += amount;
      group.records.push({id:t.id,date:t.date,amount,split:!!t.lineOf});
    }
  }
  const comparable = [current,previous].every(m=>m.expenses.length || m.refunds.length);
  const rows = [...categories.values()].map(r=>({...r,change:comparable?r.current-r.previous:null,
    records:r.records.sort((a,b)=>b.date.slice(0,7).localeCompare(a.date.slice(0,7)) || Math.abs(b.amount)-Math.abs(a.amount))}));
  rows.sort((a,b)=>Math.abs(b.change)-Math.abs(a.change) || b.current-a.current);
  return {key,prior,days,comparable,current:current.expense,previous:previous.expense,
    change:comparable?current.expense-previous.expense:null,rows};
}

/** About what this month's chats cost, from every device (chats sync, `meta.ai.spend` counts one device). */
export function chatsCost(chats, month) {
  return (Array.isArray(chats) ? chats : []).reduce((a, c) => a + (String(c?.at || '').startsWith(month) ? Math.max(0, Number(c.cost) || 0) : 0), 0);
}

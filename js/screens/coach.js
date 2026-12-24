// The AI coach (#coach): chat with a strict personal-finance tutor that sees all your
// records, proposals waiting for your OK, and questions about records it is unsure of.
// The brain is js/ai.js (pure, tested). The AI never changes data: every change it
// suggests is a proposal here with Accept / Reject, applied only after your tap, as a
// normal edit (Change history, Undo, sync).
//
// Where the request goes: the desktop app with its own key (encrypted on the PC,
// electron/ai.cjs), else your own server (api/ai.mjs, key in Vercel). The chat stays
// on this device (localStorage), never synced; with encryption on it is not kept.

import { ctx, esc } from '../ctx.js';
import * as AI from '../ai.js';
import * as M from '../model.js';
import { markNotDuplicate } from '../dupes.js';
import { nextSteps, verdict } from '../nextsteps.js';
import { safeToSpend } from '../safespend.js';
import { sound } from '../audio.js';
import { todayISO, dayLabel, addMonths, addDays } from '../dates.js';
import { parseQuick } from '../telegram.js';
import { fxGaps } from '../fxgap.js';
import { purchaseFollowup } from '../planmath.js';
import { formatMoney, evalAmount, centsToPlain, isMoneyHidden } from '../money.js';
import { isEncrypted } from '../store.js';
import { cloudEngine } from '../standalone.js';
import { lineChart } from '../charts.js';
import * as P from '../coachplus.js';
import { withAdviceReply } from '../coachbrain.js';
import { makeVerify, reviewPlan, failKind, nextProvider, fellWords } from '../coachrun.js';
import { expectCoach } from '../changestore.js';
import * as CI from '../coachimpact.js';
import * as CE from '../coachedit.js';
import { decisionParts, REWRITES, rewriteOf } from '../coachlook.js';
import { affordCheck } from '../lifeevents.js';
import * as CL from './coachlinks.js'; // Show me, Show on my plan, compare, notebook, point and ask
import { chatTopic, searchChats, TOPICS } from '../coachtopics.js';
import { slimChatsForSync, mergeCoachChats, pinnedCardsOf, MAX_PINNED_CARDS } from '../coachsync.js';

const KEEP = 'fh-ai-chat';
const C = { aiOpen: '', aiTest: {}, editErr: {}, editOpen: new Set(), history: [], messages: [], proposals: [], asked: [], busy: false, error: '', draft: '', keys: null, server: null, loaded: false, provider: '',
  chats: [], active: '', title: '', cost: 0, showQs: false, showList: false, allQs: false, cardOpt: {}, focus: false, off: new Set(), qSkip: new Set(), qList: false };
const FIELDS = ['history', 'messages', 'proposals', 'provider', 'title', 'cost'];
const blank = () => ({ history: [], messages: [], proposals: [], provider: '', title: '', cost: 0 });

const isDesktop = () => typeof window !== 'undefined' && !!window.desktop?.ai;
const prefs = () => AI.aiPrefs(ctx.state);
// A question about your records as shown: days in words, and amounts masked while amounts are hidden.
const qText = (text) => { const t = String(text || '').replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => dayLabel(d)); return isMoneyHidden() ? t.replace(/\d[\d ]*(?:[.,]\d+)?\s(?=[A-Z]{3}\b)/g, '•••• ') : t; };
const W = (text) => AI.coachWord(ctx.state, text); // the coach's own buttons in its language
const today = () => todayISO();

// Several chats, like a messenger: the open one lives in C's fields, the rest in C.chats.
function saveActive() {
  if (!C.messages.length && !C.proposals.length) return;
  if (!C.active) C.active = `c${Date.now().toString(36)}`;
  let c = C.chats.find((x) => x.id === C.active);
  if (!c) { c = { id: C.active }; C.chats.unshift(c); }
  for (const f of FIELDS) c[f] = C[f];
  c.at = c.at && c.touched === C.messages.length ? c.at : today();
  c.touched = C.messages.length;
  c.updatedAt = Date.now();
}
// While an answer is being written it belongs to the open chat: switching away would put it
// (its words, proposals and conversation) into whichever chat is open when it arrives.
function waitForAnswer() {
  if (!C.busy) return false;
  ctx.toast('The coach is still answering: one moment.');
  return true;
}
function openChat(id) {
  if (C.busy) return;
  C.cardOpt = {};
  saveActive();
  const c = C.chats.find((x) => x.id === id);
  if (!c) return;
  Object.assign(C, blank(), Object.fromEntries(FIELDS.map((f) => [f, c[f] ?? blank()[f]])), { active: id, error: '', draft: '', showQs: false, showList: false });
  keep();
}
function newChat() {
  if (C.busy) return;
  C.cardOpt = {};
  saveActive();
  Object.assign(C, blank(), { active: '', error: '', draft: '', showQs: false, showList: false });
  keep();
}
function deleteChat(id) {
  C.chats = C.chats.filter((x) => x.id !== id);
  if (C.active === id) Object.assign(C, blank(), { active: '', error: '' });
  keep();
}

function removeChatWithUndo(id) {
  if (id === C.active && waitForAnswer()) return;
  saveActive();
  const i = C.chats.findIndex((x) => x.id === id);
  const c = C.chats[i];
  if (!c) return;
  deleteChat(id);
  ctx.render();
  ctx.toast('Chat deleted', 'Undo', () => { C.chats.splice(Math.max(0, i), 0, c); keep(); ctx.render(); });
}
const FOLD = 'fh-ai-list-folded';
const foldedList = () => { try { return localStorage.getItem(FOLD) === '1'; } catch { return false; } };
const foldList = (on) => { try { localStorage.setItem(FOLD, on ? '1' : '0'); } catch { /* private mode */ } };

// With encryption on, nothing of the coach stays on the device in plain text: not the chats, not
// the records "Today's changes" keeps for Undo. What a time before encryption left is removed.
function wipeKept() {
  try { localStorage.removeItem(KEEP); localStorage.removeItem(CHANGES); } catch { /* private mode */ }
}
let lastSyncedChats = '';
function pushChatsToState(chats) {
  if (ctx.DEMO || !ctx.state || ctx.state._sealed) return;
  const slim = slimChatsForSync(chats);
  const sig = JSON.stringify(slim);
  if (sig === lastSyncedChats) return;
  lastSyncedChats = sig;
  ctx.state.settings.coachChats = slim;
  ctx.commit?.({ quiet: true });
}
function load() {
  if (C.loaded) return;
  C.loaded = true;
  const synced = !ctx.DEMO && ctx.state && !ctx.state._sealed && Array.isArray(ctx.state.settings?.coachChats) ? ctx.state.settings.coachChats : [];
  if (!ctx.DEMO && isEncrypted()) {
    wipeKept();
    if (synced.length) {
      C.chats = mergeCoachChats([], synced, ctx.state?.deleted);
      lastSyncedChats = JSON.stringify(slimChatsForSync(C.chats));
      const last = C.chats[0];
      if (last && last.at === today()) Object.assign(C, Object.fromEntries(FIELDS.map((f) => [f, last[f] ?? blank()[f]])), { active: last.id });
    }
    return;
  }
  let localChats = [];
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(KEEP) || 'null');
    if (raw) {
      C.asked = raw.asked || [];
      if (Array.isArray(raw.chats)) localChats = raw.chats;
      else if (raw.messages?.length) localChats = [{ id: 'c0', title: raw.messages.find((m) => m.who === 'you')?.text.slice(0, 60) || 'Chat', at: today(), updatedAt: Date.now(), cost: 0, history: raw.history || [], messages: raw.messages, proposals: raw.proposals || [], provider: raw.provider || '' }];
    }
  } catch { /* nothing kept */ }
  C.chats = mergeCoachChats(localChats, synced, ctx.state?.deleted);
  // Chats kept by an older version could start in the middle of a tool round: mended here.
  for (const c of C.chats) if (c && Array.isArray(c.history)) c.history = AI.trimHistory(c.history, 60);
  lastSyncedChats = JSON.stringify(slimChatsForSync(synced));
  // A new day opens on a fresh chat; yesterday's stays in the list.
  const last = C.chats.find((x) => x.id === raw?.active) || C.chats[0];
  if (last && last.at === today()) { Object.assign(C, Object.fromEntries(FIELDS.map((f) => [f, last[f] ?? blank()[f]])), { active: last.id }); }
  if (C.provider && C.provider !== prefs().provider) C.history = [];
}
export function refreshFromState() {
  if (ctx.DEMO || !ctx.state || ctx.state._sealed || C.busy) return;
  const synced = Array.isArray(ctx.state.settings?.coachChats) ? ctx.state.settings.coachChats : [];
  if (!synced.length && !C.chats.length) return;
  const merged = mergeCoachChats(C.chats, synced, ctx.state.deleted);
  C.chats = merged;
  lastSyncedChats = JSON.stringify(slimChatsForSync(synced));
  if (C.active) {
    const cur = C.chats.find((x) => x.id === C.active);
    if (cur && (cur.messages?.length || 0) > C.messages.length) {
      Object.assign(C, Object.fromEntries(FIELDS.map((f) => [f, cur[f] ?? blank()[f]])));
    }
  }
  if (ctx.ui?.tab === 'coach') ctx.render?.();
}
function keep() {
  if (ctx.DEMO) return;
  saveActive();
  // The kept conversation starts at one of your questions (never inside a tool round), and each
  // message's place in it (h0, for "edit and ask again") moves with what was cut.
  const slim = C.chats.slice(0, 40).map((c) => {
    const history = AI.trimHistory(c.history || [], 60);
    const cut = (c.history || []).length - history.length;
    return { ...c, history, messages: (c.messages || []).slice(-80).map((m) => (cut && m.h0 != null ? { ...m, h0: Math.max(0, m.h0 - cut) } : m)) };
  });
  pushChatsToState(slim);
  if (isEncrypted()) { wipeKept(); return; }
  const put = (chats) => { try { localStorage.setItem(KEEP, JSON.stringify({ chats, active: C.active, asked: C.asked })); return true; } catch { return false; } };
  if (put(slim)) return;
  // The device's storage is full (many long chats): rather than keep nothing from now on, older
  // chats keep their words but not the AI's working copy of them, then fewer chats are kept.
  for (const n of [40, 20, 10, 5, 1]) if (put(slim.slice(0, n).map((c) => (c.id === C.active ? c : { ...c, history: [] })))) return;
}
function clearChat() {
  const now = Date.now();
  if (ctx.state && !ctx.state._sealed) {
    ctx.state.deleted ||= {};
    for (const c of C.chats) if (c?.id) ctx.state.deleted[c.id] = now;
    ctx.state.settings.coachChats = [];
    lastSyncedChats = '[]';
    ctx.commit?.({ quiet: true });
  }
  Object.assign(C, blank(), { chats: [], active: '', asked: [], error: '' });
  try { localStorage.removeItem(KEEP); } catch { /* ignore */ }
}

function setPrefs(patch) {
  const m = ctx.state.meta;
  m.ai = { ...(m.ai || {}), ...patch };
  ctx.persist({ quiet: true });
}

// ---------- Where requests go ----------

async function refreshKeys() {
  try { C.keys = isDesktop() ? await window.desktop.ai.status() : null; } catch { C.keys = null; }
  const cl = cloudEngine?.();
  if (cl?.config?.signedIn) {
    try { C.server = await cl.api('/api/ai', { op: 'status' }); } catch { C.server = null; }
  } else C.server = null;
  if (ctx.ui.tab === 'coach' || (ctx.ui.tab === 'settings' && ctx.ui.settingsTab === 'coach')) ctx.render();
  load();
  setTimeout(runAuto, 4000);
}
const signedIn = () => !!cloudEngine?.()?.config?.signedIn;
const where = () => (isDesktop() ? 'on this computer' : 'on your server');
/** Keeps a key: encrypted on this computer (desktop), else sealed on your server. '' removes it. */
async function storeKey(provider, key, url = '') {
  if (isDesktop()) {
    C.keys = provider === 'other' ? (key || url ? await window.desktop.ai.setOther(url, key) : await window.desktop.ai.forget('other'))
      : key ? await window.desktop.ai.setKey(provider, key) : await window.desktop.ai.forget(provider);
    return;
  }
  const cl = cloudEngine?.();
  if (!cl?.config?.signedIn) throw new Error('Sign in to your server first: Settings → Data & backups.');
  C.server = await cl.api('/api/ai', { op: 'setKey', provider, key, url });
}
const savedHere = (provider) => (isDesktop() ? !!C.keys?.[provider] : !!C.server?.saved?.[provider]);
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const route = (provider) => (C.keys?.[provider] ? 'desktop' : C.server?.[provider] ? 'server' : '');

// Claude's words as they are written: pieces of the event stream in, the text so far out.
function sse(onText) {
  const events = [];
  let buf = '';
  let text = '';
  const take = (evs) => {
    let grew = false;
    for (const e of evs) { events.push(e); if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') { text += e.delta.text; grew = true; } }
    if (grew) onText(text);
  };
  return {
    feed(chunk) { buf += chunk; const [evs, rest] = P.parseSSE(buf); buf = rest; take(evs); },
    // The streamed answer, or null when it broke off (or stopped with an error): then it is asked
    // again the plain way (one answer at the end), so you still get it. An answer Claude finished
    // with nothing in it (nothing more to say after its reply buttons) is a finished answer.
    safeResult() {
      take(P.parseSSE(`${buf}\n\n`)[0]);
      const j = P.assembleStream(events);
      if (P.streamUsable(j)) return j;
      const kinds = {};
      for (const ev of events) kinds[ev?.type] = (kinds[ev?.type] || 0) + 1;
      console.warn('Coach: the streamed answer broke off, asking again without streaming', String(j?.error?.message || 'cut off'), kinds);
      return null;
    },
  };
}

async function send(provider, model, body, opt = {}) {
  const onText = opt?.onText;
  if (ctx.DEMO) return demoStream(demoAs(provider, demoReply(body)), onText);
  const stream = provider === 'claude' && typeof onText === 'function' && prefs().stream !== false;
  let r;
  if (route(provider) === 'desktop') {
    if (stream && window.desktop.ai.stream) {
      const s = sse(onText);
      r = await window.desktop.ai.stream(provider, model, body, s.feed);
      if (r?.done) { const j = s.safeResult(); if (j) return j; r = await window.desktop.ai.call(provider, model, body); }
    } else r = await window.desktop.ai.call(provider, model, body);
  } else {
    const cl = cloudEngine?.();
    if (!cl?.config?.signedIn) throw new Error(isDesktop() ? 'Add your API key in Settings → AI coach first.' : 'Sign in to your server first (Settings → Data & backups).');
    if (stream && cl.apiStream) {
      const s = sse(onText);
      r = await cl.apiStream('/api/ai', { op: 'stream', provider, model, body }, s.feed);
      if (r?.done) { const j = s.safeResult(); if (j) return j; r = await cl.api('/api/ai', { op: 'call', provider, model, body }); }
    } else r = await cl.api('/api/ai', { op: 'call', provider, model, body });
  }
  if (r?.status !== 200) throw Object.assign(new Error(r?.json?.error?.message || r?.json?.error || `The AI answered with an error (${r?.status || 'no connection'}).`), { status: r?.status || 0 });
  return r.json;
}

/** "Test" next to a key: one tiny question to that AI's cheapest model, and what came back. */
async function testAI(id) {
  const model = id === 'other' ? prefs().model : AI.cheapModel(id);
  if (C.aiTest[id]?.busy) return;
  C.aiTest[id] = { busy: true };
  paintAIs();
  const t0 = Date.now();
  try {
    await send(id, model, AI.pingBody(id, model));
    C.aiTest[id] = { ok: true, text: `It works: ${AI.modelName(model)} answered in ${((Date.now() - t0) / 1000).toFixed(1)} s.` };
  } catch (e) {
    C.aiTest[id] = { ok: false, text: cleanErr(e).slice(0, 240) };
  }
  paintAIs();
}

// The preview (no key, no network): a scripted answer that shows the screen working.
let demoStep = 0;
function demoReply(body) {
  // GPT's flat list, as messages.
  if (body.input) body = { ...body, messages: body.input.map((x) => (x.type === 'function_call_output' ? { role: 'tool' } : x.type === 'function_call' ? { role: 'assistant' } : x)) };
  const last = (body.messages || []).at(-1);
  const afterTool = last?.role === 'tool' || last?.content?.some?.((b) => b.type === 'tool_result') || last?.parts?.some?.((x) => x.functionResponse);
  const usage = { input_tokens: 1200, cache_read_input_tokens: 18400, output_tokens: 300 + demoStep * 40 };
  // Tool rounds since your last message: the first draws a card and offers replies, the next ends.
  const msgs = body.messages || [];
  const isResult = (m) => m.role === 'tool' || m.content?.some?.((b) => b.type === 'tool_result') || m.parts?.some?.((x) => x.functionResponse);
  let rounds = 0;
  for (let i = msgs.length - 1; i >= 0 && (isResult(msgs[i]) || msgs[i].role === 'assistant' || msgs[i].role === 'model'); i--) if (isResult(msgs[i])) rounds++;
  // "Can I set my income days?": it reads the rules, proposes them and adds a button to the right screen.
  if (/income day|pay ?day|regular|repeat/i.test(demoQuestion(msgs))) {
    if (afterTool) return { model: body.model, usage, stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tap **Accept** and the forecast counts your income on those days.' }] };
    const inc = ctx.state.settings.categories.find((c) => c.type === 'income');
    return { model: body.model, usage, stop_reason: 'tool_use', content: [
      { type: 'text', text: '**Yes: income days are repeating income rules (Plan → Next 90 days → Bills & subscriptions → All repeating).**\n\nI proposed one on the 1st and one on the 15th below, with an example amount.\n\nConfidence: guessing · example data in this preview' },
      { type: 'tool_use', id: `demo-rr${demoStep}`, name: 'recurring_rules', input: {} },
      ...(inc ? [{ type: 'tool_use', id: `demo-pr${demoStep}`, name: 'propose_recurring', input: { type: 'income', name: 'Salary (example)', amount: 7500, days: [1, 15], category: inc.name, reason: 'Example: paid twice a month' } }] : []),
      { type: 'tool_use', id: `demo-os${demoStep}`, name: 'open_screen', input: { route: 'plan/repeating', label: 'Open All repeating' } },
      { type: 'tool_use', id: `demo-sr${demoStep++}`, name: 'suggest_replies', input: { replies: ['Show my settings', 'What looks regular?'] } },
    ] };
  }
  // A rewrite chip ("Shorter", "In Romanian"…): the same answer said another way.
  const rw = demoRewrite(demoQuestion(msgs));
  if (rw && !afterTool) return { model: body.model, usage, stop_reason: 'end_turn', content: [{ type: 'text', text: rw }] };
  const cl = CL.demoReply(demoQuestion(msgs), afterTool, body, usage); // "a car now or in June?": compare, Show on my plan, Show me
  if (cl) return cl;
  if (afterTool && rounds === 1) {
    const prev = today().slice(0, 7);
    return { model: body.model, usage, stop_reason: 'tool_use', content: [
      { type: 'text', text: '**Your spending is above what your income leaves room for, mostly food on weekends.**\n\nThe money itself is fine: your income is steady and the bills are covered. What eats the gap is the small everyday spending, and most of it lands on Saturdays and Sundays.\n\n### The short version\n- Biggest leak: **food and eating out**\n  - most of it on weekends\n- Good news: your income is steady\n\n**This week:** cook at home 4 days and move money to savings on payday, *before* you spend anything. A monthly limit below keeps the daily number honest: change the amount if it feels too tight.\n\nConfidence: fairly sure · from this month\'s records and the last 6 months' },
      ...demoCards(msgs, prev),
      ...demoProposals(msgs),
      { type: 'tool_use', id: `demo-r${demoStep}`, name: 'suggest_replies', input: { replies: ['Make it a plan', 'Show the food records', 'Tell me more'] } },
    ] };
  }
  if (afterTool) return { model: body.model, usage, stop_reason: 'end_turn', content: [{ type: 'text', text: 'I also found a record that looks like a typo: tap **Accept** if the fix is right.' }] };
  const big = [...ctx.state.tx].filter((x) => x.type === 'expense').sort((a, b) => b.amount - a.amount);
  const t = big[demoStep++ % 3];
  // "Check my records for mistakes": three clear fixes at once (one bundle, one Accept).
  if (/mistake/i.test(demoQuestion(msgs))) {
    const food = ctx.state.settings.categories.find((c) => c.type === 'expense' && /food|groc/i.test(c.name));
    return { model: body.model, usage, stop_reason: 'tool_use', content: [
      { type: 'text', text: 'I checked the last 90 days. Three things are clearly off, so I\'ve put them together below: untick any you don\'t want, then Accept.\n\nConfidence: sure · each one is visible in the records' },
      ...big.slice(0, 3).map((x, k) => ({ type: 'tool_use', id: `demo-f${demoStep}-${k}`, name: 'propose_edit_record', input: k === 0 && food && x.category !== food.id ? { id: x.id, category: food.name, reason: 'Example: a shop that sells food' } : { id: x.id, note: `${x.note || 'Payment'} (checked)`, reason: 'Example: a clearer note' } })),
    ] };
  }
  return { model: body.model, usage, stop_reason: 'tool_use', content: [
    { type: 'text', text: 'Let me look at your month first.' },
    { type: 'tool_use', id: `demo-${demoStep}`, name: 'month_summary', input: { month: today().slice(0, 7) } },
    ...(t ? [{ type: 'tool_use', id: `demo-p${demoStep}`, name: 'propose_edit_record', input: { id: t.id, note: `${t.note || 'Payment'} (checked)`, reason: 'Example: a clearer note' } }] : []),
  ] };
}

// The preview's proposals: a planned buy with "Can I afford", else a monthly limit (example amounts).
function demoProposals(msgs) {
  const q = demoQuestion(msgs);
  const use = (name, input) => ({ type: 'tool_use', id: `demo-q${demoStep}-${name}`, name, input });
  if (/afford/i.test(q)) return [use('propose_planned_buy', { name: 'Laptop (example)', amount: 3000, month: addMonths(today().slice(0, 7), 1), reason: 'Example: plan it for next month so it doesn\'t hit one week' })];
  if (/what if|came in|payday/i.test(q)) return [];
  return [use('propose_spending_limit', { amount: 8000, reason: 'Example: a limit a little under your usual everyday spending' })];
}
function demoRewrite(q) {
  const r = REWRITES.find((x) => String(q).includes(x.prompt));
  if (!r || r.id === 'numbers') return null; // "More numbers" looks them up like a new question
  if (r.id === 'romanian') return '**Cheltuielile tale depășesc ce îți permite venitul, mai ales mâncarea în weekend.**\n\nVenitul e stabil și facturile sunt acoperite. Săptămâna aceasta: gătește acasă 4 zile și pune bani deoparte în ziua de salariu.';
  if (r.id === 'checklist') return '**Your week, as a checklist:**\n\n- ☐ Cook at home 4 days\n- ☐ Move money to savings on payday, first\n- ☐ Check the food category on Sunday';
  return '**Spending is above what income leaves room for: food on weekends.**\n\nCook at home 4 days and save on payday first.';
}

// The scripted answer in the shape the picked provider sends.
// The preview's cards follow the question: afford, what if, payday, else the month's picture.
function demoQuestion(msgs) {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== 'user') continue;
    const q = typeof m.content === 'string' ? m.content : m.content?.find?.((b) => b.type === 'text')?.text || m.parts?.find?.((x) => x.text)?.text || '';
    if (q) return q;
  }
  return '';
}
function demoCards(msgs, prev) {
  const q = demoQuestion(msgs);
  const card = (input) => ({ type: 'tool_use', id: `demo-k${demoStep}-${input.kind}`, name: 'show_card', input });
  if (/afford/i.test(q)) return [card({ kind: 'afford', price: 3000 })];
  if (/what if/i.test(q)) return [card({ kind: 'whatif' })];
  if (/came in|payday/i.test(q)) return [card({ kind: 'payday' })];
  return [card({ kind: 'numbers', metrics: ['spent_month', 'savings_rate', 'runway'] }), card({ kind: 'categories', month: prev }), card({ kind: 'trend', months: 6 })];
}

// The preview writes its scripted words a few at a time, like a real streamed answer.
async function demoStream(j, onText) {
  const text = (j.content || j.choices?.[0]?.message?.content || '');
  const words = typeof text === 'string' ? text : text.filter?.((b) => b.type === 'text').map((b) => b.text).join('') || '';
  if (!onText || !words || navigator.webdriver) return j;
  const parts = words.split(/(\s+)/);
  for (let i = 0; i < parts.length; i += 6) { onText(parts.slice(0, i + 6).join('')); await new Promise((r) => setTimeout(r, 35)); }
  return j;
}

function demoAs(provider, j) {
  const text = j.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const uses = j.content.filter((b) => b.type === 'tool_use');
  const u = j.usage;
  if (provider === 'openai') {
    return { model: j.model, status: 'completed', usage: { input_tokens: u.input_tokens + u.cache_read_input_tokens, output_tokens: u.output_tokens, input_tokens_details: { cached_tokens: u.cache_read_input_tokens } },
      output: [...(text ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] : []), ...uses.map((b) => ({ type: 'function_call', call_id: b.id, name: b.name, arguments: JSON.stringify(b.input) }))] };
  }
  if (AI.openaiLike(provider)) {
    return { model: j.model, usage: { prompt_tokens: u.input_tokens + u.cache_read_input_tokens, completion_tokens: u.output_tokens, prompt_tokens_details: { cached_tokens: u.cache_read_input_tokens }, ...(provider === 'openrouter' ? { cost: 0.0042 } : {}) },
      choices: [{ finish_reason: uses.length ? 'tool_calls' : 'stop', message: { role: 'assistant', content: text, ...(uses.length ? { tool_calls: uses.map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input) } })) } : {}) } }] };
  }
  if (provider === 'gemini') {
    return { usageMetadata: { promptTokenCount: u.input_tokens + u.cache_read_input_tokens, candidatesTokenCount: u.output_tokens },
      candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text }, ...uses.map((b) => ({ functionCall: { name: b.name, args: b.input } }))] } }] };
  }
  return j;
}

// ---------- Asking ----------

// While it works: the steps it takes ("Looking at November…") and its words so far.
// Behind-the-scenes steps (reply buttons, cards) read as plain words while running and
// don't get a tick of their own.
const QUIET = { 'Writing reply buttons': 'Finishing the answer', 'Drawing a card': 'Preparing a card' };
function liveSteps() {
  const raw = C.live?.steps || [];
  return raw.filter((x, i) => !QUIET[x] || (i === raw.length - 1 && !C.live?.text)).map((x, i, a) => (QUIET[x] && i === a.length - 1 ? QUIET[x] : x));
}
function paintLive() {
  const el = document.getElementById('coach-live');
  if (!el) return;
  const st = liveSteps();
  const turn = el.querySelector('.coach-turn');
  if (!turn) { el.innerHTML = liveHTML(); scrollChat(); return; }
  // Finished steps get a tick; the one running now is the shimmering line under them.
  const done = C.live?.text ? st : st.slice(0, -1);
  let ul = turn.querySelector('.coach-steps-live');
  if (done.length && !ul) { ul = document.createElement('ul'); ul.className = 'coach-steps-live'; turn.prepend(ul); }
  if (ul) for (let i = ul.children.length; i < done.length; i++) { const li = document.createElement('li'); li.className = 'done'; li.textContent = done[i]; ul.appendChild(li); }
  const think = turn.querySelector('.coach-thinking-t');
  if (C.live?.text) {
    let msg = turn.querySelector('.coach-msg');
    turn.querySelector('.coach-thinking')?.remove();
    if (!msg) { msg = document.createElement('div'); msg.className = 'coach-msg coach'; turn.appendChild(msg); }
    msg.innerHTML = mdLite(C.live.text);
  } else if (think) {
    const t = st.length ? `${st.at(-1)}…` : 'Thinking…';
    if (think.textContent !== t) { think.textContent = t; think.classList.remove('swap'); void think.offsetWidth; think.classList.add('swap'); }
  }
  scrollChat();
}
// Seconds and the step number next to the thinking line.
function liveMeta() {
  const s = Math.max(0, Math.round((Date.now() - (C.live?.t0 || Date.now())) / 1000));
  const n = (C.live?.steps || []).filter((x) => !QUIET[x]).length;
  return `${s} s${n ? ` · step ${n}` : ''}`;
}
function tickLive() {
  if (!C.busy) { clearInterval(C.tick); return; }
  for (const e of document.querySelectorAll('.coach-thinking-s')) e.textContent = liveMeta();
}
function liveHTML() {
  const st = liveSteps();
  return `<div class="coach-row"><span class="coach-ava thinking" aria-hidden="true">✦</span><div class="coach-turn">${(C.live?.text ? st : st.slice(0, -1)).length ? `<ul class="coach-steps-live">${(C.live?.text ? st : st.slice(0, -1)).map((x) => `<li class="done">${esc(x)}</li>`).join('')}</ul>` : ''}${C.live?.text ? `<div class="coach-msg coach">${mdLite(C.live.text)}</div>` : `<div class="coach-thinking" role="status"><span class="coach-thinking-t">${esc(st.length ? `${st.at(-1)}…` : 'Thinking…')}</span><span class="coach-thinking-s">${liveMeta()}</span></div>`}</div></div>`;
}

/** Simple records typed in the chat → cards to accept, without asking the AI. false = not that kind of message. */
function quickLog(q) {
  const list = P.quickRecords(q, ctx.state, parseQuick);
  if (!list?.length) return false;
  const day = today();
  const props = [];
  for (const f of list) {
    const acc = M.account(ctx.state, f.account);
    const cat = M.category(ctx.state, f.category);
    const c = AI.checkProposal(ctx.state, 'propose_add_record', { type: f.type, date: f.daysAgo ? addDays(day, -f.daysAgo) : day, amount: f.amount / 100, account: acc?.name, category: cat?.name, note: f.note, reason: 'From your message' }, { today: day, rateOf: (cur) => ctx.suggestedRate?.(cur) || null });
    if (!c.ok) return false;
    if (f.sub && c.proposal.tx) c.proposal.tx.sub = f.sub;
    props.push({ id: `q${Date.now().toString(36)}${props.length}`, title: c.title, lines: c.lines, reason: c.proposal.reason, proposal: c.proposal });
  }
  C.messages.push({ who: 'you', text: q, sent: q, h0: C.history.length, at: Date.now() });
  if (!C.title) C.title = q.slice(0, 60);
  const turn = C.messages.length;
  const n = props.length;
  C.messages.push({ who: 'coach', text: n === 1 ? 'Got it: one record, ready for your OK.' : `Got it: ${n} records, ready for your OK. Change any of them before you accept.`, quick: true, at: Date.now() });
  for (const x of props) x.turn = turn;
  C.proposals.push(...props);
  tellModel(`(The owner typed "${q}" and the app read it as ${n} record${n === 1 ? '' : 's'} without you: ${props.map((x) => x.title).join('; ')}.)`);
  C.draft = '';
  follow = true;
  keep();
  ctx.render();
  scrollChat();
  return true;
}

/** After an estimated exchange is accepted: one question, does the bank show the same balance? */
function askBalanceCheck(accepted) {
  const est = accepted.filter((p) => p.proposal?.estimated && p.txId);
  if (!est.length) return;
  for (const p of est) {
    const to = p.proposal.tx?.to;
    const acc = to && M.account(ctx.state, to);
    if (!acc) continue;
    C.messages.push({ who: 'coach', text: `One check so the estimate becomes exact: open **${acc.name}** in your bank app. Does it show the same balance as here?`, check: { txId: p.txId, account: acc.id, done: '' }, quick: true, at: Date.now() });
  }
}
function checkHTML(m, i) {
  const c = m.check;
  if (!c) return '';
  const acc = M.account(ctx.state, c.account);
  if (!acc) return '';
  const cur = acc.currency || ctx.state.settings.currency;
  if (c.done) return `<p class="coach-check-done" data-testid="coach-check-done">✓ ${esc(c.done)}</p>`;
  const bal = M.accountBalances(ctx.state)[acc.id] || 0;
  return `<div class="coach-check" data-testid="coach-check">
    <div class="coach-check-bal"><span class="muted small">${esc(acc.name)} in the app</span><b>${esc(fm(bal, cur))}</b></div>
    <div class="btns"><button type="button" class="btn sm primary" data-act="coach-bal-ok" data-i="${i}" data-testid="coach-bal-ok">Yes, it matches</button></div>
    <label class="coach-check-fix"><span class="muted small">No, the bank shows</span><input type="text" inputmode="decimal" id="coach-bal-${i}" placeholder="${esc(cur)}" data-testid="coach-bal-input"><button type="button" class="btn sm" data-act="coach-bal-fix" data-i="${i}" data-testid="coach-bal-fix">Fix it</button></label>
  </div>`;
}

async function ask(text, label = '', opt = {}) {
  const image = C.image || null;
  const q = String(text || '').trim() || (image ? 'Read this receipt photo and propose the records.' : '');
  if (image && !String(text || '').trim()) label = label || 'Receipt photo';
  // "Tell the coach…" fills in the question: sent without an answer, the coach would get nothing.
  if (/^About record .*\):$/s.test(q)) { ctx.toast('Type your answer after the colon first'); document.getElementById('coach-input')?.focus(); return; }
  // "cafea 35, taxi 60": the app reads it itself, instantly and for free; the AI only for real questions.
  if (q && !image && !C.busy && !ctx.state._sealed && !opt.noQuick && quickLog(q)) return;
  if (q && !ctx.DEMO && !route(prefs().provider) && !C.busy) { C.draft = label ? '' : q; openSetup(); return; }
  // "/two …": the same question to two AIs, side by side, and where they differ.
  if (/^\/two\b/i.test(q)) { if (!C.busy && !ctx.state._sealed) askTwo(q.replace(/^\/two\s*/i, '')); return; }
  // What you decided since the last answer (accepted, rejected, answered) goes along, so the coach knows.
  const note = C.pendingNote ? `${C.pendingNote}\n\n` : '';
  if (!q || C.busy || ctx.state._sealed) return;
  // Another AI answers when yours could not (opt.via: set by the retry below); it picks its own model.
  const p = opt.via ? { ...prefs(), provider: opt.via.to, model: AI.AUTO } : prefs();
  C.choose = null;
  // Your monthly AI budget: over it, ask first; near it, Auto takes the cheapest model.
  const budget = P.budgetState(AI.spendAll(ctx.state, today().slice(0, 7)).usd, p.budget);
  if (budget.over && !opt.overOk && !ctx.DEMO) { askOverBudget(q, label, opt); return; }
  // A big job on Auto: show what it costs with each model first, and let you pick.
  if (opt.choose && !opt.model && p.model === AI.AUTO && !budget.warn && AI.modelsOf(p.provider).length > 1 && P.bigJob(p.provider, q)) {
    C.choose = { q, label, auto: AI.pickAuto(p.provider, q).model, options: P.costChoices(p.provider, jobSize()) };
    C.draft = q;
    ctx.render();
    return;
  }
  // Another AI mid-chat: it can't read the other one's conversation, so it gets the last exchanges as text.
  let recap = '';
  if (C.provider && C.provider !== p.provider) {
    C.history = [];
    const last = C.messages.slice(-8).map((m) => `${m.who === 'you' ? 'Owner' : 'Coach'}: ${m.text.slice(0, 600)}`).join('\n');
    if (last) recap = `(Earlier in this chat, with another AI:\n${last})\n\n`;
  }
  let retry = null;
  let pick = opt.model ? { model: opt.model, effort: AI.modelInfo(opt.model)?.effort, why: 'the model you picked' } : p.model === AI.AUTO ? AI.pickAuto(p.provider, q) : { model: p.model, effort: AI.modelInfo(p.model)?.effort };
  if (!opt.model && p.model === AI.AUTO && budget.warn && p.provider !== 'other') { const m = AI.cheapModel(p.provider, p.model); pick = { model: m, effort: AI.modelInfo(m)?.effort, why: 'the cheapest model: your AI budget is nearly used' }; }
  // Asked from another page (the ✦ panel): the coach knows where you are.
  const page = ctx.ui.tab !== 'coach' ? `(Asked from the ${pageName(ctx.ui.tab)} page of the app.)\n\n` : '';
  if (!pick.model) { C.error = 'Choose a model first: tap the 🧠 button at the top, then type the model name.'; ctx.render(); return; }
  C.provider = p.provider;
  const price = p.provider === 'other' ? AI.otherPrice(ctx.state) : null;
  C.messages.push({ who: 'you', text: `${image ? '📷 ' : ''}${label || q}`, sent: q, h0: C.history.length, at: Date.now() });
  C.image = null;
  follow = true;
  view_.atEnd = true;
  if (!C.title) C.title = (label || q).slice(0, 60);
  C.busy = true;
  C.live = { steps: [], text: '', t0: Date.now() };
  clearInterval(C.tick);
  C.tick = setInterval(tickLive, 1000);
  C.error = '';
  C.draft = '';
  ctx.render();
  scrollChat();
  try {
    const rateOf = (cur) => ctx.suggestedRate?.(cur) || null;
    const r = await AI.runTurn({ state: ctx.state, today: today(), provider: p.provider, model: pick.model, effort: pick.effort, history: C.history, text: recap + note + page + q, image, send: (body, o) => send(p.provider, o?.model || pick.model, body, o), rateOf, price,
      // The app checks each proposal's before→after (coachimpact) and, for big decisions, a second model reviews the answer.
      verify: makeVerify(ctx.state, today(), CI.impactOf, (s, x) => AI.applyProposal(s, x)),
      secondOpinion: ((rv) => rv && { ...rv, send: (body, o) => send(rv.provider || p.provider, rv.model, body, o) })(reviewPlan(ctx.state, p.provider, pick.model, { month: today().slice(0, 7) })),
      onStep: (e) => { if (e.type === 'tool') { if (C.live.steps.at(-1) !== e.label) C.live.steps.push(e.label); } else C.live.text = e.text; paintLive(); } });
    C.history = r.history;
    C.pendingNote = '';
    const used = { ms: r.ms, usage: r.usage, cost: r.cost, exact: !!r.exact, priced: !!price, model: r.model, auto: opt.model || p.model === AI.AUTO ? pick.why || '' : '' };
    const turn = C.messages.length;
    const at = Date.now();
    if (C.live.text) typed.add(String(at)); // already written out live: no second typing
    // Kinds of fix you trust go through by themselves (with Undo); the rest wait for your tap.
    const { auto, ask: waiting } = P.splitTrusted(r.proposals, prefs().trust || {});
    let autoId = '';
    if (auto.length && acceptTracked(auto).length) { autoId = changes().at(-1)?.id || ''; ctx.commit(); tellModel(`(Done by itself, the owner trusts these kinds of fix: ${auto.map((x) => x.title).join('; ')}.)`); }
    r.replies = withAdviceReply(r.text, r.replies); // no recommendation in the answer: a "What should I do now?" button
    if (opt.via) r.text = `(${fellWords(AI.PROVIDERS[opt.via.from]?.label || opt.via.from, opt.via.kind, AI.PROVIDERS[opt.via.to]?.label || opt.via.to)})\n\n${r.text || ''}`;
    C.messages.push({ who: 'coach', text: r.text || (r.cards?.length ? 'Here it is in a card.' : 'The coach didn\'t write an answer this time. Ask again, or try a bigger model.'), used, cards: r.cards, replies: r.replies, links: r.links || [], unchecked: r.unchecked, confidence: r.confidence || null, auto: auto.length ? { titles: auto.map((x) => x.title), id: autoId } : null, steps: C.live.steps, fresh: true, at, mood: moodNow(r) });
    for (const x of waiting) x.turn = turn;
    AI.recordSpend(ctx.state.meta, today().slice(0, 7), r.model, r.cost); AI.shareSpend(ctx.state, today().slice(0, 7));
    C.cost = (C.cost || 0) + (r.cost || 0);
    ctx.persist({ quiet: true });
    C.proposals.push(...waiting);
    for (const x of r.questions) if (!C.asked.some((a) => a.id === x.id)) C.asked.push(x);
  } catch (e) {
    C.error = String(e?.message || e);
    C.messages.pop();
    if (!C.messages.length) C.title = '';
    C.draft = label && image ? '' : q;
    C.image = image;
    // If one AI fails (no key, no credit, an outage), the next one with a key answers and says so.
    const kind = ctx.DEMO || opt.model ? null : failKind(e);
    const tried = [...(opt.via?.tried || []), p.provider];
    const to = kind && prefs().fallback !== false ? nextProvider(p.provider, (id) => !!route(id), { second: prefs().second || '', tried }) : null;
    if (to) retry = { ...opt, noQuick: true, overOk: true, via: { from: opt.via?.from || p.provider, kind: opt.via?.kind || kind, to, tried } };
  }
  C.busy = false;
  C.live = null;
  clearInterval(C.tick);
  if (retry) { C.error = ''; C.draft = ''; C.image = image; ask(q, label, retry); return; }
  keep();
  ctx.render();
  scrollChat();
  setTimeout(() => { for (const m of C.messages) delete m.fresh; }, 1500);
}

// ---------- Ask two AIs at once ----------
// Both get the question fresh (your data, no chat history) and can look things up; neither can
// change anything here. Then the one you use says where the two answers agree and differ.
async function askTwo(q) {
  if (!q) { ctx.toast('Type your question after /two'); C.draft = '/two '; ctx.render(); return; }
  const p = prefs();
  const has = (id) => (ctx.DEMO ? ['claude', 'openai'].includes(id) : !!route(id));
  const b = nextProvider(p.provider, has, { second: p.second || '' });
  if (!b) { ctx.toast('Add a key for a second AI first: ⚙ Settings → Your AIs.'); C.draft = `/two ${q}`; ctx.render(); return; }
  const sides = [p.provider, b].map((id) => ({ id, name: AI.PROVIDERS[id]?.label || id, pick: id === p.provider && p.model !== AI.AUTO ? { model: p.model, effort: AI.modelInfo(p.model)?.effort } : AI.pickAuto(id, q) }));
  C.messages.push({ who: 'you', text: `⇄ ${q}`, sent: q, h0: C.history.length, at: Date.now() });
  if (!C.title) C.title = q.slice(0, 60);
  C.busy = true;
  C.live = { steps: [`Asking ${sides[0].name} and ${sides[1].name}`], text: '', t0: Date.now() };
  clearInterval(C.tick);
  C.tick = setInterval(tickLive, 1000);
  C.error = '';
  C.draft = '';
  ctx.render();
  scrollChat();
  const rateOf = (cur) => ctx.suggestedRate?.(cur) || null;
  const one = (x) => AI.runTurn({ state: ctx.state, today: today(), provider: x.id, model: x.pick.model, effort: x.pick.effort, history: [], text: `(Another AI is asked the same question; answer on your own, in under 250 words, with the numbers that matter. Do not propose changes.)\n\n${q}`, send: (body, o) => send(x.id, o?.model || x.pick.model, body), rateOf, price: x.id === 'other' ? AI.otherPrice(ctx.state) : null });
  const out = await Promise.allSettled(sides.map(one));
  const duo = sides.map((x, k) => (out[k].status === 'fulfilled'
    ? { name: x.name, model: out[k].value.model, text: out[k].value.text || 'No answer this time.', cost: out[k].value.cost || 0, ms: out[k].value.ms }
    : { name: x.name, model: x.pick.model, text: '', error: cleanErr(out[k].reason).slice(0, 200), cost: 0 }));
  for (const d of duo) if (d.cost) AI.recordSpend(ctx.state.meta, today().slice(0, 7), d.model, d.cost); AI.shareSpend(ctx.state, today().slice(0, 7));
  let text = '';
  let cmp = null;
  const good = duo.filter((d) => !d.error);
  if (good.length === 2) {
    C.live.steps.push('Comparing the two answers');
    paintLive();
    const judge = sides[0];
    const m = AI.cheapModel(judge.id, judge.pick.model) || judge.pick.model;
    try {
      cmp = await AI.runTurn({ state: ctx.state, today: today(), provider: judge.id, model: m, effort: 'low', history: [], send: (body) => send(judge.id, m, body), rateOf, price: judge.id === 'other' ? AI.otherPrice(ctx.state) : null,
        text: `Two AIs answered the same question from the owner. Do not call tools. In at most 5 short bullets say where the two answers agree and where they disagree (numbers, advice), then one line starting with "Check:" naming what the owner should double-check before acting.\n\nQuestion: ${q}\n\nAnswer from ${duo[0].name}:\n${duo[0].text.slice(0, 4000)}\n\nAnswer from ${duo[1].name}:\n${duo[1].text.slice(0, 4000)}` });
      text = cmp.text || '';
      if (cmp.cost) AI.recordSpend(ctx.state.meta, today().slice(0, 7), cmp.model, cmp.cost); AI.shareSpend(ctx.state, today().slice(0, 7));
    } catch (e) { text = `The two answers are above. Comparing them failed: ${cleanErr(e).slice(0, 160)}`; }
  } else if (good.length === 1) text = `Only ${good[0].name} answered.`;
  else text = 'Neither AI answered. Check their keys with Test in ⚙ Settings → Your AIs.';
  const cost = duo.reduce((a, d) => a + d.cost, 0) + (cmp?.cost || 0);
  C.messages.push({ who: 'coach', text, duo, at: Date.now(), fresh: true, replies: good.length ? [`Go with ${good[0].name}'s answer: what do I do first?`] : [], used: { ms: Date.now() - C.live.t0, usage: cmp?.usage || {}, cost, exact: false, priced: true, model: cmp?.model || duo[0].model, auto: 'two AIs and a comparison' } });
  // The next question in this chat knows what the two said.
  if (good.length) C.pendingNote = [C.pendingNote, `(The owner asked two AIs "${q.slice(0, 200)}". ${good.map((d) => `${d.name} said: ${d.text.slice(0, 700)}`).join(' | ')})`].filter(Boolean).join(' ');
  C.cost = (C.cost || 0) + cost;
  ctx.persist({ quiet: true });
  C.busy = false;
  C.live = null;
  clearInterval(C.tick);
  keep();
  ctx.render();
  scrollChat();
}
function duoHTML(m) {
  if (!m.duo) return '';
  return `<div class="coach-duo" data-testid="coach-duo">${m.duo.map((d) => `<section class="coach-duo-side${d.error ? ' failed' : ''}"><h4>${esc(d.name)} <span class="muted">${esc(AI.modelName(d.model).replace(/^Claude /, ''))}${d.cost ? ` · ${esc(AI.usd(d.cost))}` : ''}</span></h4>${d.error ? `<p class="bad small">Could not answer: ${esc(d.error)}</p>` : `<div class="coach-body">${linkNumbers(mdLite(d.text))}</div>`}</section>`).join('')}</div><h4 class="coach-duo-h">Where they agree and differ</h4>`;
}

/** About how big a question is (for the cost before a big job). */
function jobSize() {
  const t = today();
  return { context: P.tokensIn(AI.systemPrompt(ctx.state, t) + AI.dataContext(ctx.state, t)), history: P.tokensIn(JSON.stringify(C.history)), steps: 4, out: 1500 };
}
function chooseHTML() {
  if (!C.choose) return '';
  return `<div class="coach-choose" data-testid="coach-choose"><p><b>A big job.</b> About what it costs with each model:</p><div class="coach-choose-btns">${C.choose.options.map((o) => `<button type="button" class="btn sm${o.id === C.choose.auto ? ' primary' : ''}" data-act="coach-choose" data-m="${esc(o.id)}">${esc(o.name.replace(/^Claude /, ''))} <small>~${esc(AI.usd(o.usd))}</small>${o.id === C.choose.auto ? ' <small>· Auto\'s pick</small>' : ''}</button>`).join('')}<button type="button" class="linkish" data-act="coach-choose-x">Cancel</button></div></div>`;
}
function askOverBudget(q, label, opt) {
  const p = prefs();
  const used = AI.spendAll(ctx.state, today().slice(0, 7)).usd;
  ctx.openSheet(`<h3>Over your AI budget <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p>You have used <b>${esc(AI.usd(used))}</b> of your <b>${esc(AI.usd(p.budget))}</b> AI budget this month.</p>
    <p class="muted small">Ask anyway, or ask with the cheapest model. Change the budget in the coach's ⚙ Settings.</p>
    <div class="btns"><button type="button" class="btn primary" id="coach-over-cheap">Ask with the cheapest model</button><button type="button" class="btn" id="coach-over-ok">Ask anyway</button><button type="button" class="btn" data-close>Not now</button></div>`, (sheet) => {
    sheet.querySelector('#coach-over-cheap').addEventListener('click', () => { ctx.closeSheet(); ask(q, label, { ...opt, overOk: true, model: AI.cheapModel(p.provider, p.model) }); });
    sheet.querySelector('#coach-over-ok').addEventListener('click', () => { ctx.closeSheet(); ask(q, label, { ...opt, overOk: true }); });
  });
}
const pageName = (tab) => (typeof document !== 'undefined' && document.querySelector(`.sidebar [data-tab="${tab}"] .lbl, .sidebar [data-tab="${tab}"]`)?.textContent?.trim()) || ({ home: 'Home', log: 'Log', reports: 'Reports', accounts: 'Accounts', goals: 'Goals', settings: 'Settings' }[tab] || tab);

// ---------- A receipt photo ----------
async function attachImage(file) {
  if (!file || !/^image\//.test(file.type || '')) { ctx.toast('Pick a photo (JPG or PNG).'); return; }
  try {
    const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    // Smaller and JPEG: enough to read a receipt, a fraction of the tokens.
    const k = Math.min(1, 1600 / Math.max(img.width, img.height, 1));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.width * k));
    cv.height = Math.max(1, Math.round(img.height * k));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const out = cv.toDataURL('image/jpeg', 0.85);
    C.image = { mime: 'image/jpeg', data: out.split(',')[1], thumb: out, name: String(file.name || 'photo').slice(0, 40) };
    ctx.render();
    setTimeout(() => document.getElementById('coach-input')?.focus(), 0);
  } catch { ctx.toast('That photo could not be read.'); }
}
const imgChipHTML = () => (C.image ? `<div class="coach-img-chip" data-testid="coach-img-chip"><img src="${C.image.thumb}" alt=""><span>${esc(C.image.name)}<small>The coach reads it and proposes the records</small></span><button type="button" class="icon-btn" data-act="coach-img-x" aria-label="Remove the photo">✕</button></div>` : '');
const attachHTML = () => `<label class="coach-attach" title="Add a photo of a receipt" aria-label="Add a photo of a receipt">📎<input type="file" accept="image/*" id="coach-file" data-testid="coach-file" hidden></label>`;

// ---------- Today's changes (each with its own Undo) ----------
const CHANGES = 'fh-ai-changes';
function changes() {
  if (!C.changes) { try { C.changes = !ctx.DEMO && isEncrypted() ? [] : JSON.parse(localStorage.getItem(CHANGES) || '[]'); } catch { C.changes = []; } }
  C.changes = (C.changes || []).filter((x) => x.day === today());
  return C.changes;
}
// The changes hold copies of your records: with encryption on they live only until the app closes.
function saveChanges() {
  if (ctx.DEMO) return;
  if (isEncrypted()) { wipeKept(); return; }
  try { localStorage.setItem(CHANGES, JSON.stringify(changes())); } catch { /* full */ }
}
/** Accepts proposals and remembers what they changed, so each can be undone on its own today. */
function acceptTracked(list) {
  const snap = P.snapshotOf(ctx.state);
  const texts = list.map(applyOne).filter(Boolean);
  if (texts.length) {
    expectCoach(list.length === 1 ? list[0].title : `${texts.length} changes from the coach`);
    changes().push({ id: `x${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, day: today(), at: Date.now(), title: list.length === 1 ? list[0].title : `${texts.length} changes`, ch: P.changeOf(snap, ctx.state) });
    saveChanges();
  }
  return texts;
}
function changesHTML() {
  const list = changes();
  if (!list.length) return '';
  return `<div class="coach-changes" data-testid="coach-changes"><span class="coach-changes-h">Today's changes</span>${list.slice().reverse().map((x) => `<span class="coach-change" title="${esc(new Date(x.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}"><span>${esc(x.title)}</span><button type="button" data-act="coach-undo-change" data-id="${esc(x.id)}" title="Put it back as it was" data-testid="coach-undo-change">↶ Undo</button></span>`).join('')}</div>`;
}

// ---------- Copy or save a chat (cards become small tables) ----------
const mdTable = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map((x) => String(x).replace(/\|/g, '/')).join(' | ')} |`)].join('\n');
function cardText(c0, key) {
  const c = { ...c0, ...(C.cardOpt[key] || {}) };
  let d;
  try { d = AI.cardData(ctx.state, c, today()); } catch { return ''; }
  const txRow = (t) => [t.date, t.note || M.category(ctx.state, t.category)?.name || '', formatMoney(t.amount, t.currency)];
  switch (c.kind) {
    case 'month': return mdTable(['Month', 'Income', 'Spent', 'Kept', 'Savings rate'], [[monthName(d.month), fm(d.income), fm(d.spent), fm(d.kept), d.rate == null ? '—' : `${Math.round(d.rate * 100)}%`]]);
    case 'categories': return mdTable(['Category', 'Spent', 'Share'], d.rows.map((r) => [r.name, fm(r.value), `${pct(r.value, d.total)}%`]));
    case 'trend': return mdTable(['Month', 'Income', 'Spent'], d.points.map((x) => [monthName(x.month), fm(x.income), fm(x.spent)]));
    case 'records': return mdTable(['Day', 'Record', 'Amount'], d.ids.map((id) => ctx.state.tx.find((t) => t.id === id)).filter(Boolean).map(txRow));
    case 'goals': return mdTable(['Goal', 'Saved', 'Target'], d.goals.map((g) => [`${g.emoji} ${g.name}`, fm(g.saved), fm(g.target)]));
    case 'afford': return `Can I afford ${fm(d.price)}? **${d.verdict}**\n\n${mdTable(['', 'Before', 'After'], [['Safe to spend a day', fm(d.safeBefore), fm(d.safeAfter)]])}`;
    case 'whatif': return mdTable(['Category', 'At this pace', 'With your changes'], d.rows.map((r) => [r.name, fm(r.pace), fm(r.projected)])) + `\n\nKept by the month's end: ${fm(d.keptBase)} → **${fm(d.kept)}**`;
    case 'payday': return d.parts ? mdTable(['Part', 'Amount'], d.parts.map((x) => [x.label, fm(x.amount)])) : '';
    case 'plan': return AI.coachPlans(ctx.state).filter((x) => !x.doneAt).map((x) => `**${x.title}**\n${x.steps.map((st) => `- [${st.done ? 'x' : ' '}] ${st.text}${st.due ? ` (${st.due})` : ''}`).join('\n')}`).join('\n\n');
    default: return '';
  }
}
function chatText() {
  const out = [`# ${C.title || 'Coach chat'}`, ''];
  C.messages.forEach((m, i) => {
    if (m.who === 'you') { out.push(`**You:** ${m.text}`, ''); return; }
    out.push(`**Coach:** ${m.text}`, '');
    (m.cards || []).forEach((c, k) => { const t = cardText(c, `${i}.${k}`); if (t) out.push(t, ''); });
  });
  return `${out.join('\n').trim()}\n`;
}
function openExport() {
  ctx.openSheet(`<h3>Copy or save this chat <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">Clean text: your questions, the coach's answers, and its cards as small tables.</p>
    <pre class="coach-export-pre">${esc(chatText().slice(0, 1200))}${chatText().length > 1200 ? '\n…' : ''}</pre>
    <div class="btns"><button type="button" class="btn primary" id="coach-exp-copy" data-testid="coach-exp-copy">Copy text</button><button type="button" class="btn" id="coach-exp-save">Save as a file (.md)</button><button type="button" class="btn" data-close>Close</button></div>`, (sheet) => {
    sheet.querySelector('#coach-exp-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(chatText()); ctx.closeSheet(); ctx.toast('Chat copied'); } catch { ctx.toast('Copying is blocked here: select the text and copy it.'); }
    });
    sheet.querySelector('#coach-exp-save').addEventListener('click', () => {
      if (ctx.DEMO) { ctx.toast('Downloads work in the installed app, not in this preview.'); return; }
      const url = URL.createObjectURL(new Blob([chatText()], { type: 'text/markdown' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `coach-chat-${today()}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      ctx.closeSheet();
    });
  });
}

// ---------- Ask from anywhere: a ✦ on every page opens the coach beside it ----------
/** The coach can answer here: set up (or the preview), and the data unlocked. */
export function ready() {
  try { return !ctx.state._sealed && (ctx.DEMO || (prefs().on && !!route(prefs().provider))); } catch { return false; }
}
const HINTS = { home: 'Why is today\'s number so low?', log: 'Anything odd in this month\'s records?', reports: 'What stands out in this report?', accounts: 'Is my money in the right accounts?', goals: 'When will I reach my goal?', budgets: 'Which budget will I break first?' };
export function dockHTML(tab) {
  if (tab === 'coach' || !ready()) return '';
  init();
  load();
  if (!C.dock) return `<button type="button" class="coach-dock" data-act="coach-dock" aria-label="Ask the coach about this page" title="Ask the coach about this page" data-testid="coach-dock">✦</button>`;
  const msgs = prefs().split ? C.messages.slice(-30) : C.messages.slice(-6);
  const off = C.messages.length - msgs.length;
  const body = msgs.length || C.busy
    ? `${msgs.map((m, j) => messageHTML(m, off + j, off + j === C.messages.length - 1)).join('')}${C.busy ? `<div id="coach-live">${liveHTML()}</div>` : ''}`
    : `<p class="muted small coach-drawer-empty">Ask about what you see here, for example: <button type="button" class="linkish" data-act="coach-starter" data-text="${esc(HINTS[tab] || 'Explain what I see on this page.')}">"${esc(HINTS[tab] || 'Explain what I see on this page.')}"</button></p>`;
  return `<aside class="coach-drawer${prefs().split ? ' split' : ''}" data-testid="coach-drawer" aria-label="AI coach"${lookAttr()} style="--coach-w:${drawerW()}px">
    <header class="coach-drawer-h"><span class="coach-ava" aria-hidden="true">✦</span><span class="coach-drawer-t"><b>Coach</b><small>knows you are on ${esc(pageName(tab))}</small></span><button type="button" class="icon-btn${prefs().split ? ' on' : ''}" data-act="coach-split" aria-pressed="${!!prefs().split}" aria-label="Side by side with the page" title="${prefs().split ? 'Float over the page' : 'Side by side with the page'}" data-testid="coach-split">◫</button><button type="button" class="icon-btn" data-act="coach-open" aria-label="Open the full chat" title="Open the full chat">⤢</button><button type="button" class="icon-btn" data-act="coach-dock-x" aria-label="Close" title="Close (Esc)">✕</button></header>
    <div class="coach-drawer-grip" data-coach-grip title="Drag to make it wider or narrower" aria-hidden="true"></div>
    <div class="coach-log" id="coach-log" aria-live="polite"><div class="coach-inner">${body}</div></div>
    <div class="coach-compose">
      ${C.error ? `<p class="coach-err" role="alert">${esc(C.error)}</p>` : ''}${chooseHTML()}${imgChipHTML()}
      <form class="coach-form coach-box" data-coach-form><textarea id="coach-input" rows="1" placeholder="Ask about this page…" data-testid="coach-input" ${C.busy ? 'disabled' : ''}>${esc(C.draft)}</textarea>${toolsHTML('', false)}</form>
    </div>
  </aside>`;
}
// The coach's own look (light or dark, whatever the app uses), and the drawer's width: this device only.
function lookAttr() { const l = prefs().look; return l === 'light' || l === 'dark' ? ` data-ctheme="${l}"` : ''; }
function drawerW() { try { return Math.max(340, Math.min(900, Number(localStorage.getItem('fh-ai-drawer-w')) || 420)); } catch { return 420; } }
function setDrawerW(w) { try { localStorage.setItem('fh-ai-drawer-w', String(Math.round(w))); } catch { /* private window */ } }

// ---------- One answer as a page you can read, print or save as PDF ----------
function docHTML(m, print = false) {
  const when = m.at ? new Date(m.at).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const nums = (m.cards || []).map((c, k) => (c.kind === 'numbers' ? cardHTML(c, `doc.${k}`) : '')).join('');
  const cards = (m.cards || []).map((c, k) => (c.kind === 'numbers' ? '' : cardHTML(c, `doc.${k}`))).join('');
  return `<article class="coach-doc-page${print ? ' print' : ''}">
    <p class="coach-doc-kicker">Finance Helper · AI coach${when ? ` · ${esc(when)}` : ''}</p>
    <h1>${esc(C.title || 'Coach')}</h1>
    <div class="coach-doc-body">${nums ? withNumbers(m.text, nums) : mdLite(m.text)}</div>
    ${confHTML(m.confidence)}
    ${cards ? `<div class="coach-cards">${cards}</div>` : ''}
  </article>`;
}
function openDoc(i) {
  const m = C.messages[i];
  if (!m || m.who !== 'coach') return;
  const prevDoc = document.querySelector('.coach-doc');
  if (prevDoc) { if (typeof prevDoc._close === 'function') prevDoc._close(); else prevDoc.remove(); }
  const el = document.createElement('div');
  el.className = 'coach-doc';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'The answer as a page');
  el.innerHTML = `<div class="coach-doc-bar"><b>${esc(C.title || 'Coach')}</b><span class="coach-tools-sp"></span>
      <button type="button" class="btn sm" data-doc="copy">Copy</button><button type="button" class="btn sm primary" data-doc="print" data-testid="coach-doc-print">Print or save as PDF</button><button type="button" class="icon-btn" data-doc="x" aria-label="Close (Esc)" title="Close (Esc)">✕</button></div>
    <div class="coach-doc-scroll">${docHTML(m)}</div>`;
  const close = () => { el.remove(); document.removeEventListener('keydown', esc1, true); };
  const esc1 = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  el._close = close;
  document.addEventListener('keydown', esc1, true);
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-doc]');
    if (!b) return;
    if (b.dataset.doc === 'x') close();
    if (b.dataset.doc === 'copy') { try { await navigator.clipboard.writeText(m.text); ctx.toast('Copied'); } catch { ctx.toast('Copying is blocked here: select the text and copy it.'); } }
    if (b.dataset.doc === 'print') {
      const root = document.getElementById('print-root');
      if (!root) return;
      root.innerHTML = docHTML(m, true);
      document.body.classList.add('printing');
      const done = () => { document.body.classList.remove('printing'); root.innerHTML = ''; window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      if (ctx.DEMO) { setTimeout(done, 4000); ctx.toast('This is how it prints. In the app, choose "Save as PDF" in the print window.'); return; }
      ctx.toast('In the print window choose "Save as PDF".');
      setTimeout(() => window.print(), 80);
    }
  });
  document.body.appendChild(el);
  el.querySelector('[data-doc="x"]').focus();
}

const WHY = {
  safe: ['Why is Safe to spend what it is?', 'Explain my "Safe to spend today" step by step, from wealth_snapshot: which money counts as spending money, the bills kept back until payday, this month\'s savings still to move, the days left, and whether my spending limit decides it. Under 120 words, plain words, the biggest factor first. End with suggest_replies.'],
  kept: ['How did I get to what I kept this month?', 'Explain what I kept this month (income minus spending, the personal side): show the month card, then in under 120 words what raised it and what pulled it down most, against last month. End with suggest_replies.'],
  spent: ['Where did this month\'s spending go?', 'Explain where my spending went this month: show the categories card, then in under 100 words the 2 biggest drivers and one thing to cut. End with suggest_replies.'],
};
/** Opens the coach beside this page with a question already asked (Why?, Home steps). */
export function askHere(prompt, label) {
  if (!ready()) { location.hash = '#coach'; return; }
  C.dock = ctx.ui.tab !== 'coach';
  newChat();
  ask(prompt, label);
}

/** "Ask the coach about this": a new chat beside the page with the question typed in (not sent) and a note for the coach. */
export function prefill(text, note = '') {
  if (!ready()) { ctx.toast('Turn on the AI coach first (Settings → AI coach)'); return; }
  init(); load();
  if (!C.busy) newChat();
  C.dock = ctx.ui.tab !== 'coach';
  C.draft = text;
  if (note) C.pendingNote = [C.pendingNote, note].filter(Boolean).join(' ');
  ctx.render();
  setTimeout(() => { const t = document.getElementById('coach-input'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); grow(t); } }, 0);
}

// ---------- The coach in Telegram (the desktop's own bot reader: /ask …) ----------
/** Answers a question from Telegram in a chat of its own; returns {text, proposals}. */
export async function askForTelegram(q) {
  const p = prefs();
  if (!route(p.provider)) throw new Error('No AI key on this computer yet: AI coach → ⚙ Settings.');
  if (P.budgetState(AI.spendAll(ctx.state, today().slice(0, 7)).usd, p.budget).over) throw new Error('Your monthly AI budget is used up. Raise it in the app, or ask there.');
  const pick = p.model === AI.AUTO ? AI.pickAuto(p.provider, q) : { model: p.model, effort: AI.modelInfo(p.model)?.effort };
  const price = p.provider === 'other' ? AI.otherPrice(ctx.state) : null;
  const sent = `(Asked from Telegram: answer in under 120 words, no cards; changes become buttons under your answer.)\n\n${q}`;
  const r = await AI.runTurn({ state: ctx.state, today: today(), provider: p.provider, model: pick.model, effort: pick.effort, history: [], text: sent, send: (body) => send(p.provider, pick.model, body), rateOf: (cur) => ctx.suggestedRate?.(cur) || null, price, maxSteps: 5 });
  AI.recordSpend(ctx.state.meta, today().slice(0, 7), r.model, r.cost); AI.shareSpend(ctx.state, today().slice(0, 7));
  ctx.persist({ quiet: true });
  saveActive();
  C.chats.unshift({ id: `t${Date.now().toString(36)}`, title: `Telegram · ${q.slice(0, 50)}`, at: today(), cost: r.cost || 0, unread: true, provider: p.provider, history: r.history,
    messages: [{ who: 'you', text: q, sent, h0: 0, at: Date.now() }, { who: 'coach', text: r.text, used: { ms: r.ms, usage: r.usage, cost: r.cost, exact: !!r.exact, priced: !!price, model: r.model }, cards: r.cards, replies: [], unchecked: r.unchecked, at: Date.now() }],
    proposals: r.proposals.map((x) => ({ ...x, turn: 1 })), touched: 2 });
  keep();
  paintNav();
  if (ctx.ui.tab === 'coach') ctx.render();
  return { text: r.text, proposals: r.proposals, model: r.model, cost: r.cost };
}
/** ✓ / ✕ tapped in Telegram: the proposal is applied (or dropped) like a tap here. */
export function decideFromTelegram(pid, accept) {
  load();
  const lists = [C.proposals, ...C.chats.filter((c) => c.id !== C.active).map((c) => c.proposals || [])];
  for (const list of lists) {
    const i = list.findIndex((x) => x.id === pid);
    if (i < 0) continue;
    const [p] = list.splice(i, 1);
    if (!accept) { keep(); return { text: 'Rejected', done: true }; }
    const text = acceptTracked([p])[0] || ''; // a failure shows its own message
    keep();
    ctx.commit();
    return { text: text || 'Done', done: true };
  }
  return { text: 'Already decided' };
}

// The ✦ next to an answer: green for good news, amber for a warning, red when over the limit.
function moodNow(r) {
  let tone = '';
  try { tone = verdict(ctx.state, today()).tone; } catch { tone = ''; }
  if (tone === 'bad') return 'bad';
  if (r?.unchecked?.length || tone === 'warn') return 'warn';
  return tone === 'good' ? 'good' : '';
}

// ---------- The coach on its own (weekly review, month review, limit alert) ----------
// Runs at most once per week / month / alert, with the cheapest model, in a chat of its own
// (your open chat isn't touched). Also sent to Telegram when the bot is linked.
let autoRunning = false;
async function runAuto() {
  const p = prefs();
  if (autoRunning || ctx.DEMO || !p.on || p.auto === false || C.busy || ctx.state._sealed || !route(p.provider)) return;
  if (P.budgetState(AI.spendAll(ctx.state, today().slice(0, 7)).usd, p.budget).over) return; // over your AI budget: no reviews by itself
  const meta = ctx.state.meta.ai || {};
  const due = AI.autoDue(ctx.state, today(), meta);
  if (!due) return;
  autoRunning = true;
  setPrefs({ [{ month: 'autoMonth', week: 'autoWeek', limit: 'autoLimit' }[due.kind]]: due.key });
  const model = p.provider === 'other' ? p.model : AI.cheapModel(p.provider, p.model);
  try {
    const price = p.provider === 'other' ? AI.otherPrice(ctx.state) : null;
    const r = await AI.runTurn({ state: ctx.state, today: today(), provider: p.provider, model, effort: 'low', history: [], text: due.prompt, send: (body) => send(p.provider, model, body), rateOf: (cur) => ctx.suggestedRate?.(cur) || null, price });
    AI.recordSpend(ctx.state.meta, today().slice(0, 7), r.model, r.cost); AI.shareSpend(ctx.state, today().slice(0, 7));
    ctx.persist({ quiet: true });
    saveActive();
    C.chats.unshift({ id: `a${Date.now().toString(36)}`, title: due.title, at: today(), cost: r.cost || 0, auto: true, unread: true, provider: p.provider, history: r.history,
      messages: [{ who: 'you', text: due.title, sent: due.prompt, h0: 0 }, { who: 'coach', text: r.text, used: { ms: r.ms, usage: r.usage, cost: r.cost, exact: !!r.exact, priced: !!price, model: r.model }, cards: r.cards, replies: r.replies, unchecked: r.unchecked }],
      proposals: r.proposals.map((x) => ({ ...x, turn: 1 })), touched: 2 });
    keep();
    paintNav();
    if (ctx.ui.tab === 'coach') ctx.render();
    try {
      const tg = await import('./telegram.js');
      if (tg.isLinked?.() && r.text) { const a = P.tgAnswer(`🧭 ${due.title}`, r.text, C.chats[0]?.proposals); tg.sendDirect(a.text, a.extra); } // HTML, with ✓ / ✕ for each proposal
    } catch { /* Telegram is optional */ }
  } catch { /* tried once; next week again */ }
  autoRunning = false;
}
const nearBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 120;
const view_ = { chat: null, top: 0, atEnd: true };
let follow = true;
const scrollChat = (force = false) => setTimeout(() => {
  const el = document.getElementById('coach-log');
  if (!el) return;
  if (force || follow) { el.scrollTo({ top: el.scrollHeight, behavior: force === 'smooth' ? 'smooth' : 'auto' }); follow = true; }
  else document.getElementById('coach-down')?.removeAttribute('hidden');
}, 0);
// A small sound and a tap on phones for good moments (only with Settings → Extras → Tactile sounds on).
function cheer() {
  try { sound.income(ctx.state); } catch { /* no audio */ }
  if (ctx.state.settings.sound !== false) try { navigator.vibrate?.(18); } catch { /* none */ }
}

// ---------- Drawing ----------

// Light formatting for the coach's text: **bold**, *italic*, `code`, ### headings, lists
// (nested with two spaces), small tables, paragraphs. Escaped first.
export function mdLite(text) {
  const inline = (l) => l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const lines = esc(text).split('\n');
  let out = '';
  const stack = []; // open list depths
  const tags = []; // 'ul' or 'ol' for each open list
  const close = (to = -1) => { while (stack.length && stack.at(-1) > to) { out += `</li></${tags.pop()}>`; stack.pop(); } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    // A table: | a | b | lines, the second one dashes.
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      close();
      const cells = (x) => x.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
      const head = cells(l);
      i += 1;
      const rows = [];
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1])) rows.push(cells(lines[++i]));
      // Money and numbers line up on the right, like a statement.
      // A column goes right only when all of it is numbers, so "Field / Value" tables stay in one line.
      const isNum = (c) => /^(<b>)?[−+-]?\d[\d\s.,  ]*(\s?([A-Z]{3}|lei|%))?(<\/b>)?$/.test(c);
      const isGap = (c) => /^(<b>)?[–—-]?(<\/b>)?$/.test(c);
      const numCol = head.map((_, k) => rows.some((r) => isNum(r[k] || '')) && rows.every((r) => isNum(r[k] || '') || isGap(r[k] || '')));
      const cls = (k) => (numCol[k] ? ' class="num"' : '');
      out += `<div class="coach-table"><table><thead><tr>${head.map((c, k) => `<th${cls(k)}>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, k) => `<td${cls(k)}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      continue;
    }
    const m = l.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)$/);
    if (m) {
      const depth = Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2));
      const tag = /\d/.test(m[2]) ? 'ol' : 'ul';
      const open = () => { out += `<${tag}>`; stack.push(depth); tags.push(tag); };
      if (!stack.length || depth > stack.at(-1)) open();
      else {
        close(depth);
        if (stack.at(-1) === depth && tags.at(-1) === tag) out += '</li>';
        else { if (stack.at(-1) === depth) { out += `</li></${tags.pop()}>`; stack.pop(); } open(); }
      }
      out += `<li>${inline(m[3])}`;
      continue;
    }
    close();
    const h = l.match(/^\s*#{1,4}\s+(.*)$/);
    if (h) { out += `<h4>${inline(h[1])}</h4>`; continue; }
    // A line that is only bold is a small heading too.
    const b = l.match(/^\s*\*\*([^*]+)\*\*:?\s*$/);
    if (b) { out += `<h4>${b[1]}</h4>`; continue; }
    if (l.trim()) out += `<p>${inline(l)}</p>`;
  }
  close();
  return out;
}

const fm = (c, cur) => formatMoney(c, cur || ctx.state.settings.currency);
const txLine = (t) => `${esc(t.note || M.category(ctx.state, t.category)?.name || '')} · ${esc(fm(t.amount, t.currency))} · ${esc(dayLabel(t.date))}`;

// ---------- Cards: drawn by the app from your records (the AI only asks for them) ----------

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const monthName = (m) => { try { return new Date(`${m}-15T12:00:00Z`).toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }); } catch { return m; } };
function recordRows(ids) {
  return ids.map((id) => ctx.state.tx.find((t) => t.id === id)).filter(Boolean).map((t) => `<button type="button" class="coach-rec" data-act="coach-open-tx" data-id="${esc(t.id)}">
    <span>${esc(t.note || M.category(ctx.state, t.category)?.name || '')}<small>${esc(dayLabel(t.date))} · ${esc(M.category(ctx.state, t.category)?.name || (t.type === 'transfer' ? 'Transfer' : ''))}</small></span>
    <b class="${t.type === 'income' ? 'income' : ''}">${t.type === 'expense' ? '−' : t.type === 'income' ? '+' : ''}${esc(fm(t.amount, t.currency))}</b></button>`).join('');
}
function catRecords(month, catId) {
  return ctx.state.tx.filter((t) => t.date?.startsWith(month) && t.category === catId && t.type !== 'transfer').sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 30).map((t) => t.id);
}
export function cardHTML(c0, key = '', opt = {}) {
  if (c0?.kind === 'compare') return CL.compareCardHTML(c0, key, opt);
  const c = { ...c0, ...(C.cardOpt[key] || {}) };
  let d;
  try { d = AI.cardData(ctx.state, c, today()); } catch { return ''; }
  const ICON = { month: '📅', categories: '🧺', trend: '📈', records: '🧾', goals: '🎯', plan: '🧭', afford: '🛒', whatif: '🎛️', payday: '💸' };
  const cur = today().slice(0, 7);
  // ‹ › on month cards, 3 / 6 / 12 on the trend: the card changes right here.
  const nav = (c.kind === 'month' || c.kind === 'categories') && d.month ? `<span class="coach-card-nav"><button type="button" data-act="coach-card-month" data-k="${esc(key)}" data-m="${esc(addMonths(d.month, -1))}" aria-label="Month before">‹</button><button type="button" data-act="coach-card-month" data-k="${esc(key)}" data-m="${esc(addMonths(d.month, 1))}" aria-label="Month after" ${d.month >= cur ? 'disabled' : ''}>›</button></span>` : '';
  const span = c.kind === 'trend' ? `<span class="coach-seg">${[3, 6, 12].map((n) => `<button type="button" data-act="coach-card-months" data-k="${esc(key)}" data-n="${n}" class="${(d.points?.length || 0) === n ? 'on' : ''}">${n}</button>`).join('')}</span>` : '';
  // The spec that gets pinned: the current month keeps rolling over.
  const spec = { ...c };
  delete spec.title;
  if (spec.month === cur) delete spec.month;
  const pin = opt.home
    ? `<button type="button" class="coach-card-pin on" data-act="coach-unpin-card" data-i="${opt.idx}" aria-label="Remove from Home" title="Remove from Home">✕</button>`
    : c.kind === 'plan' ? '' : `<button type="button" class="coach-card-pin" data-act="coach-pin-card" data-spec="${esc(JSON.stringify(spec))}" aria-label="Pin this card to Home" title="Pin to Home">📌</button>`;
  const title = (t) => `<p class="coach-card-h"><span class="coach-card-ic" aria-hidden="true">${ICON[c.kind] || '✦'}</span><span class="coach-card-t">${esc(c.title && !C.cardOpt[key] ? c.title : t)}</span>${nav}${span}${pin}</p>`;
  const big = (v, ck) => `<i class="coach-num" data-count="${Math.round(v)}" data-ck="${esc(`${key}:${ck}:${v}`)}">${esc(fm(v))}</i>`;
  const src = (t) => `<p class="coach-card-src">From your records${t ? ` · ${t}` : ''}</p>`;
  if (c.kind === 'numbers') {
    // The 2-3 figures that prove the first line, big, right under it.
    const val = (r) => (r.value == null ? '—' : r.kind === 'pct' ? `${Math.round(r.value * 100)}%` : r.kind === 'months' ? `${Math.round(r.value * 10) / 10} mo` : big(r.value, r.id));
    const rows = d.rows.filter((r) => r.value != null);
    if (!rows.length) return '';
    return `<div class="coach-numbers" data-testid="coach-numbers">${rows.map((r) => `<div class="coach-number"><span>${esc(r.label)}</span><b class="${r.kind === 'money' && r.value < 0 ? 'expense' : ''}">${val(r)}</b></div>`).join('')}</div>`;
  }
  if (c.kind === 'month') {
    // Income and Spent open their records right here.
    const tile = (lbl, v, cls = '', open = '') => (open ? `<button type="button" class="coach-tile" data-act="coach-expand" data-k="${esc(`${key}:${open}`)}" aria-expanded="${C.expand === `${key}:${open}`}"><span>${lbl} ›</span><b class="${cls}">${v}</b></button>` : `<div class="coach-tile"><span>${lbl}</span><b class="${cls}">${v}</b></div>`);
    const openType = C.expand === `${key}:income` ? 'income' : C.expand === `${key}:expense` ? 'expense' : '';
    // (records below are the month on the card, which ‹ › may have changed)
    const recs = openType ? ctx.state.tx.filter((t) => t.date?.startsWith(d.month) && t.type === openType).sort((a, b) => b.amount - a.amount).slice(0, 12).map((t) => t.id) : [];
    return `<div class="coach-card" data-testid="coach-card">${title(monthName(d.month))}<div class="coach-tiles">${tile('Income', big(d.income, 'in'), 'income', 'income')}${tile('Spent', big(d.spent, 'out'), '', 'expense')}${tile('Kept', big(d.kept, 'kept'), d.kept >= 0 ? 'income' : 'expense')}${tile('Savings rate', d.rate == null ? '—' : `${Math.round(d.rate * 100)}%`)}</div>${recs.length ? `<p class="coach-card-sub">Biggest ${openType === 'income' ? 'income' : 'spending'} this month</p><div class="coach-recs">${recordRows(recs)}</div>` : ''}${src('tap Income or Spent for the records')}</div>`;
  }
  if (c.kind === 'categories') {
    const max = Math.max(1, ...d.rows.map((r) => r.value));
    return `<div class="coach-card" data-testid="coach-card">${title(`Spending by category · ${monthName(d.month)}`)}
      <div class="coach-bars">${d.rows.length ? '' : '<p class="muted small">No spending recorded in this month.</p>'}${d.rows.map((r) => {
        const k = `${key}:${r.id}`;
        const recs = C.expand === k ? catRecords(d.month, r.id) : null;
        return `<button type="button" class="coach-bar-row" data-act="coach-expand" data-k="${esc(k)}" aria-expanded="${!!recs}"><span class="coach-bar-l">${esc(r.name)}</span><span class="coach-bar-t"><i style="--w:${Math.max(2, (r.value / max) * 100)}%" class="${r.budget && r.value > r.budget ? 'over' : ''}"></i></span><b>${esc(fm(r.value))}</b><small>${pct(r.value, d.total)}%${r.budget ? ` · budget ${esc(fm(r.budget))}` : ''}</small></button>${recs ? `<div class="coach-recs">${recordRows(recs)}</div>` : ''}`;
      }).join('')}</div>${src(`${esc(fm(d.total))} in all${d.more ? `, ${d.more} smaller categories not shown` : ''} · tap a row for its records`)}</div>`;
  }
  if (c.kind === 'trend') {
    // The app's own smooth line (hover guide), one for spending and one for income.
    const pts = (f) => d.points.map((x) => ({ date: `${x.month}-01`, label: monthName(x.month).slice(0, 3), value: f(x) }));
    const avgIn = Math.round(d.points.reduce((a, x) => a + x.income, 0) / d.points.length);
    const avgOut = Math.round(d.points.reduce((a, x) => a + x.spent, 0) / d.points.length);
    return `<div class="coach-card coach-card-wide" data-testid="coach-card">${title(`Income and spending · last ${d.points.length} months`)}
      <div class="coach-trend-stats"><span><i class="out"></i> Spent, average <b>${big(avgOut, 'aout')}</b></span><span><i class="in"></i> Income, average <b>${big(avgIn, 'ain')}</b></span></div>
      <div class="coach-line">${lineChart(pts((x) => x.spent), (v) => fm(v), { label: 'Spending by month', width: 620, height: 150 })}</div>
      <div class="coach-line in">${lineChart(pts((x) => x.income), (v) => fm(v), { label: 'Income by month', color: 'var(--income)', width: 620, height: 110 })}</div>
      ${src('hover the lines for each month')}</div>`;
  }
  if (c.kind === 'records') {
    return `<div class="coach-card" data-testid="coach-card">${title(c.text ? `Records: "${c.text}"` : c.category ? `Records: ${c.category}` : 'Records')}<div class="coach-recs">${recordRows(d.ids) || '<p class="muted small">None found.</p>'}</div>${src(`${d.count} record${d.count === 1 ? '' : 's'}${d.count > d.ids.length ? `, newest ${d.ids.length} shown` : ''} · tap one to open it`)}</div>`;
  }
  if (c.kind === 'goals') {
    return `<div class="coach-card" data-testid="coach-card">${title('Your goals')}<div class="coach-goals">${d.goals.map((g) => `<div class="coach-goal"><span>${esc(g.emoji)} ${esc(g.name)}${g.done ? ' ✓' : ''}</span><span class="coach-bar-t"><i style="--w:${Math.min(100, pct(g.saved, g.target))}%"></i></span><small>${esc(fm(g.saved))} of ${esc(fm(g.target))} · ${pct(g.saved, g.target)}%</small>${whatIfHTML(g)}</div>`).join('') || '<p class="muted small">No goals yet.</p>'}</div>${src(d.goals.some((g) => !g.done && g.target > g.saved) ? 'drag to see when you\'d get there' : '')}</div>`;
  }
  if (c.kind === 'afford') {
    // Yes or no, what it does to Safe to spend and your goals, and three ways to pay.
    const ways = [
      ['Pay now', d.verdict],
      ['Save for it', `${fm(Math.ceil(d.price / 4 / 100) * 100)} a week for 4 weeks`],
      ['Spread it', `${fm(Math.ceil(d.price / 3 / 100) * 100)} a month for 3 months`],
    ];
    let year = null;
    try { year = affordCheck(ctx.state, today(), { amount: d.price }); } catch { year = null; }
    const range = CE.sliderRange(c0.price || d.price);
    const slide = opt.home ? '' : `<label class="coach-pf has-slide coach-afford-slide"><span>Try another price</span><input type="text" inputmode="decimal" class="coach-pf-in" value="${esc(String(Math.round(d.price) / 100))}" data-afford-in="${esc(key)}" aria-label="Price"><input type="range" class="coach-pf-slide" min="${range.step}" max="${Math.max(range.max, d.price)}" step="${range.step}" value="${Math.round(d.price)}" data-afford-slide="${esc(key)}" aria-label="Price: drag to try another" data-testid="coach-afford-slide"></label>`;
    return `<div class="coach-card coach-afford tone-${esc(d.tone)}" data-testid="coach-card" data-afford="${esc(key)}">${title(`Can you afford ${fm(d.price)}?`)}${slide}<div data-afford-body>
      <p class="coach-afford-v">${d.tone === 'ok' ? '✅' : d.tone === 'warn' ? '🟡' : '⛔'} <b>${esc(d.verdict)}</b></p>
      <div class="coach-tiles"><div class="coach-tile"><span>Safe to spend a day now</span><b>${big(d.safeBefore, 'sb')}</b></div><div class="coach-tile"><span>After buying it</span><b class="${d.safeAfter < d.safeBefore ? 'expense' : ''}">${big(d.safeAfter, 'sa')}</b></div><div class="coach-tile"><span>Left at the month's end</span><b class="${d.endLeft < 0 ? 'expense' : ''}">${big(d.endLeft, 'el')}</b></div></div>
      ${d.goals.length ? `<p class="coach-card-sub">Goals move later</p><ul class="coach-afford-goals">${d.goals.map((g) => `<li>${esc(g.emoji)} ${esc(g.name)}: about <b>${g.weeks} week${g.weeks === 1 ? '' : 's'}</b> later</li>`).join('')}</ul>` : ''}
      ${d.overLimit ? `<p class="coach-warn">It goes ${esc(fm(d.overLimit))} over your spending limit.</p>` : ''}
      <p class="coach-card-sub">Three ways to pay</p><div class="coach-ways">${ways.map(([k, v]) => `<div class="coach-way"><b>${esc(k)}</b><span>${esc(v)}</span></div>`).join('')}</div>
      ${year?.text ? `<p class="coach-afford-12" data-testid="coach-afford-12"><span>Next 12 months</span>${esc(year.text)}</p>` : ''}
      ${src(d.when ? esc(d.when) : 'nothing is bought or saved')}</div></div>`;
  }
  if (c.kind === 'whatif') {
    // Sliders change the month's end right here; nothing is saved.
    return `<div class="coach-card coach-wim" data-wim="${esc(key)}" data-testid="coach-card">${title(`What if · ${monthName(d.month)}`)}
      <div class="coach-tiles"><div class="coach-tile"><span>Kept at this pace</span><b class="${d.keptBase >= 0 ? 'income' : 'expense'}">${esc(fm(d.keptBase))}</b></div><div class="coach-tile"><span>Kept with your changes</span><b class="${d.kept >= 0 ? 'income' : 'expense'}" data-wim-kept>${esc(fm(d.kept))}</b></div></div>
      <div class="coach-wim-rows">${d.rows.map((r) => `<label class="coach-wim-row"><span class="coach-wim-l">${esc(r.name)} <small>${esc(fm(r.pace))} at this pace</small></span><input type="range" min="0" max="50" step="5" value="${r.cut}" data-wim-cat="${esc(r.id)}" aria-label="Spend less on ${esc(r.name)}, percent"><b data-wim-v="${esc(r.id)}">${r.cut ? `−${r.cut}%` : 'as now'}</b></label>`).join('') || '<p class="muted small">No everyday spending yet this month.</p>'}
        <label class="coach-wim-row"><span class="coach-wim-l">More income <small>this month</small></span><input type="range" min="0" max="1000000" step="10000" value="${d.extra}" data-wim-extra aria-label="Extra income this month"><b data-wim-x>${d.extra ? `+${esc(fm(d.extra))}` : 'none'}</b></label></div>
      ${src('drag: nothing is saved')}</div>`;
  }
  if (c.kind === 'payday') {
    if (!d.parts) return `<div class="coach-card" data-testid="coach-card">${title('Payday plan')}<p class="muted small">No big income in the last 3 days.</p></div>`;
    const colors = { bills: 'var(--expense)', savings: 'var(--income)', buffer: 'var(--accent)', spending: 'var(--text-2, var(--muted))' };
    return `<div class="coach-card coach-payday" data-testid="coach-card">${title(`Payday plan · ${fm(d.amount)}`)}
      <div class="coach-split" role="img" aria-label="How the money is split">${d.parts.map((x) => `<i style="flex:${x.amount};background:${colors[x.key]}" title="${esc(x.label)}"></i>`).join('')}</div>
      <ul class="coach-split-l">${d.parts.map((x) => `<li><i style="background:${colors[x.key]}"></i><span>${esc(x.label)}</span><b>${esc(fm(x.amount))}</b><small>${pct(x.amount, d.amount)}%</small></li>`).join('')}</ul>
      ${src(`${esc(d.note)} · ${esc(d.date)}${d.payday ? ` · next income ${esc(d.payday)}` : ''}`)}</div>`;
  }
  if (c.kind === 'plan') return plansHTML(true);
  return '';
}

// The what-if card's sliders: the month's end moves as you drag (nothing is saved).
function wimInput(el) {
  const card = el.closest('[data-wim]');
  if (!card) return false;
  const key = card.dataset.wim;
  const cuts = {};
  for (const r of card.querySelectorAll('[data-wim-cat]')) cuts[r.dataset.wimCat] = Number(r.value) || 0;
  const extra = Number(card.querySelector('[data-wim-extra]')?.value) || 0;
  C.cardOpt[key] = { ...(C.cardOpt[key] || {}), cuts, extra };
  const d = P.whatIfMonth(ctx.state, today(), { cuts, extra });
  const k = card.querySelector('[data-wim-kept]');
  if (k) { k.textContent = fm(d.kept); k.className = d.kept >= 0 ? 'income' : 'expense'; }
  for (const r of card.querySelectorAll('[data-wim-v]')) { const v = cuts[r.dataset.wimV] || 0; r.textContent = v ? `−${v}%` : 'as now'; }
  const x = card.querySelector('[data-wim-x]');
  if (x) x.textContent = extra ? `+${fm(extra)}` : 'none';
  return true;
}

// The afford card's price: everything under the slider is worked out again by the app (no AI call).
function affordInput(el) {
  const key = el.dataset.affordSlide || el.dataset.affordIn;
  const [i, k] = String(key).split('.').map(Number);
  const c0 = C.messages[i]?.cards?.[k];
  const card = el.closest('[data-afford]');
  if (!c0 || !card) return;
  const price = el.dataset.affordSlide ? Number(el.value) : evalAmount(el.value);
  if (!(price > 0)) return;
  C.cardOpt[key] = { ...(C.cardOpt[key] || {}), price };
  const tmp = document.createElement('div');
  tmp.innerHTML = cardHTML(c0, key);
  const fresh = tmp.firstElementChild;
  if (!fresh) return;
  card.className = fresh.className;
  card.querySelector('[data-afford-body]')?.replaceWith(fresh.querySelector('[data-afford-body]'));
  const t = card.querySelector('.coach-card-t');
  if (t) t.textContent = fresh.querySelector('.coach-card-t')?.textContent || '';
  const other = card.querySelector(el.dataset.affordSlide ? '[data-afford-in]' : '[data-afford-slide]');
  if (other && other !== document.activeElement) other.value = el.dataset.affordSlide ? String(price / 100) : String(price);
}

// What if you saved X a month: drag, and the finish month moves (nothing is saved).
const STEP = 10000; // 100 a slider step, in bani
function whatIfAt(left, v) {
  const months = Math.ceil(left / Math.max(1, v));
  return { months, when: monthName(addMonths(today().slice(0, 7), months)) };
}
function whatIfHTML(g) {
  const left = g.target - g.saved;
  if (g.done || left <= 0) return '';
  const max = Math.max(STEP * 2, Math.ceil(left / STEP) * STEP);
  const v = Math.min(max, Math.max(STEP, Math.round(left / 12 / STEP) * STEP));
  const r = whatIfAt(left, v);
  return `<label class="coach-whatif"><span>Save <b data-wv>${esc(fm(v))}</b> a month → there by <b data-wd>${esc(r.when)}</b> <small data-wm>(${r.months} month${r.months === 1 ? '' : 's'})</small></span><input type="range" min="${STEP}" max="${max}" step="${STEP}" value="${v}" data-whatif="${left}" aria-label="Save per month for ${esc(g.name)}"></label>`;
}

/** Cards you pinned from the coach, on Home (synced across devices). */
export function pinnedHome() {
  const list = pinnedCardsOf(ctx.state);
  if (!list.length || ctx.state._sealed) return '';
  return `<section class="card coach-pins" data-testid="coach-pins"><h2>Pinned from the coach <button class="card-link right" data-go="coach">Open coach</button></h2><div class="coach-cards">${list.map((c, i) => cardHTML(c, `home:${i}`, { home: true, idx: i })).join('')}</div></section>`;
}

// ---------- Plans and memory ----------

function plansHTML(inCard = false) {
  const plans = AI.coachPlans(ctx.state).filter((p) => !p.doneAt);
  if (!plans.length) return inCard ? '<div class="coach-card"><p class="muted small">No open plans.</p></div>' : '';
  const t = today();
  return `<div class="${inCard ? 'coach-card' : 'coach-plans'}" data-testid="coach-plans">${inCard ? '' : '<h3 class="coach-sec-h">Your plans</h3>'}${plans.map((p) => {
    const done = p.steps.filter((x) => x.done).length;
    const ring = `<span class="coach-ring" style="--p:${Math.round((done / p.steps.length) * 100)}" aria-label="${done} of ${p.steps.length} done"><b>${done}/${p.steps.length}</b></span>`;
    const next = p.steps.find((x) => !x.done);
    if (!inCard) {
      return `<details class="coach-plan coach-plan-ring"><summary>${ring}<span class="coach-plan-t"><b>${esc(p.title)}</b><small>${next ? `Next: ${esc(next.text)}${next.due ? ` · ${esc(dayLabel(next.due))}` : ''}` : 'All done'}</small></span></summary>
        <ul class="coach-plan-steps">${p.steps.map((st) => `<li class="${st.done ? 'done' : st.due && st.due < t ? 'late' : ''}"><label><input type="checkbox" data-coach-step="${esc(p.id)}|${esc(st.id)}" ${st.done ? 'checked' : ''}> <span>${esc(st.text)}</span>${st.due ? `<small>${st.done ? '' : st.due < t ? 'late · ' : ''}${esc(dayLabel(st.due))}</small>` : ''}</label></li>`).join('')}</ul>
        <button type="button" class="linkish coach-plan-del" data-act="coach-plan-del" data-id="${esc(p.id)}">Delete plan</button></details>`;
    }
    return `<div class="coach-plan"><div class="coach-plan-h"><b>${esc(p.title)}</b><small>${done} of ${p.steps.length} done</small><button type="button" class="coach-plan-x" data-act="coach-plan-del" data-id="${esc(p.id)}" aria-label="Delete this plan" title="Delete plan">✕</button></div>
      <ul class="coach-plan-steps">${p.steps.map((st) => `<li class="${st.done ? 'done' : st.due && st.due < t ? 'late' : ''}"><label><input type="checkbox" data-coach-step="${esc(p.id)}|${esc(st.id)}" ${st.done ? 'checked' : ''}> <span>${esc(st.text)}</span>${st.due ? `<small>${st.done ? '' : st.due < t ? 'late · ' : ''}${esc(dayLabel(st.due))}</small>` : ''}</label></li>`).join('')}</ul></div>`;
  }).join('')}</div>`;
}

function memorySheetHTML() {
  const notes = AI.coachNotes(ctx.state);
  return `<h3>What the coach remembers <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">Facts you confirmed. They go with every question, so it doesn't ask again. Synced to your devices.</p>
    <ul class="coach-mem">${notes.map((x) => `<li><input type="text" value="${esc(x.text)}" data-coach-note="${esc(x.id)}" aria-label="Remembered fact"><button type="button" class="icon-btn" data-act="coach-note-del" data-id="${esc(x.id)}" aria-label="Forget">✕</button></li>`).join('') || '<li class="muted small">Nothing yet. When you tell the coach a lasting fact, it offers to remember it.</li>'}</ul>
    <form class="coach-mem-add" data-coach-note-form><input type="text" id="coach-note-new" placeholder="Add a fact, e.g. Work fees are paid back by clients" maxlength="200" data-testid="coach-note-new"><button type="submit" class="btn sm" data-testid="coach-note-add">Add</button></form>`;
}
function openMemory() {
  ctx.openSheet(memorySheetHTML(), (sheet) => {
    sheet.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && el.dataset.act.startsWith('coach-')) { e.stopPropagation(); onClick(el.dataset.act, el); } });
    sheet.addEventListener('change', (e) => { const id = e.target?.dataset?.coachNote; if (id) { e.stopPropagation(); if (AI.editNote(ctx.state, id, e.target.value)) { ctx.commit(); ctx.toast('Saved'); } } });
    sheet.addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); const i = sheet.querySelector('#coach-note-new'); if (AI.addNote(ctx.state, i?.value || '')) { ctx.commit(); openMemory(); } });
  });
}

// ---------- One message ----------

function messageHTML(m, i, last) {
  const when = m.at ? new Date(m.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  if (m.who === 'you') {
    const lastYou = !C.busy && C.messages.slice(i + 1).every((x) => x.who !== 'you');
    return `<div class="coach-you-row" id="coach-m-${i}">${lastYou ? `<button type="button" class="coach-edit" data-act="coach-edit" data-i="${i}" aria-label="Edit your question" title="Edit and ask again">✎</button>` : ''}<div class="coach-msg you"${when ? ` title="${esc(when)}"` : ''}><p>${esc(m.text)}</p></div></div>`;
  }
  // "numbers" tiles sit under the first line (the verdict); other cards come after the answer.
  const nums = (m.cards || []).map((c, k) => (c.kind === 'numbers' ? cardHTML(c, `${i}.${k}`) : '')).join('');
  const cards = (m.cards || []).map((c, k) => (c.kind === 'numbers' ? '' : cardHTML(c, `${i}.${k}`))).join('');
  // A long answer is a decision card: the verdict, the tiles, then the whole answer in view
  // (tables, steps, headings), then the cards and the buttons. Nothing hides behind a fold.
  const dec = decisionParts(m.text);
  const fold = dec ? `<div class="coach-verdict-big" data-testid="coach-verdict">${linkNumbers(mdLite(dec.verdict))}</div>${nums}<div class="coach-body" data-testid="coach-body">${linkNumbers(mdLite(dec.rest))}</div>` : '';
  const why = '';
  const long = m.text.length > 2400 && !m.open;
  const props = C.proposals.filter((x) => x.turn === i);
  const warn = m.unchecked?.length ? `<p class="coach-warn" data-testid="coach-unchecked">⚠ Not found in your records: ${m.unchecked.map(esc).join(', ')}. They may be suggestions or estimates: check before you act.</p>` : '';
  // open_screen: buttons to the place in the app the answer talks about (stay on older answers too).
  const links = CL.linksHTML(m); // + Show me / Show on my plan (js/screens/coachlinks.js)
  const replies = last && !C.busy && m.replies?.length ? `<div class="coach-replies" data-testid="coach-replies">${m.replies.map((r) => `<button type="button" class="coach-reply" data-act="coach-reply" data-text="${esc(r)}">${esc(r)}</button>`).join('')}</div>` : '';
  const acts = `<div class="coach-acts${last ? ' last' : ''}">
      <button type="button" class="coach-act" data-act="coach-copy" data-i="${i}" title="Copy" aria-label="Copy">⧉</button>
      ${last && !C.busy ? `<button type="button" class="coach-act" data-act="coach-retry" data-i="${i}" title="Try again" aria-label="Try again" data-testid="coach-retry">↻</button>` : ''}
      <button type="button" class="coach-act${m.rate === 1 ? ' on' : ''}" data-act="coach-rate" data-i="${i}" data-v="1" title="Helpful" aria-label="Helpful">👍</button>
      <button type="button" class="coach-act${m.rate === -1 ? ' on' : ''}" data-act="coach-rate" data-i="${i}" data-v="-1" title="Not helpful" aria-label="Not helpful">👎</button>
      <button type="button" class="coach-act${m.pinned ? ' on' : ''}" data-act="coach-pin-msg" data-i="${i}" title="${m.pinned ? 'Unpin' : 'Pin to the top of this chat'}" aria-label="${m.pinned ? 'Unpin' : 'Pin'}">📌</button>
      <button type="button" class="coach-act" data-act="coach-tg" data-i="${i}" title="Send to Telegram" aria-label="Send to Telegram">✈</button>
      ${CL.notebookBtn(i)}<button type="button" class="coach-act" data-act="coach-doc" data-i="${i}" title="Read as a page · print or save as PDF" aria-label="Read as a page" data-testid="coach-doc">📄</button>
      ${m.used ? `<span class="coach-info" tabindex="0" aria-label="Details: time, tokens, cost, model" title="${esc(AI.usd(m.used.cost || 0))}${when ? ` · ${esc(when)}` : ''}">ⓘ<span class="coach-info-pop">${usedLine(m.used)}</span></span>` : ''}</div>`;
  // Drawing cards and buttons isn't work worth listing: only the looking-up steps show.
  const did = (m.steps || []).filter((x) => x !== 'Writing reply buttons' && x !== 'Drawing a card');
  const steps = did.length ? `<details class="coach-did"><summary>${did.length} step${did.length === 1 ? '' : 's'}: ${esc(did.slice(0, 3).join(' · '))}${did.length > 3 ? '…' : ''}</summary><ul>${did.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
  return `<div class="coach-row" id="coach-m-${i}"><span class="coach-ava${m.mood ? ` mood-${m.mood}` : ''}" aria-hidden="true" title="${{ good: 'Good news', warn: 'Worth a look', bad: 'Over your limit' }[m.mood] || ''}">✦</span><div class="coach-turn${m.fresh ? ' fresh' : ''}"${m.at ? ` data-at="${m.at}"` : ''}>${steps}
    ${duoHTML(m)}<div class="coach-msg coach${long ? ' long' : ''}">${fold || (nums ? withNumbers(m.text, nums) : linkNumbers(mdLite(m.text)))}${long ? `<button type="button" class="coach-more" data-act="coach-open-msg" data-i="${i}">Show all</button>` : ''}</div>
    ${checkHTML(m, i)}${confHTML(m.confidence)}${warn}${autoHTML(m.auto)}${cards ? `<div class="coach-cards">${cards}</div>` : ''}
    ${props.length ? proposalsBlock(props, i) : ''}
    ${links}${why}${acts}${last && !C.busy ? rewriteHTML(m) : ''}${replies}</div></div>`;
}

// Under the newest answer: ask for it again another way (a normal question about the last answer).
function rewriteHTML(m) {
  if (String(m.text || '').length < 200) return '';
  return `<div class="coach-rewrite" data-testid="coach-rewrite" aria-label="Say it another way">${REWRITES.map((r) => `<button type="button" class="coach-rw" data-act="coach-rewrite" data-id="${r.id}">${esc(W(r.label))}</button>`).join('')}</div>`;
}
// A short answer with number tiles: the first paragraph, the tiles, then the rest.
function withNumbers(text, nums) {
  const t = String(text || '');
  // After the bold verdict when there is one, else after the first paragraph.
  const bold = t.search(/(^|\n\n)\s*\*\*/);
  const from = bold > 0 ? bold + 2 : 0;
  const cut = t.indexOf('\n\n', from);
  if (bold > 0 && cut > 0) return `${linkNumbers(mdLite(t.slice(0, bold)))}<div class="coach-verdict-l">${linkNumbers(mdLite(t.slice(from, cut)))}</div>${nums}${linkNumbers(mdLite(t.slice(cut + 2)))}`;
  if (cut < 0) return `<div class="coach-verdict-l">${linkNumbers(mdLite(t))}</div>${nums}`;
  return `<div class="coach-verdict-l">${linkNumbers(mdLite(t.slice(0, cut)))}</div>${nums}${linkNumbers(mdLite(t.slice(cut + 2)))}`;
}

function questionsNow() {
  const local = AI.recordQuestions(ctx.state, today());
  const alive = (q) => q.txIds.every((id) => ctx.state.tx.some((t) => t.id === id && !t.aiOk));
  C.asked = C.asked.filter(alive);
  const ids = new Set(local.flatMap((q) => q.txIds));
  return [...C.asked.filter((q) => !q.txIds.some((id) => ids.has(id))), ...local];
}

function questionHTML(q, ready = true) {
  const recs = q.txIds.map((id) => ctx.state.tx.find((t) => t.id === id)).filter(Boolean);
  const answers = q.kind === 'ai' ? [{ id: 'ok', label: 'Yes, it\'s right' }, { id: 'edit', label: 'Fix it' }, { id: 'delete', label: 'Not real: delete' }] : AI.answersFor(q);
  return `<li class="coach-q" data-testid="coach-q">
    <p class="coach-q-text">${esc(qText(q.text))}</p>
    ${recs.map((t) => `<p class="muted small coach-q-rec">${txLine(t)}</p>`).join('')}
    <div class="btns">${answers.map((a) => `<button type="button" class="btn sm${a.id === answers[0].id ? ' primary' : ''}" data-act="coach-answer" data-q="${esc(q.id)}" data-a="${a.id}">${esc(a.label)}</button>`).join('')}
      ${ready ? `<button type="button" class="linkish coach-explain" data-act="coach-explain" data-q="${esc(q.id)}">Tell the coach…</button>` : ''}</div>
  </li>`;
}

// "Note: "a" → "b"" shows as the old value struck through and the new one highlighted.
function diffLine(l) {
  const m = /^([A-Z][\w ]{0,24}):\s*(.+?)\s+→\s+(.+)$/.exec(String(l));
  if (!m) return `<p class="small coach-p-line">${esc(l)}</p>`;
  return `<p class="small coach-p-line coach-diff"><span class="coach-diff-l">${esc(m[1])}</span><del>${esc(m[2])}</del><span aria-hidden="true">→</span><ins>${esc(m[3])}</ins></p>`;
}
// ---------- Proposals: one card, or one bundle with ticks ("7 fixes", one Accept) ----------
// Each account before → after the ticked proposals (worked out on a copy, js/coachplus.js bundleBalances).
function balancesHTML(props) {
  const on = props.filter((x) => !C.off.has(x.id));
  const moves = on.filter((x) => ['propose_move_money', 'propose_add_record', 'propose_edit_record', 'propose_delete_record'].includes(x.proposal?.name));
  if (!moves.length || (props.length === 1 && props[0].proposal?.name !== 'propose_move_money')) return '';
  let rows = [];
  try { rows = P.bundleBalances(ctx.state, on, AI.applyProposal); } catch { rows = []; }
  if (!rows.length) return '';
  const est = on.some((x) => x.proposal?.estimated);
  const diff = (r) => { const d = r.after - r.before; return `<span class="${d < 0 ? 'neg' : 'pos'}">${d < 0 ? '−' : '+'}${esc(fm(Math.abs(d), r.currency))}</span>`; };
  return `<div class="coach-table coach-bal" data-testid="coach-balances"><table><thead><tr><th>Account</th><th>Now</th><th>After</th><th>Change</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="num">${esc(fm(r.before, r.currency))}</td><td class="num"><b>${esc(fm(r.after, r.currency))}</b></td><td class="num">${diff(r)}</td></tr>`).join('')}</tbody></table>${est ? '<p class="muted small">≈ includes an estimated exchange: correct "Arrives" if the bank gave a different amount.</p>' : ''}</div>`;
}
function proposalsBlock(props, turn) {
  if (props.length === 1) return `<div class="coach-pblock" data-testid="coach-proposals"><h3 class="coach-sec-h">Waiting for your OK</h3><ul class="coach-list">${proposalHTML(props[0])}</ul>${balancesHTML(props)}</div>`;
  const on = props.filter((x) => !C.off.has(x.id));
  const t = turn == null ? '' : ` data-turn="${turn}"`;
  return `<div class="coach-pblock coach-bundle" data-testid="coach-proposals">
    <div class="coach-bundle-h"><b>${props.length} fixes</b><span class="muted small">Untick any you don't want</span></div>
    <ul class="coach-list">${props.map((p) => proposalHTML(p, true)).join('')}</ul>
    ${balancesHTML(props)}
    <div class="btns"><button type="button" class="btn primary" data-act="coach-accept-all"${t} data-testid="coach-accept-all" ${on.length ? '' : 'disabled'}>${esc(W('Accept'))} ${on.length === props.length ? `all ${on.length}` : on.length}</button><button type="button" class="btn" data-act="coach-reject-all"${t}>${esc(W('Reject all'))}</button></div>
  </div>`;
}
function trustLink(p) {
  const k = P.trustKind(p);
  if (!k) return '';
  const kind = P.TRUST_KINDS.find((x) => x.id === k);
  return `<button type="button" class="linkish coach-trust" data-act="coach-trust" data-kind="${k}" data-id="${esc(p.id)}" title="From now on, this kind of fix is done without asking (you can always Undo)">Always do this kind: ${esc(kind.label.toLowerCase())}</button>`;
}
function recordOf(p) {
  const id = p.proposal?.id;
  if (!id || !['propose_edit_record', 'propose_delete_record'].includes(p.proposal.name)) return '';
  const t = ctx.state.tx.find((x) => x.id === id);
  return t ? `<p class="coach-p-rec${p.proposal.name === 'propose_delete_record' ? ' gone' : ''}">${txLine(t)}</p>` : '';
}
function confHTML(c) {
  if (!c?.level) return '';
  const word = { sure: 'Sure', fairly: 'Fairly sure', guess: 'Guessing' }[c.level] || '';
  return `<p class="coach-conf lvl-${c.level}" data-testid="coach-conf" title="How sure the coach is about this answer"><i aria-hidden="true"></i>${word}${c.why ? ` <span>· ${esc(c.why)}</span>` : ''}</p>`;
}
function autoHTML(a) {
  if (!a?.titles?.length) return '';
  const undo = a.id && changes().some((x) => x.id === a.id) ? `<button type="button" data-act="coach-undo-change" data-id="${esc(a.id)}">↶ Undo</button>` : '';
  return `<div class="coach-auto" data-testid="coach-auto"><span>✓ Done by itself (you trust these): ${a.titles.map(esc).join(' · ')}</span>${undo}</div>`;
}
// Numbers in an answer that are a record, a month total or a category total become links to those records.
const behindCache = new Map();
function behind(v) {
  let latest = 0;
  for (const t of ctx.state.tx || []) if ((t.updatedAt || 0) > latest) latest = t.updatedAt || 0;
  const key = `${ctx.state.tx.length}:${latest}:${v}`;
  if (!behindCache.has(key)) { if (behindCache.size > 400) behindCache.clear(); let r = null; try { r = P.recordsBehind(ctx.state, v, today()); } catch { r = null; } behindCache.set(key, r); }
  return behindCache.get(key);
}
function linkNumbers(html) {
  return String(html).split(/(<[^>]+>)/).map((part, i, all) => {
    if (part.startsWith('<')) return part;
    // not inside a link or a button already
    const before = all.slice(0, i).join('');
    if ((before.match(/<(a|button)\b/g) || []).length > (before.match(/<\/(a|button)>/g) || []).length) return part;
    return part.replace(/(?<![\d.,])\d{1,3}(?:[   ]\d{3})+(?![\d])|(?<![\d.,])\d{3,7}(?![\d.,]?\d)/g, (raw) => {
      const v = Number(raw.replace(/[   ]/g, ''));
      if (v >= 1900 && v <= 2100 && !/\s/.test(raw)) return raw;
      return behind(v) ? `<button type="button" class="coach-numlink" data-act="coach-behind" data-v="${v}" title="See the records behind this number">${raw}</button>` : raw;
    });
  }).join('');
}
function openBehind(v) {
  const r = behind(v);
  if (!r) return;
  const recs = r.txIds.map((id) => ctx.state.tx.find((t) => t.id === id)).filter(Boolean).sort((a, b) => (a.date < b.date ? 1 : -1));
  ctx.openSheet(`<h3>${esc(r.label)} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small">${recs.length} record${recs.length === 1 ? '' : 's'} · ${esc(fm(r.total))} in all</p>
    <ul class="coach-behind">${recs.slice(0, 80).map((t) => `<li><button type="button" class="coach-behind-r" data-act="coach-behind-open" data-id="${esc(t.id)}">${txLine(t)}</button></li>`).join('')}</ul>
    ${recs.length > 80 ? `<p class="muted small">…and ${recs.length - 80} more</p>` : ''}`, (sheet) => {
    sheet.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (el && el.dataset.act.startsWith('coach-')) { e.stopPropagation(); onClick(el.dataset.act, el); } });
  });
}

function proposalHTML(p, tick = false) {
  const err = C.editErr[p.id];
  const body = `<b data-ptitle>${esc(p.title)}</b>${p.edited ? ' <span class="coach-p-edited">changed by you</span>' : ''}${recordOf(p)}<div data-plines>${p.lines.map(diffLine).join('')}</div>${p.reason ? `<p class="muted small">Why: ${esc(p.reason)}</p>` : ''}${impactHTML(p)}${editHTML(p, tick)}${err ? `<p class="coach-p-err" role="alert" data-testid="coach-p-err">${esc(err)}</p>` : ''}`;
  if (tick) {
    const on = !C.off.has(p.id);
    return `<li class="coach-p coach-p-tick${on ? '' : ' off'}" data-testid="coach-proposal" data-pid="${esc(p.id)}">
      <button type="button" class="coach-tick" role="checkbox" aria-checked="${on}" data-act="coach-tick" data-id="${esc(p.id)}" aria-label="${on ? 'Untick' : 'Tick'}: ${esc(p.title)}">${on ? '✓' : ''}</button>
      <div class="coach-p-b">${body}${trustLink(p)}</div>
    </li>`;
  }
  return `<li class="coach-p" data-testid="coach-proposal" data-pid="${esc(p.id)}">
    ${body}
    <div class="btns"><button type="button" class="btn sm primary" data-act="coach-accept" data-id="${esc(p.id)}" data-testid="coach-accept" ${err ? 'disabled' : ''}>${esc(W('Accept'))}${p.edited ? ' changed' : ''}</button><button type="button" class="btn sm" data-act="coach-reject" data-id="${esc(p.id)}">${esc(W('Reject'))}</button>${trustLink(p)}</div>
  </li>`;
}

// ---------- Before → after on a proposal (js/coachimpact.js: the app's own numbers on a copy) ----------
const impactMemo = CI.impactCache(80);
const stamp = () => `${today()}|${ctx.state.tx.length}|${ctx.state.settings.updatedAt || 0}|${(ctx.state.recurring || []).length}|${(ctx.state.goals || []).length}|${ctx.state.tx.at(-1)?.updatedAt || 0}`;
function impactRows(p) {
  if (ctx.state._sealed || !p?.proposal) return [];
  const k = stamp();
  const before = impactMemo(`before|${k}`, () => CI.snapshot(ctx.state, today()));
  const r = impactMemo(`${k}|${JSON.stringify(p.proposal)}`, () => CI.impactOf(ctx.state, p, today(), (s, x) => AI.applyProposal(s, x), { before }));
  return r.ok ? r.rows : [];
}
function impactHTML(p) {
  const parts = CI.impactParts(impactRows(p), { hidden: isMoneyHidden() });
  if (!parts.length) return '';
  return `<p class="coach-impact" data-testid="coach-impact" title="What it changes, worked out by the app on a copy of your data"><span class="coach-impact-l">If you accept</span>${parts.map((x) => `<span class="coach-imp ${x.good ? 'up' : 'down'}" data-imp="${x.id}">${esc(x.text)}</span>`).join('')}</p>`;
}

// ---------- Change a proposal before Accept (js/coachedit.js: re-checked like the AI's own) ----------
const asUnits = (bani) => String(Math.round(Number(bani) || 0) / 100);
function fieldHTML(p, f) {
  const a = `data-pedit="${esc(p.id)}" data-key="${esc(f.key)}" data-type="${f.type}" aria-label="${esc(f.label)}"`;
  let input;
  if (f.type === 'amount' || f.type === 'signed') input = `<input type="text" inputmode="decimal" class="coach-pf-in" value="${esc(asUnits(f.value))}" ${a}>`;
  else if (f.type === 'day') input = `<input type="number" min="1" max="31" step="1" class="coach-pf-in sm" value="${esc(f.value ?? '')}" ${a}>`;
  else if (f.type === 'date') input = `<input type="date" class="coach-pf-in" value="${esc(f.value || '')}" ${a}>`;
  else if (f.type === 'month') input = `<input type="month" class="coach-pf-in" value="${esc(f.value || '')}" ${a}>`;
  else input = `<select class="coach-pf-in" ${a}>${(f.options || []).map((o) => `<option${o === f.value ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  const slide = f.slider ? `<input type="range" class="coach-pf-slide" min="${f.slider.min}" max="${f.slider.max}" step="${f.slider.step}" value="${Math.round(f.value)}" data-pslide="${esc(p.id)}" data-key="${esc(f.key)}" data-type="${f.type}" aria-label="${esc(f.label)}: drag to try another amount" data-testid="coach-pslide">` : '';
  return `<label class="coach-pf${f.slider ? ' has-slide' : ''}"><span>${esc(f.label)}</span>${input}${slide}</label>`;
}
function editHTML(p, tick) {
  let fields = [];
  try { fields = CE.editFields(ctx.state, p); } catch { fields = []; }
  if (!fields.length) return '';
  // In a bundle of fixes the fields wait behind "Change"; a single proposal shows them (sliders always).
  const open = !tick || C.editOpen.has(p.id) || fields.some((f) => f.slider);
  if (!open) return `<button type="button" class="linkish coach-p-change" data-act="coach-p-change" data-id="${esc(p.id)}">✎ Change</button>`;
  return `<div class="coach-pfields" data-testid="coach-pfields">${fields.map((f) => fieldHTML(p, f)).join('')}</div>`;
}
const fieldValue = (el) => {
  const t = el.dataset.type;
  if (t === 'amount' || t === 'signed') return el.type === 'range' ? Number(el.value) : evalAmount(el.value);
  if (t === 'day') return Number(el.value);
  return el.value;
};
/** A field changed: re-check the proposal; the card (and its before → after) follows. */
function editField(el, { live = false } = {}) {
  const id = el.dataset.pedit || el.dataset.pslide;
  const i = C.proposals.findIndex((x) => x.id === id);
  if (i < 0) return;
  const v = fieldValue(el);
  if (v == null || (typeof v === 'number' && !Number.isFinite(v))) { C.editErr[id] = 'Type an amount, like 250 or 120+45'; repaintProposal(id, el); return; }
  const r = CE.editProposal(ctx.state, C.proposals[i], el.dataset.key, v, AI.checkProposal, { rateOf: (cur) => ctx.suggestedRate?.(cur) || null, today: today() });
  if (r.ok) { C.proposals[i] = r.entry; delete C.editErr[id]; } else C.editErr[id] = r.error[0].toUpperCase() + r.error.slice(1);
  if (live) { paintDrag(id, el); return; }
  keep();
  repaintProposal(id, el);
}
// While dragging: only the number field, the title and the before → after change (no full redraw).
function paintDrag(id, el) {
  const li = el.closest('[data-pid]');
  const p = C.proposals.find((x) => x.id === id);
  if (!li || !p) return;
  const box = li.querySelector(`[data-pedit][data-key="${el.dataset.key}"]`);
  if (box) box.value = asUnits(el.value);
  const t = li.querySelector('[data-ptitle]');
  if (t) t.textContent = p.title;
  const ls = li.querySelector('[data-plines]');
  if (ls) ls.innerHTML = p.lines.map(diffLine).join('');
  const old = li.querySelector('.coach-impact');
  const html = impactHTML(p) || '<p class="coach-impact" hidden></p>';
  if (old) old.outerHTML = html;
  else li.querySelector('.coach-pfields')?.insertAdjacentHTML('beforebegin', html);
}
function repaintProposal(id, el) {
  const li = document.querySelector(`[data-pid="${CSS.escape(id)}"]`);
  const p = C.proposals.find((x) => x.id === id);
  if (!li || !p) { ctx.render(); return; }
  const key = el?.dataset.key;
  const kind = el?.dataset.pslide ? 'pslide' : 'pedit';
  const had = el && document.activeElement === el;
  li.outerHTML = proposalHTML(p, li.classList.contains('coach-p-tick'));
  // The cursor stays where you were (Tab to another card's field keeps that one).
  if (had || !document.activeElement || document.activeElement === document.body) document.querySelector(`[data-pid="${CSS.escape(id)}"] [data-${kind}][data-key="${key}"]`)?.focus?.();
}

const num = (x) => Math.round(x || 0).toLocaleString('en').replace(/,/g, ' ');
/** "⏱ 3.4 s · 20 230 tokens (19 615 read · 615 written) · $0.0006 · Haiku 5.5" under an answer. */
export function usedLine(u) {
  const read = (u.usage?.input || 0) + (u.usage?.cacheRead || 0) + (u.usage?.cacheWrite || 0);
  const wrote = u.usage?.output || 0;
  const info = AI.modelInfo(u.model);
  // Exact when OpenRouter billed it or Anthropic's list price applies; ≈ for estimated prices.
  const price = !info && !u.exact && !u.priced ? 'price unknown' : `${(info?.approx || u.priced) && !u.exact ? '≈' : ''}${AI.usd(u.cost)}`;
  return `<div class="coach-used" data-testid="coach-used"><span>⏱ ${((u.ms || 0) / 1000).toFixed(1)} s</span><span>${num(read + wrote)} tokens <i>(${num(read)} read · ${num(wrote)} written)</i></span><b>${esc(price)}</b><span>${esc(AI.modelName(u.model).replace(/^Claude /, ''))}${u.auto ? ` <i>· Auto: ${esc(u.auto)}</i>` : ''}</span></div>`;
}

function spendLine() {
  const m = AI.spendIn(ctx.state, today().slice(0, 7));
  return m.n ? `This month: <b>${esc(AI.usd(m.usd))}</b> on ${m.n} question${m.n === 1 ? '' : 's'}` : 'No AI costs this month yet';
}

function modelCard(m, cur, mine) {
  const t = AI.typicalCost(m.id);
  const avg = mine?.n ? ` · your average ${AI.usd(mine.usd / mine.n)} (${mine.n})` : '';
  return `<button type="button" class="coach-model${m.id === cur ? ' on' : ''}" data-act="coach-pick" data-model="${m.id}" data-testid="coach-model-${m.id}">
    <span class="coach-model-h"><b>${esc(m.name)}</b><span class="coach-tag">${esc(m.tag)}</span>${m.id === cur ? '<span class="coach-check">✓</span>' : ''}</span>
    <span class="coach-model-t"><b>Use it for:</b> ${esc(m.use)}</span>
    ${m.not ? `<span class="coach-model-t"><b>Not for:</b> ${esc(m.not)}</span>` : ''}
    <span class="coach-model-f">${esc(m.speed)} · ${m.approx ? 'roughly' : 'about'} ${esc(AI.usd(t.lo))} – ${esc(AI.usd(t.hi))} per question${esc(avg)}</span>
  </button>`;
}

function modelSheetHTML(tab) {
  const p = prefs();
  const cur = tab === p.provider ? p.model : '';
  const spend = AI.spendIn(ctx.state, today().slice(0, 7)).byModel;
  const list = AI.modelsOf(tab);
  const big = list.slice().sort((a, b) => b.tier - a.tier);
  const autoText = tab === 'claude'
    ? 'Chooses the right model for each message: <b>Fable 5.2</b> for a big plan or a deep review, <b>Opus 5.6</b> for reviews, leaks and mistakes, <b>Sonnet 5.6</b> for quick questions, <b>Haiku 5.5</b> for small changes. It also sets how hard it thinks. Under each answer you see which one it used.'
    : tab === 'openai'
      ? 'Chooses for each message: <b>Astra</b> for a big plan or a deep review, <b>Sol</b> for reviews and mistakes, <b>Terra</b> for quick questions, <b>Luna</b> for small changes. Under each answer you see which one it used.'
    : tab === 'openrouter'
      ? 'Chooses for each message: <b>GPT-6.2 Sol</b> for plans and reviews, <b>GPT-6 Luna</b> for quick questions, <b>DeepSeek V4 Flash</b> for small changes. Under each answer you see which one it used and the exact cost OpenRouter charged.'
      : big.length ? `Chooses for each message: <b>${esc(big[0].name)}</b> for plans and reviews, <b>${esc(big.at(-1).name)}</b> for quick questions and small changes.` : '';
  const typed = tab !== 'claude';
  const custom = typed && p.provider === tab && !list.some((m) => m.id === p.model) && p.model !== AI.AUTO ? p.model : '';
  const which = tab === 'openrouter'
    ? 'OpenRouter is one key for many AI companies (OpenAI, xAI, DeepSeek, Google, Mistral, Anthropic and more). Start with <b>Auto</b>, or type any model from openrouter.ai/models that can use tools. The cost under each answer is exact: OpenRouter sends it with the answer. The prices on these cards are approximate. For Claude models, the Claude tab (your own Anthropic key) is cheaper than going through OpenRouter.'
    : tab !== 'claude' ? 'Start with <b>Auto</b>. Pick a model yourself when you want the biggest one for a full plan, or the smallest one to fix records. Prices are what the AI company charges your key; the app adds nothing.'
    : 'Start with <b>Auto</b>. Pick a model yourself when you want to: <b>Fable</b> once a quarter for a full plan, <b>Opus</b> for your weekly and monthly review, <b>Sonnet</b> for everyday questions, <b>Haiku</b> to fix records. Prices are what the AI company charges your key; the app adds nothing.';
  const head = `<h3>Which AI answers <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">You can switch any time, even in the middle of a chat. A bigger model plans better but is slower and costs more.</p>
    <div class="coach-tabs">${Object.entries(AI.PROVIDERS).map(([id, x]) => `<button type="button" class="coach-tab${id === tab ? ' on' : ''}" data-act="coach-prov" data-prov="${id}" data-testid="coach-tab-${id}"><b>${esc(x.label)}${id === p.provider ? ' <span class="coach-check">✓</span>' : ''}</b><span>${esc(x.by)}</span></button>`).join('')}</div>
    <p class="small">Now using: <b>${esc(AI.PROVIDERS[p.provider].label)} · ${esc(AI.modelName(p.model).replace(/^Claude /, ''))}</b> · ${spendLine()}</p>`;
  if (tab === 'other') return head + otherTabHTML(p);
  return `${head}
    <div class="coach-models">
      <button type="button" class="coach-model${cur === AI.AUTO ? ' on' : ''}" data-act="coach-pick" data-model="auto" data-prov="${tab}" data-testid="coach-model-auto">
        <span class="coach-model-h"><b>Auto</b><span class="coach-tag">Picks for you</span>${cur === AI.AUTO ? '<span class="coach-check">✓</span>' : ''}</span>
        <span class="coach-model-t">${autoText}</span>
        <span class="coach-model-f">Pays for the big model only when the job needs it</span>
      </button>
      ${list.map((m) => modelCard(m, cur, spend[m.id])).join('')}
    </div>
    ${typed ? `<label class="field" style="margin-top:10px"><span>Another ${esc(AI.PROVIDERS[tab].label)} model (type its name)</span><input type="text" id="coach-custom-model" value="${esc(custom)}" placeholder="${{ gemini: 'e.g. gemini-3.1-pro-preview', openai: 'e.g. gpt-6.2-astra' }[tab] || 'e.g. mistralai/mistral-large'}" spellcheck="false" data-testid="coach-custom-model"></label><div class="btns"><button type="button" class="btn sm" data-act="coach-pick-custom" data-testid="coach-pick-custom">Use this model</button></div>` : ''}
    <details class="coach-which"><summary>Which one for what?</summary>
      <p class="small">${which}</p></details>`;
}

// Other: any service that speaks OpenAI's chat format, or a model on this PC.
function otherTabHTML(p) {
  const pr = ctx.state.meta?.ai?.otherPrice || {};
  const model = p.provider === 'other' ? p.model : '';
  const host = isDesktop() ? C.keys?.otherHost : C.server?.otherHost;
  const saved = savedHere('other') ? `<p class="small">🔒 Saved ${where()}: <b>${esc(host || 'your address')}</b> · <button type="button" class="linkish" data-act="coach-forget-other">Remove</button></p>` : '';
  const where_ = isDesktop() || signedIn()
    ? `${saved}<label class="field"><span>Address (the service's API, ending in /v1)</span><input type="url" id="coach-other-url" placeholder="https://api.groq.com/openai/v1  ·  http://localhost:11434/v1 for Ollama" spellcheck="false" data-testid="coach-other-url"></label>
       <label class="field"><span>API key${isDesktop() ? ' (leave empty for a model on this PC)' : ''}</span><input type="password" id="coach-other-key" autocomplete="off" ${NOT_A_LOGIN} placeholder="sk-…" data-testid="coach-other-key"></label>
       <div class="btns"><button type="button" class="btn sm" data-act="coach-save-other" data-testid="coach-save-other">Save address and key</button></div>`
    : '<p class="muted small">Sign in to your server first (Settings → Data & backups), then type the address and key here. A model on your PC can\'t be reached from the web.</p>';
  return `<p class="small" style="margin-top:4px">Any service that speaks OpenAI's chat format: <b>Groq</b>, <b>Mistral</b>, <b>DeepSeek</b>, <b>xAI</b>, <b>Together</b>… or a model running on this computer with <b>Ollama</b> or <b>LM Studio</b> (free, private, nothing leaves the PC). The model must be able to use tools (function calling), or the coach can't look at your records.</p>
    ${where_}
    <label class="field" style="margin-top:10px"><span>Model name (as the service writes it)</span><input type="text" id="coach-custom-model" value="${esc(model)}" placeholder="e.g. llama-3.3-70b-versatile, qwen3:14b" spellcheck="false" data-testid="coach-custom-model"></label>
    <div class="coach-prices"><label class="field"><span>Price in, $ per million tokens</span><input type="number" min="0" step="any" id="coach-price-in" value="${esc(pr.in ?? '')}" placeholder="optional" data-testid="coach-price-in"></label>
      <label class="field"><span>Price out, $ per million tokens</span><input type="number" min="0" step="any" id="coach-price-out" value="${esc(pr.out ?? '')}" placeholder="optional" data-testid="coach-price-out"></label></div>
    <p class="muted small" style="margin-top:0">The prices are on the service's pricing page; put 0 for a model on your PC. With them, each answer shows its cost; without them it says "price unknown".</p>
    <div class="btns"><button type="button" class="btn primary sm" data-act="coach-pick-custom" data-testid="coach-pick-custom">Use this model</button></div>`;
}

let sheetTab = '';
function openModels(tab = prefs().provider) {
  sheetTab = tab;
  ctx.openSheet(modelSheetHTML(tab), (sheet) => {
    // Taps inside a sheet don't reach the app's global handler: route them here.
    sheet.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (el && el.dataset.act.startsWith('coach-')) { e.stopPropagation(); onClick(el.dataset.act, el); }
    });
  });
}

function spendTable() {
  const m = AI.spendIn(ctx.state, today().slice(0, 7));
  if (!m.n) return '';
  const rows = Object.entries(m.byModel).sort((a, b) => b[1].usd - a[1].usd)
    .map(([id, x]) => `<tr><td>${esc(AI.modelName(id))}</td><td>${x.n}</td><td>${esc(AI.usd(x.usd))}</td><td>${esc(AI.usd(x.usd / x.n))}</td></tr>`).join('');
  return `<table class="coach-spend"><thead><tr><th>This month on this device</th><th>Questions</th><th>Cost</th><th>Each</th></tr></thead><tbody>${rows}<tr><td><b>Total</b></td><td><b>${m.n}</b></td><td><b>${esc(AI.usd(m.usd))}</b></td><td></td></tr></tbody></table>`;
}

// Password managers (Bitwarden, 1Password, LastPass, Dashlane) cover the box with their own menu otherwise.
const NOT_A_LOGIN = 'data-bwignore="true" data-1p-ignore data-lpignore="true" data-form-type="other"';
const KEY_LOOKS = { claude: 'sk-ant-…', openai: 'sk-proj-…', gemini: 'AIza…', openrouter: 'sk-or-…' };
const canKeep = () => isDesktop() || signedIn(); // somewhere safe to keep a key

/** Every AI you can use, each with its own key: Settings → AI coach → Your AIs. */
function aisHTML() {
  const p = prefs();
  const row = ([id, x]) => {
    const has = !!route(id);
    const inUse = p.provider === id;
    const open = C.aiOpen === id;
    const badge = inUse ? (has || ctx.DEMO ? '<span class="set-badge gold">In use</span>' : '<span class="set-badge expense">In use, no key</span>') : has ? '<span class="set-badge income">Ready</span>' : '<span class="set-badge">No key</span>';
    const models = AI.modelsOf(id).map((m) => m.name.replace(/^Claude |^Gemini | \(.*$/g, '')).join(', ') || 'Groq, Mistral, Ollama on your PC…';
    return `<li class="ai-row${open ? ' open' : ''}${inUse ? ' on' : ''}" data-testid="ai-row-${id}">
      <button type="button" class="ai-row-h" data-act="coach-ai-open" data-prov="${id}" aria-expanded="${open}">
        <span class="ai-row-t"><b>${esc(x.label)}</b> <span class="muted">${esc(x.by)}</span><small>${esc(models)}</small></span>${badge}<span class="ai-row-c" aria-hidden="true">›</span></button>
      ${open ? aiBodyHTML(id, x, { has, inUse, p }) : ''}
    </li>`;
  };
  return `<section class="card" data-ais data-testid="coach-ais"><h2>Your AIs</h2>
    <p class="muted small" style="margin-top:0">Add a key for each AI you want, then switch between them any time. ${ctx.DEMO ? 'This preview gives example answers and needs no key.' : isDesktop() ? 'Keys are encrypted on this computer.' : signedIn() ? 'Keys are kept sealed on your own server, for this app on all your devices, and are never shown again.' : '<b>To add a key here, sign in to your server first</b> (Settings → Data &amp; backups).'}</p>
    <ul class="ai-rows">${Object.entries(AI.PROVIDERS).map(row).join('')}</ul>
    <p class="muted small" data-testid="ai-fallback-note">With more than one key: if the AI you use cannot answer (its key is refused, no credit left, or the company has an outage), the next one with a key answers and says so.</p></section>`;
}

function aiBodyHTML(id, x, { has, inUse, p }) {
  const test = C.aiTest[id];
  const fromVercel = !isDesktop() && C.server?.vercel?.[id];
  const model = inUse ? `<div class="coach-now"><span>Model: <b>${esc(AI.modelName(p.model))}</b></span><button type="button" class="btn sm" data-act="coach-models" data-testid="coach-models">Choose model…</button></div>` : '';
  const use = !inUse && (has || ctx.DEMO) && id !== 'other' ? `<button type="button" class="btn primary sm" data-act="coach-ai-use" data-prov="${id}" data-testid="ai-use-${id}">Use ${esc(x.label)}</button>` : '';
  const testBtn = has && !ctx.DEMO && (id !== 'other' || inUse) ? `<button type="button" class="btn sm" data-act="coach-ai-test" data-prov="${id}" data-testid="ai-test-${id}" ${test?.busy ? 'disabled' : ''}>${test?.busy ? 'Testing…' : 'Test'}</button>` : '';
  const said = test && !test.busy ? `<p class="small ai-test ${test.ok ? 'ok' : 'bad'}" role="status" data-testid="ai-said-${id}">${test.ok ? '✓' : '✕'} ${esc(test.text)}</p>` : '';
  if (id === 'other') {
    const host = isDesktop() ? C.keys?.otherHost : C.server?.otherHost;
    return `<div class="ai-row-b">${model}<p class="small">${has ? `Address saved: <b>${esc(host || '')}</b>` : 'Any service that speaks OpenAI\'s chat format, or a model running on your own computer (Ollama, LM Studio).'}</p>
      <div class="btns"><button type="button" class="btn sm" data-act="coach-prov" data-prov="other" data-testid="ai-set-other">${has ? 'Change address, key or model…' : 'Set it up…'}</button>${testBtn}</div>${said}</div>`;
  }
  const key = canKeep() ? `<div class="coach-keyrow"><input type="password" id="coach-key-${id}" autocomplete="off" ${NOT_A_LOGIN} placeholder="${savedHere(id) ? 'Paste a new key to replace the saved one' : KEY_LOOKS[id]}" aria-label="${esc(x.label)} API key" data-testid="ai-key-${id}"><button type="button" class="btn sm${has ? '' : ' primary'}" data-act="coach-save-key" data-prov="${id}" data-testid="ai-save-${id}">Save key</button></div>` : '';
  const btns = `${use}${testBtn}${savedHere(id) ? `<button type="button" class="btn sm" data-act="coach-forget-key" data-prov="${id}" data-testid="ai-forget-${id}">Remove key</button>` : ''}`;
  return `<div class="ai-row-b">${model}${key}
    <p class="muted small">Get a key: ${esc(x.keyHint)}.${fromVercel ? ' A key in your Vercel settings is used first.' : ''}</p>
    ${btns ? `<div class="btns">${btns}</div>` : ''}${said}</div>`;
}

/** Draws "Your AIs" again where it is (the page or a sheet), leaving everything around it alone. */
function paintAIs() {
  for (const el of document.querySelectorAll('[data-ais]')) el.outerHTML = aisHTML();
}

/** What the coach does without being asked: help on every page, weekly questions, reviews. */
function selfHTML() {
  const p = prefs();
  const prov = AI.PROVIDERS[p.provider];
  const facts = AI.coachNotes(ctx.state).length;
  return `<section class="card" data-coach-self data-testid="coach-setup"><h2>What it does by itself</h2>
    <p class="muted small" style="margin-top:0">It can <b>look</b> at everything but <b>changes nothing</b> by itself: every change it suggests waits for your Accept. Your questions and the records it needs are sent to ${esc(prov.label)}.</p>
    <label class="motion-setting"><span><b>Help around the app</b><small>A ✦ on every page to ask about it, and a weekly round of questions about your records. The chat works without this. Set on each device.</small></span><input type="checkbox" data-coach="on" ${p.on ? 'checked' : ''} aria-label="Help around the app" data-testid="coach-on"></label>
    <label class="motion-setting${p.on ? '' : ' off'}"><span><b>Reviews by itself</b><small>A weekly review, a month review in the first week and a warning near your spending limit, written with the cheapest model into a chat of its own and sent to Telegram if your bot is linked.${p.on ? '' : ' <b data-testid="coach-auto-needs">Paused: turn on “Help around the app” first.</b>'}</small></span><input type="checkbox" data-coach="auto" ${p.auto !== false && p.on ? 'checked' : ''} ${p.on ? '' : 'disabled'} aria-label="Reviews by itself" data-testid="coach-auto"></label>
    <div class="coach-now"><span>What it remembers about you: <b>${facts} fact${facts === 1 ? '' : 's'}</b></span><button type="button" class="btn sm" data-act="coach-memory" data-testid="coach-memory-btn">See and edit…</button></div>
    <div class="coach-now"><span>Coach look</span><span class="coach-seg">${[['same', 'Like the app'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<button type="button" data-act="coach-look" data-v="${v}" class="${(p.look || 'same') === v ? 'on' : ''}" data-testid="coach-look-${v}">${l}</button>`).join('')}</span></div>
  </section>`;
}

/** Draws that card again where it is (a sheet isn't redrawn with the page), keeping the cursor on the switch. */
function paintSelf(key) {
  for (const el of document.querySelectorAll('.sheet [data-coach-self]')) {
    const box = el.parentElement;
    el.outerHTML = selfHTML();
    box.querySelector(`[data-coach="${key}"]`)?.focus();
  }
}

export function setupCard(opt = {}) {
  const p = prefs();
  if (opt.first) return connectCard(p);
  const spend = spendTable();
  return `${aisHTML()}
  ${selfHTML()}
  <section class="card" data-testid="coach-money"><h2>Budget and spending</h2>
    <label class="field"><span>The coach answers in</span><select data-coach="lang" data-testid="coach-lang">${AI.COACH_LANGS.map(([v, l]) => `<option value="${v}"${(p.lang || '') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <p class="muted small">On this device. The coach's own buttons (Accept, Reject, the box you type in) follow; the rest of the app stays in English.</p>
    <label class="field coach-budget"><span>Monthly AI budget in US$, for all your devices together (empty = no budget)</span><input type="number" min="0" step="0.5" inputmode="decimal" data-coach="budget" value="${p.budget || ''}" placeholder="e.g. 3" aria-label="Monthly AI budget in US dollars" data-testid="coach-budget"></label>
    <p class="muted small">At 80% Auto switches to the cheapest model; past it, the coach asks before each question and stops reviewing by itself.${p.budget ? ((sp) => ` This month: <b>${esc(AI.usd(sp.usd))}</b> of ${esc(AI.usd(p.budget))}${sp.devices > 1 ? ` (${esc(AI.usd(sp.here))} on this device, ${sp.devices} devices)` : ''}.`)(AI.spendAll(ctx.state, today().slice(0, 7))) : ''} Each device adds its part when it syncs.</p>
    ${spend || '<p class="muted small">Nothing spent this month on this device.</p>'}
  </section>
  <section class="card" data-testid="coach-trust"><h2>Trusted fixes</h2>
    <p class="muted small" style="margin-top:0">These kinds of fix are done without asking (you can always Undo). Deleting, adding and moving money always ask.</p>
    ${P.TRUST_KINDS.map((k) => `<label class="coach-trust-row"><input type="checkbox" data-act="coach-untrust" data-kind="${k.id}" ${(p.trust || {})[k.id] ? 'checked' : ''}><span><b>${esc(k.label)}</b><small>${esc(k.sub)}</small></span></label>`).join('')}
    ${C.messages.length || C.chats.length ? '<div class="btns"><button type="button" class="btn sm" data-act="coach-clear">Delete all chats on this device</button></div>' : ''}
  </section>`;
}

// The coach page before a key exists: one clear card with numbered steps.
function connectCard(p) {
  const prov = AI.PROVIDERS[p.provider];
  const signedIn = !!cloudEngine?.()?.config?.signedIn;
  const steps = isDesktop()
    ? (p.provider === 'other'
      ? ['Tap <b>Choose AI</b> → <b>Other</b>.', 'Type the address, the key (if it needs one) and the model name.', 'Save. The chat opens here.']
      : [`Get a ${esc(prov.label)} API key: ${esc(prov.keyHint)}.`, 'Paste it below and tap <b>Save key</b>. It is encrypted on this computer and never sent anywhere else.', 'Ask your first question.'])
    : p.provider === 'other'
      ? [...(signedIn ? [] : ['Sign in to your server: Settings → Data & backups.']), 'Tap <b>Choose AI</b> → <b>Other</b>.', 'Type the address, the key and the model name, then save.']
      : [
        ...(signedIn ? [] : ['Sign in to your server: Settings → Data & backups.']),
        `Get a ${esc(prov.label)} API key: ${esc(prov.keyHint)}.`,
        'Paste it below and tap <b>Save key</b>. It is kept sealed on your own server (for this app on all your devices) and never shown again.',
      ];
  const keyField = (isDesktop() || signedIn) && p.provider !== 'other'
    ? `<div class="coach-keyrow"><input type="password" id="coach-key" autocomplete="off" ${NOT_A_LOGIN} placeholder="${KEY_LOOKS[p.provider]}" aria-label="${esc(prov.label)} API key" data-testid="coach-key"><button type="button" class="btn primary" data-act="coach-save-key" data-testid="coach-save-key">Save key</button></div>`
    : '';
  return `<section class="card coach-connect" data-testid="coach-setup">
    <p class="coach-eyebrow">One-time setup</p>
    <h2>Connect your AI coach</h2>
    <p class="muted">A strict money tutor that reads your records and tells you the truth about your money. It can look at everything but changes nothing by itself: every fix waits for your Accept.</p>
    <div class="coach-now"><span class="coach-seg" role="group" aria-label="Which AI">${Object.entries(AI.PROVIDERS).filter(([id]) => id !== 'other').map(([id, x]) => `<button type="button" data-act="coach-ai-use" data-prov="${id}" class="${id === p.provider ? 'on' : ''}" aria-pressed="${id === p.provider}" data-testid="first-ai-${id}">${esc(x.label)}</button>`).join('')}</span><button type="button" class="btn sm" data-act="coach-models" data-testid="coach-models">Choose AI…</button></div>
    <ol class="coach-steps">${steps.map((x) => `<li>${x}</li>`).join('')}</ol>
    ${keyField}
    ${p.on ? '' : `<label class="motion-setting"><span><b>Weekly questions about your records</b><small>A badge in the sidebar when the coach has new questions.</small></span><input type="checkbox" data-coach="on" aria-label="Turn the AI coach on" data-testid="coach-on"></label>`}
  </section>`;
}

export const settingsCard = () => { init(); return setupCard(); };

// How many questions show before "Show more": a long wall of buttons is hard to face.
const Q_SHOWN = 3;

// Ready-made starts. Guided ones ask you a few questions first, then build the plan with you.
const STARTS = [
  { icon: '📈', title: 'How am I doing this month?', sub: 'A quick, honest check', prompt: 'How am I doing this month? Be honest and short: the 3 numbers that matter, one thing going well, one thing to fix this week.' },
  { icon: '🕳️', title: 'Where is my money leaking?', sub: 'The 3 biggest leaks, in MDL', prompt: 'Where am I wasting money? Look at the last 3 months and name my 3 biggest leaks with amounts, and what each would save me in a year.' },
  { icon: '🎯', title: 'Help me build a savings plan', sub: 'I ask a few questions, then plan it with you', guided: true, prompt: 'Help me build a savings plan. Before you plan anything, ask me a few short questions, one at a time (what I am saving for, by when, what I can give up). Then make a 12-month plan from my real numbers and propose the changes I should accept.' },
  { icon: '🗓️', title: 'Plan next month', sub: 'A budget for each category, from your habits', guided: true, prompt: 'Help me plan next month. Ask me first if anything big is coming (trips, gifts, bills), one question at a time. Then propose a budget per category from my last 3 months, with the savings moved first.' },
  { icon: '🔍', title: 'Check my records for mistakes', sub: 'Duplicates, typos, wrong categories', prompt: 'Check my records for mistakes: duplicates, typos in amounts, wrong categories, missing notes. Propose a fix for each one you are sure about and ask me about the rest.' },
  { icon: '🎓', title: 'Teach me one thing', sub: 'One lesson from your own numbers', prompt: 'Teach me the one thing that would make me richer, from my own numbers. One lesson, short, with one step I can do today.' },
];

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function startCard(x) {
  return `<button type="button" class="coach-start" data-act="coach-starter" data-text="${esc(x.prompt)}" data-label="${esc(x.title)}">
    <span class="coach-start-ic" aria-hidden="true">${x.icon}</span>
    <span class="coach-start-b"><b>${esc(x.title)}${x.guided ? ' <i class="coach-guided" title="Guided: it asks you a few questions first" aria-label="Guided"></i>' : ''}</b><span>${esc(x.sub)}</span></span>
  </button>`;
}

// This week: a dot for each day you logged something or talked to the coach.
function streakHTML() {
  if (!ctx.state.tx.length) return '';
  const t = today();
  const talked = new Set();
  for (const c of [...C.chats, { messages: C.messages }]) for (const m of c.messages || []) if (m.at) talked.add(new Date(m.at - new Date(m.at).getTimezoneOffset() * 60000).toISOString().slice(0, 10));
  const days = [];
  for (let k = 6; k >= 0; k--) {
    const d = new Date(`${t}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - k);
    const iso = d.toISOString().slice(0, 10);
    days.push({ iso, l: d.toLocaleString('en', { weekday: 'narrow', timeZone: 'UTC' }), on: talked.has(iso) || ctx.state.tx.some((x) => x.date === iso) });
  }
  const n = days.filter((x) => x.on).length;
  return `<div class="coach-streak" aria-label="${n} of the last 7 days with something logged or asked"><span class="coach-streak-l">This week</span>${days.map((x) => `<span class="coach-sday${x.on ? ' on' : ''}${x.iso === t ? ' today' : ''}" title="${esc(dayLabel(x.iso))}${x.on ? ': logged' : ''}"><i></i><small>${x.l}</small></span>`).join('')}<span class="coach-streak-n">${n} of 7 days</span></div>`;
}

// Under the greeting: one line on the month and three live numbers.
function pulseHTML() {
  if (!ctx.state.tx.length) return '';
  const t = today();
  let v = null, sf = null, m = null;
  try { v = verdict(ctx.state, t); } catch { v = null; }
  try { sf = safeToSpend(ctx.state, t); } catch { sf = null; }
  // The same figures as Home and the sidebar: your own money, work income and costs apart.
  try { m = M.personalMonth(ctx.state, t.slice(0, 7)); } catch { m = null; }
  const tile = (lbl, val, cls = '') => `<div class="coach-pulse-t"><span>${lbl}</span><b class="${cls}">${val}</b></div>`;
  const big = (v, k) => `<i class="coach-num" data-count="${Math.round(v)}" data-ck="pulse:${k}:${v}">${esc(fm(v))}</i>`;
  return `<p class="coach-verdict tone-${esc(v?.tone || 'calm')}">${esc(v?.title || '')}${v?.sub ? ` <span>· ${esc(v.sub)}</span>` : ''}</p>
    <div class="coach-pulse">${sf ? tile('Safe to spend today', big(Math.max(0, sf.leftToday ?? sf.perDay ?? 0), 'safe')) : ''}${m ? tile('You spent this month', big(m.personalSpent, 'spent')) : ''}${m ? tile('Savings rate', m.rate == null ? '—' : `${Math.max(0, Math.round(m.rate * 100))}%`, m.rate > 0.2 ? 'income' : '') : ''}</div>`;
}

// "Needs attention": the app's own "Do this next" steps, each one a chat with the coach.
function attentionHTML() {
  if (!ctx.state.tx.length) return '';
  let steps = [];
  // Duplicates are already asked below (Questions about your records): not twice.
  try { steps = nextSteps(ctx.state, today(), { hidden: {}, max: 6, demo: !!ctx.DEMO }).filter((x) => !String(x.id).startsWith('dup:')).slice(0, 3); } catch { steps = []; }
  if (!steps.length) return '';
  return `<div class="coach-sec"><h3 class="coach-sec-h">Needs attention</h3>
    <div class="coach-att">${steps.map((x) => `<div class="coach-att-row lvl-${esc(x.level)}"><span class="coach-dot" aria-hidden="true"></span>
      <div class="coach-att-t"><b>${esc(x.title)}</b><p>${esc(x.text)}</p></div>
      <button type="button" class="btn sm" data-act="coach-starter" data-label="${esc(x.title)}" data-text="${esc(`Help me with this: ${x.title}. ${x.text} Look at my records, tell me what to do in plain words, and propose the change if one is needed.`)}">✦ Ask the coach</button></div>`).join('')}</div></div>`;
}

function evidenceHTML() {
  const r = P.spendingEvidence(ctx.state,today());
  const delta = x => esc(formatMoney(x,ctx.state.settings.currency,{sign:true}));
  const active = new Set(ctx.state.tx.map(t=>t.id));
  const records = rows => rows.map(x=>{
    const label = `${esc(x.date)}${x.split?' · Split':''}${x.amount<0?' · Refund':''}`;
    const entry = `<span>${label}</span><b>${esc(fm(x.amount))}</b>`;
    return active.has(x.id) ? `<button type="button" class="coach-rec" data-act="coach-open-tx" data-id="${esc(x.id)}">${entry}</button>` :
      `<div class="coach-rec">${entry} · Archived</div>`;
  }).join('');
  return `<h3>${r.comparable ? 'Spending change · '+delta(r.change) : 'More history needed'}</h3>
    <p>Days 1–${r.days} · ${monthName(r.key)} ${esc(fm(r.current))} vs ${monthName(r.prior)} ${esc(fm(r.previous))}</p>
    <p class="muted">${r.comparable?'Largest changes first. Refunds reduce spending.':'Both periods need spending records for a comparison.'}</p>
    ${r.rows.map(c=>`<details><summary>${esc(c.name)} · ${r.comparable?delta(c.change):esc(fm(c.current))}</summary>
      <p>${esc(fm(c.current))} this month · ${esc(fm(c.previous))} last month</p>
      ${records(c.records.slice(0,6))}${c.records.length>6?`<details><summary>Show ${c.records.length-6} more lines</summary>${records(c.records.slice(6))}</details>`:''}
    </details>`).join('')}`;
}

function checkLocalPurchase(el) {
  const panel = el.closest('[data-trial]');
  const amount = panel.querySelector('[data-price]');
  const date = panel.querySelector('[data-buy-on]');
  const out = panel.querySelector('[data-result]');
  const price = evalAmount(amount.value);
  const t = today();
  if (el.dataset.when) date.value = el.dataset.when;
  if (el.dataset.less && price>0) amount.value = centsToPlain(Math.round(price*0.9));
  const result = purchaseFollowup(ctx.state,t,evalAmount(amount.value),date.value);
  if (result.error) { out.textContent=result.error; return; }
  const {normal,late,margin,maxPrice,floor,through,paths} = result;
  const first = paths.cautious?.date;
  const tryDate = (label,d) => `<button type="button" class="chip" data-act="coach-trial-check" data-when="${d}">${label}</button>`;
  const low = (label,x)=>`<div><span>${label}<small>Low on ${dayLabel(x.date)}</small></span><b>${esc(fm(x.low))}</b></div>`;
  out.innerHTML = `<h3>${margin>=0?'Both forecasts meet the floor':'Below the floor by '+esc(fm(-margin))}</h3>
    <p>${esc(fm(result.price))} on ${dayLabel(result.date)} · Floor ${esc(fm(floor))}</p>
    <div class="coach-lows">${low('Base forecast',normal)}${low('Pay 7 days late',late)}</div>
    ${result.payBasis==='none'?'<p>No income is forecast to delay. Both scenarios use the same cash flows.</p>':
      result.payBasis==='estimated'?'<p>Includes estimated income based on past records.</p>':''}
    <p>Maximum price on that date in both forecasts <b>${esc(fm(maxPrice))}</b></p>
    <p>${first?`First date that works in both forecasts · <b>${dayLabel(first)}</b>`:'No qualifying date in this forecast.'}</p>
    <p class="muted">Projected end-of-day balances through ${dayLabel(through)}, keeping planned savings and at least 30 days of checks after buying.</p>
    <div class="coach-local-actions">${tryDate('Today',t)}${tryDate('In 30 days',addDays(t,30))}
      ${first && first!==date.value?tryDate('Try first date',first):''}
      ${result.price>5?'<button type="button" class="chip" data-act="coach-trial-check" data-less="1">Try 10% less</button>':''}
      ${ready()?'<button type="button" class="chip" data-act="coach-trial-draft">Draft AI follow-up</button>':''}
    </div>`;
}

function localBriefHTML() {
  const {s,bill,priority,available,paydayBasis} = P.dailyBrief(ctx.state,today());
  const [heading,detail,route,action] = {
    setup:['Start with your balances','Add your accounts and regular income to make the forecast useful.','accounts','Open accounts'],
    bill:bill && [bill.date<today() ? `${bill.accountName} can’t cover a late bill (due ${dayLabel(bill.date)})` : bill.date===today() ? `Check ${bill.accountName} today` : `Check ${bill.accountName} before ${dayLabel(bill.date)}`,
      `${bill.note} needs ${fm(bill.amount,bill.currency)}. After earlier bills, ${fm(bill.has,bill.currency)} remains. Gap including any overdraft: ${fm(bill.gap,bill.currency)}.`,'accounts','Check accounts'],
    gap:['Review the gap before payday',`The plan is short by ${fm(s.short)} after bills, planned purchases and remaining savings.`,'plan','Review plan'],
    over:['Slow down for today',`Everyday purchases are ${fm(-s.leftToday)} above today’s share.`,'log','Review purchases'],
    payday:['Confirm your next income','The daily calculation uses the start of next month because there is no scheduled payday in range.','plan','Check income'],
    limit:['Your monthly limit sets today’s amount',`You have ${fm(available)} left today after everyday spending.`,'control','Review limits'],
    daily:['Today’s spending room',`${fm(available)} left today after spending ${fm(s.spentToday)} on everyday purchases.`,'plan','Open plan'],
  }[priority];
  return `<section class="coach-local" data-testid="coach-local">
    <small>Daily briefing · On this device</small>
    <h3>${esc(heading)}</h3><p>${esc(detail)}</p>
    ${priority==='setup' ? '' : `<p class="muted">${paydayBasis==='fallback'?'Planning boundary (payday unknown)':'Scheduled payday'} · ${esc(dayLabel(s.payday))}</p>`}
    <div class="coach-local-actions"><a class="chip" href="#${route}">${action}</a>
      <button class="chip" type="button" data-act="coach-calculation" aria-expanded="false">How much today?</button>
      <button class="chip" type="button" data-act="coach-evidence" aria-expanded="false">What changed?</button>
      <button class="chip" type="button" data-act="coach-trial" aria-expanded="false">Can I buy it?</button></div>
    <div data-trial hidden>
      ${isMoneyHidden()?'<p>Show amounts to try a purchase.</p>':`<div class="coach-trial-fields">
        <label>Price (${esc(ctx.state.settings.currency)})<input type="text" data-price inputmode="decimal" placeholder="500 + 25"></label>
        <label>Purchase date<input type="date" data-buy-on min="${today()}" max="${addDays(today(),335)}" value="${today()}"></label>
        <button class="btn sm primary" type="button" data-act="coach-trial-check">Check price</button>
      </div><div data-result aria-live="polite"></div>`}
    </div>
    <div data-evidence hidden></div>
    <div data-calculation hidden>${[
      ['Spending balance',s.liquid],['Add back today’s everyday spending',s.spentToday],['Bills',-s.billsTotal],
      ['Remaining savings',-s.savingsLeft],['Planned purchases',-s.planned],[`Pool for ${s.days} days`,s.pool],
      [s.byLimit?'Daily share after monthly limit':'Daily share rounded down',s.perDay],
      ['Spent today',-s.spentToday],['Available today',available],
    ].map(([name,value])=>`<div><span>${name}</span><b>${esc(fm(value))}</b></div>`).join('')}</div>
  </section>`;
}

function welcomeHTML(ready, qs) {
  const p = prefs();
  const connect = ready ? '' : `<div class="coach-connectbar" data-testid="coach-connectbar"><span class="coach-connect-ic" aria-hidden="true">🔑</span>
      <div><b>Connect your AI for conversation</b><p>One-time: paste your ${esc(AI.PROVIDERS[p.provider].label)} key here in the app. You can type now; it asks when you send.</p></div>
      <button type="button" class="btn primary sm" data-act="coach-settings" data-testid="coach-connect">Set up ›</button></div>`;
  return `<div class="coach-welcome">
    <div class="coach-spark" aria-hidden="true">✦</div>
    <h2>${greeting()}. What shall we work on?</h2>
    ${pulseHTML()}
    ${localBriefHTML()}
    ${streakHTML()}
    ${connect}
    ${plansHTML() ? `<div class="coach-sec">${plansHTML()}</div>` : ''}
    ${attentionHTML()}
    ${qs.length ? `<div class="coach-sec">${questionsHTML(qs, ready)}</div>` : ''}
    <div class="coach-sec"><h3 class="coach-sec-h">Start with</h3>
      <div class="coach-starts">${STARTS.map(startCard).join('')}</div></div>
  </div>`;
}

function questionsHTML(qs, ready) {
  if (qs.length > 1 && !C.qList) return quizHTML(qs, ready);
  if (!qs.length) return `<div class="coach-qcard" data-testid="coach-questions"><h3 class="coach-sec-h">Questions about your records</h3><p class="muted small" style="margin:0">Nothing to ask right now. Your records look clean ✓</p></div>`;
  const shown = C.allQs ? qs : qs.slice(0, Q_SHOWN);
  const more = qs.length - shown.length;
  return `<div class="coach-qcard" data-testid="coach-questions">
    <h3 class="coach-sec-h">Questions about your records <span class="coach-count">${qs.length}</span></h3>
    <ul class="coach-list">${shown.map((q) => questionHTML(q, ready)).join('')}</ul>
    <div class="coach-qfoot">${more > 0 ? `<button type="button" class="btn sm" data-act="coach-all-qs">Show ${more} more</button>` : qs.length > Q_SHOWN ? '<button type="button" class="btn sm" data-act="coach-all-qs">Show fewer</button>' : '<span></span>'}
      <span>${qs.length > 1 ? '<button type="button" class="linkish" data-act="coach-qmode">One at a time</button> · ' : ''}<button type="button" class="linkish" data-act="coach-round-done">Done for this week</button></span></div>
  </div>`;
}
// One question at a time: answer, or Skip (it goes to the back). Keys 1-3 answer, S skips.
function quizHTML(qs, ready) {
  const order = [...qs.filter((q) => !C.qSkip.has(q.id)), ...qs.filter((q) => C.qSkip.has(q.id))];
  const q = order[0];
  const recs = q.txIds.map((id) => ctx.state.tx.find((t) => t.id === id)).filter(Boolean);
  const answers = q.kind === 'ai' ? [{ id: 'ok', label: 'Yes, it\'s right' }, { id: 'edit', label: 'Fix it' }, { id: 'delete', label: 'Not real: delete' }] : AI.answersFor(q);
  const total = qs.length + (C.qDone || 0);
  const at = (C.qDone || 0) + 1;
  return `<div class="coach-qcard coach-quiz" data-testid="coach-questions" data-quiz="${esc(q.id)}">
    <div class="coach-quiz-h"><h3 class="coach-sec-h">Questions about your records</h3><span class="coach-quiz-n">${at} of ${total}</span></div>
    <div class="meter coach-quiz-bar" aria-hidden="true"><i style="width:${Math.round(((at - 1) / total) * 100)}%"></i></div>
    <p class="coach-quiz-q" data-testid="coach-q">${esc(qText(q.text))}</p>
    ${recs.map((t) => `<p class="coach-q-rec">${txLine(t)}</p>`).join('')}
    <div class="coach-quiz-a">${answers.map((a, k) => `<button type="button" class="btn${k === 0 ? ' primary' : ''}" data-act="coach-answer" data-q="${esc(q.id)}" data-a="${a.id}"><kbd>${k + 1}</kbd>${esc(a.label)}</button>`).join('')}
      <button type="button" class="btn ghost" data-act="coach-qskip" data-q="${esc(q.id)}"><kbd>S</kbd>Skip</button></div>
    <div class="coach-qfoot"><span>${ready ? `<button type="button" class="linkish" data-act="coach-explain" data-q="${esc(q.id)}">Tell the coach…</button> · ` : ''}<button type="button" class="linkish" data-act="coach-qmode">See them all</button></span>
      <button type="button" class="linkish" data-act="coach-round-done">Done for this week</button></div>
  </div>`;
}

function dayGroup(d) {
  const t = today();
  if (d === t) return 'Today';
  const y = new Date(`${t}T12:00:00Z`); y.setUTCDate(y.getUTCDate() - 1);
  if (d === y.toISOString().slice(0, 10)) return 'Yesterday';
  return 'Earlier';
}

const plain = (t) => String(t || '').replace(/[#*`|>_-]+/g, ' ').replace(/\s+/g, ' ').trim();
const shortDate = (d) => { try { return new Date(`${d}T12:00:00Z`).toLocaleString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); } catch { return d; } };
function chatIcon(c) {
  if (c.auto) return '🧭';
  if ((c.proposals || []).length) return '✍️';
  if ((c.messages || []).some((m) => m.cards?.length)) return '📊';
  return '💬';
}
function chatItem(c, found = '') {
  const last = [...(c.messages || [])].reverse().find((m) => m.who === 'coach');
  const cost = c.cost ? (c.cost < 0.01 ? '< $0.01' : AI.usd(c.cost)) : '';
  return `<div class="coach-item${c.id === C.active ? ' on' : ''}${c.pinned ? ' pinned' : ''}" data-chat="${esc(c.id)}">
      <span class="coach-item-ic" aria-hidden="true">${chatIcon(c)}</span>
      <button type="button" class="coach-item-b" data-act="coach-open-chat" data-id="${esc(c.id)}" title="Double-click to rename">
        <span class="coach-item-top"><b>${c.unread ? '<i class="coach-unread" aria-label="New"></i>' : ''}${esc(c.title || 'Chat')}</b><small>${esc(c.at === today() ? '' : shortDate(c.at || today()))}</small></span>
        <span class="coach-item-sub${found ? ' found' : ''}">${esc(found || plain(last?.text).slice(0, 70) || 'No answer yet')}</span>
        ${cost ? `<span class="coach-item-cost">${esc(cost)}</span>` : ''}</button>
      <span class="coach-item-tools"><button type="button" class="coach-item-pin" data-act="coach-pin-chat" data-id="${esc(c.id)}" aria-label="${c.pinned ? 'Unpin' : 'Pin'} this chat" title="${c.pinned ? 'Unpin' : 'Pin'}">${c.pinned ? '★' : '☆'}</button><button type="button" class="coach-item-x" data-act="coach-del-chat" data-id="${esc(c.id)}" aria-label="Delete this chat" title="Delete">✕</button></span></div>`;
}
// By topic: js/coachtopics.js (Trip, Car, Taxes, Budget, Income…, from your own words).
const GROUP = 'fh-ai-list-group';
const groupMode = () => { try { return localStorage.getItem(GROUP) || 'date'; } catch { return 'date'; } };

function chatListHTML() {
  saveActive();
  const q = (C.search || '').trim().toLowerCase();
  const found = searchChats(C.chats, q); // titles, your questions and the coach's answers
  const list = found.map((x) => x.chat);
  const snip = new Map(found.filter((x) => x.snippet).map((x) => [x.chat.id, x.snippet]));
  const groups = {};
  const byTopic = groupMode() === 'topic';
  for (const c of list) (groups[c.pinned ? 'Pinned' : byTopic ? chatTopic(c) : dayGroup(c.at || today())] ||= []).push(c);
  const order = byTopic ? ['Pinned', ...TOPICS.map((x) => x[0])] : ['Pinned', 'Today', 'Yesterday', 'Earlier'];
  const items = order.filter((g) => groups[g]).map((g) => `<p class="coach-group">${byTopic && g !== 'Pinned' ? `${TOPICS.find((x) => x[0] === g)?.[1] || ''} ` : ''}${g}<small> · ${groups[g].length}</small></p>${groups[g].map((c) => chatItem(c, snip.get(c.id))).join('')}`).join('');
  const m = AI.spendIn(ctx.state, today().slice(0, 7));
  const all = P.chatsCost(C.chats, today().slice(0, 7));
  const empty = q ? '<p class="muted small coach-noresult">No chat matches.</p>' : C.active || C.messages.length ? '' : '<p class="coach-group">Today</p><div class="coach-item on"><span class="coach-item-ic" aria-hidden="true">💬</span><span class="coach-item-b"><span class="coach-item-top"><b>New chat</b></span><span class="coach-item-sub">Ask anything</span></span></div>';
  return `<aside class="coach-chats${C.showList ? ' open' : ''}" aria-label="Your chats">
    <div class="coach-chats-top"><button type="button" class="btn primary coach-new" data-act="coach-new" data-testid="coach-new">＋ New chat</button><button type="button" class="icon-btn coach-fold" data-act="coach-fold" aria-label="Hide the chat list" title="Hide the list">«</button></div>
    ${C.chats.length > 3 ? `<input type="search" class="coach-search" id="coach-search" placeholder="Search chats and answers" value="${esc(C.search || '')}" aria-label="Search chats" data-testid="coach-search">` : ''}
    ${C.chats.length > 1 ? `<div class="coach-seg coach-groupby" role="group" aria-label="Group chats by"><button type="button" data-act="coach-group-by" data-v="date" class="${byTopic ? '' : 'on'}">By date</button><button type="button" data-act="coach-group-by" data-v="topic" class="${byTopic ? 'on' : ''}" data-testid="coach-by-topic">By topic</button></div>` : ''}
    <div class="coach-items">${items || empty}</div>
    <div class="coach-spendbox"><p class="coach-group" style="margin:0 0 4px">${esc(AI.PROVIDERS[prefs().provider].label)}</p>
      <p class="small" style="margin:0">This month: <b>${esc(AI.usd(m.usd))}</b> · ${m.n} question${m.n === 1 ? '' : 's'}</p>${all > m.usd + 0.005 ? `<p class="muted small" style="margin:2px 0 0" title="These figures count this device. The chats listed here come from all your devices." data-testid="coach-spend-all">On this device. Chats from all devices: ≈${esc(AI.usd(all))}</p>` : ''}</div>
    <div class="coach-side-btns"><button type="button" class="btn sm" data-act="coach-memory" data-testid="coach-memory">🧠 Memory${AI.coachNotes(ctx.state).length ? ` · ${AI.coachNotes(ctx.state).length}` : ''}</button><button type="button" class="btn sm coach-settings-btn" data-act="coach-settings" data-testid="coach-settings">⚙ Settings</button></div>
  </aside>
  <div class="coach-rail" aria-label="Chats"><button type="button" class="icon-btn" data-act="coach-fold" aria-label="Show the chat list" title="Show the list">»</button><button type="button" class="icon-btn" data-act="coach-new" aria-label="New chat" title="New chat">＋</button></div>`;
}

// Messages you pinned, on top of the chat; tap one to jump to it.
function pinBarHTML() {
  const pins = C.messages.map((m, i) => ({ m, i })).filter((x) => x.m.pinned);
  if (!pins.length) return '';
  return `<div class="coach-pinbar" data-testid="coach-pinbar"><span aria-hidden="true">📌</span>${pins.map((x) => `<button type="button" data-act="coach-jump" data-i="${x.i}">${esc(plain(x.m.text).slice(0, 70))}</button>`).join('')}</div>`;
}
// A thin strip on the right: one mark per card or change in this chat.
function jumpHTML() {
  const marks = [];
  C.messages.forEach((m, i) => {
    if (m.who !== 'coach') return;
    const props = C.proposals.filter((x) => x.turn === i).length;
    if (m.cards?.length) marks.push({ i, ic: '📊', t: `${m.cards.length} card${m.cards.length === 1 ? '' : 's'}` });
    if (props) marks.push({ i, ic: '✍️', t: `${props} change${props === 1 ? '' : 's'} waiting` });
  });
  if (marks.length < 2) return '';
  return `<nav class="coach-jump" aria-label="Jump to cards and changes">${marks.map((x) => `<button type="button" data-act="coach-jump" data-i="${x.i}" title="${esc(x.t)}" aria-label="${esc(x.t)}">${x.ic}</button>`).join('')}</nav>`;
}

// ---------- Slash commands: type / in the box ----------
const COMMANDS = [
  { c: '/review', d: 'Review my month so far', prompt: 'Review my month so far: what went well, what didn\'t, and one thing to do this week.' },
  { c: '/plan', d: 'Make me a plan for…', fill: 'Make me a plan with steps for ' },
  { c: '/afford', d: 'Can I afford…', fill: 'Can I afford ' },
  { c: '/whatif', d: 'What if I spent less…', prompt: 'What if I spent less this month? Show the whatif card and tell me which cut matters most.' },
  { c: '/payday', d: 'Plan the money that came in', prompt: 'Money just came in. Show the payday card and propose moving the savings part.' },
  { c: '/receipt', d: 'Read a receipt photo', run: 'receipt' },
  { c: '/limit', d: 'My spending limit', prompt: 'How am I doing against my spending limit, and what should my limit be?' },
  { c: '/goal', d: 'Check my goals', prompt: 'Look at my goals: which is on track, which isn\'t, and what to change.' },
  { c: '/recap', d: 'Last month in a few lines', prompt: 'Give me last month\'s recap in a few lines, with a card.' },
  { c: '/two', d: 'Ask two AIs at once: both answers, and where they differ', fill: '/two ' },
  { c: '/meeting', d: 'A 5-minute money meeting, one step at a time (no AI)', run: 'meeting' },
  { c: '/new', d: 'Start a new chat', run: 'new' },
  { c: '/memory', d: 'What the coach remembers', run: 'memory' },
  { c: '/focus', d: 'Focus mode (F)', run: 'focus' },
];
let slashAt = 0;
const slashMatches = (v) => (/^\/\S*$/.test(v) ? COMMANDS.filter((x) => x.c.startsWith(v.toLowerCase())) : []);
function paintSlash(v) {
  const el = document.getElementById('coach-slash');
  if (!el) return;
  const list = slashMatches(v);
  if (!list.length) { el.hidden = true; el.innerHTML = ''; return; }
  slashAt = Math.min(slashAt, list.length - 1);
  el.hidden = false;
  el.innerHTML = list.map((x, k) => `<button type="button" role="option" class="${k === slashAt ? 'on' : ''}" aria-selected="${k === slashAt}" data-act="coach-slash" data-c="${esc(x.c)}"><b>${esc(x.c)}</b><span>${esc(x.d)}</span></button>`).join('');
}
function runSlash(c) {
  const x = COMMANDS.find((k) => k.c === c);
  const input = document.getElementById('coach-input');
  paintSlash('');
  if (!x) return;
  if (x.fill) { C.draft = x.fill; if (input) { input.value = x.fill; input.focus(); input.setSelectionRange(x.fill.length, x.fill.length); } return; }
  if (input) input.value = '';
  C.draft = '';
  if (x.run === 'receipt') { if (input) input.value = ''; C.draft = ''; document.getElementById('coach-file')?.click(); return; }
  if (x.run === 'new') { if (waitForAnswer()) return; newChat(); ctx.render(); setTimeout(() => document.getElementById('coach-input')?.focus(), 0); return; }
  if (x.run === 'memory') { openMemory(); return; }
  if (x.run === 'meeting') { ctx.openMeeting?.(); return; }
  if (x.run === 'focus') { C.focus = !C.focus; ctx.render(); return; }
  ask(x.prompt, x.d);
}

function view() {
  init();
  load();
  if (ctx.state._sealed) return '<header class="top"><div><h1>AI coach</h1></div></header><section class="card"><p>Unlock your data first.</p></section>';
  const p = prefs();
  const ready = ctx.DEMO || !!route(p.provider);
  const qs = questionsNow();
  const inChat = C.messages.length > 0 || C.busy;
  const qsBtn = inChat && qs.length ? `<button type="button" class="coach-tool${C.showQs ? ' on' : ''}" data-act="coach-qs" data-testid="coach-qs-btn" title="Questions about your records">🔍 ${qs.length}<span class="coach-qs-txt"> to check</span></button>` : '';
  const loose = C.proposals.filter((x) => x.turn == null || x.turn >= C.messages.length);
  const proposals = loose.length ? proposalsBlock(loose, null) : '';
  const log = inChat
    ? `${C.showQs && qs.length ? `<div class="coach-sec">${questionsHTML(qs, ready)}</div>` : ''}${C.messages.map((m, i) => messageHTML(m, i, i === C.messages.length - 1)).join('')}${C.busy ? `<div id="coach-live">${liveHTML()}</div>` : ''}${proposals}`
    : welcomeHTML(ready, qs) + proposals;
  const side = inChat && !ctxHidden() ? ctxHTML(qs) : '';
  return `<div class="coach-app${foldedList() ? ' folded' : ''}${C.focus ? ' focus' : ''}${side ? ' has-ctx' : ''}"${lookAttr()}>
    ${chatListHTML()}
    <section class="coach-main" data-testid="coach-chat">
      <header class="coach-bar">
        <button type="button" class="icon-btn coach-list-btn" data-act="coach-list" aria-label="Your chats">☰</button>
        <h1 class="coach-title">${esc(C.title || 'New chat')}</h1>
        <div class="coach-bar-r"><button type="button" class="icon-btn coach-focus-btn${C.focus ? ' on' : ''}" data-act="coach-focus" aria-label="${C.focus ? 'Leave focus mode' : 'Focus mode'}" title="${C.focus ? 'Leave focus mode (F or Esc)' : 'Focus mode (F)'}" data-testid="coach-focus">${C.focus ? '⤡' : '⤢'}</button>${C.messages.length ? '<button type="button" class="icon-btn" data-act="coach-export" aria-label="Copy or save this chat" title="Copy or save this chat" data-testid="coach-export">⤓</button>' : ''}${inChat && ctxHidden() ? '<button type="button" class="icon-btn coach-ctx-btn" data-act="coach-ctx" aria-label="Show the side panel" title="Show the side panel">⇤</button>' : ''}<button type="button" class="icon-btn" data-act="coach-new" aria-label="New chat" title="New chat">＋</button></div>
      </header>
      ${changesHTML()}
      ${pinBarHTML()}
      <div class="coach-log" id="coach-log" aria-live="polite"><div class="coach-inner">${log}</div></div>
      ${jumpHTML()}
      <button type="button" class="coach-down" id="coach-down" data-act="coach-down" hidden>↓ New answer</button>
      <div class="coach-compose">
        ${C.error ? `<p class="coach-err" role="alert" data-testid="coach-error">${esc(C.error)}</p>` : ''}
        <div class="coach-slash" id="coach-slash" role="listbox" aria-label="Commands" hidden></div>
        ${chooseHTML()}${imgChipHTML()}
        <form class="coach-form coach-box" data-coach-form>
          <textarea id="coach-input" rows="1" placeholder="${esc(W(inChat ? 'Reply to your coach…' : 'Ask about your money, or tell me what to change…'))}" data-testid="coach-input" ${C.busy ? 'disabled' : ''}>${esc(C.draft)}</textarea>
          ${toolsHTML(qsBtn)}
        </form>
        <p class="coach-foot">${ctx.DEMO ? 'Preview: example answers · ' : ''}${budgetFoot()}Nothing changes until you tap Accept · Enter sends · Shift+Enter new line · / for commands</p>
      </div>
    </section>
    ${side}
  </div>`;
}

// The right side on wide screens, next to a chat: where the money stands, what needs you,
// this chat's outline and what to ask next. Shown or hidden per device (localStorage).
const CTX_KEY = 'fh-ai-ctx';
function ctxHidden() { try { return localStorage.getItem(CTX_KEY) === 'off'; } catch { return false; } }
function ctxHTML(qs) {
  const outline = C.messages.map((m, i) => (m.who === 'you' ? { i, t: plain(m.text) } : null)).filter((x) => x && x.t).slice(-8);
  const asked = new Set(C.messages.filter((m) => m.who === 'you').map((m) => plain(m.text)));
  const next = STARTS.filter((x) => !asked.has(plain(x.prompt)) && !asked.has(plain(x.title))).slice(0, 4);
  return `<aside class="coach-ctx" data-testid="coach-ctx" aria-label="Your money and this chat">
    <div class="coach-ctx-h"><b>Right now</b><button type="button" class="icon-btn" data-act="coach-ctx" aria-label="Hide this panel" title="Hide this panel">⇥</button></div>
    ${pulseHTML().replace('<span>· ', '<span>')}
    ${attentionHTML()}
    ${plansHTML() ? `<div class="coach-sec">${plansHTML()}</div>` : ''}
    ${qs.length ? `<button type="button" class="coach-ctx-row" data-act="coach-qs"><span aria-hidden="true">🔍</span><span><b>${qs.length} record${qs.length === 1 ? '' : 's'} to check</b><small>Duplicates, big amounts, missing notes</small></span><i aria-hidden="true">›</i></button>` : ''}
    ${outline.length > 1 ? `<div class="coach-sec"><h3 class="coach-sec-h">In this chat</h3><ol class="coach-outline">${outline.map((o) => `<li><button type="button" data-act="coach-goto" data-i="${o.i}">${esc(o.t.slice(0, 70))}</button></li>`).join('')}</ol></div>` : ''}
    ${next.length ? `<div class="coach-sec"><h3 class="coach-sec-h">Ask next</h3><div class="coach-next">${next.map((x) => `<button type="button" class="coach-next-b" data-act="coach-starter" data-text="${esc(x.prompt)}" data-label="${esc(x.title)}"><span aria-hidden="true">${x.icon}</span>${esc(x.title)}</button>`).join('')}</div></div>` : ''}
  </aside>`;
}

// The row under the box: photo, model, questions to check, this month's cost, send.
function toolsHTML(extra = '', testid = true) {
  const p = prefs();
  const name = AI.modelName(p.model).replace(/^Claude /, '');
  const spent = AI.spendIn(ctx.state, today().slice(0, 7));
  return `<div class="coach-tools">
    ${attachHTML()}
    <button type="button" class="coach-tool coach-model-btn" data-act="coach-models" ${testid ? 'data-testid="coach-model-btn"' : ''} title="Choose the AI and model">${esc(AI.PROVIDERS[p.provider].label)} · <b>${esc(name)}</b> <span aria-hidden="true">▾</span></button>
    ${extra}
    <span class="coach-tools-sp"></span>
    <span class="coach-count-chars" id="coach-chars" hidden></span>
    ${spent.n ? `<span class="coach-tools-cost" title="Spent on the coach this month on this device">${esc(AI.usd(spent.usd))} this month</span>` : ''}
    <button type="submit" class="btn primary coach-send${C.busy ? ' busy' : ''}" ${C.busy ? 'disabled' : ''} ${testid ? 'data-testid="coach-send"' : ''} aria-label="Send">➤</button>
  </div>`;
}

function budgetFoot() {
  const b = P.budgetState(AI.spendAll(ctx.state, today().slice(0, 7)).usd, prefs().budget);
  return b.warn ? `<b class="coach-budget-warn">${Math.round(b.share * 100)}% of your AI budget used</b> · ` : '';
}

// The settings (key, model, weekly questions) in a sheet, so the chat stays the page.
function openSetup() {
  const ready = ctx.DEMO || !!route(prefs().provider);
  ctx.openSheet(`<h3>AI coach <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    ${ready ? setupCard() : setupCard({ first: true })}`, (sheet) => {
    (sheet.closest('.sheet') || sheet).classList.add('coach-set-sheet');
    sheet.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (el && el.dataset.act.startsWith('coach-')) { e.stopPropagation(); onClick(el.dataset.act, el); }
    });
    sheet.addEventListener('change', (e) => { if (e.target?.dataset?.coach) { e.stopPropagation(); onChange(e.target); } });
    setTimeout(() => sheet.querySelector('#coach-key')?.focus(), 50);
  });
}

// ---------- Taps ----------

function applyOne(p) {
  try {
    const r = AI.applyProposal(ctx.state, p.proposal);
    C.proposals = C.proposals.filter((x) => x.id !== p.id);
    if (r.txId) p.txId = r.txId;
    return r.text;
  } catch (e) {
    C.proposals = C.proposals.filter((x) => x.id !== p.id);
    ctx.toast(String(e?.message || e));
    return '';
  }
}
/** Opens a place from the app map (open_screen): the Settings section or Plan tab, then the page. */
function openScreen(route) {
  const to = AI.screenRoute(route);
  if (!to) return;
  if (to.settingsTab) ctx.ui.settingsTab = to.settingsTab;
  if (to.planTab) ctx.ui.planTab = to.planTab;
  if (location.hash === to.hash) ctx.render(); else location.hash = to.hash;
}
function tellModel(text) {
  // The coach learns what you decided on its next turn (a note before your next question).
  C.pendingNote = [C.pendingNote, text].filter(Boolean).join(' ');
}

function confirmDelete(t, done) {
  ctx.openSheet(`<h3>Delete this record? <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p>${txLine(t)}</p><p class="muted small">You can undo it right after (Undo or Ctrl+Z).</p>
    <div class="btns"><button type="button" class="btn danger" id="coach-del-ok">Delete</button><button type="button" class="btn" data-close>Keep it</button></div>`, (sheet) => {
    sheet.querySelector('#coach-del-ok').addEventListener('click', () => { ctx.closeSheet(); done(); });
  });
}

function answer(qid, a) {
  const q = questionsNow().find((x) => x.id === qid);
  if (!q) return;
  const [id, id2] = q.txIds;
  const t = ctx.state.tx.find((x) => x.id === id);
  if (!t) return;
  const drop = () => { C.asked = C.asked.filter((x) => x.id !== qid); C.qSkip.delete(qid); keep(); };
  // A pattern ("same amount on different days is real") is remembered, so it isn't asked again.
  const lesson = ['ok', 'notdupe', 'bill'].includes(a) ? P.learnNote(ctx.state, q, a) : '';
  const fold = (x) => String(x).toLowerCase().replace(/\s+/g, ' ').trim();
  const learn = () => {
    if (!lesson || AI.coachNotes(ctx.state).some((x) => fold(x.text) === fold(lesson))) return;
    if (AI.addNote(ctx.state, lesson)) { ctx.commit(); ctx.toast(`Remembered: ${lesson.length > 70 ? `${lesson.slice(0, 68)}…` : lesson}`, 'Undo', ctx.undo); }
  };
  if (a === 'ok') { AI.markAnswered(ctx.state, q.txIds); drop(); ctx.commit(); ctx.toast('Got it: marked as right', 'Undo', ctx.undo); tellModel(`(Owner confirmed record ${id} is right.)`); }
  else if (a === 'edit') { drop(); ctx.openTxSheet(t); }
  else if (a === 'delete') confirmDelete(t, () => { M.removeTx(ctx.state, t.id); drop(); ctx.commit(); ctx.toast('Record deleted', 'Undo', ctx.undo); tellModel(`(Owner deleted record ${id}: it was not real.)`); });
  else if (a === 'dupe-keep') { const b = ctx.state.tx.find((x) => x.id === id2); if (b) confirmDelete(b, () => { M.removeTx(ctx.state, b.id); AI.markAnswered(ctx.state, [id]); drop(); ctx.commit(); ctx.toast('Copy deleted', 'Undo', ctx.undo); }); }
  else if (a === 'notdupe') { markNotDuplicate(ctx.state, q.txIds); AI.markAnswered(ctx.state, q.txIds); drop(); ctx.commit(); ctx.toast('Both kept', 'Undo', ctx.undo); }
  else if (a === 'bill') { AI.applyProposal(ctx.state, { name: 'propose_monthly_bill', id }); drop(); ctx.commit(); ctx.toast('Monthly bill added (see Plan)', 'Undo', ctx.undo); }
  if (lesson) setTimeout(learn, 1600);
}

export function onClick(act, el) {
  if (act.startsWith('cl-')) return CL.onClick(act, el, { message: (i) => C.messages[i], dock: (on) => { C.dock = on; }, split: (on) => setPrefs({ split: on }), prefill });
  if (!act.startsWith('coach-')) return false;
  if (['coach-trial','coach-calculation','coach-evidence'].includes(act)) {
    const card = el.closest('.coach-local');
    const open = el.getAttribute('aria-expanded') !== 'true';
    for (const btn of card.querySelectorAll('.coach-local-actions > [aria-expanded]')) {
      const key = btn.dataset.act.slice(6);
      const panel = card.querySelector('[data-'+key+']');
      panel.hidden = !(btn === el && open);
      btn.setAttribute('aria-expanded',String(!panel.hidden));
      if (!panel.hidden && key==='evidence') panel.innerHTML = evidenceHTML();
      if (!panel.hidden && key==='trial') panel.querySelector('[data-price]')?.focus();
    }
    return true;
  }
  if (act === 'coach-trial-check') { checkLocalPurchase(el); return true; }
  if (act === 'coach-trial-draft') {
    const panel = el.closest('[data-trial]');
    const price = evalAmount(panel.querySelector('[data-price]').value);
    const date = panel.querySelector('[data-buy-on]').value;
    const input = document.getElementById('coach-input');
    if (input) {
      C.draft = (input.value.trim() ? input.value.trim() + '\n' : '') + `Can I spend ${centsToPlain(price)} ${ctx.state.settings.currency} on ${date}? Compare delayed pay and the impact on my goals. What would change if I waited?`;
      input.value = C.draft;
      input.focus();
      grow(input);
    }
    return true;
  }
  if (act === 'coach-open') { C.dock = false; location.hash = '#coach'; return true; }
  if (act === 'coach-dock') { C.dock = true; ctx.render(); setTimeout(() => document.getElementById('coach-input')?.focus(), 0); return true; }
  if (act === 'coach-dock-x') { C.dock = false; ctx.render(); return true; }
  if (act === 'coach-why') { const w = WHY[el.dataset.what]; if (w) askHere(w[1], w[0]); return true; }
  if (act === 'coach-ask') { askHere(el.dataset.prompt || '', el.dataset.label || ''); return true; }
  if (act === 'coach-fx-gap') {
    // A missing exchange (js/fxgap.js): a new chat with it ready to accept, no AI needed.
    const g = fxGaps(ctx.state, today()).find((x) => x.account === el.dataset.acc && x.from === el.dataset.from);
    if (!g) { ctx.render(); return true; }
    const c = AI.checkProposal(ctx.state, 'propose_move_money', { from: g.fromName, to: g.accountName, amount: g.amount / 100, date: g.since, note: `Exchange ${g.fromCurrency} → ${g.currency}`, reason: `${g.accountName} went below zero while ${g.fromName} still held the money` }, { today: today(), rateOf: (cur) => ctx.suggestedRate?.(cur) || null });
    if (!c.ok) { ctx.toast(c.error); return true; }
    if (waitForAnswer()) return true;
    newChat();
    C.title = 'Missing exchange';
    C.messages.push({ who: 'coach', text: `**${g.accountName} is at −${fm(g.deficit, g.currency)} since ${dayLabel(g.since)}, but ${g.fromName} still has ${fm(g.amount, g.fromCurrency)}.**\n\nMoney left ${g.accountName} and nothing came in, so the exchange ${g.fromCurrency} → ${g.currency} was probably never recorded. Here it is, with the ${g.currency} estimated at that day's rate: change **Arrives** to what the bank gave, then accept. Not what happened? Reject it and tell me what it was.`, quick: true, at: Date.now() });
    C.proposals.push({ id: `fx${Date.now().toString(36)}`, turn: 0, title: c.title, lines: c.lines, reason: c.proposal.reason, proposal: c.proposal });
    tellModel(`(The app found a missing exchange: ${g.accountName} at -${fm(g.deficit, g.currency)}, ${g.fromName} still holding ${fm(g.amount, g.fromCurrency)}; it proposed ${c.title}.)`);
    keep();
    C.dock = false;
    if (ctx.ui.tab === 'coach') ctx.render(); else location.hash = '#coach';
    return true;
  }
  if (act === 'coach-bill-cover') {
    const b = P.billChecks(ctx.state, today()).find((x) => x.ruleId === el.dataset.rule && x.date === el.dataset.date);
    if (!b?.from) { ctx.render(); return true; }
    ctx.state.tx.push(P.coverTransfer(ctx.state, b, today()));
    ctx.commit();
    ctx.toast(`Moved ${formatMoney(b.short, b.currency)} from ${b.fromName} to ${b.accountName}`, 'Undo', ctx.undo);
    return true;
  }
  if (act === 'coach-export') { openExport(); return true; }
  if (act === 'coach-img-x') { C.image = null; ctx.render(); return true; }
  if (act === 'coach-choose') { const c = C.choose; C.choose = null; if (c) ask(c.q, c.label, { model: el.dataset.m }); return true; }
  if (act === 'coach-choose-x') { C.choose = null; ctx.render(); setTimeout(() => document.getElementById('coach-input')?.focus(), 0); return true; }
  if (act === 'coach-undo-change') {
    const x = changes().find((c) => c.id === el.dataset.id);
    if (!x) return true;
    P.revertChange(ctx.state, x.ch);
    C.changes = changes().filter((c) => c.id !== x.id);
    saveChanges();
    tellModel(`(Owner undid: ${x.title}.)`);
    ctx.commit();
    ctx.toast(`Undone: ${x.title}`);
    return true;
  }
  if (act === 'coach-starter') { if (C.messages.length && !el.closest('.coach-msg')) newChat(); ask(el.dataset.text, el.dataset.label || ''); return true; }
  if (act === 'coach-new') { if (waitForAnswer()) return true; newChat(); ctx.render(); setTimeout(() => document.getElementById('coach-input')?.focus(), 0); return true; }
  if (act === 'coach-open-chat') { if (el.dataset.id !== C.active && waitForAnswer()) return true; openChat(el.dataset.id); const c = C.chats.find((x) => x.id === el.dataset.id); if (c?.unread) { c.unread = false; keep(); paintNav(); } ctx.render(); scrollChat(); return true; }
  if (act === 'coach-del-chat') { removeChatWithUndo(el.dataset.id); return true; }
  if (act === 'coach-settings') { openSetup(); return true; }
  if (act === 'coach-memory') { openMemory(); return true; }
  if (act === 'coach-down') { scrollChat('smooth'); el.hidden = true; return true; }
  if (act === 'coach-focus') { C.focus = !C.focus; ctx.render(); return true; }
  if (act === 'coach-slash') { runSlash(el.dataset.c); return true; }
  if (act === 'coach-group-by') { try { localStorage.setItem(GROUP, el.dataset.v); } catch { /* private mode */ } ctx.render(); return true; }
  if (act === 'coach-jump') {
    const row = document.getElementById(`coach-m-${el.dataset.i}`);
    if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'start' }); row.classList.add('coach-flash'); setTimeout(() => row.classList.remove('coach-flash'), 1200); }
    return true;
  }
  if (act === 'coach-card-month') { C.cardOpt[el.dataset.k] = { ...(C.cardOpt[el.dataset.k] || {}), month: el.dataset.m }; C.expand = ''; ctx.render(); return true; }
  if (act === 'coach-card-months') { C.cardOpt[el.dataset.k] = { ...(C.cardOpt[el.dataset.k] || {}), months: Number(el.dataset.n) }; ctx.render(); return true; }
  if (act === 'coach-pin-card') {
    let spec;
    try { spec = JSON.parse(el.dataset.spec); } catch { return true; }
    pinnedCardsOf(ctx.state);
    const list = ctx.state.settings.pinnedCards ||= [];
    if (list.some((x) => JSON.stringify(x) === JSON.stringify(spec))) { ctx.toast('Already on Home'); return true; }
    if (list.length >= MAX_PINNED_CARDS) list.shift();
    list.push(spec);
    ctx.commit?.({ quiet: true });
    ctx.toast('Pinned to Home', 'Undo', () => { const i = list.indexOf(spec); if (i >= 0) list.splice(i, 1); ctx.commit?.({ quiet: true }); ctx.render(); });
    return true;
  }
  if (act === 'coach-unpin-card') {
    pinnedCardsOf(ctx.state);
    const list = ctx.state.settings.pinnedCards || [];
    const i = Number(el.dataset.i);
    const gone = list.splice(i, 1)[0];
    ctx.commit?.({ quiet: true });
    ctx.render();
    if (gone) ctx.toast('Removed from Home', 'Undo', () => { list.splice(i, 0, gone); ctx.commit?.({ quiet: true }); ctx.render(); });
    return true;
  }
  if (act === 'coach-pin-msg') { const m = C.messages[Number(el.dataset.i)]; if (m) { m.pinned = !m.pinned; keep(); ctx.render(); } return true; }
  if (act === 'coach-tg') {
    const m = C.messages[Number(el.dataset.i)];
    if (!m) return true;
    if (ctx.DEMO) { ctx.toast('Preview: nothing is sent'); return true; }
    import('./telegram.js').then((tg) => {
      if (!tg.isLinked?.()) { ctx.toast('Link your Telegram bot first (Telegram bot page)'); return; }
      const open = C.proposals.filter((x) => x.turn === Number(el.dataset.i));
      const a = P.tgAnswer('', `✦ ${m.text}`, open);
      tg.sendDirect(a.text, a.extra);
      ctx.toast(open.length ? `Sent to Telegram with ${open.length} button${open.length === 1 ? '' : 's'} to accept` : 'Sent to Telegram');
    }).catch(() => ctx.toast('Could not send'));
    return true;
  }
  if (act === 'coach-edit') {
    // Fix your last question: it and its answer go away, and the text comes back into the box.
    const i = Number(el.dataset.i);
    const you = C.messages[i];
    if (!you || you.who !== 'you' || C.busy) return true;
    C.history = C.history.slice(0, you.h0 ?? C.history.length);
    C.proposals = C.proposals.filter((x) => x.turn !== i + 1);
    C.messages = C.messages.slice(0, i);
    if (!C.messages.length) C.title = '';
    C.draft = you.sent || you.text;
    keep();
    ctx.render();
    setTimeout(() => { const t = document.getElementById('coach-input'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); grow(t); } }, 0);
    return true;
  }
  if (act === 'coach-fold') { foldList(!foldedList()); ctx.render(); return true; }
  if (act === 'coach-pin-chat') { saveActive(); const c = C.chats.find((x) => x.id === el.dataset.id); if (c) { c.pinned = !c.pinned; keep(); ctx.render(); } return true; }
  if (act === 'coach-note-del') { AI.forgetNote(ctx.state, el.dataset.id); ctx.commit(); openMemory(); ctx.toast('Forgotten', 'Undo', ctx.undo); return true; }
  if (act === 'coach-plan-del') { AI.removePlan(ctx.state, el.dataset.id); ctx.commit(); ctx.toast('Plan deleted', 'Undo', ctx.undo); return true; }
  if (act === 'coach-reply') { ask(el.dataset.text, '', { noQuick: true }); return true; }
  if (act === 'coach-open-screen') { openScreen(el.dataset.route); return true; }
  if (act === 'coach-open-msg') { const m = C.messages[Number(el.dataset.i)]; if (m) { m.open = true; ctx.render(); } return true; }
  if (act === 'coach-expand') { C.expand = C.expand === el.dataset.k ? '' : el.dataset.k; ctx.render(); return true; }
  if (act === 'coach-open-tx') { const t = ctx.state.tx.find((x) => x.id === el.dataset.id); if (t) ctx.openTxSheet(t); return true; }
  if (act === 'coach-copy') {
    const m = C.messages[Number(el.dataset.i)];
    if (m) navigator.clipboard?.writeText(m.text).then(() => ctx.toast('Copied'), () => ctx.toast('Could not copy'));
    return true;
  }
  if (act === 'coach-rate') {
    const m = C.messages[Number(el.dataset.i)];
    if (!m) return true;
    const v = Number(el.dataset.v);
    m.rate = m.rate === v ? 0 : v;
    if (m.rate === -1) tellModel('(The owner found your last answer not helpful: be more specific, shorter and use their numbers.)');
    keep();
    ctx.render();
    if (m.rate) ctx.toast(m.rate === 1 ? 'Thanks: noted' : 'Noted: the next answer will try harder');
    return true;
  }
  if (act === 'coach-retry') {
    // Ask the same thing again: the last answer and its proposals go away first.
    const i = Number(el.dataset.i);
    const you = C.messages[i - 1];
    if (!you || you.who !== 'you' || C.busy) return true;
    C.history = C.history.slice(0, you.h0 ?? C.history.length);
    C.proposals = C.proposals.filter((x) => x.turn !== i);
    C.messages = C.messages.slice(0, i - 1);
    ask(you.sent || you.text, you.sent && you.sent !== you.text ? you.text : '');
    return true;
  }
  if (act === 'coach-ctx') { try { localStorage.setItem(CTX_KEY, ctxHidden() ? 'on' : 'off'); } catch { /* private window */ } ctx.render(); return true; }
  if (act === 'coach-goto') { document.getElementById(`coach-m-${el.dataset.i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return true; }
  if (act === 'coach-qs') { C.showQs = !C.showQs; ctx.render(); if (C.showQs) setTimeout(() => { const l = document.getElementById('coach-log'); if (l) l.scrollTop = 0; }, 0); return true; }
  if (act === 'coach-list') { C.showList = !C.showList; ctx.render(); return true; }
  if (act === 'coach-models') { openModels(); return true; }
  if (act === 'coach-prov') { openModels(el.dataset.prov); return true; }
  if (act === 'coach-pick' || act === 'coach-pick-custom') {
    const provider = sheetTab || prefs().provider;
    const typed = (document.getElementById('coach-custom-model')?.value || '').trim();
    // Model names on other services can have capitals (Qwen/Qwen2.5-72B-Instruct).
    const model = act === 'coach-pick' ? el.dataset.model : provider === 'other' ? typed : typed.toLowerCase();
    if (act === 'coach-pick-custom' && !AI.customOk(provider, model)) { ctx.toast({ openai: 'A GPT model name looks like gpt-6.2-sol', gemini: 'A Gemini model name looks like gemini-3.8-flash', openrouter: 'An OpenRouter model looks like company/model, e.g. openai/gpt-6.2-sol' }[provider] || 'Type the model name as the service writes it, e.g. qwen3:14b'); return true; }
    const changed = provider !== prefs().provider;
    const patch = { provider, model };
    if (provider === 'other') {
      const v = (id) => { const x = document.getElementById(id)?.value?.trim() ?? ''; return x === '' ? '' : Math.max(0, Number(x) || 0); };
      patch.otherPrice = { in: v('coach-price-in'), out: v('coach-price-out') };
    }
    setPrefs(patch);
    if (changed) refreshKeys();
    ctx.closeSheet();
    ctx.render();
    ctx.toast(`Now using ${AI.PROVIDERS[provider].label} · ${AI.modelName(model)}`);
    return true;
  }
  if (act === 'coach-accept') {
    const p = C.proposals.find((x) => x.id === el.dataset.id);
    if (!p || C.editErr[p.id]) return true;
    const text = acceptTracked([p])[0] || '';
    if (text) askBalanceCheck([p]);
    keep();
    ctx.commit();
    if (text) { cheer(); ctx.toast(text, 'Undo', ctx.undo); tellModel(`(Owner accepted${p.edited ? ` after changing it (${CE.correctionText(p) || 'details'})` : ''}: ${p.title}.)`); }
    return true;
  }
  if (act === 'coach-rewrite') {
    const r = rewriteOf(el.dataset.id);
    if (r) ask(r.prompt, `↻ ${r.label}`);
    return true;
  }
  if (act === 'coach-p-change') {
    C.editOpen.add(el.dataset.id);
    repaintProposal(el.dataset.id);
    document.querySelector(`[data-pid="${CSS.escape(el.dataset.id)}"] [data-pedit]`)?.focus();
    return true;
  }
  if (act === 'coach-bal-ok' || act === 'coach-bal-fix') {
    const m = C.messages[Number(el.dataset.i)];
    const c = m?.check;
    if (!c || c.done) return true;
    const acc = M.account(ctx.state, c.account);
    if (!acc) return true;
    if (act === 'coach-bal-fix') {
      const raw = document.getElementById(`coach-bal-${el.dataset.i}`)?.value || '';
      const shown = evalAmount(raw);
      if (shown == null || !Number.isFinite(shown)) { ctx.toast('Type the balance the bank shows'); return true; }
      const r = P.fixArrived(ctx.state, c.txId, shown);
      if (!r.ok) { ctx.toast(r.error); return true; }
      const cur = acc.currency || ctx.state.settings.currency;
      c.done = r.changed ? `Fixed: ${fm(r.before, cur)} → ${fm(r.after, cur)} arrived. ${acc.name} matches the bank now.` : `${acc.name} already matched the bank.`;
      tellModel(`(Owner checked ${acc.name} with the bank: ${r.changed ? `the exchange brought ${fm(r.after, cur)}, not the estimated ${fm(r.before, cur)}; fixed` : 'it matched'}.)`);
    } else {
      c.done = `${acc.name} matches the bank.`;
      tellModel(`(Owner checked ${acc.name} with the bank: it matches, the estimate was right.)`);
    }
    P.markChecked(ctx.state, acc.id, today());
    keep();
    ctx.commit();
    if (act === 'coach-bal-fix') ctx.toast(c.done, 'Undo', ctx.undo);
    return true;
  }
  if (act === 'coach-accept-all') {
    const turn = el.dataset.turn != null ? Number(el.dataset.turn) : null;
    const mine = C.proposals.filter((x) => (turn == null ? x.turn == null || x.turn >= C.messages.length : x.turn === turn));
    const all = mine.filter((x) => !C.off.has(x.id));
    const skipped = mine.filter((x) => C.off.has(x.id));
    if (all.length > 3) ctx.backupNow?.();
    const done = acceptTracked(all).length;
    if (done) askBalanceCheck(all);
    if (skipped.length) { C.proposals = C.proposals.filter((x) => !skipped.includes(x)); tellModel(`(Owner rejected: ${skipped.map((x) => x.title).join('; ')}.)`); }
    for (const x of mine) C.off.delete(x.id);
    keep();
    ctx.commit();
    const fixed = all.filter((x) => x.edited).map((x) => `${x.title} (changed: ${CE.correctionText(x) || 'details'})`);
    if (done) { ctx.toast(`${done} change${done === 1 ? '' : 's'} applied`, 'Undo', ctx.undo); tellModel(`(Owner accepted all ${done} proposals.${fixed.length ? ` Before accepting they changed: ${fixed.join('; ')}.` : ''})`); }
    return true;
  }
  if (act === 'coach-reject' || act === 'coach-reject-all') {
    const turn = el.dataset.turn != null ? Number(el.dataset.turn) : null;
    const hit = (x) => (act === 'coach-reject' ? x.id === el.dataset.id : turn == null || x.turn === turn);
    const gone = C.proposals.filter(hit);
    C.proposals = C.proposals.filter((x) => !hit(x));
    tellModel(`(Owner rejected: ${gone.map((x) => x.title).join('; ')}.)`);
    keep();
    ctx.render();
    return true;
  }
  if (act === 'coach-answer') { if (!C.qList && el.closest('.coach-quiz')) C.qDone = (C.qDone || 0) + 1; answer(el.dataset.q, el.dataset.a); return true; }
  if (act === 'coach-qskip') { C.qSkip.add(el.dataset.q); ctx.render(); return true; }
  if (act === 'coach-qmode') { C.qList = !C.qList; ctx.render(); return true; }
  if (act === 'coach-doc') { openDoc(Number(el.dataset.i)); return true; }
  if (act === 'coach-look') { setPrefs({ look: el.dataset.v }); ctx.render(); for (const b of el.parentElement.children) b.classList.toggle('on', b === el); return true; }
  if (act === 'coach-split') { setPrefs({ split: !prefs().split }); ctx.render(); return true; }
  if (act === 'coach-tick') { const id = el.dataset.id; if (C.off.has(id)) C.off.delete(id); else C.off.add(id); ctx.render(); return true; }
  if (act === 'coach-trust') {
    const k = el.dataset.kind;
    setPrefs({ trust: { ...(prefs().trust || {}), [k]: true } });
    const p = C.proposals.find((x) => x.id === el.dataset.id);
    const same = C.proposals.filter((x) => P.trustKind(x) === k && (!p || x.turn === p.turn));
    const done = acceptTracked(same).length;
    keep();
    ctx.commit();
    ctx.toast(`Trusted: ${P.TRUST_KINDS.find((x) => x.id === k)?.label.toLowerCase()}${done ? ` · ${done} done` : ''}`, 'Undo', ctx.undo);
    if (done) tellModel(`(Owner trusts this kind of fix from now on and accepted: ${same.map((x) => x.title).join('; ')}.)`);
    return true;
  }
  if (act === 'coach-untrust') { const t = { ...(prefs().trust || {}) }; t[el.dataset.kind] = !t[el.dataset.kind]; setPrefs({ trust: t }); ctx.render(); return true; }
  if (act === 'coach-behind') { openBehind(Number(el.dataset.v)); return true; }
  if (act === 'coach-behind-open') { const t = ctx.state.tx.find((x) => x.id === el.dataset.id); if (t) { ctx.closeSheet?.(); ctx.openTxSheet(t); } return true; }
  if (act === 'coach-explain') {
    const q = questionsNow().find((x) => x.id === el.dataset.q);
    if (!q) return true;
    C.draft = `About record ${q.txIds.join(' and ')} (${q.text}): `;
    follow = true;
    ctx.render();
    setTimeout(() => { const i = document.getElementById('coach-input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0);
    return true;
  }
  if (act === 'coach-all-qs') { C.allQs = !C.allQs; ctx.render(); return true; }
  if (act === 'coach-round-done') { setPrefs({ lastRoundAt: today() }); ctx.render(); ctx.toast('See you next week'); return true; }
  if (act === 'coach-clear') { if (waitForAnswer()) return true; clearChat(); ctx.render(); return true; }
  if (act === 'coach-ai-open') { C.aiOpen = C.aiOpen === el.dataset.prov ? '' : el.dataset.prov; paintAIs(); return true; }
  if (act === 'coach-ai-use') {
    const provider = el.dataset.prov;
    if (provider !== prefs().provider) { setPrefs({ provider, model: AI.AUTO }); ctx.render(); ctx.toast(`Now using ${AI.PROVIDERS[provider].label} · Auto`); }
    if (el.closest('.coach-connect')) openSetup(); else paintAIs();
    return true;
  }
  if (act === 'coach-ai-test') { testAI(el.dataset.prov); return true; }
  if (act === 'coach-save-key') {
    // From "Your AIs" (each AI has its own box) or the first-run card (the AI in use).
    const id = el.dataset.prov || prefs().provider;
    const v = (document.getElementById(el.dataset.prov ? `coach-key-${id}` : 'coach-key')?.value || '').trim();
    if (!v) { ctx.toast('Paste your key first'); return true; }
    storeKey(id, v).then(() => {
      delete C.aiTest[id];
      // The AI in use has no key, this one does now: use this one.
      const swap = !route(prefs().provider) && !!route(id);
      if (swap) setPrefs({ provider: id, model: AI.AUTO });
      ctx.toast(`${AI.PROVIDERS[id].label} key saved ${where()}${swap ? '. The coach uses it now' : ''}`);
      if (!el.dataset.prov && el.closest('.sheet')) ctx.closeSheet();
      ctx.render();
      paintAIs();
    }).catch((e) => ctx.toast(cleanErr(e)));
    return true;
  }
  if (act === 'coach-save-other') {
    const url = document.getElementById('coach-other-url')?.value || '';
    const key = document.getElementById('coach-other-key')?.value || '';
    storeKey('other', key, url).then(() => { ctx.toast(`Saved ${where()}`); openModels('other'); ctx.render(); }).catch((e) => ctx.toast(cleanErr(e)));
    return true;
  }
  if (act === 'coach-forget-other') { storeKey('other', '', '').then(() => { ctx.toast(`Removed ${where()}`); openModels('other'); ctx.render(); }).catch((e) => ctx.toast(cleanErr(e))); return true; }
  if (act === 'coach-forget-key') { const id = el.dataset.prov; storeKey(id, '').then(() => { delete C.aiTest[id]; ctx.toast(`${AI.PROVIDERS[id].label} key removed ${where()}`); ctx.render(); paintAIs(); }).catch((e) => ctx.toast(cleanErr(e))); return true; }
  return false;
}

export function onChange(el) {
  if (el?.dataset?.pedit || el?.dataset?.pslide || el?.dataset?.affordIn || el?.dataset?.affordSlide) return true;
  const step = el?.dataset?.coachStep;
  if (step) {
    const [pid, sid] = step.split('|');
    if (AI.tickStep(ctx.state, pid, sid, el.checked)) {
      const done = AI.coachPlans(ctx.state).find((x) => x.id === pid)?.doneAt;
      tellModel(`(Owner ${el.checked ? 'did' : 'un-ticked'} a plan step: ${AI.coachPlans(ctx.state).find((x) => x.id === pid)?.steps.find((x) => x.id === sid)?.text}.)`);
      ctx.commit();
      if (el.checked) { cheer(); ctx.toast(done ? '🎉 Plan done!' : 'Step done ✓'); }
    }
    return true;
  }
  const k = el?.dataset?.coach;
  if (!k) return false;
  if (k === 'lang') { setPrefs({ lang: AI.COACH_LANGS.some(([v]) => v === el.value) ? el.value : '' }); ctx.render(); ctx.toast(el.value ? `The coach answers in ${el.selectedOptions[0].textContent}` : 'The coach answers in the language you write in'); return; }
  if (k === 'budget') { const v = Math.max(0, Math.round((Number(String(el.value).replace(',', '.')) || 0) * 100) / 100); setPrefs({ budget: v }); ctx.state.settings.aiBudget = v; ctx.state.settings.updatedAt = Date.now(); AI.shareSpend(ctx.state, today().slice(0, 7)); ctx.commit?.({ quiet: true }); ctx.toast(v ? `AI budget: ${AI.usd(v)} a month` : 'No AI budget'); return true; }
  if (k === 'auto') { setPrefs({ auto: el.checked }); ctx.toast(el.checked ? 'The coach will write your reviews by itself' : 'Reviews only when you ask'); ctx.render(); return true; }
  if (k === 'on') { setPrefs({ on: el.checked }); paintNav(); ctx.toast(el.checked ? 'The coach now helps on every page' : 'The coach stays in its own chat'); }
  ctx.render();
  paintSelf(k);
  return true;
}

/** Shows the sidebar link only while the coach is on; the badge counts a due weekly round. */
export function paintNav() {
  const a = document.querySelector('[data-tab="coach"]');
  if (!a) return;
  // Always in the sidebar (the owner wants to find it); the page shows how to set a key while it's off.
  const on = prefs().on && !ctx.state._sealed;
  a.hidden = !!ctx.state._sealed;
  const b = a.querySelector('[data-badge="coach"]');
  load();
  const unread = C.chats.filter((c) => c.unread).length;
  const due = on ? AI.roundDue(ctx.state, today()) + unread : 0;
  if (b) { b.textContent = due ? String(due) : ''; b.className = `nb${due ? ' on gold' : ''}`; }
}

// The message box grows with what you type (CSS field-sizing where supported, this elsewhere).
function grow(t) {
  if (!t || CSS?.supports?.('field-sizing', 'content')) return;
  t.style.height = 'auto';
  t.style.height = `${Math.min(180, t.scrollHeight)}px`;
}

// After each render: a new answer types itself out, big numbers count up the first time.
const typed = new Set();
const counted = new Set();
// Reduced motion (and automated browsers, which read the text at once) get it whole.
const calm = () => !!navigator.webdriver || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function enhance() {
  if (!document.querySelector('.coach-app, .coach-pins')) return;
  for (const turn of document.querySelectorAll('.coach-turn.fresh[data-at]')) {
    const at = turn.dataset.at;
    const msg = turn.querySelector(':scope > .coach-msg.coach');
    if (!msg || typed.has(at)) continue;
    typed.add(at);
    if (calm()) continue;
    typeOut(msg);
  }
  for (const el of document.querySelectorAll('[data-count]')) {
    const k = el.dataset.ck;
    if (counted.has(k)) continue;
    counted.add(k);
    const v = Number(el.dataset.count);
    if (!v || calm()) continue;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 650);
      el.textContent = fm(Math.round(v * (1 - (1 - p) ** 3)));
      if (p < 1 && el.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}
function typeOut(msg) {
  const walker = document.createTreeWalker(msg, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push([walker.currentNode, walker.currentNode.nodeValue]);
  const total = nodes.reduce((a, [, t]) => a + t.length, 0);
  if (total < 20) return;
  for (const [n] of nodes) n.nodeValue = '';
  msg.classList.add('typing');
  const ms = Math.min(1400, 250 + total * 3);
  const t0 = performance.now();
  let ni = 0, shown = 0, done = 0; // node being written, its characters shown, characters in earlier nodes
  const step = (now) => {
    if (!msg.isConnected) return;
    const want = Math.ceil(Math.min(1, (now - t0) / ms) * total);
    while (ni < nodes.length && done + nodes[ni][1].length <= want) { nodes[ni][0].nodeValue = nodes[ni][1]; done += nodes[ni][1].length; ni++; shown = 0; }
    if (ni < nodes.length) {
      const [n, t] = nodes[ni];
      let k = want - done;
      if (k > shown) { const sp = t.indexOf(' ', k); k = sp === -1 ? t.length : sp; n.nodeValue = t.slice(0, k); shown = k; }
    }
    if (want < total) requestAnimationFrame(step);
    else { for (const [n, t] of nodes) n.nodeValue = t; msg.classList.remove('typing'); }
  };
  requestAnimationFrame(step);
}

// Sliders on proposals and afford cards: worked out again once per frame while you drag.
let dragEl = null;
function dragged(el) {
  if (dragEl) { dragEl = el; return; }
  dragEl = el;
  requestAnimationFrame(() => {
    const x = dragEl;
    dragEl = null;
    if (x.dataset.affordSlide) affordInput(x); else editField(x, { live: true });
  });
}

let started = false;
export function init() {
  if (started || typeof document === 'undefined') return;
  started = true;
  refreshKeys();
  document.addEventListener('submit', (e) => {
    if (!e.target.closest?.('[data-coach-form]')) return;
    e.preventDefault();
    ask(document.getElementById('coach-input')?.value || '', '', { choose: true });
  });
  document.addEventListener('change', (e) => { if (e.target?.id === 'coach-file') { attachImage(e.target.files?.[0]); e.target.value = ''; } });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el?.dataset?.pedit || el?.dataset?.pslide) editField(el);
    else if (el?.dataset?.affordIn) affordInput(el);
  });
  document.addEventListener('paste', (e) => {
    if (e.target?.id !== 'coach-input') return;
    const f = [...(e.clipboardData?.files || [])].find((x) => /^image\//.test(x.type));
    if (f) { e.preventDefault(); attachImage(f); }
  });
  // The drawer's left edge: drag to make it wider (kept on this device).
  document.documentElement.style.setProperty('--coach-split-w', `${drawerW() + 24}px`);
  document.addEventListener('pointerdown', (e) => {
    if (!e.target?.matches?.('[data-coach-grip]')) return;
    const dr = e.target.closest('.coach-drawer');
    if (!dr) return;
    e.preventDefault();
    let w = drawerW();
    const move = (ev) => { w = Math.max(340, Math.min(900, window.innerWidth - ev.clientX - 12)); dr.style.setProperty('--coach-w', `${w}px`); document.documentElement.style.setProperty('--coach-split-w', `${w + 24}px`); };
    const up = () => { setDrawerW(w); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('coach-resizing'); };
    document.body.classList.add('coach-resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  document.addEventListener('dragover', (e) => { if (e.target?.closest?.('.coach-main, .coach-drawer') && [...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!e.target?.closest?.('.coach-main, .coach-drawer')) return;
    const f = [...(e.dataTransfer?.files || [])].find((x) => /^image\//.test(x.type));
    if (f) { e.preventDefault(); attachImage(f); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && C.dock && ctx.ui.tab !== 'coach' && e.target?.closest?.('.coach-drawer')) { C.dock = false; ctx.render(); }
  });
  // ↑ from an empty box goes to the reply buttons; ←/→ move between them.
  document.addEventListener('keydown', (e) => {
    if (e.key==='Enter' && e.target?.matches?.('[data-trial] input')) {
      e.preventDefault();
      checkLocalPurchase(e.target);
      return;
    }
    if (e.target?.id === 'coach-input') {
      const list = slashMatches(e.target.value);
      if (list.length && !document.getElementById('coach-slash')?.hidden) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); slashAt = (slashAt + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length; paintSlash(e.target.value); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); runSlash(list[slashAt].c); return; }
        if (e.key === 'Escape') { e.preventDefault(); paintSlash(''); return; }
      }
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable;
    if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && document.querySelector('.coach-app') && !document.querySelector('.sheet')) {
      if (e.key === 'f' || e.key === 'F') { e.preventDefault(); C.focus = !C.focus; ctx.render(); return; }
      if (e.key === 'Escape' && C.focus) { C.focus = false; ctx.render(); return; }
      // A accepts the newest waiting fix (or the bundle), R turns it down.
      if (/^[aArR]$/.test(e.key)) {
        const blocks = [...document.querySelectorAll('.coach-pblock')];
        const box = blocks.at(-1);
        const b = box && (/^[aA]$/.test(e.key) ? box.querySelector('[data-act="coach-accept-all"], [data-act="coach-accept"]') : box.querySelector('[data-act="coach-reject-all"], [data-act="coach-reject"]'));
        if (b && !b.disabled) { e.preventDefault(); b.click(); return; }
      }
      const quiz = document.querySelector('.coach-quiz');
      if (quiz && /^[1-4sS]$/.test(e.key)) {
        const b = /^[sS]$/.test(e.key) ? quiz.querySelector('[data-act="coach-qskip"]') : quiz.querySelectorAll('[data-act="coach-answer"]')[Number(e.key) - 1];
        if (b) { e.preventDefault(); b.click(); return; }
      }
    }
    const rs = [...document.querySelectorAll('.coach-replies:not(.coach-links) .coach-reply')];
    // ↑ in an empty box: edit your last question. ↓: the reply buttons.
    if (e.target?.id === 'coach-input' && e.key === 'ArrowUp' && !e.target.value) { const ed = document.querySelector('.coach-edit'); if (ed) { e.preventDefault(); ed.click(); return; } }
    if (e.target?.id === 'coach-input' && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.target.value && rs.length) { e.preventDefault(); rs[0].focus(); return; }
    if (e.target?.classList?.contains('coach-reply')) {
      const i = rs.indexOf(e.target);
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); (rs[i + 1] || document.getElementById('coach-input'))?.focus(); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); (rs[i - 1] || rs[0]).focus(); }
      if (e.key === 'Escape') document.getElementById('coach-input')?.focus();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.target?.id !== 'coach-input' || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    e.target.closest('form')?.requestSubmit();
  });
  document.addEventListener('input', (e) => {
    if (e.target?.matches?.('[data-trial] input')) {
      e.target.closest('[data-trial]').querySelector('[data-result]').replaceChildren();
      return;
    }
    if (e.target?.matches?.('[data-wim-cat], [data-wim-extra]')) { wimInput(e.target); return; }
    if (e.target?.matches?.('[data-pslide], [data-afford-slide]')) { dragged(e.target); return; }
    if (e.target?.id === 'coach-input') {
      C.draft = e.target.value;
      grow(e.target);
      const n = e.target.value.length;
      const c = document.getElementById('coach-chars');
      if (c) { c.hidden = n < 300; c.textContent = `${n} characters`; }
      slashAt = 0;
      paintSlash(e.target.value);
    }
    if (e.target?.dataset?.whatif) {
      const left = Number(e.target.dataset.whatif);
      const v = Number(e.target.value);
      const r = whatIfAt(left, v);
      const box = e.target.closest('.coach-whatif');
      box.querySelector('[data-wv]').textContent = fm(v);
      box.querySelector('[data-wd]').textContent = r.when;
      box.querySelector('[data-wm]').textContent = `(${r.months} month${r.months === 1 ? '' : 's'})`;
    }
    if (e.target?.id === 'coach-search') {
      C.search = e.target.value;
      const pos = e.target.selectionStart;
      ctx.render();
      const s2 = document.getElementById('coach-search');
      if (s2) { s2.focus(); s2.setSelectionRange(pos, pos); }
    }
  });
  // Select words in an answer: "Ask about this" puts them in your message.
  const quote = document.createElement('button');
  quote.type = 'button';
  quote.className = 'coach-quote';
  quote.textContent = '❝ Ask about this';
  quote.hidden = true;
  document.body.appendChild(quote);
  quote.addEventListener('mousedown', (e) => e.preventDefault());
  quote.addEventListener('click', () => {
    const t = String(window.getSelection?.() || '').trim().replace(/\s+/g, ' ').slice(0, 300);
    quote.hidden = true;
    if (!t) return;
    const input = document.getElementById('coach-input');
    const text = `About "${t}": `;
    C.draft = text;
    if (input) { input.value = text; input.focus(); input.setSelectionRange(text.length, text.length); grow(input); }
    window.getSelection?.().removeAllRanges();
  });
  document.addEventListener('mouseup', () => setTimeout(() => {
    const sel = window.getSelection?.();
    const t = String(sel || '').trim();
    const node = sel?.anchorNode?.parentElement;
    if (!t || t.length < 3 || !node?.closest?.('.coach-msg.coach')) { quote.hidden = true; return; }
    const r = sel.getRangeAt(0).getBoundingClientRect();
    quote.style.left = `${Math.max(8, Math.min(window.innerWidth - 160, r.left + r.width / 2 - 70))}px`;
    quote.style.top = `${Math.max(8, r.top - 40)}px`;
    quote.hidden = false;
  }, 0));
  document.addEventListener('scroll', () => { quote.hidden = true; }, true);
  let lastLog = null;
  let queued = false;
  new MutationObserver(() => {
    const log = document.getElementById('coach-log');
    if (log && log !== lastLog) {
      // A new chat opens at its end; the same chat stays where you were reading.
      const same = lastLog && view_.chat === C.active;
      log.scrollTop = log.querySelector('.coach-welcome') ? (same ? view_.top : 0)
        : !same || view_.atEnd ? log.scrollHeight : view_.top;
      lastLog = log;
      view_.chat = C.active;
    }
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; enhance(); });
  }).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });

  // Follow new text only while you're at the bottom.
  document.addEventListener('scroll', (e) => {
    if (e.target?.id !== 'coach-log') return;
    view_.top = e.target.scrollTop;
    view_.atEnd = nearBottom(e.target);
    follow = nearBottom(e.target);
    if (follow) document.getElementById('coach-down')?.setAttribute('hidden', '');
  }, true);
  // Double-click a chat to rename it.
  document.addEventListener('dblclick', (e) => {
    const b = e.target.closest?.('.coach-item-b[data-id]');
    if (!b) return;
    const c = C.chats.find((x) => x.id === b.dataset.id);
    if (!c) return;
    const input = document.createElement('input');
    input.className = 'coach-rename';
    input.value = c.title || '';
    input.setAttribute('aria-label', 'Chat name');
    b.replaceWith(input);
    input.focus();
    input.select();
    const done = (save) => { if (save && input.value.trim()) { c.title = input.value.trim().slice(0, 60); if (c.id === C.active) C.title = c.title; keep(); } ctx.render(); };
    input.addEventListener('keydown', (k) => { if (k.key === 'Enter') done(true); if (k.key === 'Escape') done(false); });
    input.addEventListener('blur', () => done(true));
  });
  // Swipe a chat left on a phone to delete it (Undo in the toast).
  let sx = 0, sy = 0, item = null;
  document.addEventListener('touchstart', (e) => { item = e.target.closest?.('.coach-item[data-chat]'); if (item) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!item) return;
    const dx = e.touches[0].clientX - sx;
    if (Math.abs(e.touches[0].clientY - sy) > 24) { item.style.transform = ''; item = null; return; }
    if (dx < 0) item.style.transform = `translateX(${Math.max(dx, -120)}px)`;
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!item) return;
    const dx = (e.changedTouches[0]?.clientX || sx) - sx;
    const id = item.dataset.chat;
    item.style.transform = '';
    item = null;
    if (dx < -90) removeChatWithUndo(id);
  });
}

export default { view, onClick, onChange };

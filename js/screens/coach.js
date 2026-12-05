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
import { nextSteps } from '../nextsteps.js';
import { todayISO, dayLabel } from '../dates.js';
import { formatMoney } from '../money.js';
import { isEncrypted } from '../store.js';
import { cloudEngine } from '../standalone.js';

const KEEP = 'fh-ai-chat';
const C = { history: [], messages: [], proposals: [], asked: [], busy: false, error: '', draft: '', keys: null, server: null, loaded: false, provider: '',
  chats: [], active: '', title: '', cost: 0, showQs: false, showList: false, allQs: false };
const FIELDS = ['history', 'messages', 'proposals', 'provider', 'title', 'cost'];
const blank = () => ({ history: [], messages: [], proposals: [], provider: '', title: '', cost: 0 });

const isDesktop = () => typeof window !== 'undefined' && !!window.desktop?.ai;
const prefs = () => AI.aiPrefs(ctx.state);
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
}
function openChat(id) {
  saveActive();
  const c = C.chats.find((x) => x.id === id);
  if (!c) return;
  Object.assign(C, blank(), Object.fromEntries(FIELDS.map((f) => [f, c[f] ?? blank()[f]])), { active: id, error: '', draft: '', showQs: false, showList: false });
  keep();
}
function newChat() {
  saveActive();
  Object.assign(C, blank(), { active: '', error: '', draft: '', showQs: false, showList: false });
  keep();
}
function deleteChat(id) {
  C.chats = C.chats.filter((x) => x.id !== id);
  if (C.active === id) Object.assign(C, blank(), { active: '', error: '' });
  keep();
}

function load() {
  if (C.loaded) return;
  C.loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEEP) || 'null');
    if (!raw) return;
    C.asked = raw.asked || [];
    if (Array.isArray(raw.chats)) C.chats = raw.chats;
    else if (raw.messages?.length) C.chats = [{ id: 'c0', title: raw.messages.find((m) => m.who === 'you')?.text.slice(0, 60) || 'Chat', at: today(), cost: 0, history: raw.history || [], messages: raw.messages, proposals: raw.proposals || [], provider: raw.provider || '' }];
    // A new day opens on a fresh chat; yesterday's stays in the list.
    const last = C.chats.find((x) => x.id === raw.active);
    if (last && last.at === today()) { Object.assign(C, Object.fromEntries(FIELDS.map((f) => [f, last[f] ?? blank()[f]])), { active: last.id }); }
    if (C.provider && C.provider !== prefs().provider) C.history = [];
  } catch { /* nothing kept */ }
}
function keep() {
  if (ctx.DEMO || isEncrypted()) return;
  saveActive();
  const slim = C.chats.slice(0, 40).map((c) => ({ ...c, history: (c.history || []).slice(-60), messages: (c.messages || []).slice(-80) }));
  try { localStorage.setItem(KEEP, JSON.stringify({ chats: slim, active: C.active, asked: C.asked })); } catch { /* full or private */ }
}
function clearChat() {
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

async function send(provider, model, body) {
  if (ctx.DEMO) return demoAs(provider, demoReply(body));
  let r;
  if (route(provider) === 'desktop') r = await window.desktop.ai.call(provider, model, body);
  else {
    const cl = cloudEngine?.();
    if (!cl?.config?.signedIn) throw new Error(isDesktop() ? 'Add your API key in Settings → AI coach first.' : 'Sign in to your server first (Settings → Data & backups).');
    r = await cl.api('/api/ai', { op: 'call', provider, model, body });
  }
  if (r?.status !== 200) throw new Error(r?.json?.error?.message || r?.json?.error || `The AI answered with an error (${r?.status || 'no connection'}).`);
  return r.json;
}

// The preview (no key, no network): a scripted answer that shows the screen working.
let demoStep = 0;
function demoReply(body) {
  const last = (body.messages || []).at(-1);
  const afterTool = last?.role === 'tool' || last?.content?.some?.((b) => b.type === 'tool_result') || last?.parts?.some?.((x) => x.functionResponse);
  const usage = { input_tokens: 1200, cache_read_input_tokens: 18400, output_tokens: 300 + demoStep * 40 };
  if (afterTool) return { model: body.model, usage, stop_reason: 'end_turn', content: [{ type: 'text', text: 'Your food spending is **far above** what you earn room for. This week: cook at home 4 days and move 1 000 MDL to savings on payday, before you spend anything.\n\nI also found a record that looks like a typo: tap **Accept** if the fix is right.' }] };
  const t = [...ctx.state.tx].filter((x) => x.type === 'expense').sort((a, b) => b.amount - a.amount)[demoStep++ % 3];
  return { model: body.model, usage, stop_reason: 'tool_use', content: [
    { type: 'text', text: 'Let me look at your month first.' },
    { type: 'tool_use', id: `demo-${demoStep}`, name: 'month_summary', input: { month: today().slice(0, 7) } },
    ...(t ? [{ type: 'tool_use', id: `demo-p${demoStep}`, name: 'propose_edit_record', input: { id: t.id, note: `${t.note || 'Payment'} (checked)`, reason: 'Example: a clearer note' } }] : []),
  ] };
}

// The scripted answer in the shape the picked provider sends.
function demoAs(provider, j) {
  const text = j.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const uses = j.content.filter((b) => b.type === 'tool_use');
  const u = j.usage;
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

async function ask(text, label = '') {
  const q = String(text || '').trim();
  if (q && !ctx.DEMO && !route(prefs().provider) && !C.busy) { C.draft = label ? '' : q; openSetup(); return; }
  // What you decided since the last answer (accepted, rejected, answered) goes along, so the coach knows.
  const note = C.pendingNote ? `${C.pendingNote}\n\n` : '';
  if (!q || C.busy || ctx.state._sealed) return;
  const p = prefs();
  // Another AI mid-chat: it can't read the other one's conversation, so it gets the last exchanges as text.
  let recap = '';
  if (C.provider && C.provider !== p.provider) {
    C.history = [];
    const last = C.messages.slice(-8).map((m) => `${m.who === 'you' ? 'Owner' : 'Coach'}: ${m.text.slice(0, 600)}`).join('\n');
    if (last) recap = `(Earlier in this chat, with another AI:\n${last})\n\n`;
  }
  const pick = p.model === AI.AUTO ? AI.pickAuto(p.provider, q) : { model: p.model, effort: AI.modelInfo(p.model)?.effort };
  if (!pick.model) { C.error = 'Choose a model first: tap the 🧠 button at the top, then type the model name.'; ctx.render(); return; }
  C.provider = p.provider;
  const price = p.provider === 'other' ? AI.otherPrice(ctx.state) : null;
  C.messages.push({ who: 'you', text: label || q });
  if (!C.title) C.title = (label || q).slice(0, 60);
  C.busy = true;
  C.error = '';
  C.draft = '';
  ctx.render();
  scrollChat();
  try {
    const rateOf = (cur) => ctx.suggestedRate?.(cur) || null;
    const r = await AI.runTurn({ state: ctx.state, today: today(), provider: p.provider, model: pick.model, effort: pick.effort, history: C.history, text: recap + note + q, send: (body) => send(p.provider, pick.model, body), rateOf, price });
    C.history = r.history;
    C.pendingNote = '';
    const used = { ms: r.ms, usage: r.usage, cost: r.cost, exact: !!r.exact, priced: !!price, model: r.model, auto: p.model === AI.AUTO ? pick.why : '' };
    C.messages.push({ who: 'coach', text: r.text || '(no answer)', used });
    AI.recordSpend(ctx.state.meta, today().slice(0, 7), r.model, r.cost);
    C.cost = (C.cost || 0) + (r.cost || 0);
    ctx.persist({ quiet: true });
    C.proposals.push(...r.proposals);
    for (const x of r.questions) if (!C.asked.some((a) => a.id === x.id)) C.asked.push(x);
  } catch (e) {
    C.error = String(e?.message || e);
    C.messages.pop();
    if (!C.messages.length) C.title = '';
    C.draft = q;
  }
  C.busy = false;
  keep();
  ctx.render();
  scrollChat();
}
const scrollChat = () => setTimeout(() => { const el = document.getElementById('coach-log'); if (el) el.scrollTop = el.scrollHeight; }, 0);

// ---------- Drawing ----------

// Light formatting for the coach's text: **bold**, lists, paragraphs. Escaped first.
export function mdLite(text) {
  const lines = esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').split('\n');
  let out = '';
  let list = false;
  for (const l of lines) {
    const m = l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (m) { if (!list) { out += '<ul>'; list = true; } out += `<li>${m[1]}</li>`; continue; }
    if (list) { out += '</ul>'; list = false; }
    if (l.trim()) out += `<p>${l}</p>`;
  }
  return out + (list ? '</ul>' : '');
}

const fm = (c, cur) => formatMoney(c, cur || ctx.state.settings.currency);
const txLine = (t) => `${esc(t.note || M.category(ctx.state, t.category)?.name || '')} · ${esc(fm(t.amount, t.currency))} · ${esc(dayLabel(t.date))}`;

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
    <p class="coach-q-text">${esc(q.text)}</p>
    ${recs.map((t) => `<p class="muted small coach-q-rec">${txLine(t)}</p>`).join('')}
    <div class="btns">${answers.map((a) => `<button type="button" class="btn sm${a.id === answers[0].id ? ' primary' : ''}" data-act="coach-answer" data-q="${esc(q.id)}" data-a="${a.id}">${esc(a.label)}</button>`).join('')}
      ${ready ? `<button type="button" class="linkish coach-explain" data-act="coach-explain" data-q="${esc(q.id)}">Tell the coach…</button>` : ''}</div>
  </li>`;
}

function proposalHTML(p) {
  return `<li class="coach-p" data-testid="coach-proposal">
    <b>${esc(p.title)}</b>
    ${p.lines.map((l) => `<p class="small coach-p-line">${esc(l)}</p>`).join('')}
    ${p.reason ? `<p class="muted small">Why: ${esc(p.reason)}</p>` : ''}
    <div class="btns"><button type="button" class="btn sm primary" data-act="coach-accept" data-id="${esc(p.id)}" data-testid="coach-accept">Accept</button><button type="button" class="btn sm" data-act="coach-reject" data-id="${esc(p.id)}">Reject</button></div>
  </li>`;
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
    ? 'Chooses the right model for each message: <b>Fable 5.2</b> for a big plan or a deep review, <b>Opus 5.5</b> for reviews, leaks and mistakes, <b>Sonnet 5.5</b> for quick questions, <b>Haiku 5.5</b> for small changes. It also sets how hard it thinks. Under each answer you see which one it used.'
    : tab === 'openrouter'
      ? 'Chooses for each message: <b>GPT-5</b> for plans and reviews, <b>GPT-5 mini</b> for quick questions, <b>DeepSeek V3.1</b> for small changes. Under each answer you see which one it used and the exact cost OpenRouter charged.'
      : big.length ? `Chooses for each message: <b>${esc(big[0].name)}</b> for plans and reviews, <b>${esc(big.at(-1).name)}</b> for quick questions and small changes.` : '';
  const typed = tab === 'gemini' || tab === 'openrouter';
  const custom = typed && p.provider === tab && !list.some((m) => m.id === p.model) && p.model !== AI.AUTO ? p.model : '';
  const which = tab === 'openrouter'
    ? 'OpenRouter is one key for many AI companies (OpenAI, xAI, DeepSeek, Google, Mistral, Anthropic and more). Start with <b>Auto</b>, or type any model from openrouter.ai/models that can use tools. The cost under each answer is exact: OpenRouter sends it with the answer. The prices on these cards are approximate. For Claude models, the Claude tab (your own Anthropic key) is cheaper than going through OpenRouter.'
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
    ${typed ? `<label class="field" style="margin-top:10px"><span>Another ${tab === 'gemini' ? 'Gemini' : 'OpenRouter'} model (type its name)</span><input type="text" id="coach-custom-model" value="${esc(custom)}" placeholder="${tab === 'gemini' ? 'e.g. gemini-3-pro' : 'e.g. mistralai/mistral-large'}" spellcheck="false" data-testid="coach-custom-model"></label><div class="btns"><button type="button" class="btn sm" data-act="coach-pick-custom" data-testid="coach-pick-custom">Use this model</button></div>` : ''}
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
    ? `${saved}<label class="field"><span>Address (the service's API, ending in /v1)</span><input type="url" id="coach-other-url" placeholder="https://api.openai.com/v1  ·  http://localhost:11434/v1 for Ollama" spellcheck="false" data-testid="coach-other-url"></label>
       <label class="field"><span>API key${isDesktop() ? ' (leave empty for a model on this PC)' : ''}</span><input type="password" id="coach-other-key" autocomplete="off" placeholder="sk-…" data-testid="coach-other-key"></label>
       <div class="btns"><button type="button" class="btn sm" data-act="coach-save-other" data-testid="coach-save-other">Save address and key</button></div>`
    : '<p class="muted small">Sign in to your server first (Settings → Data & backups), then type the address and key here. A model on your PC can\'t be reached from the web.</p>';
  return `<p class="small" style="margin-top:4px">Any service that speaks OpenAI's chat format: <b>OpenAI</b> itself, <b>Groq</b>, <b>Mistral</b>, <b>DeepSeek</b>, <b>xAI</b>, <b>Together</b>… or a model running on this computer with <b>Ollama</b> or <b>LM Studio</b> (free, private, nothing leaves the PC). The model must be able to use tools (function calling), or the coach can't look at your records.</p>
    ${where_}
    <label class="field" style="margin-top:10px"><span>Model name (as the service writes it)</span><input type="text" id="coach-custom-model" value="${esc(model)}" placeholder="e.g. gpt-5, llama-3.3-70b-versatile, qwen3:14b" spellcheck="false" data-testid="coach-custom-model"></label>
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

export function setupCard(opt = {}) {
  const p = prefs();
  if (opt.first) return connectCard(p);
  const prov = AI.PROVIDERS[p.provider];
  const r = route(p.provider);
  const where = ctx.DEMO ? '👀 Preview: example answers, no key needed' : r === 'desktop' ? '🔒 Key saved on this computer (encrypted)' : r === 'server' ? '☁️ Key saved on your server' : '⚠️ No key yet';
  const fromVercel = !isDesktop() && C.server?.vercel?.[p.provider];
  const keyRow = p.provider === 'other'
    ? `<p class="muted small">${savedHere('other') ? `🔒 Address saved ${where()}: <b>${esc((isDesktop() ? C.keys?.otherHost : C.server?.otherHost) || '')}</b>. ` : ''}Set the address, key and model in <b>Choose model… → Other</b>.</p>`
    : !isDesktop() && !signedIn()
    ? '<p class="muted small">Sign in to your server first (Settings → Data & backups); then paste your key here.</p>'
    : `<label class="field"><span>${esc(prov.label)} (${esc(prov.by)}) API key ${savedHere(p.provider) ? '(saved: type a new one to replace it)' : ''}</span><input type="password" id="coach-key" autocomplete="off" placeholder="${{ claude: 'sk-ant-…', gemini: 'AIza…', openrouter: 'sk-or-…' }[p.provider]}" data-testid="coach-key"></label>
       <div class="btns"><button type="button" class="btn primary sm" data-act="coach-save-key" data-testid="coach-save-key">Save key</button>${savedHere(p.provider) ? '<button type="button" class="btn sm" data-act="coach-forget-key">Remove key</button>' : ''}</div>
       <p class="muted small">${isDesktop() ? 'Encrypted on this computer.' : 'Kept sealed on your own server, for this app on every device. It is never shown again or sent to the page.'}${fromVercel ? ' A key in your Vercel settings is used first.' : ''}</p>`;
  return `<section class="card" data-testid="coach-setup"><h2>AI coach</h2>
    <p class="muted small" style="margin-top:0">A strict personal-finance tutor that sees your records and pushes you to grow rich. It can <b>look</b> at everything but <b>changes nothing</b> by itself: every change it suggests waits for your Accept. Your questions and the records it needs are sent to ${esc(prov.label)}; the key never is in the page.</p>
    <label class="motion-setting"><span><b>Turn the coach on</b><small>Adds "AI coach" to the sidebar and a weekly round of questions about your records.</small></span><input type="checkbox" data-coach="on" ${p.on ? 'checked' : ''} aria-label="Turn the AI coach on" data-testid="coach-on"></label>
    <div class="coach-now"><span>AI: <b>${esc(prov.label)} · ${esc(AI.modelName(p.model).replace(/^Claude /, ''))}</b></span><button type="button" class="btn sm" data-act="coach-models" data-testid="coach-models">Choose model…</button></div>
    <p class="small" data-testid="coach-where">${where}</p>
    ${keyRow}
    <p class="muted small">Get a key: ${esc(prov.keyHint)}.</p>
    ${spendTable()}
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
    ? `<div class="coach-keyrow"><input type="password" id="coach-key" autocomplete="off" placeholder="${{ claude: 'sk-ant-…', gemini: 'AIza…', openrouter: 'sk-or-…' }[p.provider]}" aria-label="${esc(prov.label)} API key" data-testid="coach-key"><button type="button" class="btn primary" data-act="coach-save-key" data-testid="coach-save-key">Save key</button></div>`
    : '';
  return `<section class="card coach-connect" data-testid="coach-setup">
    <p class="coach-eyebrow">One-time setup</p>
    <h2>Connect your AI coach</h2>
    <p class="muted">A strict money tutor that reads your records and tells you the truth about your money. It can look at everything but changes nothing by itself: every fix waits for your Accept.</p>
    <div class="coach-now"><span>AI: <b>${esc(prov.label)}</b> <span class="muted">(${esc(prov.by)})</span></span><button type="button" class="btn sm" data-act="coach-models" data-testid="coach-models">Choose AI…</button></div>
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
    <span class="coach-start-b"><b>${esc(x.title)}${x.guided ? ' <span class="coach-guided">Guided</span>' : ''}</b><span>${esc(x.sub)}</span></span>
  </button>`;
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

function welcomeHTML(ready, qs) {
  const p = prefs();
  const connect = ready ? '' : `<div class="coach-connectbar" data-testid="coach-connectbar"><span class="coach-connect-ic" aria-hidden="true">🔑</span>
      <div><b>Connect your AI to get answers</b><p>One-time: paste your ${esc(AI.PROVIDERS[p.provider].label)} key here in the app. You can type now; it asks when you send.</p></div>
      <button type="button" class="btn primary sm" data-act="coach-settings" data-testid="coach-connect">Set up ›</button></div>`;
  return `<div class="coach-welcome">
    <div class="coach-spark" aria-hidden="true">✦</div>
    <h2>${greeting()}. What shall we work on?</h2>
    ${connect}
    ${attentionHTML()}
    ${qs.length ? `<div class="coach-sec">${questionsHTML(qs, ready)}</div>` : ''}
    <div class="coach-sec"><h3 class="coach-sec-h">Start with</h3>
      <div class="coach-starts">${STARTS.map(startCard).join('')}</div></div>
  </div>`;
}

function questionsHTML(qs, ready) {
  if (!qs.length) return `<div class="coach-qcard" data-testid="coach-questions"><h3 class="coach-sec-h">Questions about your records</h3><p class="muted small" style="margin:0">Nothing to ask right now. Your records look clean ✓</p></div>`;
  const shown = C.allQs ? qs : qs.slice(0, Q_SHOWN);
  const more = qs.length - shown.length;
  return `<div class="coach-qcard" data-testid="coach-questions">
    <h3 class="coach-sec-h">Questions about your records <span class="coach-count">${qs.length}</span></h3>
    <ul class="coach-list">${shown.map((q) => questionHTML(q, ready)).join('')}</ul>
    <div class="coach-qfoot">${more > 0 ? `<button type="button" class="btn sm" data-act="coach-all-qs">Show ${more} more</button>` : qs.length > Q_SHOWN ? '<button type="button" class="btn sm" data-act="coach-all-qs">Show fewer</button>' : '<span></span>'}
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

function chatListHTML() {
  saveActive();
  const groups = {};
  for (const c of C.chats) (groups[dayGroup(c.at || today())] ||= []).push(c);
  const items = ['Today', 'Yesterday', 'Earlier'].filter((g) => groups[g]).map((g) => `<p class="coach-group">${g}</p>${groups[g].map((c) => `<div class="coach-item${c.id === C.active ? ' on' : ''}">
      <button type="button" class="coach-item-b" data-act="coach-open-chat" data-id="${esc(c.id)}"><b>${esc(c.title || 'Chat')}</b><span>${c.cost ? (c.cost < 0.01 ? '< $0.01' : esc(AI.usd(c.cost))) : `${(c.messages || []).filter((m) => m.who === 'you').length} question${(c.messages || []).filter((m) => m.who === 'you').length === 1 ? '' : 's'}`}</span></button>
      <button type="button" class="coach-item-x" data-act="coach-del-chat" data-id="${esc(c.id)}" aria-label="Delete this chat" title="Delete">✕</button></div>`).join('')}`).join('');
  const m = AI.spendIn(ctx.state, today().slice(0, 7));
  return `<aside class="coach-chats${C.showList ? ' open' : ''}" aria-label="Your chats">
    <button type="button" class="btn primary coach-new" data-act="coach-new" data-testid="coach-new">＋ New chat</button>
    <div class="coach-items">${items || (C.active || C.messages.length ? '' : '<p class="coach-group">Today</p><div class="coach-item on"><span class="coach-item-b"><b>New chat</b><span>Ask anything</span></span></div>')}</div>
    <div class="coach-spendbox"><p class="coach-group" style="margin:0 0 4px">${esc(AI.PROVIDERS[prefs().provider].label)}</p>
      <p class="small" style="margin:0">This month: <b>${esc(AI.usd(m.usd))}</b> · ${m.n} question${m.n === 1 ? '' : 's'}</p></div>
    <button type="button" class="btn sm coach-settings-btn" data-act="coach-settings" data-testid="coach-settings">⚙ Settings</button>
  </aside>`;
}

function view() {
  init();
  load();
  if (ctx.state._sealed) return '<header class="top"><div><h1>AI coach</h1></div></header><section class="card"><p>Unlock your data first.</p></section>';
  const p = prefs();
  const ready = ctx.DEMO || !!route(p.provider);
  const qs = questionsNow();
  const inChat = C.messages.length > 0 || C.busy;
  const modelBtn = `<button type="button" class="btn sm coach-model-btn" data-act="coach-models" data-testid="coach-model-btn">${esc(AI.PROVIDERS[p.provider].label)} · ${esc(AI.modelName(p.model).replace(/^Claude /, ''))} ▾</button>`;
  const qsBtn = inChat && qs.length ? `<button type="button" class="btn sm${C.showQs ? ' on' : ''}" data-act="coach-qs" data-testid="coach-qs-btn">🔍 ${qs.length} to check</button>` : '';
  const proposals = C.proposals.length ? `<div class="coach-pblock" data-testid="coach-proposals"><h3 class="coach-sec-h">Waiting for your OK <span class="coach-count">${C.proposals.length}</span></h3>
      <ul class="coach-list">${C.proposals.map(proposalHTML).join('')}</ul>
      ${C.proposals.length > 1 ? '<div class="btns"><button type="button" class="btn sm" data-act="coach-accept-all">Accept all</button><button type="button" class="btn sm" data-act="coach-reject-all">Reject all</button></div>' : ''}</div>` : '';
  const log = inChat
    ? `${C.showQs && qs.length ? `<div class="coach-sec">${questionsHTML(qs, ready)}</div>` : ''}${C.messages.map((m) => `<div class="coach-msg ${m.who}">${m.who === 'coach' ? mdLite(m.text) : `<p>${esc(m.text)}</p>`}</div>${m.used ? usedLine(m.used) : ''}`).join('')}${C.busy ? '<div class="coach-msg coach thinking"><span class="coach-typing"><i></i><i></i><i></i></span></div>' : ''}${proposals}`
    : welcomeHTML(ready, qs) + proposals;
  return `<div class="coach-app">
    ${chatListHTML()}
    <section class="coach-main" data-testid="coach-chat">
      <header class="coach-bar">
        <button type="button" class="icon-btn coach-list-btn" data-act="coach-list" aria-label="Your chats">☰</button>
        <h1 class="coach-title">${esc(C.title || 'New chat')}</h1>
        <div class="coach-bar-r">${qsBtn}${modelBtn}<button type="button" class="icon-btn" data-act="coach-new" aria-label="New chat" title="New chat">＋</button></div>
      </header>
      <div class="coach-log" id="coach-log" aria-live="polite"><div class="coach-inner">${log}</div></div>
      <div class="coach-compose">
        ${C.error ? `<p class="coach-err" role="alert" data-testid="coach-error">${esc(C.error)}</p>` : ''}
        <form class="coach-form" data-coach-form>
          <textarea id="coach-input" rows="1" placeholder="${inChat ? 'Reply to your coach…' : 'Ask about your money, or tell me what to change…'}" data-testid="coach-input" ${C.busy ? 'disabled' : ''}>${esc(C.draft)}</textarea>
          <button type="submit" class="btn primary coach-send" ${C.busy ? 'disabled' : ''} data-testid="coach-send" aria-label="Send">➤</button>
        </form>
        <p class="coach-foot">${ctx.DEMO ? 'Preview: example answers · ' : ''}It changes nothing until you tap Accept · Enter to send, Shift+Enter for a new line</p>
      </div>
    </section>
  </div>`;
}

// The settings (key, model, weekly questions) in a sheet, so the chat stays the page.
function openSetup() {
  const ready = ctx.DEMO || !!route(prefs().provider);
  ctx.openSheet(`<h3>AI coach <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    ${ready ? setupCard() : setupCard({ first: true })}`, (sheet) => {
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
    return r.text;
  } catch (e) {
    C.proposals = C.proposals.filter((x) => x.id !== p.id);
    ctx.toast(String(e?.message || e));
    return '';
  }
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
  const drop = () => { C.asked = C.asked.filter((x) => x.id !== qid); keep(); };
  if (a === 'ok') { AI.markAnswered(ctx.state, q.txIds); drop(); ctx.commit(); ctx.toast('Got it: marked as right', 'Undo', ctx.undo); tellModel(`(Owner confirmed record ${id} is right.)`); }
  else if (a === 'edit') { drop(); ctx.openTxSheet(t); }
  else if (a === 'delete') confirmDelete(t, () => { M.removeTx(ctx.state, t.id); drop(); ctx.commit(); ctx.toast('Record deleted', 'Undo', ctx.undo); tellModel(`(Owner deleted record ${id}: it was not real.)`); });
  else if (a === 'dupe-keep') { const b = ctx.state.tx.find((x) => x.id === id2); if (b) confirmDelete(b, () => { M.removeTx(ctx.state, b.id); AI.markAnswered(ctx.state, [id]); drop(); ctx.commit(); ctx.toast('Copy deleted', 'Undo', ctx.undo); }); }
  else if (a === 'notdupe') { markNotDuplicate(ctx.state, q.txIds); AI.markAnswered(ctx.state, q.txIds); drop(); ctx.commit(); ctx.toast('Both kept', 'Undo', ctx.undo); }
  else if (a === 'bill') { AI.applyProposal(ctx.state, { name: 'propose_monthly_bill', id }); drop(); ctx.commit(); ctx.toast('Monthly bill added (see Plan)', 'Undo', ctx.undo); }
}

export function onClick(act, el) {
  if (!act.startsWith('coach-')) return false;
  if (act === 'coach-open') { location.hash = '#coach'; return true; }
  if (act === 'coach-starter') { if (C.messages.length && !el.closest('.coach-msg')) newChat(); ask(el.dataset.text, el.dataset.label || ''); return true; }
  if (act === 'coach-new') { newChat(); ctx.render(); setTimeout(() => document.getElementById('coach-input')?.focus(), 0); return true; }
  if (act === 'coach-open-chat') { openChat(el.dataset.id); ctx.render(); scrollChat(); return true; }
  if (act === 'coach-del-chat') { deleteChat(el.dataset.id); ctx.render(); ctx.toast('Chat deleted'); return true; }
  if (act === 'coach-settings') { openSetup(); return true; }
  if (act === 'coach-qs') { C.showQs = !C.showQs; ctx.render(); if (C.showQs) setTimeout(() => { const l = document.getElementById('coach-log'); if (l) l.scrollTop = 0; }, 0); return true; }
  if (act === 'coach-list') { C.showList = !C.showList; ctx.render(); return true; }
  if (act === 'coach-models') { openModels(); return true; }
  if (act === 'coach-prov') { openModels(el.dataset.prov); return true; }
  if (act === 'coach-pick' || act === 'coach-pick-custom') {
    const provider = sheetTab || prefs().provider;
    const typed = (document.getElementById('coach-custom-model')?.value || '').trim();
    // Model names on other services can have capitals (Qwen/Qwen2.5-72B-Instruct).
    const model = act === 'coach-pick' ? el.dataset.model : provider === 'other' ? typed : typed.toLowerCase();
    if (act === 'coach-pick-custom' && !AI.customOk(provider, model)) { ctx.toast({ gemini: 'A Gemini model name looks like gemini-2.5-pro', openrouter: 'An OpenRouter model looks like company/model, e.g. openai/gpt-5' }[provider] || 'Type the model name as the service writes it, e.g. gpt-5'); return true; }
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
    if (!p) return true;
    const text = applyOne(p);
    keep();
    ctx.commit();
    if (text) { ctx.toast(text, 'Undo', ctx.undo); tellModel(`(Owner accepted: ${p.title}.)`); }
    return true;
  }
  if (act === 'coach-accept-all') {
    if (C.proposals.length > 3) ctx.backupNow?.();
    const all = [...C.proposals];
    const done = all.map(applyOne).filter(Boolean).length;
    keep();
    ctx.commit();
    if (done) { ctx.toast(`${done} change${done === 1 ? '' : 's'} applied`, 'Undo', ctx.undo); tellModel(`(Owner accepted all ${done} proposals.)`); }
    return true;
  }
  if (act === 'coach-reject' || act === 'coach-reject-all') {
    const gone = act === 'coach-reject' ? C.proposals.filter((x) => x.id === el.dataset.id) : C.proposals;
    C.proposals = act === 'coach-reject' ? C.proposals.filter((x) => x.id !== el.dataset.id) : [];
    tellModel(`(Owner rejected: ${gone.map((x) => x.title).join('; ')}.)`);
    keep();
    ctx.render();
    return true;
  }
  if (act === 'coach-answer') { answer(el.dataset.q, el.dataset.a); return true; }
  if (act === 'coach-explain') {
    const q = questionsNow().find((x) => x.id === el.dataset.q);
    if (!q) return true;
    C.draft = `About record ${q.txIds.join(' and ')} (${q.text}): `;
    ctx.render();
    setTimeout(() => { const i = document.getElementById('coach-input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0);
    return true;
  }
  if (act === 'coach-all-qs') { C.allQs = !C.allQs; ctx.render(); return true; }
  if (act === 'coach-round-done') { setPrefs({ lastRoundAt: today() }); ctx.render(); ctx.toast('See you next week'); return true; }
  if (act === 'coach-clear') { clearChat(); ctx.render(); return true; }
  if (act === 'coach-save-key') {
    const v = (document.getElementById('coach-key')?.value || '').trim();
    if (!v) { ctx.toast('Paste your key first'); return true; }
    storeKey(prefs().provider, v).then(() => { ctx.toast(`Key saved ${where()}`); if (el.closest('.sheet')) ctx.closeSheet(); ctx.render(); }).catch((e) => ctx.toast(cleanErr(e)));
    return true;
  }
  if (act === 'coach-save-other') {
    const url = document.getElementById('coach-other-url')?.value || '';
    const key = document.getElementById('coach-other-key')?.value || '';
    storeKey('other', key, url).then(() => { ctx.toast(`Saved ${where()}`); openModels('other'); ctx.render(); }).catch((e) => ctx.toast(cleanErr(e)));
    return true;
  }
  if (act === 'coach-forget-other') { storeKey('other', '', '').then(() => { ctx.toast(`Removed ${where()}`); openModels('other'); ctx.render(); }).catch((e) => ctx.toast(cleanErr(e))); return true; }
  if (act === 'coach-forget-key') { storeKey(prefs().provider, '').then(() => { ctx.toast(`Key removed ${where()}`); if (el.closest('.sheet')) ctx.closeSheet(); ctx.render(); }).catch((e) => ctx.toast(cleanErr(e))); return true; }
  return false;
}

export function onChange(el) {
  const k = el?.dataset?.coach;
  if (!k) return false;
  if (k === 'on') { setPrefs({ on: el.checked }); paintNav(); ctx.toast(el.checked ? 'AI coach is on: find it in the sidebar' : 'AI coach is off'); }
  ctx.render();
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
  const due = on ? AI.roundDue(ctx.state, today()) : 0;
  if (b) { b.textContent = due ? String(due) : ''; b.className = `nb${due ? ' on gold' : ''}`; }
}

let started = false;
export function init() {
  if (started || typeof document === 'undefined') return;
  started = true;
  refreshKeys();
  document.addEventListener('submit', (e) => {
    if (!e.target.closest?.('[data-coach-form]')) return;
    e.preventDefault();
    ask(document.getElementById('coach-input')?.value || '');
  });
  document.addEventListener('keydown', (e) => {
    if (e.target?.id !== 'coach-input' || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    e.target.closest('form')?.requestSubmit();
  });
  document.addEventListener('input', (e) => { if (e.target?.id === 'coach-input') C.draft = e.target.value; });
}

export default { view, onClick, onChange };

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
import { todayISO, dayLabel } from '../dates.js';
import { formatMoney } from '../money.js';
import { isEncrypted } from '../store.js';
import { cloudEngine } from '../standalone.js';

const KEEP = 'fh-ai-chat';
const C = { history: [], messages: [], proposals: [], asked: [], busy: false, error: '', draft: '', keys: null, server: null, loaded: false, provider: '' };

const isDesktop = () => typeof window !== 'undefined' && !!window.desktop?.ai;
const prefs = () => AI.aiPrefs(ctx.state);
const today = () => todayISO();

function load() {
  if (C.loaded) return;
  C.loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEEP) || 'null');
    if (raw) Object.assign(C, { history: raw.provider === prefs().provider ? raw.history || [] : [], messages: raw.messages || [], proposals: raw.proposals || [], asked: raw.asked || [], provider: raw.provider === prefs().provider ? raw.provider : '' });
  } catch { /* nothing kept */ }
}
function keep() {
  if (ctx.DEMO || isEncrypted()) return;
  try { localStorage.setItem(KEEP, JSON.stringify({ provider: prefs().provider, history: C.history.slice(-60), messages: C.messages.slice(-80), proposals: C.proposals, asked: C.asked })); } catch { /* full or private */ }
}
function clearChat() {
  Object.assign(C, { history: [], messages: [], proposals: [], asked: [], error: '' });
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

async function ask(text) {
  const q = String(text || '').trim();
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
  C.messages.push({ who: 'you', text: q });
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
    ctx.persist({ quiet: true });
    C.proposals.push(...r.proposals);
    for (const x of r.questions) if (!C.asked.some((a) => a.id === x.id)) C.asked.push(x);
  } catch (e) {
    C.error = String(e?.message || e);
    C.messages.pop();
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
  const saved = C.keys?.other ? `<p class="small">🔒 Saved on this computer: <b>${esc(C.keys.otherHost || 'your address')}</b>${C.keys?.other ? ' · <button type="button" class="linkish" data-act="coach-forget-other">Remove</button>' : ''}</p>` : '';
  const where = isDesktop()
    ? `${saved}<label class="field"><span>Address (the service's API, ending in /v1)</span><input type="url" id="coach-other-url" placeholder="https://api.openai.com/v1  ·  http://localhost:11434/v1 for Ollama" spellcheck="false" data-testid="coach-other-url"></label>
       <label class="field"><span>API key (leave empty for a model on this PC)</span><input type="password" id="coach-other-key" autocomplete="off" placeholder="sk-…" data-testid="coach-other-key"></label>
       <div class="btns"><button type="button" class="btn sm" data-act="coach-save-other" data-testid="coach-save-other">Save address and key</button></div>`
    : `<p class="muted small">On the web and phone the coach uses your own server: add <code>OTHER_AI_URL</code> (the address, e.g. https://api.openai.com/v1) and <code>OTHER_AI_KEY</code> in Vercel → Settings → Environment Variables, then redeploy. ${C.server?.other ? '✓ Your server has it.' : ''} A model on your PC can't be reached from the web.</p>`;
  return `<p class="small" style="margin-top:4px">Any service that speaks OpenAI's chat format: <b>OpenAI</b> itself, <b>Groq</b>, <b>Mistral</b>, <b>DeepSeek</b>, <b>xAI</b>, <b>Together</b>… or a model running on this computer with <b>Ollama</b> or <b>LM Studio</b> (free, private, nothing leaves the PC). The model must be able to use tools (function calling), or the coach can't look at your records.</p>
    ${where}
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
  const where = ctx.DEMO ? '👀 Preview: example answers, no key needed' : r === 'desktop' ? '🔒 Key saved on this computer (encrypted)' : r === 'server' ? '☁️ Using the key on your server' : '⚠️ No key yet';
  const keyRow = p.provider === 'other'
    ? `<p class="muted small">${isDesktop() ? (C.keys?.other ? `🔒 Address saved: <b>${esc(C.keys.otherHost)}</b>. ` : '') + 'Set the address, key and model in <b>Choose model… → Other</b>.' : 'On the web and phone: add <code>OTHER_AI_URL</code> and <code>OTHER_AI_KEY</code> in Vercel → Settings → Environment Variables, then redeploy. Pick the model in <b>Choose model… → Other</b>.'}</p>`
    : isDesktop()
    ? `<label class="field"><span>${esc(prov.label)} (${esc(prov.by)}) API key ${C.keys?.[p.provider] ? '(saved: type a new one to replace it)' : ''}</span><input type="password" id="coach-key" autocomplete="off" placeholder="${{ claude: 'sk-ant-…', gemini: 'AIza…', openrouter: 'sk-or-…' }[p.provider]}" data-testid="coach-key"></label>
       <div class="btns"><button type="button" class="btn primary sm" data-act="coach-save-key" data-testid="coach-save-key">Save key</button>${C.keys?.[p.provider] ? '<button type="button" class="btn sm" data-act="coach-forget-key">Remove key</button>' : ''}</div>`
    : `<p class="muted small">On the web and phone the coach uses your own server. Add <code>${AI.KEY_ENV[p.provider]}</code> in Vercel → Settings → Environment Variables, then redeploy. ${cloudEngine?.()?.config?.signedIn ? '' : 'Sign in to your server first (Settings → Data & backups).'}</p>`;
  return `<section class="card" data-testid="coach-setup"><h2>AI coach</h2>
    <p class="muted small" style="margin-top:0">A strict personal-finance tutor that sees your records and pushes you to grow rich. It can <b>look</b> at everything but <b>changes nothing</b> by itself: every change it suggests waits for your Accept. Your questions and the records it needs are sent to ${esc(prov.label)}; the key never is in the page.</p>
    <label class="motion-setting"><span><b>Turn the coach on</b><small>Adds "AI coach" to the sidebar and a weekly round of questions about your records.</small></span><input type="checkbox" data-coach="on" ${p.on ? 'checked' : ''} aria-label="Turn the AI coach on" data-testid="coach-on"></label>
    <div class="coach-now"><span>AI: <b>${esc(prov.label)} · ${esc(AI.modelName(p.model).replace(/^Claude /, ''))}</b></span><button type="button" class="btn sm" data-act="coach-models" data-testid="coach-models">Choose model…</button></div>
    <p class="small" data-testid="coach-where">${where}</p>
    ${keyRow}
    <p class="muted small">Get a key: ${esc(prov.keyHint)}.</p>
    ${spendTable()}
    ${C.messages.length ? '<div class="btns"><button type="button" class="btn sm" data-act="coach-clear">Clear the chat on this device</button></div>' : ''}
  </section>`;
}

// The coach page before a key exists: one clear card with numbered steps.
function connectCard(p) {
  const prov = AI.PROVIDERS[p.provider];
  const signedIn = !!cloudEngine?.()?.config?.signedIn;
  const env = p.provider === 'other' ? 'OTHER_AI_URL</code> and <code>OTHER_AI_KEY' : AI.KEY_ENV[p.provider];
  const steps = isDesktop()
    ? (p.provider === 'other'
      ? ['Tap <b>Choose AI</b> → <b>Other</b>.', 'Type the address, the key (if it needs one) and the model name.', 'Save. The chat opens here.']
      : [`Get a ${esc(prov.label)} API key: ${esc(prov.keyHint)}.`, 'Paste it below and tap <b>Save key</b>. It is encrypted on this computer and never sent anywhere else.', 'Ask your first question.'])
    : [
      ...(signedIn ? [] : ['Sign in to your server: Settings → Data & backups.']),
      p.provider === 'other' ? 'Have the address and key of an OpenAI-style service ready.' : `Get a ${esc(prov.label)} API key: ${esc(prov.keyHint)}.`,
      `Open <b>Vercel → finance → Settings → Environment Variables</b>, add <code>${env}</code>, save, then <b>Redeploy</b>.`,
      'Come back and reload this page. The key stays on your server, never in the page.',
    ];
  const keyField = isDesktop() && p.provider !== 'other'
    ? `<div class="coach-keyrow"><input type="password" id="coach-key" autocomplete="off" placeholder="${{ claude: 'sk-ant-…', gemini: 'AIza…', openrouter: 'sk-or-…' }[p.provider]}" aria-label="${esc(prov.label)} API key" data-testid="coach-key"><button type="button" class="btn primary" data-act="coach-save-key" data-testid="coach-save-key">Save key</button></div>`
    : '';
  return `<section class="card coach-connect" data-testid="coach-setup">
    <p class="coach-eyebrow">One-time setup</p>
    <h2>Connect your AI coach</h2>
    <p class="muted">A strict money tutor that reads your records and tells you the truth about your money. It can look at everything but changes nothing by itself: every fix waits for your Accept.</p>
    <div class="coach-now"><span>AI: <b>${esc(prov.label)}</b> <span class="muted">(${esc(prov.by)})</span></span><button type="button" class="btn sm" data-act="coach-models" data-testid="coach-models">Choose AI…</button></div>
    <ol class="coach-steps">${steps.map((x) => `<li>${x}</li>`).join('')}</ol>
    ${keyField}
    ${isDesktop() ? '' : '<p class="muted small">Easier: in the desktop app you just paste the key in this card.</p>'}
    ${p.on ? '' : `<label class="motion-setting"><span><b>Weekly questions about your records</b><small>A badge in the sidebar when the coach has new questions.</small></span><input type="checkbox" data-coach="on" aria-label="Turn the AI coach on" data-testid="coach-on"></label>`}
  </section>`;
}

export const settingsCard = () => { init(); return setupCard(); };

// How many questions show before "Show all": a long wall of buttons is hard to face.
const Q_SHOWN = 3;

function welcomeHTML() {
  const cards = AI.STARTERS.map((s) => `<button type="button" class="coach-start" data-act="coach-starter" data-text="${esc(s)}">${esc(s)}</button>`).join('');
  return `<div class="coach-welcome">
    <h2>What do you want to know?</h2>
    <p class="muted">It answers from your real records, teaches one thing at a time and proposes fixes you accept or reject.</p>
    <div class="coach-starts">${cards}</div>
  </div>`;
}

function questionsHTML(qs, ready) {
  if (!qs.length) return `<section class="card coach-qcard" data-testid="coach-questions"><h2>Questions about your records</h2><p class="muted small" style="margin:0">Nothing to ask right now. Your records look clean ✓</p></section>`;
  const shown = C.allQs ? qs : qs.slice(0, Q_SHOWN);
  const more = qs.length - shown.length;
  return `<section class="card coach-qcard" data-testid="coach-questions">
    <div class="coach-qhead"><h2>Questions about your records</h2><span class="coach-count">${qs.length}</span></div>
    <p class="muted small" style="margin-top:0">Accurate records make every number right. Answer what you can.</p>
    <ul class="coach-list">${shown.map((q) => questionHTML(q, ready)).join('')}</ul>
    <div class="coach-qfoot">${more > 0 ? `<button type="button" class="btn sm" data-act="coach-all-qs">Show ${more} more</button>` : qs.length > Q_SHOWN ? '<button type="button" class="btn sm" data-act="coach-all-qs">Show fewer</button>' : ''}
      <button type="button" class="linkish" data-act="coach-round-done">Done for this week</button></div>
  </section>`;
}

function view() {
  init();
  load();
  if (ctx.state._sealed) return '<header class="top"><div><h1>AI coach</h1></div></header><section class="card"><p>Unlock your data first.</p></section>';
  const p = prefs();
  const ready = ctx.DEMO || !!route(p.provider);
  const qs = questionsNow();
  const modelBtn = `<button type="button" class="btn coach-model-btn" data-act="coach-models" data-testid="coach-model-btn">${esc(AI.PROVIDERS[p.provider].label)} · ${esc(AI.modelName(p.model).replace(/^Claude /, ''))} ▾</button>`;
  const head = `<header class="top"><div><h1>AI coach</h1><div class="sub">It suggests, you decide · ${spendLine()}</div></div>${modelBtn}</header>`;
  const proposals = C.proposals.length ? `<section class="card coach-pcard" data-testid="coach-proposals"><div class="coach-qhead"><h2>Waiting for your OK</h2><span class="coach-count">${C.proposals.length}</span></div>
        <ul class="coach-list">${C.proposals.map(proposalHTML).join('')}</ul>
        ${C.proposals.length > 1 ? '<div class="btns"><button type="button" class="btn sm" data-act="coach-accept-all">Accept all</button><button type="button" class="btn sm" data-act="coach-reject-all">Reject all</button></div>' : ''}</section>` : '';
  // No key yet: the setup is the page (an empty chat box says nothing).
  if (!ready) {
    return `${head}<div class="coach-layout">
      <div class="coach-main">${setupCard({ first: true })}</div>
      <div class="coach-side">${proposals}${questionsHTML(qs, false)}</div>
    </div>`;
  }
  const log = C.messages.length
    ? C.messages.map((m) => `<div class="coach-msg ${m.who}">${m.who === 'coach' ? mdLite(m.text) : `<p>${esc(m.text)}</p>`}</div>${m.used ? usedLine(m.used) : ''}`).join('')
    : welcomeHTML();
  const chips = C.messages.length ? `<div class="coach-chips">${AI.STARTERS.slice(0, 3).map((s) => `<button type="button" class="chip" data-act="coach-starter" data-text="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : '';
  return `${head}<div class="coach-layout">
    <section class="card coach-chat${C.messages.length ? '' : ' empty'}" data-testid="coach-chat">
      <div class="coach-log" id="coach-log" aria-live="polite">${log}${C.busy ? '<div class="coach-msg coach thinking"><p>Thinking…</p></div>' : ''}</div>
      ${C.error ? `<p class="coach-err" role="alert" data-testid="coach-error">${esc(C.error)}</p>` : ''}
      ${chips}
      <form class="coach-form" data-coach-form>
        <textarea id="coach-input" rows="2" placeholder="Ask your coach… (Enter to send, Shift+Enter for a new line)" data-testid="coach-input" ${C.busy ? 'disabled' : ''}>${esc(C.draft)}</textarea>
        <button type="submit" class="btn primary" ${C.busy ? 'disabled' : ''} data-testid="coach-send">Send</button>
      </form>
      <p class="coach-foot muted small">${ctx.DEMO ? 'Preview: the answers are examples. ' : ''}It sees your records but changes nothing until you tap Accept.${C.messages.length ? ' · <button type="button" class="linkish" data-act="coach-clear">Clear the chat</button>' : ''}</p>
    </section>
    <div class="coach-side">${proposals}${questionsHTML(qs, true)}</div>
  </div>`;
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
  if (act === 'coach-starter') { ask(el.dataset.text); return true; }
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
    const v = document.getElementById('coach-key')?.value || '';
    window.desktop.ai.setKey(prefs().provider, v).then((k) => { C.keys = k; ctx.toast('Key saved, encrypted on this computer'); ctx.render(); }).catch((e) => ctx.toast(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')));
    return true;
  }
  if (act === 'coach-save-other') {
    const url = document.getElementById('coach-other-url')?.value || '';
    const key = document.getElementById('coach-other-key')?.value || '';
    window.desktop.ai.setOther(url, key).then((k) => { C.keys = k; ctx.toast('Saved, encrypted on this computer'); openModels('other'); ctx.render(); }).catch((e) => ctx.toast(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')));
    return true;
  }
  if (act === 'coach-forget-other') { window.desktop.ai.forget('other').then((k) => { C.keys = k; ctx.toast('Removed from this computer'); openModels('other'); ctx.render(); }); return true; }
  if (act === 'coach-forget-key') { window.desktop.ai.forget(prefs().provider).then((k) => { C.keys = k; ctx.toast('Key removed from this computer'); ctx.render(); }); return true; }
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

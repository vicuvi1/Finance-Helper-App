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
    if (raw && raw.provider === prefs().provider) Object.assign(C, { history: raw.history || [], messages: raw.messages || [], proposals: raw.proposals || [], asked: raw.asked || [], provider: raw.provider });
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
  if (ctx.DEMO) return demoReply(body);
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
  const afterTool = last?.content?.some?.((b) => b.type === 'tool_result');
  if (afterTool) return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Your food spending is **far above** what you earn room for. This week: cook at home 4 days and move 1 000 MDL to savings on payday, before you spend anything.\n\nI also found a record that looks like a typo: tap **Accept** if the fix is right.' }] };
  const t = [...ctx.state.tx].filter((x) => x.type === 'expense').sort((a, b) => b.amount - a.amount)[demoStep++ % 3];
  return { stop_reason: 'tool_use', content: [
    { type: 'text', text: 'Let me look at your month first.' },
    { type: 'tool_use', id: `demo-${demoStep}`, name: 'month_summary', input: { month: today().slice(0, 7) } },
    ...(t ? [{ type: 'tool_use', id: `demo-p${demoStep}`, name: 'propose_edit_record', input: { id: t.id, note: `${t.note || 'Payment'} (checked)`, reason: 'Example: a clearer note' } }] : []),
  ] };
}

// ---------- Asking ----------

async function ask(text) {
  const q = String(text || '').trim();
  // What you decided since the last answer (accepted, rejected, answered) goes along, so the coach knows.
  const note = C.pendingNote ? `${C.pendingNote}\n\n` : '';
  if (!q || C.busy || ctx.state._sealed) return;
  const p = prefs();
  if (C.provider && C.provider !== p.provider) clearChat();
  C.provider = p.provider;
  C.messages.push({ who: 'you', text: q });
  C.busy = true;
  C.error = '';
  C.draft = '';
  ctx.render();
  scrollChat();
  try {
    const rateOf = (cur) => ctx.suggestedRate?.(cur) || null;
    const r = await AI.runTurn({ state: ctx.state, today: today(), provider: p.provider, model: p.model, history: C.history, text: note + q, send: (body) => send(p.provider, p.model, body), rateOf });
    C.history = r.history;
    C.pendingNote = '';
    C.messages.push({ who: 'coach', text: r.text || '(no answer)' });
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

function questionHTML(q) {
  const recs = q.txIds.map((id) => ctx.state.tx.find((t) => t.id === id)).filter(Boolean);
  const answers = q.kind === 'ai' ? [{ id: 'ok', label: 'Yes, it\'s right' }, { id: 'edit', label: 'Fix it' }, { id: 'delete', label: 'Not real: delete' }] : AI.answersFor(q);
  return `<li class="coach-q" data-testid="coach-q">
    <p class="coach-q-text">${esc(q.text)}</p>
    ${recs.map((t) => `<p class="muted small coach-q-rec">${txLine(t)}</p>`).join('')}
    <div class="btns">${answers.map((a) => `<button type="button" class="btn sm${a.id === answers[0].id ? ' primary' : ''}" data-act="coach-answer" data-q="${esc(q.id)}" data-a="${a.id}">${esc(a.label)}</button>`).join('')}
      <button type="button" class="btn sm" data-act="coach-explain" data-q="${esc(q.id)}">Tell the coach…</button></div>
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

export function setupCard() {
  const p = prefs();
  const prov = AI.PROVIDERS[p.provider];
  const r = route(p.provider);
  const where = ctx.DEMO ? '👀 Preview: example answers, no key needed' : r === 'desktop' ? '🔒 Key saved on this computer (encrypted)' : r === 'server' ? '☁️ Using the key on your server' : '⚠️ No key yet';
  const keyRow = isDesktop()
    ? `<label class="field"><span>${esc(prov.label)} API key ${C.keys?.[p.provider] ? '(saved: type a new one to replace it)' : ''}</span><input type="password" id="coach-key" autocomplete="off" placeholder="${p.provider === 'claude' ? 'sk-ant-…' : 'AIza…'}" data-testid="coach-key"></label>
       <div class="btns"><button type="button" class="btn primary sm" data-act="coach-save-key" data-testid="coach-save-key">Save key</button>${C.keys?.[p.provider] ? '<button type="button" class="btn sm" data-act="coach-forget-key">Remove key</button>' : ''}</div>`
    : `<p class="muted small">On the web and phone the coach uses your own server. Add <code>${p.provider === 'claude' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY'}</code> in Vercel → Settings → Environment Variables, then redeploy. ${cloudEngine?.()?.config?.signedIn ? '' : 'Sign in to your server first (Settings → Data & backups).'}</p>`;
  return `<section class="card" data-testid="coach-setup"><h2>AI coach</h2>
    <p class="muted small" style="margin-top:0">A strict personal-finance tutor that sees your records and pushes you to grow rich. It can <b>look</b> at everything but <b>changes nothing</b> by itself: every change it suggests waits for your Accept. Your questions and the records it needs are sent to ${esc(prov.label)}; the key never is in the page.</p>
    <label class="motion-setting"><span><b>Turn the coach on</b><small>Adds "AI coach" to the sidebar and a weekly round of questions about your records.</small></span><input type="checkbox" data-coach="on" ${p.on ? 'checked' : ''} aria-label="Turn the AI coach on" data-testid="coach-on"></label>
    <div class="coach-grid">
      <label class="field"><span>AI</span><select data-coach="provider">${Object.entries(AI.PROVIDERS).map(([id, x]) => `<option value="${id}" ${id === p.provider ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
      <label class="field"><span>Model</span>${p.provider === 'gemini'
        ? `<input type="text" data-coach="model" value="${esc(p.model)}" list="coach-models" spellcheck="false"><datalist id="coach-models">${prov.models.map((m) => `<option value="${m.id}">${esc(m.label)}</option>`).join('')}</datalist>`
        : `<select data-coach="model">${prov.models.map((m) => `<option value="${m.id}" ${m.id === p.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>`}</label>
    </div>
    <p class="small" data-testid="coach-where">${where}</p>
    ${keyRow}
    <p class="muted small">Get a key: ${esc(prov.keyHint)}. A question usually costs well under one cent.</p>
    ${C.messages.length ? '<div class="btns"><button type="button" class="btn sm" data-act="coach-clear">Clear the chat on this device</button></div>' : ''}
  </section>`;
}

export const settingsCard = () => { init(); return setupCard(); };

function view() {
  init();
  load();
  if (ctx.state._sealed) return '<header class="top"><div><h1>AI coach</h1></div></header><section class="card"><p>Unlock your data first.</p></section>';
  const p = prefs();
  const ready = ctx.DEMO || !!route(p.provider);
  const qs = questionsNow();
  const chips = AI.STARTERS.map((s) => `<button type="button" class="chip" data-act="coach-starter" data-text="${esc(s)}">${esc(s)}</button>`).join('');
  const log = C.messages.length
    ? C.messages.map((m) => `<div class="coach-msg ${m.who}">${m.who === 'coach' ? mdLite(m.text) : `<p>${esc(m.text)}</p>`}</div>`).join('')
    : `<div class="coach-empty"><p><b>Your strict money coach.</b> Ask anything about your money. It answers from your real records, teaches one thing at a time and proposes fixes you accept or reject.</p></div>`;
  return `<header class="top"><div><h1>AI coach</h1><div class="sub">${esc(AI.PROVIDERS[p.provider].label)} · it suggests, you decide</div></div></header>
  <div class="coach-layout">
    <section class="card coach-chat" data-testid="coach-chat">
      <div class="coach-log" id="coach-log" aria-live="polite">${log}${C.busy ? '<div class="coach-msg coach thinking"><p>Thinking…</p></div>' : ''}</div>
      ${C.error ? `<p class="coach-err" role="alert" data-testid="coach-error">${esc(C.error)}</p>` : ''}
      ${ready ? `<div class="coach-chips">${chips}</div>
      <form class="coach-form" data-coach-form>
        <textarea id="coach-input" rows="2" placeholder="Ask your coach… (Enter to send, Shift+Enter for a new line)" data-testid="coach-input" ${C.busy ? 'disabled' : ''}>${esc(C.draft)}</textarea>
        <button type="submit" class="btn primary" ${C.busy ? 'disabled' : ''} data-testid="coach-send">Send</button>
      </form>` : '<p class="muted">Set up a key below to start.</p>'}
    </section>
    <div class="coach-side">
      ${C.proposals.length ? `<section class="card" data-testid="coach-proposals"><h2>Waiting for your OK <span class="muted small">${C.proposals.length}</span></h2>
        <ul class="coach-list">${C.proposals.map(proposalHTML).join('')}</ul>
        ${C.proposals.length > 1 ? '<div class="btns"><button type="button" class="btn sm" data-act="coach-accept-all">Accept all</button><button type="button" class="btn sm" data-act="coach-reject-all">Reject all</button></div>' : ''}</section>` : ''}
      <section class="card" data-testid="coach-questions"><h2>Questions about your records ${qs.length ? `<span class="muted small">${qs.length}</span>` : ''}</h2>
        ${qs.length ? `<p class="muted small" style="margin-top:0">Accurate records make every number right. Answer what you can.</p><ul class="coach-list">${qs.map(questionHTML).join('')}</ul>
          <div class="btns"><button type="button" class="btn sm" data-act="coach-round-done">Done for this week</button></div>`
        : '<p class="muted small" style="margin:0">Nothing to ask right now. Your records look clean ✓</p>'}
      </section>
      ${ready && !ctx.DEMO ? '' : ctx.DEMO ? '<section class="card"><p class="muted small" style="margin:0">Preview: the answers here are examples. The installed app asks Claude or Gemini with your own key.</p></section>' : ''}
      ${setupCard()}
    </div>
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
  if (act === 'coach-round-done') { setPrefs({ lastRoundAt: today() }); ctx.render(); ctx.toast('See you next week'); return true; }
  if (act === 'coach-clear') { clearChat(); ctx.render(); return true; }
  if (act === 'coach-save-key') {
    const v = document.getElementById('coach-key')?.value || '';
    window.desktop.ai.setKey(prefs().provider, v).then((k) => { C.keys = k; ctx.toast('Key saved, encrypted on this computer'); ctx.render(); }).catch((e) => ctx.toast(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')));
    return true;
  }
  if (act === 'coach-forget-key') { window.desktop.ai.forget(prefs().provider).then((k) => { C.keys = k; ctx.toast('Key removed from this computer'); ctx.render(); }); return true; }
  return false;
}

export function onChange(el) {
  const k = el?.dataset?.coach;
  if (!k) return false;
  if (k === 'on') { setPrefs({ on: el.checked }); paintNav(); ctx.toast(el.checked ? 'AI coach is on: find it in the sidebar' : 'AI coach is off'); }
  else if (k === 'provider') { setPrefs({ provider: el.value, model: '' }); }
  else if (k === 'model') { const v = el.value.trim().toLowerCase(); if (/^[a-z0-9][a-z0-9.\-]{1,60}$/.test(v)) setPrefs({ model: v }); else ctx.toast('A model name looks like gemini-2.5-pro'); }
  ctx.render();
  return true;
}

/** Shows the sidebar link only while the coach is on; the badge counts a due weekly round. */
export function paintNav() {
  const a = document.querySelector('[data-tab="coach"]');
  if (!a) return;
  const on = prefs().on && !ctx.state._sealed;
  a.hidden = !on;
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

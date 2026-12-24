// Syncing AI coach chats, Money notebook and pinned Home cards through
// state.settings (pure, tested: tests/phase1-sync.test.js).
//
// Because these live inside state.settings (with `notebook` and `coachChats` in
// settingstamp.js BY_ID), they travel automatically via Cloud Sync and Google
// Drive sync AND are encrypted inside finance-helper.enc when encryption is on.

export const MAX_SYNC_CHATS = 20;
export const MAX_SYNC_MSGS = 50;
export const MAX_SYNC_HISTORY = 30;
export const MAX_PINNED_CARDS = 4;

const clip = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');

/** Strip heavy base64 images / ephemeral UI state so chats stay compact and fast to sync. */
function slimMessage(m) {
  if (!m || typeof m !== 'object') return null;
  const out = { who: m.who === 'you' ? 'you' : 'coach', text: clip(m.text || '', 8000) };
  if (m.at) out.at = m.at;
  if (m.pinned) out.pinned = true;
  if (m.confidence) out.confidence = clip(m.confidence, 40);
  if (m.meta) out.meta = clip(m.meta, 240);
  if (m.h0 != null) out.h0 = Number(m.h0) || 0;
  if (Array.isArray(m.cards) && m.cards.length) out.cards = m.cards.slice(0, 6);
  if (Array.isArray(m.links) && m.links.length) out.links = m.links.slice(0, 6);
  if (Array.isArray(m.replies) && m.replies.length) out.replies = m.replies.slice(0, 6).map((r) => clip(String(r), 120));
  if (m.hasImage || m.image) out.hasImage = true;
  return out;
}

// What GPT, Gemini and OpenRouter keep beside `content` (tool calls and their answers): without
// these a chat that used a tool cannot be continued on another device.
const EXTRA = ['parts', 'items', 'tool_calls', 'tool_call_id', 'call_id', 'output', 'name'];
function slimHistoryEntry(h) {
  if (!h || typeof h !== 'object') return null;
  const extra = {};
  for (const k of EXTRA) if (h[k] !== undefined) extra[k] = h[k];
  if (Object.keys(extra).length) return { role: h.role, ...(h.content !== undefined ? { content: typeof h.content === 'string' ? clip(h.content, 6000) : h.content } : {}), ...extra };
  if (typeof h.content === 'string') return { role: h.role, content: clip(h.content, 6000) };
  if (Array.isArray(h.content)) {
    const parts = h.content
      .filter((p) => p && p.type !== 'image' && p.type !== 'image_url' && p.type !== 'thinking')
      .map((p) => (p.type === 'text' ? { type: 'text', text: clip(p.text || '', 4000) } : p));
    return parts.length ? { role: h.role, content: parts } : null;
  }
  return { role: h.role, content: '' };
}

/** Prepare a single chat for state.settings.coachChats (id + updatedAt for BY_ID sync). */
export function slimChat(c, now = Date.now()) {
  if (!c || typeof c !== 'object' || !c.id) return null;
  const messages = (Array.isArray(c.messages) ? c.messages : []).slice(-MAX_SYNC_MSGS).map(slimMessage).filter(Boolean);
  const proposals = (Array.isArray(c.proposals) ? c.proposals : []).slice(-30);
  if (!messages.length && !proposals.length) return null;
  let history = (Array.isArray(c.history) ? c.history : []).slice(-MAX_SYNC_HISTORY).map(slimHistoryEntry).filter(Boolean);
  // The kept part must start with a question of yours, never in the middle of a tool exchange
  // (an AI refuses a history that opens with a tool's answer).
  const plainUser = (h) => h.role === 'user' && !h.call_id && !h.tool_call_id && (typeof h.content === 'string' ? true
    : Array.isArray(h.content) ? !h.content.some((p) => p?.type === 'tool_result') : Array.isArray(h.parts) ? !h.parts.some((p) => p?.functionResponse) : false);
  const first = history.findIndex(plainUser);
  history = first < 0 ? [] : history.slice(first);
  // Too big to keep whole (a long tool answer): no history is better than a broken one.
  if (JSON.stringify(history).length > 120000) history = [];
  return {
    id: String(c.id),
    title: clip(c.title || messages.find((m) => m.who === 'you')?.text || 'Chat', 80),
    at: String(c.at || ''),
    cost: Number(c.cost) || 0,
    provider: clip(c.provider || '', 30),
    touched: messages.length,
    updatedAt: Math.max(Number(c.updatedAt) || 0, Number(now) || 0),
    messages,
    proposals,
    history,
  };
}

/** Compact list of chats ready for synced storage, newest first. */
export function slimChatsForSync(chats = [], now = Date.now()) {
  const seen = new Set();
  const out = [];
  for (const c of chats || []) {
    if (!c || !c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    const s = slimChat(c, c.updatedAt || now);
    if (s) out.push(s);
    if (out.length >= MAX_SYNC_CHATS) break;
  }
  return out;
}

/** Merge local and remote chat lists by id (newest updatedAt wins, respecting deleted tombstones). */
export function mergeCoachChats(local = [], remote = [], deleted = {}) {
  const byId = new Map();
  const buried = (c) => deleted && Number(deleted[c.id]) > (Number(c.updatedAt) || 0);
  for (const c of [...(local || []), ...(remote || [])]) {
    if (!c || !c.id || buried(c)) continue;
    const prev = byId.get(c.id);
    if (!prev || (Number(c.updatedAt) || 0) > (Number(prev.updatedAt) || 0)
      || ((Number(c.updatedAt) || 0) === (Number(prev.updatedAt) || 0) && (c.messages?.length || 0) > (prev.messages?.length || 0))) {
      byId.set(c.id, c);
    }
  }
  return [...byId.values()]
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0) || String(b.at || '').localeCompare(String(a.at || '')))
    .slice(0, MAX_SYNC_CHATS);
}

/** One-time migration: moves any legacy device-only meta.notebook entries into synced settings.notebook. */
export function migrateNotebook(state, now = Date.now()) {
  if (!state || state._sealed) return false;
  const legacy = Array.isArray(state.meta?.notebook) ? state.meta.notebook.filter((e) => e && e.id) : [];
  if (!legacy.length) return false;
  const cur = Array.isArray(state.settings?.notebook) ? state.settings.notebook : [];
  const have = new Set(cur.map((e) => e.id));
  const added = legacy.filter((e) => !have.has(e.id)).map((e) => ({ ...e, updatedAt: Number(e.updatedAt) || Number(e.at) || now }));
  if (added.length) state.settings.notebook = [...cur, ...added].sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, 60);
  delete state.meta.notebook;
  return added.length > 0;
}

/** Returns the synced notebook bag (state.settings), migrating legacy meta.notebook if present. */
export function notebookTarget(state) {
  if (!state || state._sealed) return {};
  migrateNotebook(state);
  return state.settings;
}

/** One-time migration: moves legacy meta.pinnedCards into synced settings.pinnedCards. */
export function migratePinnedCards(state) {
  if (!state || state._sealed) return false;
  const legacy = Array.isArray(state.meta?.pinnedCards) ? state.meta.pinnedCards.filter(Boolean) : [];
  if (!legacy.length) return false;
  const cur = Array.isArray(state.settings?.pinnedCards) ? state.settings.pinnedCards : [];
  const sig = new Set(cur.map((c) => JSON.stringify(c)));
  const merged = [...cur];
  for (const c of legacy) {
    const s = JSON.stringify(c);
    if (!sig.has(s) && merged.length < MAX_PINNED_CARDS) { sig.add(s); merged.push(c); }
  }
  state.settings.pinnedCards = merged;
  delete state.meta.pinnedCards;
  return true;
}

export function pinnedCardsOf(state) {
  if (!state || state._sealed) return [];
  migratePinnedCards(state);
  return Array.isArray(state.settings?.pinnedCards) ? state.settings.pinnedCards : [];
}

// Navigation & surface consolidation helpers (pure, tested: tests/navgroups.test.js).
//   - SETTINGS_GROUPS / groupSettings / filterSettings: turns the 13 flat Settings tabs
//     into 4 scannable groups with instant keyword search.
//   - splitSubTabs: trims long sub-tab bars (like Reports' 7 sub-tabs) to 4 primary tabs
//     plus a clean "More" overflow menu while always keeping the active tab visible.
//   - healthHub: unifies To check, Reality check, and Control center counts into one strip.

import { inboxCounts, inboxItems } from './inbox.js';
import { checkupDue } from './checkup.js';
import { controlCards } from './control.js';

export const SETTINGS_GROUPS = [
  { id: 'money', title: 'You & money', ids: ['spending', 'saving', 'categories'] },
  { id: 'look', title: 'Look', ids: ['look', 'extras'] },
  { id: 'ai', title: 'AI & Telegram', ids: ['coach', 'connect'] },
  { id: 'data', title: 'Data & safety', ids: ['data', 'health', 'security'] },
  { id: 'app', title: 'App', ids: ['general', 'about'] },
];
// Sections that were merged into another one: old links and saved places still open the right page.
export const SETTINGS_MOVED = { sources: 'categories', buddy: 'extras' };

const EXTRA_KEYWORDS = {
  health: 'storage space devices database size server',
  general: 'currency shortcuts usage home cards tips changed reset',
  look: 'theme dark light ocean forest paper samurai font accent colour color text size compact motion animations',
  spending: 'safe to spend limit salary watch accounts cash count checkup',
  saving: 'jars 70 10 10 10 pay yourself goals emergency fund',
  extras: 'hourly wage work hour wallpaper sound music ambient motion bit robot mascot buddy meeting',
  categories: 'subcategory tags custom fields auto rules budget warnings jars job client income source stream freelance',
  data: 'cloud sync backup restore export excel csv json archive history life import',
  connect: 'telegram bot webhook binance crypto phone capture shortcuts',
  coach: 'claude gpt openai chatgpt gemini openrouter ollama ai api key provider model budget memory',
  security: 'pin lock password encryption privacy hide amounts passkey fingerprint',
  about: 'version update whats new self check reset erase wipe',
};

/** Groups Settings sections into the 4 clean clusters, appending any ungrouped section at the end. */
export function groupSettings(sections = []) {
  const byId = new Map(sections.map((s) => [s.id, s]));
  const used = new Set();
  const out = [];
  for (const g of SETTINGS_GROUPS) {
    const items = g.ids.map((id) => byId.get(id)).filter(Boolean);
    for (const s of items) used.add(s.id);
    if (items.length) out.push({ id: g.id, title: g.title, items });
  }
  const rest = sections.filter((s) => !used.has(s.id));
  if (rest.length) out.push({ id: 'other', title: 'Other', items: rest });
  return out;
}

/** Matches Settings sections against a user's filter text (label, sub, description, or keywords). */
export function filterSettings(sections = [], query = '') {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return sections;
  const words = q.split(/\s+/).filter(Boolean);
  return sections.filter((s) => {
    const hay = `${s.id} ${s.label || ''} ${s.sub || ''} ${s.desc || ''} ${EXTRA_KEYWORDS[s.id] || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * Splits a sub-tab list into primary tabs (shown directly) and overflow tabs (inside "More").
 * When the active tab is in the overflow list, `activeInMore` is true so the trigger highlights it.
 */
export function splitSubTabs(group = [], activeTab = '', maxPrimary = 4) {
  if (!Array.isArray(group) || group.length <= maxPrimary + 1) {
    return { primary: group || [], more: [], activeInMore: null };
  }
  const primary = group.slice(0, maxPrimary);
  const more = group.slice(maxPrimary);
  const activeInMore = more.find((x) => x.tab === activeTab) || null;
  return { primary, more, activeInMore };
}

/** Unified counts across the three maintenance screens (To check, Reality check, Control center). */
export function healthHub(state, today) {
  if (!state || state._sealed) return null;
  let inbox = 0;
  try { inbox = inboxCounts(inboxItems(state, today)).total || 0; } catch { inbox = 0; }
  let dueAccounts = 0;
  try {
    const ck = checkupDue(state, today);
    dueAccounts = ck?.dueAccounts?.length || (ck?.due ? 1 : 0);
  } catch { dueAccounts = 0; }
  let rulesMissing = 0;
  try {
    const cards = controlCards(state, today);
    rulesMissing = cards.filter((c) => c.status === 'missing' || c.status === 'guess').length;
  } catch { rulesMissing = 0; }
  return {
    items: [
      { tab: 'tocheck', label: 'To check', count: inbox, status: inbox ? `${inbox} waiting` : 'All clear', tone: inbox ? 'warn' : 'ok' },
      { tab: 'reality', label: 'Reality check', count: dueAccounts, status: dueAccounts ? `${dueAccounts} to compare` : 'Up to date', tone: dueAccounts ? 'warn' : 'ok' },
      { tab: 'control', label: 'Control center', count: rulesMissing, status: rulesMissing ? `${rulesMissing} to review` : 'All set', tone: rulesMissing ? 'muted' : 'ok' },
    ],
  };
}

// The coach's chat list "By topic" and search inside answers (pure, tested: tests/coachlinks.test.js).
// Topics come from the owner's own words in the chat (title + their questions), with the same cheap,
// offline classifier the coach uses for its playbooks (js/coachbrain.js classify: EN/RO/RU word
// starts) plus a few words for the topics people ask about most (a trip, a car, a home).

import { classify } from './coachbrain.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ё/g, 'е');
const CAR = /(?<![\p{L}])(car|cars|auto|vehicle|fuel|petrol|gas station|insurance for the car|masin|automobil|benzin|машин|авто|бензин|топлив)/u;
const HOME = /(?<![\p{L}])(rent|flat|apartment|house|mortgage|landlord|moving|chiri|apartament|casa|ipotec|аренд|квартир|дом|ипотек|переезд)/u;

// [label, icon]; the order the groups show in.
export const TOPICS = [
  ['Trip', '✈️'], ['Car', '🚗'], ['Home', '🏠'], ['Big buys', '🛒'], ['Taxes', '🧾'], ['Debt', '💳'],
  ['Budget', '🧺'], ['Income', '💼'], ['Savings', '🎯'], ['Check-ins', '📅'], ['Fixing records', '🛠️'], ['How-to', '❓'],
  ['Reviews', '🧭'], ['Other', '💬'],
];
const BY_TYPE = { fix: 'Fixing records', debt: 'Debt', tax: 'Taxes', afford: 'Big buys', income: 'Income', leak: 'Budget', savings: 'Savings', status: 'Check-ins', howto: 'How-to' };
const BUDGET = /(?<![\p{L}])(budget|limit|spend|spent|categor|groceries|food|buget|cheltui|бюджет|лимит|трат)/u;

/** One topic for a chat ({title, messages, auto}) from the owner's words. */
export function chatTopic(chat = {}) {
  if (chat.auto) return 'Reviews';
  const mine = (chat.messages || []).filter((m) => m && m.who === 'you').slice(0, 3).map((m) => m.text || '');
  const text = [chat.title || '', ...mine].join('\n\n');
  if (!text.trim()) return 'Other';
  const c = classify(text);
  const t = ` ${fold(text)} `;
  if (c.trip) return 'Trip';
  if (CAR.test(t)) return 'Car';
  if (HOME.test(t) && c.type !== 'tax') return 'Home';
  if (BY_TYPE[c.type]) return BY_TYPE[c.type];
  if (BUDGET.test(t)) return 'Budget';
  return 'Other';
}
export const topicIcon = (label) => TOPICS.find((x) => x[0] === label)?.[1] || '💬';

/**
 * Search the chats: titles, your questions and the coach's answers.
 * → [{ chat, where: 'title'|'you'|'coach', snippet }] (chats with no match left out).
 * snippet: the words around the first match in a message ('' for a title match).
 */
export function searchChats(chats = [], query = '', { around = 36 } = {}) {
  const q = fold(query).trim();
  if (!q) return chats.map((chat) => ({ chat, where: '', snippet: '' }));
  const words = q.split(/\s+/).filter(Boolean);
  const all = (s) => { const f = fold(s); return words.every((w) => f.includes(w)); };
  const out = [];
  for (const chat of chats) {
    if (all(chat.title)) { out.push({ chat, where: 'title', snippet: '' }); continue; }
    const msgs = chat.messages || [];
    const m = msgs.find((x) => x?.who === 'coach' && all(x.text)) || msgs.find((x) => all(x?.text));
    const joined = msgs.map((x) => x?.text || '').join('\n');
    if (!m && !all(`${chat.title || ''}\n${joined}`)) continue;
    const src = String(m?.text || joined).replace(/[#*`|>_]+/g, ' ').replace(/\s+/g, ' ').trim();
    const at = fold(src).indexOf(words[0]);
    const a = Math.max(0, at - around);
    const b = Math.min(src.length, (at < 0 ? 0 : at) + words[0].length + around);
    out.push({ chat, where: m?.who === 'coach' ? 'coach' : 'you', snippet: `${a > 0 ? '…' : ''}${src.slice(a, b)}${b < src.length ? '…' : ''}` });
  }
  return out;
}

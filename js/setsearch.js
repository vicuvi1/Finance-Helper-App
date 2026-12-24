// Settings → "Find a setting…": every single setting, not only the sections (pure, tested:
// tests/setsearch.test.js). The index is read from each section's own page, so a new
// setting is found without listing it anywhere.

const strip = (h) => String(h).replace(/<(script|style|svg|select|textarea)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** The names on a section's page: headings, labels, legends, bold names and buttons. */
export function namesIn(html) {
  const out = [];
  const seen = new Set();
  const re = /<(h2|h3|h4|legend|label|summary|b|strong|button)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const text = strip(m[2]).replace(/^[^\p{L}\p{N}]+/u, '').replace(/[:.…]+$/, '').trim();
    if (text.length < 3 || text.length > 64 || /^\d+([.,]\d+)?%?$/.test(text)) continue;
    const k = text.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ text, kind: /^h\d|legend$/i.test(m[1]) ? 'title' : m[1].toLowerCase() === 'button' ? 'button' : 'name' });
  }
  return out;
}

/** [{ sec, label, text, kind }] for every section given as { id, label, html }. */
export function buildIndex(sections) {
  const out = [];
  for (const s of sections) for (const n of namesIn(s.html)) out.push({ sec: s.id, label: s.label, ...n });
  return out;
}

/** The settings that fit what was typed: every word must be in the name; names that start with it come first. */
export function search(index, query, max = 8) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const words = q.split(/\s+/);
  const hits = [];
  for (const e of index) {
    const t = e.text.toLowerCase();
    if (!words.every((w) => t.includes(w))) continue;
    const score = (t.startsWith(q) ? 0 : new RegExp(`(^|[^\\p{L}])${words[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(t) ? 1 : 2) + (e.kind === 'title' ? 0 : e.kind === 'name' ? 0.2 : 0.4) + t.length / 1000;
    hits.push({ ...e, score });
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, max);
}

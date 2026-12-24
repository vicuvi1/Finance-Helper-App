// Log → More → Find and replace (pure, tested: tests/findreplace.test.js): in notes, categories or
// accounts, for one month or all of them. `find` lists what would change, `apply` changes it.
import { moveToAccount } from './bulk.js';

const low = (s) => String(s ?? '').toLowerCase();
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A note with every `find` (any letter case) replaced. */
export const replaceNote = (note, find, to) => String(note ?? '').replace(new RegExp(reEsc(find), 'gi'), () => to).replace(/\s+/g, ' ').trim();

/**
 * The records a replace would change. field: 'note' (find = text inside the note),
 * 'category' or 'account' (find = id). `month` 'YYYY-MM' or null for every month.
 * @returns {{ t, before: string, after: string }[]} newest first
 */
export function find(state, { field, find: what, to = '', month = null }) {
  if (!what) return [];
  const name = (list, id) => (state.settings[list] || []).find((x) => x.id === id)?.name || id;
  const out = [];
  for (const t of state.tx || []) {
    if (month && !String(t.date).startsWith(month)) continue;
    if (field === 'note') {
      if (!low(t.note).includes(low(what))) continue;
      const after = replaceNote(t.note, what, to);
      if (after !== String(t.note ?? '')) out.push({ t, before: t.note, after });
    } else if (field === 'category') {
      if (t.type === 'transfer' || t.splits || t.category !== what || !to || to === what) continue;
      const c = (state.settings.categories || []).find((x) => x.id === to);
      if (!c || c.type !== t.type) continue;
      out.push({ t, before: name('categories', what), after: c.name });
    } else if (field === 'account') {
      if (t.type === 'transfer' || t.account !== what || !to || to === what) continue;
      out.push({ t, before: name('accounts', what), after: name('accounts', to) });
    }
  }
  return out.sort((a, b) => (a.t.date < b.t.date ? 1 : a.t.date > b.t.date ? -1 : 0));
}

/** Makes the change. Another currency's account converts the amount (js/bulk.js). Returns { changed, skipped }. */
export function apply(state, opts, { now = Date.now(), rateFor = () => null } = {}) {
  let changed = 0;
  let skipped = 0;
  for (const m of find(state, opts)) {
    const { t } = m;
    if (opts.field === 'note') t.note = m.after;
    else if (opts.field === 'category') { t.category = opts.to; delete t.sub; delete t.catBy; }
    else if (!moveToAccount(state, t, opts.to, { rateFor })) { skipped++; continue; }
    t.updatedAt = now;
    changed++;
  }
  return { changed, skipped };
}

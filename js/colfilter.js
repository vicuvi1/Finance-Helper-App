// Log table: filter from the column title, as in Excel (pure, tested: tests/colfilter.test.js).
// A filter is { category?: [ids], account?: [ids], person?: [ids], type?: [..], min?: bani, max?: bani }.
// Empty or missing = that column shows everything. Amounts compare in your main currency.
import { B } from './model.js';

export const COLS = ['category', 'account', 'person', 'amount'];
const NONE = '~none';

/** The value a record has in a column (a move has two accounts). */
export function valuesOf(t, col) {
  if (col === 'account') return t.type === 'transfer' ? [t.from, t.to].filter(Boolean) : [t.account || NONE];
  if (col === 'category') return [t.type === 'transfer' ? '~move' : t.category || NONE];
  if (col === 'person') return [t.person || NONE];
  return [];
}

export const isOn = (f) => !!f && (COLS.some((c) => Array.isArray(f[c]) && f[c].length) || Number.isFinite(f.min) || Number.isFinite(f.max));

export function passes(t, f) {
  if (!f) return true;
  for (const col of ['category', 'account', 'person']) {
    const want = f[col];
    if (Array.isArray(want) && want.length && !valuesOf(t, col).some((v) => want.includes(v))) return false;
  }
  const v = B(t);
  if (Number.isFinite(f.min) && v < f.min) return false;
  if (Number.isFinite(f.max) && v > f.max) return false;
  return true;
}

export const apply = (list, f) => (isOn(f) ? list.filter((t) => passes(t, f)) : list);

/** What a column's menu offers: each value among `list` with how many rows have it, most first. */
export function choices(state, list, col) {
  const n = new Map();
  for (const t of list) for (const v of valuesOf(t, col)) n.set(v, (n.get(v) || 0) + 1);
  const name = (v) => {
    if (v === NONE) return col === 'person' ? 'Nobody' : 'None';
    if (v === '~move') return 'Moves';
    const src = col === 'category' ? state.settings.categories : col === 'account' ? state.settings.accounts : state.people;
    const x = (src || []).find((y) => y.id === v);
    return x ? `${x.emoji ? `${x.emoji} ` : ''}${x.name}` : v;
  };
  return [...n.entries()].map(([value, count]) => ({ value, count, label: name(value) })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** The filter with one value of a column switched; an emptied column is dropped. */
export function toggle(f, col, value) {
  const cur = new Set(f?.[col] || []);
  if (cur.has(value)) cur.delete(value); else cur.add(value);
  const out = { ...(f || {}) };
  if (cur.size) out[col] = [...cur]; else delete out[col];
  return out;
}

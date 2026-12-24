// Log table: colour rules of your own (pure, tested: tests/rowrules.test.js).
// settings.rowRules = [{ id, when, value, look, updatedAt }] (synced by id). The first rule that
// fits a record gives the row its look.
//   when: 'over' (amount in your main currency, bani) | 'account' | 'category' | 'person' | 'note' (text inside the note)
//   look: 'bold' | 'green' | 'purple' | 'gold' | 'blue' | 'red'
import { B } from './model.js';

export const WHENS = [['over', 'Amount over'], ['account', 'Account is'], ['category', 'Category is'], ['person', 'Who is'], ['note', 'Note has']];
export const LOOKS = [['bold', 'Bold'], ['green', 'Green'], ['purple', 'Purple'], ['gold', 'Gold'], ['blue', 'Blue'], ['red', 'Red']];
const W = new Set(WHENS.map((x) => x[0]));
const L = new Set(LOOKS.map((x) => x[0]));

export const rulesOf = (state) => (Array.isArray(state.settings?.rowRules) ? state.settings.rowRules : []).filter((r) => r && W.has(r.when) && L.has(r.look) && r.value !== '' && r.value != null);

export function fits(t, r) {
  if (r.when === 'over') return B(t) > Number(r.value);
  if (r.when === 'account') return t.type === 'transfer' ? t.from === r.value || t.to === r.value : t.account === r.value;
  if (r.when === 'category') return t.type !== 'transfer' && t.category === r.value;
  if (r.when === 'person') return t.person === r.value;
  return String(t.note || '').toLowerCase().includes(String(r.value).toLowerCase());
}

/** The look of a record ('' when no rule fits). */
export const lookOf = (t, rules) => rules.find((r) => fits(t, r))?.look || '';

export function addRule(state, { when, value, look }, now = Date.now()) {
  if (!W.has(when) || !L.has(look)) return null;
  const v = when === 'over' ? Math.round(Number(value)) : String(value ?? '').trim();
  if (when === 'over' ? !(v > 0) : !v) return null;
  const rule = { id: `rr${now.toString(36)}`, when, value: v, look, updatedAt: now };
  state.settings.rowRules = [...rulesOf(state), rule].slice(0, 30);
  return rule;
}

export function removeRule(state, id) {
  state.settings.rowRules = rulesOf(state).filter((r) => r.id !== id);
}

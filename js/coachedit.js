// Edit a coach proposal before you accept it (pure, tested: tests/coachedit.test.js).
//
// A proposal waiting for your OK keeps the cleaned version Accept uses (ids, bani). Here it
// is turned back into the tool's input (names, whole units) so a field you change can go
// through the same check the AI's own proposal went through (js/ai.js checkProposal, passed
// in as `check` so this file doesn't import ai.js). Accept then applies the edited version.
// Only the fields a proposal kind has: amount, day, account, category, date or month.
// Sliders (afford, trips, planned buys, budgets, limits) drive the same amount field.

import { isValidISO } from './dates.js';

const clone = (x) => JSON.parse(JSON.stringify(x ?? null));
const catName = (state, id) => state.settings.categories.find((c) => c.id === id)?.name || '';
const accName = (state, id) => state.settings.accounts.find((a) => a.id === id)?.name || '';
const units = (bani) => Math.round(Number(bani) || 0) / 100;
const dayOf = (iso) => Number(String(iso || '').slice(8, 10)) || null;

/** The tool input a proposal entry came from: kept when the runner stored it, else worked out from the cleaned proposal. */
export function inputOf(state, entry) {
  if (entry?.input && typeof entry.input === 'object') return clone(entry.input);
  const p = entry?.proposal || {};
  const base = { reason: p.reason || '' };
  switch (p.name) {
    case 'propose_add_record': {
      const t = p.tx || {};
      return { ...base, type: t.type, date: t.date, amount: units(t.amount), category: catName(state, t.category), account: accName(state, t.account), note: t.note || '' };
    }
    case 'propose_edit_record': {
      const x = p.patch || {};
      const out = { ...base, id: p.id };
      if (x.date != null) out.date = x.date;
      if (x.amount != null) out.amount = units(x.amount);
      if (x.category != null) out.category = catName(state, x.category);
      if (x.account != null) out.account = accName(state, x.account);
      if (x.note != null) out.note = x.note;
      if (x.toAmount != null) out.received = units(x.toAmount);
      return out;
    }
    case 'propose_move_money': {
      const t = p.tx || {};
      return { ...base, from: accName(state, t.from), to: accName(state, t.to), amount: units(t.amount), ...(Number.isInteger(t.toAmount) ? { received: units(t.toAmount) } : {}), date: t.date, note: t.note || '' };
    }
    case 'propose_spending_limit': return { ...base, amount: units(p.amount) };
    case 'propose_budget': return { ...base, category: catName(state, p.category), amount: units(p.amount) };
    case 'propose_goal': return { ...base, name: p.goal?.name, target: units(p.goal?.target), deadline: p.goal?.deadline || undefined, emoji: p.goal?.emoji };
    case 'propose_planned_buy': return { ...base, name: p.plan?.name, amount: units(p.plan?.amount), month: p.plan?.month, keep: p.plan?.keep };
    case 'propose_recurring': {
      const rules = p.rules || [];
      const r = rules[0] || {};
      const out = { ...base, type: r.type, name: r.note, amount: units(r.amount), every: r.every, category: catName(state, r.category), account: accName(state, r.account), start: r.start, auto: !!r.auto };
      if (r.end) out.end = r.end;
      if (rules.length > 1) out.days = rules.map((x) => dayOf(x.start));
      return out;
    }
    case 'propose_edit_recurring': {
      const x = p.patch || {};
      const out = { ...base, id: p.ruleId };
      if (x.note != null) out.name = x.note;
      if (x.amount != null) out.amount = units(x.amount);
      if (x.every != null) out.every = x.every;
      if (x.start != null) out.start = x.start;
      if (x.end !== undefined) out.end = x.end || 'none';
      return out;
    }
    case 'propose_life_event': {
      const e = p.event || {};
      const out = { ...base, kind: e.kind, name: e.name, from: e.from };
      if (e.monthly) out.monthly = units(e.monthly);
      if (e.oneOff) { out.one_off = units(e.oneOff); out.one_off_month = e.oneOffMonth; }
      return out;
    }
    default: return null;
  }
}

// key: the input field; type: amount | signed | day | date | month | account | category.
const F = {
  amount: { key: 'amount', label: 'Amount', type: 'amount' },
  date: { key: 'date', label: 'Date', type: 'date' },
  account: { key: 'account', label: 'Account', type: 'account' },
  category: { key: 'category', label: 'Category', type: 'category' },
};
const KIND_FIELDS = {
  propose_add_record: [F.amount, F.date, F.category, F.account],
  propose_edit_record: [F.amount, { key: 'received', label: 'Arrives', type: 'amount' }, F.date, F.category, F.account],
  propose_move_money: [F.amount, { key: 'received', label: 'Arrives', type: 'amount' }, F.date, { key: 'from', label: 'From', type: 'account' }, { key: 'to', label: 'To', type: 'account' }],
  propose_spending_limit: [{ key: 'amount', label: 'A month', type: 'amount', zero: true }],
  propose_budget: [{ key: 'amount', label: 'A month', type: 'amount', zero: true }, F.category],
  propose_goal: [{ key: 'target', label: 'Target', type: 'amount' }, { key: 'deadline', label: 'By', type: 'date', optional: true }],
  propose_planned_buy: [F.amount, { key: 'month', label: 'Month', type: 'month' }],
  propose_recurring: [F.amount, { key: 'day', label: 'Day', type: 'day' }, F.category, F.account],
  propose_edit_recurring: [F.amount, { key: 'start', label: 'First date', type: 'date' }, { key: 'day', label: 'Day', type: 'day' }],
  propose_life_event: [{ key: 'monthly', label: 'A month', type: 'signed' }, { key: 'one_off', label: 'One-off', type: 'signed' }, { key: 'from', label: 'From', type: 'month' }],
};

/** Proposal kinds that get a slider on the amount (afford, trips, planned buys, budgets, limits). */
export const SLIDER_KINDS = ['propose_planned_buy', 'propose_budget', 'propose_spending_limit', 'propose_life_event', 'propose_goal'];

const catType = (state, name, input) => {
  if (name === 'propose_edit_record') return state.tx.find((t) => t.id === input.id)?.type || 'expense';
  if (name === 'propose_budget') return 'expense';
  return input.type === 'income' ? 'income' : 'expense';
};

/**
 * The fields to show on the card: [{ key, label, type, value, options?, slider? }].
 * Money values are bani; day is 1–31; account/category are names with the choices.
 */
export function editFields(state, entry) {
  const name = entry?.proposal?.name;
  const spec = KIND_FIELDS[name];
  const input = spec && inputOf(state, entry);
  if (!input) return [];
  const out = [];
  for (const f of spec) {
    let value = input[f.key];
    if (f.key === 'received' && entry.proposal.estimated) value = units(entry.proposal.tx.toAmount);
    if (f.key === 'day') {
      if (name === 'propose_recurring') {
        if (Array.isArray(input.days) && input.days.length > 1) continue; // two days a month: amount, category, account only
        value = Array.isArray(input.days) && input.days.length ? Number(input.days[0]) : dayOf(input.start);
      } else if (input.day == null) continue;
      else value = Number(input.day);
    } else if (value == null || value === '') {
      // Edits show only what they change; optional dates can be added.
      if (!f.optional) continue;
      value = '';
    }
    const row = { key: f.key, label: f.label, type: f.type, value };
    if (f.type === 'amount' || f.type === 'signed') row.value = Math.round(Number(value) * 100);
    if (f.type === 'account') row.options = state.settings.accounts.filter((a) => !a.archived).map((a) => a.name);
    if (f.type === 'category') {
      const type = catType(state, name, input);
      row.options = state.settings.categories.filter((c) => c.type === type && !c.archived).map((c) => c.name);
    }
    if (f.zero) row.zero = true;
    if (SLIDER_KINDS.includes(name) && (f.type === 'amount' || f.type === 'signed') && !out.some((x) => x.slider)) row.slider = sliderRange(row.value, { signed: f.type === 'signed' });
    out.push(row);
  }
  return out;
}

/** A slider around a money value (bani): { min, max, step }, a nice step and room to go up to about twice as much. */
export function sliderRange(bani, { signed = false } = {}) {
  const v = Math.abs(Math.round(Number(bani) || 0));
  const top = Math.max(100000, v * 2); // at least 1 000
  const raw = top / 40;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * pow).find((s) => s >= raw) || pow * 10;
  const max = Math.ceil(top / step) * step;
  return { min: signed || bani < 0 ? -max : 0, max, step };
}

/** The input with one field changed. Money comes in bani (parsed with evalAmount by the screen). */
export function withField(input, key, value, name = '') {
  const out = clone(input);
  if (key === 'day') {
    const d = Math.round(Number(value));
    if (name === 'propose_recurring') out.days = [d];
    else out.day = d;
    return out;
  }
  if (['amount', 'target', 'monthly', 'one_off', 'received'].includes(key)) {
    out[key] = Math.round(Number(value)) / 100;
    if (key === 'one_off' && !out.one_off_month && out.from) out.one_off_month = out.from;
    return out;
  }
  if (key === 'deadline' && !value) { delete out.deadline; return out; }
  out[key] = value;
  return out;
}

/**
 * Re-check the proposal with one field changed: `check(state, name, input, opts)` is
 * ai.js checkProposal. → { ok: true, entry } (same id and turn, marked edited) | { ok: false, error }
 */
export function editProposal(state, entry, key, value, check, opts = {}) {
  const name = entry?.proposal?.name;
  const input = inputOf(state, entry);
  if (!name || !input) return { ok: false, error: 'this proposal can\'t be changed here' };
  const next = withField(input, key, value, name);
  if (entry.proposal.estimated && key !== 'received') delete next.received;
  if (['amount', 'target'].includes(key) && !(next[key] > 0) && !(next[key] === 0 && ['propose_spending_limit', 'propose_budget'].includes(name))) return { ok: false, error: 'the amount must be more than 0' };
  const type = (KIND_FIELDS[name] || []).find((f) => f.key === key)?.type;
  if (type === 'date' && value && !isValidISO(String(value))) return { ok: false, error: 'the date must be a real day (YYYY-MM-DD)' };
  if (type === 'month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(value))) return { ok: false, error: 'the month must be YYYY-MM' };
  if (key === 'day' && !(next.days?.[0] >= 1 && next.days[0] <= 31) && !(next.day >= 1 && next.day <= 31)) return { ok: false, error: 'the day must be 1–31' };
  const chk = check(state, name, next, opts);
  if (!chk?.ok) return { ok: false, error: chk?.error || 'that doesn\'t work' };
  return { ok: true, entry: { ...entry, title: chk.title, lines: chk.lines, reason: chk.proposal.reason, proposal: chk.proposal, input: next, orig: entry.orig || input, edited: true } };
}

const LABELS = { amount: 'amount', received: 'amount that arrived', date: 'date', account: 'account', category: 'category', from: 'from', to: 'to', note: 'note', target: 'target', deadline: 'by', month: 'month', day: 'day', days: 'day', start: 'first date', monthly: 'a month', one_off: 'one-off' };
const shown = (v) => (Array.isArray(v) ? v.join(', ') : v == null || v === '' ? '(none)' : String(v));

/**
 * What the owner changed on a proposal before accepting it, in words for the coach:
 * "account: Card → Cash MDL; amount: 100 → 120". '' when nothing changed.
 */
export function correctionText(entry) {
  const a = entry?.orig;
  const b = entry?.input;
  if (!a || !b) return '';
  const out = [];
  for (const k of Object.keys(LABELS)) {
    if (!(k in a) && !(k in b)) continue;
    if (JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null)) continue;
    out.push(`${LABELS[k]}: ${shown(a[k])} → ${shown(b[k])}`);
  }
  return out.join('; ');
}

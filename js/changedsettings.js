// Settings → "What you changed": every setting that is not as the app came, each with a reset
// (pure, tested: tests/changedsettings.test.js). Only simple switches and numbers are listed:
// your accounts, categories, rules and other lists are your data, not settings to reset.
import { formatMoney } from './money.js';

const money = (s, c) => formatMoney(c, s.settings.currency);
const S = (key, name, { has = (v) => v != null && v !== '' && v !== false, words = (v) => String(v), def = undefined } = {}) => ({
  id: key, name, where: 'settings',
  read: (st) => st.settings?.[key], has, words,
  reset: (st) => { if (def === undefined) delete st.settings[key]; else st.settings[key] = def; },
});
const M = (key, name, words = (v) => String(v)) => ({
  id: `meta.${key}`, name, where: 'device',
  read: (st) => st.meta?.[key], has: (v) => !!v, words,
  reset: (st) => { delete st.meta[key]; },
});

const LIST = [
  S('currency', 'Main currency', { has: (v) => !!v && v !== 'MDL', def: 'MDL' }),
  S('theme', 'Theme', { has: (v) => !!v && v !== 'dark', def: 'dark' }),
  S('themeMotion', 'Moving background', { words: () => 'on', def: false }),
  S('sound', 'Sounds', { words: () => 'on', def: false }),
  S('smallPurchase', 'Small purchase up to', { has: (v) => Number.isFinite(v) && v !== 10000, words: (v, st) => money(st, v), def: 10000 }),
  S('limit', 'Spending limit', { has: (v) => !!v?.on, words: (v, st) => `${money(st, v.amount)} a month` }),
  S('pay', 'Pay yourself', { has: (v) => !!v?.on, words: (v, st) => `${money(st, v.amount || 0)} on day ${v.day || (v.days || []).join(' and ') || '?'}` }),
  S('spendFrom', 'Spending money (your pick of accounts)', { has: (v) => Array.isArray(v) && v.length > 0, words: (v) => `${v.length} account${v.length === 1 ? '' : 's'}` }),
  S('planFloor', 'Never go below (Plan)', { words: (v) => String(v) }),
  S('moneyFloor', 'Money to always keep', { has: (v) => v > 0, words: (v, st) => money(st, v) }),
  S('priceRise', 'Prices rise a year', { has: (v) => Number.isFinite(v) && v !== 0, words: (v) => `${v}%` }),
  S('fees', 'Conversion fee', { has: (v) => Number(v?.fx) > 0, words: (v) => `${v.fx}%` }),
  S('forecastSmart', 'Smart forecast', { has: (v) => v === false, words: () => 'off' }),
  S('incomeManual', 'Only count income I enter', { words: () => 'on' }),
  S('wealthGoal', 'Wealth goal', { has: (v) => (typeof v === 'number' ? v > 0 : !!v), words: (v, st) => (typeof v === 'number' ? money(st, v) : 'set') }),
  S('yearTarget', "This year's target", { has: (v) => (typeof v === 'number' ? v > 0 : !!v), words: (v, st) => (typeof v === 'number' ? money(st, v) : 'set') }),
  S('botHeads', 'Heads-up messages', { has: (v) => !!v && (v.on === false || (v.billDays != null && v.billDays !== 2) || (v.payDays != null && v.payDays !== 1)), words: (v) => (v.on === false ? 'off' : `bills ${v.billDays ?? 2} days ahead, pay ${v.payDays ?? 1}`) }),
  S('closedMonths', 'Closed months', { has: (v) => !!v && Object.keys(v).some((k) => Number(v[k]) > 0), words: (v) => `${Object.keys(v).filter((k) => Number(v[k]) > 0).length}` }),
  M('accent', 'Accent colour'),
  M('textSize', 'Text size', (v) => (v === 's' ? 'smaller' : 'larger')),
  M('dense', 'Compact spacing', () => 'on'),
];

/** [{ id, name, value, where: 'settings' | 'device' }]: what is not as it came. */
export function changedSettings(state) {
  const out = [];
  for (const x of LIST) {
    let v;
    try { v = x.read(state); } catch { continue; }
    if (!x.has(v)) continue;
    let value = '';
    try { value = x.words(v, state); } catch { value = 'changed'; }
    out.push({ id: x.id, name: x.name, value, where: x.where });
  }
  return out;
}

/** Puts one setting back as it came. Returns 'settings' (a change to save and sync), 'device' or null. */
export function resetSetting(state, id, now = Date.now()) {
  const x = LIST.find((y) => y.id === id);
  if (!x) return null;
  x.reset(state);
  if (x.where === 'settings') state.settings.updatedAt = now;
  return x.where;
}

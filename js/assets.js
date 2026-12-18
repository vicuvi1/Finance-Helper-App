// Structured physical & non-cash assets + full personal balance sheet
// (pure, tested: tests/balance-sheet.test.js).
//   settings.assets = [{ id, name, kind, value, purchaseValue, currency, acquiredAt, note, history, updatedAt }]
// Merged item-by-item via settingstamp.js BY_ID.

import { convert } from './fx.js';
import { activeAccounts, accountBalances } from './model.js';
import { debtList, debtStatus } from './debts.js';

export const ASSET_KINDS = [
  { id: 'property', name: 'Property', emoji: '🏠' },
  { id: 'vehicle', name: 'Vehicle', emoji: '🚗' },
  { id: 'equipment', name: 'Gear & equipment', emoji: '💻' },
  { id: 'deposit', name: 'Fixed deposit / bond', emoji: '🏦' },
  { id: 'other', name: 'Other asset', emoji: '📦' },
];

export const assetList = (state) => (Array.isArray(state?.settings?.assets) ? state.settings.assets.filter((a) => a && a.id) : []);

export function assetValueInBase(state, a) {
  const base = state?.settings?.currency || 'MDL';
  const cur = a?.currency || base;
  const v = Math.max(0, Math.round(Number(a?.value) || 0));
  if (cur === base) return v;
  const conv = convert(v, cur, base, state?.rates);
  return conv != null ? conv : null;
}

export function addAsset(state, f = {}, { id, today = '', now = Date.now() } = {}) {
  const base = state?.settings?.currency || 'MDL';
  const kind = ASSET_KINDS.some((k) => k.id === f.kind) ? f.kind : 'other';
  const value = Math.max(0, Math.round(Number(f.value) || 0));
  const purchaseValue = Math.max(0, Math.round(Number(f.purchaseValue) || value));
  const cur = f.currency || base;
  const item = {
    id,
    name: String(f.name || '').trim() || (ASSET_KINDS.find((k) => k.id === kind)?.name || 'Asset'),
    kind,
    value,
    purchaseValue,
    currency: cur,
    acquiredAt: String(f.acquiredAt || today || '').slice(0, 10),
    note: String(f.note || '').trim().slice(0, 160),
    history: today ? [{ date: today, value }] : [],
    updatedAt: now,
  };
  state.settings.assets = [...assetList(state), item];
  state.settings.updatedAt = now;
  return item;
}

export function updateAssetValue(state, id, nextValue, { today = '', now = Date.now() } = {}) {
  const a = assetList(state).find((x) => x.id === id);
  if (!a) return false;
  const value = Math.max(0, Math.round(Number(nextValue) || 0));
  a.value = value;
  const hist = Array.isArray(a.history) ? a.history.slice(-24) : [];
  if (today) {
    const same = hist.find((h) => h.date === today);
    if (same) same.value = value;
    else hist.push({ date: today, value });
  }
  a.history = hist;
  a.updatedAt = now;
  state.settings.updatedAt = now;
  return true;
}

export function removeAsset(state, id, { now = Date.now() } = {}) {
  const before = assetList(state);
  const next = before.filter((x) => x.id !== id);
  if (next.length === before.length) return false;
  state.settings.assets = next;
  state.settings.updatedAt = now;
  return true;
}

/**
 * Complete personal balance sheet in the main currency:
 *   liquid (cash, cards, bank, savings, crypto) + assets (property, car, gear, deposits) - liabilities (debts) = netWorth
 */
export function balanceSheet(state, today = '') {
  const base = state?.settings?.currency || 'MDL';
  const bal = accountBalances(state);
  let liquid = 0;
  for (const a of activeAccounts(state)) {
    const raw = (bal instanceof Map ? bal.get(a.id) : bal?.[a.id]) ?? 0;
    const cur = a.currency || base;
    if (cur === base) liquid += raw;
    else {
      const c = convert(raw, cur, base, state?.rates);
      if (c != null) liquid += c;
    }
  }

  let assetsTotal = 0;
  const assetItems = assetList(state).map((a) => {
    const inBase = assetValueInBase(state, a);
    if (inBase != null) assetsTotal += inBase;
    const delta = a.purchaseValue > 0 ? a.value - a.purchaseValue : 0;
    return { ...a, inBase, delta };
  });

  let liabilitiesTotal = 0;
  const debtItems = debtList(state).map((d) => {
    const st = debtStatus(state, d, today);
    const cur = st.currency || base;
    const inBase = cur === base ? st.left : convert(st.left, cur, base, state?.rates);
    if (inBase != null && !st.done) liabilitiesTotal += inBase;
    return { ...st, inBase };
  });

  const grossAssets = liquid + assetsTotal;
  const netWorth = grossAssets - liabilitiesTotal;
  const debtRatio = grossAssets > 0 ? liabilitiesTotal / grossAssets : 0;
  const liquidShare = grossAssets > 0 ? Math.max(0, liquid) / grossAssets : 0;

  return {
    base,
    liquid,
    assetsTotal,
    liabilitiesTotal,
    grossAssets,
    netWorth,
    debtRatio,
    liquidShare,
    assets: assetItems,
    debts: debtItems,
  };
}

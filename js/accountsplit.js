// Where your money is (Accounts): every open account in one of five groups, with the
// group totals in your main currency. Pure and tested (tests/accountsplit.test.js).
//   spending  what Safe to spend counts (forecast.js spendingIds), unless it's savings or crypto
//   savings   accounts marked as savings (and the Pay-yourself buffer when it isn't spending money)
//   business  work accounts
//   crypto    crypto accounts and coins
//   other     the rest (a card you don't spend from, a loan account…)
// A group's total can be below zero (an overdrawn card); its share of the bar is then 0.

export const GROUPS = [
  { id: 'spending', name: 'Spending money', hint: 'what Safe to spend counts' },
  { id: 'savings', name: 'Savings', hint: 'put away' },
  { id: 'business', name: 'Business', hint: 'work money' },
  { id: 'crypto', name: 'Crypto', hint: 'coins at today\'s prices' },
  { id: 'other', name: 'Other', hint: 'not counted as spending money' },
];

const isSaving = (a) => !!a.savings || a.kind === 'savings';

/** The group of one account. `spendIds` = forecast.js spendingIds(state, today). */
export function groupOf(account, spendIds) {
  if (account.kind === 'crypto') return 'crypto';
  if (isSaving(account)) return 'savings';
  if (spendIds.has(account.id)) return 'spending';
  if (account.kind === 'business') return 'business';
  return 'other';
}

/**
 * vals = model.js accountValues(state) (archived ones are left out here).
 * → { groups: [{ id, name, hint, total, share, accounts: [vals…] }] (only groups with accounts),
 *     total, missing: [vals without a rate] }
 */
export function moneySplit(vals, spendIds) {
  const by = new Map(GROUPS.map((g) => [g.id, { ...g, total: 0, share: 0, accounts: [] }]));
  const missing = [];
  let total = 0;
  for (const v of vals) {
    if (v.account.archived) continue;
    const g = by.get(groupOf(v.account, spendIds));
    g.accounts.push(v);
    if (v.inBase == null) { missing.push(v); continue; }
    g.total += v.inBase;
    total += v.inBase;
  }
  const groups = [...by.values()].filter((g) => g.accounts.length);
  const positive = groups.reduce((a, g) => a + Math.max(0, g.total), 0);
  for (const g of groups) g.share = positive > 0 ? Math.max(0, g.total) / positive : 0;
  return { groups, total, missing };
}

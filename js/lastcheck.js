// The one "last matched with the bank" day per account (pure, tested: tests/lastcheck.test.js).
// A reconciliation point (js/reconcile.js, a statement's closing balance, To check's
// "Matches ✓") or a reality check (settings.checkupLast, js/checkup.js) both mean you compared
// the account with the bank that day. Every place that asks "when was this last checked?"
// (the reconcile reminder, the reality check's schedule, To check, the forecast's freshness)
// reads this, so they never disagree.

/** The last day this account's balance was compared with the bank ('' = never). */
export function lastChecked(state, accountId) {
  let r = '';
  for (const p of state?.reconciliations || []) if (p && p.account === accountId && typeof p.date === 'string' && p.date > r) r = p.date;
  const c = state?.settings?.checkupLast?.[accountId];
  return typeof c === 'string' && c > r ? c : r;
}

/** Crypto and exchange accounts: their balance comes from the exchange, there is nothing to compare. */
export const noBankCheck = (a) => !a || a.kind === 'crypto' || (a.holdings || []).length > 0;

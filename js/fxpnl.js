// Multi-currency FX P&L & wallet cost basis (pure, tested: tests/fxpnl.test.js).
// Answers: "How much did exchange rates help or hurt my foreign wallets (USD, EUR...)
// vs. my actual saving, what is my average entry rate, and what did bank spreads cost?"
//
// All money amounts are integer bani; dates are YYYY-MM-DD strings.

import { pairRate, rateOnDay } from './fx.js';

function txBaseRate(state, t, cur) {
  const base = state?.settings?.currency || 'MDL';
  if (cur === base) return 1;
  if (t.currency === cur && t.rate > 0 && !(t.rate === 1 && t.base === t.amount)) return t.rate;
  if (t.currency === cur && Number.isInteger(t.base) && t.amount > 0 && t.base !== t.amount) return t.base / t.amount;
  const r = rateOnDay(state, cur, t.date);
  return r > 0 ? r : null;
}

/**
 * Walks every active foreign-currency fiat account chronologically using weighted-average
 * cost basis (in the main currency) to compute:
 *  - avgCostRate: weighted average acquisition rate of the remaining foreign balance
 *  - unrealized:  (liveValue - costBasis) in main-currency bani
 *  - realized:    realized FX gain/loss on outflows (all-time and for `year`)
 *  - spread:      implied conversion spread vs. official/mid rate on cross-currency transfers
 */
export function fxWalletSummary(state, today = '', { scope = 'year' } = {}) {
  const base = state?.settings?.currency || 'MDL';
  const year = String(today || '').slice(0, 4);
  const accounts = (state?.settings?.accounts || []).filter(
    (a) => a && !a.archived && a.currency && a.currency !== base && a.kind !== 'crypto' && !(a.holdings || []).length
  );
  const accById = new Map((state?.settings?.accounts || []).map((a) => [a.id, a]));
  const foreignIds = new Set(accounts.map((a) => a.id));

  // Chronological ledger of events touching foreign accounts.
  const txs = (state?.tx || [])
    .filter((t) => t && !t.deleted && (foreignIds.has(t.account) || foreignIds.has(t.from) || foreignIds.has(t.to)))
    .slice()
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || (a.createdAt || 0) - (b.createdAt || 0));

  const wallets = [];
  const inScope = (d) => scope === 'all' || !year || String(d || '').startsWith(year);

  for (const acc of accounts) {
    const cur = acc.currency;
    const liveRate = pairRate(cur, base, state.rates);
    // Starting balance priced at the earliest known rate on/before the first tx (else live).
    const firstDate = txs.find((t) => t.account === acc.id || t.from === acc.id || t.to === acc.id)?.date || today;
    const startRate = (firstDate ? rateOnDay(state, cur, firstDate) : null) || liveRate || 0;

    let qty = Number(acc.start) || 0; // foreign bani
    let basis = qty > 0 && startRate > 0 ? Math.round(qty * startRate) : 0; // base bani
    let realized = 0;
    let spread = 0;
    let conversions = 0;

    const addInflow = (amt, rate) => {
      if (!(amt > 0)) return;
      const r = rate > 0 ? rate : (qty > 0 ? basis / qty : liveRate || 0);
      if (qty < 0) {
        // Covering a negative balance first.
        const cover = Math.min(-qty, amt);
        qty += cover;
        const rem = amt - cover;
        if (rem > 0) {
          qty += rem;
          basis += Math.round(rem * r);
        }
      } else {
        qty += amt;
        basis += Math.round(amt * r);
      }
    };

    const takeOutflow = (amt, actualBase, date) => {
      if (!(amt > 0)) return;
      if (qty > 0) {
        const used = Math.min(qty, amt);
        const avg = basis / qty;
        const costOfUsed = Math.round(used * avg);
        if (actualBase != null && inScope(date)) {
          const shareActual = used === amt ? actualBase : Math.round((actualBase * used) / amt);
          realized += shareActual - costOfUsed;
        }
        basis = Math.max(0, basis - costOfUsed);
        qty -= amt;
        if (qty <= 0) basis = 0;
      } else {
        qty -= amt;
      }
    };

    for (const t of txs) {
      if (t.type === 'income' && t.account === acc.id) {
        addInflow(t.amount, txBaseRate(state, t, cur));
      } else if (t.type === 'expense' && t.account === acc.id) {
        const r = txBaseRate(state, t, cur);
        const actualBase = Number.isInteger(t.base) && t.currency === cur && !(t.rate === 1 && t.base === t.amount)
          ? t.base
          : (r ? Math.round(t.amount * r) : null);
        takeOutflow(t.amount, actualBase, t.date);
      } else if (t.type === 'transfer') {
        const fromAcc = accById.get(t.from);
        const toAcc = accById.get(t.to);
        if (t.to === acc.id) {
          const amtIn = Number.isInteger(t.toAmount) && t.toAmount > 0 ? t.toAmount : t.amount;
          // If transferred from the base currency account, `t.amount` IS the exact base cost paid!
          let paidBase = null;
          if (fromAcc?.currency === base && t.amount > 0) paidBase = t.amount;
          else if (Number.isInteger(t.base) && t.base > 0 && !(t.rate === 1 && t.base === t.amount)) paidBase = t.base;
          const r = paidBase && amtIn > 0 ? paidBase / amtIn : txBaseRate(state, t, cur);
          addInflow(amtIn, r);
          // Bank spread when buying foreign currency with base currency.
          if (fromAcc?.currency === base && paidBase > 0 && amtIn > 0) {
            const mid = rateOnDay(state, cur, t.date);
            if (mid > 0 && inScope(t.date)) {
              const fairBase = Math.round(amtIn * mid);
              const diff = paidBase - fairBase;
              if (diff > 0) spread += diff;
              conversions++;
            }
          }
        }
        if (t.from === acc.id) {
          const amtOut = t.amount;
          let gotBase = null;
          if (toAcc?.currency === base && Number.isInteger(t.toAmount) && t.toAmount > 0) gotBase = t.toAmount;
          else if (Number.isInteger(t.base) && t.base > 0 && !(t.rate === 1 && t.base === t.amount)) gotBase = t.base;
          else {
            const r = txBaseRate(state, t, cur);
            if (r) gotBase = Math.round(amtOut * r);
          }
          takeOutflow(amtOut, gotBase, t.date);
          // Bank spread when selling foreign currency into base currency.
          if (toAcc?.currency === base && gotBase > 0 && amtOut > 0) {
            const mid = rateOnDay(state, cur, t.date);
            if (mid > 0 && inScope(t.date)) {
              const fairBase = Math.round(amtOut * mid);
              const diff = fairBase - gotBase;
              if (diff > 0) spread += diff;
              conversions++;
            }
          }
        }
      }
    }

    const avgCostRate = qty > 0 && basis > 0 ? basis / qty : null;
    const marketValue = liveRate != null ? Math.round(qty * liveRate) : null;
    const costBasis = qty > 0 ? basis : (marketValue ?? 0);
    const unrealized = marketValue != null && qty > 0 ? marketValue - costBasis : 0;

    wallets.push({
      id: acc.id,
      name: acc.name || acc.id,
      currency: cur,
      balance: qty,
      avgCostRate,
      liveRate,
      costBasis,
      marketValue,
      unrealized,
      realized,
      spread,
      conversions,
    });
  }

  // Group roll-up by currency.
  const curMap = new Map();
  for (const w of wallets) {
    const g = curMap.get(w.currency) || { currency: w.currency, balance: 0, costBasis: 0, marketValue: 0, unrealized: 0, realized: 0, spread: 0, liveRate: w.liveRate };
    g.balance += w.balance;
    g.costBasis += w.costBasis;
    if (w.marketValue != null) g.marketValue += w.marketValue;
    g.unrealized += w.unrealized;
    g.realized += w.realized;
    g.spread += w.spread;
    curMap.set(w.currency, g);
  }
  const byCurrency = [...curMap.values()].map((g) => ({
    ...g,
    avgCostRate: g.balance > 0 && g.costBasis > 0 ? g.costBasis / g.balance : null,
  }));

  const totals = wallets.reduce((a, w) => {
    a.costBasis += w.costBasis;
    a.marketValue += w.marketValue ?? 0;
    a.unrealized += w.unrealized;
    a.realized += w.realized;
    a.spread += w.spread;
    return a;
  }, { costBasis: 0, marketValue: 0, unrealized: 0, realized: 0, spread: 0 });
  // What you paid above the fair rate (the spread) is already inside the gains and losses (they
  // start from what you really paid): taking it off again counted it twice.
  totals.netImpact = totals.unrealized + totals.realized;

  return { base, year, scope, wallets, byCurrency, totals };
}

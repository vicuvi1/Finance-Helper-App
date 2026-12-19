// Term Deposits (CDs) & Investments Portfolio (pure, tested: tests/portfolio.test.js).
// Reads structured `kind: 'deposit'` and `kind: 'investment'` items from `settings.assets`
// (synced item-by-item via settingstamp.js BY_ID). Money in integer bani; dates YYYY-MM-DD.

import { daysBetween } from './dates.js';
import { convert } from './fx.js';
import { assetList, assetValueInBase } from './assets.js';

export const COMPOUNDING = [
  { id: 'simple', label: 'Paid at maturity (simple)' },
  { id: 'monthly', label: 'Monthly compounding' },
  { id: 'annual', label: 'Yearly compounding' },
];

const num = (v, d = 0) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
};

const toBase = (state, cents, cur) => {
  const base = state?.settings?.currency || 'MDL';
  if (!cur || cur === base) return cents;
  const c = convert(cents, cur, base, state?.rates);
  return c != null ? c : null;
};

/**
 * Projects a fixed-term bank deposit / CD.
 * Returns null if `asset` is not a deposit or has no maturity/APR metadata.
 */
export function depositProjection(asset, today) {
  if (!asset || asset.kind !== 'deposit') return null;
  const principal = Math.max(0, Math.round(num(asset.value)));
  const apr = Math.max(0, Math.min(100, num(asset.apr)));
  const taxPct = Math.max(0, Math.min(50, num(asset.taxPct)));
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(asset.startDate || '') ? asset.startDate : (asset.acquiredAt || '');
  const maturityDate = /^\d{4}-\d{2}-\d{2}$/.test(asset.maturityDate || '') ? asset.maturityDate : '';
  const compounding = COMPOUNDING.some((c) => c.id === asset.compounding) ? asset.compounding : 'simple';

  if (!maturityDate || !startDate || maturityDate <= startDate) {
    // Still return a minimal annual-yield projection if APR is provided without dates.
    const grossYearly = Math.round(principal * (apr / 100));
    const taxYearly = Math.round(grossYearly * (taxPct / 100));
    const netYearly = grossYearly - taxYearly;
    return {
      principal,
      apr,
      taxPct,
      compounding,
      startDate: startDate || null,
      maturityDate: maturityDate || null,
      termDays: null,
      elapsedDays: null,
      daysToMaturity: null,
      progress: null,
      grossInterest: grossYearly,
      taxAmount: taxYearly,
      netInterest: netYearly,
      accruedNet: 0,
      maturityPayout: principal + netYearly,
      maturingSoon: false,
      matured: false,
      bank: asset.bank || '',
      autoRenew: !!asset.autoRenew,
    };
  }

  const termDays = Math.max(1, daysBetween(startDate, maturityDate));
  const years = termDays / 365;
  let grossFloat = 0;
  if (apr > 0 && principal > 0) {
    if (compounding === 'monthly') grossFloat = principal * (Math.pow(1 + apr / 100 / 12, years * 12) - 1);
    else if (compounding === 'annual') grossFloat = principal * (Math.pow(1 + apr / 100, years) - 1);
    else grossFloat = principal * (apr / 100) * years;
  }
  const grossInterest = Math.round(grossFloat);
  const taxAmount = Math.round(grossInterest * (taxPct / 100));
  const netInterest = grossInterest - taxAmount;

  const daysToMaturity = today ? daysBetween(today, maturityDate) : termDays;
  const elapsedRaw = today ? daysBetween(startDate, today) : 0;
  const elapsedDays = Math.max(0, Math.min(termDays, elapsedRaw));
  const progress = Math.min(1, Math.max(0, elapsedDays / termDays));
  const accruedNet = Math.round(netInterest * progress);

  return {
    principal,
    apr,
    taxPct,
    compounding,
    startDate,
    maturityDate,
    termDays,
    elapsedDays,
    daysToMaturity,
    progress,
    grossInterest,
    taxAmount,
    netInterest,
    accruedNet,
    maturityPayout: principal + netInterest,
    maturingSoon: daysToMaturity >= 0 && daysToMaturity <= 14,
    matured: daysToMaturity < 0,
    bank: asset.bank || '',
    autoRenew: !!asset.autoRenew,
  };
}

/**
 * Computes metrics for an investment holding (ETF, stock, bond lot).
 */
export function holdingMetrics(asset, state) {
  if (!asset || asset.kind !== 'investment') return null;
  const cur = asset.currency || state?.settings?.currency || 'MDL';
  const shares = Math.max(0, num(asset.shares));
  const avgCost = Math.max(0, Math.round(num(asset.avgCost)));
  const currentPrice = Math.max(0, Math.round(num(asset.currentPrice)));
  const dividends = Math.max(0, Math.round(num(asset.dividends)));

  const marketValue = shares > 0 && currentPrice > 0 ? Math.round(shares * currentPrice) : Math.max(0, Math.round(num(asset.value)));
  const costBasis = shares > 0 && avgCost > 0 ? Math.round(shares * avgCost) : Math.max(0, Math.round(num(asset.purchaseValue || marketValue)));
  const unrealizedGain = marketValue - costBasis;
  const unrealizedPct = costBasis > 0 ? unrealizedGain / costBasis : 0;
  const totalReturn = unrealizedGain + dividends;
  const totalReturnPct = costBasis > 0 ? totalReturn / costBasis : 0;

  return {
    id: asset.id,
    name: asset.name,
    ticker: String(asset.ticker || '').toUpperCase().trim(),
    broker: String(asset.broker || '').trim(),
    currency: cur,
    shares,
    avgCost,
    currentPrice,
    costBasis,
    marketValue,
    dividends,
    unrealizedGain,
    unrealizedPct,
    totalReturn,
    totalReturnPct,
    inBase: toBase(state, marketValue, cur),
    costInBase: toBase(state, costBasis, cur),
    dividendsInBase: toBase(state, dividends, cur),
  };
}

/**
 * Complete portfolio summary in the main currency across all deposits & investments.
 */
export function portfolioSummary(state, today = '') {
  const base = state?.settings?.currency || 'MDL';
  const all = assetList(state);

  const deposits = [];
  let depositPrincipalBase = 0;
  let depositAccruedBase = 0;
  let depositExpectedNetBase = 0;
  let weightedAprNum = 0;
  let weightedAprDen = 0;

  const investments = [];
  let investMarketBase = 0;
  let investCostBase = 0;
  let investDividendsBase = 0;

  for (const a of all) {
    const cur = a.currency || base;
    if (a.kind === 'deposit') {
      const proj = depositProjection(a, today);
      const principalBase = assetValueInBase(state, a);
      const accruedBase = proj ? toBase(state, proj.accruedNet, cur) : 0;
      const expectedNetBase = proj ? toBase(state, proj.netInterest, cur) : 0;
      if (principalBase != null) {
        depositPrincipalBase += principalBase;
        if (proj && proj.apr > 0 && !proj.matured) {
          weightedAprNum += principalBase * proj.apr;
          weightedAprDen += principalBase;
        }
      }
      if (accruedBase != null) depositAccruedBase += accruedBase;
      if (expectedNetBase != null) depositExpectedNetBase += expectedNetBase;
      deposits.push({ asset: a, ...proj, principalBase, accruedBase, expectedNetBase, currency: cur });
    } else if (a.kind === 'investment') {
      const m = holdingMetrics(a, state);
      if (m.inBase != null) investMarketBase += m.inBase;
      if (m.costInBase != null) investCostBase += m.costInBase;
      if (m.dividendsInBase != null) investDividendsBase += m.dividendsInBase;
      investments.push({ asset: a, ...m });
    }
  }

  deposits.sort((a, b) => {
    const da = a.daysToMaturity ?? 99999;
    const db = b.daysToMaturity ?? 99999;
    return da - db || (b.principalBase || 0) - (a.principalBase || 0);
  });
  investments.sort((a, b) => (b.inBase || 0) - (a.inBase || 0));

  const maturingSoon = deposits.filter((d) => d.maturingSoon);
  const upcomingMaturities = deposits.filter((d) => d.maturityDate && d.daysToMaturity != null && d.daysToMaturity >= 0 && d.daysToMaturity <= 365);
  const investGainBase = investMarketBase - investCostBase;
  const investTotalReturnBase = investGainBase + investDividendsBase;
  const investReturnPct = investCostBase > 0 ? investTotalReturnBase / investCostBase : 0;
  const weightedApr = weightedAprDen > 0 ? Math.round((weightedAprNum / weightedAprDen) * 100) / 100 : 0;

  return {
    base,
    hasPortfolio: deposits.length > 0 || investments.length > 0,
    deposits,
    depositPrincipalBase,
    depositAccruedBase,
    depositExpectedNetBase,
    weightedApr,
    maturingSoon,
    upcomingMaturities,
    investments,
    investMarketBase,
    investCostBase,
    investDividendsBase,
    investGainBase,
    investTotalReturnBase,
    investReturnPct,
    totalPortfolioBase: depositPrincipalBase + investMarketBase,
  };
}

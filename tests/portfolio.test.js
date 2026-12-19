import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addAsset, editAsset, balanceSheet } from '../js/assets.js';
import { depositProjection, holdingMetrics, portfolioSummary } from '../js/portfolio.js';

function makeState() {
  return {
    settings: {
      currency: 'MDL',
      accounts: [{ id: 'a1', name: 'Card', currency: 'MDL', kind: 'card', start: 500000 }],
      assets: [],
      debts: [],
    },
    tx: [],
    rates: { usd: { MDL: 18, EUR: 0.9, USD: 1 } },
  };
}

describe('Term Deposits (CDs) & Investments Portfolio (js/portfolio.js)', () => {
  it('projects Moldova bank term deposit with APR, 6% interest tax, accrued yield, and maturity countdown', () => {
    const s = makeState();
    const dep = addAsset(s, {
      kind: 'deposit',
      name: 'maib 12m Deposit',
      bank: 'maib',
      value: 10000000, // 100,000 MDL
      currency: 'MDL',
      apr: 6.5,
      taxPct: 6,
      startDate: '2026-01-01',
      maturityDate: '2027-01-01',
      compounding: 'simple',
    }, { id: 'dep-1', today: '2026-01-01' });

    const p = depositProjection(dep, '2026-12-25');
    // 365 days at 6.5% = 6,500 MDL gross; 6% tax = 390 MDL; net = 6,110 MDL
    assert.equal(p.termDays, 365);
    assert.equal(p.grossInterest, 650000);
    assert.equal(p.taxAmount, 39000);
    assert.equal(p.netInterest, 611000);
    assert.equal(p.maturityPayout, 10611000);
    assert.equal(p.daysToMaturity, 7);
    assert.equal(p.maturingSoon, true);
    assert.ok(p.accruedNet > 590000);

    // Monthly compounding earns more than simple
    const pm = depositProjection({ ...dep, compounding: 'monthly' }, '2026-12-25');
    assert.ok(pm.grossInterest > p.grossInterest);
  });

  it('tracks ETF / stock holdings with shares, cost basis, dividends, and FX conversion to MDL', () => {
    const s = makeState();
    const inv = addAsset(s, {
      kind: 'investment',
      name: 'Vanguard FTSE All-World',
      ticker: 'vwce',
      broker: 'IBKR',
      currency: 'EUR',
      shares: 10,
      avgCost: 11000, // €110
      currentPrice: 12500, // €125
      dividends: 2500, // €25
    }, { id: 'inv-1', today: '2026-06-01' });

    assert.equal(inv.ticker, 'VWCE');
    assert.equal(inv.value, 125000); // €1,250
    assert.equal(inv.purchaseValue, 110000); // €1,100

    const m = holdingMetrics(inv, s);
    assert.equal(m.unrealizedGain, 15000); // +€150
    assert.equal(m.totalReturn, 17500); // +€175 with dividends
    assert.equal(m.inBase, 2500000); // €1,250 * 20 MDL/EUR = 25,000 MDL

    // Edit price updates market value & balance sheet
    editAsset(s, 'inv-1', { currentPrice: 13000 }, { today: '2026-07-01' });
    assert.equal(s.settings.assets[0].value, 130000);
  });

  it('aggregates deposits and investments in portfolioSummary and integrates with balanceSheet', () => {
    const s = makeState();
    addAsset(s, {
      kind: 'deposit', name: 'MICB 6m', bank: 'MICB', value: 5000000, currency: 'MDL',
      apr: 6, taxPct: 6, startDate: '2026-01-01', maturityDate: '2026-07-02',
    }, { id: 'd1', today: '2026-01-01' });
    addAsset(s, {
      kind: 'investment', name: 'S&P 500', ticker: 'SPY', currency: 'USD',
      shares: 2, avgCost: 50000, currentPrice: 55000, dividends: 1000,
    }, { id: 'i1', today: '2026-01-01' });

    const pf = portfolioSummary(s, '2026-06-25');
    assert.equal(pf.hasPortfolio, true);
    assert.equal(pf.deposits.length, 1);
    assert.equal(pf.maturingSoon.length, 1);
    assert.equal(pf.weightedApr, 6);
    assert.equal(pf.investments.length, 1);
    assert.equal(pf.investMarketBase, 1980000); // $1,100 * 18 = 19,800 MDL
    assert.equal(pf.totalPortfolioBase, 5000000 + 1980000);

    const bs = balanceSheet(s, '2026-06-25');
    assert.equal(bs.assetsTotal, 5000000 + 1980000);
    assert.equal(bs.netWorth, 500000 + 5000000 + 1980000);
  });
});

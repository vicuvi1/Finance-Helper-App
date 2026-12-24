// Phase 5 tests: multi-currency FX P&L, average acquisition cost rate & bank spreads (js/fxpnl.js).
// Made-up numbers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { fxWalletSummary } from '../js/fxpnl.js';

function makeState() {
  const s = defaultState();
  s.settings.currency = 'MDL';
  s.settings.accounts.push({ id: 'usd1', name: 'USD Card', kind: 'card', currency: 'USD', start: 0, color: 2 });
  s.rates = {
    usd: { MDL: 18.0, EUR: 0.9 },
    history: {
      '2026-01-10': { MDL: 17.0, EUR: 0.92 },
      '2026-06-15': { MDL: 17.8, EUR: 0.91 },
      '2026-10-01': { MDL: 18.0, EUR: 0.9 },
    },
    fetchedAt: Date.now(),
  };
  return s;
}

test('fxWalletSummary computes weighted average cost rate and unrealized FX gain', () => {
  const s = makeState();
  // Earn $1,000 at 17.00 MDL, then $1,000 at 18.00 MDL → avg cost = 17.50 MDL.
  // At live rate 18.00 MDL, $2,000 is worth 36,000 MDL vs 35,000 MDL basis → +1,000 MDL unrealized.
  s.tx.push(
    { id: 't1', type: 'income', account: 'usd1', amount: 100000, currency: 'USD', rate: 17.0, base: 1700000, date: '2026-01-10', createdAt: 1 },
    { id: 't2', type: 'income', account: 'usd1', amount: 100000, currency: 'USD', rate: 18.0, base: 1800000, date: '2026-10-01', createdAt: 2 },
  );
  const res = fxWalletSummary(s, '2026-12-18');
  assert.equal(res.wallets.length, 1);
  const w = res.wallets[0];
  assert.equal(w.balance, 200000);
  assert.equal(Math.round(w.avgCostRate * 100), 1750);
  assert.equal(w.costBasis, 3500000);
  assert.equal(w.marketValue, 3600000);
  assert.equal(w.unrealized, 100000);
  assert.equal(res.totals.netImpact, 100000);
});

test('fxWalletSummary computes realized FX gain and bank spread on USD → MDL exchange', () => {
  const s = makeState();
  const mdlAcc = s.settings.accounts.find((a) => a.currency === 'MDL').id;
  // Receive $1,000 at 17.00 MDL (basis 17,000 MDL).
  // Convert $500 to MDL when official mid rate is 17.80 (fair = 8,900 MDL), bank gives 8,750 MDL:
  //  - cost of $500 = 8,500 MDL → realized FX gain = 8,750 - 8,500 = +250 MDL
  //  - bank spread = 8,900 - 8,750 = 150 MDL
  //  - remaining $500 basis = 8,500 MDL; live value at 18.00 = 9,000 MDL → unrealized = +500 MDL
  s.tx.push(
    { id: 't1', type: 'income', account: 'usd1', amount: 100000, currency: 'USD', rate: 17.0, base: 1700000, date: '2026-01-10', createdAt: 1 },
    { id: 't2', type: 'transfer', from: 'usd1', to: mdlAcc, amount: 50000, toAmount: 875000, currency: 'USD', date: '2026-06-15', createdAt: 2 },
  );
  const res = fxWalletSummary(s, '2026-12-18', { scope: 'year' });
  const w = res.wallets[0];
  assert.equal(w.balance, 50000);
  assert.equal(w.realized, 25000);
  assert.equal(w.spread, 15000);
  assert.equal(w.unrealized, 50000);
  // The realized +250 is already what the bank really gave (8,750), so the 150 spread is inside it:
  // the net effect is 500 + 250, not 500 + 250 − 150 (that took the spread off twice).
  assert.equal(res.totals.netImpact, 50000 + 25000);
});

test('fxWalletSummary returns empty cleanly when all accounts are in the main currency', () => {
  const s = defaultState();
  const res = fxWalletSummary(s, '2026-12-18');
  assert.equal(res.wallets.length, 0);
  assert.equal(res.totals.netImpact, 0);
});

test('buying dollars above the fair rate: the net effect is the spread once, not twice', async () => {
  const M = await import('../js/model.js');
  const s = M.defaultState();
  s.settings.accounts.push({ id: 'usdx', name: 'USD', kind: 'card', currency: 'USD', start: 0, holdings: [] });
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  s.rates = { usd: { MDL: 17.5 }, crypto: {}, history: { '2026-03-01': { MDL: 17.5 } }, fetchedAt: Date.now() };
  // 100 USD bought for 1,800 MDL when the fair price was 1,750: you are 50 MDL down, not 100.
  s.tx.push({ id: 'b1', type: 'transfer', amount: 180000, currency: 'MDL', rate: 1, base: 180000, date: '2026-03-01', from: 'card', to: 'usdx', toAmount: 10000, createdAt: 1, updatedAt: 1 });
  assert.equal(fxWalletSummary(s, '2026-03-10').totals.netImpact, -5000);
});

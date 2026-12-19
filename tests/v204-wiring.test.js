import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeState } from '../js/model.js';
import { addSubscription } from '../js/subtable.js';
import { addAsset } from '../js/assets.js';
import { nextSteps } from '../js/nextsteps.js';
import { headsUp, headsUpText } from '../js/headsup.js';
import { runReadTool } from '../js/ai.js';

function richState() {
  const s = normalizeState({ tx: [] });
  s.rates = { usd: { MDL: 18, EUR: 0.9, USD: 1 } };
  const acc = s.settings.accounts[0].id;
  // Income + spending for Age of Money
  s.tx.push(
    { id: 'in1', type: 'income', amount: 1500000, base: 1500000, currency: 'MDL', account: acc, category: 'salary', date: '2026-04-01', note: 'Salary' },
    { id: 'ex1', type: 'expense', amount: 100000, base: 100000, currency: 'MDL', account: acc, category: 'food', date: '2026-04-20', note: 'Shop 1' },
    { id: 'ex2', type: 'expense', amount: 100000, base: 100000, currency: 'MDL', account: acc, category: 'food', date: '2026-04-25', note: 'Shop 2' },
    { id: 'ex3', type: 'expense', amount: 100000, base: 100000, currency: 'MDL', account: acc, category: 'food', date: '2026-05-01', note: 'Shop 3' },
  );
  // Rollover envelope
  s.settings.budgets = [
    { id: 'env1', name: 'Car envelope', period: 'month', limit: 100000, cats: ['car'], tags: [], rollover: true, rolloverStart: '2026-04' },
  ];
  // Expiring free trial (2 days left from 2026-05-02)
  addSubscription(s, {
    name: 'Cloud Studio Pro', amount: 1999, currency: 'USD', account: acc,
    trial: true, trialEnds: '2026-05-04', cancelUrl: 'https://example.com/cancel',
  }, { id: 'sub-tr', today: '2026-05-02' });
  // Maturing term deposit (5 days left from 2026-05-02)
  addAsset(s, {
    kind: 'deposit', name: 'maib 6m Deposit', bank: 'maib', value: 5000000, currency: 'MDL',
    apr: 6.5, taxPct: 6, startDate: '2025-11-07', maturityDate: '2026-05-07',
  }, { id: 'dep-m', today: '2025-11-07' });
  // ETF holding
  addAsset(s, {
    kind: 'investment', name: 'VWCE', ticker: 'VWCE', broker: 'IBKR', currency: 'EUR',
    shares: 10, avgCost: 11000, currentPrice: 12000, dividends: 1500,
  }, { id: 'inv-1', today: '2026-01-10' });
  return s;
}

describe('v1.204 wiring: Home nextSteps, Heads-Up alerts, and AI Coach tools', () => {
  it('surfaces free trial kill-switch and maturing deposit in nextSteps and headsUp', () => {
    const s = richState();
    const steps = nextSteps(s, '2026-05-02');
    assert.ok(steps.some((x) => x.id.startsWith('trial:sub-tr:')), 'Home step for expiring free trial');
    assert.ok(steps.some((x) => x.id.startsWith('depmat:dep-m:')), 'Home step for maturing deposit');

    const hu = headsUp(s, '2026-05-02');
    assert.ok(hu.some((x) => x.kind === 'trial'), 'Heads-up includes trial');
    assert.ok(hu.some((x) => x.kind === 'deposit'), 'Heads-up includes maturing deposit');
    const txt = headsUpText(s, '2026-05-02', { html: false });
    assert.match(txt, /Free trial Cloud Studio Pro/);
    assert.match(txt, /Deposit maib 6m Deposit matures/);
  });

  it('exposes portfolio_and_deposits and envelopes_and_age READ tools in js/ai.js', () => {
    const s = richState();
    const pf = runReadTool(s, 'portfolio_and_deposits', {}, '2026-05-02');
    assert.equal(pf.deposits.count, 1);
    assert.equal(pf.deposits.items[0].maturing_soon, true);
    assert.equal(pf.investments.count, 1);
    assert.equal(pf.investments.items[0].ticker, 'VWCE');

    const env = runReadTool(s, 'envelopes_and_age', {}, '2026-05-02');
    assert.ok(env.age_of_money.days >= 20, 'Age of money computed');
    assert.equal(env.rollover_envelopes.length, 1);
    assert.equal(env.rollover_envelopes[0].carried_in, '1000'); // 1000 MDL carried from April
    assert.equal(env.rollover_envelopes[0].available, '2000');
    assert.equal(env.active_free_trials.length, 1);
    assert.equal(env.active_free_trials[0].urgent, true);
  });
});

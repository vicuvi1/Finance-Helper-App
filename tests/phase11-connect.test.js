// Phase 11 tests: AI coach read tools (balance_sheet, fx_wallets, debts_and_cards),
// Home nextSteps credit-card cycle/utilization nudges, and Telegram headsUp card alerts.
// Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { addAsset } from '../js/assets.js';
import { addDebt } from '../js/debts.js';
import { TOOLS, runReadTool, stepLabel } from '../js/ai.js';
import { nextSteps } from '../js/nextsteps.js';
import { headsUp, headsUpText } from '../js/headsup.js';

function richState() {
  const s = defaultState();
  s.settings.currency = 'MDL';
  s.settings.accounts[0].start = 1000000; // 10,000 MDL
  s.settings.accounts.push({ id: 'usd1', name: 'USD Card', kind: 'card', currency: 'USD', start: 0, color: 2 });
  s.rates = { usd: { MDL: 18.0, EUR: 0.9 }, history: { '2026-01-10': { MDL: 17.0, EUR: 0.92 } }, fetchedAt: Date.now() };
  s.tx.push({ id: 't1', type: 'income', account: 'usd1', amount: 100000, currency: 'USD', rate: 17.0, base: 1700000, date: '2026-01-10', createdAt: 1 });
  addAsset(s, { kind: 'vehicle', name: 'Sedan', value: 1000000, purchaseValue: 1100000, currency: 'EUR' }, { id: 'a1', today: '2026-12-01' });
  addDebt(s, { kind: 'card', name: 'Gama Card', balance: 1600000, payment: 400000, rate: 18, day: 20, limit: 2000000, statementDay: 5 }, { id: 'd1', ruleId: 'r1', today: '2026-12-18' });
  return s;
}

test('AI coach exposes balance_sheet, fx_wallets, and debts_and_cards read tools with accurate numbers', () => {
  const names = TOOLS.map((t) => t.name);
  assert.ok(names.includes('balance_sheet'));
  assert.ok(names.includes('fx_wallets'));
  assert.ok(names.includes('debts_and_cards'));
  assert.ok(stepLabel('balance_sheet'));
  assert.ok(stepLabel('fx_wallets'));
  assert.ok(stepLabel('debts_and_cards'));

  const s = richState();
  const bs = runReadTool(s, 'balance_sheet', {}, '2026-12-18');
  assert.equal(bs.other_assets, '200000'); // 10,000 EUR * 20 MDL
  assert.equal(bs.debts_and_cards, '16000');
  assert.equal(bs.assets[0].name, 'Sedan');

  const fx = runReadTool(s, 'fx_wallets', { scope: 'year' }, '2026-12-18');
  assert.equal(fx.unrealized_fx, '1000'); // $1,000 bought at 17 → worth 18 = +1,000 MDL
  assert.equal(fx.wallets[0].avg_cost_rate, 17);

  const dc = runReadTool(s, 'debts_and_cards', {}, '2026-12-18');
  assert.equal(dc.count, 1);
  assert.equal(dc.items[0].credit_card.utilization_pct, 80);
  assert.equal(dc.items[0].credit_card.days_to_due, 2);
});

test('Home nextSteps warns on credit card payment due soon and high utilization', () => {
  const s = richState();
  // Due in 2 days (Dec 20 vs Dec 18) → ccdue step.
  const stepsSoon = nextSteps(s, '2026-12-18', { max: 10 });
  assert.ok(stepsSoon.some((x) => x.id.startsWith('ccdue:d1:')));

  // Further from due date (Dec 10 vs Dec 20) with 80% utilization → ccutil step.
  const stepsHigh = nextSteps(s, '2026-12-10', { max: 10 });
  assert.ok(stepsHigh.some((x) => x.id.startsWith('ccutil:d1:')));
});

test('Telegram headsUp alerts on upcoming credit card due date when no recurring rule duplicates it', () => {
  const s = defaultState();
  s.settings.debts = [{ id: 'cc1', name: 'LiberCard', kind: 'card', balance: 1500000, asOf: '2026-12-01', rate: 18, payment: 300000, currency: 'MDL', day: 20, limit: 2000000, statementDay: 5, ruleId: null }];
  const items = headsUp(s, '2026-12-18');
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'card');
  assert.equal(items[0].utilPct, 75);
  const txt = headsUpText(s, '2026-12-18', { html: false });
  assert.match(txt, /LiberCard/);
  assert.match(txt, /75% of limit/);
});

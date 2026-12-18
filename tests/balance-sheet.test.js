// Phase 6 tests: credit card cycles, 0% installment plans, structured assets & balance sheet.
// Made-up numbers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { addDebt, debtStatus, creditCycle } from '../js/debts.js';
import { addAsset, updateAssetValue, removeAsset, balanceSheet, assetList } from '../js/assets.js';
import { mergeStates, toCloud } from '../js/sync.js';
import { settingsBase, stampSettings } from '../js/settingstamp.js';

test('creditCycle computes utilization, tone, next statement and days until due', () => {
  const s = defaultState();
  const card = addDebt(s, { kind: 'card', name: 'Gama Card', balance: 1500000, payment: 300000, rate: 18, day: 25, limit: 2000000, statementDay: 5 }, { id: 'd1', ruleId: 'r1', today: '2026-12-18' });
  const st = debtStatus(s, card, '2026-12-18');
  assert.ok(st.cycle);
  assert.equal(st.cycle.utilization, 0.75);
  assert.equal(st.cycle.utilizationTone, 'bad');
  assert.equal(st.cycle.available, 500000);
  assert.equal(st.cycle.nextDue, '2026-12-25');
  assert.equal(st.cycle.daysToDue, 7);
  assert.equal(st.cycle.nextStatement, '2027-01-05');

  const low = creditCycle({ kind: 'card', limit: 2000000, day: 10 }, 200000, '2026-12-18');
  assert.equal(low.utilizationTone, 'good');
  assert.equal(low.nextDue, '2027-01-10');
});

test('0% installment plan enforces 0% rate and exact payoff months', () => {
  const s = defaultState();
  const inst = addDebt(s, { kind: 'installment', name: 'Laptop 6x', balance: 1200000, payment: 200000, rate: 25, day: 15 }, { id: 'd2', ruleId: 'r2', today: '2026-12-18' });
  assert.equal(inst.rate, 0);
  const st = debtStatus(s, inst, '2026-12-18');
  assert.equal(st.isInstallment, true);
  assert.equal(st.months, 6);
  assert.equal(st.interestLeft, 0);
});

test('structured assets and full balanceSheet combine liquid + assets - debts and sync cleanly', () => {
  const s = defaultState();
  s.settings.currency = 'MDL';
  s.settings.accounts[0].start = 5000000; // 50,000 MDL liquid
  s.rates = { usd: { MDL: 18.0, EUR: 0.9 }, fetchedAt: Date.now() }; // 1 EUR = 20 MDL

  const base = settingsBase(s);
  addAsset(s, { kind: 'vehicle', name: 'Used Car', value: 1000000, purchaseValue: 1200000, currency: 'EUR' }, { id: 'as1', today: '2026-12-01', now: 1000 });
  updateAssetValue(s, 'as1', 950000, { today: '2026-12-18', now: 1200 });
  addDebt(s, { kind: 'loan', name: 'Bank loan', balance: 4000000, payment: 500000, rate: 10, day: 20 }, { id: 'd1', ruleId: 'r1', today: '2026-12-18', now: 1200 });
  stampSettings(s, base, 1200);

  const bs = balanceSheet(s, '2026-12-18');
  assert.equal(bs.liquid, 5000000);
  assert.equal(bs.assetsTotal, 19000000); // 9,500 EUR * 20 MDL = 190,000 MDL
  assert.equal(bs.liabilitiesTotal, 4000000);
  assert.equal(bs.netWorth, 5000000 + 19000000 - 4000000);
  assert.equal(bs.assets[0].delta, -250000);
  assert.equal(bs.assets[0].history.length, 2);

  // Sync merges assets across devices via BY_ID.
  const other = defaultState();
  const merged = mergeStates(other, toCloud(s, 'devA', 1200)).state;
  assert.equal(assetList(merged).length, 1);
  assert.equal(removeAsset(merged, 'as1'), true);
  assert.equal(assetList(merged).length, 0);
});

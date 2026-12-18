// Phase 17 tests: executive printable PDF financial statement (js/report.js).
// Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { addAsset } from '../js/assets.js';
import { addDebt } from '../js/debts.js';
import { reportData, reportSheets, reportHTML } from '../js/report.js';

test('reportData, reportSheets and reportHTML include Balance Sheet, FX impact and prior-period comparison', () => {
  const s = defaultState();
  s.settings.currency = 'MDL';
  s.settings.accounts[0].start = 2000000;
  s.settings.accounts.push({ id: 'usd1', name: 'USD Card', kind: 'card', currency: 'USD', start: 0, color: 2 });
  s.rates = { usd: { MDL: 18.0, EUR: 0.9 }, history: { '2026-11-10': { MDL: 17.5 } }, fetchedAt: Date.now() };
  s.tx.push(
    { id: 't0', type: 'income', account: s.settings.accounts[0].id, amount: 1500000, currency: 'MDL', rate: 1, base: 1500000, date: '2026-11-05', category: 'work', createdAt: 1 },
    { id: 't1', type: 'income', account: 'usd1', amount: 100000, currency: 'USD', rate: 17.5, base: 1750000, date: '2026-12-05', category: 'work', createdAt: 2 },
    { id: 't2', type: 'expense', account: s.settings.accounts[0].id, amount: 500000, currency: 'MDL', rate: 1, base: 500000, date: '2026-12-10', category: 'food', createdAt: 3 },
  );
  addAsset(s, { kind: 'property', name: 'Studio', value: 50000000, currency: 'MDL' }, { id: 'as1', today: '2026-12-10' });
  addDebt(s, { kind: 'card', name: 'Bank Card', balance: 400000, payment: 100000, rate: 18, day: 25, limit: 1000000 }, { id: 'd1', ruleId: 'r1', today: '2026-12-18' });

  const d = reportData(s, '2026-12', '2026-12', { today: '2026-12-18' });
  assert.ok(d.previous);
  assert.equal(d.previous.income, 1500000);
  assert.ok(d.balanceSheet);
  assert.equal(d.balanceSheet.assetsTotal, 50000000);
  assert.equal(d.balanceSheet.liabilitiesTotal, 400000);
  assert.ok(d.fx);
  assert.equal(d.fx.totals.unrealized, 50000);

  const sheets = reportSheets(s, d);
  assert.ok(sheets.some((sh) => sh.name === 'Balance sheet'));

  const html = reportHTML(d);
  assert.match(html, /Personal Financial Statement/);
  assert.match(html, /Balance sheet snapshot/);
  assert.match(html, /Multi-currency FX impact/);
  assert.match(html, /Studio/);
  assert.match(html, /40% used/);

  // Toggling sections off omits them cleanly.
  const trimmed = reportHTML(d, { sections: { balance: false, fx: false, accounts: false } });
  assert.doesNotMatch(trimmed, /Balance sheet snapshot/);
  assert.doesNotMatch(trimmed, /Multi-currency FX impact/);
  assert.doesNotMatch(trimmed, /Accounts now/);
});

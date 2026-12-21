import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { moveFxInfo, bulkTotals, tableNoteSuggestions } from '../js/logextras.js';
import { tableHTML } from '../js/logviews.js';
import { verifyBackupText, backupJSON } from '../js/store.js';
import { keyFromPassword, lockWithKey } from '../js/offsite.js';

function fxState() {
  const s = defaultState();
  s.settings.accounts.push({ id: 'usd', name: 'USD Card', kind: 'card', currency: 'USD', opening: 0 });
  s.rates = {
    usd: { MDL: 17.80, EUR: 0.92 },
    sources: { mdl: { name: 'National Bank of Moldova', date: '2026-12-20' } },
    history: {
      '2026-12-20': { MDL: 17.80, EUR: 0.92 },
    },
  };
  return s;
}

test('moveFxInfo computes arrival, intuitive rate, and BNM spread for USD -> MDL and MDL -> USD', () => {
  const s = fxState();
  // Selling $5,000 USD for 88,500 MDL -> implied 17.70 vs BNM 17.80 -> ~0.56% below BNM
  const usdToMdl = {
    id: 'm1', type: 'transfer', date: '2026-12-20',
    from: 'usd', to: 'wallet', currency: 'USD',
    amount: 5000_00, toAmount: 88500_00,
  };
  const info = moveFxInfo(s, usdToMdl);
  assert.ok(info);
  assert.equal(info.fromCur, 'USD');
  assert.equal(info.toCur, 'MDL');
  assert.equal(info.unitFrom, 'USD');
  assert.equal(info.unitTo, 'MDL');
  assert.ok(Math.abs(info.displayRate - 17.70) < 0.001);
  assert.ok(Math.abs(info.displayRef - 17.80) < 0.001);
  assert.equal(info.source, 'BNM');
  assert.ok(info.spreadPct > 0.5 && info.spreadPct < 0.6);
  assert.equal(info.diffToAmount, -500_00);

  // Buying $1,000 USD with 17,900 MDL -> display rate inverted to 1 USD = 17.90 MDL, worse than 17.80 BNM
  const mdlToUsd = {
    id: 'm2', type: 'transfer', date: '2026-12-20',
    from: 'wallet', to: 'usd', currency: 'MDL',
    amount: 17900_00, toAmount: 1000_00,
  };
  const info2 = moveFxInfo(s, mdlToUsd);
  assert.ok(info2);
  assert.equal(info2.unitFrom, 'USD');
  assert.equal(info2.unitTo, 'MDL');
  assert.ok(Math.abs(info2.displayRate - 17.90) < 0.001);
  assert.ok(info2.spreadPct > 0.5 && info2.spreadPct < 0.6);

  // Same-currency move returns null
  const same = { id: 'm3', type: 'transfer', date: '2026-12-20', from: 'wallet', to: 'card', currency: 'MDL', amount: 500_00 };
  assert.equal(moveFxInfo(s, same), null);
});

test('bulkTotals separates spending, refunds, income, loans, and moves accurately', () => {
  const list = [
    { id: '1', type: 'expense', amount: 300_00, base: 300_00 },
    { id: '2', type: 'income', refund: true, amount: 50_00, base: 50_00 },
    { id: '3', type: 'income', amount: 1000_00, base: 1000_00 },
    { id: '4', type: 'expense', notSpending: true, amount: 400_00, base: 400_00 },
    { id: '5', type: 'expense', loan: true, amount: 200_00, base: 200_00 },
    { id: '6', type: 'transfer', amount: 700_00, base: 700_00 },
  ];
  const tot = bulkTotals(list);
  assert.equal(tot.count, 6);
  assert.equal(tot.out, 250_00); // 300 - 50 refund; notSpending & loan excluded
  assert.equal(tot.inc, 1000_00); // refund excluded from income
  assert.equal(tot.net, 750_00);
  assert.equal(tot.loanOut, 200_00);
  assert.equal(tot.moves, 1);
  assert.equal(tot.moveTotal, 700_00);
});

test('tableNoteSuggestions ranks frequent notes across all types and trims blanks', () => {
  const s = defaultState();
  s.tx = [
    { id: '1', type: 'expense', date: '2026-12-01', note: 'Groceries' },
    { id: '2', type: 'expense', date: '2026-12-05', note: 'Groceries' },
    { id: '3', type: 'income', date: '2026-12-10', note: 'Client invoice' },
    { id: '4', type: 'transfer', date: '2026-12-12', note: '   ' },
    { id: '5', type: 'expense', date: '2026-12-15', note: 'Coffee' },
  ];
  const sug = tableNoteSuggestions(s);
  assert.deepEqual(sug, ['Groceries', 'Coffee', 'Client invoice']);
});

test('tableHTML renders semantic col classes, subcategory pill, FX move pill, and note datalist', () => {
  const s = fxState();
  s.settings.subcats = [{ id: 's-cafes', parent: 'food', name: 'Cafés & coffee', emoji: '☕' }];
  const list = [
    { id: 'e1', type: 'expense', date: '2026-12-20', category: 'food', sub: 's-cafes', account: 'wallet', currency: 'MDL', amount: 65_00, base: 65_00, note: 'Latte' },
    { id: 'm1', type: 'transfer', date: '2026-12-20', from: 'usd', to: 'wallet', currency: 'USD', amount: 1000_00, toAmount: 17700_00, base: 17800_00, note: '' },
  ];
  const html = tableHTML(s, list, { sort: { col: 'date', dir: -1 }, fmt: (c) => `${c / 100} MDL`, amountFirst: true });
  assert.match(html, /<col class="col-category">/);
  assert.match(html, /<col class="col-account col-account-wide">/);
  assert.match(html, /data-testid="tbl-sub-pill"[^>]*>› Cafés &amp; coffee</);
  assert.match(html, /data-testid="fx-move-pill"[^>]*>→ 17\s700 MDL · 17,7/);
  assert.match(html, /data-col="note" list="table-note-list"/);
});

test('verifyBackupText validates plain JSON, password-locked enc1 backups, and rejects wrong passwords/corrupt files', async () => {
  const s = defaultState();
  s.tx = [
    { id: 't1', type: 'expense', date: '2026-11-10', category: 'food', account: 'wallet', currency: 'MDL', amount: 50_00, base: 50_00, note: 'Bread' },
    { id: 't2', type: 'income', date: '2026-12-18', category: 'salary', account: 'card', currency: 'MDL', amount: 25000_00, base: 25000_00, note: 'Pay' },
  ];
  const plain = backupJSON(s);
  const okPlain = await verifyBackupText(plain);
  assert.equal(okPlain.ok, true);
  assert.equal(okPlain.encrypted, false);
  assert.equal(okPlain.records, 2);
  assert.equal(okPlain.earliest, '2026-11-10');
  assert.equal(okPlain.latest, '2026-12-18');

  // Encrypted backup using the exact offsite/enc1 box format (faster iter for test speed)
  const key = await keyFromPassword('my-strong-pass-123', { iter: 100000 });
  const sealed = JSON.stringify(await lockWithKey(plain, key));

  const needs = await verifyBackupText(sealed);
  assert.equal(needs.ok, false);
  assert.equal(needs.needsPin, true);
  assert.equal(needs.encrypted, true);

  const wrong = await verifyBackupText(sealed, 'wrong-password');
  assert.equal(wrong.ok, false);
  assert.equal(wrong.needsPin, true);

  const okEnc = await verifyBackupText(sealed, 'my-strong-pass-123');
  assert.equal(okEnc.ok, true);
  assert.equal(okEnc.encrypted, true);
  assert.equal(okEnc.records, 2);

  const bad = await verifyBackupText('not json at all');
  assert.equal(bad.ok, false);
  assert.equal(bad.encrypted, false);
});

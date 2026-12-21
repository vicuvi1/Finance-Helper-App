import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, accountBalances } from '../js/model.js';
import { moveFxInfo, bulkTotals, tableNoteSuggestions, accountRunningBalances, fxExchangeSummary } from '../js/logextras.js';
import { tableHTML } from '../js/logviews.js';
import { verifyBackupText, backupJSON } from '../js/store.js';
import { keyFromPassword, lockWithKey } from '../js/offsite.js';
import { isFxQuery, ratesText } from '../js/telegram.js';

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

test('accountRunningBalances matches accountBalances across start, income, expense, and cross-currency moves', () => {
  const s = fxState();
  s.settings.accounts.find((a) => a.id === 'wallet').start = 1000_00;
  s.tx = [
    { id: 't1', type: 'income', date: '2026-12-01', account: 'wallet', currency: 'MDL', amount: 500_00, base: 500_00, createdAt: 1 },
    { id: 't2', type: 'expense', date: '2026-12-02', account: 'wallet', currency: 'MDL', amount: 200_00, base: 200_00, createdAt: 2 },
    { id: 't3', type: 'transfer', date: '2026-12-03', from: 'usd', to: 'wallet', currency: 'USD', amount: 100_00, toAmount: 1770_00, base: 1780_00, createdAt: 3 },
    { id: 't4', type: 'expense', date: '2026-12-04', account: 'card', currency: 'MDL', amount: 999_00, base: 999_00, createdAt: 4 },
  ];
  const r = accountRunningBalances(s, 'wallet');
  assert.equal(r.currency, 'MDL');
  assert.equal(r.balances.get('t1'), 1500_00);
  assert.equal(r.balances.get('t2'), 1300_00);
  assert.equal(r.balances.get('t3'), 3070_00);
  assert.equal(r.balances.has('t4'), false);
  assert.equal(r.balances.get('t3'), accountBalances(s).wallet);
});

test('fxExchangeSummary aggregates currency pairs, weighted average rate, and total BNM spread', () => {
  const s = fxState();
  const list = [
    { id: 'm1', type: 'transfer', date: '2026-12-20', from: 'usd', to: 'wallet', currency: 'USD', amount: 1000_00, toAmount: 17700_00 },
    { id: 'm2', type: 'transfer', date: '2026-12-20', from: 'usd', to: 'wallet', currency: 'USD', amount: 1000_00, toAmount: 17500_00 },
    { id: 'e1', type: 'expense', date: '2026-12-20', account: 'wallet', currency: 'MDL', amount: 50_00 },
  ];
  const sum = fxExchangeSummary(s, list);
  assert.equal(sum.count, 2);
  assert.equal(sum.pairs.length, 1);
  assert.equal(sum.pairs[0].totalFrom, 2000_00);
  assert.equal(sum.pairs[0].totalTo, 35200_00);
  assert.ok(Math.abs(sum.pairs[0].weightedRate - 17.60) < 0.001);
  assert.equal(sum.totalSpreadBase, -400_00); // 35600 at 17.80 vs 35200 received
  assert.equal(sum.source, 'BNM');
});

test('tableHTML renders row actions, receipt/refund pills, +sub hint, and Running Balance column', () => {
  const s = fxState();
  s.settings.subcats = [{ id: 's-cafes', parent: 'food', name: 'Cafés & coffee', emoji: '☕' }];
  s.tx = [
    { id: 'r1', type: 'expense', date: '2026-12-20', category: 'food', account: 'wallet', currency: 'MDL', amount: 100_00, base: 100_00, note: 'Coffee', receipts: ['rc-1'] },
    { id: 'r2', type: 'income', refund: true, date: '2026-12-20', category: 'food', account: 'wallet', currency: 'MDL', amount: 30_00, base: 30_00, note: 'Refund' },
  ];
  const running = accountRunningBalances(s, 'wallet');
  const html = tableHTML(s, s.tx, { sort: { col: 'date', dir: -1 }, fmt: (c) => `${c / 100} MDL`, amountFirst: true, running });
  assert.match(html, /data-testid="row-edit"/);
  assert.match(html, /data-testid="row-dup"/);
  assert.match(html, /data-testid="tbl-receipt-btn"/);
  assert.match(html, /data-testid="tbl-refund-pill"/);
  assert.match(html, /data-testid="tbl-sub-add"/);
  assert.match(html, /<col class="col-bal">/);
  assert.match(html, /data-testid="row-bal"/);
});

test('Telegram isFxQuery and ratesText handle /fx, curs usd, and include 90-day range & verdict', () => {
  assert.equal(isFxQuery('/fx'), true);
  assert.equal(isFxQuery('/rates'), true);
  assert.equal(isFxQuery('curs usd'), true);
  assert.equal(isFxQuery('курс евро?'), true);
  assert.equal(isFxQuery('exchange rate'), true);
  assert.equal(isFxQuery('coffee 35'), false);

  const s = fxState();
  s.rates.history = {
    '2026-12-10': { MDL: 17.20, EUR: 0.92 },
    '2026-12-12': { MDL: 17.30, EUR: 0.92 },
    '2026-12-14': { MDL: 17.40, EUR: 0.92 },
    '2026-12-16': { MDL: 17.45, EUR: 0.92 },
    '2026-12-18': { MDL: 17.50, EUR: 0.92 },
    '2026-12-19': { MDL: 17.55, EUR: 0.92 },
  };
  const out = ratesText(s, '2026-12-20');
  assert.match(out, /1 USD = <b>17\.80 MDL<\/b>/);
  assert.match(out, /90d avg .*good to sell/);
  assert.match(out, /1 EUR = <b>/);
});

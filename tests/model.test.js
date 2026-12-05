import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV, toCSV } from '../js/csv.js';
import { importRows, exportRows, toTSV } from '../js/importer.js';
import {
  defaultState, normalizeState, monthSummary, accountBalances, splitIncome, jarStatus,
  goalStatus, yearOverview, insights, suggestCategory, categoryComparison, trend, NO_JAR,
} from '../js/model.js';
import { load, save, restoreJSON, backupJSON } from '../js/store.js';

const march = readFileSync(new URL('./fixtures/sample-month.csv', import.meta.url), 'utf8');

function withMarch() {
  const state = defaultState();
  const res = importRows(parseCSV(march), state);
  state.tx.push(...res.tx);
  return { state, res };
}

let n = 0;
const tx = (type, amount, date, extra = {}) => ({
  id: `t${++n}`, type, amount: amount * 100, date, createdAt: n,
  ...(type === 'transfer' ? {} : { account: 'wallet', category: type === 'income' ? 'work' : 'food' }),
  ...extra,
});

test('importing the March sheet gives the same totals as the sheet', () => {
  const { state, res } = withMarch();
  assert.equal(res.format, 'sheet');
  assert.equal(res.income, 2446500); // PROFIT (this month) 24 465
  assert.equal(res.expense, 660500); // SPENT (this month) 6 605
  assert.deepEqual(res.months, ['2026-03']);
  const s = monthSummary(state, '2026-03');
  assert.equal(s.net, 1786000); // TOTAL 17 860
});

test('import guesses categories from notes', () => {
  const { state } = withMarch();
  const cat = (note) => state.tx.find((t) => t.note === note).category;
  assert.equal(cat('checkers tournament'), 'competitions');
  assert.equal(cat('salary'), 'work');
  assert.equal(cat('from mom'), 'family');
  assert.equal(cat('freelance logo'), 'side');
  assert.equal(cat('gift for sister'), 'gifts');
  assert.equal(cat('karate belt'), 'sport');
  assert.equal(cat('netflix subscription'), 'subscriptions');
  assert.equal(cat('shampoo and soap'), 'hygiene');
  assert.equal(cat('XYZ'), 'other');
  assert.equal(cat('mom asked to buy, gift for'), 'family');
});

test('importing the same file twice adds nothing', () => {
  const { state } = withMarch();
  const again = importRows(parseCSV(march), state);
  assert.equal(again.tx.length, 0);
  assert.equal(again.duplicates, 34);
});

test('app CSV export round-trips through the importer', () => {
  const { state } = withMarch();
  state.tx.push(tx('transfer', 2000, '2026-03-31', { from: 'wallet', to: 'safe' }));
  const csv = toCSV(exportRows(state));
  const fresh = defaultState();
  const res = importRows(parseCSV(csv), fresh);
  assert.equal(res.format, 'app');
  assert.equal(res.tx.length, state.tx.length);
  fresh.tx.push(...res.tx);
  assert.deepEqual(accountBalances(fresh), accountBalances(state));
  assert.equal(importRows(parseCSV(csv), fresh).tx.length, 0);
});

test('a table copied out of the app (names, tabs) pastes back in', () => {
  const { state } = withMarch();
  state.tx.push(tx('transfer', 2000, '2026-03-31', { from: 'wallet', to: 'safe' }));
  const rows = exportRows(state);
  assert.deepEqual(rows[1].slice(0, 6), ['2026-03-01', 'Earned', '200', 'MDL', 'Competitions', 'Wallet']);
  assert.equal(rows.at(-1)[1], 'Move');
  const fresh = defaultState();
  const res = importRows(parseCSV(toTSV(rows)), fresh);
  assert.equal(res.tx.length, state.tx.length);
  fresh.tx.push(...res.tx);
  assert.deepEqual(accountBalances(fresh), accountBalances(state));
  const cats = (s) => s.tx.map((t) => t.category || '').sort().join();
  assert.equal(cats(fresh), cats(state));
});

test('rows pasted straight from the old Google Sheet import too', () => {
  const pasted = '4 martie 2026\t600MDL\tsalary + mom\t240MDL\tfood + bus\n5 martie 2026\t0MDL\t\t150MDL\t';
  const res = importRows(parseCSV(pasted), defaultState());
  assert.equal(res.income, 60000);
  assert.equal(res.expense, 39000);
});

test('balances follow income, expenses and transfers', () => {
  const state = defaultState();
  state.settings.accounts[1].start = 1000000; // 10 000 already in the safe
  state.tx.push(
    tx('income', 3800, '2026-10-01'),
    tx('expense', 300, '2026-10-02'),
    tx('transfer', 2660, '2026-10-02', { from: 'wallet', to: 'safe' }),
  );
  assert.deepEqual(accountBalances(state), { wallet: 84000, safe: 1266000, card: 0 });
});

test('smart split matches the sheet (3800 → 2660 / 380 / 380 / 380)', () => {
  const parts = splitIncome(defaultState(), 380000).map((p) => p.amount);
  assert.deepEqual(parts, [266000, 38000, 38000, 38000]);
});

test('jars: spending jars use income × pct, savings jar measures what you kept', () => {
  const state = defaultState();
  state.tx.push(
    tx('income', 10000, '2026-10-01'),
    tx('expense', 1500, '2026-10-03', { category: 'food' }), // living, budget 1000
    tx('expense', 200, '2026-10-03', { category: 'hygiene' }), // care, budget 1000
  );
  const jars = Object.fromEntries(jarStatus(state, '2026-10').map((j) => [j.jar.id, j]));
  assert.equal(jars.living.budget, 100000);
  assert.equal(jars.living.used, 150000);
  assert.equal(jars.living.left, -50000);
  assert.equal(jars.care.left, 80000);
  assert.equal(jars.savings.used, 830000);
  assert.equal(jars.savings.budget, 700000);
});

test('goal: pace from recent months and an ETA', () => {
  const state = defaultState();
  state.goals[0].target = 10000000; // 100 000
  state.goals[0].account = 'all';
  for (const m of ['07', '08', '09']) {
    state.tx.push(tx('income', 15000, `2026-${m}-05`), tx('expense', 5000, `2026-${m}-10`));
  }
  const g = goalStatus(state, '2026-10-09');
  assert.equal(g.current, 3000000);
  assert.equal(g.pace, 1000000);
  assert.equal(g.monthsLeft, 7);
  assert.equal(g.eta, '2027-05');

  // A gap of months with no records doesn't count as zero saving.
  const gap = defaultState();
  gap.goals[0].account = 'all';
  gap.tx.push(tx('income', 24465, '2026-03-05'), tx('expense', 6605, '2026-03-10'));
  const gg = goalStatus(gap, '2026-10-09');
  assert.equal(gg.pace, 1786000);
  assert.equal(gg.eta, '2027-03');

  state.goals[0].account = 'safe';
  assert.equal(goalStatus(state, '2026-10-09').current, 0);
});

test('year overview adds up the months', () => {
  const { state } = withMarch();
  const y = yearOverview(state, 2026);
  assert.equal(y.rows.length, 12);
  assert.equal(y.rows[2].income, 2446500);
  assert.equal(y.total.net, 1786000);
  assert.equal(trend(state, '2026-04', 3).map((r) => r.key).join(), '2026-02,2026-03,2026-04');
});

test('insights flag overspending and praise good saving', () => {
  const { state } = withMarch();
  const tips = insights(state, '2026-03', '2026-10-09');
  const titles = tips.map((t) => t.title);
  assert.ok(titles.some((t) => /kept 73% of your income/.test(t)), titles.join(' | '));
  // 3 500 gift + food etc. blow the 10% "food & transport" jar? No: income is
  // 24 465, so that jar has 2 446. Gifts+food+family+other = more than that.
  assert.ok(titles.some((t) => /Food & transport: over by/.test(t)), titles.join(' | '));
  assert.ok(titles.some((t) => /One expense is \d+% of the month/.test(t)));
  assert.ok(titles.some((t) => /no-spend days/.test(t)));
  assert.equal(tips[0].level, 'bad');
});

test('insights for an empty month nudge you to log', () => {
  const tips = insights(defaultState(), '2026-10', '2026-10-09');
  assert.equal(tips.length, 1);
  assert.match(tips[0].title, /Nothing logged/);
});

test('insights spot a category growing vs normal months', () => {
  const state = defaultState();
  for (const m of ['07', '08', '09']) state.tx.push(tx('expense', 1000, `2026-${m}-03`, { category: 'food' }));
  state.tx.push(tx('expense', 2000, '2026-10-03', { category: 'food' }), tx('income', 9000, '2026-10-01'));
  const tips = insights(state, '2026-10', '2026-10-09');
  assert.ok(tips.some((t) => /Food is up 100%/.test(t.title)));
  const cmp = categoryComparison(state, '2026-10');
  assert.equal(cmp[0].avg, 100000);
});

test('suggestCategory prefers your own history over keywords', () => {
  const state = defaultState();
  assert.equal(suggestCategory(state, 'Taxi home', 'expense'), 'transport');
  state.tx.push(tx('expense', 50, '2026-10-01', { note: 'Taxi home', category: 'fun' }));
  assert.equal(suggestCategory(state, 'taxi home', 'expense'), 'fun');
  assert.equal(suggestCategory(state, 'zzz', 'expense'), null);
});

test('short keywords match whole words only: salad is not sport, headphones are not a bill', () => {
  const state = defaultState();
  const guess = (note) => suggestCategory(state, note, 'expense');
  for (const note of ['salad', 'salata', 'salam']) assert.notEqual(guess(note), 'sport', note);
  for (const note of ['headphones', 'papa johns', 'japan trip', 'magazin']) assert.notEqual(guess(note), 'home', note);
  assert.notEqual(guess('barbecue'), 'fun');
  assert.notEqual(guess('facebook ads'), 'learning');
  // The words themselves still work.
  assert.equal(guess('sala de sport'), 'sport');
  assert.equal(guess('apa calda'), 'home');
  assert.equal(guess('gaz'), 'home');
  assert.equal(guess('phone bill'), 'home');
  assert.equal(guess('bus ticket'), 'transport');
  assert.equal(guess('autobus'), 'transport');
  assert.equal(guess('bar'), 'fun');
  assert.equal(guess('books'), 'learning');
});

test('storage survives bad data and backups restore', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  mem.set('finance-helper.state', '{broken');
  assert.equal(load(storage).tx.length, 0);
  const { state } = withMarch();
  assert.ok(save(state, storage));
  assert.equal(load(storage).tx.length, state.tx.length);
  const restored = restoreJSON(backupJSON(state));
  assert.equal(restored.tx.length, state.tx.length);
  assert.throws(() => restoreJSON('{"hello":1}'), /not a Finance Helper backup/);
  assert.throws(() => restoreJSON('nope'), /not JSON/);
});

test('normalizeState drops invalid transactions and fills missing settings', () => {
  const s = normalizeState({ tx: [{ id: 'a', type: 'expense', amount: 5, date: '2026-01-01' }, { id: 'b', type: 'x' }], settings: { currency: 'EUR' } });
  assert.equal(s.tx.length, 1);
  assert.equal(s.settings.currency, 'EUR');
  assert.equal(s.settings.jars.length, 4);
});

test('Excel export: a valid .xlsx with one tab per month and formulas', async () => {
  const { workbook, crc32, excelDate, safeSheetName } = await import('../js/xlsx.js');
  const { monthSheet, overviewSheet } = await import('../js/importer.js');
  const zlib = await import('node:zlib');
  const { state } = withMarch();
  const month = monthSheet(state, '2026-03');
  assert.equal(month.rows.length, 1 + 34 + 4);
  // A Subcategory column came in after Category, so the money is one column further (J).
  assert.deepEqual(month.rows[0].slice(2, 4), ['Category', 'Subcategory']);
  assert.equal(month.rows.at(-3)[9].v, 24465);
  assert.equal(month.rows.at(-2)[9].v, 6605);
  assert.match(month.rows.at(-3)[9].f, /^SUMIF\(B2:B35,"Earned",J2:J35\)$/);
  const bytes = workbook([{ name: '2026 Overview', ...overviewSheet(state, 2026) }, { name: 'March 2026', ...month }]);
  // Zip signature, and every stored file's CRC matches Node's own crc32.
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(crc32(new TextEncoder().encode('hello')), zlib.crc32('hello'));
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.includes('<sheet name="March 2026"'));
  assert.ok(text.includes('xl/worksheets/sheet2.xml'));
  assert.equal(excelDate('2026-03-01'), 46082);
  assert.equal(safeSheetName('a/b:c?'), 'a b c');
});

test('reads a real .xlsx (made by another program) and imports every month tab', async () => {
  const { readWorkbook, serialToISO } = await import('../js/xlsx-read.js');
  const { importWorkbook } = await import('../js/importer.js');
  const buf = readFileSync(new URL('./fixtures/sample-workbook.xlsx', import.meta.url));
  const sheets = await readWorkbook(buf);
  assert.deepEqual(sheets.map((s) => s.name), ['2026 Overview', 'Martie', 'Aprilie']);
  assert.equal(sheets[1].rows[1][0], '2026-03-01');
  assert.equal(sheets[1].rows[3][2], 'salary + mom');
  assert.equal(serialToISO(46082), '2026-03-01');
  const state = defaultState();
  const res = importWorkbook(sheets, state);
  const by = Object.fromEntries(res.sheets.map((s) => [s.name, s]));
  assert.equal(by['2026 Overview'].tx.length, 0);
  assert.equal(by.Martie.income, 80000);
  assert.equal(by.Martie.expense, 317500);
  assert.equal(by.Aprilie.tx.length, 5);
  assert.deepEqual(by.Aprilie.months, ['2026-04']);
});

test('our own .xlsx export reads back', async () => {
  const { readWorkbook } = await import('../js/xlsx-read.js');
  const { workbook } = await import('../js/xlsx.js');
  const { monthSheet } = await import('../js/importer.js');
  const { state } = withMarch();
  const sheets = await readWorkbook(workbook([{ name: 'March 2026', ...monthSheet(state, '2026-03') }]));
  assert.equal(sheets[0].rows[1][0], '2026-03-01');
  assert.equal(sheets[0].rows[1][1], 'Earned');
});

test('jars: business categories stay outside the jar budgets', () => {
  const state = defaultState();
  state.settings.categories.push({ id: 'fees', type: 'expense', name: 'Work fees', jar: 'growth' });
  state.tx.push(tx('income', 2000, '2026-10-04'), tx('expense', 6246, '2026-10-10', { category: 'fees' }));
  const growth = () => jarStatus(state, '2026-10').find((j) => j.jar.id === 'growth');
  assert.equal(growth().used, 624600);
  assert.match(insights(state, '2026-10', '2026-10-10').map((t) => t.text).join(' '), /Work fees is a work cost/);
  // Food over its jar gets no such hint.
  state.tx.push(tx('expense', 900, '2026-10-09'));
  assert.doesNotMatch(insights(state, '2026-10', '2026-10-10').map((t) => t.text).join(' '), /Food is a work cost/);
  state.settings.categories.find((c) => c.id === 'fees').jar = NO_JAR;
  assert.equal(growth().used, 0);
  // Still spending: the month is honest about it.
  assert.equal(monthSummary(state, '2026-10').expense, 624600 + 90000);
});

test('starter Safe goal counts the savings accounts, an edited one keeps its choice', () => {
  const old = defaultState();
  old.goals[0].account = 'all';
  assert.equal(normalizeState(JSON.parse(JSON.stringify(old))).goals[0].account, 'savings');
  old.goals[0].updatedAt = 5;
  assert.equal(normalizeState(JSON.parse(JSON.stringify(old))).goals[0].account, 'all');
});

test('set an account balance: quietly via the start, or as a record today', async () => {
  const { setBalance, accountBalances } = await import('../js/model.js');
  const state = defaultState();
  state.tx.push(tx('income', 1000, '2026-10-01'), tx('expense', 200, '2026-10-02'));
  assert.equal(accountBalances(state).wallet, 80000);
  const q = setBalance(state, 'wallet', 100000, { mode: 'start', now: 5 });
  assert.equal(q.diff, 20000);
  assert.equal(q.tx, null);
  assert.equal(accountBalances(state).wallet, 100000);
  assert.equal(state.settings.accounts.find((a) => a.id === 'wallet').start, 20000);
  assert.equal(monthSummary(state, '2026-10').expense, 20000); // reports unchanged
  const r = setBalance(state, 'wallet', 90000, { mode: 'record', date: '2026-10-10', id: 'adj', now: 6 });
  assert.equal(r.tx.type, 'expense');
  assert.equal(r.tx.amount, 10000);
  assert.equal(accountBalances(state).wallet, 90000);
  assert.equal(setBalance(state, 'wallet', 90000).diff, 0); // already right: nothing
});

test('an amount typed in USD from an MDL account: MDL record, USD kept (and owed, for a loan)', async () => {
  const { entryAmounts, typedAs, loanAmount } = await import('../js/model.js');
  assert.deepEqual(entryAmounts(5000, 'MDL', 'MDL', 1), { amount: 5000, orig: null, debt: null });
  const e = entryAmounts(1000, 'USD', 'MDL', 17.6);
  assert.equal(e.amount, 17600);
  assert.deepEqual(e.orig, { amount: 1000, currency: 'USD', rate: 17.6 });
  assert.equal(e.debt, null);
  const l = entryAmounts(1000, 'USD', 'MDL', 17.6, { loan: true });
  const t = { amount: l.amount, currency: 'MDL', orig: l.orig, debt: l.debt, loan: true };
  assert.deepEqual(loanAmount(t), { amount: 1000, currency: 'USD' });
  assert.equal(typedAs(t).currency, 'USD');
  assert.equal(typedAs({ amount: 5, currency: 'MDL' }), null);
});

test('switch an account to USD: balance converted, reports unchanged, history remembered', async () => {
  const { changeAccountCurrency, accountBalances } = await import('../js/model.js');
  const state = defaultState();
  const w = state.settings.accounts.find((a) => a.id === 'wallet');
  w.start = 176000; // 1 760 MDL
  state.tx.push(tx('income', 3520, '2026-10-01'), tx('expense', 352, '2026-10-02'));
  state.tx.push({ id: 'mv', type: 'transfer', amount: 17600, currency: 'MDL', from: 'wallet', to: 'safe', date: '2026-10-03', rate: 1, base: 17600, createdAt: 1, updatedAt: 1 });
  state.recurring.push({ id: 'r1', type: 'expense', amount: 1760, currency: 'MDL', account: 'wallet', every: 'month', start: '2026-10-01', updatedAt: 0 });
  const before = monthSummary(state, '2026-10');
  const safeBefore = accountBalances(state).safe;
  assert.equal(changeAccountCurrency(state, 'wallet', 'USD', 17.6, 9), 3);
  assert.equal(w.currency, 'USD');
  assert.equal(w.start, 10000); // 100 USD
  assert.equal(accountBalances(state).wallet, 10000 + 20000 - 2000 - 1000); // 270 USD
  assert.equal(accountBalances(state).safe, safeBefore); // the safe got its 176 MDL as before
  const after = monthSummary(state, '2026-10');
  assert.equal(after.income, before.income);
  assert.equal(after.expense, before.expense);
  const inc = state.tx.find((t) => t.type === 'income');
  assert.deepEqual([inc.currency, inc.amount, inc.orig.currency, inc.orig.amount], ['USD', 20000, 'MDL', 352000]);
  assert.equal(state.recurring[0].amount, 100);
  assert.equal(state.recurring[0].currency, 'USD');
  // And back: records typed in MDL return to exactly what they were.
  changeAccountCurrency(state, 'wallet', 'MDL', 1 / 17.6, 10);
  assert.equal(state.tx.find((t) => t.type === 'income').amount, 352000);
  assert.equal(state.tx.find((t) => t.type === 'income').orig, undefined);
});

test('card order: by kind until you move one, then yours (and new ones last)', async () => {
  const { orderedAccounts, moveAccountTo, moveAccountBy } = await import('../js/model.js');
  const state = defaultState(); // wallet (cash), safe (savings), card
  const ids = () => orderedAccounts(state).map((a) => a.id);
  assert.deepEqual(ids(), ['wallet', 'card', 'safe']);
  assert.ok(moveAccountTo(state, 'safe', 'wallet', 5));
  assert.deepEqual(ids(), ['safe', 'wallet', 'card']);
  assert.equal(state.settings.accounts.find((a) => a.id === 'safe').updatedAt, 5); // syncs
  assert.ok(moveAccountBy(state, 'safe', 1, 6));
  assert.deepEqual(ids(), ['wallet', 'safe', 'card']);
  assert.ok(moveAccountBy(state, 'safe', 1, 7));
  assert.deepEqual(ids(), ['wallet', 'card', 'safe']);
  assert.equal(moveAccountBy(state, 'safe', 1, 8), false); // already last
  state.settings.accounts.push({ id: 'new', name: 'New', kind: 'cash', currency: 'MDL' });
  assert.deepEqual(ids(), ['wallet', 'card', 'safe', 'new']);
  moveAccountTo(state, 'wallet', null, 9);
  assert.deepEqual(ids(), ['card', 'safe', 'new', 'wallet']);
});

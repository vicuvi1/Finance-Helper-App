import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeToSpend, safeLine } from '../js/safespend.js';
import { defaultState } from '../js/model.js';
import { formatMoney } from '../js/money.js';

const tx = (date, type, amount, extra = {}) => ({ id: `${date}-${type}-${amount}-${Math.random()}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', ...extra });

// Made-up numbers: 20 000 earned on the 1st, 10 000 on the card already.
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  s.settings.accounts.find((a) => a.id === 'safe').start = 5000000; // savings: never spending money
  s.tx.push(tx('2026-10-01', 'income', 2000000));
  s.recurring = [
    { id: 'net', type: 'expense', amount: 15000, currency: 'MDL', account: 'card', category: 'home', note: 'internet', every: 'month', start: '2026-09-14', lastDone: '2026-09-14' },
    { id: 'pay', type: 'income', amount: 2000000, currency: 'MDL', account: 'card', category: 'work', note: 'retainer', every: 'month', start: '2026-09-20', lastDone: '2026-10-01' },
  ];
  return s;
}

test('cards and cash, minus bills before payday and the savings plan, over the days left', () => {
  const s = state();
  // 70% of 20 000 = 14 000 to save; 4 000 of it already moved to the safe.
  s.tx.push(tx('2026-10-02', 'transfer', 400000, { from: 'card', to: 'safe' }));
  const r = safeToSpend(s, '2026-10-12');
  assert.equal(r.liquid, 1000000 + 2000000 - 400000); // 26 000 on the card
  assert.equal(r.payday, '2026-10-20');
  assert.equal(r.paydayFrom, 'retainer');
  assert.equal(r.days, 8);
  assert.deepEqual(r.bills.map((b) => b.label), ['internet']); // due 14 Oct
  assert.equal(r.savingsLeft, 1000000);
  // (26 000 - 150 - 10 000) / 8 = 1 981,25 → 1 981 a day.
  assert.equal(r.perDay, 198100);
  assert.equal(r.leftToday, 198100);
});

test("today's spending comes out of today's share; over it, tomorrow's share drops", () => {
  const s = state();
  s.tx.push(tx('2026-10-12', 'expense', 50000));
  let r = safeToSpend(s, '2026-10-12');
  const perDay = r.perDay;
  assert.equal(r.spentToday, 50000);
  assert.equal(r.leftToday, perDay - 50000); // the daily share stays the same during the day
  s.tx.push(tx('2026-10-12', 'expense', 300000));
  r = safeToSpend(s, '2026-10-12');
  assert.ok(r.leftToday < 0);
  assert.ok(r.tomorrow < perDay);
  const fmt = (c) => formatMoney(c, 'MDL');
  assert.match(safeLine(s, '2026-10-12', fmt), /over today's/);
});

test('no recurring income: until the end of the month; nothing safe when bills and savings eat it all', () => {
  const s = state();
  s.recurring = s.recurring.filter((x) => x.type !== 'income');
  let r = safeToSpend(s, '2026-10-12');
  assert.equal(r.payday, '2026-11-01');
  assert.equal(r.days, 20);
  assert.equal(r.paydayFrom, null);
  s.tx.push(tx('2026-10-05', 'expense', 1700000)); // a big purchase
  r = safeToSpend(s, '2026-10-12');
  assert.equal(r.perDay, 0);
  assert.ok(r.short > 0);
  // Only the savings plan is short: the bills are covered, and saving less would free a daily amount.
  assert.equal(r.billsCovered, true);
  assert.ok(r.ifSaveLess > 0);
  assert.ok(r.ifSaveLess <= Math.floor((r.pool + r.savingsLeft) / r.days));
  assert.match(safeLine(s, '2026-10-12', (c) => formatMoney(c, 'MDL')), /Bills are covered\. Savings come first/);
  s.tx.push(tx('2026-10-06', 'expense', 9000000)); // even the bills aren't covered now
  r = safeToSpend(s, '2026-10-12');
  assert.equal(r.billsCovered, false);
  assert.equal(r.ifSaveLess, 0);
  assert.match(safeLine(s, '2026-10-12', (c) => formatMoney(c, 'MDL')), /Nothing safe to spend/);
});

test('the bot adds it to expense replies and /today', async () => {
  const { loggedText, todayText } = await import('../js/telegram.js');
  const s = state();
  const t = tx('2026-10-12', 'expense', 3500, { note: 'coffee' });
  s.tx.push(t);
  assert.match(loggedText(s, t, '2026-10-12'), /Safe to spend today: <b>[\d\s ]+MDL<\/b> left/);
  assert.doesNotMatch(loggedText(s, t), /Safe to spend/); // without today (old callers): unchanged
  assert.match(todayText(s, '2026-10-12'), /Safe to spend today/);
});

test('a small repeating income (interest) is not payday: the stretch runs to the real salary', () => {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1200000;
  s.settings.jars.forEach((j) => { if (j.savings) j.pct = 0; });
  s.recurring = [
    { id: 'sal', type: 'income', amount: 2000000, currency: 'MDL', account: 'card', category: 'work', note: 'salary', every: 'month', start: '2026-11-05' },
    { id: 'int', type: 'income', amount: 5000, currency: 'MDL', account: 'card', category: 'other-in', note: 'interest', every: 'month', start: '2026-10-11' },
  ];
  const r = safeToSpend(s, '2026-10-10');
  assert.equal(r.payday, '2026-11-05');
  assert.equal(r.days, 26);
  assert.ok(r.perDay < 50000, `a day's share, not everything: ${r.perDay}`);
  // An income you marked as your pay is a payday whatever its size.
  s.recurring[1].pay = true;
  assert.equal(safeToSpend(s, '2026-10-10').payday, '2026-10-11');
});

test('income kept in a business account is already set aside: moving part to the card leaves it spendable', () => {
  const s = defaultState();
  s.settings.accounts.push({ id: 'biz', name: 'Biz', kind: 'business', currency: 'MDL', start: 0, holdings: [] });
  const t = (o) => ({ currency: 'MDL', rate: 1, base: o.amount, note: '', ...o });
  s.tx.push(t({ id: 'i1', type: 'income', amount: 2000000, date: '2026-10-02', account: 'biz', category: 'work' }));
  s.tx.push(t({ id: 'm1', type: 'transfer', amount: 600000, date: '2026-10-03', from: 'biz', to: 'card' }));
  const r = safeToSpend(s, '2026-10-10');
  assert.equal(r.savingsLeft, 0);
  assert.ok(r.perDay > 0, 'the 6 000 on the card can be spent');
});

test('a bill paid from a business account takes nothing from your spending money', () => {
  const s = defaultState();
  s.settings.accounts.push({ id: 'biz', name: 'Biz', kind: 'business', currency: 'MDL', start: 5000000, holdings: [] });
  s.settings.accounts.find((a) => a.id === 'card').start = 300000;
  s.settings.jars.forEach((j) => { if (j.savings) j.pct = 0; });
  s.recurring = [{ id: 'tax', type: 'expense', amount: 250000, currency: 'MDL', account: 'biz', category: 'other', note: 'work tax', every: 'month', start: '2026-10-20' }];
  const r = safeToSpend(s, '2026-10-10');
  assert.equal(r.billsTotal, 0);
  s.recurring[0].account = 'card';
  assert.equal(safeToSpend(s, '2026-10-10').billsTotal, 250000);
});

test('with no income rule, the last days of the month are not offered everything', () => {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 900000;
  s.settings.jars.forEach((j) => { if (j.savings) j.pct = 0; });
  const r = safeToSpend(s, '2026-10-30');
  assert.equal(r.payday, '2026-12-01', 'two days before the 1st: the stretch runs to the one after');
  assert.ok(r.days >= 7 && r.perDay < 900000 / 7 + 100);
  assert.equal(safeToSpend(s, '2026-10-10').payday, '2026-11-01');
});

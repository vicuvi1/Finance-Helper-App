// Deterministic generated examples, with no device data or network dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { accountBalances, defaultState } from '../js/model.js';
import { addDays, addMonths } from '../js/dates.js';
import { salaryDates } from '../js/payyourself.js';
import { nextOnDay } from '../js/payplan.js';
import { dueItems, upcomingItems, makeTx, recId } from '../js/recurring.js';
import { timeline } from '../js/timeline.js';
import { forecastDay } from '../js/planmath.js';
import { safeToSpend } from '../js/safespend.js';
import { monthCalendar } from '../js/moneycal.js';
import { withFee } from '../js/fees.js';

test('400 Gregorian years of late paydays and installments preserve every ban', () => {
  for (let i = 0; i < 4800; i++) {
    const month = addMonths('2000-01', i);
    const from = month + '-01';
    const end = addDays(addMonths(month, 1) + '-01', -1);
    const day = 29 + i % 2;
    const amount = 101 + i * 17;
    const pay = { amount, days: [day, 31], amounts: i % 3 ? [51, amount - 51] : undefined };
    const rows = salaryDates(pay, from, end);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].date, nextOnDay(from, day));
    assert.equal(rows[1].date, end);
    assert.equal(rows[0].amount + rows[1].amount, amount);
    assert.ok(rows.every(x => Number.isSafeInteger(x.amount)));
    const r = { id: 'pay', every: 'twice', start: from, days: pay.days, amount };
    const s = { recurring: [r] };
    const items = dueItems(s, end);
    s.tx = items.map(x => makeTx(r, x.date, { id: recId(r, x.date), now: 1 }));
    assert.equal(new Set(s.tx.map(x => x.id)).size, s.tx.length);
    assert.equal(s.tx.reduce((a, x) => a + x.amount, 0), amount * 2);
    assert.equal(dueItems(s, end).length, 0);
  }
});

test('transfers conserve money across positive, zero and negative balances', () => {
  const s = defaultState();
  const [a, b] = s.settings.accounts;
  for (let i = -500; i <= 500; i++) {
    a.start = i * 123;
    b.start = -i * 45;
    const amount = Math.abs(i * 123) || 1;
    s.tx = [{ type: 'transfer', from: a.id, to: b.id, date: '2028-01-01', amount, base: amount, currency: 'MDL' }];
    const bal = accountBalances(s);
    assert.equal(bal[a.id], a.start - amount);
    assert.equal(bal[b.id], b.start + amount);
    assert.equal(bal[a.id] + bal[b.id], a.start + b.start);
  }
});

test('a moved bill has the same cost exactly once in Plan, Calendar and Safe to spend', () => {
  for (let i = 0; i < 60; i++) {
    const s = defaultState();
    const month = addMonths('2026-01', i);
    const today = month + '-01';
    const slot = addMonths(month, 2) + '-05';
    const date = month + '-10';
    const amount = 100 + 13 * i;
    s.settings.fees = { fx: i / 10 };
    s.rates = { usd: { MDL: 18 } };
    s.recurring = [{ id: 'bill', type: 'expense', account: 'card', amount: 10, currency: 'USD',
      every: 'once', start: slot, overrides: { [slot]: { date, amount } } }];
    const cost = withFee(amount * 18, i / 1000, false);
    assert.equal(upcomingItems(s, today, 100).length, 1);
    assert.equal(safeToSpend(s, today).billsTotal, cost);
    assert.equal(monthCalendar(s, today, month).bills.left, cost);
    const t = timeline(s, today, { days: 15 });
    assert.equal(t.start - t.end, cost);
    assert.equal(forecastDay(t, 9).rows[0].amount, -cost);
  }
});

test('savings preserve wealth and respect the floor in every generated forecast', () => {
  const today = '2028-02-28';
  for (let i = 0; i < 100; i++) {
    const s = defaultState();
    s.settings.accounts.find(a => a.id === 'card').start = (i - 50) * 10123 - 100000;
    s.settings.jars.find(j => j.savings).pct = i + 1;
    s.tx = [{ account: 'card', category: 'work', type: 'income', date: '2028-01-12', amount: 100000, base: 100000 }];
    s.recurring = [{ id: 'pay', account: 'card', type: 'income', amount: i * 1023 + 10000, currency: 'MDL', every: 'month', start: '2028-02-29' }];
    const keep = (i % 5) * 10001;
    const t = timeline(s, today, { days: 60, keep });
    const off = timeline(s, today, { days: 60, save: false });
    for (const [j, p] of t.points.entries()) {
      assert.equal(p.total, off.points[j].total);
      for (const v of [p.value, p.total, p.low, p.high, p.bad]) assert.ok(Number.isSafeInteger(v));
      const d = forecastDay(t, j);
      const move = d.rows.find(e => e.kind === 'save');
      if (move) {
        assert.ok(move.amount < 0 && move.amount % 10000 === 0);
        assert.ok(d.closing >= keep);
      }
      assert.equal(d.opening + d.rows.reduce((a, x) => a + x.amount, 0), d.closing);
    }
  }
});

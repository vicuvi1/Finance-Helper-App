import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rolloverCarry, budgetProgress, makeBudget, kindCrossings } from '../js/budgets.js';
import { ageOfMoney, ageTier } from '../js/ageofmoney.js';

function baseState(tx = []) {
  return {
    settings: {
      currency: 'MDL',
      accounts: [{ id: 'a1', name: 'Card', currency: 'MDL', book: 'personal' }, { id: 'b1', name: 'Biz', currency: 'MDL', book: 'business' }],
      categories: [{ id: 'car', name: 'Car', type: 'expense' }, { id: 'food', name: 'Food', type: 'expense' }],
      budgets: [],
    },
    tx,
    rates: {},
  };
}

describe('Rollover envelopes (js/budgets.js)', () => {
  it('carries unspent monthly budget forward across months', () => {
    const state = baseState([
      { id: 't1', type: 'expense', amount: 40000, base: 40000, date: '2026-01-12', category: 'car', account: 'a1' }, // 400 MDL
      { id: 't2', type: 'expense', amount: 0, base: 0, date: '2026-02-05', category: 'car', account: 'a1' },
      { id: 't3', type: 'expense', amount: 180000, base: 180000, date: '2026-03-10', category: 'car', account: 'a1' }, // 1800 MDL
    ]);
    const b = { id: 'env-car', name: 'Car repair', period: 'month', limit: 100000, cats: ['car'], tags: [], rollover: true, rolloverStart: '2026-01' };
    // Jan: 1000 - 400 = +600 carry. Feb: 600 + 1000 - 0 = +1600 carry. Mar: 1000 + 1600 = 2600 available, spent 1800 => 800 left.
    assert.equal(rolloverCarry(state, b, '2026-03-15'), 160000);
    const p = budgetProgress(state, b, '2026-03-15');
    assert.equal(p.carried, 160000);
    assert.equal(p.available, 260000);
    assert.equal(p.left, 80000);
    assert.equal(p.level, 'ok');
  });

  it('clamps overspend carry to 0 and respects optional rolloverCap', () => {
    const state = baseState([
      { id: 't1', type: 'expense', amount: 250000, base: 250000, date: '2026-01-15', category: 'car', account: 'a1' },
    ]);
    const b = { id: 'env-car', name: 'Car', period: 'month', limit: 100000, cats: ['car'], tags: [], rollover: true, rolloverStart: '2026-01', rolloverCap: 150000 };
    // Jan overspent => carry clamped to 0. Feb unspent (+1000), Mar unspent (+2000 -> capped at 1500).
    assert.equal(rolloverCarry(state, b, '2026-02-10'), 0);
    assert.equal(rolloverCarry(state, b, '2026-04-10'), 150000);
  });

  it('leaves non-rollover budgets untouched and validates makeBudget rollover fields', () => {
    const state = baseState([]);
    const plain = makeBudget({ name: 'Food', limit: 50000, period: 'month', cats: ['food'] }, { id: 'b1' }).budget;
    assert.equal(plain.rollover, undefined);
    const p = budgetProgress(state, plain, '2026-04-10');
    assert.equal(p.carried, 0);
    assert.equal(p.available, 50000);

    const roll = makeBudget({ name: 'Car', limit: 100000, period: 'month', cats: ['car'], rollover: true, rolloverCap: 500000 }, { id: 'b2', today: '2026-04-10' }).budget;
    assert.equal(roll.rollover, true);
    assert.equal(roll.rolloverStart, '2026-04');
    assert.equal(roll.rolloverCap, 500000);

    state.settings.budgets = [{ ...roll, rolloverStart: '2026-03' }];
    state.tx.push({ id: 'x1', type: 'expense', amount: 170000, base: 170000, date: '2026-04-05', category: 'car', account: 'a1' });
    // Available = 2000, spent = 1700 => 85% => near crossing
    const cross = kindCrossings(state, '2026-04-10');
    assert.equal(cross.length, 1);
    assert.equal(cross[0].budget, 200000);
    assert.equal(cross[0].level, 80);
  });
});

describe('Age of Money (js/ageofmoney.js)', () => {
  it('returns null days when insufficient records exist', () => {
    const res = ageOfMoney(baseState([]), '2026-04-10');
    assert.equal(res.days, null);
    assert.equal(res.tier, 'none');
  });

  it('computes accurate FIFO age of money and 30-day trend', () => {
    const tx = [
      // Income 1 on Jan 1: 10 000 MDL
      { id: 'i1', type: 'income', amount: 1000000, base: 1000000, date: '2026-01-01', account: 'a1' },
      // Income 2 on Feb 1: 10 000 MDL
      { id: 'i2', type: 'income', amount: 1000000, base: 1000000, date: '2026-02-01', account: 'a1' },
      // 3 outflows in Jan (avg age ~15d)
      { id: 'e1', type: 'expense', amount: 200000, base: 200000, date: '2026-01-10', category: 'food', account: 'a1' }, // age 9
      { id: 'e2', type: 'expense', amount: 200000, base: 200000, date: '2026-01-16', category: 'food', account: 'a1' }, // age 15
      { id: 'e3', type: 'expense', amount: 200000, base: 200000, date: '2026-01-22', category: 'food', account: 'a1' }, // age 21
      // Outflows in late Feb still spending Jan 1 bucket (4000 left) then Feb 1 bucket!
      { id: 'e4', type: 'expense', amount: 200000, base: 200000, date: '2026-02-20', category: 'food', account: 'a1' }, // age 50 (Jan 1)
      { id: 'e5', type: 'expense', amount: 200000, base: 200000, date: '2026-02-25', category: 'food', account: 'a1' }, // age 55 (Jan 1)
      { id: 'e6', type: 'expense', amount: 200000, base: 200000, date: '2026-03-01', category: 'food', account: 'a1' }, // age 28 (Feb 1)
    ];
    const res = ageOfMoney(baseState(tx), '2026-03-02', { sample: 3 });
    // Last 3 outflows: ages 50, 55, 28 => avg = 44.33 => 44 days
    assert.equal(res.days, 44);
    assert.equal(res.tier, 'buffered');
    assert.equal(ageTier(44), 'buffered');
    // 30 days before 2026-03-02 is 2026-01-31 => last 3 outflows were 9, 15, 21 => avg 15 days => trend +29!
    assert.equal(res.prevDays, 15);
    assert.equal(res.trend, 29);
    assert.match(res.headline, /44 days ago/);
  });

  it('respects book filtering and ignores loans & notIncome', () => {
    const tx = [
      { id: 'i1', type: 'income', amount: 500000, base: 500000, date: '2026-01-01', account: 'a1' },
      { id: 'i2', type: 'income', amount: 900000, base: 900000, date: '2026-01-01', account: 'b1' },
      { id: 'i3', type: 'income', amount: 900000, base: 900000, date: '2025-01-01', account: 'a1', notIncome: true },
      { id: 'e1', type: 'expense', amount: 50000, base: 50000, date: '2026-01-11', category: 'food', account: 'a1' },
      { id: 'e2', type: 'expense', amount: 50000, base: 50000, date: '2026-01-11', category: 'food', account: 'a1' },
      { id: 'e3', type: 'expense', amount: 50000, base: 50000, date: '2026-01-11', category: 'food', account: 'a1' },
    ];
    const personal = ageOfMoney(baseState(tx), '2026-01-12', { book: 'personal' });
    assert.equal(personal.days, 10);
    const biz = ageOfMoney(baseState(tx), '2026-01-12', { book: 'business' });
    assert.equal(biz.days, null);
  });
});

// The currency conversion fee (js/fees.js) and where it is used. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fxFee, setFxFee, withFee, feeCost } from '../js/fees.js';
import { defaultState } from '../js/model.js';

const pay = { id: 'sal', type: 'income', pay: true, amount: 120000, currency: 'USD', account: 'card', category: 'family', note: 'Salary', every: '2weeks', start: '2026-10-01' };

test('fxFee: percent → fraction, missing or bad = none, at most 10%', () => {
  const s = defaultState();
  assert.equal(fxFee(s), 0);
  s.settings.fees = { fx: 1.5 };
  assert.equal(fxFee(s), 0.015);
  s.settings.fees = { fx: 40 };
  assert.equal(fxFee(s), 0.1);
  s.settings.fees = { fx: 'x' };
  assert.equal(fxFee(s), 0);
});

test('setFxFee keeps two decimals, clamps and stamps settings', () => {
  const s = defaultState();
  assert.equal(setFxFee(s, 1.234, 5), 1.23);
  assert.equal(s.settings.fees.fx, 1.23);
  assert.equal(s.settings.updatedAt, 5);
  assert.equal(setFxFee(s, -3, 6), 0);
  assert.equal(setFxFee(s, 99, 7), 10);
});

test('withFee: income shrinks, spending costs more, no fee = same', () => {
  assert.equal(withFee(100000, 0.015, true), 98500);
  assert.equal(withFee(100000, 0.015, false), 101500);
  assert.equal(withFee(100000, 0, true), 100000);
});

test('feeCost: only rules that change currency; 26 paydays a year for every 2 weeks', () => {
  const s = defaultState();
  s.settings.fees = { fx: 1 };
  const toBase = (c, cur) => (cur === 'USD' ? c * 18 : c);
  const same = { ...pay, id: 'mdl', currency: 'MDL', amount: 1000000 };
  const c = feeCost(s, [pay, same], toBase);
  assert.equal(c.perYear, Math.round(120000 * 18 * 0.01) * 26);
  assert.equal(c.perMonth, Math.round(c.perYear / 12));
  s.settings.fees = {};
  assert.deepEqual(feeCost(s, [pay], toBase), { perMonth: 0, perYear: 0 });
});

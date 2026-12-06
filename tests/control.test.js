// Control center cards (js/control.js). Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controlCards, controlScore } from '../js/control.js';
import { defaultState } from '../js/model.js';

const T = '2026-10-13';

test('a new install: pay guessed, no bills, nothing set by hand; the cards are in a fixed order', () => {
  const s = defaultState();
  const cards = controlCards(s, T);
  assert.deepEqual(cards.map((c) => c.id), ['pay', 'bills', 'fees', 'taxes', 'accounts', 'rules', 'automation', 'health']);
  const by = Object.fromEntries(cards.map((c) => [c.id, c]));
  assert.equal(by.pay.status, 'guess');
  assert.equal(by.bills.status, 'missing');
  assert.equal(by.health.status, 'missing');
  for (const c of cards) {
    assert.ok(c.title && c.summary, c.id);
    assert.ok(c.acts.length >= 1, c.id);
    for (const a of c.acts) assert.ok(a.label && a.act, `${c.id} ${a.label}`);
  }
  const sc = controlScore(cards);
  assert.equal(sc.total, 8);
  assert.ok(sc.set < sc.total);
});

test('USD pay landing on an MDL card asks for the conversion fee until it is set', () => {
  const s = defaultState();
  s.rates = { usd: { MDL: 18 }, history: {} };
  s.recurring = [{ id: 'sal', type: 'income', pay: true, amount: 120000, currency: 'USD', account: 'card', category: 'family', note: 'Salary', every: '2weeks', start: '2026-10-01' }];
  let fees = controlCards(s, T).find((c) => c.id === 'fees');
  assert.equal(fees.status, 'missing');
  assert.match(fees.summary, /no conversion fee is set/);
  assert.ok(fees.acts[0].primary);
  assert.ok(controlCards(s, T).find((c) => c.id === 'health').lines.some((l) => /conversion fee/.test(l)));
  s.settings.fees = { fx: 1.5 };
  const cards = controlCards(s, T);
  fees = cards.find((c) => c.id === 'fees');
  assert.equal(fees.status, 'set');
  assert.equal(fees.summary, 'Currency conversion: 1.5%');
  assert.ok(fees.lines.some((l) => /a month/.test(l) && /a year/.test(l)));
  assert.equal(cards.find((c) => c.id === 'pay').status, 'set');
});

test('a locked (sealed) state shows nothing', () => {
  assert.deepEqual(controlCards({ _sealed: true }, T), []);
});

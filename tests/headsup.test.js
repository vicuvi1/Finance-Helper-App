// Heads-up: bills and pay before they happen (js/headsup.js). Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headsUp, headsUpText, headsPrefs, setHeads, whenWords, headsAlertId } from '../js/headsup.js';
import { defaultState } from '../js/model.js';

const T = '2026-12-06';
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 300000; // 3 000 MDL on the card
  s.recurring = [
    { id: 'rent', type: 'expense', amount: 500000, currency: 'MDL', account: 'card', category: 'home', note: 'Rent', every: 'custom', unit: 'month', dom: 9, start: '2026-11-09', lastDone: '2026-11-09' },
    { id: 'net', type: 'expense', amount: 15000, currency: 'MDL', account: 'card', category: 'home', note: 'Internet', every: 'custom', unit: 'month', dom: 20, start: '2026-11-20', lastDone: '2026-11-20' },
    { id: 'sal', type: 'income', pay: true, amount: 120000, currency: 'USD', account: 'card', category: 'family', note: 'Salary', every: 'custom', unit: 'month', dom: 7, start: '2026-11-07', lastDone: '2026-11-07' },
  ];
  return s;
}

test('defaults: on, bills 3 days ahead, pay 1 day ahead; bad values are clamped', () => {
  assert.deepEqual(headsPrefs(defaultState()), { on: true, billDays: 3, payDays: 1 });
  const s = defaultState();
  s.settings.botHeads = { billDays: 99, payDays: 'x', on: false };
  assert.deepEqual(headsPrefs(s), { on: false, billDays: 14, payDays: 1 });
  setHeads(s, { on: true, billDays: 7 }, 42);
  assert.deepEqual(s.settings.botHeads, { on: true, billDays: 7, payDays: 1 });
  assert.equal(s.settings.updatedAt, 42);
});

test('salary tomorrow and rent in 3 days (card too short), internet later is left out', () => {
  const s = state();
  const list = headsUp(s, T);
  assert.deepEqual(list.map((x) => [x.kind, x.rule.id, x.days]), [['pay', 'sal', 1], ['bill', 'rent', 3]]);
  assert.deepEqual(list[1].short, { have: 300000, need: 200000 });
  const text = headsUpText(s, T);
  assert.match(text, /^🔔 <b>Heads-up<\/b>/);
  assert.match(text, /💵 Salary \+1\s200\sUSD into Card: <b>arrives tomorrow<\/b>\./);
  assert.match(text, /🧾 Rent −5\s000\sMDL from Card: <b>due in 3 days \(.+\)<\/b>\./);
  assert.match(text, /⚠️ Card has 3\s000\sMDL: move 2\s000\sMDL there first\./);
  assert.ok(!/Internet/.test(text));
  // Plain text for places without HTML.
  assert.ok(!/<b>/.test(headsUpText(s, T, { html: false })));
});

test('payday itself, and a late bill not logged', () => {
  const s = state();
  const list = headsUp(s, '2026-12-07');
  assert.equal(list.find((x) => x.kind === 'pay').days, 0);
  assert.match(headsUpText(s, '2026-12-07'), /Salary .*: <b>today<\/b>\. Tell me when it lands/);
  const late = headsUp(s, '2026-12-11').find((x) => x.rule.id === 'rent');
  assert.equal(late.days, -2);
  assert.match(headsUpText(s, '2026-12-11'), /Rent .*: <b>late since .+<\/b>/);
});

test('off, nothing coming, or locked data: no message', () => {
  const s = state();
  s.settings.botHeads = { on: false };
  assert.equal(headsUpText(s, T), null);
  assert.equal(headsUpText(defaultState(), T), null);
  assert.deepEqual(headsUp({ _sealed: true }, T), []);
});

test('a date changed by hand moves the heads-up; alert ids change as it gets closer', () => {
  const s = state();
  s.recurring[0].overrides = { '2026-12-09': { date: '2026-12-12' } };
  assert.ok(!headsUp(s, T).some((x) => x.rule.id === 'rent'));
  assert.equal(headsUp(s, '2026-12-10').find((x) => x.rule.id === 'rent').days, 2);
  assert.equal(whenWords(1, '2026-12-07'), 'tomorrow');
  const x = headsUp(state(), T)[0];
  assert.equal(headsAlertId(x), 'heads:sal:2026-12-07:tomorrow');
});

// Past & future (#journey): the past line, the line ahead, and a change. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { journey, journeyWords, cleanChange, isChanged, toScenario, sliderRange } from '../js/journey.js';
import { futureLine } from '../js/future.js';

const TODAY = '2026-11-15';
let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });

function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000; // 10 000
  for (const m of ['2026-08', '2026-09', '2026-10']) {
    s.tx.push(tx(`${m}-01`, 'income', 2000000)); // 20 000
    s.tx.push(tx(`${m}-10`, 'expense', 1500000)); // 15 000
  }
  return s;
}
const f = (c) => `${Math.round(c / 100)}`;

test('cleanChange keeps numbers sane and the buy in month 1-12', () => {
  assert.deepEqual(cleanChange({ income: '1200.4', spend: -300, buy: -5, buyIn: 40 }), { income: 1200, spend: -300, buy: 0, buyIn: 12 });
  assert.equal(cleanChange({}).buyIn, 3);
  assert.equal(isChanged({}), false);
  assert.equal(isChanged({ buy: 0, buyIn: 5 }), false);
  assert.equal(isChanged({ spend: -100 }), true);
  assert.deepEqual(toScenario({ buy: 500, buyIn: 2 }).oneOff, [{ month: 2, amount: 500, label: 'Big buy' }]);
});

test('the past is the month ends before this month; ahead starts today', () => {
  const j = journey(state(), TODAY);
  assert.deepEqual(j.past.map((p) => p.key), ['2026-08', '2026-09', '2026-10']);
  assert.equal(j.past.at(-1).value, 1000000 + 3 * 500000);
  assert.equal(j.ahead[0].key, '2026-11');
  assert.equal(j.now, j.ahead[0].value);
  assert.equal(j.ahead.length, 13);
  assert.equal(j.changed, null);
  assert.equal(j.diff, 0);
  // The same numbers as Plan's line.
  assert.equal(j.end, futureLine(state(), TODAY).end);
});

test('this year so far: earned, spent, kept', () => {
  const j = journey(state(), TODAY);
  assert.equal(j.year.earned, 6000000);
  assert.equal(j.year.spent, 4500000);
  assert.equal(j.year.kept, 1500000);
  assert.equal(j.year.months.length, 11);
});

test('a change draws a second line and the difference at the end', () => {
  const more = journey(state(), TODAY, { change: { spend: -200000 } }); // spend 2 000 less a month
  assert.ok(more.changed && more.changed.length === more.ahead.length);
  assert.ok(more.diff > 0);
  assert.equal(more.endChanged - more.end, more.diff);
  const buy = journey(state(), TODAY, { change: { buy: 3000000, buyIn: 2 } });
  assert.equal(buy.diff, -3000000);
});

test('longer spans carry the line on', () => {
  const j = journey(state(), TODAY, { years: 3 });
  assert.equal(j.years, 3);
  assert.equal(j.ahead.length, 37);
  assert.equal(journey(state(), TODAY, { years: 7 }).years, 1); // not a span: 1 year
});

test('sliders go half a usual month either way, at least 5 000', () => {
  assert.deepEqual(sliderRange({ income: 2000000, spent: 1500000 }), { income: 1000000, spend: 800000, step: 50000 });
  assert.deepEqual(sliderRange({ income: 0, spent: 0 }), { income: 500000, spend: 500000, step: 50000 });
});

test('the words say how it went, where it heads, and what the change does', () => {
  const j = journey(state(), TODAY, { change: { buy: 3000000, buyIn: 2 } });
  const w = journeyWords(j, f);
  assert.match(w.past, /^Since August 2026 your money went from 15000 to/);
  assert.equal(w.year, 'In 2026 so far you earned 60000, spent 45000 and kept 15000 (25% of what came in).');
  assert.match(w.ahead, /^If you go on like this: about \d+ by November 2027\. You keep about 5000 a month\.$/);
  assert.match(w.changed, /30000 less than going on like this\.$/);
  const empty = journeyWords(journey(defaultState(), TODAY), f);
  assert.equal(empty.year, 'Nothing logged in 2026 yet.');
  assert.match(empty.past, /^You have 0 today/);
});

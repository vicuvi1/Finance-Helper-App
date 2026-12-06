// The plan in a few words (js/planbrief.js): /plan, the Monday brief, the "money gets
// tight" alert and the coach's timeline_at. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import * as PB from '../js/planbrief.js';
import { timeline } from '../js/timeline.js';
import { addDays } from '../js/dates.js';

// Money texts use no-break spaces; the tests write plain ones.
const sp = (x) => (typeof x === 'string' ? x.replace(/[\u202f\u00a0]/g, ' ') : x);
const planText = (...a) => sp(PB.planText(...a));
const weekText = (...a) => sp(PB.weekText(...a));
const tightAlert = (...a) => { const r = PB.tightAlert(...a); return r && Object.fromEntries(Object.entries(r).map(([k, v]) => [k, sp(v)])); };
const { timelineAt, when, nth } = PB;

let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
const rule = (id, type, amount, start, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'home', note: id, every: 'month', start, ...extra });

// Monday 7 Dec 2026. 5 000 on the card, 20 000 in Safe, 100 lei a day of everyday spending.
const TODAY = '2026-12-07';
function state(card = 500000) {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = card + 100 * 10000;
  s.settings.accounts.find((a) => a.id === 'safe').start = 2000000;
  for (let d = 1; d <= 100; d++) s.tx.push(tx(addDays('2026-08-29', d), 'expense', 10000)); // Aug 30 → Dec 7
  return s;
}

test('day words: today, tomorrow, a weekday this week, else the date; ordinals', () => {
  assert.equal(when(TODAY, TODAY), 'today');
  assert.equal(when('2026-12-08', TODAY), 'tomorrow');
  assert.equal(when('2026-12-11', TODAY), 'Fri');
  assert.equal(when('2026-12-20', TODAY), '20 Dec');
  assert.deepEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-11', '2026-12-12', '2026-12-22', '2026-12-31'].map(nth), ['the 1st', 'the 2nd', 'the 3rd', 'the 11th', 'the 12th', 'the 22nd', 'the 31st']);
});

test('/plan: fine, the next income, the biggest bills, where spending money ends and the next round number, in 6 lines', () => {
  const s = state(2000000);
  s.recurring = [rule('Rent', 'expense', 450000, '2026-12-20'), rule('Internet', 'expense', 30000, '2026-12-22'), rule('Phone', 'expense', 15000, '2026-12-15'), rule('Gym', 'expense', 50000, '2026-12-18'), rule('Salary', 'income', 1200000, '2026-12-11')];
  const text = planText(s, TODAY);
  const lines = text.split('\n');
  assert.ok(lines.length <= 6, text);
  assert.match(lines[0], /Next 30 days/);
  assert.match(lines[1], /You're fine until 6 Jan/);
  assert.match(lines[2], /Next income: Salary \+12 000 MDL on Fri/);
  // The 3 biggest by amount, in date order; Phone (the smallest) is left out.
  assert.match(lines[3], /Biggest bills: Gym 500 18 Dec, Rent 4 500 20 Dec, Internet 300 22 Dec\./);
  const t = timeline(s, TODAY, { days: 30 });
  assert.match(lines[4], new RegExp(`about ${(Math.round(t.end / 100)).toLocaleString('fr-FR').replace(/ | /g, ' ')} MDL on cards and cash`));
  assert.match(lines[5], /^🎯 Next round number: [\d ]+ MDL in about \d+ months? \([A-Z][a-z]+ \d{4}\)\.$/);
  assert.doesNotMatch(text, /<b>/, 'plain by default');
  assert.match(planText(s, TODAY, { html: true }), /^<b>🗓 Next 30 days<\/b>/);
});

test('/plan: tight and running out are said first', () => {
  const s = state(500000);
  s.recurring = [rule('Rent', 'expense', 400000, '2026-12-20'), rule('Salary', 'income', 1200000, '2027-01-05')];
  const out = planText(s, TODAY);
  assert.match(out.split('\n')[1], /Money runs out around 20 Dec \(lowest −\d/);
  const s2 = state(500000);
  s2.recurring = [rule('Salary', 'income', 1200000, '2026-12-12')];
  // 5 000 − 5 days × 100 = 4 500 lowest, well above 5 days (500): fine.
  assert.match(planText(s2, TODAY).split('\n')[1], /fine/);
  const s3 = state(80000); // 800 − 4 × 100 = 400 on the 11th, under 5 days of spending (500)
  s3.recurring = [rule('Salary', 'income', 1200000, '2026-12-12')];
  assert.match(planText(s3, TODAY).split('\n')[1], /Money gets tight around Fri \(lowest 400 MDL\)/);
  assert.match(planText(state(), TODAY), /No income expected/);
});

test('the Monday brief: bills this week, the salary, on track', () => {
  const s = state(2000000);
  s.recurring = [rule('Rent', 'expense', 450000, '2026-12-11'), rule('Salary', 'income', 1200000, '2026-12-11'), rule('Later', 'expense', 10000, '2026-12-14')];
  assert.equal(weekText(s, TODAY), '📅 This week: 1 bill (Rent 4 500 Fri), Salary +12 000 Fri, on track.');
  assert.match(weekText(s, TODAY, { html: true }), /^<b>📅 This week<\/b>: /);
  const quiet = state(2000000);
  assert.equal(weekText(quiet, TODAY), '📅 This week: no bills, on track.');
  const short = state(100000);
  short.recurring = [rule('Rent', 'expense', 450000, '2026-12-10')];
  assert.match(weekText(short, TODAY), /money runs out Thu\.$/);
});

test('tight alert: when, how much from which savings account, and the same id the next day', () => {
  const s = state(200000);
  s.recurring = [rule('Rent', 'expense', 150000, '2026-12-10'), rule('Salary', 'income', 1200000, '2026-12-15')];
  // 2 000 − 3 × 100 − 1 500 = 200 on the 10th (under 500); lowest −200 on the 14th.
  const a = tightAlert(s, TODAY);
  assert.ok(a);
  assert.equal(a.date, '2026-12-10');
  assert.equal(a.lowDate, '2026-12-14');
  assert.equal(a.low, -20000);
  assert.equal(a.id, 'tight:2026-12-10', 'the day it gets tight');
  assert.equal(a.amount, 70000, 'back up to 5 days of spending (500) from −200, rounded up to 100 lei');
  assert.equal(a.from, 'safe');
  assert.equal(a.moveOn, '2026-12-08');
  assert.equal(a.title, 'Money gets tight on the 10th');
  assert.equal(a.body, 'Move 700 MDL from Safe on the 8th. Lowest point: −200 MDL on the 14th.');
  assert.match(a.text, /^⚠️ Money gets tight on the 10th\. Move 700 MDL/);
  // The next day (one more day of spending logged), it still gets tight on the 10th: same id, sent once.
  s.tx.push(tx('2026-12-08', 'expense', 10000));
  assert.equal(tightAlert(s, '2026-12-08').id, a.id);
});

test('tight alert: nothing when fine, and no savings big enough says how much is missing', () => {
  const fine = state(2000000);
  fine.recurring = [rule('Salary', 'income', 1200000, '2026-12-15')];
  assert.equal(tightAlert(fine, TODAY), null);
  const s = state(100000);
  s.settings.accounts.find((a) => a.id === 'safe').start = 5000;
  s.recurring = [rule('Rent', 'expense', 300000, '2026-12-09')];
  const a = tightAlert(s, TODAY);
  assert.equal(a.from, null);
  assert.equal(a.title, 'Money runs out on the 9th');
  assert.match(a.body, /^You'd need about [\d ]+ MDL more today\./);
  // Below zero without everyday spending history still counts.
  const empty = defaultState();
  empty.settings.accounts.find((x) => x.id === 'card').start = 10000;
  empty.recurring = [rule('Rent', 'expense', 50000, '2026-12-12')];
  const b = tightAlert(empty, TODAY);
  assert.equal(b.amount, 40000);
  assert.equal(b.date, '2026-12-12');
});

test('timelineAt: the forecast on one day for the coach', () => {
  const s = state(500000);
  s.recurring = [rule('Rent', 'expense', 300000, '2026-12-20')];
  const p = timelineAt(s, TODAY, '2026-12-20');
  assert.equal(p.date, '2026-12-20');
  assert.equal(p.spending, 500000 - 13 * 10000 - 300000);
  assert.equal(p.total, p.spending + 2000000);
  assert.ok(p.low <= p.spending && p.high >= p.spending);
  assert.deepEqual(p.events, [{ label: 'Rent', amount: -300000, all: -300000, kind: 'recurring' }]);
  assert.equal(p.lowest.date, '2026-12-20');
  assert.match(timelineAt(s, TODAY, '2026-12-01').error, /past/);
  assert.match(timelineAt(s, TODAY, 'soon').error, /YYYY-MM-DD/);
  assert.match(timelineAt(s, TODAY, '2028-12-01').error, /400 days/);
});

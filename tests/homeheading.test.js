// Home's "Where you're heading" tiles and the Safe to spend income hint (js/homeheading.js).
// Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { longCompare, milestones, goalProgress } from '../js/future.js';
import { longView } from '../js/yearplan.js';
import { headingTiles, goalWords, incomeHint } from '../js/homeheading.js';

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

test('heading tiles: the next round number with "in X time", the same as This year', () => {
  const s = state();
  const h = headingTiles(s, TODAY);
  const c = longCompare(s, TODAY, [], { years: 1 });
  const ms = milestones(c.far.points, { perMonth: c.pace.kept, upTo: Math.max(...c.base.points.map((p) => p.value)) });
  assert.equal(h.known, true);
  assert.equal(h.perMonth, 500000);
  assert.equal(h.milestone.amount, ms[0].amount);
  assert.equal(h.milestone.months, ms[0].months);
  assert.ok(h.milestone.months > 0);
  assert.match(h.milestone.words, /^in \d+ (month|year)/);
  assert.match(h.milestone.short, /^in \d+ (mo|yr)/);
});

test('heading tiles: no goal, then a goal ahead of the line; freedom from Your long view', () => {
  const s = state();
  assert.equal(headingTiles(s, TODAY).goal, null);
  const c = longCompare(s, TODAY, [], { years: 1 });
  const target = c.far.points[0].value + 1000000; // 10 000 more than now: reached soon
  s.settings.wealthGoal = { amount: target, date: '2030-01', updatedAt: 1 };
  const h = headingTiles(s, TODAY);
  const gp = goalProgress(c.far.points, s.settings.wealthGoal);
  assert.equal(h.goal.status, 'ahead');
  assert.equal(h.goal.months, gp.months);
  assert.equal(h.goal.amount, target);
  assert.match(goalWords(h.goal), /^ahead by \d+ (yr|mo)/);
  const fr = longView(s, TODAY).freedom;
  assert.equal(h.freedom.months, fr.months);
  assert.equal(h.freedom.target, 12);
});

test('heading tiles: nothing logged yet', () => {
  const h = headingTiles(defaultState(), TODAY);
  assert.equal(h.known, false);
  assert.equal(h.milestone, null);
  assert.equal(h.goal, null);
  assert.equal(h.freedom, null);
});

test('goalWords: every status in a few words', () => {
  assert.equal(goalWords(null), null);
  assert.equal(goalWords({ status: 'done' }), 'already there');
  assert.equal(goalWords({ status: 'on', months: 0 }), 'on track');
  assert.equal(goalWords({ status: 'ahead', months: 3 }), 'ahead by 3 mo');
  assert.equal(goalWords({ status: 'behind', months: 14 }), 'behind by 1 yr 2 mo');
  assert.equal(goalWords({ status: 'never' }), 'not within 10 years at your pace');
});

test('incomeHint: only when Safe to spend is low because the payday fell back to the 1st', () => {
  const s = state();
  const low = { paydayFrom: null, pool: 0, leftToday: 0, perDay: 0 };
  assert.equal(incomeHint(s, low).kind, 'no-rule');
  assert.match(incomeHint(s, low).text, /income days/);
  // Plenty left today: no hint even without an income rule.
  assert.equal(incomeHint(s, { paydayFrom: null, pool: 900000, leftToday: 30000, perDay: 30000 }), null);
  // A repeating income sets the payday: no hint.
  assert.equal(incomeHint(s, { ...low, paydayFrom: 'Salary' }), null);
  // An income rule exists but nothing comes in the next 45 days.
  s.recurring = [{ id: 'r1', type: 'income', amount: 2000000, currency: 'MDL', account: 'card', category: 'work', note: 'Made-up pay', every: 'month', start: '2027-03-01' }];
  assert.equal(incomeHint(s, low).kind, 'none-soon');
  s.recurring[0].paused = true;
  assert.equal(incomeHint(s, low).kind, 'no-rule');
});

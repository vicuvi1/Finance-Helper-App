// Home's "Where you're heading" tiles and the Safe to spend income hint (js/homeheading.js).
// Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { longCompare, milestones, goalProgress } from '../js/future.js';
import { longView } from '../js/yearplan.js';
import { nextMilestone } from '../js/future.js';
import {
  headingTiles, goalWords, incomeHint, milestoneProgress, headingLine, weekAhead,
  weekStart, headingSnap, logHeading, sinceLastWeek, changeWords,
} from '../js/homeheading.js';
import { todayText } from '../js/telegram.js';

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

test('milestone progress: from the last round number passed to the next', () => {
  assert.equal(milestoneProgress(9000000, 10000000, 5000000), 0.8); // 90k of 50k → 100k
  assert.equal(milestoneProgress(5000000, 10000000, 5000000), 0);
  assert.equal(milestoneProgress(4000000, 10000000, 5000000), 0); // never below 0
  assert.equal(milestoneProgress(12000000, 10000000, 5000000), 1); // never above 1
  assert.equal(milestoneProgress(9000000, 10000000, 0), 0); // no step known
  const h = headingTiles(state(), TODAY);
  const m = h.milestone;
  assert.ok(m.step > 0);
  assert.equal(m.from, m.amount - m.step);
  assert.equal(m.progress, milestoneProgress(h.now, m.amount, m.step));
  assert.ok(m.progress >= 0 && m.progress <= 1);
});

test('heading line for the bot and the widget: the next round number "in about" its time', () => {
  const s = state();
  const m = nextMilestone(s, TODAY);
  const line = headingLine(s, TODAY, (c) => `${c / 100}`);
  assert.equal(line, `🎯 Next: ${m.amount / 100} in about ${m.months} month${m.months === 1 ? '' : 's'}`);
  assert.equal(headingLine(defaultState(), TODAY, String), null);
  assert.equal(headingLine({ ...s, _sealed: true }, TODAY, String), null);
  // /today ends with it (the always-on bot and the snapshot reuse todayText).
  assert.match(todayText(s, TODAY), /\n🎯 Next: .+ in about \d+ months?$/);
});

test('next 7 days: bills, income and client invoices with totals, late first', () => {
  const s = state();
  s.recurring = [
    { id: 'net', type: 'expense', amount: 27000, currency: 'MDL', account: 'card', category: 'home', note: 'Made-up internet', every: 'month', start: '2026-10-18', lastDone: '2026-10-18' },
    { id: 'old', type: 'expense', amount: 10000, currency: 'MDL', account: 'card', category: 'home', note: 'Made-up late bill', every: 'month', start: '2026-10-12', lastDone: '2026-10-12' },
    { id: 'pay', type: 'income', amount: 2400000, currency: 'MDL', account: 'card', category: 'work', note: 'Made-up pay', every: 'month', start: '2026-10-20', lastDone: '2026-10-20' },
  ];
  s.people = [{ id: 'p1', name: 'Made-up client' }];
  s.invoices = [
    { id: 'i1', number: 'INV-1', client: 'p1', currency: 'MDL', sent: true, due: '2026-11-19', items: [{ amount: 500000 }] },
    { id: 'i2', number: 'INV-2', client: 'p1', currency: 'MDL', sent: true, due: '2026-12-30', items: [{ amount: 900000 }] }, // later than 7 days
    { id: 'i3', number: 'INV-3', client: 'p1', currency: 'MDL', sent: false, due: '2026-11-17', items: [{ amount: 100 }] }, // a draft
    { id: 'i4', number: 'INV-4', client: 'p1', currency: 'MDL', sent: true, due: '2026-11-01', items: [{ amount: 300000 }] }, // late
  ];
  const w = weekAhead(s, TODAY);
  assert.equal(w.bills, 37000);
  assert.equal(w.income, 2400000);
  assert.equal(w.invoices, 800000);
  assert.deepEqual(w.rows.map((r) => [r.kind, r.late]), [['invoice', true], ['bill', true], ['bill', false], ['invoice', false], ['income', false]]);
  assert.equal(w.rows.find((r) => r.kind === 'invoice').name, 'Made-up client');
});

test('since last week: weekly snapshots (first of the week stays, 8 kept) and the change in words', () => {
  assert.equal(weekStart('2026-11-15'), '2026-11-09'); // a Sunday → its Monday
  assert.equal(weekStart('2026-11-09'), '2026-11-09');
  const h = { known: true, now: 10000000, goal: { status: 'ahead', months: 2 }, freedom: { months: 6.04 } };
  const snap = headingSnap(h, '2026-11-15');
  assert.deepEqual(snap, { week: '2026-11-09', now: 10000000, ahead: 2, freedom: 6 });
  assert.equal(headingSnap({ known: false }, '2026-11-15'), null);
  let log = logHeading([], snap);
  assert.equal(log.length, 1);
  assert.equal(logHeading(log, { ...snap, now: 1 })[0].now, 10000000); // the week's first stays
  for (let i = 1; i <= 9; i++) log = logHeading(log, { ...snap, week: `2027-01-${String(i).padStart(2, '0')}` });
  assert.equal(log.length, 8);
  // A week later: +12k, one more month ahead, +0,3 months of freedom.
  const prev = [{ week: '2026-11-02', now: 8800000, ahead: 1, freedom: 5.7 }];
  const ch = sinceLastWeek(prev, h, '2026-11-15');
  assert.deepEqual(ch, { days: 7, now: 1200000, ahead: 1, freedom: 0.3 });
  assert.equal(sinceLastWeek([{ week: '2026-10-05', now: 1 }], h, '2026-11-15'), null); // too old
  assert.equal(sinceLastWeek([snap], h, '2026-11-15'), null); // only this week's
  assert.equal(changeWords('now', 1200000, (v) => `${v / 100000}k`), '+12k since last week');
  assert.equal(changeWords('now', -500000, (v) => `${v / 100000}k`), '−5k since last week');
  assert.equal(changeWords('ahead', 1), '+1 month ahead since last week');
  assert.equal(changeWords('ahead', -2), '2 months back since last week');
  assert.equal(changeWords('freedom', 0.3), '+0,3 months since last week');
  assert.equal(changeWords('now', 0), null);
  assert.equal(changeWords('ahead', null), null);
});

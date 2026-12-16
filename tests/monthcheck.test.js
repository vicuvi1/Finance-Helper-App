// The monthly check-in (js/monthcheck.js): the forecast remembered once a month,
// then last month's plan against what happened. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { timeline } from '../js/timeline.js';
import { mergeStates, toCloud } from '../js/sync.js';
import { nextSteps } from '../js/nextsteps.js';
import { recapText } from '../js/recap.js';
import { addDays } from '../js/dates.js';
import { snapshotFor, recordForecast, forecastLog, mergeForecastLog, checkMonth, checkinFor, checkinDue, KEEP } from '../js/monthcheck.js';

let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
const rule = (id, type, amount, start, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'home', note: id, every: 'month', start, ...extra });
const f = (c) => `${c / 100} MDL`;

// 10 000 on the card; 100 lei a day spent Aug 2 → Oct 31; rent 3 000 on the 20th, pay 20 000 on the 5th.
function forecastState() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000 + 91 * 10000;
  for (let d = 0; d < 91; d++) s.tx.push(tx(addDays('2026-08-02', d), 'expense', 10000));
  s.recurring = [rule('rent', 'expense', 300000, '2026-11-20'), rule('pay', 'income', 2000000, '2026-11-05')];
  return s;
}

test('snapshot: this month from the one forecast (end of month, income, spending)', () => {
  const s = forecastState();
  const today = '2026-11-01';
  const snap = snapshotFor(s, today);
  const t = timeline(s, today, { months: 0 });
  assert.equal(snap.month, '2026-11');
  assert.equal(snap.from, today);
  assert.equal(snap.income, 2000000);
  // Everyday spending for the 29 days left, each day's own share (js/spendshape.js), plus the rent.
  assert.equal(snap.spent, Math.round((t.months[0].everyday + 300000) / 100) * 100);
  assert.ok(Math.abs(t.months[0].everyday - t.daily * 29) <= t.daily); // still about the flat estimate
  assert.equal(snap.end, Math.round(t.months[0].total / 100) * 100);
  // Later in the month: what already happened counts in, the rest is forecast.
  s.tx.push(tx('2026-11-05', 'income', 2000000), tx('2026-11-06', 'expense', 50000));
  s.recurring[1].lastDone = '2026-11-05';
  const mid = snapshotFor(s, '2026-11-10');
  const t2 = timeline(s, '2026-11-10', { months: 0 });
  assert.equal(mid.income, 2000000);
  assert.equal(mid.spent, Math.round((50000 + t2.months[0].everyday + 300000) / 100) * 100);
  // Nothing to forecast, or a locked copy: no snapshot.
  assert.equal(snapshotFor(defaultState(), today), null);
  assert.equal(snapshotFor({ ...s, _sealed: true }, today), null);
});

test('recordForecast: once a month, settings stamped, a locked copy skipped, 24 months kept', () => {
  const s = forecastState();
  assert.equal(recordForecast(s, '2026-11-01', 111), true);
  assert.equal(s.settings.updatedAt, 111);
  assert.equal(forecastLog(s).length, 1);
  assert.equal(s.settings.forecastLog[0].at, 111);
  assert.equal(recordForecast(s, '2026-11-15', 222), false, 'the month already has its forecast');
  assert.equal(s.settings.forecastLog[0].from, '2026-11-01');
  assert.equal(recordForecast({ ...s, _sealed: true }, '2026-12-01'), false);
  const many = Array.from({ length: 30 }, (_, i) => ({ month: `20${24 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, from: '2024-01-01', end: 1, income: 1, spent: 1, at: 1 }));
  s.settings.forecastLog = many;
  assert.equal(recordForecast(s, '2026-12-01', 333), true);
  assert.equal(s.settings.forecastLog.length, KEEP);
  assert.equal(s.settings.forecastLog.at(-1).month, '2026-12');
});

test('merge: every month of both copies, the earlier forecast of a month wins, same result both ways', () => {
  const a = [{ month: '2026-10', from: '2026-10-01', end: 1, income: 1, spent: 1, at: 5 }, { month: '2026-11', from: '2026-11-03', end: 2, income: 2, spent: 2, at: 9 }];
  const b = [{ month: '2026-11', from: '2026-11-01', end: 3, income: 3, spent: 3, at: 7 }, { month: '2026-12', from: '2026-12-01', end: 4, income: 4, spent: 4, at: 8 }, { month: 'junk' }];
  const m = mergeForecastLog(a, b);
  assert.deepEqual(m.map((x) => [x.month, x.end]), [['2026-10', 1], ['2026-11', 3], ['2026-12', 4]]);
  assert.deepEqual(mergeForecastLog(b, a), m);
  // Through the real sync: phone and desktop end up with the same log.
  const local = defaultState();
  local.settings.forecastLog = a;
  const remote = defaultState();
  remote.settings.forecastLog = b;
  remote.settings.updatedAt = 1;
  const merged = mergeStates(local, toCloud(remote, 'phone')).state;
  assert.deepEqual(merged.settings.forecastLog, m);
});

// November: 10 000 on the card at the start, 20 000 came in, 10 000 spent.
function monthState(log) {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  s.tx.push(tx('2026-11-05', 'income', 2000000), tx('2026-11-10', 'expense', 700000), tx('2026-11-20', 'expense', 300000, { category: 'home' }));
  s.settings.forecastLog = log;
  return s;
}

test('check: above plan because spending was lower', () => {
  const s = monthState([{ month: '2026-11', from: '2026-11-01', end: 1700000, income: 2000000, spent: 1300000, at: 1 }]);
  const c = checkinFor(s, '2026-12-02', f);
  assert.equal(c.month, '2026-11');
  assert.equal(c.partial, false);
  assert.deepEqual(c.actual, { end: 2000000, income: 2000000, spent: 1000000 });
  assert.deepEqual(c.diff, { end: 300000, income: 0, spent: -300000 });
  assert.equal(c.tone, 'good');
  assert.equal(c.words, 'You ended 3000 MDL above plan: spending was 3000 MDL lower than expected.');
});

test('check: below plan in calm words, about as planned, other changes, no forecast', () => {
  const below = checkMonth(monthState([{ month: '2026-11', from: '2026-11-12', end: 2200000, income: 2200000, spent: 1000000, at: 1 }]), '2026-11', f);
  assert.equal(below.partial, true);
  assert.equal(below.diff.end, -200000);
  assert.equal(below.tone, 'close');
  assert.equal(below.words, 'You ended 2000 MDL below plan: less came in than expected (2000 MDL).');
  const way = checkMonth(monthState([{ month: '2026-11', from: '2026-11-01', end: 4000000, income: 4000000, spent: 1000000, at: 1 }]), '2026-11', f);
  assert.equal(way.tone, 'behind');
  const same = checkMonth(monthState([{ month: '2026-11', from: '2026-11-01', end: 2050000, income: 2000000, spent: 1000000, at: 1 }]), '2026-11', f);
  assert.equal(same.words, 'You ended November about where the plan said.');
  const other = checkMonth(monthState([{ month: '2026-11', from: '2026-11-01', end: 1500000, income: 2000000, spent: 1000000, at: 1 }]), '2026-11', f);
  assert.match(other.words, /^You ended 5000 MDL above plan\. Income and spending were close/);
  assert.equal(checkinFor(monthState([]), '2026-12-02'), null);
  // Default formatting: the main currency (short from 10k).
  assert.match(checkinFor(monthState([{ month: '2026-11', from: '2026-11-01', end: 1700000, income: 2000000, spent: 1300000, at: 1 }]), '2026-12-02').words, /^You ended 3\s000\sMDL above plan/);
});

test('Home step: the 1st to the 7th, until seen on this device', () => {
  const s = monthState([{ month: '2026-11', from: '2026-11-01', end: 1700000, income: 2000000, spent: 1300000, at: 1 }]);
  assert.ok(checkinDue(s, '2026-12-01'));
  assert.equal(checkinDue(s, '2026-12-08'), null);
  const steps = nextSteps(s, '2026-12-03', { demo: true, max: 20 });
  const step = steps.find((x) => x.id === 'plancheck:2026-11');
  assert.ok(step, 'the step is offered');
  assert.equal(step.act, 'plancheck-open');
  assert.match(step.text, /above plan/);
  assert.ok(!nextSteps(s, '2026-12-03', { demo: true, max: 20, hidden: { 'plancheck:2026-11': '2026-12-03' } }).some((x) => x.id === 'plancheck:2026-11'), 'Later hides it for today');
  s.meta.planCheckSeen = { '2026-11': 1 };
  assert.equal(checkinDue(s, '2026-12-03'), null);
  assert.ok(!nextSteps(s, '2026-12-03', { demo: true, max: 20 }).some((x) => x.id.startsWith('plancheck:')));
});

test('the bot recap says how the month went against the plan', () => {
  const s = monthState([{ month: '2026-11', from: '2026-11-01', end: 1700000, income: 2000000, spent: 1300000, at: 1 }]);
  assert.match(recapText(s, '2026-11'), /📐 Against the plan: You ended .* above plan/);
  assert.doesNotMatch(recapText(monthState([]), '2026-11'), /Against the plan/);
});

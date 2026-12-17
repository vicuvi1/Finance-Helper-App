// The local usage counter (js/usage.js): which screens you open, on this device only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteOpen, usageReport, setCounting, KEEP } from '../js/usage.js';
import { addDays } from '../js/dates.js';

const SCREENS = [{ id: 'home', name: 'Today', area: 'Home' }, { id: 'plan', name: 'Plan', area: 'Plan' }, { id: 'taxes', name: 'Taxes', area: 'Insights' }];
const T = '2026-12-17';

test('opens are counted per screen and day; old days fall away', () => {
  let u = noteOpen(null, 'home', addDays(T, -100));
  u = noteOpen(u, 'plan', addDays(T, -40));
  u = noteOpen(u, 'home', addDays(T, -2));
  u = noteOpen(u, 'home', T);
  u = noteOpen(u, 'home', T);
  u = noteOpen(u, 'plan', T);
  assert.equal(u.since, addDays(T, -100));
  assert.deepEqual(Object.keys(u.tabs.home).sort(), [addDays(T, -2), T]); // the day 100 days back is gone
  assert.equal(u.tabs.home[T], 2);
  assert.equal(noteOpen(u, '', T), u); // no screen: nothing changes
  const r = usageReport(u, T, SCREENS);
  assert.equal(r.tracked, KEEP);
  assert.equal(r.enough, true);
  assert.deepEqual(r.rows.map((x) => [x.id, x.opens, x.days]), [['home', 3, 2], ['plan', 1, 1], ['taxes', 0, 0]]);
  assert.equal(r.rows[0].share, 1);
  assert.equal(r.rows[1].last, T);
  assert.deepEqual(r.unused.map((x) => x.id), ['taxes']);
  assert.equal(r.total, 4);
});

test('nothing is called unused before two weeks of counting; switched off counts nothing', () => {
  let u = noteOpen(null, 'home', addDays(T, -3));
  let r = usageReport(u, T, SCREENS);
  assert.equal(r.tracked, 4);
  assert.equal(r.enough, false);
  assert.deepEqual(r.unused, []);
  u = setCounting(u, false, T);
  const same = noteOpen(u, 'plan', T);
  assert.equal(same.tabs.plan, undefined);
  r = usageReport(same, T, SCREENS);
  assert.equal(r.on, false);
  u = noteOpen(setCounting(u, true, T), 'plan', T);
  assert.equal(u.tabs.plan[T], 1);
  // No counter yet: an empty report, not an error.
  assert.equal(usageReport(null, T, SCREENS).total, 0);
  assert.equal(usageReport('junk', T, SCREENS).tracked, 0);
});

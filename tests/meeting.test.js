// The 5-minute money meeting. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, normalizeState } from '../js/model.js';
import { meetingSteps, meetingDue, markMeeting } from '../js/meeting.js';

test('five steps in order, each with a title and lines, on an empty app too', () => {
  const s = normalizeState(defaultState());
  const steps = meetingSteps(s, '2026-12-24');
  assert.deepEqual(steps.map((x) => x.id), ['stand', 'check', 'week', 'decide', 'next']);
  for (const x of steps) { assert.ok(x.title && typeof x.title === 'string', x.id); assert.ok(Array.isArray(x.lines)); assert.match(x.kicker, /of 5/); }
});

test('a bill due this week is in the week step; the meeting is due once a week', () => {
  const s = normalizeState(defaultState());
  s.recurring = [{ id: 'r1', type: 'expense', amount: 25000, currency: 'MDL', account: s.settings.accounts[0].id, category: 'bills', note: 'internet', every: 'month', start: '2026-12-26' }];
  const week = meetingSteps(s, '2026-12-24').find((x) => x.id === 'week');
  assert.match(week.title, /1 bill/);
  assert.ok(week.lines.some((l) => /internet/.test(l)));
  assert.equal(week.go.tab, 'plan');
  assert.equal(meetingDue(s, '2026-12-24'), true);
  markMeeting(s, '2026-12-24');
  assert.equal(s.meta.meetingWeek, '2026-12-21', 'the Monday of that week');
  assert.equal(meetingDue(s, '2026-12-27'), false);
  assert.equal(meetingDue(s, '2026-12-28'), true, 'the next Monday');
});

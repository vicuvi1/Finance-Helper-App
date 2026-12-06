import test from 'node:test';
import assert from 'node:assert/strict';
import { showOnHome, setShown, applyPreset, HOME_CARDS, CALM, noteSeen, noteUse, unusedCards } from '../js/homecards.js';
import { defaultState } from '../js/model.js';

test('everything shows until hidden; presets', () => {
  const s = defaultState();
  assert.ok(HOME_CARDS.every((c) => showOnHome(s, c.id)));
  setShown(s, 'jars', false, 5);
  assert.equal(showOnHome(s, 'jars'), false);
  assert.equal(s.settings.updatedAt, 5);
  setShown(s, 'jars', true, 6);
  assert.equal(showOnHome(s, 'jars'), true);
  applyPreset(s, 'calm', 7);
  assert.deepEqual(HOME_CARDS.filter((c) => showOnHome(s, c.id)).map((c) => c.id).sort(), [...CALM].sort());
  applyPreset(s, 'all', 8);
  assert.ok(HOME_CARDS.every((c) => showOnHome(s, c.id)));
});

test('what you use on Home: after 3 weeks, the cards drawn but never tapped', () => {
  const s = defaultState();
  let r = noteSeen(undefined, ['jars', 'networth', 'recent'], '2026-11-01');
  assert.equal(r.changed, true);
  assert.equal(r.use.since, '2026-11-01');
  assert.equal(noteSeen(r.use, ['jars'], '2026-11-02').changed, false); // nothing new: no save
  let use = noteUse(r.use, 'recent', '2026-11-03');
  use = noteUse(use, 'recent', '2026-11-04');
  assert.equal(use.taps.recent, 2);
  assert.equal(use.since, '2026-11-01');
  s.meta.homeUse = use;
  assert.deepEqual(unusedCards(s, '2026-11-20'), []); // not 3 weeks yet
  assert.deepEqual(unusedCards(s, '2026-11-22').map((c) => c.id), ['networth', 'jars']); // HOME_CARDS order
  assert.equal(unusedCards(s, '2026-11-22')[0].label, 'Net worth');
  setShown(s, 'jars', false, 9); // already hidden: not offered again
  assert.deepEqual(unusedCards(s, '2026-11-22').map((c) => c.id), ['networth']);
  s.meta.homeUse = { ...s.meta.homeUse, asked: '2026-11-22' }; // asked once: quiet for 60 days
  assert.deepEqual(unusedCards(s, '2027-01-10'), []);
  assert.deepEqual(unusedCards(s, '2027-01-21').map((c) => c.id), ['networth']);
});

test('the calmer-Home step: one nice-to-have that opens "Choose what Home shows"', async () => {
  const { nextSteps } = await import('../js/nextsteps.js');
  const s = defaultState();
  s.tx.push({ id: 't1', type: 'expense', amount: 1000, currency: 'MDL', rate: 1, base: 1000, date: '2026-11-21', category: 'food', account: 'cash', note: '' });
  s.meta.lastBackup = Date.now();
  s.meta.homeUse = { since: '2026-10-01', seen: { networth: 1, jars: 1, compare: 1 }, taps: {} };
  const step = nextSteps(s, '2026-11-22', { max: 50 }).find((x) => x.id.startsWith('homeuse:'));
  assert.ok(step);
  assert.equal(step.act, 'home-unused');
  assert.equal(step.level, 'nice');
  assert.match(step.text, /never opened .+ and 1 more/);
  assert.equal(nextSteps(s, '2026-11-22', { max: 50, demo: true }).some((x) => x.id.startsWith('homeuse:')), false);
  assert.equal(nextSteps(s, '2026-11-22', { max: 50, hidden: { [step.id]: '2026-11-22' } }).some((x) => x.id === step.id), false); // Later
});

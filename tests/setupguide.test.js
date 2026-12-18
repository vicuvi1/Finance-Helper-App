// Phase 8 tests: guided setup checklist (js/setupguide.js). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { setupChecklist } from '../js/setupguide.js';

test('setupChecklist reports progress on a fresh state and advances as pieces are configured', () => {
  const s = defaultState();
  const c0 = setupChecklist(s, '2026-12-18');
  assert.equal(c0.total, 6);
  assert.equal(c0.allDone, false);
  assert.equal(c0.next?.id, 'accounts');

  // Configure every milestone.
  s.settings.accounts[0].start = 100000;
  s.settings.spendFrom = [s.settings.accounts[0].id];
  s.settings.moneyFloor = 50000;
  s.recurring = [{ id: 'r1', type: 'expense', amount: 5000, every: 'month', paused: false }];
  s.settings.pay = { on: true };
  const cAll = setupChecklist(s, '2026-12-18', { cloudSignedIn: true, botLinked: true });
  assert.equal(cAll.done, 6);
  assert.equal(cAll.pct, 100);
  assert.equal(cAll.allDone, true);
  assert.equal(cAll.next, null);
});

test('setupChecklist safely returns empty when state is sealed', () => {
  const r = setupChecklist({ _sealed: true }, '2026-12-18');
  assert.equal(r.total, 0);
  assert.equal(r.steps.length, 0);
});

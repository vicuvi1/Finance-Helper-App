// Saved plans: named plans of dated steps next to the line as it is (js/plans.js). Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { savedPlans, addPlan, updatePlan, removePlan, duplicatePlan, addStep, updateStep, removeStep, toggleStep, stepsInOrder, planTotals, comparePlans, fromScenario, adoptOldPlans, MAX_PLANS, MAX_STEPS } from '../js/plans.js';
import { BY_ID } from '../js/settingstamp.js';

const TODAY = '2026-11-15';
let n = 0;
const tx = (date, type, amount) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1 });
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  for (const m of ['2026-08', '2026-09', '2026-10']) { s.tx.push(tx(`${m}-01`, 'income', 2000000)); s.tx.push(tx(`${m}-10`, 'expense', 1500000)); }
  return s;
}
let k = 0;
const id = () => `x${++k}`;
const opts = () => ({ id: id(), now: 1000, today: TODAY });

test('plans and steps: add, change, switch off, copy, remove; kept tidy and synced by id', () => {
  const s = state();
  assert.ok(BY_ID.includes('savedPlans'));
  const p = addPlan(s, { name: '  New flat  ' }, opts());
  assert.equal(p.name, 'New flat');
  assert.equal(p.on, true);
  assert.equal(p.updatedAt, 1000);
  addStep(s, p.id, { kind: 'move', name: 'Rent', from: '2027-03', monthly: -200000, oneOff: 500000, oneOffMonth: '2027-02' }, opts());
  addStep(s, p.id, { kind: 'raise', name: 'Raise', from: '2027-01', monthly: 300000 }, opts());
  let plan = savedPlans(s)[0];
  assert.equal(plan.steps.length, 2);
  assert.deepEqual(stepsInOrder(plan).map((x) => x.name), ['Raise', 'Rent']); // the raise in January, the move's cost in February
  assert.deepEqual(planTotals(plan), { monthly: 100000, oneOff: 500000, steps: 2 });
  const rent = plan.steps[0].id;
  updateStep(s, p.id, rent, { monthly: -250000 }, { now: 2000, today: TODAY });
  toggleStep(s, p.id, rent, { now: 3000, today: TODAY });
  plan = savedPlans(s)[0];
  assert.equal(plan.steps[0].monthly, -250000);
  assert.equal(plan.steps[0].on, false);
  assert.equal(plan.updatedAt, 3000);
  assert.deepEqual(planTotals(plan), { monthly: 300000, oneOff: 0, steps: 1 });
  const copy = duplicatePlan(s, p.id, { newId: id, now: 4000, today: TODAY });
  assert.equal(copy.name, 'New flat (copy)');
  assert.notEqual(copy.steps[0].id, plan.steps[0].id);
  updatePlan(s, copy.id, { on: false }, { now: 5000, today: TODAY });
  assert.equal(savedPlans(s)[1].on, false);
  removeStep(s, p.id, rent, { now: 6000, today: TODAY });
  assert.equal(savedPlans(s)[0].steps.length, 1);
  assert.equal(removePlan(s, p.id).name, 'New flat');
  assert.equal(savedPlans(s).length, 1);
  assert.equal(updateStep(s, 'nope', 'x', {}, { today: TODAY }), null);
  // Limits.
  for (let i = 0; i < MAX_PLANS + 2; i++) addPlan(s, { name: `P${i}` }, opts());
  assert.equal(savedPlans(s).length, MAX_PLANS);
  const full = savedPlans(s)[1].id;
  for (let i = 0; i < MAX_STEPS + 3; i++) addStep(s, full, { kind: 'buy', oneOff: 10000, oneOffMonth: '2027-01' }, opts());
  assert.equal(savedPlans(s).find((x) => x.id === full).steps.length, MAX_STEPS);
});

test('comparePlans: each plan is its own line; a raise lifts it, a cost lowers it, by exactly that much', () => {
  const s = state();
  const none = comparePlans(s, TODAY);
  assert.deepEqual(none.rows, []);
  assert.equal(none.base.points.length, 13);
  const a = addPlan(s, { name: 'Raise' }, opts());
  addStep(s, a.id, { kind: 'raise', from: '2026-12', monthly: 300000 }, opts()); // +3 000 from next month: 12 months
  const b = addPlan(s, { name: 'Car' }, opts());
  addStep(s, b.id, { kind: 'car', from: '2027-05', monthly: -100000, oneOff: 4000000, oneOffMonth: '2027-05' }, opts()); // −1 000 for 7 months, 40 000 once
  const c = comparePlans(s, TODAY);
  assert.equal(c.rows.length, 2);
  assert.equal(c.rows[0].vsBase, 12 * 300000);
  assert.equal(c.rows[1].vsBase, -(7 * 100000) - 4000000);
  assert.equal(c.rows[0].end, c.base.end + 12 * 300000);
  assert.ok(c.rows[1].lowest.value <= c.base.lowest.value);
  assert.ok(c.rows[1].points[7].value < c.base.points[7].value); // lower from May on
  assert.equal(c.rows[1].belowZero, c.rows[1].points.find((p) => p.value < 0)?.key || null);
  assert.equal(c.rows[0].exact, true);
});

test('comparePlans: a step beyond the next 12 months counts on the longer lines, and is named "after" on the short one', () => {
  const s = state();
  const p = addPlan(s, { name: 'Later' }, opts());
  addStep(s, p.id, { kind: 'buy', oneOff: 5000000, oneOffMonth: '2028-06' }, opts()); // month 19
  addStep(s, p.id, { kind: 'raise', from: '2028-01', monthly: 200000 }, opts()); // month 14
  const one = comparePlans(s, TODAY, { years: 1 });
  assert.equal(one.rows[0].vsBase, 0);
  assert.equal(one.rows[0].after, 2);
  const three = comparePlans(s, TODAY, { years: 3 });
  assert.equal(three.base.points.length, 37);
  assert.equal(three.rows[0].after, 0);
  assert.equal(three.rows[0].vsBase, (36 - 14 + 1) * 200000 - 5000000);
  assert.equal(three.rows[0].points[18].value - three.base.points[18].value, 5 * 200000); // months 14..18, before the buy
});

test('quick plans of the old kind become saved plans with dated steps, once', () => {
  const s = state();
  const f = fromScenario({ name: 'Buy a car', spend: 300000, from: 6, oneOff: [{ month: 6, amount: 15000000, label: 'Car' }] }, TODAY, id);
  assert.equal(f.name, 'Buy a car');
  assert.deepEqual(f.steps.map((x) => [x.kind, x.from, x.monthly, x.oneOff, x.oneOffMonth]), [['custom', '2027-05', -300000, 0, '2027-05'], ['buy', '2027-05', 0, 15000000, '2027-05']]);
  s.meta.scenarios = [{ name: 'Raise', income: 200000, spend: 0, from: 1, oneOff: [] }, { name: 'Empty', income: 0, spend: 0, from: 1, oneOff: [] }];
  const before = comparePlans({ ...s, settings: { ...s.settings, savedPlans: [] } }, TODAY).base.end;
  assert.equal(adoptOldPlans(s, TODAY, { newId: id, now: 9 }), 1); // the empty one had nothing to keep
  assert.deepEqual(s.meta.scenarios, []);
  assert.equal(savedPlans(s).length, 1);
  assert.equal(savedPlans(s)[0].steps[0].from, '2026-12');
  assert.equal(comparePlans(s, TODAY).rows[0].end, before + 12 * 200000); // the same line as the quick plan drew
  assert.equal(adoptOldPlans(s, TODAY, { newId: id }), 0);
});

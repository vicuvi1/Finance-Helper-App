// The coach sees all of the app and can propose any change the owner makes by hand
// (js/ai.js: recurring_rules, regular_candidates, app_settings, invoices_and_clients,
// propose_recurring / _edit_ / _delete_ / propose_confirm_regular, propose_setting,
// propose_life_event, propose_invoice, open_screen and the app map). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as AI from '../js/ai.js';
import * as R from '../js/recurring.js';
import { roleOf } from '../js/layers.js';
import { defaultState, normalizeState } from '../js/model.js';
import { snapshotOf, changeOf, revertChange, proposalButtons } from '../js/coachplus.js';

const TODAY = '2026-12-05';
const NOW = 1_800_000_000_000;

function sample() {
  const s = defaultState();
  const cur = s.settings.currency;
  const tx = (id, date, type, amount, category, note, account = 'card') => ({ id, date, type, amount, currency: cur, rate: 1, base: amount, account, category, note, createdAt: 1, updatedAt: 1 });
  s.tx = [
    // Made-up work income on about the 10th of each month: looks regular, not a rule yet.
    ...['2026-08', '2026-09', '2026-10', '2026-11'].map((m, i) => tx(`w${i}`, `${m}-10`, 'income', 1500000, 'work', 'made-up client')),
    ...['2026-09', '2026-10', '2026-11'].map((m, i) => tx(`g${i}`, `${m}-03`, 'expense', 30000, 'sport', 'gym club')),
  ];
  s.recurring = [
    { id: 'r-rent', createdAt: 1, updatedAt: 1, type: 'expense', amount: 500000, currency: cur, account: 'card', category: 'home', note: 'Rent (made up)', every: 'month', start: '2026-01-05', lastDone: '2026-11-05', auto: false, paused: false },
  ];
  s.people = [{ id: 'p-acme', name: 'Acme Test LLC', client: true, currency: 'USD', rate: 2500 }];
  s.settings.pay = { on: false };
  s.settings.capture = { account: 'card', secret: 'should-never-show' };
  s.settings.botToken = '123456:ABCdefGhIJKlmnoPQRstuVWXyz0123456789';
  s.settings.syncKey = 'nope';
  s.settings.lockHash = 'nope';
  s.settings.someNewThing = { level: 3, note: 'a new setting shows up by itself' };
  return normalizeState(s);
}
const check = (s, name, input) => AI.checkProposal(s, name, input, { today: TODAY });

test('the new tools are in TOOLS with the right kinds', () => {
  const kind = Object.fromEntries(AI.TOOLS.map((t) => [t.name, t.kind]));
  for (const n of ['recurring_rules', 'regular_candidates', 'app_settings', 'invoices_and_clients']) assert.equal(kind[n], 'read', n);
  for (const n of ['propose_recurring', 'propose_edit_recurring', 'propose_delete_recurring', 'propose_confirm_regular', 'propose_setting', 'propose_life_event', 'propose_invoice']) assert.equal(kind[n], 'propose', n);
  assert.equal(kind.open_screen, 'show');
});

test('recurring_rules lists every rule with its day and next date; regular_candidates what looks regular', () => {
  const s = sample();
  const r = AI.runReadTool(s, 'recurring_rules', {}, TODAY);
  assert.equal(r.bills.length, 1);
  assert.deepEqual(r.incomes, []);
  assert.match(r.note, /No regular income rule/);
  const rent = r.bills[0];
  assert.equal(rent.id, 'r-rent');
  assert.equal(rent.amount, '5000');
  assert.equal(rent.day_of_month, 5);
  assert.equal(rent.next_date, '2026-12-05');
  assert.equal(rent.category, 'Home & bills');
  assert.match(rent.schedule, /Every month on the 5th/);
  const c = AI.runReadTool(s, 'regular_candidates', {}, TODAY);
  const work = c.candidates.find((x) => x.type === 'income');
  assert.ok(work, 'the made-up client income looks regular');
  assert.equal(work.usual_day, 10);
  assert.equal(work.amount, '15000');
  assert.equal(work.next_date, '2026-12-10');
});

test('app_settings shows money settings by name and never a secret', () => {
  const s = sample();
  const v = AI.runReadTool(s, 'app_settings', {}, TODAY);
  assert.equal(v.currency, 'MDL');
  const card = v.accounts.find((a) => a.id === 'card');
  assert.equal(card.role, roleOf(s, s.settings.accounts.find((a) => a.id === 'card')));
  assert.ok('counted_by_safe_to_spend' in card);
  assert.ok(v.categories.find((x) => x.id === 'home').counts_as_bill);
  assert.match(v.savings_plan, /70% of income/);
  assert.deepEqual(v.pay_yourself, { on: false });
  assert.deepEqual(v.other.someNewThing, { level: 3, note: 'a new setting shows up by itself' });
  const text = JSON.stringify(v);
  for (const bad of ['should-never-show', 'ABCdef', 'syncKey', 'lockHash', 'botToken', 'capture']) assert.ok(!text.includes(bad), bad);
  const keys = [];
  const walk = (o) => { if (o && typeof o === 'object') for (const [k, x] of Object.entries(o)) { keys.push(k); walk(x); } };
  walk(v.other);
  assert.ok(keys.every((k) => !AI.isSecretKey(k)));
  for (const k of ['pin', 'pinHash', 'apiKey', 'refresh_token', 'secret', 'passkey', 'encSalt']) assert.ok(AI.isSecretKey(k), k);
});

test('propose_recurring: twice a month becomes two monthly rules, exactly like the sheet makes them', () => {
  const s = sample();
  const chk = check(s, 'propose_recurring', { type: 'income', name: 'Salary', amount: 10000, days: [15, 1], account: 'Card', category: 'Work', reason: 'Paid on the 1st and 15th' });
  assert.ok(chk.ok, chk.error);
  assert.match(chk.title, /Regular income: Salary, 10000 MDL each time/);
  assert.equal(s.recurring.length, 1, 'nothing changes before Accept');
  const before = snapshotOf(s);
  AI.applyProposal(s, chk.proposal, NOW);
  const added = s.recurring.slice(1);
  assert.equal(added.length, 2);
  assert.deepEqual(added.map((r) => r.start), ['2026-12-15', '2027-01-01']);
  for (const r of added) {
    const want = { ...R.ruleFrom({ type: 'income', amount: 1000000, currency: 'MDL', account: 'card', category: 'work', note: 'Salary', start: r.start }, { id: r.id, now: NOW }), end: null };
    assert.deepEqual(r, want);
  }
  // The forecast now knows the income days.
  const after = AI.runReadTool(s, 'recurring_rules', {}, TODAY);
  assert.equal(after.incomes.length, 2);
  assert.equal(after.note, undefined);
  // Undo (today's changes bar) takes both away again.
  revertChange(s, changeOf(before, s), NOW + 1);
  assert.equal(s.recurring.length, 1);
  // The same rule again is refused.
  AI.applyProposal(s, chk.proposal, NOW);
  assert.match(check(s, 'propose_recurring', { type: 'income', name: 'Salary', amount: 10000, days: [1], category: 'Work', reason: 'x' }).error, /already a rule/);
});

test('propose_recurring refuses bad input', () => {
  const s = sample();
  const base = { type: 'expense', name: 'Phone', amount: 150, category: 'Home & bills', reason: 'x' };
  assert.ok(check(s, 'propose_recurring', base).ok);
  assert.match(check(s, 'propose_recurring', { ...base, account: 'Nope bank' }).error, /no account/);
  assert.match(check(s, 'propose_recurring', { ...base, days: [32] }).error, /1-31/);
  assert.match(check(s, 'propose_recurring', { ...base, days: [0] }).error, /1-31/);
  assert.match(check(s, 'propose_recurring', { ...base, days: [5], every: 'week' }).error, /days of the month/);
  assert.match(check(s, 'propose_recurring', { ...base, amount: 0 }).error, /more than 0/);
  assert.match(check(s, 'propose_recurring', { ...base, category: 'Work' }).error, /no expense category/);
  assert.match(check(s, 'propose_recurring', { ...base, every: 'daily' }).error, /every must be/);
  assert.match(check(s, 'propose_recurring', { ...base, start: '5 Dec' }).error, /YYYY-MM-DD/);
  // A 31st in a short month: the month's last day.
  const end = check(s, 'propose_recurring', { ...base, days: [31], start: '2027-02-01' });
  assert.equal(end.proposal.rules[0].start, '2027-02-28');
});

test('propose_edit_recurring and propose_delete_recurring change one rule by id, like the edit sheet', () => {
  const s = sample();
  assert.match(check(s, 'propose_edit_recurring', { id: 'nope', amount: 1, reason: 'x' }).error, /no repeating rule/);
  assert.match(check(s, 'propose_edit_recurring', { id: 'r-rent', day: 40, reason: 'x' }).error, /1-31/);
  assert.match(check(s, 'propose_edit_recurring', { id: 'r-rent', account: 'Nope', reason: 'x' }).error, /no account/);
  assert.match(check(s, 'propose_edit_recurring', { id: 'r-rent', amount: 5000, reason: 'x' }).error, /nothing would change/);
  const chk = check(s, 'propose_edit_recurring', { id: 'r-rent', amount: 5500, day: 20, account: 'Wallet', reason: 'Rent went up and moved' });
  assert.ok(chk.ok, chk.error);
  assert.ok(chk.lines.some((l) => /Day: 5th → 20th/.test(l)));
  assert.equal(chk.proposal.id, undefined, 'a rule id never reads as a record id');
  AI.applyProposal(s, chk.proposal, NOW);
  const r = s.recurring.find((x) => x.id === 'r-rent');
  assert.equal(r.amount, 550000);
  assert.equal(r.start, '2026-12-20');
  assert.equal(r.account, 'wallet');
  assert.equal(r.lastDone, null, 'a new first date counts again from it');
  assert.equal(r.updatedAt, NOW);
  assert.equal(R.nextDate(r, '2026-12-05'), '2026-12-20');
  const del = check(s, 'propose_delete_recurring', { id: 'r-rent', reason: 'Moved out' });
  assert.ok(del.ok);
  AI.applyProposal(s, del.proposal, NOW);
  assert.equal(s.recurring.length, 0);
  assert.equal(s.deleted['r-rent'], NOW, 'sync learns it was deleted');
  assert.throws(() => AI.applyProposal(s, del.proposal, NOW), /gone/);
});

test('propose_confirm_regular turns candidates into rules with ruleFrom, like Confirm what\'s regular', () => {
  const s = sample();
  const c = R.regularCandidates(s, TODAY).find((x) => x.type === 'income');
  assert.match(check(s, 'propose_confirm_regular', { items: [{ key: 'nope' }], reason: 'x' }).error, /no candidate/);
  assert.match(check(s, 'propose_confirm_regular', { items: [], reason: 'x' }).error, /at least one/);
  const chk = check(s, 'propose_confirm_regular', { items: [{ key: c.key, amount: 16000 }], reason: 'Comes every month' });
  assert.ok(chk.ok, chk.error);
  AI.applyProposal(s, chk.proposal, NOW);
  const r = s.recurring.at(-1);
  assert.deepEqual(r, R.ruleFrom(c, { id: r.id, now: NOW, amount: 1600000 }));
  assert.ok(!R.regularCandidates(s, TODAY).some((x) => x.key === c.key), 'no longer a candidate');
});

test('propose_setting: whitelisted settings only, each checked and applied like its screen', () => {
  const s = sample();
  assert.match(check(s, 'propose_setting', { setting: 'pin', value: '1234', reason: 'x' }).error, /setting must be/);
  assert.match(check(s, 'propose_setting', { setting: 'currency', value: 'USD', reason: 'x' }).error, /setting must be/);
  assert.match(check(s, 'propose_setting', { setting: 'account_role', account: 'Nope', value: 'safety', reason: 'x' }).error, /no account/);
  assert.match(check(s, 'propose_setting', { setting: 'account_role', account: 'Card', value: 'boss', reason: 'x' }).error, /value must be/);
  const role = check(s, 'propose_setting', { setting: 'account_role', account: 'Card', value: 'business', reason: 'Work money' });
  assert.equal(role.title, "Set Card's role to Business");
  AI.applyProposal(s, role.proposal, NOW);
  assert.equal(s.settings.accounts.find((a) => a.id === 'card').role, 'business');

  AI.applyProposal(s, check(s, 'propose_setting', { setting: 'spend_from', accounts: ['Wallet'], reason: 'x' }).proposal, NOW);
  assert.deepEqual(s.settings.spendFrom, ['wallet']);
  assert.equal(s.settings.updatedAt, NOW);
  AI.applyProposal(s, check(s, 'propose_setting', { setting: 'spend_from', accounts: [], reason: 'x' }).proposal, NOW);
  assert.equal(s.settings.spendFrom, undefined);

  assert.match(check(s, 'propose_setting', { setting: 'pay_yourself', buffer: 'Card', to: 'Card', amount: 10000, reason: 'x' }).error, /different/);
  assert.match(check(s, 'propose_setting', { setting: 'pay_yourself', buffer: 'Card', to: 'Wallet', amount: 10000, day: 30, reason: 'x' }).error, /1-28/);
  AI.applyProposal(s, check(s, 'propose_setting', { setting: 'pay_yourself', buffer: 'Card', to: 'Wallet', amount: 12000, day: 10, reason: 'x' }).proposal, NOW);
  assert.deepEqual(s.settings.pay, { on: true, buffer: 'card', to: 'wallet', amount: 1200000, day: 10, auto: false });

  AI.applyProposal(s, check(s, 'propose_setting', { setting: 'salary_watch', amount: 12000, day: 10, reason: 'x' }).proposal, NOW);
  assert.deepEqual(s.settings.salary, { amount: 1200000, currency: 'MDL', day: 10, account: '' });

  const jar = check(s, 'propose_setting', { setting: 'jar_pct', amount: 50, reason: 'x' });
  assert.ok(jar.lines.some((l) => /add up to 80%/.test(l)));
  AI.applyProposal(s, jar.proposal, NOW);
  assert.equal(s.settings.jars.find((j) => j.savings).pct, 50);

  AI.applyProposal(s, check(s, 'propose_setting', { setting: 'category_bill', category: 'Sport', value: 'true', reason: 'x' }).proposal, NOW);
  assert.equal(s.settings.categories.find((c) => c.id === 'sport').bill, true);
  AI.applyProposal(s, check(s, 'propose_setting', { setting: 'category_name', category: 'Sport', value: 'Gym', reason: 'x' }).proposal, NOW);
  assert.equal(s.settings.categories.find((c) => c.id === 'sport').name, 'Gym');
  AI.applyProposal(s, check(s, 'propose_setting', { setting: 'account_archived', account: 'Safe', value: true, reason: 'x' }).proposal, NOW);
  assert.equal(s.settings.accounts.find((a) => a.id === 'safe').archived, true);
  assert.match(check(s, 'propose_setting', { setting: 'category_budget', category: 'Work', amount: 5, reason: 'x' }).error, /spending categories/);
});

test('propose_life_event and propose_invoice use the app\'s own helpers', () => {
  const s = sample();
  assert.match(check(s, 'propose_life_event', { kind: 'spaceship', reason: 'x' }).error, /kind must be/);
  assert.match(check(s, 'propose_life_event', { kind: 'trip', from: '2026-01', reason: 'x' }).error, /over/);
  const ev = check(s, 'propose_life_event', { kind: 'trip', name: 'Made-up trip', from: '2027-07', one_off: 15000, reason: 'x' });
  assert.ok(ev.ok, ev.error);
  AI.applyProposal(s, ev.proposal, NOW);
  const e = s.settings.lifeEvents.at(-1);
  assert.equal(e.name, 'Made-up trip');
  assert.equal(e.oneOff, 1500000);
  assert.equal(e.oneOffMonth, '2027-07');

  assert.match(check(s, 'propose_invoice', { client: 'Nobody', items: [{ desc: 'x', amount: 1 }], reason: 'x' }).error, /no client/);
  assert.match(check(s, 'propose_invoice', { client: 'Acme', items: [{ desc: 'x' }], reason: 'x' }).error, /needs hours/);
  const inv = check(s, 'propose_invoice', { client: 'Acme', items: [{ desc: 'Design', hours: 10, rate: 25 }], reason: 'x' });
  assert.equal(inv.title, 'Draft invoice to Acme Test LLC: 250 USD');
  const before = snapshotOf(s);
  AI.applyProposal(s, inv.proposal, NOW);
  assert.equal(s.invoices.length, 1);
  assert.equal(s.invoices[0].sent, false);
  assert.deepEqual(s.invoices[0].items, [{ desc: 'Design', hours: '10', rate: 2500, amount: null }]);
  const read = AI.runReadTool(s, 'invoices_and_clients', {}, TODAY);
  assert.equal(read.invoices[0].total, '250');
  assert.equal(read.invoices[0].status, 'draft');
  revertChange(s, changeOf(before, s), NOW + 1);
  assert.equal(s.invoices.length, 0, 'Undo takes the invoice away');
});

test('the app map: routes go to the right screen, open_screen becomes a button, the prompt knows it', async () => {
  assert.deepEqual(AI.screenRoute('settings/spending'), { route: 'settings/spending', hash: '#settings', where: 'Settings → Spending', settingsTab: 'spending' });
  assert.equal(AI.screenRoute('#plan/repeating').planTab, 'repeating');
  assert.equal(AI.screenRoute('nowhere'), null);
  const p = AI.systemPrompt(sample(), TODAY);
  assert.match(p, /plan\/repeating: Plan → Next 90 days → Bills & subscriptions → All repeating/);
  assert.match(p, /Never say you lack access/);
  assert.match(p, /recurring_rules/);
  // A turn: the coach reads the rules, proposes income days and adds a button.
  const s = sample();
  let k = 0;
  const send = async () => (k++ === 0
    ? { stop_reason: 'tool_use', content: [
        { type: 'tool_use', id: 'a', name: 'recurring_rules', input: {} },
        { type: 'tool_use', id: 'b', name: 'propose_recurring', input: { type: 'income', name: 'Salary', amount: 9000, days: [1, 15], category: 'Work', reason: 'x' } },
        { type: 'tool_use', id: 'c', name: 'open_screen', input: { route: 'plan/repeating', label: 'Open All repeating' } },
        { type: 'tool_use', id: 'd', name: 'open_screen', input: { route: 'nope' } }] }
    : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Yes: income days are repeating rules. I proposed the 1st and the 15th.' }] });
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-haiku-5-5', text: 'can I set my income days?', send });
  assert.deepEqual(r.links, [{ route: 'plan/repeating', label: 'Open All repeating' }]);
  assert.equal(r.proposals.length, 1);
  assert.equal(s.recurring.length, 1, 'nothing changed');
  // Telegram's ✓ / ✕ buttons work for any proposal kind.
  assert.match(proposalButtons(r.proposals)[0][0].text, /^✓ Regular income: Salary/);
});

// Home's verdict sentence and "Do this next". Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdict, nextSteps } from '../js/nextsteps.js';
import { defaultState } from '../js/model.js';

const tx = (date, type, amount, extra = {}) => ({ id: `${date}-${type}-${amount}-${Math.random()}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'family' : 'food', account: 'card', note: '', ...extra });

// 20 000 came in on the 1st, 10 000 already on the card; internet due on the 14th.
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  s.tx.push(tx('2026-10-01', 'income', 2000000));
  s.tx.push(tx('2026-10-11', 'expense', 200000));
  s.recurring = [
    { id: 'net', type: 'expense', amount: 15000, currency: 'MDL', account: 'card', category: 'home', note: 'Internet', every: 'month', start: '2026-09-14', lastDone: '2026-09-14' },
    { id: 'pay', type: 'income', amount: 2000000, currency: 'MDL', account: 'card', category: 'family', note: 'retainer', every: 'month', start: '2026-09-20', lastDone: '2026-10-01' },
  ];
  // Balances compared with the bank this week (the weekly balance step has its own test).
  s.settings.checkupLast = Object.fromEntries(s.settings.accounts.map((a) => [a.id, '2026-10-12']));
  return s;
}

test('verdict: a good month in one sentence', () => {
  const v = verdict(state(), '2026-10-13');
  assert.equal(v.title, 'A good month so far'); // kept 90%, the plan is 70%
  assert.equal(v.tone, 'good');
  assert.equal(v.sub, 'You kept 90% of what came in · payday in 7 days · 1 bill this week');
});

test('verdict: over today, or tight until payday', () => {
  const s = state();
  s.tx.push(tx('2026-10-13', 'expense', 900000));
  assert.equal(verdict(s, '2026-10-13').title, 'A bit over today');
  s.tx.push(tx('2026-10-12', 'expense', 2000000, { category: 'home', note: 'rent' }));
  // The money still covers the bills; only this month's savings plan isn't moved yet.
  assert.equal(verdict(s, '2026-10-13').title, 'Bills covered, savings next');
  s.tx.push(tx('2026-10-12', 'expense', 9000000, { note: 'laptop' }));
  assert.match(verdict(s, '2026-10-13').title, /^Bills and savings first until 20 Oct/);
});

test('steps: the most important first (a "do" step beats a nice-to-have)', () => {
  const s = state();
  s.tx.push(...['Linella', 'LINELLA', 'linella srl'].map((n, i) => tx(`2026-10-0${i + 1}`, 'expense', 5000, { note: n })));
  const steps = nextSteps(s, '2026-10-13');
  const rank = { bad: 0, warn: 1, do: 2, nice: 3 };
  for (let i = 1; i < steps.length; i++) assert.ok(rank[steps[i - 1].level] <= rank[steps[i].level], steps.map((x) => x.level).join(','));
});

test('steps: the bill due tomorrow and the savings still to move; "Later" hides one until tomorrow', () => {
  const s = state();
  const steps = nextSteps(s, '2026-10-13');
  assert.deepEqual(steps.map((x) => x.id), ['bill:net:2026-10-14', 'save:2026-10']);
  assert.equal(steps[0].act, 'rec-log');
  assert.deepEqual(steps[0].data, { id: 'net', date: '2026-10-14' });
  assert.equal(steps[1].act, 'step-save');
  assert.equal(steps[1].data.amount, 1400000); // 70% of 20 000
  assert.deepEqual(nextSteps(s, '2026-10-13', { hidden: { 'bill:net:2026-10-14': '2026-10-13' } }).map((x) => x.id), ['save:2026-10']);
  // Hidden yesterday: back today.
  assert.equal(nextSteps(s, '2026-10-13', { hidden: { 'bill:net:2026-10-14': '2026-10-12' } }).length, 2);
});

test('steps: last month\'s recap in the first week, until you watch it', () => {
  const s = state();
  s.tx.push(tx('2026-11-02', 'expense', 1000));
  const ids = () => nextSteps(s, '2026-11-03', { max: 9 }).map((x) => x.id);
  assert.ok(ids().includes('recap:2026-10'));
  s.meta.recapSeen = { '2026-10': 1 };
  assert.ok(!ids().includes('recap:2026-10'));
});

test('steps: a nudge after three days with nothing logged, and never more than three', () => {
  const s = state();
  const steps = nextSteps(s, '2026-10-16', { max: 9 });
  assert.ok(steps.some((x) => x.id === 'log:2026-10-16' && /since Sunday/.test(x.title)));
  s.settings.pay = { on: true, buffer: 'wallet', to: 'card', amount: 100000, day: 1, auto: false };
  assert.ok(nextSteps(s, '2026-10-16').length <= 3);
  assert.equal(nextSteps(s, '2026-10-16')[0].id, 'pay:2026-10'); // the salary comes first
});

test('steps: an invitation to pay yourself when client money sits in a business account', () => {
  const s = state();
  s.settings.accounts.push({ id: 'biz', name: 'Business', kind: 'business', currency: 'MDL', start: 0, color: 2 });
  for (const m of ['07', '08', '09']) s.tx.push(tx(`2026-${m}-05`, 'income', 2000000, { category: 'work', account: 'biz' }));
  const step = nextSteps(s, '2026-10-13', { max: 9 }).find((x) => x.id === 'pay:invite');
  assert.ok(step);
  assert.equal(step.act, 'pay-setup');
  assert.match(step.text, /in Business/);
  s.meta.payHide = 1;
  assert.ok(!nextSteps(s, '2026-10-13', { max: 9 }).some((x) => x.id === 'pay:invite'));
});

test('steps: once a week, check your balances; Later hides it for today, opening it for the week', () => {
  const s = state();
  s.settings.checkupLast = {};
  const step = nextSteps(s, '2026-10-13', { max: 9 }).find((x) => x.id.startsWith('balances:'));
  assert.equal(step.id, 'balances:2026-10-12');
  assert.equal(step.title, 'Check your balances (2 minutes)');
  assert.equal(step.act, 'tocheck-open');
  assert.deepEqual(step.data, { group: 'balances' });
  assert.ok(!nextSteps(s, '2026-10-13', { max: 9, hidden: { [step.id]: '2026-10-13' } }).some((x) => x.id === step.id));
  s.meta.balanceWeek = '2026-10-12';
  assert.ok(!nextSteps(s, '2026-10-14', { max: 9 }).some((x) => x.id.startsWith('balances:')), 'done for this week');
  assert.ok(nextSteps(s, '2026-10-19', { max: 9 }).some((x) => x.id === 'balances:2026-10-19'), 'back next week');
  s.settings.checkupOn = false;
  assert.ok(!nextSteps(s, '2026-10-19', { max: 9 }).some((x) => x.id.startsWith('balances:')));
});

test('steps: the To check inbox counts phone records and statement rows together', () => {
  const s = state();
  s.tx.push(tx('2026-10-12', 'expense', 4500, { id: 'ph-made-up', review: true, note: 'Made-up Cafe' }));
  let step = nextSteps(s, '2026-10-13', { max: 9 }).find((x) => x.id.startsWith('tocheck:'));
  assert.equal(step.title, '1 payment to check');
  s.meta.stmtRows = [{ key: 'st-x', account: 'card', date: '2026-10-10', type: 'expense', amount: 777, currency: 'MDL', rate: 1, base: 777, note: 'Made-up shop', category: 'food' }];
  step = nextSteps(s, '2026-10-13', { max: 9 }).find((x) => x.id.startsWith('tocheck:'));
  assert.equal(step.id, 'tocheck:2');
  assert.equal(step.title, '2 things to check');
});

test('payday: "Did your pay arrive?" with Yes and Different amount, Later until tomorrow', () => {
  const s = state();
  s.recurring.push({ id: 'sal', type: 'income', pay: true, amount: 120000, currency: 'USD', account: 'card', category: 'family', note: 'Salary', every: 'custom', unit: 'month', dom: 15, start: '2026-09-15', lastDone: '2026-09-15' });
  const st = nextSteps(s, '2026-10-15').find((x) => x.id === 'payday:sal:2026-10-15');
  assert.ok(st);
  assert.equal(st.title, 'Did your pay arrive?');
  assert.match(st.text, /^Salary: 1\s200\sUSD into Card, due today\.$/);
  assert.equal(st.act, 'rec-log');
  assert.deepEqual(st.data, { id: 'sal', date: '2026-10-15' });
  assert.equal(st.alt.act, 'rec-log-edit');
  // Not yet: hidden for today only.
  assert.ok(!nextSteps(s, '2026-10-15', { hidden: { 'payday:sal:2026-10-15': '2026-10-15' } }).some((x) => x.id.startsWith('payday:sal')));
  // A week late it stops asking.
  assert.ok(!nextSteps(s, '2026-10-23').some((x) => x.id === 'payday:sal:2026-10-15'));
});

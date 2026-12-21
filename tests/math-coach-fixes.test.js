// Regression tests for finance math, forecast timeline, safe-to-spend, and AI coach fixes. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';
import { timeline } from '../js/timeline.js';
import { safeToSpend } from '../js/safespend.js';
import { usualIncome } from '../js/forecast.js';
import { checkProposal, applyProposal, dropOldThinking, NUDGE, runTurn } from '../js/ai.js';
import { paydayPlan, whatIfMonth } from '../js/coachplus.js';

const tx = (id, type, amount, date, extra = {}) => ({
  id, type, amount, currency: 'MDL', account: 'card',
  category: type === 'income' ? 'work' : 'food',
  date, createdAt: 1, updatedAt: 1, ...extra,
});

test('report() and reportSeries() subtract refunds from expense instead of adding to income', () => {
  const s = M.defaultState();
  s.tx.push(
    tx('inc', 'income', 1000000, '2026-05-01'),
    tx('exp', 'expense', 250000, '2026-05-05', { category: 'food', account: 'card' }),
    tx('ref', 'income', 50000, '2026-05-06', { category: 'food', account: 'card', refund: true }),
  );
  const r = M.report(s, '2026-05-01', '2026-05-31', { withPrev: false });
  assert.equal(r.income, 1000000);
  assert.equal(r.expense, 200000);
  const accRow = r.byAccount.find((a) => a.id === 'card');
  assert.equal(accRow.income, 1000000);
  assert.equal(accRow.expense, 200000);
  const curRow = r.byCurrency.find((c) => c.id === 'MDL');
  assert.equal(curRow.income, 1000000);
  assert.equal(curRow.expense, 200000);

  const series = M.reportSeries(s, '2026-05-01', '2026-05-10');
  const d5 = series.rows.find((d) => d.key === '2026-05-05');
  const d6 = series.rows.find((d) => d.key === '2026-05-06');
  assert.equal(d5.expense, 250000);
  assert.equal(d6.income, 0);
  assert.equal(d6.expense, -50000);
});

test('changeAccountCurrency() proportionally scales split line amounts to match converted total', () => {
  const s = M.defaultState();
  s.rates = { base: 'MDL', rates: { USD: 1 / 18 }, updatedAt: 1 };
  s.tx.push(tx('sp1', 'expense', 180000, '2026-05-10', {
    currency: 'MDL',
    splits: [
      { category: 'food', amount: 120000, note: 'Groceries' },
      { category: 'home', amount: 60000, note: 'Supplies' },
    ],
  }));
  const count = M.changeAccountCurrency(s, 'card', 'USD', 18);
  assert.equal(count, 1);
  const t = s.tx.find((x) => x.id === 'sp1');
  assert.equal(t.currency, 'USD');
  assert.equal(t.amount, 10000);
  assert.equal(t.splits.reduce((a, sp) => a + sp.amount, 0), t.amount);
  assert.equal(t.splits[0].amount, 6667);
  assert.equal(t.splits[1].amount, 3333);
});

test('peopleSummary() keeps open loans from archived years', () => {
  const s = M.defaultState();
  s.people = [{ id: 'p1', name: 'Alex', createdAt: 1, updatedAt: 1 }];
  s.settings.archive = {
    cutoff: '2025-01-01',
    opening: { card: -50000 },
    years: {
      2024: [tx('old-loan', 'expense', 50000, '2024-06-01', { person: 'p1', loan: true })],
    },
  };
  s.tx.push(tx('repay', 'income', 20000, '2026-05-01', { person: 'p1', loan: true }));
  const rows = M.peopleSummary(s);
  assert.equal(rows[0].owesMe, 30000);
});

test('subBudgetAlert() accounts for splits and refunds on a subcategory', () => {
  const s = M.defaultState();
  s.settings.subcats = [{ id: 'sub-coffee', parent: 'food', name: 'Coffee', budget: 10000, updatedAt: 1 }];
  s.tx.push(
    tx('e1', 'expense', 15000, '2026-05-02', {
      splits: [
        { category: 'food', sub: 'sub-coffee', amount: 7000 },
        { category: 'food', amount: 8000 },
      ],
    }),
    tx('ref1', 'income', 3000, '2026-05-03', { category: 'food', sub: 'sub-coffee', refund: true }),
  );
  // Net on Coffee is 7000 - 3000 = 4000; adding 7000 pushes it to 11000 (over 10000).
  const next = tx('e2', 'expense', 7000, '2026-05-04', { category: 'food', sub: 'sub-coffee' });
  s.tx.push(next);
  const alert = M.budgetAlert(s, next);
  assert.ok(alert && alert.level === 'over');
  assert.match(alert.text, /Coffee is over budget/);
});

test('timeline() ignores future-dated transactions in starting balance and pays same-day bills before savings', () => {
  const s = M.defaultState();
  s.settings.moneyFloor = 100000; // 1,000 MDL floor
  s.tx.push(
    tx('bal', 'income', 500000, '2026-05-01'),
    tx('future', 'income', 900000, '2026-05-20'), // future tx must not be in today's start
  );
  s.recurring = [
    { id: 'sal', type: 'income', amount: 1000000, currency: 'MDL', account: 'card', category: 'work', note: 'Salary', every: 'month', start: '2026-04-10', lastDone: '2026-04-10', auto: false, paused: false, updatedAt: 1 },
    { id: 'rent', type: 'expense', amount: 950000, currency: 'MDL', account: 'card', category: 'home', note: 'Rent', every: 'month', start: '2026-04-10', lastDone: '2026-04-10', auto: false, paused: false, updatedAt: 1 },
  ];
  const tl = timeline(s, '2026-05-05', { days: 10 });
  assert.equal(tl.start, 500000, 'future tx excluded from starting balance');
  const day10 = tl.points.find((p) => p.date === '2026-05-10');
  assert.ok(day10.value >= 100000, 'same-day bill paid before savings move respects floor');
});

test('safeToSpend() ignores future-dated transfers to savings when computing moved savings', () => {
  const s = M.defaultState();
  s.tx.push(
    tx('inc', 'income', 1000000, '2026-05-01'),
    { id: 'tr-future', type: 'transfer', amount: 500000, currency: 'MDL', from: 'card', to: 'savings', date: '2026-05-25', createdAt: 1, updatedAt: 1 },
  );
  const a = safeToSpend(s, '2026-05-05');
  assert.equal(a.moved, 0);
});

test('usualIncome() uses payOn(state) instead of raw pay.on with invalid buffer', () => {
  const s = M.defaultState();
  s.settings.pay = { on: true, buffer: 'missing-account', to: 'card', amount: 1500000, day: 1 };
  // Buffer does not exist -> payOn(state) is false -> no fabricated usual income.
  const u = usualIncome(s, '2026-05-05');
  assert.equal(u, null);
});

test('AI propose_recurring keeps day 31 via custom dom when created in February, and edit_record scales splits', () => {
  const s = M.defaultState();
  const rec = checkProposal(s, 'propose_recurring', {
    type: 'expense', amount: 500, account: 'Card', category: 'Home & bills', name: 'Rent', every: 'month', days: [31],
  }, { today: '2026-02-10' });
  assert.equal(rec.ok, true);
  assert.equal(rec.proposal.rules[0].every, 'custom');
  assert.equal(rec.proposal.rules[0].dom, 31);
  assert.equal(rec.proposal.rules[0].start, '2026-02-28');

  s.tx.push(tx('sp2', 'expense', 10000, '2026-05-01', {
    splits: [
      { category: 'food', amount: 6000 },
      { category: 'home', amount: 4000 },
    ],
  }));
  const edit = checkProposal(s, 'propose_edit_record', { id: 'sp2', amount: 200 }, { today: '2026-05-05' });
  assert.equal(edit.ok, true);
  applyProposal(s, edit.proposal, 100);
  const updated = s.tx.find((x) => x.id === 'sp2');
  assert.equal(updated.amount, 20000);
  assert.equal(updated.splits.reduce((a, sp) => a + sp.amount, 0), 20000);
  assert.equal(updated.splits[0].amount, 12000);
  assert.equal(updated.splits[1].amount, 8000);
});

test('dropOldThinking() preserves active thinking block when NUDGE is appended to tool_result', () => {
  const history = [
    { role: 'user', content: [{ type: 'text', text: 'Old question' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'old', signature: 'sig0' }, { type: 'text', text: 'old answer' }] },
    { role: 'user', content: [{ type: 'text', text: 'Current question' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'active', signature: 'sig1' }, { type: 'tool_use', id: 'tu1', name: 'show_card', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }, { type: 'text', text: NUDGE }] },
  ];
  const cleaned = dropOldThinking(history);
  assert.equal(cleaned[1].content.some((b) => b.type === 'thinking'), false, 'old question thinking stripped');
  assert.equal(cleaned[3].content.some((b) => b.type === 'thinking'), true, 'active question thinking preserved across tool_result+NUDGE');
});

test('runTurn() accumulates secondOpinion usage and preserves non-empty answer when secondOpinion returns empty', async () => {
  const s = M.defaultState();
  s.tx.push(tx('bal', 'income', 1000000, '2026-05-01'));
  let calls = 0;
  const send = async ({ model }) => {
    calls++;
    if (calls === 1) {
      return {
        model,
        content: [{ type: 'text', text: 'You should keep your emergency fund before investing 50,000 MDL.\nConfidence: medium.' }],
        usage: { input_tokens: 100, output_tokens: 40 },
      };
    }
    return {
      model,
      content: [],
      usage: { input_tokens: 50, output_tokens: 10 },
    };
  };
  const r = await runTurn({
    state: s,
    today: '2026-05-05',
    provider: 'claude',
    model: 'claude-sonnet-4-6',
    text: 'Should I invest 50000 MDL in stocks right now?',
    send,
    secondOpinion: { model: 'claude-opus-4-6' },
  });
  assert.equal(calls, 2, 'secondOpinion actually ran');
  assert.match(r.text, /keep your emergency fund/);
  assert.equal(r.usage.input, 150);
  assert.equal(r.usage.output, 50);
});

test('paydayPlan() ignores refunds/loans and whatIfMonth() accounts for refunds, splits, and excludes loans', () => {
  const s = M.defaultState();
  s.tx.push(
    tx('loan-in', 'income', 1500000, '2026-05-10', { loan: true }),
    tx('ref-in', 'income', 1500000, '2026-05-10', { refund: true, category: 'food' }),
  );
  assert.equal(paydayPlan(s, '2026-05-11'), null, 'refunds and loans do not trigger payday plan');

  const s2 = M.defaultState();
  s2.tx.push(
    tx('inc', 'income', 2000000, '2026-05-01'),
    tx('sp', 'expense', 300000, '2026-05-10', {
      splits: [
        { category: 'food', amount: 200000 },
        { category: 'home', amount: 100000 },
      ],
    }),
    tx('ref', 'income', 50000, '2026-05-10', { category: 'food', refund: true }),
    tx('loan-out', 'expense', 500000, '2026-05-10', { loan: true }),
  );
  const w = whatIfMonth(s2, '2026-05-10');
  const foodRow = w.rows.find((r) => r.id === 'food');
  assert.equal(foodRow.spent, 150000, 'food spent = 200000 split - 50000 refund');
  assert.equal(w.base, foodRow.pace + 100000, 'loan excluded, home bill in other (100000)');
});

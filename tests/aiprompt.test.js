import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, monthsOf } from '../js/aiprompt.js';
import { defaultState, normalizeState } from '../js/model.js';

// Made-up data only (the repo is public).
function sample() {
  const s = defaultState();
  const acc = s.settings.accounts[0].id;
  const tx = (id, date, type, amount, category, note) => ({ id, date, type, amount, currency: s.settings.currency, account: acc, category, note, updatedAt: 1 });
  s.tx = [
    tx('a', '2025-12-03', 'income', 2000000, 'salary', 'made-up salary'),
    tx('b', '2025-12-05', 'expense', 45000, 'food', 'groceries'),
    tx('c', '2026-02-10', 'expense', 30000, 'food', 'groceries'),
    tx('d', '2026-03-01', 'income', 2100000, 'salary', 'made-up salary'),
    tx('e', '2026-03-02', 'expense', 12050, 'food', 'coffee | with "friends"\nline two'),
    tx('f', '2026-03-02', 'expense', 9900, 'subscriptions', 'streaming'),
  ];
  return normalizeState(s);
}

test('months run from the first record to today, with no gaps', () => {
  assert.deepEqual(monthsOf(sample(), '2026-03-15'), ['2025-12', '2026-01', '2026-02', '2026-03']);
  assert.deepEqual(monthsOf(defaultState(), '2026-03-15'), []);
});

test('the prompt has the ask, every month, categories, what I buy and this month day by day', () => {
  const { text, months, records } = buildPrompt(sample(), '2026-03-15');
  assert.equal(months, 4);
  assert.equal(records, 0);
  assert.match(text, /^# My personal finances/);
  assert.match(text, /## What I would like from you/);
  assert.match(text, /\| 2025-12 \| 20000 \| 450 \| 19550 \| 98% \| 2 \|/);
  assert.match(text, /\| 2026-01 \| 0 \| 0 \| 0 \| – \| 0 \|/, 'empty months are kept, so the AI sees the gap');
  assert.match(text, /\| 2026-03 \(so far\) \|/);
  assert.match(text, /- 2026-03: .*120\.5/);
  assert.match(text, /\| groceries \| 2 \| 750 \|/);
  assert.match(text, /- 2026-03-02: coffee with 'friends' line two 120\.5|- 2026-03-02: coffee with "friends" line two 120\.5/);
  assert.doesNotMatch(text.split('## This month')[1] || '', /\|\s*with/, 'a note never breaks a table');
  assert.doesNotMatch(text, /## Every record/);
});

test('with records: a CSV of every record, or only the last 12 months', () => {
  const all = buildPrompt(sample(), '2026-03-15', { records: 'all' });
  assert.equal(all.records, 6);
  assert.match(all.text, /date,type,amount,currency,category,account,note/);
  assert.match(all.text, /2026-03-02,expense,120\.50,/);
  const year = buildPrompt(sample(), '2027-01-20', { records: 'year' });
  assert.equal(year.records, 4, 'December 2025 is older than 12 months');
  assert.ok(all.chars > buildPrompt(sample(), '2026-03-15').chars);
});

test('an empty app still gives a usable prompt', () => {
  const { text } = buildPrompt(defaultState(), '2026-03-15');
  assert.match(text, /What I would like from you/);
  assert.match(text, /End of data/);
});

test('money lent to a friend is not "what I buy"; a transfer shows both accounts', () => {
  const s = sample();
  const [a, b] = [s.settings.accounts[0].id, s.settings.accounts[1].id];
  s.tx.push({ id: 'l', date: '2026-03-05', type: 'expense', amount: 70000, currency: s.settings.currency, account: a, category: 'other', note: 'lent to a made-up friend', loan: true, updatedAt: 1 });
  s.tx.push({ id: 'm', date: '2026-03-06', type: 'transfer', amount: 50000, currency: s.settings.currency, from: a, to: b, note: 'to the other one', updatedAt: 1 });
  const { text } = buildPrompt(s, '2026-03-15', { records: 'all' });
  const before = (title) => text.split(`## ${title}`)[1].split('\n## ')[0];
  assert.doesNotMatch(before('What I buy most'), /lent to a made-up friend/);
  assert.doesNotMatch(before('This month day by day'), /lent to a made-up friend/);
  assert.match(text, /2026-03-05,loan-out,700,/);
  const names = s.settings.accounts.map((x) => x.name);
  assert.ok(text.includes(`2026-03-06,transfer,500,${s.settings.currency},,${names[0]} → ${names[1]},"to the other one"`), 'from → to, no made-up category');
});

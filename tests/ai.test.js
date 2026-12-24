import test from 'node:test';
import assert from 'node:assert/strict';
import * as AI from '../js/ai.js';
import { defaultState, normalizeState } from '../js/model.js';

// Made-up data only (the repo is public).
function sample() {
  const s = defaultState();
  const acc = s.settings.accounts[0].id;
  const cur = s.settings.currency;
  const tx = (id, date, type, amount, category, note, extra = {}) => ({ id, date, type, amount, currency: cur, rate: 1, base: amount, account: acc, category, note, createdAt: 1, updatedAt: 1, ...extra });
  s.tx = [
    tx('in1', '2026-09-01', 'income', 2000000, 'salary', 'made-up salary'),
    tx('in2', '2026-10-01', 'income', 2000000, 'salary', 'made-up salary'),
    tx('in3', '2026-11-01', 'income', 2000000, 'salary', 'made-up salary'),
    ...['2026-08', '2026-09', '2026-10', '2026-11'].flatMap((m, i) => [1, 2, 3].map((d) => tx(`f${i}${d}`, `${m}-0${d + 3}`, 'expense', 15000 + d * 100, 'food', `groceries ${d}`))),
    tx('gym1', '2026-09-10', 'expense', 40000, 'other', 'gym club'),
    tx('gym2', '2026-10-10', 'expense', 40000, 'other', 'gym club'),
    tx('gym3', '2026-11-10', 'expense', 40000, 'other', 'gym club'),
    tx('big', '2026-11-20', 'expense', 900000, 'food', 'party'),
    tx('nonote', '2026-11-21', 'expense', 60000, 'food', ''),
    tx('d1', '2026-11-25', 'expense', 33300, 'food', 'market'),
    tx('d2', '2026-11-25', 'expense', 33300, 'food', 'market'),
    tx('fresh', '2026-12-04', 'expense', 999900, 'food', ''),
  ];
  return normalizeState(s);
}
const TODAY = '2026-12-05';

test('the coach is off until turned on, and defaults to Claude on Auto', () => {
  const p = AI.aiPrefs(defaultState());
  assert.equal(p.on, false);
  assert.equal(p.provider, 'claude');
  assert.equal(p.model, 'auto');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'gemini' } } }).model, 'auto');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'nope' } } }).provider, 'claude');
});

test('the instructions make a strict coach that never changes data itself', () => {
  const s = AI.systemPrompt(sample(), TODAY);
  assert.match(s, /STRICT coach/);
  assert.match(s, /NEVER invent/);
  assert.match(s, /can NOT change anything yourself/);
  assert.match(s, /Today is 2026-12-05/);
});

test('every tool has a schema both providers accept', () => {
  const claude = AI.toolDefs('claude');
  const gemini = AI.toolDefs('gemini')[0].functionDeclarations;
  assert.equal(claude.length, AI.TOOLS.length);
  assert.equal(gemini.length, AI.TOOLS.length);
  for (const t of claude) {
    assert.equal(t.input_schema.type, 'object');
    assert.ok(!JSON.stringify(t.input_schema).includes('additionalProperties'), 'Gemini refuses additionalProperties');
  }
  // Every change goes through a proposal: no tool writes directly.
  assert.ok(AI.TOOLS.every((t) => ['read', 'propose', 'ask', 'show'].includes(t.kind)));
});

test('read tools answer from the app\'s own numbers', () => {
  const s = sample();
  const f = AI.runReadTool(s, 'find_records', { text: 'gym', limit: 2 }, TODAY);
  assert.equal(f.count, 3);
  assert.equal(f.records.length, 2);
  assert.equal(f.records[0].id, 'gym3');
  assert.equal(f.records[0].amount, '400');
  const m = AI.runReadTool(s, 'month_summary', { month: '2026-10' }, TODAY);
  assert.equal(m.income, '20000');
  assert.equal(m.records, 5);
  assert.ok(AI.runReadTool(s, 'month_summary', { month: 'oct' }, TODAY).error);
  const w = AI.runReadTool(s, 'wealth_snapshot', {}, TODAY);
  assert.equal(w.currency, s.settings.currency);
  assert.ok(w.last_full_months_average);
  const ca = AI.runReadTool(s, 'categories_and_accounts', {}, TODAY);
  assert.ok(ca.categories.length && ca.accounts.length);
  // afford_check: js/lifeevents.js on the next 12 months, in whole units; reads only.
  const before = JSON.stringify(s);
  const af = AI.runReadTool(s, 'afford_check', { price: 1500, month: '2027-03' }, TODAY);
  assert.equal(af.price, '1500');
  assert.equal(af.month, '2027-03');
  assert.equal(typeof af.ok, 'boolean');
  assert.ok(af.answer && af.lowest_after && af.best_month);
  assert.equal(JSON.stringify(s), before, 'a read tool changes nothing');
  assert.ok(AI.runReadTool(s, 'afford_check', { price: 0 }, TODAY).error);
  assert.ok(AI.runReadTool(s, 'afford_check', { price: 100, month: 'march' }, TODAY).error);
  assert.equal(AI.TOOLS.find((t) => t.name === 'afford_check').kind, 'read');
});

test('a proposal is checked against the data and changes nothing until applied', () => {
  const s = sample();
  const before = JSON.stringify(s);
  const bad = AI.checkProposal(s, 'propose_edit_record', { id: 'missing', note: 'x', reason: 'r' });
  assert.equal(bad.ok, false);
  assert.equal(AI.checkProposal(s, 'propose_add_record', { type: 'expense', date: '2026-12-01', amount: 10, category: 'No such', reason: 'r' }).ok, false);
  assert.equal(AI.checkProposal(s, 'propose_edit_record', { id: 'gym1', note: 'gym club', reason: 'r' }).ok, false, 'nothing would change');
  const ok = AI.checkProposal(s, 'propose_edit_record', { id: 'big', amount: 900, note: 'party snacks', reason: 'typo: one zero too many' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.proposal.patch, { amount: 90000, note: 'party snacks' });
  assert.equal(JSON.stringify(s), before);
  AI.applyProposal(s, ok.proposal, 50);
  const t = s.tx.find((x) => x.id === 'big');
  assert.equal(t.amount, 90000);
  assert.equal(t.base, 90000);
  assert.equal(t.updatedAt, 50);
  assert.equal(t.aiOk, 50);
});

test('add, delete, monthly bill, rule and limit proposals apply through the app\'s own helpers', () => {
  const s = sample();
  const add = AI.checkProposal(s, 'propose_add_record', { type: 'expense', date: '2026-12-02', amount: '120+30', category: 'food', note: 'lunch', reason: 'missing' });
  assert.equal(add.ok, true);
  assert.equal(add.proposal.tx.amount, 15000);
  const n0 = s.tx.length;
  AI.applyProposal(s, add.proposal, 60);
  assert.equal(s.tx.length, n0 + 1);
  assert.equal(s.tx.at(-1).by, 'ai');

  const del = AI.checkProposal(s, 'propose_delete_record', { id: 'd2', reason: 'duplicate' });
  AI.applyProposal(s, del.proposal, 61);
  assert.ok(!s.tx.some((t) => t.id === 'd2'));
  assert.equal(s.deleted.d2, 61);

  const bill = AI.checkProposal(s, 'propose_monthly_bill', { id: 'gym3', reason: 'every month' });
  AI.applyProposal(s, bill.proposal, 62);
  assert.equal(s.recurring.at(-1).every, 'month');
  assert.equal(s.tx.find((t) => t.id === 'gym3').recurring, s.recurring.at(-1).id);
  assert.equal(AI.checkProposal(s, 'propose_monthly_bill', { id: 'gym3', reason: 'r' }).ok, false);

  const lim = AI.checkProposal(s, 'propose_spending_limit', { amount: 8000, reason: 'r' });
  AI.applyProposal(s, lim.proposal, 63);
  assert.deepEqual(s.settings.limit, { on: true, amount: 800000 });
  AI.applyProposal(s, AI.checkProposal(s, 'propose_spending_limit', { amount: 0, reason: 'r' }).proposal, 64);
  assert.equal(s.settings.limit.on, false);

  const rule = AI.checkProposal(s, 'propose_category_rule', { match: 'Linella', type: 'expense', category: 'food', reason: 'r' });
  assert.equal(rule.ok, true);
  AI.applyProposal(s, rule.proposal, 65);
  assert.ok((s.settings.rules || []).some((r) => r.match === 'linella'));

  assert.throws(() => AI.applyProposal(s, { name: 'propose_delete_record', id: 'gone' }), /gone/);
});

test('another currency needs a known rate', () => {
  const s = sample();
  s.settings.accounts.push({ id: 'usd', name: 'Dollar card', currency: 'USD', kind: 'card' });
  const p = { type: 'expense', date: '2026-12-01', amount: 10, account: 'Dollar card', category: 'food', reason: 'r' };
  assert.equal(AI.checkProposal(s, 'propose_add_record', p, { rateOf: () => null }).ok, false);
  const ok = AI.checkProposal(s, 'propose_add_record', p, { rateOf: () => 17.5 });
  assert.equal(ok.proposal.tx.base, 17500);
});

test('Claude and Gemini answers read the same', () => {
  const c = AI.readResponse('claude', { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'find_records', input: { text: 'gym' } }] });
  assert.equal(c.stop, 'tool');
  assert.equal(c.text, 'Looking.');
  assert.deepEqual(c.calls, [{ id: 't1', name: 'find_records', input: { text: 'gym' } }]);
  assert.equal(c.message.content.length, 3, 'thinking blocks are kept and sent back unchanged');
  assert.equal(AI.readResponse('claude', { stop_reason: 'refusal', content: [] }).stop, 'refusal');
  const g = AI.readResponse('gemini', { candidates: [{ content: { parts: [{ text: 'Hi' }, { functionCall: { name: 'month_summary', args: { month: '2026-11' } }, thoughtSignature: 'sig' }] } }] });
  assert.equal(g.stop, 'tool');
  assert.equal(g.calls[0].name, 'month_summary');
  assert.equal(g.message.parts[1].thoughtSignature, 'sig');
  const body = AI.requestBody('claude', { model: 'claude-opus-5-6', system: 'S', context: 'C', history: [] });
  assert.equal(body.thinking.type, 'adaptive');
  assert.equal(body.system[1].cache_control.type, 'ephemeral');
  assert.ok(!('temperature' in body));
  assert.ok(AI.requestBody('gemini', { system: 'S', history: [] }).tools[0].functionDeclarations.length);
});

test('a turn runs tools, collects proposals and questions, and changes nothing', async () => {
  const s = sample();
  const before = JSON.stringify(s);
  const replies = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'a', name: 'find_records', input: { text: 'market' } }] },
    { stop_reason: 'tool_use', content: [
      { type: 'text', text: 'You logged the market twice.' },
      { type: 'tool_use', id: 'b', name: 'propose_delete_record', input: { id: 'd2', reason: 'duplicate' } },
      { type: 'tool_use', id: 'c', name: 'ask_about_record', input: { id: 'nonote', question: 'What was this?' } },
      { type: 'tool_use', id: 'd', name: 'propose_delete_record', input: { id: 'nope', reason: 'x' } },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tap Accept to delete the copy.' }] },
  ];
  const sent = [];
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'check my records', send: async (b) => { sent.push(b); return replies.shift(); } });
  assert.equal(sent.length, 3);
  assert.equal(r.proposals.length, 1);
  assert.equal(r.proposals[0].proposal.id, 'd2');
  assert.equal(r.questions[0].txIds[0], 'nonote');
  assert.match(r.text, /twice[\s\S]*Accept/);
  // The bad id came back to the model as an error, not a proposal.
  const last = sent[2].messages.at(-1);
  assert.ok(last.content.some((x) => x.tool_use_id === 'd' && x.is_error));
  assert.equal(r.history.at(-1).role, 'assistant');
  assert.equal(JSON.stringify(s), before, 'nothing changed in the data');
});

test('a turn that never stops calling tools ends cleanly', async () => {
  const loop = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x', name: 'wealth_snapshot', input: {} }] };
  const r = await AI.runTurn({ state: sample(), today: TODAY, provider: 'claude', model: 'm', text: 'hi', send: async () => loop, maxSteps: 3 });
  assert.equal(r.stop, 'steps');
  assert.match(r.text, /too many steps/);
  assert.notEqual(r.history.at(-1).role, 'user');
});

test('questions about records: duplicates, big amounts, no note, "Other", monthly bills', () => {
  const s = sample();
  const qs = AI.recordQuestions(s, TODAY, { max: 20 });
  const kinds = Object.fromEntries(qs.map((q) => [q.txIds.join(','), q.kind]));
  assert.equal(kinds['d1,d2'], 'dupe');
  assert.equal(kinds.big, 'big');
  assert.equal(kinds.nonote, 'nonote');
  assert.ok(Object.values(kinds).includes('bill') || Object.values(kinds).includes('other'));
  assert.ok(!qs.some((q) => q.txIds.includes('fresh')), 'records from the last 2 days wait');
  assert.ok(qs.every((q) => AI.answersFor(q).length >= 2));
  // "It's right" is remembered on the record, so it is not asked again.
  AI.markAnswered(s, ['big'], 70);
  assert.ok(!AI.recordQuestions(s, TODAY, { max: 20 }).some((q) => q.txIds.includes('big')));
  assert.equal(AI.recordQuestions(s, TODAY, { max: 2 }).length, 2);
});

test('a weekly round is due only with the coach on and a week gone', () => {
  const s = sample();
  assert.equal(AI.roundDue(s, TODAY), 0);
  s.meta.ai = { on: true };
  assert.ok(AI.roundDue(s, TODAY) > 0);
  s.meta.ai.lastRoundAt = '2026-12-01';
  assert.equal(AI.roundDue(s, TODAY), 0);
  s.meta.ai.lastRoundAt = '2026-11-27';
  assert.ok(AI.roundDue(s, TODAY) > 0);
});

test('Auto picks the right model for each message', () => {
  const pick = (t) => AI.pickAuto('claude', t).model;
  assert.equal(pick('Make me a 12-month plan to grow my savings and start investing'), 'claude-fable-5-2');
  assert.equal(pick('How am I doing this month? Be honest.'), 'claude-opus-5-6');
  assert.equal(pick('Where am I wasting money?'), 'claude-opus-5-6');
  assert.equal(pick('can I afford a 3000 phone?'), 'claude-sonnet-5-6');
  assert.equal(pick('add lunch 120 yesterday'), 'claude-haiku-5-5');
  assert.equal(AI.pickAuto('claude', 'add lunch 120').effort, 'low');
  // Gemini has two models: the big plan goes to Pro, the small change to Flash.
  assert.equal(AI.pickAuto('gemini', 'Make me a 12-month plan to grow my savings').model, 'gemini-3.8-flash');
  assert.equal(AI.pickAuto('gemini', 'add lunch 120').model, 'gemini-3.5-flash-lite');
  assert.equal(AI.aiPrefs({ meta: { ai: { model: 'auto' } } }).model, 'auto');
  assert.equal(AI.aiPrefs({ meta: { ai: { model: 'claude-fable-5-2' } } }).model, 'claude-fable-5-2');
  assert.equal(AI.aiPrefs({ meta: { ai: { model: 'gpt-9' } } }).model, 'auto');
});

test('what an answer cost: tokens from both providers, priced per model', () => {
  const c = AI.usageOf('claude', { usage: { input_tokens: 1000, cache_read_input_tokens: 19000, cache_creation_input_tokens: 0, output_tokens: 600 } });
  assert.deepEqual(c, { input: 1000, cacheRead: 19000, cacheWrite: 0, output: 600 });
  const g = AI.usageOf('gemini', { usageMetadata: { promptTokenCount: 5000, cachedContentTokenCount: 1000, candidatesTokenCount: 300, thoughtsTokenCount: 200 } });
  assert.deepEqual(g, { input: 4000, cacheRead: 1000, cacheWrite: 0, output: 500 });
  // Haiku 5.5: 1000 × 0.1 + 19000 × 0.01 + 600 × 0.5 = 590 → $0.00059
  assert.ok(Math.abs(AI.costOf('claude-haiku-5-5', c) - 0.00059) < 1e-9);
  assert.ok(AI.costOf('claude-fable-5-2', c) > AI.costOf('claude-opus-5-6', c));
  assert.equal(AI.costOf('unknown', c), 0);
  assert.equal(AI.usd(0.00059), '$0.0006');
  assert.equal(AI.usd(0.0123), '$0.012');
  assert.equal(AI.usd(0.345), '$0.34');
  const t = AI.typicalCost('claude-opus-5-6');
  assert.ok(t.lo > 0 && t.hi > t.lo);
});

test('AI spending adds up by month and model, keeping 12 months', () => {
  const meta = {};
  AI.recordSpend(meta, '2026-12', 'claude-opus-5-6', 0.1);
  AI.recordSpend(meta, '2026-12', 'claude-haiku-5-5', 0.001);
  const m = AI.spendIn({ meta }, '2026-12');
  assert.equal(m.n, 2);
  assert.ok(Math.abs(m.usd - 0.101) < 1e-9);
  assert.equal(m.byModel['claude-opus-5-6'].n, 1);
  for (let i = 1; i <= 13; i++) AI.recordSpend(meta, `2025-${String(i).padStart(2, '0')}`.replace('2025-13', '2024-12'), 'x', 0);
  assert.equal(Object.keys(meta.ai.spend).length, 12);
  assert.ok(meta.ai.spend['2026-12']);
});

test('a turn reports time, tokens, cost and the model that answered', async () => {
  let t = 1000;
  const replies = [
    { model: 'claude-opus-5-6', stop_reason: 'tool_use', usage: { input_tokens: 100, output_tokens: 50 }, content: [{ type: 'tool_use', id: 'a', name: 'wealth_snapshot', input: {} }] },
    { model: 'claude-opus-5-6', stop_reason: 'end_turn', usage: { input_tokens: 200, cache_read_input_tokens: 1000, output_tokens: 80 }, content: [{ type: 'text', text: 'Save more.' }] },
  ];
  const sent = [];
  const r = await AI.runTurn({ state: sample(), today: TODAY, provider: 'claude', model: 'claude-opus-5-6', effort: 'medium', text: 'hi', send: async (b) => { sent.push(b); t += 1700; return replies.shift(); }, now: () => t });
  assert.equal(r.ms, 3400);
  assert.deepEqual(r.usage, { input: 300, cacheRead: 1000, cacheWrite: 0, output: 130 });
  assert.ok(Math.abs(r.cost - AI.costOf('claude-opus-5-6', r.usage)) < 1e-12);
  assert.equal(r.model, 'claude-opus-5-6');
  assert.equal(sent[0].output_config.effort, 'medium');
});

test('OpenRouter: one key for many companies, OpenAI-style messages, exact cost from OpenRouter', async () => {
  // Model names: company/model; any listed or typed one is kept.
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'openrouter', model: 'mistralai/mistral-large' } } }).model, 'mistralai/mistral-large');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'openrouter', model: 'no slash' } } }).model, 'auto');
  assert.equal(AI.customOk('openrouter', 'openai/gpt-6.2-sol'), true);
  assert.equal(AI.customOk('openrouter', '../x'), false);
  assert.equal(AI.pickAuto('openrouter', 'Make me a 5 year plan to buy an apartment').model, 'openai/gpt-6.2-sol');
  assert.equal(AI.pickAuto('openrouter', 'add 50 coffee').model, 'deepseek/deepseek-v4-flash');
  assert.equal(AI.pickAuto('openrouter', 'what did I spend on food today?').model, 'openai/gpt-6-luna');

  const body = AI.requestBody('openrouter', { model: 'openai/gpt-6.2-sol', system: 'S', context: 'C', history: [AI.userMessage('openrouter', 'hi')], effort: 'medium' });
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /^S\n\nC$/);
  assert.deepEqual(body.messages[1], { role: 'user', content: 'hi' });
  assert.deepEqual(body.usage, { include: true });
  assert.deepEqual(body.reasoning, { effort: 'medium' });
  assert.equal(body.tools[0].type, 'function');
  assert.ok(body.tools.every((t) => t.function.name && t.function.parameters?.type === 'object'));

  const s = sample();
  const before = JSON.stringify(s);
  const replies = [
    { model: 'openai/gpt-6.2-sol', usage: { prompt_tokens: 5000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 3000 }, cost: 0.0031 },
      choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'month_summary', arguments: '{"month":"2026-11"}' } },
        { id: 'c2', type: 'function', function: { name: 'propose_edit_record', arguments: JSON.stringify({ id: 'nonote', note: 'lunch', reason: 'no note' }) } },
      ] } }] },
    { model: 'openai/gpt-6.2-sol', usage: { prompt_tokens: 6000, completion_tokens: 300, cost: 0.0049 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done. Accept the note fix.' } }] },
  ];
  const sent = [];
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'openrouter', model: 'openai/gpt-6.2-sol', text: 'check November', send: async (b) => { sent.push(structuredClone(b)); return replies.shift(); } });
  assert.equal(r.text, 'Done. Accept the note fix.');
  assert.equal(r.proposals.length, 1);
  assert.equal(JSON.stringify(s), before, 'nothing changed');
  // Each tool answer is its own "tool" message, tied to its call.
  const tools = sent[1].messages.filter((m) => m.role === 'tool');
  assert.deepEqual(tools.map((m) => m.tool_call_id), ['c1', 'c2']);
  assert.ok(JSON.parse(tools[0].content).month);
  // The cost is OpenRouter's own, added up; tokens read the same as the other providers.
  assert.equal(Math.round(r.cost * 1e4), 80);
  assert.equal(r.exact, true);
  assert.deepEqual(r.usage, { input: 8000, cacheRead: 3000, cacheWrite: 0, output: 500 });
  assert.equal(r.history.at(-1).role, 'assistant');

  // Without a cost from OpenRouter, the price list is used and it isn't exact.
  const r2 = await AI.runTurn({ state: s, today: TODAY, provider: 'openrouter', model: 'openai/gpt-6.2-sol', text: 'hi', send: async () => ({ usage: { prompt_tokens: 1000000, completion_tokens: 0 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] }) });
  assert.equal(r2.exact, false);
  assert.equal(r2.cost, 2);
  // Broken arguments from a model don't crash the turn.
  assert.deepEqual(AI.readResponse('openrouter', { choices: [{ message: { tool_calls: [{ id: 'x', function: { name: 'month_summary', arguments: '{bad' } }] } }] }).calls[0].input, {});
  assert.equal(AI.readResponse('openrouter', { choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }).stop, 'refusal');
});

test('Other: any OpenAI-style service, only standard fields, priced with your own prices', async () => {
  // No Auto and no default model: you type it, capitals allowed.
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'other', model: 'auto' } } }).model, '');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'other', model: 'Qwen/Qwen2.5-72B-Instruct' } } }).model, 'Qwen/Qwen2.5-72B-Instruct');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'other', model: 'qwen3:14b' } } }).model, 'qwen3:14b');
  assert.equal(AI.customOk('other', 'bad name'), false);
  assert.equal(AI.pickAuto('other', 'hi').model, '');
  assert.equal(AI.modelName(''), 'no model yet');

  const body = AI.requestBody('other', { model: 'gpt-5', system: 'S', context: 'C', history: [AI.userMessage('other', 'hi')] });
  assert.deepEqual(Object.keys(body).sort(), ['messages', 'model', 'tools']);
  assert.equal(body.messages[0].role, 'system');

  // Prices: none → unknown (0), yours → used; 0 is fine for a model on your PC.
  assert.equal(AI.otherPrice({ meta: { ai: {} } }), null);
  assert.equal(AI.otherPrice({ meta: { ai: { otherPrice: { in: '', out: 2 } } } }), null);
  assert.deepEqual(AI.otherPrice({ meta: { ai: { otherPrice: { in: 0, out: 0 } } } }), { in: 0, out: 0, cacheRead: 0, cacheWrite: 0 });
  const price = AI.otherPrice({ meta: { ai: { otherPrice: { in: 2, out: 8 } } } });
  const r = await AI.runTurn({ state: sample(), today: TODAY, provider: 'other', model: 'gpt-5', text: 'hi', price,
    send: async () => ({ usage: { prompt_tokens: 1000000, completion_tokens: 500000 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] }) });
  assert.equal(r.text, 'ok');
  assert.equal(r.cost, 6);
  assert.equal(r.exact, false);
  const r0 = await AI.runTurn({ state: sample(), today: TODAY, provider: 'other', model: 'gpt-5', text: 'hi',
    send: async () => ({ usage: { prompt_tokens: 1000 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] }) });
  assert.equal(r0.cost, 0);
});

// ---------- 1.158.0: a smarter coach ----------

test('a turn streams its steps, draws cards, offers reply buttons and checks its numbers', async () => {
  const s = sample();
  const replies = [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'a', name: 'month_summary', input: { month: '2026-11' } }] },
    { stop_reason: 'tool_use', content: [
      { type: 'text', text: 'November: you spent 10 000 and kept 9 999 999.' },
      { type: 'tool_use', id: 'b', name: 'show_card', input: { kind: 'categories', month: '2026-11' } },
      { type: 'tool_use', id: 'c', name: 'suggest_replies', input: { replies: ['Tell me more', 'Make it a plan', '', 'x'.repeat(90), 'fifth'] } },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Cut the party budget.' }] },
  ];
  const steps = [];
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'November?', send: async () => replies.shift(), onStep: (e) => steps.push(e) });
  assert.deepEqual(steps.filter((e) => e.type === 'tool').map((e) => e.label), ['Looking at November 2026', 'Drawing a card', 'Writing reply buttons']);
  assert.ok(steps.some((e) => e.type === 'text' && /November/.test(e.text)), 'text shows before the end');
  assert.deepEqual(r.cards, [{ kind: 'categories', month: '2026-11' }]);
  assert.equal(r.replies.length, 4);
  assert.equal(r.replies[2].length, 60);
  assert.deepEqual(r.unchecked, ['9 999 999'], 'the made-up number is flagged, the real one is not');
});

test('the number check: real, rounded and bani amounts pass; years and small numbers are ignored', () => {
  const src = [JSON.stringify({ spent: '19974', total: 24198200, kept: '1250.5' })];
  assert.deepEqual(AI.uncheckedNumbers('You spent 19 974 MDL, about 242 000 in all, kept 1 250.50 in 2026, on 3 days. Also 77 777.', src), ['77 777']);
  // A round "about" figure within 3% of a real one passes; one far from everything does not.
  assert.deepEqual(AI.uncheckedNumbers('About 19 500 a month, maybe 30 000 later.', src), ['30 000']);
});

test('cards are cleaned and drawn from the records', () => {
  const s = sample();
  assert.equal(AI.cardSpec({ kind: 'nope' }), null);
  assert.deepEqual(AI.cardSpec({ kind: 'trend', months: 99, month: 'x' }), { kind: 'trend', months: 24 });
  const cats = AI.cardData(s, { kind: 'categories', month: '2026-11' }, TODAY);
  assert.equal(cats.rows[0].name.length > 0, true);
  assert.equal(cats.rows[0].value >= cats.rows.at(-1).value, true);
  const m = AI.cardData(s, { kind: 'month', month: '2026-11' }, TODAY);
  assert.equal(m.income, 2000000);
  assert.equal(AI.cardData(s, { kind: 'trend', months: 3 }, TODAY).points.length, 3);
  assert.deepEqual(AI.cardData(s, { kind: 'records', text: 'gym' }, TODAY).count, 3);
});

test('memory and plans: proposed, accepted, edited, ticked; they go to the coach with every question', () => {
  const s = sample();
  const rem = AI.checkProposal(s, 'propose_remember', { note: 'Gym is a fixed cost they keep', reason: 'they said so' });
  assert.ok(rem.ok);
  AI.applyProposal(s, rem.proposal, 1000);
  assert.equal(AI.coachNotes(s).length, 1);
  assert.equal(AI.checkProposal(s, 'propose_remember', { note: 'gym is a fixed cost they keep', reason: 'x' }).ok, false, 'not twice');
  const id = AI.coachNotes(s)[0].id;
  assert.ok(AI.editNote(s, id, 'Gym stays', 2000));
  assert.match(AI.memoryContext(s, TODAY), /Gym stays/);
  assert.match(AI.dataContext(s, TODAY), /remember/);
  const plan = AI.checkProposal(s, 'propose_plan', { title: 'Deposit', steps: [{ text: 'Compare 3 banks', due: '2026-12-03' }, { text: 'Open the deposit', due: '2026-12-20' }, { text: '' }], reason: 'idle cash' });
  assert.equal(plan.lines.length, 2);
  AI.applyProposal(s, plan.proposal, 3000);
  const p = AI.coachPlans(s)[0];
  assert.equal(AI.dueSteps(s, TODAY).length, 1, 'the first step is late');
  assert.match(AI.memoryContext(s, TODAY), /\[LATE\] Compare 3 banks/);
  AI.tickStep(s, p.id, p.steps[0].id, true, 4000);
  assert.equal(AI.dueSteps(s, TODAY).length, 0);
  AI.tickStep(s, p.id, p.steps[1].id, true, 5000);
  assert.ok(AI.coachPlans(s)[0].doneAt, 'all steps done: the plan is done');
  AI.forgetNote(s, id, 6000);
  assert.equal(AI.coachNotes(s).length, 0);
  assert.equal(s.deleted[id], 6000, 'the deletion syncs');
});

test('new changes it can propose: budget, goal, recategorize, merge names, move money', () => {
  const s = sample();
  const food = s.settings.categories.find((c) => c.id === 'food');
  const b = AI.checkProposal(s, 'propose_budget', { category: food.name, amount: 3000, reason: 'r' });
  AI.applyProposal(s, b.proposal, 10);
  assert.equal(food.budget, 300000);
  const g = AI.checkProposal(s, 'propose_goal', { name: 'Car', target: 50000, deadline: '2027-12-31', reason: 'r' });
  AI.applyProposal(s, g.proposal, 10);
  assert.equal(s.goals.at(-1).target, 5000000);
  const rc = AI.checkProposal(s, 'propose_recategorize', { ids: ['gym1', 'gym2', 'gym3', 'in1'], category: food.name, reason: 'r' });
  assert.equal(rc.ok, false, 'income and spending mixed');
  const rc2 = AI.checkProposal(s, 'propose_recategorize', { ids: ['gym1', 'gym2', 'nope'], category: food.name, reason: 'r' });
  AI.applyProposal(s, rc2.proposal, 10);
  assert.equal(s.tx.find((t) => t.id === 'gym2').category, 'food');
  const mg = AI.checkProposal(s, 'propose_merge_names', { names: ['groceries 1', 'groceries 2'], to: 'Groceries', reason: 'r' });
  assert.match(mg.lines[0], /^8 records/);
  AI.applyProposal(s, mg.proposal, 10);
  assert.equal(s.tx.filter((t) => t.note === 'Groceries').length, 8);
  const accs = s.settings.accounts.filter((a) => (a.currency || s.settings.currency) === s.settings.currency);
  if (accs.length >= 2) {
    const mv = AI.checkProposal(s, 'propose_move_money', { from: accs[0].name, to: accs[1].name, amount: 100, date: TODAY, reason: 'r' });
    assert.ok(mv.ok, mv.error);
    AI.applyProposal(s, mv.proposal, 10);
    assert.equal(s.tx.at(-1).type, 'transfer');
  }
});

test('the conversation is cached for Claude without touching the history', () => {
  const h = [AI.userMessage('claude', 'hi')];
  const body = AI.requestBody('claude', { model: 'claude-opus-5-6', system: 'S', context: 'C', history: h });
  assert.deepEqual(body.messages.at(-1).content.at(-1).cache_control, { type: 'ephemeral' });
  assert.equal(h[0].content[0].cache_control, undefined);
});

test('the coach writes on its own: month review first week, limit alert, weekly review, each once', () => {
  const s = sample();
  assert.equal(AI.autoDue(s, '2026-12-05', {}).kind, 'month');
  assert.equal(AI.autoDue(s, '2026-12-05', { autoMonth: '2026-12' }).kind, 'week');
  assert.equal(AI.autoDue(s, '2026-12-05', { autoMonth: '2026-12', autoWeek: AI.autoDue(s, '2026-12-05', { autoMonth: '2026-12' }).key }), null);
  s.settings.limit = { on: true, amount: 100000 };
  assert.equal(AI.autoDue(s, '2026-12-05', { autoMonth: '2026-12' }).kind, 'limit');
  assert.equal(AI.cheapModel('claude'), 'claude-haiku-5-5');
});

test('month_summary lists spending by category with names and amounts', () => {
  const r = AI.runReadTool(sample(), 'month_summary', { month: '2026-11' }, TODAY);
  const entries = Object.entries(r.spending_by_category);
  assert.ok(entries.length >= 2);
  assert.ok(entries.every(([k, v]) => !/^\d+$/.test(k) && /^\d/.test(v)), JSON.stringify(entries));
});

test('a due plan step shows in Home\'s "Do this next"', async () => {
  const { nextSteps } = await import('../js/nextsteps.js');
  const s = sample();
  const plan = AI.checkProposal(s, 'propose_plan', { title: 'Deposit', steps: [{ text: 'Compare 3 banks', due: '2026-12-01' }], reason: 'r' });
  AI.applyProposal(s, plan.proposal, 1);
  assert.ok(nextSteps(s, TODAY, { max: 20 }).some((x) => /Compare 3 banks/.test(x.title)));
});

test('Claude: thinking from earlier questions is not sent back (the instructions change between questions)', async () => {
  const { dropOldThinking, requestBody } = await import('../js/ai.js');
  const think = { type: 'thinking', thinking: 'hmm', signature: 'sig' };
  const history = [
    { role: 'user', content: [{ type: 'text', text: 'first question' }] },
    { role: 'assistant', content: [think, { type: 'tool_use', id: 't1', name: 'month_summary', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{}' }] },
    { role: 'assistant', content: [think, { type: 'text', text: 'first answer' }] },
    { role: 'user', content: [{ type: 'text', text: 'second question' }] },
    { role: 'assistant', content: [think, { type: 'tool_use', id: 't2', name: 'month_summary', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: '{}' }] },
  ];
  const out = dropOldThinking(history);
  assert.equal(out[1].content.some((b) => b.type === 'thinking'), false, 'earlier question: no thinking');
  assert.equal(out[1].content[0].type, 'tool_use', 'its tool call stays');
  assert.deepEqual(out[3].content, [{ type: 'text', text: 'first answer' }], 'its words stay');
  assert.equal(out[5].content[0].type, 'thinking', 'the current question keeps its thinking between tool calls');
  assert.equal(history[1].content.length, 2, 'the saved conversation is not changed');
  const body = requestBody('claude', { model: 'claude-sonnet-5-6', system: 's', context: 'c', history });
  assert.equal(body.messages[3].content.some((b) => b.type === 'thinking'), false);
});

// What every AI service insists on: no empty answer inside a conversation, and every tool call
// followed by its result. A conversation that breaks this is refused at the NEXT question.
function conversationProblems(provider, messages) {
  const bad = [];
  messages.forEach((m, i) => {
    const next = messages[i + 1];
    if (provider === 'gemini') {
      if (m.role !== 'model') return;
      if (!m.parts.some((p) => p.functionCall || (typeof p.text === 'string' && p.text.trim()))) bad.push(`empty answer at ${i}`);
      if (m.parts.some((p) => p.functionCall) && !next?.parts?.some((p) => p.functionResponse)) bad.push(`tool call without result at ${i}`);
    } else if (provider === 'openai') {
      // The kept form ({items}) or the flat list that is sent.
      const calls = m.type === 'function_call' ? [m] : (m.items || []).filter((x) => x.type === 'function_call');
      if (m.role === 'assistant' && !calls.length && !(m.items ? m.items.some((x) => x.type === 'message' && x.content.some((c) => c.text?.trim())) : String(m.content || '').trim())) bad.push(`empty answer at ${i}`);
      for (const c of calls) if (!messages.slice(i + 1).some((x) => x.output != null && x.call_id === c.call_id)) bad.push(`tool call without result at ${i}`);
      if (m.type === 'function_call_output' && !messages.slice(0, i).some((x) => x.type === 'function_call' && x.call_id === m.call_id)) bad.push(`result without its call at ${i}`);
    } else if (AI.openaiLike(provider)) {
      if (m.role !== 'assistant') return;
      if (!m.tool_calls?.length && !String(m.content || '').trim()) bad.push(`empty answer at ${i}`);
      for (const c of m.tool_calls || []) if (!messages.slice(i + 1).some((x) => x.role === 'tool' && x.tool_call_id === c.id)) bad.push(`tool call without result at ${i}`);
    } else {
      if (m.role !== 'assistant') return;
      if (!m.content.some((b) => b.type === 'tool_use' || (b.type === 'text' && b.text.trim()))) bad.push(`empty answer at ${i}`);
      for (const b of m.content) if (b.type === 'tool_use' && !(next?.role === 'user' && next.content.some((x) => x.type === 'tool_result' && x.tool_use_id === b.id))) bad.push(`tool call without result at ${i}`);
    }
  });
  return bad;
}
const messagesOf = (provider, body) => (provider === 'gemini' ? body.contents : provider === 'openai' ? body.input : provider === 'claude' ? body.messages : body.messages.slice(1));
// One made-up answer in each service's shape: words and/or one tool call.
function fakeAnswer(provider, { text = '', tool = null } = {}) {
  if (provider === 'gemini') return { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [...(text ? [{ text }] : []), ...(tool ? [{ functionCall: { name: tool, args: {} } }] : [])] } }] };
  if (provider === 'openai') return { status: 'completed', output: [{ type: 'reasoning', id: 'rs1', summary: [], encrypted_content: 'sealed' }, ...(text ? [{ type: 'message', id: 'm1', role: 'assistant', content: [{ type: 'output_text', text }] }] : []), ...(tool ? [{ type: 'function_call', id: 'f1', call_id: 'c1', name: tool, arguments: '{}' }] : [])] };
  if (AI.openaiLike(provider)) return { choices: [{ finish_reason: tool ? 'tool_calls' : 'stop', message: { role: 'assistant', content: text, ...(tool ? { tool_calls: [{ id: 'c1', type: 'function', function: { name: tool, arguments: '{}' } }] } : {}) } }] };
  return { stop_reason: tool ? 'tool_use' : 'end_turn', content: [...(text ? [{ type: 'text', text }] : []), ...(tool ? [{ type: 'tool_use', id: 'c1', name: tool, input: {} }] : [])] };
}

for (const provider of ['claude', 'openai', 'gemini', 'openrouter']) {
  test(`${provider}: after "too many steps" the next question is still accepted (no tool call left without its result)`, async () => {
    const s = sample();
    const first = await AI.runTurn({ state: s, today: TODAY, provider, model: 'm', text: 'hi', send: async () => fakeAnswer(provider, { tool: 'wealth_snapshot' }), maxSteps: 2 });
    assert.equal(first.stop, 'steps');
    assert.deepEqual(conversationProblems(provider, first.history), []);
    const sent = [];
    await AI.runTurn({ state: s, today: TODAY, provider, model: 'm', history: first.history, text: 'and now?', send: async (b) => { sent.push(b); return fakeAnswer(provider, { text: 'Fine.' }); } });
    assert.deepEqual(conversationProblems(provider, messagesOf(provider, sent[0])), []);
  });

  test(`${provider}: an answer that ends with nothing after its buttons does not break the next question`, async () => {
    const s = sample();
    // Words and reply buttons, then (after the buttons' result) the AI has nothing more to say.
    const replies = [fakeAnswer(provider, { text: 'You are on track.', tool: 'suggest_replies' }), fakeAnswer(provider, {})];
    const first = await AI.runTurn({ state: s, today: TODAY, provider, model: 'm', text: 'hi', send: async () => replies.shift() });
    assert.equal(first.text, 'You are on track.');
    assert.deepEqual(conversationProblems(provider, first.history), []);
    const sent = [];
    await AI.runTurn({ state: s, today: TODAY, provider, model: 'm', history: first.history, text: 'and now?', send: async (b) => { sent.push(b); return fakeAnswer(provider, { text: 'Fine.' }); } });
    assert.deepEqual(conversationProblems(provider, messagesOf(provider, sent[0])), []);
  });
}

for (const provider of ['claude', 'openai', 'gemini', 'openrouter']) {
  test(`${provider}: a long chat is kept from one of your questions on, never from the middle of a tool round`, async () => {
    const s = sample();
    let history = [];
    for (let q = 0; q < 12; q++) {
      const replies = [fakeAnswer(provider, { text: 'Looking.', tool: 'wealth_snapshot' }), fakeAnswer(provider, { text: `Answer ${q}.` })];
      history = (await AI.runTurn({ state: s, today: TODAY, provider, model: 'm', history, text: `question ${q}`, send: async () => replies.shift() })).history;
    }
    assert.equal(history.length, 48);
    assert.equal(AI.trimHistory(history, 60), history, 'short enough: kept whole');
    for (const max of [5, 6, 7, 8, 30, 31]) {
      const kept = AI.trimHistory(history, max);
      assert.ok(kept.length <= max && kept.length >= max - 3, `about ${max} messages kept`);
      assert.equal(kept[0].role, 'user');
      assert.match(JSON.stringify(kept[0]), /question \d+/, 'starts at a question');
      assert.deepEqual(kept, history.slice(-kept.length), 'the newest part, unchanged');
      // The next question after a reload is one the AI accepts (no tool result without its call).
      const sent = [];
      await AI.runTurn({ state: s, today: TODAY, provider, model: 'm', history: kept, text: 'next', send: async (b) => { sent.push(b); return fakeAnswer(provider, { text: 'Fine.' }); } });
      const msgs = messagesOf(provider, sent[0]);
      assert.deepEqual(conversationProblems(provider, msgs), []);
      const orphan = msgs[0].role === 'tool' || msgs[0].content?.some?.((b) => b.type === 'tool_result') || msgs[0].parts?.some((p) => p.functionResponse);
      assert.equal(!!orphan, false);
    }
    assert.deepEqual(AI.trimHistory(history, 1), [], 'no room for a whole question: nothing, not a broken piece');
    // A chat an older version kept cut in the wrong place is mended when read.
    assert.deepEqual(AI.trimHistory(history.slice(-7), 60), history.slice(-4));
  });
}

test('a declined answer with no words is kept as words, so the chat goes on', async () => {
  const r = await AI.runTurn({ state: sample(), today: TODAY, provider: 'claude', model: 'm', text: 'hi', send: async () => ({ stop_reason: 'refusal', content: [] }) });
  assert.match(r.text, /declined/);
  assert.deepEqual(conversationProblems('claude', r.history), []);
});

test('a "forget this" proposal can be accepted (its id is a note, not a record)', () => {
  const s = sample();
  AI.addNote(s, 'Gym is paid by work', 1000);
  const id = AI.coachNotes(s)[0].id;
  const chk = AI.checkProposal(s, 'propose_forget', { id, reason: 'out of date' });
  assert.ok(chk.ok);
  assert.equal(AI.applyProposal(s, chk.proposal, 2000).text, 'Forgotten');
  assert.equal(AI.coachNotes(s).length, 0);
  assert.equal(s.deleted[id], 2000, 'stays forgotten on the other devices');
  // A note that is gone already (forgotten on another device) says so, in its own words.
  assert.throws(() => AI.applyProposal(s, chk.proposal, 3000), /already forgotten/);
  // A record that is gone still stops a record proposal.
  assert.throws(() => AI.applyProposal(s, { name: 'propose_delete_record', id: 'nope' }), /record is gone/);
});

test('a turn that ends with only a card and buttons is asked once more for the words', async () => {
  const U = { input_tokens: 10, output_tokens: 5 };
  const replies = [
    { stop_reason: 'tool_use', usage: U, content: [{ type: 'tool_use', id: 't1', name: 'show_card', input: { kind: 'trend', months: 12 } }, { type: 'tool_use', id: 't2', name: 'suggest_replies', input: { replies: ['More'] } }] },
    { stop_reason: 'end_turn', usage: U, content: [] },
    { stop_reason: 'end_turn', usage: U, content: [{ type: 'text', text: '**Yes, you earn well.**' }] },
  ];
  const sent = [];
  const r = await AI.runTurn({ state: sample(), today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'am I earning well?', send: async (b) => { sent.push(structuredClone(b)); return replies.shift(); } });
  assert.equal(r.text, '**Yes, you earn well.**');
  assert.equal(r.cards.length, 1);
  assert.deepEqual(r.replies, ['More']);
  const last = sent[2].messages.at(-1);
  assert.equal(last.role, 'user');
  assert.ok(last.content.some((b) => b.type === 'tool_result') && last.content.at(-1).text === AI.NUDGE, 'the nudge follows the tool results');
  assert.ok(!sent[2].messages.some((m) => m.role === 'assistant' && !m.content.length), 'the empty answer is not sent back');
  // Asked once only: a second silence ends the turn.
  const quiet = [{ stop_reason: 'end_turn', usage: U, content: [] }, { stop_reason: 'end_turn', usage: U, content: [] }];
  const r2 = await AI.runTurn({ state: sample(), today: TODAY, provider: 'claude', model: 'm', text: 'hi', send: async () => quiet.shift() });
  assert.equal(r2.text, '');
  assert.equal(quiet.length, 0);
});

test('the app\'s filler words never reach the owner, even when the AI copies them', async () => {
  const U = { input_tokens: 10, output_tokens: 5 };
  const replies = [{ stop_reason: 'end_turn', usage: U, content: [{ type: 'text', text: 'Both records stay.\n\n(…)' }] }];
  const r = await AI.runTurn({ state: sample(), today: TODAY, provider: 'claude', model: 'm', text: 'both real', send: async () => replies.shift() });
  assert.equal(r.text, 'Both records stay.');
});

test('the plan: timeline_at and plan_summary read the one forecast; a planned buy waits for Accept', async () => {
  const { timelineAt, planText } = await import('../js/planbrief.js');
  const s = sample();
  s.recurring = [{ id: 'rent', type: 'expense', amount: 450000, currency: s.settings.currency, account: s.settings.accounts[0].id, category: 'other', note: 'made-up rent', every: 'month', start: '2026-12-20' }];
  const at = AI.runReadTool(s, 'timeline_at', { date: '2026-12-20' }, TODAY);
  const raw = timelineAt(s, TODAY, '2026-12-20');
  assert.equal(at.spending_money, String(raw.spending / 100));
  assert.equal(at.all_money, String(raw.total / 100));
  assert.deepEqual(at.due_that_day, [{ what: 'made-up rent', amount: '-4500', kind: 'recurring' }]);
  assert.equal(at.lowest_until_then.date, raw.lowest.date);
  assert.match(AI.runReadTool(s, 'timeline_at', { date: '2026-01-01' }, TODAY).error, /past/);
  assert.equal(AI.runReadTool(s, 'plan_summary', {}, TODAY).text, planText(s, TODAY));
  assert.match(AI.runReadTool(s, 'plan_summary', { days: 500 }, TODAY).text, /Next 90 days/);
  assert.equal(AI.stepLabel('timeline_at', { date: '2026-12-20' }), 'Looking ahead to 2026-12-20');

  // Proposing changes nothing; Accept adds it to Plan → Planned the normal way.
  assert.equal(AI.checkProposal(s, 'propose_planned_buy', { name: 'Car insurance', amount: 3500, month: '2026-11', reason: 'r' }, { today: TODAY }).ok, false, 'a month that is over');
  assert.equal(AI.checkProposal(s, 'propose_planned_buy', { name: '', amount: 3500, month: '2027-03', reason: 'r' }).ok, false);
  assert.equal(AI.checkProposal(s, 'propose_planned_buy', { name: 'X', amount: 0, month: '2027-03', reason: 'r' }).ok, false);
  const p = AI.checkProposal(s, 'propose_planned_buy', { name: 'Car insurance', amount: 3500, month: '2027-03', reason: 'due every March' }, { today: TODAY });
  assert.ok(p.ok, p.error);
  assert.equal(p.title, 'Plan a buy: Car insurance, 3500 MDL in March 2027');
  assert.equal(s.settings.planned?.length || 0, 0, 'nothing saved before Accept');
  const now = Date.parse('2026-12-05T10:00:00Z');
  assert.match(AI.applyProposal(s, p.proposal, now).text, /Planned buy added/);
  const plan = s.settings.planned.at(-1);
  assert.equal(plan.name, 'Car insurance');
  assert.equal(plan.amount, 350000);
  assert.equal(plan.month, '2027-03');
  assert.equal(plan.from, '2026-12');
  assert.equal(plan.keep, 'spending');
  assert.equal(plan.updatedAt, now);
  assert.equal(s.settings.updatedAt, now, 'synced like any plan');
  assert.equal(plan.by, 'ai');
  // It now shows in the forecast: on the 1st of March, spending money drops by it.
  const mar = AI.runReadTool(s, 'timeline_at', { date: '2027-03-01' }, TODAY);
  assert.ok(mar.due_that_day.some((e) => e.what === 'Car insurance' && e.amount === '-3500'), JSON.stringify(mar.due_that_day));
});

test('a planned buy in a turn is only a proposal (with today\'s month checked)', async () => {
  const s = sample();
  const before = JSON.stringify(s);
  const replies = [
    { stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 'a', name: 'plan_summary', input: {} },
      { type: 'tool_use', id: 'b', name: 'propose_planned_buy', input: { name: 'Made-up holiday', amount: 15000, month: '2027-07', reason: 'summer' } },
      { type: 'tool_use', id: 'c', name: 'propose_planned_buy', input: { name: 'Too late', amount: 100, month: '2026-10', reason: 'x' } },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tap Accept to plan it.' }] },
  ];
  const sent = [];
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'plan my holiday', send: async (b) => { sent.push(b); return replies.shift(); } });
  assert.equal(r.proposals.length, 1);
  assert.equal(r.proposals[0].proposal.plan.name, 'Made-up holiday');
  assert.ok(sent[1].messages.at(-1).content.some((x) => x.tool_use_id === 'c' && x.is_error), 'the past month came back as an error');
  assert.equal(JSON.stringify(s), before, 'nothing changed in the data');
});

test('the coach can propose a currency exchange and the whole event at once', () => {
  const s = normalizeState(defaultState());
  s.settings.accounts = [
    { id: 'usd', name: 'USD card', currency: 'USD', kind: 'card' },
    { id: 'mdl', name: 'MDL card', currency: 'MDL', kind: 'card' },
    { id: 'eur', name: 'EUR cash', currency: 'EUR', kind: 'cash' },
  ];
  const rateOf = (c) => ({ USD: 17, EUR: 19.5 }[c] || null);
  const day = '2026-12-16';
  // Without the arrived amount the rate of that day fills it in, marked as an estimate.
  const est = AI.checkProposal(s, 'propose_move_money', { from: 'USD card', to: 'EUR cash', amount: 195, date: day, reason: 'r' }, { rateOf });
  assert.ok(est.ok, est.error);
  assert.equal(est.proposal.estimated, true);
  assert.equal(est.proposal.tx.toAmount, 17000); // 195 USD × 17 / 19.5 = 170 EUR
  assert.match(est.title, /≈/);
  assert.ok(est.lines.some((l) => /Estimated at the rate of 2026-12-16/.test(l)));
  // No rate at all: then it has to ask.
  const miss = AI.checkProposal(s, 'propose_move_money', { from: 'USD card', to: 'MDL card', amount: 4800, date: day, reason: 'r' }, { rateOf: () => null });
  assert.equal(miss.ok, false);
  assert.match(miss.error, /rate/);
  const ex = AI.checkProposal(s, 'propose_move_money', { from: 'USD card', to: 'MDL card', amount: 4800, received: 81600, date: day, reason: 'r' }, { rateOf });
  assert.ok(ex.ok, ex.error);
  assert.match(ex.title, /^Exchange 4[  ]?800 USD → 81[  ]?600 MDL/);
  assert.equal(ex.proposal.tx.amount, 480000);
  assert.equal(ex.proposal.tx.toAmount, 8160000);
  assert.equal(ex.proposal.tx.currency, 'USD');
  assert.equal(ex.proposal.tx.base, 480000 * 17);
  const cash = AI.checkProposal(s, 'propose_move_money', { from: 'MDL card', to: 'EUR cash', amount: 87750, received: 4500, date: day, reason: 'r' }, { rateOf });
  assert.ok(cash.ok, cash.error);
  AI.applyProposal(s, ex.proposal, 10);
  AI.applyProposal(s, cash.proposal, 11);
  const [a, b] = s.tx.slice(-2);
  assert.equal(a.toAmount, 8160000);
  assert.equal(b.to, 'eur');
  assert.equal(b.toAmount, 450000);
  // The system prompt tells the coach to propose every record of one event together.
  const sys = AI.systemPrompt(s, day);
  assert.match(sys, /propose ALL of them in the same answer/);
  assert.match(sys, /Reply in the language of the owner's last message/);
  assert.doesNotMatch(sys, /Reply in English/);
  assert.match(sys, /exchange or ATM slip/);
});

test('GPT: your own OpenAI key, the Responses API, tools and reasoning kept between steps, cost from the price list', async () => {
  assert.equal(AI.pickAuto('openai', 'Make me a 12-month plan to grow my savings').model, 'gpt-6.3-astra');
  assert.equal(AI.pickAuto('openai', 'what did I spend on food today?').model, 'gpt-6.1-terra');
  assert.equal(AI.pickAuto('openai', 'add 50 coffee').model, 'gpt-6-luna');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'openai', model: 'gpt-6.2-astra' } } }).model, 'gpt-6.2-astra', 'a typed one is kept');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'openai', model: 'claude-opus-5-6' } } }).model, 'auto');
  const sent = [];
  const answers = [
    { status: 'completed', model: 'gpt-6.2-sol', usage: { input_tokens: 5000, input_tokens_details: { cached_tokens: 3000, cache_write_tokens: 1000 }, output_tokens: 200 },
      output: [{ type: 'reasoning', id: 'rs1', summary: [], encrypted_content: 'sealed' }, { type: 'function_call', id: 'f1', call_id: 'c1', name: 'month_summary', arguments: '{"month":"2026-11"}' }] },
    { status: 'completed', model: 'gpt-6.2-sol', usage: { input_tokens: 0, output_tokens: 0 }, output: [{ type: 'message', id: 'm1', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'All good.' }] }] },
  ];
  const s = sample();
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'openai', model: 'gpt-6.2-sol', text: 'check November', send: async (b) => { sent.push(structuredClone(b)); return answers.shift(); } });
  assert.equal(r.text, 'All good.');
  assert.ok(Math.abs(r.cost - (1000 * 2 + 3000 * 0.1 + 1000 * 2.5 + 200 * 10) / 1e6) < 1e-12);
  const [first, second] = sent;
  assert.equal(first.store, false, 'nothing kept at OpenAI');
  assert.ok(first.instructions.length > 100);
  assert.equal(first.messages, undefined);
  assert.ok(first.tools.every((t) => t.type === 'function' && t.name && t.parameters && t.strict === false));
  // The tool round goes back whole: its reasoning, the call (no id: nothing is stored) and the result.
  assert.deepEqual(second.input.slice(1, 3), [{ type: 'reasoning', id: 'rs1', summary: [], encrypted_content: 'sealed' }, { type: 'function_call', call_id: 'c1', name: 'month_summary', arguments: '{"month":"2026-11"}' }]);
  assert.equal(second.input[3].type, 'function_call_output');
  assert.equal(second.input[3].call_id, 'c1');
  // The next question can go to another model: old reasoning stays home, the words go along.
  const next = AI.openaiInput([...r.history, AI.userMessage('openai', 'and now?')]);
  assert.equal(next.some((x) => x.type === 'reasoning'), false);
  assert.deepEqual(next.at(-2), { role: 'assistant', content: 'All good.', phase: 'final_answer' });
  // Refused, cut off, failed.
  assert.equal(AI.readResponse('openai', { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No.' }] }] }).stop, 'refusal');
  assert.equal(AI.readResponse('openai', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }).stop, 'max');
  assert.throws(() => AI.readResponse('openai', { status: 'failed', error: { message: 'server trouble' } }), /server trouble/);
  // A photo, and dropping it from the kept chat.
  const photo = AI.userMessage('openai', 'read this', { mime: 'image/png', data: 'AAAA' });
  assert.equal(photo.content[0].image_url, 'data:image/png;base64,AAAA');
  assert.equal(JSON.stringify(AI.dropImages([photo])).includes('AAAA'), false);
});

test('models their companies switched off move to the new ones by themselves', () => {
  for (const [old, now] of Object.entries(AI.RETIRED)) {
    const { provider } = AI.modelInfo(now);
    assert.equal(AI.modelInfo(old), null);
    assert.equal(AI.aiPrefs({ meta: { ai: { provider, model: old } } }).model, now);
  }
});

test('Gemini 3: the id of each tool call goes back with its result', () => {
  const r = AI.readResponse('gemini', { candidates: [{ content: { parts: [{ functionCall: { id: 'abc', name: 'x', args: {} }, thoughtSignature: 'sig' }, { functionCall: { name: 'y' } }] } }] });
  assert.equal(r.message.parts[0].thoughtSignature, 'sig');
  const back = AI.toolResults('gemini', r.calls.map((c) => ({ ...c, output: 1 }))).parts.map((p) => p.functionResponse);
  assert.equal(back[0].id, 'abc');
  assert.equal('id' in back[1], false);
});

test('one AI budget for all devices: each device shares its month total, sync keeps the larger number', async () => {
  const { shareSpend, spendAll, recordSpend, aiPrefs } = await import('../js/ai.js');
  const { mergeKeyTimes, BY_KEY_TIME } = await import('../js/settingstamp.js');
  assert.ok(BY_KEY_TIME.includes('aiSpend'));
  const mk = () => ({ meta: {}, settings: {} });
  const a = mk(); const b = mk();
  recordSpend(a.meta, '2026-12', 'm', 0.4); assert.equal(shareSpend(a, '2026-12', () => 'devA'), true);
  recordSpend(b.meta, '2026-12', 'm', 0.25); shareSpend(b, '2026-12', () => 'devB');
  assert.equal(shareSpend(a, '2026-12'), false, 'nothing new to share');
  // A round of sync: both sides hold both numbers.
  const merged = mergeKeyTimes(a.settings.aiSpend, b.settings.aiSpend);
  a.settings.aiSpend = { ...merged }; b.settings.aiSpend = { ...merged };
  assert.equal(Math.round(spendAll(a, '2026-12').usd * 100), 65);
  assert.equal(spendAll(b, '2026-12').devices, 2);
  // A spends more before the next sync: its own total counts at once, B's stays.
  recordSpend(a.meta, '2026-12', 'm', 0.1);
  assert.equal(Math.round(spendAll(a, '2026-12').usd * 100), 75);
  shareSpend(a, '2026-12');
  // An older copy of A's number arriving from B never lowers it.
  a.settings.aiSpend = mergeKeyTimes(a.settings.aiSpend, merged);
  assert.equal(a.settings.aiSpend['2026-12|devA'], 500000);
  assert.equal(spendAll(a, '2026-11').usd, 0);
  // The budget is one for all devices.
  a.settings.aiBudget = 5; a.meta.ai.budget = 2;
  assert.equal(aiPrefs(a).budget, 5);
});

test('the coach answers in the language you chose, and its own buttons follow', async () => {
  const { systemPrompt, coachWord } = await import('../js/ai.js');
  const { defaultState, normalizeState } = await import('../js/model.js');
  const s = normalizeState(defaultState());
  assert.match(systemPrompt(s, '2026-12-24'), /Reply in the language of the owner's last message/);
  s.meta.ai = { lang: 'ro' };
  const p = systemPrompt(s, '2026-12-24');
  assert.match(p, /Always reply in Romanian, whatever language the owner writes in/);
  assert.match(p, /called "Acceptă" and "Respinge"/);
  assert.equal(coachWord(s, 'Accept'), 'Acceptă');
  assert.equal(coachWord(s, 'Something else'), 'Something else');
  s.meta.ai.lang = 'ru';
  assert.match(systemPrompt(s, '2026-12-24'), /Always reply in Russian/);
  assert.equal(coachWord(s, 'Reject'), 'Отклонить');
  s.meta.ai.lang = 'xx';
  assert.match(systemPrompt(s, '2026-12-24'), /Reply in the language of the owner's last message/);
});

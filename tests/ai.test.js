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

test('the coach is off until turned on, and defaults to Claude Opus 5.5', () => {
  const p = AI.aiPrefs(defaultState());
  assert.equal(p.on, false);
  assert.equal(p.provider, 'claude');
  assert.equal(p.model, 'claude-opus-5-5');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'gemini' } } }).model, 'gemini-2.5-pro');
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
  assert.ok(AI.TOOLS.every((t) => ['read', 'propose', 'ask'].includes(t.kind)));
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
  const body = AI.requestBody('claude', { model: 'claude-opus-5-5', system: 'S', context: 'C', history: [] });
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
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-5', text: 'check my records', send: async (b) => { sent.push(b); return replies.shift(); } });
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
  assert.equal(pick('How am I doing this month? Be honest.'), 'claude-opus-5-5');
  assert.equal(pick('Where am I wasting money?'), 'claude-opus-5-5');
  assert.equal(pick('can I afford a 3000 phone?'), 'claude-sonnet-5-5');
  assert.equal(pick('add lunch 120 yesterday'), 'claude-haiku-5-5');
  assert.equal(AI.pickAuto('claude', 'add lunch 120').effort, 'low');
  // Gemini has two models: the big plan goes to Pro, the small change to Flash.
  assert.equal(AI.pickAuto('gemini', 'Make me a 12-month plan to grow my savings').model, 'gemini-2.5-pro');
  assert.equal(AI.pickAuto('gemini', 'add lunch 120').model, 'gemini-2.5-flash');
  assert.equal(AI.aiPrefs({ meta: { ai: { model: 'auto' } } }).model, 'auto');
  assert.equal(AI.aiPrefs({ meta: { ai: { model: 'claude-fable-5-2' } } }).model, 'claude-fable-5-2');
  assert.equal(AI.aiPrefs({ meta: { ai: { model: 'gpt-9' } } }).model, 'claude-opus-5-5');
});

test('what an answer cost: tokens from both providers, priced per model', () => {
  const c = AI.usageOf('claude', { usage: { input_tokens: 1000, cache_read_input_tokens: 19000, cache_creation_input_tokens: 0, output_tokens: 600 } });
  assert.deepEqual(c, { input: 1000, cacheRead: 19000, cacheWrite: 0, output: 600 });
  const g = AI.usageOf('gemini', { usageMetadata: { promptTokenCount: 5000, cachedContentTokenCount: 1000, candidatesTokenCount: 300, thoughtsTokenCount: 200 } });
  assert.deepEqual(g, { input: 4000, cacheRead: 1000, cacheWrite: 0, output: 500 });
  // Haiku 5.5: 1000 × 0.1 + 19000 × 0.01 + 600 × 0.5 = 590 → $0.00059
  assert.ok(Math.abs(AI.costOf('claude-haiku-5-5', c) - 0.00059) < 1e-9);
  assert.ok(AI.costOf('claude-fable-5-2', c) > AI.costOf('claude-opus-5-5', c));
  assert.equal(AI.costOf('unknown', c), 0);
  assert.equal(AI.usd(0.00059), '$0.0006');
  assert.equal(AI.usd(0.0123), '$0.012');
  assert.equal(AI.usd(0.345), '$0.34');
  const t = AI.typicalCost('claude-opus-5-5');
  assert.ok(t.lo > 0 && t.hi > t.lo);
});

test('AI spending adds up by month and model, keeping 12 months', () => {
  const meta = {};
  AI.recordSpend(meta, '2026-12', 'claude-opus-5-5', 0.1);
  AI.recordSpend(meta, '2026-12', 'claude-haiku-5-5', 0.001);
  const m = AI.spendIn({ meta }, '2026-12');
  assert.equal(m.n, 2);
  assert.ok(Math.abs(m.usd - 0.101) < 1e-9);
  assert.equal(m.byModel['claude-opus-5-5'].n, 1);
  for (let i = 1; i <= 13; i++) AI.recordSpend(meta, `2025-${String(i).padStart(2, '0')}`.replace('2025-13', '2024-12'), 'x', 0);
  assert.equal(Object.keys(meta.ai.spend).length, 12);
  assert.ok(meta.ai.spend['2026-12']);
});

test('a turn reports time, tokens, cost and the model that answered', async () => {
  let t = 1000;
  const replies = [
    { model: 'claude-opus-5-5', stop_reason: 'tool_use', usage: { input_tokens: 100, output_tokens: 50 }, content: [{ type: 'tool_use', id: 'a', name: 'wealth_snapshot', input: {} }] },
    { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 200, cache_read_input_tokens: 1000, output_tokens: 80 }, content: [{ type: 'text', text: 'Save more.' }] },
  ];
  const sent = [];
  const r = await AI.runTurn({ state: sample(), today: TODAY, provider: 'claude', model: 'claude-opus-5-5', effort: 'medium', text: 'hi', send: async (b) => { sent.push(b); t += 1700; return replies.shift(); }, now: () => t });
  assert.equal(r.ms, 3400);
  assert.deepEqual(r.usage, { input: 300, cacheRead: 1000, cacheWrite: 0, output: 130 });
  assert.ok(Math.abs(r.cost - AI.costOf('claude-opus-5-5', r.usage)) < 1e-12);
  assert.equal(r.model, 'claude-opus-5-5');
  assert.equal(sent[0].output_config.effort, 'medium');
});

test('OpenRouter: one key for many companies, OpenAI-style messages, exact cost from OpenRouter', async () => {
  // Model names: company/model; any listed or typed one is kept.
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'openrouter', model: 'mistralai/mistral-large' } } }).model, 'mistralai/mistral-large');
  assert.equal(AI.aiPrefs({ meta: { ai: { provider: 'openrouter', model: 'no slash' } } }).model, 'openai/gpt-5');
  assert.equal(AI.customOk('openrouter', 'openai/gpt-5'), true);
  assert.equal(AI.customOk('openrouter', '../x'), false);
  assert.equal(AI.pickAuto('openrouter', 'Make me a 5 year plan to buy an apartment').model, 'openai/gpt-5');
  assert.equal(AI.pickAuto('openrouter', 'add 50 coffee').model, 'deepseek/deepseek-chat-v3.1');
  assert.equal(AI.pickAuto('openrouter', 'what did I spend on food today?').model, 'openai/gpt-5-mini');

  const body = AI.requestBody('openrouter', { model: 'openai/gpt-5', system: 'S', context: 'C', history: [AI.userMessage('openrouter', 'hi')], effort: 'medium' });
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
    { model: 'openai/gpt-5', usage: { prompt_tokens: 5000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 3000 }, cost: 0.0031 },
      choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'month_summary', arguments: '{"month":"2026-11"}' } },
        { id: 'c2', type: 'function', function: { name: 'propose_edit_record', arguments: JSON.stringify({ id: 'nonote', note: 'lunch', reason: 'no note' }) } },
      ] } }] },
    { model: 'openai/gpt-5', usage: { prompt_tokens: 6000, completion_tokens: 300, cost: 0.0049 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done. Accept the note fix.' } }] },
  ];
  const sent = [];
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'openrouter', model: 'openai/gpt-5', text: 'check November', send: async (b) => { sent.push(structuredClone(b)); return replies.shift(); } });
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
  const r2 = await AI.runTurn({ state: s, today: TODAY, provider: 'openrouter', model: 'openai/gpt-5', text: 'hi', send: async () => ({ usage: { prompt_tokens: 1000000, completion_tokens: 0 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] }) });
  assert.equal(r2.exact, false);
  assert.equal(r2.cost, 1.25);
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

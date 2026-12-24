// The coach's helpers that need no AI (js/coachplus.js). Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import * as P from '../js/coachplus.js';

const tx = (id, type, amount, date, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'food', date, createdAt: 1, updatedAt: 1, ...extra });

test('payday plan: a big income splits into bills, savings, buffer and living money', () => {
  const s = defaultState();
  s.tx.push(tx('sal', 'income', 1500000, '2026-11-10', { note: 'Salary' }));
  const p = P.paydayPlan(s, '2026-11-11');
  assert.ok(p);
  assert.equal(p.amount, 1500000);
  assert.equal(p.parts.reduce((a, x) => a + x.amount, 0), 1500000);
  assert.ok(p.parts.find((x) => x.key === 'spending'));
  assert.equal(P.paydayPlan(s, '2026-11-20'), null, 'more than 3 days later: no plan');
  const small = defaultState();
  small.tx.push(tx('x', 'income', 50000, '2026-11-10'));
  assert.equal(P.paydayPlan(small, '2026-11-10'), null);
});

test('spikes: a category well above its usual pace', () => {
  const s = defaultState();
  for (const m of ['08', '09', '10']) s.tx.push(tx(`f${m}`, 'expense', 300000, `2026-${m}-10`), tx(`t${m}`, 'expense', 100000, `2026-${m}-10`, { category: 'transport' }));
  s.tx.push(tx('fnow', 'expense', 400000, '2026-11-12'), tx('tnow', 'expense', 40000, '2026-11-12', { category: 'transport' }));
  const r = P.spikes(s, '2026-11-15');
  assert.equal(r.length, 1);
  assert.equal(r[0].category, 'food');
  assert.ok(r[0].pct > 100);
  assert.deepEqual(P.spikes(s, '2026-11-03'), [], 'too early in the month');
});

test('bill check: the card holds less than a bill due in 2 days', () => {
  const s = defaultState();
  s.tx.push(tx('in', 'income', 100000, '2026-11-01'), tx('w', 'income', 900000, '2026-11-01', { account: 'wallet' }));
  s.recurring = [{ id: 'r1', type: 'expense', amount: 400000, currency: 'MDL', account: 'card', category: 'home', note: 'Rent', every: 'month', start: '2026-10-17', lastDone: '2026-10-17', auto: false, paused: false, updatedAt: 1 }];
  const r = P.billChecks(s, '2026-11-15');
  assert.equal(r.length, 1);
  assert.equal(r[0].short, 300000);
  assert.equal(r[0].from, 'wallet');
  const t = P.coverTransfer(s, r[0], '2026-11-15', 5);
  assert.equal(t.type, 'transfer');
  assert.equal(t.to, 'card');
  assert.equal(P.billChecks(s, '2026-11-10').length, 0, 'not within 2 days');
});

test('what if: cutting a category raises what is kept', () => {
  const s = defaultState();
  s.tx.push(tx('in', 'income', 2000000, '2026-11-01'), tx('f', 'expense', 300000, '2026-11-10'));
  const a = P.whatIfMonth(s, '2026-11-10');
  const b = P.whatIfMonth(s, '2026-11-10', { cuts: { food: 50 }, extra: 100000 });
  assert.equal(a.base, 900000);
  assert.ok(b.kept > a.kept + 100000);
  assert.equal(b.rows[0].id, 'food');
});

test('cost: estimates, big jobs and the budget', () => {
  assert.ok(P.estimateCost('claude-opus-5-6', { context: 20000 }) > P.estimateCost('claude-haiku-5-5', { context: 20000 }));
  assert.equal(P.bigJob('claude', 'Make me a detailed plan for the whole year to pay off all debts and save'), true);
  assert.equal(P.bigJob('claude', 'hi'), false);
  const ch = P.costChoices('claude', { context: 20000 });
  assert.ok(ch.length >= 2);
  assert.ok(ch[0].usd >= ch.at(-1).usd);
  assert.deepEqual(P.budgetState(2.5, 3), { spent: 2.5, budget: 3, share: 2.5 / 3, warn: true, over: false });
  assert.equal(P.budgetState(3.1, 3).over, true);
  assert.equal(P.budgetState(5, 0).warn, false);
});

test('stream: events rebuild the same answer', () => {
  const ev = [
    { type: 'message_start', message: { id: 'm1', role: 'assistant', model: 'x', content: [], usage: { input_tokens: 10 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hel' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'lo' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 't1', name: 'get_month', input: {} } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"mon' } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'th":"2026-11"}' } },
    { type: 'content_block_stop', index: 2 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } },
    { type: 'message_stop' },
  ];
  const m = P.assembleStream(ev);
  assert.deepEqual(m.content, [{ type: 'thinking', thinking: 'hmm', signature: 'sig' }, { type: 'text', text: 'Hello' }, { type: 'tool_use', id: 't1', name: 'get_month', input: { month: '2026-11' } }]);
  assert.equal(m.stop_reason, 'tool_use');
  assert.deepEqual(m.usage, { input_tokens: 10, output_tokens: 20 });
  assert.equal(P.streamText(ev), 'Hello');
  const [evs, rest] = P.parseSSE('event: a\ndata: {"type":"ping"}\n\nevent: b\ndata: {"ty');
  assert.deepEqual(evs, [{ type: 'ping' }]);
  assert.equal(rest, 'event: b\ndata: {"ty');
  assert.ok(P.assembleStream([{ type: 'error', error: { message: 'x' } }]).error);
});

test('stream: a finished answer is used as it is, a broken-off one is asked again', () => {
  const start = { type: 'message_start', message: { id: 'm1', role: 'assistant', model: 'x', content: [], usage: { input_tokens: 10 } } };
  const end = (why) => [{ type: 'message_delta', delta: { stop_reason: why }, usage: { output_tokens: 3 } }, { type: 'message_stop' }];
  const text = [{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Half an ans' } }];
  const tool = [{ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'find_records', input: {} } }, { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"text":"mar' } }];
  // Finished with nothing more to say (after its reply buttons): that IS the answer, not paid for twice.
  assert.equal(P.streamUsable(P.assembleStream([start, ...end('end_turn')])), true);
  assert.equal(P.streamUsable(P.assembleStream([start, ...text, { type: 'content_block_stop', index: 0 }, ...end('end_turn')])), true);
  // Broke off before anything came, or in the middle of a tool call (its input is half there): asked again.
  assert.equal(P.streamUsable(P.assembleStream([start])), false);
  assert.equal(P.streamUsable(P.assembleStream([start, ...text, ...tool])), false);
  assert.deepEqual(P.assembleStream([start, ...text, ...tool]).content[1].input, {}, 'the half-written input is not guessed');
  // Broke off in the middle of the words: what came is shown.
  assert.equal(P.streamUsable(P.assembleStream([start, ...text])), true);
  // An error event in the stream: asked again.
  assert.equal(P.streamUsable(P.assembleStream([start, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }])), false);
});

test('undo one change: added records go, changed ones come back, settings return', () => {
  const s = defaultState();
  s.tx.push(tx('a', 'expense', 1000, '2026-11-01'));
  const before = P.snapshotOf(s);
  s.tx.push(tx('b', 'expense', 2000, '2026-11-02'));
  s.tx[0] = { ...s.tx[0], category: 'transport' };
  s.settings.limit = { on: true, amount: 500000 };
  const ch = P.changeOf(before, s);
  assert.deepEqual(ch.lists.tx.added, ['b']);
  P.revertChange(s, ch, 99);
  assert.deepEqual(s.tx.map((t) => t.id), ['a']);
  assert.equal(s.tx[0].category, 'food');
  assert.equal(s.deleted.b, 99);
  assert.deepEqual(s.settings.limit, before.settings.limit);
});

test('undo one change: undoing an older fact, plan or rule keeps the ones added after it', async () => {
  const AI = await import('../js/ai.js');
  const s = defaultState();
  const accept = (name, input, now) => { const snap = P.snapshotOf(s); AI.applyProposal(s, AI.checkProposal(s, name, input).proposal, now); return P.changeOf(snap, s); };
  const first = accept('propose_remember', { note: 'Gym is paid by work', reason: 'r' }, 1000);
  accept('propose_remember', { note: 'Rent is due on the 5th', reason: 'r' }, 2000);
  const plan = accept('propose_plan', { title: 'Deposit', steps: [{ text: 'Compare 3 banks' }], reason: 'r' }, 3000);
  accept('propose_plan', { title: 'Car', steps: [{ text: 'Save 500 a month' }], reason: 'r' }, 4000);
  const gymId = AI.coachNotes(s)[0].id;
  P.revertChange(s, first, 5000);
  assert.deepEqual(AI.coachNotes(s).map((x) => x.text), ['Rent is due on the 5th'], 'the later fact stays');
  assert.equal(s.deleted[gymId], 5000, 'the undone fact stays gone on the other devices');
  P.revertChange(s, plan, 6000);
  assert.deepEqual(AI.coachPlans(s).map((x) => x.title), ['Car'], 'the later plan stays');
  // Undoing "forget" brings the fact back (and lifts its deletion marker).
  const rentId = AI.coachNotes(s)[0].id;
  const forget = accept('propose_forget', { id: rentId, reason: 'r' }, 7000);
  assert.equal(AI.coachNotes(s).length, 0);
  P.revertChange(s, forget, 8000);
  assert.deepEqual(AI.coachNotes(s).map((x) => x.text), ['Rent is due on the 5th']);
  assert.equal(s.deleted[rentId], undefined);
  assert.equal(s.settings.updatedAt, 8000);
});

test('afford card: the purchase against Safe to spend', () => {
  const s = defaultState();
  s.tx.push(tx('in', 'income', 2000000, '2026-11-01'));
  const c = P.affordCard(s, '2026-11-10', 100000);
  assert.ok(['ok', 'warn'].includes(c.tone));
  assert.ok(c.safeAfter <= c.safeBefore);
});

test('ai: photo messages per provider, dropped from the kept chat; new card kinds', async () => {
  const AI = await import('../js/ai.js');
  const img = { mime: 'image/png', data: 'AAAA' };
  assert.equal(AI.userMessage('claude', 'hi', img).content[0].type, 'image');
  assert.match(AI.userMessage('openrouter', 'hi', img).content[0].image_url.url, /^data:image\/png;base64,AAAA$/);
  assert.equal(AI.userMessage('gemini', 'hi', img).parts[0].inline_data.data, 'AAAA');
  const kept = AI.dropImages([AI.userMessage('claude', 'hi', img)]);
  assert.equal(JSON.stringify(kept).includes('AAAA'), false);
  assert.deepEqual(AI.cardSpec({ kind: 'afford', price: 1200 }), { kind: 'afford', price: 120000 });
  assert.equal(AI.cardSpec({ kind: 'afford' }), null);
  const s = defaultState();
  s.tx.push(tx('in', 'income', 2000000, '2026-11-01'));
  assert.ok(AI.cardData(s, { kind: 'whatif' }, '2026-11-10').month === '2026-11');
  assert.ok(AI.cardData(s, { kind: 'payday' }, '2026-11-02').parts);
});

test('ai: a streaming send reports the words as they come', async () => {
  const AI = await import('../js/ai.js');
  const seen = [];
  const r = await AI.runTurn({ state: defaultState(), today: '2026-11-10', provider: 'claude', model: 'claude-haiku-5-5', text: 'hi', rateOf: () => 1,
    onStep: (e) => e.type === 'text' && seen.push(e.text),
    send: async (body, { onText }) => { onText('Hel'); onText('Hello'); return { content: [{ type: 'text', text: 'Hello' }], stop_reason: 'end_turn', usage: {} }; } });
  assert.equal(r.text, 'Hello');
  assert.deepEqual(seen.slice(0, 2), ['Hel', 'Hello']);
});

test('telegram: markdown to Telegram HTML, buttons, the bot\'s model', () => {
  assert.equal(P.tgHTML('### Title\n- **Food** is <high> & *rising*\n`x`'), '<b>Title</b>\n• <b>Food</b> is &lt;high&gt; &amp; <i>rising</i>\n<code>x</code>');
  assert.ok(P.tgHTML('a '.repeat(3000)).length < 3600);
  // Telegram refuses a message whose tags cross (the whole answer would never arrive).
  const crossed = (html) => { const open = []; for (const m of html.matchAll(/<(\/?)(b|i|code)>/g)) { if (!m[1]) open.push(m[2]); else if (open.pop() !== m[2]) return true; } return open.length > 0; };
  for (const md of ['**a `b** c`', 'use `a*b*c` now', '*a `b* c`', '**use `x` now**', '### **Food** and `code`', '`a` **b** `c*` *d*']) assert.equal(crossed(P.tgHTML(md)), false, md);
  assert.equal(P.tgHTML('**use `x` now**'), '<b>use <code>x</code> now</b>');
  assert.equal(P.tgHTML('`**a < b**`'), '<code>**a &lt; b**</code>', 'code stays as typed');
  assert.deepEqual(P.proposalButtons([{ id: 'p1', title: 'Add lunch' }])[0][0], { text: '✓ Add lunch', callback_data: 'aiy:p1' });
  assert.equal(P.botModel({}), null);
  const m = P.botModel({ gemini: 'k', claude: 'k' });
  assert.equal(m.provider, 'claude');
  assert.ok(m.model);
});

test('batch A: trusted kinds, learning notes, records behind a number, confidence', () => {
  // Trusted fixes: only safe kinds, and only those the owner ticked.
  assert.equal(P.trustKind({ proposal: { name: 'propose_edit_record', patch: { category: 'food' } } }), 'category');
  assert.equal(P.trustKind({ proposal: { name: 'propose_edit_record', patch: { category: 'food', amount: 5 } } }), '');
  assert.equal(P.trustKind({ proposal: { name: 'propose_delete_record', id: 'x' } }), '');
  assert.equal(P.trustKind({ proposal: { name: 'propose_merge_names' } }), 'note');
  const ps = [{ proposal: { name: 'propose_recategorize' } }, { proposal: { name: 'propose_delete_record' } }, { proposal: { name: 'propose_remember' } }];
  const sp = P.splitTrusted(ps, { category: true });
  assert.equal(sp.auto.length, 1);
  assert.equal(sp.ask.length, 2);
  // Confidence: the last line is taken off and read; earlier ones go too.
  const c = P.splitConfidence('**Yes.**\n\nDetails.\n\nConfidence: fairly sure · only 3 months');
  assert.equal(c.text, '**Yes.**\n\nDetails.');
  assert.deepEqual(c.confidence, { level: 'fairly', why: 'only 3 months' });
  const c2 = P.splitConfidence('A\nConfidence: sure\n\nB\n\n**Confidence: guessing** (little data)');
  assert.equal(c2.text, 'A\n\nB');
  assert.equal(c2.confidence.level, 'guess');
  assert.equal(P.splitConfidence('No mark here').confidence, null);
  // Records behind a number: one record, a category in a month; an average is not.
  const st = {
    settings: { currency: 'MDL', categories: [{ id: 'food', name: 'Food', type: 'expense' }, { id: 'pay', name: 'Salary', type: 'income' }], accounts: [{ id: 'c', name: 'Card', currency: 'MDL' }] },
    accounts: [{ id: 'c', name: 'Card', currency: 'MDL' }],
    tx: [
      { id: 'a', type: 'expense', date: '2026-11-03', amount: 17200, base: 17200, currency: 'MDL', category: 'food', account: 'c' },
      { id: 'b', type: 'expense', date: '2026-11-09', amount: 33300, base: 33300, currency: 'MDL', category: 'food', account: 'c' },
      { id: 'i', type: 'income', date: '2026-11-01', amount: 4000000, base: 4000000, currency: 'MDL', category: 'pay', account: 'c' },
    ],
    goals: [], deleted: [], meta: {},
  };
  assert.deepEqual(P.recordsBehind(st, 172, '2026-12-05').txIds, ['a']);
  const cat = P.recordsBehind(st, 505, '2026-12-05');
  assert.ok(cat && cat.txIds.length === 2, 'food in November = 505');
  assert.equal(P.recordsBehind(st, 12345, '2026-12-05'), null);
  // Learning: a pattern answer becomes a note; a one-off doesn't.
  assert.match(P.learnNote(st, { kind: 'dupe', txIds: ['a', 'b'] }, 'notdupe'), /usually both real/);
  assert.equal(P.learnNote(st, { kind: 'dupe', txIds: ['a', 'b'] }, 'dupe-keep'), '');
});

test('tgAnswer: text, the list of changes and a ✓ / ✕ row for each', () => {
  const a = P.tgAnswer('Weekly review', 'You spent **less** <than> usual', [{ id: 'p1', title: 'Move 500 to savings' }, { id: 'p2', title: 'Food & drinks budget' }]);
  assert.match(a.text, /^<b>Weekly review<\/b>/);
  assert.match(a.text, /<b>less<\/b> &lt;than&gt;/);
  assert.match(a.text, /2 changes waiting for your OK/);
  assert.match(a.text, /• Food &amp; drinks budget/);
  assert.deepEqual(a.extra.reply_markup.inline_keyboard.map((r) => r.map((b) => b.callback_data)), [['aiy:p1', 'ain:p1'], ['aiy:p2', 'ain:p2']]);
  const b = P.tgAnswer('', 'Just words', []);
  assert.equal(b.text, 'Just words');
  assert.equal(b.extra, undefined);
});

const bill = (id,amount,start,extra={}) => ({id,type:'expense',amount,start,every:'once',currency:'MDL',account:'card',...extra});

test('coach uses moved dates, revised amounts, skips and money left after earlier bills', () => {
  const s=defaultState();
  s.tx=[tx('a','income',10000,'2028-02-27')];
  s.recurring=[bill('x',99999,'2028-03-05',{overrides:{'2028-03-05':{date:'2028-02-29',amount:7031}}}),
    bill('y',2970,'2028-03-01'),bill('z',50000,'2028-03-02',{overrides:{'2028-03-02':{skip:true}}})];
  assert.deepEqual(P.billChecks(s,'2028-02-29').map(b=>[b.ruleId,b.has,b.gap]),[['y',2969,1]]);
  s.tx=[];
  const b=P.billChecks(s,'2028-02-29')[0];
  assert.deepEqual([b.date,b.amount],['2028-02-29',7031]);
});

test('coach converts a foreign bill with the fee and reserves donor bills before proposing a move', () => {
  const s=defaultState();
  s.rates={usd:{MDL:18}};
  s.settings.fees={fx:1.5};
  s.tx=[tx('a','income',20000,'2028-02-27',{account:'wallet'})];
  s.recurring=[bill('x',1000,'2028-02-29',{currency:'USD'}),bill('y',5000,'2028-03-01',{account:'wallet'})];
  const b=P.billChecks(s,'2028-02-29')[0];
  assert.deepEqual([b.amount,b.currency,b.from],[18270,'MDL',null]);
});

test('foreign account cover uses its base rate and preserves a negative starting balance',()=>{
  const s=defaultState();
  s.rates={usd:{MDL:18}};
  for(const a of s.settings.accounts) if(['card','wallet'].includes(a.id)) a.currency='USD';
  s.tx=[tx('a','income',30000,'2028-02-27',{account:'wallet',currency:'USD'}),tx('b','expense',1,'2028-02-27',{currency:'USD'})];
  s.recurring=[bill('x',10000,'2028-02-29',{currency:'USD'})];
  const b=P.billChecks(s,'2028-02-29')[0];
  const t=P.coverTransfer(s,b,'2028-02-29',42);
  assert.deepEqual([b.gap,t.rate,t.base,t.updatedAt],[10001,18,360000,42]);
});

test('what the month\'s chats cost adds up chats from every device, this month only', () => {
  const chats = [{ at: '2026-03-02', cost: 0.2 }, { at: '2026-03-20', cost: 0.05 }, { at: '2026-02-28', cost: 9 }, { at: '2026-03-21' }, null];
  assert.ok(Math.abs(P.chatsCost(chats, '2026-03') - 0.25) < 1e-9);
  assert.equal(P.chatsCost(undefined, '2026-03'), 0);
});

test('coach fixes: Undo removes a setting the coach made for the first time; a synced chat keeps what a tool call needs', async () => {
  const P2 = await import('../js/coachplus.js');
  const { slimChat } = await import('../js/coachsync.js');
  const { defaultState, normalizeState } = await import('../js/model.js');
  const s = normalizeState(defaultState());
  const before = P2.snapshotOf(s);
  s.settings.limit = { on: true, amount: 800000 };
  const ch = JSON.parse(JSON.stringify(P2.changeOf(before, s))); // as it is after a reload
  assert.deepEqual(ch.gone, ['limit']);
  P2.revertChange(s, ch);
  assert.equal(s.settings.limit, undefined, 'the limit is gone again');
  const chat = slimChat({ id: 'c1', messages: [{ who: 'you', text: 'q' }, { who: 'coach', text: 'a' }], history: [
    { role: 'tool', tool_call_id: 'x0', content: 'an answer cut off from its question' },
    { role: 'user', content: 'How was my month?' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'x1', type: 'function', function: { name: 'month_summary', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'x1', content: '{"spent":1}' },
    { role: 'assistant', items: [{ type: 'function_call', call_id: 'y1', name: 'f', arguments: '{}' }] },
    { role: 'tool', call_id: 'y1', output: '{"ok":true}' },
    { role: 'model', parts: [{ functionCall: { name: 'f', args: {} } }] },
  ] }, 5);
  assert.equal(chat.history[0].content, 'How was my month?', 'starts with your question');
  assert.equal(chat.history[1].tool_calls[0].id, 'x1');
  assert.equal(chat.history[2].tool_call_id, 'x1');
  assert.equal(chat.history[4].output, '{"ok":true}');
  assert.ok(chat.history[5].parts[0].functionCall);
});

test('money for a bill: overdue bills count, and everyday money is offered before savings', async () => {
  const P2 = await import('../js/coachplus.js');
  const { defaultState, normalizeState } = await import('../js/model.js');
  const s = normalizeState(defaultState());
  const by = Object.fromEntries(s.settings.accounts.map((a) => [a.id, a]));
  by.card.start = 100000; by.wallet.start = 900000; by.safe.start = 5000000;
  s.recurring = [
    { id: 'late', type: 'expense', amount: 120000, currency: 'MDL', account: 'card', category: 'bills', note: 'phone', every: 'month', start: '2026-12-12' },
    { id: 'soon', type: 'expense', amount: 300000, currency: 'MDL', account: 'card', category: 'bills', note: 'rent', every: 'month', start: '2026-12-25' },
  ];
  const out = P2.billChecks(s, '2026-12-24');
  assert.deepEqual(out.map((x) => x.note), ['phone', 'rent'], 'the late phone bill is counted first');
  assert.equal(out[0].gap, 20000);
  assert.equal(out[1].gap, 320000, 'by rent day the card is short by the rent and by what the late bill left open');
  assert.ok(out.every((x) => x.from === 'wallet'), 'cash covers it: the safe is not touched');
});

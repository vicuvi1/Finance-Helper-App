// How the coach runs a question (js/coachrun.js + the hooks in js/ai.js runTurn). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import * as R from '../js/coachrun.js';
import * as AI from '../js/ai.js';

const TODAY = '2026-12-06';
const tx = (id, type, amount, date, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'food', date, createdAt: 1, updatedAt: 1, ...extra });
function steady() {
  const s = defaultState();
  for (const m of ['06', '07', '08', '09', '10', '11']) s.tx.push(tx(`w${m}`, 'income', 2500000, `2026-${m}-10`, { note: 'Made-up client' }), tx(`f${m}`, 'expense', 400000, `2026-${m}-12`));
  s.tx.push(tx('f12', 'expense', 50000, '2026-12-04'));
  return s;
}
const words = (text) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const call = (id, name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] });
const fake = (replies) => {
  const sent = [];
  return { sent, send: async (body, o = {}) => { sent.push({ body: structuredClone(body), model: o.model, review: !!o.review }); const r = replies.shift(); if (!r) throw new Error('no more replies'); return r; } };
};

test('amounts in a question: thousands, k, leaving out years, months and percents', () => {
  assert.deepEqual(R.amountsIn('Can I buy a laptop for 15 000 in 2027?'), [15000]);
  assert.deepEqual(R.amountsIn('a 20k car over 36 months at 9%'), [20000]);
  assert.deepEqual(R.amountsIn('spend 1,200 or 99.5'), [1200, 99.5]);
});

test('big decisions: a buy of a month of spending or more, investing, debt, moving', () => {
  const s = steady(); // spends 4 000 a month
  assert.equal(R.bigDecision(s, TODAY, 'Can I afford a laptop for 15000?').kind, 'big buy');
  assert.match(R.bigDecision(s, TODAY, 'Can I afford a laptop for 15000?').why, /4 months of spending/);
  assert.equal(R.bigDecision(s, TODAY, 'Can I buy a coffee for 50?').big, false);
  assert.equal(R.bigDecision(s, TODAY, 'Should I put money in an index fund?').kind, 'investing');
  assert.equal(R.bigDecision(s, TODAY, 'Should I pay off my car loan early?').kind, 'debt');
  assert.equal(R.bigDecision(s, TODAY, 'We are thinking of moving to Germany next year').kind, 'moving');
  assert.equal(R.bigDecision(null, TODAY, 'Can I afford a laptop for 15000?').big, false, 'size unknown without data');
  assert.equal(R.bigDecision(s, TODAY, '(The app: asked from Plan.)\n\nhow is my month?').big, false);
});

test('routeModel: Haiku for look-ups and small edits, Sonnet for normal, Opus/Fable only for big ones', () => {
  const s = steady();
  const r = (t, o = {}) => R.routeModel('claude', t, { state: s, today: TODAY, ...o });
  assert.equal(r('what did I spend today?').model, 'claude-haiku-5-5');
  assert.equal(r('what did I spend today?').why, 'a simple look-up');
  assert.equal(r('add lunch 120').model, 'claude-haiku-5-5');
  assert.equal(r('Is it better to pay my internet yearly or monthly?').model, 'claude-sonnet-5-6');
  const big = r('Can I afford a laptop for 15000?');
  assert.equal(big.model, 'claude-opus-5-6');
  assert.equal(big.big, true);
  assert.match(big.why, /big decision/);
  assert.equal(big.up, 'claude-fable-5-2');
  assert.equal(r('Make me a plan to save for an apartment in 5 years').model, 'claude-fable-5-2');
  assert.equal(r('Make me a plan to save for an apartment in 5 years').up, null, 'already the top');
  assert.equal(r('why?', { history: [{ role: 'user', content: 'x' }] }).model, 'claude-sonnet-5-6', 'a follow-up never drops to Haiku');
  assert.equal(r('what did I spend today?').up, 'claude-sonnet-5-6');
  assert.equal(R.routeModel('gemini', 'what did I spend today?').model, 'gemini-3.5-flash-lite');
  assert.equal(R.routeModel('other', 'hi').model, '');
  // Deterministic: the same question gives the same route.
  assert.deepEqual(r('Can I afford a laptop for 15000?'), big);
  assert.equal(R.biggerModel('claude', 'claude-haiku-5-5'), 'claude-sonnet-5-6');
  assert.equal(R.biggerModel('claude', 'nope'), null);
});

test('checkImpact: below zero, Safe to spend at 0, a goal late; makeVerify never throws', () => {
  const before = { lowest: 120000, safe: 30000, goals: [{ id: 'g1', name: 'Laptop', date: '2027-03' }] };
  assert.deepEqual(R.checkImpact({ before, after: { ...before } }), { ok: true, problem: '' });
  assert.match(R.checkImpact({ before, after: { ...before, lowest: -5000 } }).problem, /below zero \(lowest point -50\)/);
  assert.equal(R.checkImpact({ before: { lowest: -100 }, after: { lowest: -100 } }).ok, true, 'already below zero and not worse');
  assert.match(R.checkImpact({ before: { lowest: -100 }, after: { lowest: -900 } }).problem, /further below zero/);
  assert.match(R.checkImpact({ before, after: { ...before, safe: 0 } }).problem, /Safe to spend today to 0/);
  assert.match(R.checkImpact({ before, after: { ...before, goals: [{ id: 'g1', name: 'Laptop', date: '2027-08' }] } }).problem, /delay "Laptop" by 5 months/);
  assert.equal(R.checkImpact({ before, after: { ...before, goals: [{ id: 'g1', name: 'Laptop', date: '2027-04' }] } }).ok, true, 'one month later is fine');
  assert.match(R.checkImpact({ before, after: { ...before, goals: [{ id: 'g1', name: 'Laptop', date: '2027-04' }] } }, { asked: { goalBy: '2027-03' } }).problem, /later than asked/);
  assert.match(R.checkImpact({ before, after: { ...before, goals: [{ id: 'g1', name: 'Laptop', date: '' }] } }).problem, /from being reached/);
  assert.equal(R.checkImpact({ before: { lowest: { value: 100 } }, after: { lowest: { value: -1, date: '2027-01-02' } } }).problem, 'take your money below zero (lowest point -0.01 on 2027-01-02)');
  assert.equal(R.checkImpact(null).ok, true);
  const verify = R.makeVerify({}, TODAY, (st, p) => (p.bad ? { before, after: { ...before, safe: -1 } } : { before, after: before }), null);
  assert.equal(verify({ proposal: { bad: true } }).ok, false);
  assert.equal(verify({ proposal: {} }).ok, true);
  assert.equal(R.makeVerify({}, TODAY, () => { throw new Error('x'); })({ proposal: {} }).ok, true);
  assert.match(R.verifyNote('Move 500', 'drop Safe to spend today to 0'), /it would drop Safe to spend today to 0\. Fix it/);
  assert.match(R.verifyNote('Move 500', 'x', false), /Don't propose it again/);
});

test('confidence ceiling from the data\'s known gaps', () => {
  assert.deepEqual(R.confidenceCap([]), { max: 'sure', why: '', ids: [] });
  assert.equal(R.capLine(R.confidenceCap([])), '');
  const two = R.confidenceCap([{ id: 'no-income-rule', text: '' }, { id: 'balances-stale', text: '' }, { id: 'no-goal', text: '' }]);
  assert.equal(two.max, 'fairly');
  assert.equal(two.why, 'no regular income is set up, balances not compared with the bank for 30+ days');
  assert.match(R.capLine(two), /max confidence .*medium.*because no regular income/);
  assert.equal(R.confidenceCap([{ id: 'short-history', text: 'Only 0 full months of records' }]).max, 'guess');
  assert.equal(R.confidenceCap([{ id: 'short-history', text: 'Only 2 full months' }, { id: 'to-check' }, { id: 'arrived' }]).max, 'fairly', 'the same reason counts once');
  assert.equal(R.confidenceCap([{ id: 'short-history', text: 'Only 2 full months' }, { id: 'to-check' }, { id: 'no-rate' }]).max, 'guess');
  assert.deepEqual(R.clampConfidence({ level: 'sure', why: 'from the records' }, two), { level: 'fairly', why: 'from the records', capped: true, cap: two.why });
  assert.deepEqual(R.clampConfidence({ level: 'guess', why: '' }, two), { level: 'guess', why: '', cap: two.why });
  assert.equal(R.clampConfidence(null, two), null);
  assert.deepEqual(R.clampConfidence({ level: 'sure', why: '' }, { max: 'sure' }), { level: 'sure', why: '' });
});

test('memory: types and expiry, grouped in the context, old notes are facts', () => {
  assert.deepEqual(R.noteMeta({}, TODAY), { ok: true, type: 'fact', until: '' });
  assert.deepEqual(R.noteMeta({ type: 'preference' }, TODAY), { ok: true, type: 'preference', until: '' });
  assert.deepEqual(R.noteMeta({ type: 'temporary' }, TODAY), { ok: true, type: 'temporary', until: '2027-01-05' });
  assert.deepEqual(R.noteMeta({ until: '2026-12-20' }, TODAY), { ok: true, type: 'temporary', until: '2026-12-20' });
  assert.equal(R.noteMeta({ until: '2026-12-01' }, TODAY).ok, false);
  assert.equal(R.noteMeta({ until: 'soon' }, TODAY).ok, false);
  const s = defaultState();
  s.settings.coachNotes = [
    { id: 'n1', text: 'Gym is paid by work', at: 1, updatedAt: 1 },
    { id: 'n2', text: 'Likes short answers', type: 'preference', at: 1, updatedAt: 1 },
    { id: 'n3', text: 'On holiday, spending is higher', type: 'temporary', until: '2026-12-10', at: 1, updatedAt: 1 },
    { id: 'n4', text: 'Waiting for a refund', type: 'temporary', until: '2026-12-01', at: 1, updatedAt: 1 },
  ];
  const g = R.notesByType(s.settings.coachNotes, TODAY);
  assert.deepEqual([g.fact.map((x) => x.id), g.preference.map((x) => x.id), g.temporary.map((x) => x.id)], [['n1'], ['n2'], ['n3']]);
  const ctx = AI.memoryContext(s, TODAY);
  assert.match(ctx, /Facts:\n- \[n1\] Gym is paid by work/);
  assert.match(ctx, /Preferences[^\n]*:\n- \[n2\]/);
  assert.match(ctx, /For now only[^\n]*:\n- \[n3\] On holiday, spending is higher \(until 2026-12-10\)/);
  assert.doesNotMatch(ctx, /refund/, 'an expired temporary note is left out');
  assert.deepEqual(R.notesExpiring(s.settings.coachNotes, TODAY, 7).map((x) => [x.id, x.daysLeft]), [['n3', 4]]);
  assert.deepEqual(R.notesExpiring(s.settings.coachNotes, TODAY, 2), []);
  // propose_remember with a type and an end day, applied with updatedAt for sync.
  const chk = AI.checkProposal(s, 'propose_remember', { note: 'Saving for a trip in January', type: 'temporary', until: '2027-01-31', reason: 'they said so' }, { today: TODAY });
  assert.equal(chk.ok, true);
  assert.deepEqual(chk.lines, ['Saving for a trip in January', 'For now, until 2027-01-31']);
  AI.applyProposal(s, chk.proposal, 5000);
  const added = s.settings.coachNotes.at(-1);
  assert.deepEqual([added.type, added.until, added.updatedAt, s.settings.updatedAt], ['temporary', '2027-01-31', 5000, 5000]);
  const fact = AI.checkProposal(s, 'propose_remember', { note: 'Rent is due on the 5th', reason: 'r' }, { today: TODAY });
  AI.applyProposal(s, fact.proposal, 6000);
  assert.equal('type' in s.settings.coachNotes.at(-1), false, 'a plain fact stays in the old shape');
  assert.equal(AI.checkProposal(s, 'propose_remember', { note: 'x y', until: '2020-01-01', reason: 'r' }, { today: TODAY }).ok, false);
  // The owner's own add and edit take a type too.
  assert.equal(AI.addNote(s, 'Prefers deposits over stocks', 7000, { type: 'preference' }), true);
  assert.equal(s.settings.coachNotes.at(-1).type, 'preference');
  const id = s.settings.coachNotes.at(-1).id;
  assert.equal(AI.editNote(s, id, 'Prefers deposits', 8000, { type: 'fact' }), true);
  assert.equal('type' in s.settings.coachNotes.at(-1), false);
  assert.equal(s.settings.coachNotes.at(-1).updatedAt, 8000);
});

test('second opinion: on with Auto, off near the budget, another tier or provider', () => {
  assert.equal(R.secondOpinionOn({ model: 'auto' }), true);
  assert.equal(R.secondOpinionOn({ model: 'claude-opus-5-6' }), false);
  assert.equal(R.secondOpinionOn({ model: 'claude-opus-5-6', secondOpinion: true }), true);
  assert.equal(R.secondOpinionOn({ model: 'auto', secondOpinion: false }), false);
  assert.equal(R.secondOpinionOn({ model: 'auto' }, { spent: 8.5, budget: 10 }), false, 'budget is low');
  assert.deepEqual(R.pickReviewer('claude', 'claude-opus-5-6'), { provider: 'claude', model: 'claude-sonnet-5-6' });
  assert.deepEqual(R.pickReviewer('claude', 'claude-fable-5-2'), { provider: 'claude', model: 'claude-opus-5-6' });
  assert.deepEqual(R.pickReviewer('claude', 'claude-sonnet-5-6'), { provider: 'claude', model: 'claude-opus-5-6' });
  assert.deepEqual(R.pickReviewer('claude', 'claude-opus-5-6', { alt: [{ provider: 'openrouter', model: 'openai/gpt-5' }] }), { provider: 'openrouter', model: 'openai/gpt-5' });
  assert.equal(R.pickReviewer('other', 'llama3'), null);
  const s = defaultState();
  s.meta.ai = { model: 'auto', budget: 10, spend: { '2026-12': { usd: 2, n: 3, byModel: {} } } };
  assert.equal(R.reviewPlan(s, 'claude', 'claude-opus-5-6', { month: '2026-12' }).model, 'claude-sonnet-5-6');
  s.meta.ai.spend['2026-12'].usd = 9;
  assert.equal(R.reviewPlan(s, 'claude', 'claude-opus-5-6', { month: '2026-12' }), null);
  // Request shapes and reading the verdict.
  const b = R.reviewBody('claude', 'claude-sonnet-5-6', { brief: 'B', question: 'Q', answer: 'A', proposals: [{ title: 'Move 500' }] });
  assert.equal(b.model, 'claude-sonnet-5-6');
  assert.equal('tools' in b, false);
  assert.match(b.messages[0].content[0].text, /Move 500/);
  assert.equal(R.reviewBody('gemini', 'gemini-3.8-flash', {}).contents[0].role, 'user');
  assert.equal(R.reviewBody('openai', 'gpt-6.2-sol', { question: 'buy a car?' }).input.includes('buy a car?'), true);
  assert.equal(R.reviewBody('openrouter', 'openai/gpt-5', {}).messages[0].role, 'system');
  assert.deepEqual(R.readReview('VERDICT: OK\nThe numbers hold.'), { ok: true, note: 'The numbers hold.' });
  assert.deepEqual(R.readReview('**VERDICT: WARN** — it spends the safety money.'), { ok: false, note: 'it spends the safety money.' });
  assert.equal(R.readReview('Looks fine'), null);
});

test('runTurn self-check: a failing proposal goes back once, the fixed one replaces it, r.checked', async () => {
  const s = steady();
  const { sent, send } = fake([
    call('t1', 'propose_remember', { note: 'Spend all savings on a TV', reason: 'r' }),
    call('t2', 'propose_remember', { note: 'Save 500 a month first', reason: 'r' }),
    words('Save 500 a month first; the TV waits.'),
  ]);
  const verify = (item) => (/TV/.test(item.proposal.note) ? { ok: false, problem: 'take your money below zero' } : { ok: true });
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'help me', send, verify });
  assert.equal(sent.length, 3);
  const back = JSON.stringify(sent[1].body.messages.at(-1));
  assert.match(back, /The app checked your proposal .{1,12}Remember this.{1,12}: it would take your money below zero\. Fix it/);
  assert.equal(r.checked, true);
  assert.deepEqual(r.checks.map((c) => c.ok), [false, true]);
  assert.deepEqual(r.proposals.map((p) => p.proposal.note), ['Save 500 a month first'], 'the failing one was replaced');
  assert.deepEqual(r.proposals[0].check, { ok: true });
  // Without verify nothing is checked.
  const plain = fake([call('t1', 'propose_remember', { note: 'A b c', reason: 'r' }), words('Done, waiting for your OK.')]);
  const r2 = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'x', send: plain.send });
  assert.equal(r2.checked, false);
  assert.equal(r2.proposals[0].check, undefined);
});

test('runTurn escalates once: two failed checks, or "I can\'t see" after the retry', async () => {
  const s = steady();
  const bad = () => ({ ok: false, problem: 'drop Safe to spend today to 0' });
  const { sent, send } = fake([
    call('t1', 'propose_remember', { note: 'Plan one', reason: 'r' }),
    call('t2', 'propose_remember', { note: 'Plan two', reason: 'r' }),
    words('Here is my plan.'),
    words('Both would empty your spending money; keep it and wait for the salary.'),
  ]);
  const steps = [];
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'auto', text: 'Can I afford a laptop for 15000?', send, verify: bad, onStep: (e) => steps.push(e) });
  assert.deepEqual(sent.map((x) => x.model), ['claude-opus-5-6', 'claude-opus-5-6', 'claude-opus-5-6', 'claude-fable-5-2']);
  assert.equal(sent[3].body.model, 'claude-fable-5-2');
  assert.match(JSON.stringify(sent[2].body.messages.at(-1)), /Don't propose it again/, 'the second failure only asks to explain');
  assert.match(JSON.stringify(sent[3].body.messages.at(-1)), /failed the app's check twice/);
  assert.equal(r.text, 'Both would empty your spending money; keep it and wait for the salary.');
  assert.equal(r.model, 'claude-fable-5-2');
  assert.deepEqual(r.route.escalated, { from: 'claude-opus-5-6', to: 'claude-fable-5-2', why: 'its proposals failed the app\'s check twice' });
  assert.match(r.route.why, /big decision/);
  assert.ok(steps.some((e) => e.type === 'escalate'));
  assert.equal(r.proposals.length, 2, 'failed proposals stay, flagged');
  assert.equal(r.proposals.every((p) => p.check.ok === false), true);
  // "I can't see" twice: the retry, then the bigger model.
  const cant = fake([words('I cannot see your income.'), words('I cannot see your salary days.'), words('Your salary comes on the 10th.')]);
  const r2 = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'auto', text: 'when do I get paid?', send: cant.send });
  assert.deepEqual(cant.sent.map((x) => x.model), ['claude-haiku-5-5', 'claude-haiku-5-5', 'claude-sonnet-5-6']);
  assert.equal(r2.text, 'Your salary comes on the 10th.');
  assert.equal(r2.route.escalated.to, 'claude-sonnet-5-6');
  // A picked model with no escalate option: never switches (the old behaviour).
  const fixed = fake([words('I cannot see that.'), words('I cannot see it.')]);
  const r3 = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'hi', send: fixed.send });
  assert.equal(fixed.sent.length, 2);
  assert.equal(r3.route, null);
});

test('runTurn: the confidence ceiling is told to the model and applied to its answer', async () => {
  const s = defaultState(); // no records: short history, no income rule
  s.tx.push(tx('a', 'expense', 1000, '2026-12-05'));
  const { sent, send } = fake([words('You spent 10 today.\n\nConfidence: sure · straight from the records')]);
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-haiku-5-5', text: 'what did I spend?', send });
  assert.match(sent[0].body.system[1].text, /max confidence for answers about these numbers: low/);
  assert.equal(r.confidence.level, 'guess');
  assert.equal(r.confidence.capped, true);
  assert.match(r.confidence.cap, /less than 3 months of records/);
  // An explicit cap wins; null turns it off.
  const off = fake([words('Fine.\n\nConfidence: sure · records')]);
  const r2 = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-haiku-5-5', text: 'x', send: off.send, confidenceCap: null });
  assert.equal(r2.confidence.level, 'sure');
  assert.doesNotMatch(off.sent[0].body.system[1].text, /max confidence/);
});

test('runTurn second opinion: only for a big decision with a recommendation, cost added', async () => {
  const s = steady();
  const { sent, send } = fake([
    words('Yes, but wait until the salary on the 10th: keep the safety money.'),
    { content: [{ type: 'text', text: 'VERDICT: WARN\nIt ignores the rent on the 5th.' }], usage: { input_tokens: 2000, output_tokens: 60 } },
  ]);
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'Can I afford a laptop for 15000?', send, secondOpinion: { model: 'claude-sonnet-5-6' } });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].review, true);
  assert.equal(sent[1].model, 'claude-sonnet-5-6');
  assert.match(sent[1].body.messages[0].content[0].text, /The coach's answer:\nYes, but wait/);
  assert.deepEqual({ ok: r.review.ok, note: r.review.note, model: r.review.model }, { ok: false, note: 'It ignores the rent on the 5th.', model: 'claude-sonnet-5-6' });
  assert.ok(r.review.cost > 0);
  assert.ok(r.cost >= r.review.cost);
  assert.equal(r.model, 'claude-opus-5-6', 'the answer\'s model is still the main one');
  // A small question: no review asked.
  const small = fake([words('Keep it under 50 today.')]);
  const r2 = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'Can I buy a coffee for 50?', send: small.send, secondOpinion: { model: 'claude-sonnet-5-6' } });
  assert.equal(small.sent.length, 1);
  assert.equal(r2.review, null);
  // The review failing is no review, not an error.
  const broken = fake([words('Yes, you should invest 500 a month in a deposit.')]);
  const r3 = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-6', text: 'Should I invest in a deposit?', send: broken.send, secondOpinion: { model: 'claude-sonnet-5-6' } });
  assert.equal(r3.review, null);
  assert.match(r3.text, /invest 500/);
});

test('checkImpact reads coachimpact snapshots (low {value,date}, one goal {key})', async () => {
  const { checkImpact } = await import('../js/coachrun.js');
  const before = { safe: 41200, low: { value: 500000, date: '2027-01-03' }, goal: { name: 'Money goal', key: '2027-06', done: false } };
  assert.equal(checkImpact({ before, after: { ...before, low: { value: -20000, date: '2027-02-01' } } }).ok, false);
  assert.equal(checkImpact({ before, after: { ...before, safe: 0 } }).ok, false);
  assert.match(checkImpact({ before, after: { ...before, goal: { name: 'Money goal', key: '2028-06', done: false } } }).problem, /delay/);
  assert.equal(checkImpact({ before, after: { ...before, safe: 39000 } }).ok, true);
});

import { failKind, nextProvider, fellWords } from '../js/coachrun.js';

test('if one AI fails, the next answers: which failures, and who is next', () => {
  const e = (status, message = '') => Object.assign(new Error(message), { status });
  assert.equal(failKind(e(401)), 'key');
  assert.equal(failKind(e(400, 'Your credit balance is too low to access the API')), 'credit');
  assert.equal(failKind(e(429)), 'busy');
  assert.equal(failKind(e(529, 'Overloaded')), 'down');
  assert.equal(failKind(new Error('The AI answered with an error (no connection).')), 'down');
  assert.equal(failKind(e(400, 'messages: roles must alternate')), null, 'a wrong request is not handed to another AI');
  const keys = new Set(['claude', 'gemini', 'openrouter']);
  const has = (id) => keys.has(id);
  assert.equal(nextProvider('claude', has), 'gemini', 'GPT has no key: the next one with a key');
  assert.equal(nextProvider('claude', has, { second: 'openrouter' }), 'openrouter', 'your second choice first');
  assert.equal(nextProvider('claude', has, { second: 'openai' }), 'gemini', 'a second choice without a key is skipped');
  assert.equal(nextProvider('gemini', has, { tried: ['claude', 'openrouter'] }), null);
  assert.match(fellWords('Claude', 'credit', 'Gemini'), /Claude could not answer \(it has no credit left\), so Gemini answered\./);
});

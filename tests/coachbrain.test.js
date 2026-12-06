// The coach's brief, question playbooks and answer checks (js/coachbrain.js). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import * as B from '../js/coachbrain.js';
import * as AI from '../js/ai.js';

const TODAY = '2026-12-06';
const tx = (id, type, amount, date, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'food', date, createdAt: 1, updatedAt: 1, ...extra });
const rule = (id, type, amount, start, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'home', note: type === 'income' ? 'Salary' : 'Rent', every: 'month', start, lastDone: null, auto: false, paused: false, updatedAt: 1, ...extra });

function steady() {
  const s = defaultState();
  for (const m of ['06', '07', '08', '09', '10', '11']) {
    s.tx.push(tx(`w${m}`, 'income', 2500000, `2026-${m}-10`, { note: 'Made-up client' }), tx(`f${m}`, 'expense', 400000, `2026-${m}-12`));
  }
  s.tx.push(tx('f12', 'expense', 50000, '2026-12-04'));
  return s;
}

test('income sources: how often each comes, how much it varies, its usual day', () => {
  const s = steady();
  for (const [m, v] of [['07', 300000], ['09', 900000]]) s.tx.push(tx(`g${m}`, 'income', v, `2026-${m}-20`, { category: 'gift-in' }));
  const src = B.incomeSources(s, TODAY);
  const work = src.find((x) => x.id === 'work');
  assert.equal(work.months, 6);
  assert.equal(work.of, 6);
  assert.equal(work.avg, 2500000);
  assert.equal(work.day, 10);
  assert.equal(work.regular, true);
  const gift = src.find((x) => x.id === 'gift-in');
  assert.equal(gift.months, 2);
  assert.equal(gift.regular, false);
  assert.equal(src[0].id, 'work', 'the biggest source first');
});

test('category changes: last full month against the month before', () => {
  const s = steady();
  s.tx.push(tx('fun11', 'expense', 200000, '2026-11-15', { category: 'fun' }));
  const ch = B.categoryChanges(s, TODAY);
  assert.equal(ch[0].id, 'fun');
  assert.equal(ch[0].change, 200000);
  assert.equal(ch[0].from, '2026-10');
  assert.equal(ch[0].to, '2026-11');
});

test('next income: a rule beats the estimate; no rule gives the usual-income estimate', () => {
  const s = steady();
  const est = B.nextIncome(s, TODAY);
  assert.equal(est.date, '2026-12-10');
  assert.equal(est.estimate, true);
  s.recurring = [rule('r1', 'income', 2400000, '2026-12-15')];
  const r = B.nextIncome(s, TODAY);
  assert.equal(r.date, '2026-12-15');
  assert.equal(r.estimate, false);
  assert.equal(r.label, 'Salary');
});

test('known gaps: no income rule, stale balances, short history, roles guessed', () => {
  const s = steady();
  const ids = B.knownGaps(s, TODAY).map((g) => g.id);
  assert.ok(ids.includes('no-income-rule'));
  assert.ok(ids.includes('balances-stale'));
  assert.ok(ids.includes('roles-guessed'));
  assert.ok(!ids.includes('short-history'));
  const fresh = defaultState();
  fresh.tx.push(tx('a', 'expense', 10000, '2026-12-01'));
  assert.ok(B.knownGaps(fresh, TODAY).some((g) => g.id === 'short-history'));
  // With a salary rule and the card checked, those gaps go away.
  s.recurring = [rule('r1', 'income', 2400000, '2026-12-15')];
  s.settings.checkupLast = { card: '2026-12-01', wallet: '2026-12-01', safe: '2026-12-01' };
  const after = B.knownGaps(s, TODAY).map((g) => g.id);
  assert.ok(!after.includes('no-income-rule'));
  assert.ok(!after.includes('balances-stale'));
  for (const g of B.knownGaps(fresh, TODAY)) assert.ok(g.text && g.fix, 'every gap says what and the fix');
});

test('the brief: dated, compact, key facts, nothing when locked', () => {
  const s = steady();
  const b = B.coachBrief(s, TODAY);
  assert.match(b, /^## Financial brief \(worked out by the app from the records on 2026-12-06/);
  assert.match(b, /Safe to spend today: \d+/);
  assert.match(b, /Free to plan with: \d+/);
  assert.match(b, /Lowest point: [\d.-]+ MDL on 2026-12-\d\d/);
  assert.match(b, /Next income: 25000 MDL on 2026-12-10 \(ESTIMATE/);
  assert.match(b, /Work \(work\): 6 of 6 months.*REGULAR.*day 10/);
  assert.match(b, /### Known gaps/);
  assert.match(b, /Next round number: \d+ MDL (in about \d+ (year|month)|this month).*\([A-Z][a-z]+ \d{4}\) at your pace/);
  assert.ok(b.length <= B.BRIEF_MAX);
  assert.ok(B.coachBrief(s, TODAY, { max: 400 }).length <= 400, 'cut to the cap');
  assert.equal(B.coachBrief({ ...s, _sealed: true }, TODAY), '');
  assert.equal(B.coachBrief(defaultState(), TODAY).startsWith('## Financial brief'), true, 'an empty app still gets a brief');
});

test('withBrief: after the data summary; the coach context carries it', () => {
  const s = steady();
  assert.match(B.withBrief('BASE', s, TODAY), /^BASE\n\n## Financial brief/);
  assert.match(AI.dataContext(s, TODAY), /## Financial brief/);
});

test('ownWords leaves out the app\'s notes in brackets', () => {
  assert.equal(B.ownWords('(Asked from the Plan page of the app.)\n\nCan I afford a laptop?'), 'Can I afford a laptop?');
  assert.equal(B.ownWords('(Earlier in this chat, with another AI:\nOwner: hi (there)\nCoach: ok)\n\nhow am I doing'), 'how am I doing');
});

test('classify: kinds in English, Romanian and Russian', () => {
  const cases = [
    ['Can I afford a week in Belgium?', 'afford'], ['Pot sa-mi permit o vacanta in Italia?', 'afford'], ['Могу ли я позволить себе отпуск?', 'afford'],
    ['When is my next salary?', 'income'], ['cand primesc salariul?', 'income'], ['когда зарплата?', 'income'],
    ['Where does my money go?', 'leak'], ['how much should I save each month?', 'savings'], ['how am I doing this month?', 'status'],
    ['how do I pay off my car loan faster?', 'debt'], ['when is the tax declaration due?', 'tax'], ['how do I set up the Telegram bot?', 'howto'],
    ['this taxi is logged twice', 'fix'], ['hello', 'general'],
  ];
  for (const [q, type] of cases) assert.equal(B.classify(q).type, type, q);
  assert.equal(B.classify('Can I afford a trip to Paris?').trip, true);
  assert.equal(B.classify('Can I afford a laptop?').trip, false);
  assert.equal(B.classify('(Asked from the Plan page of the app.)\n\nhello').type, 'general', 'the page note is not the question');
});

test('playbooks: at most 8 steps, the afford one asks for the price and labels estimates', () => {
  for (const [k, steps] of Object.entries(B.PLAYBOOKS)) assert.ok(steps.length <= 8, k);
  const p = B.playbookFor('can I afford traveling one week in Belgium?');
  assert.match(p, /^\(The app: this is a "Can I afford it\?" question \(a trip\)/);
  assert.match(p, /RANGE \(low–high\)/);
  assert.match(p, /estimate, not from your records/);
  assert.match(p, /afford_check/);
  assert.match(p, /propose_planned_buy/);
  assert.ok(p.split('\n').filter((l) => /^\d+\. /.test(l)).length <= 8);
  assert.equal(B.playbookFor('hello'), '');
  assert.equal(B.withPlaybook('hello'), 'hello');
  assert.match(B.withPlaybook('Where does my money go?'), /^\(The app: [\s\S]*\)\n\nWhere does my money go\?$/);
});

test('answer check: "I can\'t see" claims and answers with no recommendation', () => {
  const bad = 'I don\'t have access to your income days, so I can\'t tell when you get paid. Your spending looks fine.';
  const c = B.answerCheck(bad);
  assert.equal(c.claims.length, 1);
  assert.equal(B.answerCheck('I can’t see your bank app, but the records show 3 payments.').claims.length, 1, 'curly apostrophe');
  assert.equal(B.answerCheck('Yes. Move 2000 to Safe this week.').claims.length, 0);
  const long = Array(12).fill('Your month looks steady and the numbers are similar to October.').join(' ');
  assert.equal(B.answerCheck(long).noAdvice, true);
  assert.equal(B.answerCheck(`${long} Move 2000 to Safe on Friday.`).noAdvice, false);
  assert.equal(B.answerCheck(`${long} How many nights is the trip?`).noAdvice, false, 'a clarifying question is fine');
  assert.equal(B.answerCheck('Fine.').noAdvice, false, 'short answers are not judged');
});

test('retry note lists the read tools; the advice button is added once', () => {
  const note = B.retryNote('I do not have any information about your income.', AI.TOOLS);
  assert.match(note, /^\(The app: you said/);
  assert.match(note, /afford_check/);
  assert.match(note, /find_records/);
  assert.doesNotMatch(note, /propose_add_record/);
  assert.equal(B.retryNote('Move 500 to Safe.', AI.TOOLS), null);
  const long = Array(12).fill('Your month looks steady and the numbers are similar to October.').join(' ');
  assert.deepEqual(B.withAdviceReply(long, ['Tell me more']), ['Tell me more', 'What should I do now?']);
  assert.deepEqual(B.withAdviceReply(long, ['a', 'b', 'c', 'd']), ['a', 'b', 'c', 'd']);
  assert.deepEqual(B.withAdviceReply('Move 500 to Safe.', []), []);
});

test('runTurn: the question goes with its checklist, the context with the brief, and one retry after "I can\'t see"', async () => {
  const s = steady();
  const sent = [];
  const replies = [
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'I don\'t have access to your income dates.' }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Your next income is due on 10 Dec. Keep the trip under the Free to plan figure.' }] },
  ];
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-5', text: 'when do I get paid?', send: async (b) => { sent.push(structuredClone(b)); return replies.shift(); } });
  assert.equal(sent.length, 2, 'retried once');
  assert.match(sent[0].messages[0].content[0].text, /^\(The app: this is an income question/);
  assert.match(sent[0].system[1].text, /## Financial brief/);
  assert.match(JSON.stringify(sent[1].messages.at(-1)), /You do have it/);
  assert.equal(r.text.startsWith('Your next income'), true, 'the first answer is dropped');
  // A second "I can't" is not retried again.
  const again = [
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'I cannot see that.' }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'I still cannot see that.' }] },
  ];
  let calls = 0;
  const r2 = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: 'claude-opus-5-5', text: 'hi', send: async () => { calls++; return again.shift(); } });
  assert.equal(calls, 2);
  assert.equal(r2.text, 'I still cannot see that.');
});

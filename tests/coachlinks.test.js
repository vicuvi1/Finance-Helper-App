// The coach and the rest of the app: plan lines, "Show me", compare, point and ask, the
// notebook, chat topics and search. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import * as L from '../js/coachlinks.js';
import { chatTopic, searchChats, TOPICS } from '../js/coachtopics.js';
import * as AI from '../js/ai.js';
import { futureLine } from '../js/future.js';

const TODAY = '2026-11-15';
let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000; // 10 000
  for (const m of ['2026-08', '2026-09', '2026-10']) {
    s.tx.push(tx(`${m}-01`, 'income', 2000000)); // 20 000
    s.tx.push(tx(`${m}-10`, 'expense', 1500000, { note: 'Groceries' })); // 15 000
  }
  return s;
}
const route = (r) => AI.screenRoute(r);

test('the three SHOW tools are at the end of TOOLS, kind show', () => {
  const names = AI.TOOLS.map((t) => t.name);
  for (const t of ['highlight', 'compare', 'plan_line']) {
    assert.ok(names.includes(t), t);
    assert.equal(AI.TOOLS.find((x) => x.name === t).kind, 'show');
  }
});

test('scenarioFrom: the AI\'s words become a plan line in bani, months ahead clamped to 1-12', () => {
  const s = L.scenarioFrom({ name: 'Trip to Italy', one_off: 30000, one_off_month: '2027-07' }, TODAY);
  assert.deepEqual(s, { name: 'Trip to Italy', income: 0, spend: 0, from: 1, oneOff: [{ month: 8, amount: 3000000, label: 'Trip to Italy' }] });
  const car = L.scenarioFrom({ name: 'Car', monthly_spend: 2500, from: '2027-02', one_off: 150000 }, TODAY);
  assert.equal(car.from, 3);
  assert.equal(car.spend, 250000);
  assert.equal(car.oneOff[0].month, 3); // default: the month the change starts
  assert.equal(L.scenarioFrom({ name: 'Far', one_off: 100, one_off_month: '2030-01' }, TODAY).oneOff[0].month, 12);
  assert.equal(L.scenarioFrom({ name: 'Nothing' }, TODAY), null);
});

test('affordScenario: an afford card is the same buy on the plan', () => {
  assert.deepEqual(L.affordScenario({ kind: 'afford', price: 1200000, date: '2027-01-10', title: 'New laptop' }, TODAY),
    { name: 'New laptop', income: 0, spend: 0, from: 2, oneOff: [{ month: 2, amount: 1200000, label: 'New laptop' }] });
  assert.equal(L.affordScenario({ kind: 'afford', price: 50000 }, TODAY).oneOff[0].month, 1);
  assert.equal(L.affordScenario({ kind: 'month' }, TODAY), null);
});

test('addPlanLine: at most two plans; the same name is replaced, a coach line makes room first', () => {
  const meta = { scenarios: [{ name: 'Mine', income: 100, spend: 0, from: 1, oneOff: [] }] };
  assert.equal(L.addPlanLine(meta, { name: 'Trip', from: 1, oneOff: [{ month: 2, amount: 5, label: 'Trip' }] }), 1);
  assert.equal(meta.scenarios[1].coach, true);
  L.addPlanLine(meta, { name: 'Car', from: 1, oneOff: [] });
  assert.deepEqual(meta.scenarios.map((s) => s.name), ['Mine', 'Car']); // the coach's Trip made room, yours stays
  L.addPlanLine(meta, { name: 'Car', spend: 9, from: 1, oneOff: [] });
  assert.equal(meta.scenarios.length, 2);
  assert.equal(meta.scenarios[1].spend, 9);
  const empty = {};
  L.addPlanLine(empty, { name: 'X', from: 1, oneOff: [] });
  assert.equal(empty.scenarios.length, 1);
});

test('highlight: only ids that exist; the screen follows what is shown', () => {
  const s = state();
  const ids = s.tx.slice(0, 2).map((t) => t.id);
  const h = L.cleanHighlight(s, { records: [...ids, 'nope', ids[0]] }, route);
  assert.deepEqual(h.link.records, ids);
  assert.equal(h.link.route, 'log');
  assert.equal(h.link.label, 'Show me the 2 records');
  s.recurring = [{ id: 'r1', type: 'expense', amount: 10000, every: 'month', day: 5, category: 'food' }];
  assert.equal(L.cleanHighlight(s, { rule_id: 'r1' }, route).link.route, 'plan/repeating');
  assert.equal(L.cleanHighlight(s, { account_id: 'card' }, route).link.route, 'accounts');
  assert.ok(L.cleanHighlight(s, { records: ['nope'] }, route).error);
});

test('logTarget: one month opens that month; several months search the days between', () => {
  const s = state();
  const [a, , c] = s.tx;
  assert.deepEqual(L.logTarget(s, [a.id]), { month: '2026-08', search: '' });
  assert.deepEqual(L.logTarget(s, [a.id, c.id]), { month: '2026-09', search: 'from:2026-08-01 to:2026-09-01' });
  assert.equal(L.logTarget(s, ['x']), null);
});

test('compare: cost, lowest point, money in 12 months and goal delay from the forecast; the best is marked', () => {
  const s = state();
  s.goals = [{ id: 'g1', name: 'Safety', target: 10000000, saved: 0, createdAt: 1, updatedAt: 1 }];
  const card = L.cleanCompare({ options: [
    { label: 'Car now', scenario: { name: 'Car now', one_off: 60000, one_off_month: '2026-12' } },
    { label: 'Car in June', scenario: { name: 'Car in June', one_off: 60000, one_off_month: '2027-06' } },
    { label: 'No car', scenario: { name: 'No car' } },
  ] }, TODAY);
  assert.equal(card.kind, 'compare');
  assert.equal(card.options.length, 3);
  const d = L.compareOptions(s, TODAY, card.options);
  const base = futureLine(s, TODAY);
  assert.equal(d.base.end, base.end);
  assert.equal(d.rows.length, 3);
  assert.equal(d.rows[0].cost, 6000000); // 60 000 less in 12 months
  assert.equal(d.rows[2].cost, 0);
  assert.equal(d.rows[2].end, base.end);
  // Buying now dips the lowest point more than buying in June.
  assert.ok(d.rows[0].lowest.value <= d.rows[1].lowest.value);
  assert.equal(d.best, 2); // no car keeps the most money and never dips under zero
  assert.equal(d.rows[2].goalWeeks, d.goal ? 0 : null);
  assert.equal(L.cleanCompare({ options: [{ label: 'Only one', scenario: { name: 'x', one_off: 5 } }] }, TODAY), null);
});

test('compare: when every option dips under zero, the best is the one whose lowest point is highest', () => {
  const s = state();
  const opts = L.cleanCompare({ options: [
    { label: 'Huge', scenario: { name: 'Huge', one_off: 900000, one_off_month: '2026-12' } },
    { label: 'Big', scenario: { name: 'Big', one_off: 400000, one_off_month: '2026-12' } },
  ] }, TODAY).options;
  const d = L.compareOptions(s, TODAY, opts);
  assert.ok(d.rows.every((r) => !r.safe));
  assert.equal(d.best, 1);
});

test('runShowTool: links and cards for runTurn; errors the AI can fix', () => {
  const s = state();
  const h = L.runShowTool(s, 'highlight', { records: [s.tx[0].id] }, TODAY, route);
  assert.equal(h.link.kind, 'highlight');
  const p = L.runShowTool(s, 'plan_line', { name: 'Trip', one_off: 20000 }, TODAY, route);
  assert.equal(p.link.kind, 'plan');
  assert.equal(p.link.scenario.oneOff[0].amount, 2000000);
  assert.ok(L.runShowTool(s, 'plan_line', { name: 'x' }, TODAY, route).error);
  const c = L.runShowTool(s, 'compare', { options: [{ label: 'A', scenario: { name: 'A', one_off: 100 } }, { label: 'B', scenario: { name: 'B' } }] }, TODAY, route);
  assert.equal(c.card.kind, 'compare');
  assert.equal(c.output.best, 'B');
  assert.ok(c.source.includes('rows'));
});

test('runTurn: highlight, plan_line and compare land as links and a card', async () => {
  const s = state();
  const id = s.tx[0].id;
  let step = 0;
  const send = async () => {
    step++;
    if (step === 1) {
      return { content: [
        { type: 'tool_use', id: 'a', name: 'highlight', input: { records: [id] } },
        { type: 'tool_use', id: 'b', name: 'plan_line', input: { name: 'Trip', one_off: 20000, one_off_month: '2027-07' } },
        { type: 'tool_use', id: 'c', name: 'compare', input: { options: [{ label: 'Trip in July', scenario: { name: 'July', one_off: 20000, one_off_month: '2027-07' } }, { label: 'No trip', scenario: { name: 'No trip' } }] } },
      ], stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 10 } };
    }
    return { content: [{ type: 'text', text: 'Waiting is better.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 } };
  };
  const r = await AI.runTurn({ state: s, today: TODAY, provider: 'claude', model: AI.modelsOf('claude')[0].id, history: [], text: 'Trip or not?', send });
  assert.deepEqual(r.links.map((l) => l.kind), ['highlight', 'plan']);
  assert.equal(r.cards.at(-1).kind, 'compare');
});

test('pointQuestion: a record, a rule, a figure and a chart point', () => {
  const s = state();
  const t = s.tx[1];
  const q = L.pointQuestion(s, { kind: 'record', id: t.id, screen: 'Log' }, (c) => `${c / 100} MDL`);
  assert.match(q.question, /Groceries, 15000 MDL, 2026-08-10/);
  assert.match(q.note, new RegExp(`record ${t.id} on the Log page`));
  s.recurring = [{ id: 'r1', type: 'expense', amount: 10000, currency: 'MDL', note: 'Internet', every: 'month', day: 5, category: 'food' }];
  assert.match(L.pointQuestion(s, { kind: 'rule', id: 'r1' }, (c) => `${c / 100}`).question, /Internet \(100 repeating\)/);
  assert.match(L.pointQuestion(s, { kind: 'figure', text: '1 234 MDL', label: 'Safe to spend today', screen: 'Home' }).question, /"Safe to spend today" 1 234 MDL/);
  assert.match(L.pointQuestion(s, { kind: 'point', text: 'Mar 2027: 50 000 MDL', chart: 'Future line' }).note, /chart "Future line"/);
  assert.equal(L.pointQuestion(s, { kind: 'record', id: 'nope' }), null);
  assert.equal(L.pointQuestion(s, { kind: 'figure', text: '' }), null);
});

test('notebook: keep answers and cards (as specs), no twins, newest first, remove and undo', () => {
  const meta = {};
  const e = L.addToNotebook(meta, { text: '**Wait until June.**\nMore words.', cards: [{ kind: 'month' }, { kind: 'numbers', metrics: ['safe_today'] }] }, 1000);
  assert.equal(e.title, 'Wait until June.');
  assert.deepEqual(e.cards, [{ kind: 'month' }]); // numbers tiles belong to the words, not kept alone
  assert.equal(L.addToNotebook(meta, { text: '**Wait until June.**\nMore words.', cards: [{ kind: 'month' }] }, 2000), null);
  L.addToNotebook(meta, { cards: [{ kind: 'trend', months: 6 }], title: 'Trend' }, 3000);
  assert.deepEqual(L.notebook(meta).map((x) => x.title), ['Trend', 'Wait until June.']);
  const gone = L.removeFromNotebook(meta, e.id);
  assert.equal(L.notebook(meta).length, 1);
  L.restoreToNotebook(meta, gone.entry, gone.index);
  assert.equal(L.notebook(meta)[1].id, e.id);
  assert.equal(L.addToNotebook(meta, {}), null);
});

test('chat topics: a trip, a car, taxes, a budget, income, reviews', () => {
  const chat = (q, extra = {}) => ({ title: q.slice(0, 60), messages: [{ who: 'you', text: q }, { who: 'coach', text: 'Answer' }], ...extra });
  assert.equal(chatTopic(chat('Can I afford a week in Rome in July?')), 'Trip');
  assert.equal(chatTopic(chat('Should I buy a used car this spring?')), 'Car');
  assert.equal(chatTopic(chat('How much tax do I set aside this quarter?')), 'Taxes');
  assert.equal(chatTopic(chat('Where does my money go each month?')), 'Budget');
  assert.equal(chatTopic(chat('When is my salary coming?')), 'Income');
  assert.equal(chatTopic(chat('Cum economisesc pentru fondul de urgenta?')), 'Savings');
  assert.equal(chatTopic(chat('Weekly review', { auto: true })), 'Reviews');
  assert.equal(chatTopic(chat('hello')), 'Other');
  // The coach's words don't decide the topic: only yours.
  assert.equal(chatTopic({ title: 'hello', messages: [{ who: 'you', text: 'hello' }, { who: 'coach', text: 'Your trip and your car and taxes' }] }), 'Other');
  const labels = TOPICS.map((x) => x[0]);
  assert.ok(labels.includes('Other') && labels.includes('Reviews'));
});

test('searchChats: titles, then the words inside answers with a snippet', () => {
  const chats = [
    { id: 'a', title: 'Groceries', messages: [{ who: 'you', text: 'Groceries?' }, { who: 'coach', text: 'Fine.' }] },
    { id: 'b', title: 'Month', messages: [{ who: 'you', text: 'How is my month?' }, { who: 'coach', text: 'A good month. The **taxi rides** were the biggest leak this time, about a third of the extra.' }] },
    { id: 'c', title: 'Other', messages: [{ who: 'you', text: 'Hi' }] },
  ];
  const hits = searchChats(chats, 'taxi');
  assert.deepEqual(hits.map((h) => h.chat.id), ['b']);
  assert.equal(hits[0].where, 'coach');
  assert.match(hits[0].snippet, /taxi rides/);
  assert.ok(!hits[0].snippet.includes('**'));
  assert.deepEqual(searchChats(chats, 'groceries').map((h) => [h.chat.id, h.where]), [['a', 'title']]);
  assert.equal(searchChats(chats, '').length, 3);
  assert.deepEqual(searchChats(chats, 'good leak').map((h) => h.chat.id), ['b']);
});

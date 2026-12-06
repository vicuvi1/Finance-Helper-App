// Offline eval of the coach's preparation (js/coachbrain.js): made-up owners and questions.
// For each, the playbook picked must be the right one and the brief must already hold the facts
// that question needs, so the coach never has to guess or say "I can't see". No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { classify, coachBrief, playbookFor } from '../js/coachbrain.js';

const TODAY = '2026-12-06';
const MONTHS = ['06', '07', '08', '09', '10', '11'];
const tx = (id, type, amount, date, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'food', date, createdAt: 1, updatedAt: 1, ...extra });
const rule = (id, type, amount, start, extra = {}) => ({ id, type, amount, currency: 'MDL', account: 'card', category: type === 'income' ? 'work' : 'home', note: type === 'income' ? 'Salary' : 'Rent', every: 'month', start, lastDone: null, auto: false, paused: false, updatedAt: 1, ...extra });

// ---------- Made-up owners ----------
const OWNERS = {
  // Salary by a rule on the 15th, rent by a rule, steady food.
  salaried() {
    const s = defaultState();
    for (const m of MONTHS) s.tx.push(tx(`s${m}`, 'income', 2000000, `2026-${m}-15`, { note: 'Salary', recurring: 'inc' }), tx(`f${m}`, 'expense', 350000, `2026-${m}-11`), tx(`h${m}`, 'expense', 500000, `2026-${m}-02`, { category: 'home', note: 'Rent', recurring: 'rent' }));
    s.recurring = [rule('inc', 'income', 2000000, '2026-06-15', { lastDone: '2026-11-15' }), rule('rent', 'expense', 500000, '2026-06-02', { lastDone: '2026-12-02' })];
    s.tx.push(tx('h12', 'expense', 500000, '2026-12-02', { category: 'home', note: 'Rent', recurring: 'rent' }), tx('f12', 'expense', 80000, '2026-12-05'));
    return s;
  },
  // A freelancer: clients pay on different days and amounts, no income rule.
  freelancer() {
    const s = defaultState();
    const pay = [3100000, 900000, 4200000, 0, 2600000, 1500000];
    MONTHS.forEach((m, i) => { if (pay[i]) s.tx.push(tx(`c${m}`, 'income', pay[i], `2026-${m}-${String(5 + i * 3).padStart(2, '0')}`, { note: 'Made-up studio' })); s.tx.push(tx(`f${m}`, 'expense', 450000, `2026-${m}-20`)); });
    s.tx.push(tx('f12', 'expense', 60000, '2026-12-03'));
    return s;
  },
  // Started logging this month.
  newcomer() {
    const s = defaultState();
    s.tx.push(tx('i1', 'income', 1200000, '2026-12-01', { note: 'First pay' }), tx('e1', 'expense', 90000, '2026-12-02'));
    return s;
  },
  // Spending jumped in Fun this month and last month.
  leaky() {
    const s = OWNERS.salaried();
    for (const m of ['09', '10']) s.tx.push(tx(`fun${m}`, 'expense', 100000, `2026-${m}-08`, { category: 'fun' }));
    s.tx.push(tx('fun11', 'expense', 600000, '2026-11-08', { category: 'fun' }), tx('fun12', 'expense', 450000, '2026-12-04', { category: 'fun' }));
    return s;
  },
  // A car loan.
  borrower() {
    const s = OWNERS.salaried();
    s.settings.debts = [{ id: 'd1', name: 'Made-up car loan', balance: 4000000, rate: 16, payment: 180000, day: 10, asOf: '2026-12-01', updatedAt: 1 }];
    return s;
  },
  // Self-employed with a tax profile and one big client.
  entrepreneur() {
    const s = OWNERS.freelancer();
    s.settings.tax = { profile: 'entrepreneur' };
    s.people = [{ id: 'p1', name: 'Made-up Client SRL', client: true, updatedAt: 1 }];
    for (const t of s.tx) if (t.type === 'income') t.person = 'p1';
    return s;
  },
  // Saving for a goal.
  saver() {
    const s = OWNERS.salaried();
    s.goals = [{ id: 'g1', name: 'Made-up car', target: 10000000, account: 'safe', updatedAt: 1 }];
    for (const m of MONTHS) s.tx.push({ id: `sv${m}`, type: 'transfer', amount: 400000, currency: 'MDL', from: 'card', to: 'safe', date: `2026-${m}-16`, createdAt: 1, updatedAt: 1 });
    return s;
  },
};

// The facts each kind of question needs in the brief.
const NEEDS = {
  afford: [/Safe to spend today: -?\d/, /Free to plan with: \d/, /Next income: (\d|none)/, /Lowest point: -?[\d.]+ MDL on \d{4}-\d\d-\d\d/],
  income: [/Next income: (\d|none)/, /### Income sources|Usual income/, /Safe to spend today: .*until \d{4}-\d\d-\d\d/],
  status: [/### This month/, /For you: income/, /Safe to spend today/],
  leak: [/### This month/],
  savings: [/Safety: .* months of spending/, /Free to plan with/],
  debt: [/Debt Made-up car loan: \d+ MDL left at 16%/],
  tax: [/Tax 2026: .*next deadline \d{4}-\d\d-\d\d/],
  howto: [/## Financial brief/],
  fix: [/## Financial brief/],
};

const CASES = [
  { owner: 'salaried', q: 'Can I afford traveling one week in Belgium?', type: 'afford', trip: true, also: [/until 2026-12-15 \(next income "Salary"\)/] },
  { owner: 'freelancer', q: 'can I afford a new laptop for 25000?', type: 'afford', also: [/IRREGULAR/] },
  { owner: 'newcomer', q: 'Pot să-mi permit un bilet de avion la Londra?', type: 'afford', trip: true, also: [/Only 0 full months/] },
  { owner: 'saver', q: 'Могу ли я позволить себе отпуск в Турции?', type: 'afford', trip: true, also: [/Goal Made-up car/] },
  { owner: 'freelancer', q: 'When do I get paid next?', type: 'income', also: [/No regular income is set up: Safe to spend counts the days to the 1st of next month/] },
  { owner: 'salaried', q: 'what are my income days?', type: 'income', also: [/Next income: 20000 MDL on 2026-12-15 \(repeating rule "Salary"\)/] },
  { owner: 'entrepreneur', q: 'my income is irregular, how do I plan?', type: 'income', also: [/Top client Made-up Client SRL: 100%/] },
  { owner: 'freelancer', q: 'când primesc următorul venit?', type: 'income' },
  { owner: 'salaried', q: 'How am I doing this month?', type: 'status', also: [/### Pace/] },
  { owner: 'newcomer', q: 'Как у меня дела с деньгами?', type: 'status', also: [/### Known gaps/] },
  { owner: 'leaky', q: 'Where does my money go?', type: 'leak', also: [/Fun & going out \+5000 MDL \(1000 MDL → 6000 MDL\)/, /Running hot: Fun & going out/] },
  { owner: 'leaky', q: 'unde se duc banii mei?', type: 'leak' },
  { owner: 'saver', q: 'How much should I save every month?', type: 'savings', also: [/Goal Made-up car: \d+ MDL of 100000 MDL/] },
  { owner: 'salaried', q: 'should I build an emergency fund or invest first?', type: 'savings' },
  { owner: 'borrower', q: 'How do I pay off my car loan faster?', type: 'debt', also: [/paid off \d{4}-\d\d/] },
  { owner: 'entrepreneur', q: 'How much tax should I put aside?', type: 'tax' },
  { owner: 'salaried', q: 'How do I set up the Telegram bot?', type: 'howto' },
  { owner: 'salaried', q: 'The rent is logged twice this month', type: 'fix' },
  { owner: 'freelancer', q: 'Is this taxi a duplicate?', type: 'fix' },
  { owner: 'saver', q: 'Как настроить синхронизацию в приложении?', type: 'howto' },
];

for (const c of CASES) {
  test(`eval: ${c.owner}: "${c.q}" → ${c.type}`, () => {
    const k = classify(c.q);
    assert.equal(k.type, c.type, 'picked the right playbook');
    if (c.trip != null) assert.equal(k.trip, c.trip, 'trip or not');
    assert.ok(playbookFor(c.q).startsWith('(The app: this is'), 'a checklist goes with it');
    const brief = coachBrief(OWNERS[c.owner](), TODAY);
    for (const re of [...NEEDS[c.type], ...(c.also || [])]) assert.match(brief, re);
    assert.ok(brief.length <= 6000, `brief too long: ${brief.length}`);
  });
}

test('eval: every case is made-up and covers every playbook', () => {
  const kinds = new Set(CASES.map((c) => c.type));
  for (const k of Object.keys(NEEDS)) assert.ok(kinds.has(k), k);
  assert.ok(CASES.length >= 20);
});

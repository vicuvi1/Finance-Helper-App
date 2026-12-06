// Plan → Next 90 days, the math: twice-a-month incomes, savings moves on payday, pay cycles,
// quick what-ifs, the bad case, the safety floor, the three answers, "Do now", forecast
// accuracy, the agenda and the calendar's day colours. Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { timeline, cycles, agenda, QUICK, quickScenario, saveRateOf } from '../js/timeline.js';
import { forecast, usualIncome } from '../js/forecast.js';
import { FREQS, spec, nth, describe, occurrences, nextDate, perMonth, regularCandidates, ruleFrom, twoPartDays } from '../js/recurring.js';
import { payStatus, salaryTx, payDays } from '../js/payyourself.js';
import { FLOOR_CHIPS, floorAmount, floorPick, applyFloor, doNow } from '../js/planmath.js';
import { planAnswers, doNow as doNowFromVerdict } from '../js/planverdict.js';
import { accuracy, pastLine, snapshotFor } from '../js/monthcheck.js';
import { dayColors, noSpendWords } from '../js/moneycal.js';
import { addDays, daysBetween } from '../js/dates.js';

let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
const plain = (s) => s.replace(/\s/g, ' ');
const TODAY = '2026-12-02';

// Someone who keeps most of what they earn: 20 000 on the 5th, 100 lei a day spent,
// 16 000 moved to savings on the 6th. 12 000 on the card today; the savings jar is 80%.
function saver() {
  const s = defaultState();
  s.settings.jars.find((j) => j.savings).pct = 80;
  s.settings.accounts.find((a) => a.id === 'card').start = 930000;
  for (let d = 0; d < 93; d++) s.tx.push(tx(addDays('2026-09-01', d), 'expense', 10000));
  for (const m of ['2026-09', '2026-10', '2026-11']) {
    s.tx.push(tx(`${m}-05`, 'income', 2000000));
    s.tx.push(tx(`${m}-06`, 'transfer', 1600000, { from: 'card', to: 'safe', category: '', account: '' }));
  }
  return s;
}

// ---------- twice a month ----------

test('twice a month: a frequency after every 2 weeks, dates alternate, short months clamp', () => {
  const i = FREQS.findIndex((f) => f.id === 'twice');
  assert.equal(FREQS[i - 1].id, '2weeks');
  assert.equal(FREQS[i].label, 'Twice a month (e.g. 1st and 15th)');
  const r = { id: 'r', type: 'income', amount: 1000000, every: 'twice', days: [15, 1], start: '2026-12-02' };
  assert.deepEqual(spec(r), { unit: 'twice', n: 1, dom: null, days: [1, 15] });
  assert.equal(describe(r), 'Twice a month on the 1st and 15th');
  assert.deepEqual([0, 1, 2, 3].map((k) => nth(r, k)), ['2026-12-15', '2027-01-01', '2027-01-15', '2027-02-01']);
  assert.equal(perMonth(r), 2000000);
  assert.equal(nextDate(r, '2027-01-01'), '2027-01-15');
  const end = { ...r, days: [15, 31], start: '2027-02-01' };
  assert.deepEqual(occurrences(end, '2027-02-01', '2027-04-30'), ['2027-02-15', '2027-02-28', '2027-03-15', '2027-03-31', '2027-04-15', '2027-04-30']);
  assert.deepEqual(spec({ every: 'twice' }).days, [1, 15]); // default
});

test('twoPartDays: two groups of days 10+ days apart in most months', () => {
  const m = (a, b) => [{ day: a, amount: 100 }, { day: b, amount: 100 }];
  assert.deepEqual(twoPartDays([m(1, 15), m(2, 16), m(1, 15)]), [1, 15]);
  assert.equal(twoPartDays([m(1, 5), m(2, 6), m(1, 4)]), null); // too close
  assert.equal(twoPartDays([m(1, 15), [{ day: 5, amount: 200 }], [{ day: 6, amount: 200 }]]), null); // only one month in two
  assert.equal(twoPartDays([[{ day: 1, amount: 1000 }, { day: 20, amount: 10 }], [{ day: 1, amount: 1000 }, { day: 20, amount: 10 }]]), null); // a tiny extra isn't a part
});

test('confirm what is regular: income in two parts becomes a twice-a-month rule for half', () => {
  const s = defaultState();
  for (const m of ['2026-08', '2026-09', '2026-10', '2026-11']) {
    s.tx.push(tx(`${m}-01`, 'income', 1000000, { note: `Made-up pay ${m} a` }), tx(`${m}-15`, 'income', 1000000, { note: `Made-up pay ${m} b` }));
  }
  const [c] = regularCandidates(s, '2026-11-20');
  assert.deepEqual([c.every, c.days, c.day, c.amount, c.start], ['twice', [1, 15], 1, 1000000, '2026-12-01']);
  const r = ruleFrom(c, { id: 'x', now: 1 });
  assert.deepEqual([r.every, r.days, r.amount], ['twice', [1, 15], 1000000]);
  assert.equal(ruleFrom({ ...c, every: undefined, days: undefined }, { id: 'y', now: 1 }).every, 'month');
});

test('usual income in two parts: two events a month, half each; this month only what is left', () => {
  const s = defaultState();
  for (const m of ['2026-09', '2026-10', '2026-11', '2026-12']) s.tx.push(tx(`${m}-01`, 'income', 1000000), tx(`${m}-15`, 'income', 1000000));
  s.tx = s.tx.filter((t) => t.date <= '2026-12-10');
  const u = usualIncome(s, '2026-12-10');
  assert.deepEqual([u.amount, u.day, u.days, u.gotThisMonth], [2000000, 1, [1, 15], 1000000]);
  const t = timeline(s, '2026-12-10', { days: 40, save: false });
  assert.deepEqual(t.events.filter((e) => e.kind === 'usual').map((e) => [e.date, e.amount]), [['2026-12-15', 1000000], ['2027-01-01', 1000000], ['2027-01-15', 1000000]]);
});

test('pay yourself twice a month: half the salary each time, next = the nearest one', () => {
  const s = defaultState();
  s.settings.accounts.push({ id: 'buf', name: 'Buffer', kind: 'card', currency: 'MDL', start: 5000000, color: 3 });
  s.settings.pay = { on: true, buffer: 'buf', to: 'card', amount: 1600000, day: 1, days: [15, 1], auto: false };
  assert.deepEqual(payDays(s.settings.pay), [1, 15]);
  let st = payStatus(s, '2026-10-10');
  assert.deepEqual([st.date, st.due, st.next, st.partAmount], ['2026-10-01', true, '2026-10-15', 800000]);
  const first = salaryTx(s, '2026-10-10', { id: 's1', now: 1 });
  assert.equal(first.base, 800000);
  s.tx.push(first);
  st = payStatus(s, '2026-10-10');
  assert.deepEqual([st.date, st.due, st.next, st.paid], ['2026-10-15', false, '2026-10-15', null]);
  st = payStatus(s, '2026-10-16');
  assert.deepEqual([st.due, st.next], [true, '2026-11-01']);
  s.tx.push(salaryTx(s, '2026-10-16', { id: 's2', now: 2 }));
  st = payStatus(s, '2026-10-16');
  assert.ok(st.paid);
  assert.equal(st.next, '2026-11-01');
  // The old single day still works.
  s.settings.pay = { on: true, buffer: 'buf', to: 'card', amount: 1600000, day: 5 };
  assert.equal(payStatus(s, '2026-11-02').next, '2026-11-05');
  assert.equal(salaryTx(s, '2026-11-05', { id: 's3', now: 3 }).base, 1600000);
});

test('pay yourself in the timeline: income waits in the buffer, the salary reaches spending money', () => {
  const s = defaultState();
  s.settings.accounts.push({ id: 'buf', name: 'Buffer', kind: 'card', currency: 'MDL', start: 5000000, color: 3 });
  s.settings.pay = { on: true, buffer: 'buf', to: 'card', amount: 1600000, days: [1, 15] };
  s.recurring = [{ id: 'client', type: 'income', amount: 3000000, currency: 'MDL', account: 'buf', category: 'work', note: 'Client', every: 'month', start: '2026-12-20' }];
  const t = timeline(s, '2026-12-02', { days: 30 });
  assert.equal(t.saveRate, 0);
  const client = t.events.find((e) => e.label === 'Client');
  assert.deepEqual([client.amount, client.all], [0, 3000000]);
  assert.deepEqual(t.events.filter((e) => e.kind === 'salary').map((e) => [e.date, e.amount, e.all, e.late]),
    [['2026-12-02', 800000, 0, true], ['2026-12-15', 800000, 0, false], ['2027-01-01', 800000, 0, false]]);
});

// ---------- savings moves ----------

test('savings move on payday: spending money is a sawtooth, all money is unchanged', () => {
  const s = saver();
  const r = saveRateOf(s, TODAY);
  assert.deepEqual([r.plan, Math.round(r.kept * 1000), r.rate], [0.8, 848, 0.8]); // 60 000 in, 9 100 out
  const t = timeline(s, TODAY, { days: 90 });
  const off = timeline(s, TODAY, { days: 90, save: false });
  assert.equal(t.start, 1200000);
  assert.equal(t.saveRate, 0.8);
  const saves = t.events.filter((e) => e.kind === 'save');
  assert.deepEqual(saves.map((e) => [e.date, e.amount, e.all, e.label]), ['2026-12-05', '2027-01-05', '2027-02-05'].map((d) => [d, -1600000, 0, 'Move to savings (plan)']));
  // Each move right after its income, the same day.
  const i = t.events.findIndex((e) => e.kind === 'save');
  assert.equal(t.events[i - 1].kind, 'usual');
  assert.equal(t.points[3].value, 1200000 - 3 * 10000 + 2000000 - 1600000);
  assert.equal(t.end, 1200000 - 90 * 10000 + 3 * 400000); // not 63 000: savings leave the card
  assert.equal(off.end, 1200000 - 90 * 10000 + 3 * 2000000);
  assert.deepEqual(t.points.map((p) => p.total), off.points.map((p) => p.total));
  // forecast(): the moves aren't bills.
  const f = forecast(s, TODAY, { days: 90 });
  assert.equal(f.bills, 0);
  assert.equal(f.saved, 4800000);
});

test('the savings rate never assumes more than you kept; no history = no moves', () => {
  const s = saver();
  s.settings.jars.find((j) => j.savings).pct = 95;
  assert.equal(saveRateOf(s, TODAY).rate, 0.84);
  const fresh = defaultState();
  assert.deepEqual(saveRateOf(fresh, TODAY), { plan: 0.7, kept: null, rate: 0 });
});

test("this month's plan not moved yet leaves today", () => {
  const s = saver();
  s.tx.push(tx('2026-12-01', 'income', 1000000));
  const t = timeline(s, TODAY, { days: 10 });
  const now = t.events.find((e) => e.kind === 'save' && e.date === TODAY);
  assert.equal(now.amount, -800000);
});

test('a savings move takes only what is above your floor (never "save" and "move back" at once)', () => {
  const s = saver();
  // Payday 5 Dec: 12 000 − 3 days × 100 + 20 000 = 31 700 on the card; floor 25 000 leaves 6 700 → 6 700 moves (whole hundreds).
  const t = timeline(s, TODAY, { days: 90, keep: 2500000 });
  const first = t.events.find((e) => e.kind === 'save');
  assert.deepEqual([first.date, first.amount], ['2026-12-05', -670000]);
  assert.ok(t.points[3].value >= 2500000);
  // Under the floor the whole time: no moves at all (and none left in the list).
  const deep = timeline(s, TODAY, { days: 90, keep: 50000000 });
  assert.equal(deep.events.filter((e) => e.kind === 'save').length, 0);
  // The default is settings.moneyFloor.
  s.settings.moneyFloor = 2500000;
  assert.equal(timeline(s, TODAY, { days: 90 }).events.find((e) => e.kind === 'save').amount, -670000);
});

// ---------- cycles, answers, do now ----------

test('pay cycles: payday to payday, per day after bills and savings', () => {
  const s = saver();
  const t = timeline(s, TODAY, { days: 90 });
  const c = cycles(t);
  assert.equal(c.length, 4);
  assert.deepEqual(c.map((x) => [x.from, x.to, x.days]), [['2026-12-02', '2026-12-04', 3], ['2026-12-05', '2027-01-04', 31], ['2027-01-05', '2027-02-04', 31], ['2027-02-05', '2027-03-02', 26]]);
  assert.deepEqual(c[0], { from: '2026-12-02', to: '2026-12-04', days: 3, start: 1200000, income: 0, bills: 0, everyday: 20000, saved: 0, end: 1180000, low: { date: '2026-12-04', value: 1180000 }, perDay: 400000 });
  assert.deepEqual([c[1].start, c[1].income, c[1].saved, c[1].end, c[1].perDay], [1180000, 2000000, 1600000, 1270000, 50900]);
  assert.equal(c[1].everyday, 310000);
  assert.equal(cycles(t, { floor: 600000 })[0].perDay, 200000);
  assert.equal(cycles(t, { max: 2 }).length, 2);
  // No income at all: one cycle to the end.
  const none = timeline(defaultState(), TODAY, { days: 30 });
  assert.deepEqual(cycles(none).map((x) => [x.from, x.to, x.days]), [[TODAY, '2027-01-01', 31]]);
});

test('three answers: a day until payday, the lowest point and why, free after payday', () => {
  const t = timeline(saver(), TODAY, { days: 90 });
  const [perDay, low, free] = planAnswers(t, { today: TODAY });
  assert.deepEqual(perDay, { id: 'perDay', title: 'You can spend a day until payday', value: 400000, sub: 'Payday is 5 Dec, in 3 days', date: '2026-12-05' });
  assert.deepEqual(low, { id: 'low', title: 'Lowest on 4 Dec', value: 1180000, sub: '1 day before payday', date: '2026-12-04' });
  assert.deepEqual(free, { id: 'free', title: 'Free after bills on payday', value: 1180000 + 2000000 - 1600000, sub: 'On 5 Dec, after the savings move', date: '2026-12-05' });
});

test('the lowest point after a bill says so', () => {
  const s = saver();
  s.recurring = [{ id: 'rent', type: 'expense', amount: 900000, currency: 'MDL', account: 'card', category: 'home', note: 'Rent', every: 'month', start: '2026-12-20' }];
  const t = timeline(s, TODAY, { days: 25 });
  const low = planAnswers(t, { today: TODAY })[1];
  assert.equal(low.date, '2026-12-27'); // the last day of this forecast, a week after rent
  assert.equal(planAnswers(timeline(s, TODAY, { days: 20 }), { today: TODAY })[1].sub, 'after Rent');
});

test('do now: move on payday, keep for bills, under the floor, confirm the income', () => {
  const s = saver();
  s.recurring = [{ id: 'net', type: 'expense', amount: 20000, currency: 'MDL', account: 'card', category: 'home', note: 'Internet', every: 'month', start: '2026-12-03' }];
  s.tx.push(tx('2026-11-03', 'expense', 20000, { recurring: 'net' }));
  const t = timeline(s, TODAY, { days: 90 });
  const list = doNow(t, { today: TODAY }).map((x) => ({ ...x, text: plain(x.text) }));
  assert.deepEqual(list.map((x) => x.id), ['save', 'bills', 'regular']);
  assert.equal(list[0].text, 'On 5 Dec, move 16 000 MDL to savings and keep 15 300 MDL on the card');
  assert.deepEqual([list[0].amount, list[0].date, list[0].act], [1600000, '2026-12-05', 'save']);
  assert.equal(list[1].text, 'Keep 200 MDL for Internet on 3 Dec');
  assert.equal(list[2].act, 'regular');
  // Under a floor of 13 000: move from savings today (the card is under it already).
  const dip = doNow(t, { today: TODAY, floor: 1300000 });
  assert.equal(dip[0].id, 'move');
  assert.equal(plain(dip[0].text), "You'd go under your floor on 2 Dec: move 1 600 MDL from savings today");
  assert.equal(doNowFromVerdict, doNow);
});

test('do now: a dip later says when to move', () => {
  const s = saver();
  s.settings.jars.find((j) => j.savings).pct = 0;
  s.tx = s.tx.filter((t) => t.type === 'expense');
  s.settings.accounts.find((a) => a.id === 'card').start = 930000 + 2000000; // 20 000 now, 100 lei a day
  const t = timeline(s, TODAY, { days: 365 });
  assert.equal(t.belowZero, addDays(TODAY, 201));
  const [m] = doNow(t, { today: TODAY });
  assert.equal(m.id, 'move');
  assert.equal(m.date, addDays(t.belowZero, -2));
  assert.match(plain(m.text), /^Your money runs out on \d+ \w{3}: move [\d ]+ MDL from savings on \d+ \w{3}$/);
});

// ---------- quick what-ifs and the bad case ----------

test('quick what-ifs: late, skip the savings move, a trip, less income', () => {
  const s = saver();
  assert.deepEqual(QUICK.map((q) => q.id), ['late', 'nosave', 'trip', 'less']);
  const run = (id) => timeline(s, TODAY, { days: 90, ...quickScenario(id, s, TODAY) });
  assert.deepEqual(run('late').events.filter((e) => e.kind === 'usual').map((e) => e.date), ['2026-12-19', '2027-01-19', '2027-02-19']);
  assert.equal(run('nosave').events.filter((e) => e.kind === 'save').length, 0);
  const trip = run('trip').events.find((e) => e.label === 'A trip');
  assert.deepEqual([trip.date, trip.amount], ['2027-01-10', -300000]);
  const less = run('less').events;
  assert.deepEqual(less.filter((e) => e.kind === 'usual' || e.kind === 'save').slice(0, 2).map((e) => e.amount), [1600000, -1280000]);
  assert.equal(quickScenario('nope', s, TODAY), null);
});

test('bad case: estimated income 30% smaller and a week later, spending one spread high', () => {
  const t = timeline(saver(), TODAY, { days: 30 });
  assert.equal(t.spread, 0);
  assert.equal(t.points[3].bad, 1200000 - 3 * 10000); // the income hasn't come yet
  assert.equal(t.points[10].bad, 1200000 - 10 * 10000 + 1400000 - 1120000);
  assert.ok(t.points.every((p) => p.bad <= p.value));
});

// ---------- the floor ----------

test('safety floor: a month, two weeks, custom or none; the old moneyFloor reads as custom', () => {
  const s = saver();
  assert.deepEqual(FLOOR_CHIPS.map((c) => c.id), ['month', '2weeks', 'none', 'custom']);
  assert.equal(floorAmount(s, TODAY, { kind: 'month' }), 300000);
  assert.equal(floorAmount(s, TODAY, { kind: '2weeks' }), 140000);
  assert.equal(floorAmount(s, TODAY, { kind: 'custom', amount: 123400 }), 123400);
  assert.equal(floorAmount(s, TODAY, { kind: 'none' }), 0);
  assert.deepEqual(floorPick(s), { kind: 'none', amount: 0 });
  s.settings.moneyFloor = 50000;
  assert.deepEqual(floorPick(s), { kind: 'custom', amount: 50000 });
  assert.equal(floorAmount(s, TODAY), 50000);
  assert.equal(applyFloor(s, TODAY, { kind: 'month' }, 7), 300000);
  assert.deepEqual([s.settings.planFloor, s.settings.moneyFloor, s.settings.updatedAt], [{ kind: 'month', amount: 0 }, 300000, 7]);
});

// ---------- the agenda ----------

test('agenda: each day with events, savings moves in it, the balance at the end of the day', () => {
  const s = saver();
  s.rates = { usd: { MDL: 18 }, history: {} };
  s.recurring = [{ id: 'tool', type: 'expense', amount: 1000, currency: 'USD', account: 'card', category: 'home', note: 'Made-up tool', every: 'month', start: '2026-12-10' }];
  const t = timeline(s, TODAY, { days: 40 });
  const a = agenda(t, { days: 30 });
  assert.deepEqual(a.map((d) => d.date), ['2026-12-05', '2026-12-10']);
  assert.deepEqual(a[0].items.map((i) => i.kind), ['usual', 'save']);
  assert.equal(a[0].balance, t.points[3].value);
  const tool = a.find((d) => d.date === '2026-12-10').items[0];
  assert.deepEqual(tool.orig, { amount: -1000, currency: 'USD' });
  assert.equal(tool.cur, 'MDL');
  assert.ok(a.every((d) => daysBetween(TODAY, d.date) <= 30));
});

// ---------- accuracy and last month's line ----------

test('accuracy: 100 − the mean error of the months checked; null with none', () => {
  const s = defaultState();
  assert.equal(accuracy(s, '2026-12-06'), null);
  s.netWorth = [{ date: '2026-10-31', total: 1000000 }, { date: '2026-11-30', total: 2000000 }];
  s.settings.forecastLog = [
    { month: '2026-10', from: '2026-10-01', end: 900000, income: 0, spent: 0, at: 1 },
    { month: '2026-11', from: '2026-11-01', end: 2000000, income: 0, spent: 0, at: 2 },
    { month: '2026-12', from: '2026-12-01', end: 1, income: 0, spent: 0, at: 3 }, // not over yet
  ];
  assert.deepEqual(accuracy(s, '2026-12-06'), { pct: 95, months: 2, last: { key: '2026-11', predicted: 2000000, actual: 2000000 } });
});

test("last month's line: from the remembered points, null for an older entry without them", () => {
  const s = saver();
  const snap = snapshotFor(s, '2026-11-01');
  assert.equal(snap.line[0][0], '2026-11-01');
  assert.equal(snap.line.at(-1)[0], '2026-11-30');
  s.settings.forecastLog = [{ ...snap, at: 1 }];
  const p = pastLine(s, '2026-12-06');
  assert.equal(p.key, '2026-11');
  assert.deepEqual(p.points[0], { date: '2026-11-01', value: snap.line[0][1] });
  s.settings.forecastLog = [{ month: '2026-11', from: '2026-11-01', end: 1, income: 0, spent: 0 }];
  assert.equal(pastLine(s, '2026-12-06'), null);
});

// ---------- the calendar ----------

test('day colours: under, near, over, none; days ahead with events', () => {
  const s = defaultState();
  s.tx.push(tx('2026-12-01', 'expense', 5000), tx('2026-12-02', 'expense', 10500), tx('2026-12-04', 'expense', 30000));
  s.recurring = [{ id: 'rent', type: 'expense', amount: 300000, currency: 'MDL', account: 'card', category: 'home', note: 'Rent', every: 'month', start: '2026-12-20' }];
  const c = dayColors(s, '2026-12', '2026-12-05', 10000);
  assert.deepEqual(['01', '02', '03', '04', '05', '20', '21'].map((d) => c[`2026-12-${d}`]), ['under', 'near', 'none', 'over', '', 'event', '']);
  assert.equal(Object.keys(c).length, 31);
});

test('no-spend words: none yet is not "0 no-spend days"', () => {
  const m = { key: '2026-12', counted: 4, noSpend: 0, prev: { counted: 4, count: 2, upTo: 4 } };
  assert.equal(noSpendWords(m, '2026-12-05'), 'Something spent every day so far · last month: 2 by the 4th');
  assert.equal(noSpendWords({ ...m, noSpend: 1 }, '2026-12-05'), '1 no-spend day · last month: 2 by the 4th');
  assert.equal(noSpendWords({ ...m, counted: 0 }, '2026-12-05'), 'No-spend days show once you log spending');
});

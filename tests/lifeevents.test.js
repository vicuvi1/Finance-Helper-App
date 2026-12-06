// Life events and "Can I afford it?" for the next 12 months (js/lifeevents.js).
// Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { futureLine } from '../js/future.js';
import * as L from '../js/lifeevents.js';
import { mergeStates, toCloud } from '../js/sync.js';
import { stampSettings, settingsBase } from '../js/settingstamp.js';

const TODAY = '2026-12-06';
let n = 0;
const tx = (date, type, amount, extra = {}) => ({ id: `t${++n}`, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });

// 10 000 on the card, then 20 000 in and 15 000 out a month: +5 000 a month, 25 000 now.
function state() {
  const s = defaultState();
  s.settings.accounts.find((a) => a.id === 'card').start = 1000000;
  for (const m of ['2026-09', '2026-10', '2026-11']) {
    s.tx.push(tx(`${m}-01`, 'income', 2000000));
    s.tx.push(tx(`${m}-10`, 'expense', 1500000));
  }
  return s;
}
// Month-end money at your pace with nothing added: the base line the checks below compare to.
const base = (s) => Object.fromEntries(futureLine(s, TODAY).points.map((p) => [p.key, p.value]));
const ev = (over) => L.cleanEvent({ id: `e${++n}`, kind: 'custom', on: true, from: '2027-01', monthly: 0, oneOff: 0, ...over }, TODAY);

test('an event is tidied: known kind, a name, whole bani, valid months', () => {
  const e = L.cleanEvent({ id: 'x', kind: 'nope', monthly: '-2000.4', oneOff: 50.6, from: 'soon' }, TODAY);
  assert.equal(e.kind, 'custom');
  assert.equal(e.name, 'Something else');
  assert.equal(e.monthly, -2000);
  assert.equal(e.oneOff, 51);
  assert.equal(e.from, '2027-01'); // next month
  assert.equal(e.oneOffMonth, '2027-01');
  assert.equal(e.on, true);
});

test('kind defaults: a car costs once and every month; a job loss starts from your income', () => {
  const car = L.kindDefaults('car', TODAY);
  assert.ok(car.oneOff > 0 && car.monthly < 0);
  assert.equal(car.from, '2027-01');
  assert.equal(L.kindDefaults('jobloss', TODAY, { income: 2012345 }).monthly, -2010000);
  assert.equal(L.kindDefaults('trip', TODAY).monthly, 0);
});

test('toScenario: one event is one plain scenario', () => {
  const sc = L.toScenario([ev({ from: '2027-03', monthly: -200000, oneOff: 500000, oneOffMonth: '2027-02', name: 'Move' })], TODAY);
  assert.equal(sc.spend, 200000);
  assert.equal(sc.income, 0);
  assert.equal(sc.from, 3);
  assert.deepEqual(sc.oneOff, [{ month: 2, amount: 500000, label: 'Move' }]);
  assert.equal(sc.exact, true);
});

test('toScenario: only events that are on; beyond 12 months and past ones are reported, not drawn', () => {
  const far = ev({ from: '2028-06', monthly: 100000, name: 'Far' });
  const past = ev({ oneOff: 100000, oneOffMonth: '2026-10', name: 'Gone' });
  const off = ev({ monthly: -900000, on: false });
  const sc = L.toScenario([far, past, off], TODAY);
  assert.equal(sc.income + sc.spend, 0);
  assert.deepEqual(sc.oneOff, []);
  assert.deepEqual(sc.later, [far.id]);
  assert.deepEqual(sc.past, [past.id]);
});

test('toScenario: changes starting in different months match adding each event on its own', () => {
  const s = state();
  const events = [
    ev({ from: '2027-02', monthly: 800000, name: 'Client' }),
    ev({ from: '2027-05', monthly: -300000, oneOff: 1500000, oneOffMonth: '2027-05', name: 'Car' }),
    ev({ from: '2027-01', oneOff: 1200000, oneOffMonth: '2027-07', name: 'Trip' }),
  ];
  const base = futureLine(s, TODAY);
  const sum = base.points.map((p) => p.value);
  for (const e of events) {
    const one = futureLine(s, TODAY, L.toScenario([e], TODAY));
    one.points.forEach((p, i) => { sum[i] += p.value - base.points[i].value; });
  }
  const sc = L.toScenario(events, TODAY);
  assert.equal(sc.exact, true);
  assert.deepEqual(futureLine(s, TODAY, sc).points.map((p) => p.value), sum);
});

test('toScenario: a one-off this month counts in month 1', () => {
  const sc = L.toScenario([ev({ oneOff: 300000, oneOffMonth: '2026-12' })], TODAY);
  assert.deepEqual(sc.oneOff.map((o) => o.month), [1]);
});

test('eventsEffect: in 12 months with and without the events', () => {
  const s = state();
  s.settings.lifeEvents = [ev({ from: '2027-01', monthly: -100000 }), ev({ oneOff: 600000, oneOffMonth: '2027-03', on: false })];
  const e = L.eventsEffect(s, TODAY);
  assert.equal(e.key, '2027-12');
  assert.equal(e.without, base(s)['2027-12']);
  assert.equal(e.diff, -1200000);
  assert.equal(e.on, 1);
});

test('add, change, switch off and remove keep updatedAt and settings.updatedAt', () => {
  const s = state();
  const e = L.addEvent(s, L.kindDefaults('trip', TODAY), { id: 'le-1', now: 100, today: TODAY });
  assert.equal(e.updatedAt, 100);
  assert.equal(s.settings.updatedAt, 100);
  L.updateEvent(s, 'le-1', { oneOff: 2000000, name: 'Italy' }, { now: 200, today: TODAY });
  assert.equal(L.lifeEvents(s)[0].oneOff, 2000000);
  assert.equal(L.lifeEvents(s)[0].name, 'Italy');
  L.toggleEvent(s, 'le-1', { now: 300, today: TODAY });
  assert.equal(L.lifeEvents(s)[0].on, false);
  assert.equal(L.lifeEvents(s)[0].updatedAt, 300);
  assert.ok(L.removeEvent(s, 'le-1', { now: 400 }));
  assert.equal(L.lifeEvents(s).length, 0);
  assert.equal(s.settings.updatedAt, 400);
});

test('sync: life events merge item by item across devices', () => {
  const a = state();
  const base = settingsBase(a);
  L.addEvent(a, { kind: 'raise', monthly: 300000 }, { id: 'le-a', now: 1000, today: TODAY });
  stampSettings(a, base, 1000);
  const b = state();
  const baseB = settingsBase(b);
  L.addEvent(b, { kind: 'trip', oneOff: 900000 }, { id: 'le-b', now: 2000, today: TODAY });
  stampSettings(b, baseB, 2000);
  const merged = mergeStates(a, toCloud(b, 'phone')).state;
  assert.deepEqual(L.lifeEvents(merged).map((e) => e.id).sort(), ['le-a', 'le-b']);
});

test('affordCheck: a purchase later in the year on a rising line', () => {
  const s = state();
  const r = L.affordCheck(s, TODAY, { amount: 2000000, month: '2027-03' });
  assert.equal(r.ok, true);
  assert.equal(r.month, '2027-03');
  assert.equal(r.lowestBefore.value, 2500000); // today
  // March minus 20 000 still stays above today's 25 000, so today remains the lowest point.
  assert.ok(base(s)['2027-03'] - 2000000 >= 2500000);
  assert.equal(r.lowestAfter.value, 2500000);
  assert.equal(r.belowZero, null);
  assert.equal(r.now, null);
  assert.match(r.text, /^Yes, you can buy it in March 2027/);
});

test('affordCheck: too much → under zero, and the best month is later', () => {
  const s = state();
  const r = L.affordCheck(s, TODAY, { amount: 4000000, month: '2027-01' });
  const b = base(s);
  assert.equal(r.ok, false);
  assert.equal(r.belowZero, '2027-01');
  assert.equal(r.lowestAfter.value, b['2027-01'] - 4000000);
  // The best month is the earliest whose month-end stays at or above today's 25 000 after paying 40 000.
  const best = Object.keys(b).find((k) => k > '2026-12' && b[k] - 4000000 >= 2500000);
  assert.equal(r.bestMonth.key, best);
  assert.equal(r.bestMonth.lowest, 2500000);
  assert.match(r.text, /^Not in January 2027: your money would go under zero in January 2027\. \w+ 2027 would work better\.$/);
});

test('affordCheck: best month is the earliest one that no longer lowers the lowest point', () => {
  const s = state();
  // 10 000: the earliest month whose end stays at or above today's 25 000 after paying it.
  const r = L.affordCheck(s, TODAY, { amount: 1000000, month: '2027-01' });
  const b = base(s);
  assert.equal(r.bestMonth.key, Object.keys(b).find((k) => k > '2026-12' && b[k] - 1000000 >= 2500000));
  assert.equal(r.bestMonth.lowest, 2500000);
});

test('affordCheck: your life events change the answer', () => {
  const s = state();
  const loss = ev({ kind: 'jobloss', from: '2027-01', monthly: -2000000 });
  assert.equal(L.affordCheck(s, TODAY, { amount: 1000000, month: '2027-02', events: [] }).ok, true);
  const r = L.affordCheck(s, TODAY, { amount: 1000000, month: '2027-02', events: [loss] });
  assert.equal(r.ok, false);
  // The plan goes under zero in February even without the purchase: the answer says so, not "because of it".
  assert.ok(r.alreadyBelow);
  assert.match(r.text, /^Your plan already goes under zero in \w+ 2027, even without this\./);
  // A smaller loss: fine on its own, under zero only with the purchase.
  const small = ev({ kind: 'jobloss', from: '2027-01', monthly: -600000 }); // −1 000 a month
  const r2 = L.affordCheck(s, TODAY, { amount: 2500000, month: '2027-02', events: [small] });
  assert.equal(r2.alreadyBelow, null);
  assert.ok(r2.belowZero && r2.belowZero >= '2027-02'); // the purchase is what takes it under
});

test('affordCheck: this month uses the month check from js/afford.js too', () => {
  const s = state();
  const r = L.affordCheck(s, TODAY, { amount: 50000 });
  assert.equal(r.month, '2026-12');
  assert.ok(r.now && r.now.verdict);
  assert.equal(r.lowestAfter.value, 2450000);
});

test('affordCheck: the main goal is reached later at its pace', () => {
  const s = state();
  s.goals = [{ id: 'g1', name: 'Car', emoji: '🚗', target: 10000000, account: 'card', createdAt: 1, updatedAt: 1 }];
  const r = L.affordCheck(s, TODAY, { amount: 1000000, month: '2027-02' });
  // The card grows 5 000 a month: 10 000 is 2 months, about 9 weeks.
  assert.equal(r.goalDelayWeeks, 9);
  assert.match(r.text, /Car would be reached about 2 months later\./);
});

test('affordCheck: nothing to say without an amount, far months, no records', () => {
  assert.equal(L.affordCheck(state(), TODAY, { amount: 0 }), null);
  const far = L.affordCheck(state(), TODAY, { amount: 100000, month: '2028-06' });
  assert.equal(far.far, true);
  assert.equal(far.ok, false);
  assert.match(far.text, /more than a year away/);
  const empty = L.affordCheck(defaultState(), TODAY, { amount: 100000, month: '2027-02' });
  assert.match(empty.text, /Log at least one full month/);
});

test('parseAfford: the command and plain words in English, Romanian and Russian', () => {
  const p = (q) => L.parseAfford(q, TODAY);
  assert.deepEqual(p('/afford 25000 march'), { amount: 2500000, month: '2027-03' });
  assert.deepEqual(p('/afford@MyBot 25000 march'), { amount: 2500000, month: '2027-03' });
  assert.deepEqual(p('can I afford 25000 in march?'), { amount: 2500000, month: '2027-03' });
  assert.deepEqual(p('Can I afford 25 000 in May 2027'), { amount: 2500000, month: '2027-05' });
  assert.deepEqual(p('/afford 1200+300 next month'), { amount: 150000, month: '2027-01' });
  assert.deepEqual(p('/afford 9000 2027-05'), { amount: 900000, month: '2027-05' });
  assert.deepEqual(p('/afford 500 december'), { amount: 50000, month: '2026-12' }); // this month counts
  assert.deepEqual(p('pot sa cumpar 3000 in martie'), { amount: 300000, month: '2027-03' });
  assert.deepEqual(p('îmi permit 3000 în mai'), { amount: 300000, month: '2027-05' });
  assert.deepEqual(p('могу позволить 5000 в марте'), { amount: 500000, month: '2027-03' });
  assert.deepEqual(p('can I afford 3000'), { amount: 300000, month: null });
  assert.deepEqual(p('/afford'), { amount: null, month: null });
  assert.equal(p('lunch 120'), null);
  assert.equal(p('march rent 2000'), null);
});

test('the bot reply: the question, the answer, the lowest point and the best month', async () => {
  const T = await import('../js/telegram.js');
  const s = state();
  const ask = T.parseAfford('/afford 40000 january', TODAY);
  const text = T.affordReply(s, TODAY, ask).replace(/<[^>]+>/g, '').replace(/[^\S\n]/g, ' ');
  assert.match(text, /^🛍️ 40 000 MDL in January 2027\?/);
  assert.match(text, /🔴 Not in January 2027: your money would go under zero in January 2027\./);
  assert.match(text, /Lowest point: 25 000 MDL → −[\d ]+ MDL \(Jan 2027\)/);
  assert.match(text, /Best month to buy: \w+ 2027/);
  assert.match(T.affordReply(s, TODAY, T.parseAfford('/afford', TODAY)), /Write it like/);
  assert.match(T.affordReply(s, TODAY, T.parseAfford('can I afford 5000 in march', TODAY)).replace(/[^\S\n]/g, ' '), /^🛍️ <b>5 000 MDL in March 2027\?<\/b>\n✅ Yes/);
});

test('affordCheck: going under zero at your pace alone is said as such (no life events to blame)', () => {
  const s = state();
  for (const m of ['2026-09', '2026-10', '2026-11']) s.tx.push(tx(`${m}-20`, 'expense', 1500000)); // now −10 000 a month
  const r = L.affordCheck(s, TODAY, { amount: 100000, month: '2027-06', events: [] });
  assert.equal(r.withEvents, false);
  assert.ok(r.alreadyBelow);
  assert.match(r.text, /^At your pace your money goes under zero in .* even without this, so not for now\.$/);
});

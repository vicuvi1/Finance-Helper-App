// The forecast's everyday spending by day: your week, the season, and what earlier
// forecasts got wrong (js/spendshape.js). Made-up numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { addDays, dowIndex, addMonths, daysInMonth } from '../js/dates.js';
import { rhythm, seasons, learned, spendShape } from '../js/spendshape.js';
import { timeline } from '../js/timeline.js';
import { dailySpend } from '../js/forecast.js';

const TODAY = '2026-11-15'; // a Sunday
let n = 0;
const spend = (date, amount, extra = {}) => ({ id: `s${++n}`, type: 'expense', amount, currency: 'MDL', rate: 1, base: amount, date, category: 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });
const fresh = () => { const s = defaultState(); s.settings.accounts.find((a) => a.id === 'card').start = 50000000; return s; };

// 90 days: 100 lei every day, 400 on Saturdays.
function weekly() {
  const s = fresh();
  for (let d = 0; d < 90; d++) { const date = addDays(TODAY, -d); s.tx.push(spend(date, dowIndex(date) === 5 ? 40000 : 10000)); }
  return s;
}

test('too little history: every day takes the same amount, exactly as before', () => {
  const s = fresh();
  for (let d = 0; d < 30; d++) s.tx.push(spend(addDays(TODAY, -d), 10000 + d * 100));
  const sh = spendShape(s, TODAY);
  assert.deepEqual(sh.used, { rhythm: false, season: false, learned: false });
  assert.equal(sh.perDay('2026-11-21'), sh.daily);
  assert.equal(sh.perDay('2027-01-05'), dailySpend(s, TODAY));
  assert.deepEqual(sh.notes, []);
});

test('your week: Saturdays cost more, the week still adds up to the same total', () => {
  const s = weekly();
  const r = rhythm(s, TODAY);
  assert.equal(r.ok, true);
  assert.ok(r.weekday[5] > 1.5, `Saturday ${r.weekday[5]}`);
  assert.ok(r.weekday[1] < 0.9);
  const sh = spendShape(s, TODAY);
  const week = Array.from({ length: 28 }, (_, i) => sh.perDay(addDays(TODAY, i + 1))).reduce((a, x) => a + x, 0);
  assert.ok(Math.abs(week - sh.daily * 28) / (sh.daily * 28) < 0.06, `${week} vs ${sh.daily * 28}`);
  assert.ok(sh.perDay('2026-11-21') > sh.perDay('2026-11-17') * 1.5); // a Saturday against a Tuesday
  assert.match(sh.notes.join(' '), /Saturdays are your dearest days/);
  // The one forecast follows it: the line drops more over a Saturday than over a Tuesday.
  const t = timeline(s, TODAY, { days: 14 });
  const drop = (date) => { const i = t.points.findIndex((p) => p.date === date); return t.points[i - 1].value - t.points[i].value; };
  assert.ok(drop('2026-11-21') > drop('2026-11-17') * 1.5);
  assert.equal(t.smart.used.rhythm, true);
});

test('one huge day does not become "that weekday costs triple"', () => {
  const s = fresh();
  for (let d = 0; d < 90; d++) s.tx.push(spend(addDays(TODAY, -d), 10000));
  s.tx.push(spend(addDays(TODAY, -9), 3000000)); // a 30 000 purchase on one Friday
  const r = rhythm(s, TODAY);
  assert.ok(Math.max(...r.weekday) < 1.4, `${r.weekday}`);
});

test('switched off in settings: flat again', () => {
  const s = weekly();
  s.settings.forecastSmart = false;
  const sh = spendShape(s, TODAY);
  assert.equal(sh.on, false);
  assert.equal(sh.perDay('2026-11-21'), sh.daily);
  const t = timeline(s, TODAY, { days: 10 });
  assert.equal(t.points[5].value - t.points[6].value, t.daily);
});

// Two years, 3 000 a month, December double.
function yearly() {
  const s = fresh();
  for (let m = 1; m <= 24; m++) {
    const k = addMonths('2026-11', -m);
    const per = Math.round((k.endsWith('-12') ? 600000 : 300000) / daysInMonth(k));
    for (let d = 1; d <= daysInMonth(k); d++) s.tx.push(spend(`${k}-${String(d).padStart(2, '0')}`, per));
  }
  for (let d = 1; d <= 15; d++) s.tx.push(spend(`2026-11-${String(d).padStart(2, '0')}`, 10000));
  return s;
}

test('seasons: December from the same months of earlier years, half of the swing', () => {
  const s = yearly();
  const se = seasons(s, TODAY);
  assert.equal(se.ok, true);
  assert.equal(se.years, 2);
  assert.ok(se.factor['12'] > 1.3 && se.factor['12'] <= 1.5, `${se.factor['12']}`);
  assert.ok(se.factor['06'] > 0.9 && se.factor['06'] < 1);
  const sh = spendShape(s, TODAY);
  assert.ok(sh.perDay('2026-12-09') > sh.perDay('2027-02-10') * 1.3);
  assert.match(sh.notes.join(' '), /From last year: December \+/);
  // Less than a year of records: no seasons.
  const short = fresh();
  for (let d = 0; d < 200; d++) short.tx.push(spend(addDays(TODAY, -d), 10000));
  assert.equal(seasons(short, TODAY).ok, false);
});

test('learned: three months spent over the forecast lift everyday spending, and size the range', () => {
  const s = fresh();
  for (let d = 0; d < 120; d++) s.tx.push(spend(addDays('2026-10-31', -d), 12000)); // 120 a day
  // Each month's forecast said 3 000 spent and an end 500 lei higher than it really was.
  s.settings.forecastLog = ['2026-08', '2026-09', '2026-10'].map((month) => ({ month, from: `${month}-01`, end: 0, income: 0, spent: 300000, at: 1 }));
  const le = learned(s, TODAY);
  assert.equal(le.months, 3);
  assert.ok(le.adjust > 1.05 && le.adjust <= 1.3, `${le.adjust}`); // 3 600–3 720 against 3 000: half of ~+22%
  assert.ok(le.monthErr > 0);
  const sh = spendShape(s, TODAY);
  assert.equal(sh.used.learned, true);
  assert.match(sh.notes.join(' '), /you spent more than the forecast said/);
  const flat = { ...s, settings: { ...s.settings, forecastSmart: false } };
  assert.ok(timeline(s, TODAY, { days: 30 }).end < timeline(flat, TODAY, { days: 30 }).end);
  // The range is at least as wide as the months really missed.
  const t = timeline(s, TODAY, { days: 30 });
  assert.ok(t.points[30].value - t.points[30].low >= Math.round(le.monthErr * 0.99));
  // Two months are not enough; a forecast made late in its month doesn't count.
  s.settings.forecastLog[0].from = '2026-08-20';
  assert.equal(learned(s, TODAY).adjust, 1);
  // A forecast made with the correction already on is judged against the plain one.
  s.settings.forecastLog[0].from = '2026-08-01';
  const before = learned(s, TODAY).adjust;
  s.settings.forecastLog.forEach((x) => { x.spent = Math.round(x.spent * before); x.adj = before; });
  assert.equal(learned(s, TODAY).adjust, before);
});

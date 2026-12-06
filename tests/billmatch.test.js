// Bills logged any way, linked to their monthly rule (js/billmatch.js), money moved between
// your own accounts logged as two records (js/movepairs.js), and the To check items for both
// plus price rises (js/linkcheck.js). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { billMatches, autoLink, linkBill, declineBill, billQuestion, notesAlike } from '../js/billmatch.js';
import { dueItems, upcomingItems, paidIds } from '../js/recurring.js';
import { safeToSpend } from '../js/safespend.js';
import { timeline } from '../js/timeline.js';
import { movePairs, makeTransfer, keepApart } from '../js/movepairs.js';
import { linkItems, applyLinkAction } from '../js/linkcheck.js';
import { inboxItems, inboxCounts, applyAction } from '../js/inbox.js';
import { priceRises } from '../js/smartwarn.js';
import { monthCalendar } from '../js/moneycal.js';

const TODAY = '2026-12-06';
let n = 0;
const tx = (o) => ({ id: `t${++n}`, createdAt: n, updatedAt: n, type: 'expense', amount: 500000, currency: 'MDL', rate: 1, base: o.amount ?? 500000, date: TODAY, account: 'card', category: 'home', note: '', ...o });
const rent = (o = {}) => ({ id: 'rent', createdAt: 1, updatedAt: 1, type: 'expense', amount: 500000, currency: 'MDL', account: 'card', category: 'home', note: 'Made-up Rent', every: 'month', start: '2026-10-05', lastDone: '2026-11-05', auto: false, paused: false, ...o });

function fresh() {
  const s = defaultState();
  s.tx = [];
  s.meta = {};
  s.settings.checkupLast = Object.fromEntries(s.settings.accounts.map((a) => [a.id, TODAY]));
  if (!s.settings.categories.some((c) => c.id === 'home')) s.settings.categories.push({ id: 'home', type: 'expense', name: 'Home & bills' });
  return s;
}

test('notes alike: a shared word or one inside the other', () => {
  assert.ok(notesAlike('Rent December', 'made-up rent'));
  assert.ok(notesAlike('CHIRIE', 'chirie apartament'));
  assert.ok(!notesAlike('Groceries', 'Rent'));
  assert.ok(!notesAlike('', 'Rent'));
  assert.ok(!notesAlike('Made-up TV', 'Made-up Rent')); // words every line has don't count
});

test('a rent typed by hand is a sure match: linked, the date counts as paid, never twice', () => {
  const s = fresh();
  s.recurring = [rent()];
  s.tx.push(tx({ id: 'mine', date: '2026-12-04', note: 'rent' }));
  const m = billMatches(s, TODAY);
  assert.equal(m.length, 1);
  assert.equal(m[0].date, '2026-12-05');
  assert.equal(m[0].sure, true);
  assert.equal(billQuestion(m[0]), 'Is this your Made-up Rent for December?');
  // Before linking: the rent is still ahead, so Safe to spend and the forecast hold it back again.
  const before = safeToSpend(s, TODAY);
  assert.equal(before.bills.length, 1);
  const tlBefore = timeline(s, TODAY, { days: 10 }).events.filter((e) => e.kind === 'recurring').length;
  assert.equal(tlBefore, 1);
  const linked = autoLink(s, TODAY, 99);
  assert.equal(linked.length, 1);
  const t = s.tx.find((x) => x.id === 'mine');
  assert.equal(t.recurring, 'rent');
  assert.equal(t.recurDate, '2026-12-05');
  assert.equal(t.updatedAt, 99);
  assert.equal(s.recurring[0].lastDone, '2026-12-05');
  assert.ok(paidIds(s).has('rec-rent-2026-12-05'));
  assert.equal(safeToSpend(s, TODAY).bills.length, 0);
  assert.equal(timeline(s, TODAY, { days: 10 }).events.filter((e) => e.kind === 'recurring').length, 0);
  assert.equal(billMatches(s, TODAY).length, 0); // nothing left to ask
  const cal = monthCalendar(s, TODAY, '2026-12');
  assert.equal(cal.bills.list.find((b) => b.rule.id === 'rent')?.status, 'paid');
});

test('logged early for a date ahead: upcoming leaves it out even without lastDone', () => {
  const s = fresh();
  s.recurring = [rent({ lastDone: '2026-12-05' })];
  s.tx.push(tx({ id: 'early', date: '2027-01-03', note: 'Rent January' }));
  assert.equal(upcomingItems(s, '2027-01-03', 10).length, 1);
  linkBill(s, 'early', 'rent', '2027-01-05', 5);
  assert.equal(upcomingItems(s, '2027-01-03', 10).length, 0);
});

test('an open earlier date stays due when a later one is linked', () => {
  const s = fresh();
  s.recurring = [rent({ lastDone: '2026-10-05' })]; // November not paid
  s.tx.push(tx({ id: 'dec', date: '2026-12-05', note: 'Rent' }));
  linkBill(s, 'dec', 'rent', '2026-12-05', 5);
  assert.equal(s.recurring[0].lastDone, '2026-10-05');
  assert.deepEqual(dueItems(s, TODAY).map((x) => x.date), ['2026-11-05']);
});

test('not sure (another amount, the phone account, or two records) → asked in To check', () => {
  const s = fresh();
  s.settings.capture = { account: 'wallet' };
  s.recurring = [rent({ id: 'gas', note: 'Made-up Gas', amount: 40000, category: 'home', lastDone: '2026-11-20', start: '2026-10-20' })];
  s.tx.push(tx({ id: 'g1', date: '2026-12-04', amount: 42000, base: 42000, note: 'gas bill' })); // within 10%, not before the date window
  const m = billMatches(s, '2026-12-22');
  assert.equal(m.length, 0); // 4 Dec is not within 5 days of 20 Dec
  s.tx[0].date = '2026-12-18';
  const m2 = billMatches(s, '2026-12-22');
  assert.equal(m2.length, 1);
  assert.equal(m2[0].sure, false);
  // From the phone's fallback account, the exact amount: still a question.
  s.tx.push(tx({ id: 'g2', date: '2026-12-19', amount: 40000, base: 40000, account: 'wallet', note: 'gas' }));
  const items = linkItems(s, '2026-12-22');
  assert.equal(items.filter((x) => x.kind === 'bill').length, 1); // one date, one question
  assert.match(items[0].title, /Is this your Made-up Gas for December\?/);
  // A different account that isn't the fallback: never.
  s.tx.push(tx({ id: 'g3', date: '2026-12-19', amount: 40000, base: 40000, account: 'safe', note: 'gas' }));
  assert.ok(!billMatches(s, '2026-12-22').some((x) => x.tx.id === 'g3'));
});

test('a similar amount alone, with nothing alike, is not offered; "No" is remembered', () => {
  const s = fresh();
  s.recurring = [rent()];
  s.tx.push(tx({ id: 'x', date: '2026-12-05', amount: 480000, base: 480000, category: 'food', note: 'Made-up TV' }));
  assert.equal(billMatches(s, TODAY).length, 0);
  s.tx[0].category = 'home';
  assert.equal(billMatches(s, TODAY).length, 1);
  declineBill(s, 'x', 'rent', 7);
  assert.deepEqual(s.tx[0].billNo, ['rent']);
  assert.equal(billMatches(s, TODAY).length, 0);
});

test('records made by the rule, transfers and corrections are never matched', () => {
  const s = fresh();
  s.recurring = [rent()];
  s.tx.push(tx({ id: 'rec-rent-2026-12-05', date: '2026-12-05', recurring: 'rent', note: 'Made-up Rent' }));
  s.tx.push(tx({ id: 'adj', date: '2026-12-05', note: 'rent', checkup: true }));
  assert.equal(billMatches(s, TODAY).length, 0);
});

test('To check: Yes links, No stops asking; both are inbox actions', () => {
  const s = fresh();
  s.recurring = [rent()];
  s.tx.push(tx({ id: 'b1', date: '2026-12-03', amount: 520000, base: 520000, note: 'Rent' }));
  const items = inboxItems(s, TODAY).filter((x) => x.group === 'links');
  assert.equal(items.length, 1);
  assert.equal(inboxCounts(items).links, 1);
  assert.deepEqual(items[0].actions.map((a) => a.id), ['link', 'nolink']);
  const r = applyAction(s, items[0], 'link', { today: TODAY, now: 9 });
  assert.ok(r.ok);
  assert.equal(s.tx[0].recurring, 'rent');
  assert.equal(inboxItems(s, TODAY).filter((x) => x.group === 'links').length, 0);
});

test('money moved between own accounts logged as two records → one transfer', () => {
  const s = fresh();
  s.tx.push(tx({ id: 'o', date: '2026-12-02', amount: 200000, base: 200000, account: 'card', category: 'other', note: 'to safe' }));
  s.tx.push(tx({ id: 'i', type: 'income', date: '2026-12-03', amount: 200000, base: 200000, account: 'safe', category: 'other-in', note: 'from card' }));
  s.tx.push(tx({ id: 'z', type: 'income', date: '2026-12-03', amount: 200000, base: 200000, account: 'card', category: 'other-in' })); // same account: no
  const p = movePairs(s, TODAY);
  assert.equal(p.length, 1);
  assert.equal(p[0].out.id, 'o');
  assert.equal(p[0].in.id, 'i');
  const item = linkItems(s, TODAY).find((x) => x.kind === 'move');
  assert.match(item.detail, /Card → Safe/);
  const r = applyLinkAction(s, item, 'merge', { now: 50, id: 'tr' });
  assert.ok(r.ok);
  assert.equal(r.removed.length, 2);
  const t = s.tx.find((x) => x.id === 'tr');
  assert.deepEqual([t.type, t.from, t.to, t.amount, t.date, t.note], ['transfer', 'card', 'safe', 200000, '2026-12-02', 'to safe · from card']);
  assert.ok(s.deleted.o && s.deleted.i);
  assert.equal(movePairs(s, TODAY).length, 0);
});

test('a move in two currencies pairs by the MDL value; too far apart or "No" does not', () => {
  const s = fresh();
  s.settings.accounts.push({ id: 'usd', name: 'Dollars', kind: 'card', currency: 'USD' });
  s.tx.push(tx({ id: 'o', date: '2026-12-02', amount: 180000, base: 180000, account: 'card', note: 'buy dollars' }));
  s.tx.push(tx({ id: 'i', type: 'income', date: '2026-12-02', amount: 10000, currency: 'USD', rate: 17.9, base: 179000, account: 'usd' }));
  assert.equal(movePairs(s, TODAY).length, 1);
  const r = makeTransfer(s, 'o', 'i', { id: 'tr', now: 3 });
  assert.equal(r.tx.toAmount, 10000);
  const s2 = fresh();
  s2.tx.push(tx({ id: 'o', date: '2026-12-01', amount: 200000, base: 200000 }));
  s2.tx.push(tx({ id: 'i', type: 'income', date: '2026-12-04', amount: 200000, base: 200000, account: 'safe' }));
  assert.equal(movePairs(s2, TODAY).length, 0); // 3 days apart
  s2.tx[1].date = '2026-12-02';
  assert.equal(movePairs(s2, TODAY).length, 1);
  keepApart(s2, 'o', 'i', 4);
  assert.equal(movePairs(s2, TODAY).length, 0);
  assert.equal(s2.tx[0].updatedAt, 4);
});

test('a price rise offers to update the monthly payment; Keep hides that rise', () => {
  const s = fresh();
  s.recurring = [rent({ id: 'tv', note: 'Made-up Stream', amount: 15000, start: '2026-10-05', lastDone: '2026-11-05' })];
  s.tx.push(tx({ id: 'p1', date: '2026-10-05', amount: 15000, recurring: 'tv' }), tx({ id: 'p2', date: '2026-11-05', amount: 19900, recurring: 'tv' }));
  const item = linkItems(s, TODAY).find((x) => x.kind === 'rise');
  assert.ok(item);
  assert.match(item.actions[0].label, /^Update to 199\sMDL$/);
  assert.ok(applyLinkAction(s, item, 'update', { now: 70 }).ok);
  assert.equal(s.recurring[0].amount, 19900);
  assert.equal(s.recurring[0].updatedAt, 70);
  assert.equal(linkItems(s, TODAY).filter((x) => x.kind === 'rise').length, 0);
  assert.equal(priceRises(s, TODAY)[0].stale, false); // still a "went up" note on Home, no update to offer
  // Keep: the rule stays, that rise is not shown again.
  s.recurring[0].amount = 15000;
  const again = linkItems(s, TODAY).find((x) => x.kind === 'rise');
  assert.ok(applyLinkAction(s, again, 'keep', { now: 71 }).ok);
  assert.equal(priceRises(s, TODAY).length, 0);
  assert.equal(s.recurring[0].amount, 15000);
});

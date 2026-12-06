// The "To check" inbox (js/inbox.js): made-up records only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { addRecon } from '../js/reconcile.js';
import {
  inboxItems, inboxCounts, applyAction, approveArrived, arrivedRecords, balancesDue, lastChecked,
  parkStatement, pendingRows, rowKeys, rowMatch, weekOf, sourceOf, minutesFor,
} from '../js/inbox.js';

const TODAY = '2026-12-06';
let n = 0;
const tx = (o) => ({ id: `t${++n}`, createdAt: n, updatedAt: n, type: 'expense', amount: 5000 + n, currency: 'MDL', rate: 1, date: TODAY, account: 'card', category: 'other', note: '', ...o });

function fresh() {
  const s = defaultState();
  s.tx = [];
  s.meta = {};
  // Every account compared today: only what a test adds shows.
  s.settings.checkupLast = Object.fromEntries(s.settings.accounts.map((a) => [a.id, TODAY]));
  return s;
}

test('records that came in by themselves wait, newest first, with where they came from', () => {
  const s = fresh();
  s.tx.push(
    tx({ id: 'ph-1', date: '2026-12-04', note: 'Made-up Cafe', source: 'phone', review: true }),
    tx({ id: 'tg-7', date: '2026-12-05', note: 'Made-up Kiosk', source: 'telegram', catBy: 'auto' }),
    tx({ id: 'qa-abc', date: '2026-12-06', note: 'Made-up Bakery', catBy: 'auto' }),
    tx({ id: 'tg-8', date: '2026-10-01', catBy: 'auto' }), // a guess older than 30 days: not asked any more
    tx({ id: 'mine', catBy: 'auto' }), // typed by you in the app: not here
  );
  const items = inboxItems(s, TODAY);
  assert.deepEqual(items.map((x) => x.txId), ['qa-abc', 'tg-7', 'ph-1']);
  assert.equal(sourceOf(s.tx[0]), 'Phone');
  assert.equal(sourceOf(s.tx[1]), 'Telegram');
  assert.equal(sourceOf(s.tx[2]), 'Quick tile');
  assert.match(items[0].detail, /Quick tile · .*\(a guess\)/);
  assert.ok(items[0].amount < 0);
  assert.deepEqual(items[0].actions.map((a) => a.id), ['ok', 'edit', 'delete']);
});

test('"Looks right" keeps your pick, clears the mark and learns; delete leaves a tombstone', () => {
  const s = fresh();
  const cat = s.settings.categories.find((c) => (c.type || 'expense') === 'expense' && c.id !== 'other').id;
  s.tx.push(tx({ id: 'ph-1', review: true, catBy: 'auto', sub: 'x' }), tx({ id: 'ph-2', review: true }));
  const items = inboxItems(s, TODAY);
  const a = items.find((x) => x.txId === 'ph-1');
  const b = items.find((x) => x.txId === 'ph-2');
  const r = applyAction(s, a, 'ok', { today: TODAY, now: 99, patch: { category: cat } });
  assert.ok(r.ok);
  const t = s.tx.find((x) => x.id === a.txId);
  assert.equal(t.category, cat);
  assert.equal(t.sub, undefined);
  assert.equal(t.review, undefined);
  assert.equal(t.catBy, 'you');
  assert.equal(t.updatedAt, 99);
  assert.ok(applyAction(s, b, 'delete', { today: TODAY, now: 100 }).ok);
  assert.equal(s.deleted[b.txId], 100);
  assert.equal(inboxItems(s, TODAY).length, 0);
});

test('"Mark all as right" checks every waiting record at once', () => {
  const s = fresh();
  s.tx.push(tx({ id: 'ph-1', review: true }), tx({ id: 'qa-1', catBy: 'auto' }), tx({ id: 'ph-2', review: true }));
  assert.equal(approveArrived(s, TODAY, 5), 3);
  assert.equal(arrivedRecords(s, TODAY).length, 0);
});

test('statement rows wait until added, matched or skipped; Undo of the record brings the row back', () => {
  const s = fresh();
  s.tx.push(tx({ id: 'typed', date: '2026-12-02', amount: 24550, note: 'Made-up market' }));
  const rows = [
    { account: 'card', date: '2026-12-03', type: 'expense', amount: 24550, currency: 'MDL', rate: 1, base: 24550, note: 'MADE-UP MARKET SRL', category: 'other', catBy: 'auto' },
    { account: 'card', date: '2026-12-01', type: 'expense', amount: 1200, currency: 'MDL', rate: 1, base: 1200, note: 'Made-up bus', category: 'other' },
    { account: 'card', date: '2026-11-30', type: 'income', amount: 100000, currency: 'MDL', rate: 1, base: 100000, note: 'Made-up client', category: 'other-in' },
  ];
  assert.equal(parkStatement(s, rows, { file: 'made-up.pdf', now: 1 }), 3);
  assert.equal(parkStatement(s, rows, { now: 2 }), 0, 'the same statement again adds nothing');
  let items = inboxItems(s, TODAY).filter((x) => x.kind === 'statement');
  assert.equal(items.length, 3);
  const market = items.find((x) => x.amount === -24550);
  assert.equal(market.match.id, 'typed');
  assert.deepEqual(market.actions.map((a) => a.id), ['add', 'same', 'skip']);
  assert.ok(applyAction(s, market, 'same', { today: TODAY, now: 3 }).ok);
  assert.equal(s.tx.find((t) => t.id === 'typed').stmt, market.key);
  assert.equal(s.tx.find((t) => t.id === 'typed').bankOk, TODAY);

  const bus = items.find((x) => x.amount === -1200);
  assert.equal(bus.match, null);
  const r = applyAction(s, bus, 'add', { today: TODAY, now: 4, id: 'new1' });
  assert.equal(r.tx.source, 'bank');
  assert.equal(r.tx.stmt, bus.key);
  assert.equal(r.tx.amount, 1200);

  const pay = items.find((x) => x.amount === 100000);
  const sk = applyAction(s, pay, 'skip', { today: TODAY });
  assert.ok(sk.ok && sk.deviceOnly);
  assert.equal(pendingRows(s).length, 0);

  // Undo of "Add" takes the record out again: the row is back.
  s.tx = s.tx.filter((t) => t.id !== 'new1');
  items = inboxItems(s, TODAY).filter((x) => x.kind === 'statement');
  assert.deepEqual(items.map((x) => x.key), [bus.key]);
  // Parking again drops the rows that are done.
  parkStatement(s, [], { now: 5 });
  assert.equal(s.meta.stmtRows.length, 1);
});

test('row keys are stable and tell identical lines apart', () => {
  const r = { account: 'card', date: '2026-12-01', type: 'expense', amount: 500, note: 'Made-up coffee' };
  const k = rowKeys([r, r, { ...r, amount: 600 }]);
  assert.equal(new Set(k).size, 3);
  assert.deepEqual(rowKeys([r, r]), k.slice(0, 2));
});

test('a row matches the nearest record of the same amount, never one linked to another row', () => {
  const s = fresh();
  s.tx.push(tx({ id: 'far', date: '2026-11-20', amount: 700 }), tx({ id: 'near', date: '2026-12-01', amount: 700 }), tx({ id: 'linked', date: '2026-12-02', amount: 700, stmt: 'st-x' }));
  assert.equal(rowMatch(s, { type: 'expense', amount: 700, date: '2026-12-02', account: 'card' }).id, 'near');
  assert.equal(rowMatch(s, { type: 'expense', amount: 700, date: '2026-12-02', account: 'card' }, new Set(['near'])), null);
});

test('possible duplicates of the last 60 days: keep both or merge', () => {
  const s = fresh();
  s.tx.push(tx({ id: 'd1', date: '2026-12-01', note: 'Made-up gym', amount: 30000 }), tx({ id: 'd2', date: '2026-12-02', note: 'Made-up gym', amount: 30000 }),
    tx({ id: 'o1', date: '2026-08-01', note: 'Old', amount: 999 }), tx({ id: 'o2', date: '2026-08-01', note: 'Old', amount: 999 }));
  const dupes = inboxItems(s, TODAY).filter((x) => x.kind === 'duplicate');
  assert.equal(dupes.length, 1);
  assert.deepEqual(dupes[0].ids.sort(), ['d1', 'd2']);
  const copy = structuredClone(s);
  assert.ok(applyAction(s, dupes[0], 'keep', { today: TODAY, now: 7 }).ok);
  assert.equal(inboxItems(s, TODAY).filter((x) => x.kind === 'duplicate').length, 0);
  const r = applyAction(copy, dupes[0], 'merge', { today: TODAY, now: 7 });
  assert.equal(r.removed.length, 1);
  assert.equal(r.text, 'One copy removed');
  assert.equal(copy.tx.filter((t) => t.id === 'd1' || t.id === 'd2').length, 1);
});

test('balances not compared for 7+ days; "Matches" saves the day; a reconcile point counts too', () => {
  const s = fresh();
  s.settings.checkupLast = {};
  s.tx.push(tx({ account: 'card', date: '2026-11-01', amount: 5000 }), tx({ account: 'wallet', date: '2026-12-05' }));
  const due = balancesDue(s, TODAY);
  assert.deepEqual(due.map((d) => d.account.id), ['card'], 'a new account is not nagged on day one');
  addRecon(s, { account: 'card', date: '2026-12-01', real: -5000 });
  assert.equal(lastChecked(s, 'card'), '2026-12-01');
  assert.equal(balancesDue(s, TODAY).length, 0, '5 days ago is fine');
  const later = '2026-12-08';
  const [item] = inboxItems(s, later).filter((x) => x.kind === 'balance');
  assert.equal(item.accountId, 'card');
  assert.match(item.detail, /7 days ago/);
  assert.equal(item.amount, -5000);
  assert.ok(applyAction(s, item, 'matches', { today: later }).ok);
  assert.equal(s.settings.checkupLast.card, later);
  assert.equal(balancesDue(s, later).length, 0);
});

test('groups in order, counts, minutes, the weekly key and a locked state', () => {
  const s = fresh();
  s.settings.checkupLast = {};
  s.tx.push(tx({ id: 'ph-1', review: true, date: '2026-11-01' }));
  const items = inboxItems(s, TODAY);
  assert.deepEqual(items.map((x) => x.group), ['records', 'balances']);
  assert.deepEqual(inboxCounts(items), { records: 1, statement: 0, duplicates: 0, data: 0, unusual: 0, links: 0, balances: 1, total: 2 });
  assert.equal(minutesFor(items), 1);
  assert.equal(weekOf('2026-12-06'), '2026-11-30'); // a Sunday belongs to the week from Monday
  assert.equal(weekOf('2026-12-07'), '2026-12-07');
  assert.deepEqual(inboxItems({ _sealed: true }, TODAY), []);
});

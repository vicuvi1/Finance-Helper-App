// Reliable records: the one duplicate rule, conversions when a record changes account or comes
// from a statement in another currency, statement matching, and rates of a past day.
// Made-up records only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, accountBalances } from '../js/model.js';
import { samePayment, findDuplicates, likelyDuplicate, dupeContext, isCaptured } from '../js/dupes.js';
import { duplicates } from '../js/smartwarn.js';
import { likelyDuplicates } from '../js/reconcile.js';
import { rateOnDay } from '../js/fx.js';
import { repriceRows } from '../js/reprice.js';
import { inboxItems, applyAction, arrivedRecords, rowMatch, parkStatement } from '../js/inbox.js';
import { parseStatement } from '../js/bank.js';
import { paymentRecord, twinOf } from '../js/phonepay.js';
import { moveToAccount, applyBulk } from '../js/bulk.js';

const TODAY = '2026-12-06';
let n = 0;
const tx = (o) => ({ id: `t${++n}`, createdAt: n, updatedAt: n, type: 'expense', amount: 12000, currency: 'MDL', rate: 1, base: 12000, date: '2026-12-04', account: 'card', category: 'food', note: 'Made-up Market', ...o });

// 1 USD = 17.5 MDL = 0.875 EUR → 1 EUR = 20 MDL.
const RATES = { usd: { MDL: 17.5, EUR: 0.875 }, fetchedAt: Date.parse('2026-12-06T08:00:00Z'), sources: { fiat: { date: '2026-12-06' } } };

function fresh() {
  const s = defaultState();
  s.tx = [];
  s.meta = {};
  s.rates = structuredClone(RATES);
  s.settings.accounts.push({ id: 'eur', name: 'Made-up Euro card', currency: 'EUR', kind: 'card', start: 0 });
  s.settings.checkupLast = Object.fromEntries(s.settings.accounts.map((a) => [a.id, TODAY]));
  return s;
}

// ---------- The one duplicate rule ----------

test('one rule: same account, same amount, a day apart, similar note', () => {
  const a = tx({ id: 'a' });
  assert.equal(samePayment(a, tx({ id: 'b', date: '2026-12-05', note: 'made-up market' })), true);
  assert.equal(samePayment(a, tx({ id: 'b', amount: 12100 })), false, 'another amount');
  assert.equal(samePayment(a, tx({ id: 'b', date: '2026-12-06' })), false, 'two days apart');
  assert.equal(samePayment(a, tx({ id: 'b', account: 'wallet' })), false, 'another account (not the capture card)');
  assert.equal(samePayment(a, tx({ id: 'b', account: 'wallet' }), { anyAccount: true }), true, 'on Add any account is asked about');
  assert.equal(samePayment(a, tx({ id: 'b', note: 'Taxi home' })), false);
});

test('one rule: never "Keep both" records, split parts, corrections or one repeating rule twice', () => {
  const a = tx({ id: 'a' });
  for (const extra of [{ notDupe: true }, { splitOf: 'r1' }, { reconcile: 'rc1' }, { checkup: true }, { adjustment: true }]) {
    assert.equal(samePayment(a, tx({ id: 'b', ...extra })), false, JSON.stringify(extra));
  }
  assert.equal(samePayment(tx({ id: 'x', recurring: 'r' }), tx({ id: 'y', recurring: 'r' })), false);
  assert.equal(samePayment(tx({ id: 'x', type: 'transfer' }), tx({ id: 'y', type: 'transfer' })), false);
});

test('one rule: a phone record on the capture card pairs with the same payment on the real card', () => {
  const s = fresh();
  s.settings.capture = { account: 'wallet' };
  const opts = dupeContext(s);
  const phone = tx({ id: 'ph-1', account: 'wallet', source: 'phone', amount: 12000, date: '2026-12-02', note: 'Made-up Market' });
  const card = tx({ id: 'c1', account: 'card', amount: 12050, date: '2026-12-04', note: 'MADE-UP MARKET SRL' });
  assert.ok(isCaptured(phone));
  assert.equal(samePayment(phone, card, opts), true, 'within 1%, 2 days later');
  assert.equal(samePayment(phone, { ...card, amount: 13000 }, opts), false, 'too different');
  assert.equal(samePayment(phone, { ...card, date: '2026-12-06' }, opts), false, 'over 3 days');
  assert.equal(samePayment({ ...phone, account: 'safe' }, card, opts), false, 'not on the capture card');
  assert.equal(samePayment(phone, card), false, 'no capture card set');
  // Another currency on the real card: compared by value in the main currency (within 2%).
  const eur = tx({ id: 'e1', account: 'eur', currency: 'EUR', amount: 600, rate: 20, base: 12000, date: '2026-12-03' });
  assert.equal(samePayment(phone, eur, opts), true);
  s.tx.push(phone, card);
  const g = findDuplicates(s);
  assert.equal(g.length, 1);
  assert.equal(g[0].keep, 'c1', 'the real card record is kept');
  assert.equal(likelyDuplicate(s, { type: 'expense', amount: 12000, currency: 'MDL', date: '2026-12-02', note: 'made-up market', account: 'card' })?.id, 'ph-1');
});

test('bug 1: Home\'s "logged twice?" honours Keep both, split parts and corrections', () => {
  const s = fresh();
  const a = tx({ id: 'a', date: '2026-12-05' });
  const b = tx({ id: 'b', date: '2026-12-05' });
  s.tx.push(a, b);
  assert.equal(duplicates(s, TODAY).length, 1);
  b.notDupe = true; // To check → Keep both (dupes.js markNotDuplicate)
  assert.equal(duplicates(s, TODAY).length, 0);
  delete b.notDupe;
  a.splitOf = 'r'; b.splitOf = 'r';
  assert.equal(duplicates(s, TODAY).length, 0);
  delete a.splitOf; delete b.splitOf;
  b.reconcile = 'rc-1';
  assert.equal(duplicates(s, TODAY).length, 0);
});

test('reconciliation causes use the same rule (Keep both is never a cause)', () => {
  const a = tx({ id: 'a' });
  const b = tx({ id: 'b' });
  assert.equal(likelyDuplicates([a, b], 'card').length, 1);
  b.notDupe = true;
  assert.equal(likelyDuplicates([a, b], 'card').length, 0);
});

test('capture: a phone payment already logged on the card in the last 3 days is kept and flagged', () => {
  const s = fresh();
  s.settings.capture = { account: 'wallet' };
  s.tx.push(tx({ id: 'mine', account: 'card', amount: 12000, date: '2026-12-04', note: 'Made-up Market', createdAt: 1 }));
  const r = paymentRecord(s, { text: 'Plata 120,00 MDL la MADE-UP MARKET, card *0000' }, { now: Date.parse('2026-12-05T10:00:00Z'), today: '2026-12-05' });
  assert.equal(r.ok, true, 'never dropped');
  assert.equal(r.tx.account, 'wallet');
  assert.equal(r.tx.maybeDupe, 'mine');
  assert.equal(twinOf(s, { ...r.tx, date: '2026-12-09' }), null, 'more than 3 days apart');
  // To check asks: "Both happened" keeps it for good, or delete this one.
  s.tx.push(r.tx);
  const item = inboxItems(s, '2026-12-05').find((x) => x.txId === r.tx.id);
  assert.equal(item.twin.id, 'mine');
  assert.deepEqual(item.actions.map((a) => a.id), ['ok', 'delete', 'edit']);
  applyAction(s, item, 'ok', { today: '2026-12-05' });
  const t = s.tx.find((x) => x.id === r.tx.id);
  assert.equal(t.notDupe, true);
  assert.equal(t.maybeDupe, undefined);
});

// ---------- Conversions ----------

test('bug 2: "Looks right" on another card in another currency converts the record', () => {
  const s = fresh();
  s.tx.push(tx({ id: 'ph-9', source: 'phone', review: true, amount: 20000, base: 20000 }));
  const item = inboxItems(s, TODAY).find((x) => x.txId === 'ph-9');
  const before = accountBalances(s).eur;
  const r = applyAction(s, item, 'ok', { today: TODAY, patch: { account: 'eur' } });
  assert.equal(r.ok, true);
  const t = s.tx.find((x) => x.id === 'ph-9');
  assert.deepEqual([t.account, t.currency, t.amount, t.base], ['eur', 'EUR', 1000, 20000]);
  assert.deepEqual(t.orig, { amount: 20000, currency: 'MDL', rate: 0.05 });
  assert.equal(accountBalances(s).eur, before - 1000, 'the EUR card loses 10 EUR, not 200');
  // Back to a lei card: exactly what was typed.
  assert.equal(moveToAccount(s, t, 'card', { rateFor: () => 1 }), true);
  assert.deepEqual([t.account, t.currency, t.amount, t.base, t.orig], ['card', 'MDL', 20000, 20000, undefined]);
  // No rate known: nothing changes.
  const u = tx({ id: 'u' });
  assert.equal(moveToAccount(s, u, 'eur', { rateFor: () => null }), false);
  assert.equal(u.account, 'card');
});

test('bulk "move to account" converts the same way', () => {
  const s = fresh();
  s.tx.push(tx({ id: 'b1', amount: 4000, base: 4000 }));
  assert.deepEqual(applyBulk(s, ['b1'], 'account', 'eur', { rateFor: () => 20 }), { changed: 1, skipped: 0 });
  assert.deepEqual([s.tx[0].currency, s.tx[0].amount, s.tx[0].base, s.tx[0].rate], ['EUR', 200, 4000, 20]);
});

test('bug 3: a EUR row on a lei card is converted at that day\'s rate, the EUR amount kept', () => {
  const s = fresh();
  s.rates.history = { '2026-12-01': { MDL: 18, EUR: 0.9 } }; // that day 1 EUR = 20 MDL
  const rows = [['Data', 'Suma', 'Valuta', 'Descriere'], ['01.12.2026', '-10,00', 'EUR', 'Made-up Shop online'], ['02.12.2026', '-50,00', 'MDL', 'Made-up Kiosk']];
  const res = parseStatement(rows, { headerRow: 0, map: { date: 0, amount: 1, currency: 2, desc: 3 } }, s, { account: 'card' });
  const [eur, mdl] = res.tx;
  assert.deepEqual([eur.currency, eur.amount, eur.base, eur.rate], ['MDL', 20000, 20000, 1]);
  assert.deepEqual(eur.orig, { amount: 1000, currency: 'EUR', rate: 20 });
  assert.deepEqual([mdl.currency, mdl.amount, mdl.orig], ['MDL', 5000, undefined]);
  // Parked in To check and added: the original amount stays with the record.
  parkStatement(s, res.tx);
  const item = inboxItems(s, TODAY).find((x) => x.kind === 'statement' && x.amount === -20000);
  const added = applyAction(s, item, 'add', { today: TODAY }).tx;
  assert.deepEqual(added.orig, { amount: 1000, currency: 'EUR', rate: 20 });
});

test('bug 5: "already logged" needs the same currency and the statement\'s account', () => {
  const s = fresh();
  s.settings.capture = { account: 'wallet' };
  s.tx.push(tx({ id: 'other-card', account: 'wallet', amount: 700 }), tx({ id: 'eur-same', account: 'card', currency: 'EUR', amount: 700 }));
  const row = { type: 'expense', amount: 700, currency: 'MDL', date: '2026-12-04', account: 'card' };
  assert.equal(rowMatch(s, row), null);
  s.tx.push(tx({ id: 'ph-2', account: 'wallet', source: 'phone', amount: 700 }));
  assert.equal(rowMatch(s, row)?.id, 'ph-2', 'a phone record on the capture card can be it');
  s.tx.push(tx({ id: 'right', account: 'card', amount: 700 }));
  assert.equal(rowMatch(s, row)?.id, 'right');
});

test('D: a statement import\'s guessed categories wait in To check', () => {
  const s = fresh();
  s.tx.push(tx({ id: 'bk1', source: 'bank', catBy: 'auto' }), tx({ id: 'bk2', source: 'bank' }));
  assert.deepEqual(arrivedRecords(s, TODAY).map((t) => t.id), ['bk1']);
});

// ---------- Rates of a past day ----------

test('bug 6: a day missing from the history takes the nearest earlier day, then later, then today', () => {
  const s = fresh();
  s.rates.history = { '2026-11-27': { MDL: 18, EUR: 0.9 }, '2026-12-03': { MDL: 17, EUR: 0.85 } };
  assert.equal(rateOnDay(s, 'EUR', '2026-11-27'), 20);
  assert.equal(rateOnDay(s, 'EUR', '2026-11-29'), 20, 'a weekend takes Friday');
  assert.equal(rateOnDay(s, 'EUR', '2026-11-01'), 20, 'before the history: the first day');
  assert.equal(rateOnDay(s, 'EUR', '2026-12-05'), 17 / 0.85);
  s.rates.history = {};
  assert.equal(rateOnDay(s, 'EUR', '2026-11-29'), 20, 'no history: today\'s');
  s.rates.history = { '2026-11-27': { MDL: 18 } }; // no EUR that day: skipped
  assert.equal(rateOnDay(s, 'EUR', '2026-11-29'), 20);
  // Re-price uses it.
  s.rates.history = { '2026-11-27': { MDL: 18, EUR: 0.9 } };
  s.rates.usd = { MDL: 17.5, EUR: 0.7 }; // today's rate would be 25
  s.tx.push(tx({ id: 'r1', currency: 'EUR', account: 'eur', amount: 1000, base: 1000, rate: 1, date: '2026-11-29' }));
  assert.equal(repriceRows(s)[0].rate, 20);
});

// Data doctor (js/doctor.js) in To check and Log → To check, and stale rates. Made-up records only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, accountBalances } from '../js/model.js';
import { countsAsSpending } from '../js/catshare.js';
import { recordIssues, doctorIssues, applyFix, rateItem, suggestAccount, arrivedAmount, FUTURE_DAYS } from '../js/doctor.js';
import { inboxItems, applyAction, inboxCounts } from '../js/inbox.js';
import { checkReason } from '../js/logcheck.js';
import { staleRateText } from '../js/ratedate.js';

const TODAY = '2026-12-06';
let n = 0;
const tx = (o) => ({ id: `d${++n}`, createdAt: n, updatedAt: n, type: 'expense', amount: 10000, currency: 'MDL', rate: 1, base: 10000, date: '2026-12-04', account: 'card', category: 'food', note: 'Made-up Shop', ...o });
const RATES = { usd: { MDL: 17.5, EUR: 0.875 }, fetchedAt: Date.parse('2026-12-06T08:00:00Z'), sources: { fiat: { date: '2026-12-06' } } }; // 1 EUR = 20 MDL

function fresh() {
  const s = defaultState();
  s.tx = [];
  s.meta = {};
  s.rates = structuredClone(RATES);
  s.settings.accounts.push({ id: 'eur', name: 'Made-up Euro card', currency: 'EUR', kind: 'card', start: 0 });
  s.settings.checkupLast = Object.fromEntries(s.settings.accounts.map((a) => [a.id, TODAY]));
  return s;
}

const kinds = (s, t) => recordIssues(s, t, TODAY);

test('each problem is found; a normal record has none', () => {
  const s = fresh();
  assert.deepEqual(kinds(s, tx()), []);
  assert.deepEqual(kinds(s, tx({ account: 'gone' })), ['noaccount']);
  assert.deepEqual(kinds(s, tx({ currency: 'EUR', amount: 500, base: 10000, rate: 20 })), ['currency']);
  assert.deepEqual(kinds(s, tx({ account: 'eur', currency: 'EUR', amount: 500, base: 500, rate: 1 })), ['onetoone']);
  assert.deepEqual(kinds(s, { id: 'm1', type: 'transfer', amount: 10000, currency: 'MDL', date: '2026-12-01', from: 'card', to: 'eur' }), ['fxtransfer']);
  assert.deepEqual(kinds(s, { id: 'm2', type: 'transfer', amount: 10000, currency: 'MDL', date: '2026-12-01', from: 'card', to: 'eur', toAmount: 500 }), []);
  assert.deepEqual(kinds(s, { id: 'm3', type: 'transfer', amount: 10000, currency: 'MDL', date: '2026-12-01', from: 'card', to: 'card' }), ['selftransfer']);
  assert.deepEqual(kinds(s, { id: 'm4', type: 'transfer', amount: 10000, currency: 'MDL', date: '2026-12-01', from: 'card', to: 'gone' }), ['noaccount']);
  const far = `2027-0${3}-01`;
  assert.deepEqual(kinds(s, tx({ date: far })), ['future'], `more than ${FUTURE_DAYS} days ahead`);
  assert.deepEqual(kinds(s, tx({ date: far, recurring: 'r1' })), [], 'a repeating rule may be far ahead');
  assert.deepEqual(kinds(s, tx({ date: far, doctorOk: ['future'] })), [], '"It\'s right"');
  assert.deepEqual(kinds(s, tx({ date: '2027-01-20' })), [], 'within 60 days');
});

test('bug 4: a record on an account that no longer exists counts as spending but in no balance; Move fixes it', () => {
  const s = fresh();
  const t = tx({ id: 'lost', account: 'deleted-card' });
  s.tx.push(t);
  const before = accountBalances(s).card;
  assert.equal(countsAsSpending(t), true);
  assert.equal('deleted-card' in accountBalances(s), false, 'in no balance');
  const item = inboxItems(s, TODAY).find((x) => x.id === 'doc:lost');
  assert.equal(item.group, 'data');
  assert.equal(item.issue, 'noaccount');
  assert.equal(item.suggest, suggestAccount(s, t));
  assert.equal(item.actions[0].id, 'move');
  const r = applyAction(s, item, 'move', { today: TODAY, patch: { account: 'card' } });
  assert.equal(r.ok, true);
  assert.equal(accountBalances(s).card, before - 10000);
  assert.equal(doctorIssues(s, TODAY).length, 0);
  // Moved to an account in another currency: converted.
  const u = tx({ id: 'lost2', account: 'nope' });
  s.tx.push(u);
  applyFix(s, 'lost2', 'noaccount', 'move', { patch: { account: 'eur' } });
  assert.deepEqual([u.account, u.currency, u.amount, u.base], ['eur', 'EUR', 500, 10000]);
  // A move with a lost side gets the picked account, never the same one twice.
  s.tx.push({ id: 'mv', type: 'transfer', amount: 100, currency: 'MDL', date: '2026-12-01', from: 'card', to: 'gone' });
  assert.equal(applyFix(s, 'mv', 'noaccount', 'move', { patch: { account: 'card' } }).ok, false);
  assert.equal(applyFix(s, 'mv', 'noaccount', 'move', { patch: { account: 'wallet' } }).ok, true);
  assert.equal(s.tx.find((x) => x.id === 'mv').to, 'wallet');

});

test('currency other than the account\'s: converted at that day\'s rate (a 1:1 one priced first)', () => {
  const s = fresh();
  s.rates.history = { '2026-12-03': { MDL: 18, EUR: 0.9 } };
  const t = tx({ id: 'c', currency: 'EUR', amount: 500, base: 500, rate: 1 }); // 5 EUR counted as 5 MDL on a lei card
  s.tx.push(t);
  assert.deepEqual(kinds(s, t), ['currency', 'onetoone']);
  const r = applyFix(s, 'c', 'currency', 'convert');
  assert.equal(r.ok, true);
  assert.deepEqual([t.currency, t.amount, t.base, t.rate], ['MDL', 10000, 10000, 1]);
  assert.deepEqual(t.orig, { amount: 500, currency: 'EUR', rate: 20 });
  assert.deepEqual(kinds(s, t), []);
});

test('move between currencies: what arrived filled in; a move to itself deleted; 1:1 priced; future kept', () => {
  const s = fresh();
  s.tx.push({ id: 'fx', type: 'transfer', amount: 20000, currency: 'MDL', date: '2026-12-01', from: 'card', to: 'eur' },
    { id: 'self', type: 'transfer', amount: 300, currency: 'MDL', date: '2026-12-01', from: 'card', to: 'card' },
    tx({ id: 'one', account: 'eur', currency: 'EUR', amount: 500, base: 500, rate: 1 }),
    tx({ id: 'fut', date: '2027-12-04' }));
  assert.equal(arrivedAmount(s, s.tx[0]), 1000);
  assert.equal(applyFix(s, 'fx', 'fxtransfer', 'arrive').ok, true);
  assert.equal(s.tx.find((t) => t.id === 'fx').toAmount, 1000);
  const del = applyFix(s, 'self', 'selftransfer', 'delete');
  assert.equal(del.removed.length, 1);
  assert.ok(s.deleted.self);
  assert.equal(applyFix(s, 'one', 'onetoone', 'reprice').ok, true);
  assert.equal(s.tx.find((t) => t.id === 'one').base, 10000);
  assert.equal(applyFix(s, 'fut', 'future', 'okay').ok, true);
  assert.deepEqual(doctorIssues(s, TODAY), []);
});

test('no rate known: the fix says so and changes nothing', () => {
  const s = fresh();
  s.rates = {};
  const t = tx({ id: 'x', currency: 'EUR', amount: 500, base: 500, rate: 1 });
  s.tx.push(t);
  const r = applyFix(s, 'x', 'currency', 'convert');
  assert.equal(r.ok, false);
  assert.match(r.text, /rate/);
  assert.deepEqual([t.currency, t.amount], ['EUR', 500]);
});

test('Log → To check names the doctor\'s reason; transfers too', () => {
  const s = fresh();
  assert.equal(checkReason(s, tx({ account: 'gone' })), 'noaccount');
  assert.equal(checkReason(s, tx({ date: '2027-12-01' }), TODAY), 'future');
  assert.equal(checkReason(s, tx({ date: '2027-12-01' })), null, 'no today: no future check');
  assert.equal(checkReason(s, { id: 'm', type: 'transfer', amount: 1, currency: 'MDL', date: '2026-12-01', from: 'card', to: 'card' }), 'selftransfer');
  assert.equal(checkReason(s, tx({ review: true, account: 'gone' })), 'review');
});

test('C: stale rates while you use another currency: a To check item and a line in the record sheet', () => {
  const s = fresh();
  assert.equal(rateItem(s, TODAY), null, 'fresh rates');
  assert.equal(staleRateText(s.rates, TODAY), '');
  const later = '2026-12-12';
  assert.deepEqual(rateItem(s, later), { days: 6, date: '2026-12-06' });
  assert.match(staleRateText(s.rates, later), /6 days old \(rate from 6 Dec\)/);
  const items = inboxItems(s, later);
  const r = items.find((x) => x.kind === 'rates');
  assert.equal(r.title, 'Exchange rates are 6 days old');
  assert.equal(r.actions[0].id, 'refresh');
  assert.equal(inboxCounts(items).data, 1);
  // Only lei and no foreign records: rates don't matter, nothing is asked.
  s.settings.accounts = s.settings.accounts.filter((a) => a.id !== 'eur');
  assert.equal(rateItem(s, later), null);
});

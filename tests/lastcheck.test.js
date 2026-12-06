// One "last matched with the bank" day per account (js/lastcheck.js), read by the reconcile
// reminder, the reality check's schedule and To check. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { lastChecked, noBankCheck } from '../js/lastcheck.js';
import { reconDue, addRecon, lastRecon } from '../js/reconcile.js';
import { checkupAccounts } from '../js/checkup.js';
import { balancesDue, inboxItems, applyAction } from '../js/inbox.js';
import { historyOf, accuracy } from '../js/reality.js';

const TODAY = '2026-12-06';

function fresh() {
  const s = defaultState();
  s.tx = [{ id: 'old', createdAt: 1, updatedAt: 1, type: 'expense', amount: 1000, currency: 'MDL', rate: 1, base: 1000, date: '2026-06-01', account: 'card', category: 'other', note: '' }];
  s.meta = {};
  return s;
}

test('the later of a reconciliation point and a reality check', () => {
  const s = fresh();
  assert.equal(lastChecked(s, 'card'), '');
  s.settings.checkupLast = { card: '2026-11-20' };
  assert.equal(lastChecked(s, 'card'), '2026-11-20');
  s.reconciliations = [{ id: 'p1', account: 'card', date: '2026-11-25', real: 0, app: 0, diff: 0 }, { id: 'p0', account: 'card', date: '2026-10-01' }];
  assert.equal(lastChecked(s, 'card'), '2026-11-25');
  assert.equal(lastChecked(s, 'wallet'), '');
  assert.equal(lastChecked({}, 'card'), '');
});

test('reconDue, the reality check and To check all read the same day', () => {
  const s = fresh();
  s.settings.checkupLast = { card: '2026-12-01' }; // a reality check 5 days ago, no reconciliation point
  assert.ok(!reconDue(s, TODAY).some((x) => x.account.id === 'card'));
  assert.equal(checkupAccounts(s, TODAY).find((x) => x.account.id === 'card').last, '2026-12-01');
  assert.ok(!balancesDue(s, TODAY).some((x) => x.account.id === 'card'));
  // A reconciliation point later than the reality check moves the reality check's schedule too.
  s.settings.checkupLast = { card: '2026-10-01' };
  s.reconciliations = [{ id: 'p1', account: 'card', date: '2026-12-04', real: 0, app: 0, diff: 0 }];
  assert.equal(checkupAccounts(s, TODAY).find((x) => x.account.id === 'card').last, '2026-12-04');
  assert.ok(!reconDue(s, TODAY).some((x) => x.account.id === 'card'));
  assert.ok(reconDue(s, '2027-01-20').some((x) => x.account.id === 'card' && x.last === '2026-12-04' && x.days === 47));
});

test('crypto accounts are never due for a bank reconciliation', () => {
  const s = fresh();
  s.settings.accounts.push({ id: 'bnb', name: 'Exchange', kind: 'crypto', currency: 'USD' });
  s.tx.push({ ...s.tx[0], id: 'c1', account: 'bnb' });
  assert.ok(noBankCheck(s.settings.accounts.at(-1)));
  assert.ok(!noBankCheck(s.settings.accounts[0]));
  assert.ok(!reconDue(s, TODAY).some((x) => x.account.id === 'bnb'));
  assert.ok(reconDue(s, TODAY).some((x) => x.account.id === 'card'));
});

test('To check "Matches ✓" saves a point with the app balance and a history row', () => {
  const s = fresh();
  const item = inboxItems(s, TODAY).find((x) => x.id === 'bal:card');
  assert.ok(item);
  const r = applyAction(s, item, 'matches', { today: TODAY, now: 500 });
  assert.ok(r.ok);
  const p = lastRecon(s, 'card');
  assert.equal(p.date, TODAY);
  assert.equal(p.real, -1000);
  assert.equal(p.app, -1000);
  assert.equal(p.diff, 0);
  assert.equal(s.settings.checkupLast.card, TODAY);
  const h = historyOf(s);
  assert.equal(h.length, 1);
  assert.deepEqual(h[0].rows.map((x) => [x.account, x.how, x.app, x.base]), [['card', 'match', -1000, 0]]);
  assert.equal(accuracy(s).streak, 1);
  assert.equal(lastChecked(s, 'card'), TODAY);
  assert.ok(!inboxItems(s, TODAY).some((x) => x.id === 'bal:card'));
  // The point is a normal reconciliation point.
  addRecon(s, { account: 'card', date: '2026-12-07', real: -1000, now: 600 });
  assert.equal(lastChecked(s, 'card'), '2026-12-07');
});

// Reality check page (1.178.0): groups, odd balances, quiet accounts, progress, "Don't ask",
// and unusual records moved to To check. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { checkGroups, oddBalance, quietAccount, checkProgress, flagWhy, setAcctEvery } from '../js/reality.js';
import { checkupAccounts, checkupDue, nextCheck, NEVER_DUE } from '../js/checkup.js';
import { inboxItems, applyAction } from '../js/inbox.js';

const TODAY = '2026-12-06';

function st() {
  const s = defaultState();
  s.settings.accounts.push({ id: 'biz', name: 'Business', kind: 'business', currency: 'MDL', start: 500000, savings: false, archived: false, holdings: [] });
  s.settings.accounts.push({ id: 'old', name: 'Old exchange', kind: 'other', currency: 'MDL', start: 0, savings: false, archived: false, holdings: [] });
  s.settings.spendFrom = ['card', 'wallet'];
  return s;
}

test('groups: money you live from first, then savings, then the rest', () => {
  const s = st();
  const g = checkGroups(s, TODAY, checkupAccounts(s, TODAY));
  assert.deepEqual(g.map((x) => x.id), ['live', 'save', 'other']);
  assert.deepEqual(g[0].rows.map((x) => x.account.id).sort(), ['card', 'wallet']);
  assert.ok(g[1].rows.some((x) => x.account.id === 'safe'));
  assert.deepEqual(g[2].rows.map((x) => x.account.id).sort(), ['biz', 'old']);
});

test('odd balance: a card or cash below zero gets a warning; business does not', () => {
  assert.match(oddBalance({ kind: 'card' }, -166300), /below zero/);
  assert.match(oddBalance({ kind: 'cash' }, -100), /Cash can't be below zero/);
  assert.equal(oddBalance({ kind: 'card' }, 0), null);
  assert.equal(oddBalance({ kind: 'business' }, -5000), null);
});

test('quiet: almost empty and not spending money', () => {
  const s = st();
  const acc = (id) => s.settings.accounts.find((a) => a.id === id);
  assert.equal(quietAccount(s, TODAY, acc('old'), 0), true);
  assert.equal(quietAccount(s, TODAY, acc('biz'), 500000), false);
  assert.equal(quietAccount(s, TODAY, acc('card'), 0), false); // spending money is always worth a look
});

test("Don't ask: the account leaves the reminders and the next-check date", () => {
  const s = st();
  const before = checkupDue(s, TODAY).left.length;
  setAcctEvery(s, 'old', 'never', 5);
  const row = checkupAccounts(s, TODAY).find((x) => x.account.id === 'old');
  assert.equal(row.due, NEVER_DUE);
  assert.equal(checkupDue(s, TODAY).left.length, before - 1);
  assert.notEqual(nextCheck(s, TODAY), NEVER_DUE);
  setAcctEvery(s, 'old', null, 6);
  assert.notEqual(checkupAccounts(s, TODAY).find((x) => x.account.id === 'old').due, NEVER_DUE);
});

test('progress: due accounts plus the ones checked today', () => {
  const rows = [{ account: { id: 'a' }, due: TODAY }, { account: { id: 'b' }, due: '2026-12-01' }, { account: { id: 'c' }, due: '2026-12-20' }, { account: { id: 'd' }, due: '2026-12-20' }];
  assert.deepEqual(checkProgress(rows, TODAY, new Set(['a', 'd'])), { total: 3, done: 2, left: 1 });
});

test('unusual records: in To check with a reason; "It\'s right" clears them', () => {
  const s = st();
  const now = Date.parse(`${TODAY}T12:00:00Z`);
  s.tx.push({ id: 'i1', type: 'income', amount: 120000, currency: 'MDL', rate: 1, base: 120000, date: '2026-12-01', category: s.settings.categories.find((c) => c.type === 'income').id, account: 'wallet', note: '', createdAt: now - 864e5, updatedAt: now - 864e5 });
  const item = inboxItems(s, TODAY).find((x) => x.id === 'odd:i1');
  assert.ok(item, 'listed');
  assert.equal(item.group, 'unusual');
  assert.match(item.detail, /Income with no source or note/);
  assert.equal(applyAction(s, item, 'right', { today: TODAY }).ok, true);
  assert.equal(inboxItems(s, TODAY).find((x) => x.id === 'odd:i1'), undefined);
});

test('flagWhy joins reasons in one sentence', () => {
  const s = st();
  assert.equal(flagWhy(s, { type: 'expense', account: 'card' }, [{ code: 'future' }, { code: 'old', days: 70 }]), 'Dated in the future; dated 70 days before it was added');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { setMoneyHidden } from '../js/money.js';
import { searchRecords } from '../js/palette.js';

test('local search finds bills, accounts, goals and transactions and respects privacy', () => {
  const s = defaultState();
  s.settings.accounts[0].name = 'Școală';
  s.goals[0].name = 'Scoala';
  s.recurring = [{ id: 'bill', note: 'Scoala', amount: 100 }];
  s.tx = [{ id: 'record', note: 'Scoala', date: '2028-02-29', amount: 100 }];
  assert.deepEqual(searchRecords(s, 'scoala').map(x => x.kind), ['account', 'goal', 'rule', 'record']);
  setMoneyHidden(true);
  try { assert.deepEqual(searchRecords(s, 'scoala'), []); } finally { setMoneyHidden(false); }
  assert.deepEqual(searchRecords({ _sealed: true }, 'scoala'), []);
});

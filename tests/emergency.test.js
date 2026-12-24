// The emergency fund's months of cover. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';

test('a quiet stretch is not "no history": the last months that had spending are used', async () => {
  const { emergencyFund } = await import('../js/emergency.js');
  const M = await import('../js/model.js');
  const s = M.normalizeState(M.defaultState());
  s.settings.accounts.find((a) => a.id === 'safe').start = 1200000;
  const t = (id, date, amount) => ({ id, type: 'expense', amount, currency: 'MDL', rate: 1, base: amount, date, category: 'food', account: 'wallet', note: '', createdAt: 1, updatedAt: 1 });
  s.tx = [t('a', '2026-03-10', 400000), t('b', '2026-04-10', 200000)]; // nothing logged May to November
  const r = emergencyFund(s, '2026-12-24');
  assert.equal(r.ok, true);
  assert.equal(r.monthly, 300000);
  assert.equal(r.months, 4);
});

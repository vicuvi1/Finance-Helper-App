// The locked copy for Telegram (js/offsite.js): made with a kept key, opened with the password.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyFromPassword, lockWithKey, validKey, offsiteName } from '../js/offsite.js';
import { openWithPin, isSealed } from '../js/cipher.js';

test('a copy locked with the kept key opens with the password, like any locked backup', async () => {
  const k = await keyFromPassword('made-up-password', { iter: 100000 });
  assert.ok(validKey(k));
  assert.ok(!JSON.stringify(k).includes('made-up-password'), 'the password itself is not kept');
  const text = JSON.stringify({ app: 'finance-helper', tx: [{ id: 'x', amount: 100 }] });
  const box = await lockWithKey(text, k);
  assert.ok(isSealed(box));
  assert.equal(await openWithPin(box, 'made-up-password'), text);
  await assert.rejects(() => openWithPin(box, 'wrong-password'));
  // The same password and salt give the same key (the browser can check a password later).
  assert.equal((await keyFromPassword('made-up-password', { salt: k.salt, iter: 100000 })).key, k.key);
});

test('short passwords and broken keys are refused', async () => {
  await assert.rejects(() => keyFromPassword('short'), /at least 8/);
  assert.equal(validKey({ key: 'abc', salt: 'x', iter: 1 }), false);
  assert.equal(validKey(null), false);
  assert.equal(offsiteName('2026-12-20'), 'finance-helper-2026-12-20-locked.json');
});

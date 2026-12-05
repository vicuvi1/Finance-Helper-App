// On a phone (touch, no mouse) amounts show from the start: there is no Space key.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
let touch = true;
globalThis.matchMedia = (q) => ({ matches: q.includes('coarse') ? touch : false });

const P = await import('../js/privacy.js');

test('phone: amounts show on open, unless you chose to hide them', () => {
  assert.equal(P.isTouch(), true);
  assert.equal(P.hideOnOpen(), false);
  assert.equal(P.isHidden(), false);
  P.setHideOnOpen(true);
  assert.equal(P.hideOnOpen(), true);
  store.clear();
});

test('computer: hidden on open as before', () => {
  touch = false;
  assert.equal(P.isTouch(), false);
  assert.equal(P.hideOnOpen(), true);
  P.setHideOnOpen(false);
  assert.equal(P.hideOnOpen(), false);
  touch = true;
  store.clear();
});

test('phone: going to the background does not hide them again by itself', () => {
  P.setHidden(false);
  P.onVisibility(true);
  assert.equal(P.isHidden(), false);
  touch = false;
  P.onVisibility(true);
  assert.equal(P.isHidden(), true);
  touch = true;
});

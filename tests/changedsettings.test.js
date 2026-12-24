// "What you changed" in Settings. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, normalizeState } from '../js/model.js';
import { changedSettings, resetSetting } from '../js/changedsettings.js';

test('a fresh app has nothing changed', () => {
  assert.deepEqual(changedSettings(normalizeState(defaultState())), []);
});

test('what is not as it came is listed in words, and a reset takes it off the list', () => {
  const s = normalizeState(defaultState());
  s.settings.limit = { on: true, amount: 800000 };
  s.settings.theme = 'light';
  s.settings.priceRise = 4;
  s.settings.forecastSmart = false;
  s.meta.textSize = 'l';
  const list = changedSettings(s);
  assert.deepEqual(list.map((x) => x.id), ['theme', 'limit', 'priceRise', 'forecastSmart', 'meta.textSize']);
  assert.match(list.find((x) => x.id === 'limit').value, /8.?000.*a month/);
  assert.equal(list.find((x) => x.id === 'meta.textSize').where, 'device');
  assert.equal(resetSetting(s, 'limit', 5), 'settings');
  assert.equal(s.settings.updatedAt, 5);
  assert.equal(resetSetting(s, 'theme'), 'settings');
  assert.equal(s.settings.theme, 'dark');
  assert.equal(resetSetting(s, 'meta.textSize'), 'device');
  assert.deepEqual(changedSettings(s).map((x) => x.id), ['priceRise', 'forecastSmart']);
  assert.equal(resetSetting(s, 'nope'), null);
});

// Your own accent colour: readable on light pages, black or white text on buttons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accentVars, contrast, isHex, ACCENTS } from '../js/accent.js';

test('no accent: nothing changes', () => {
  assert.deepEqual(accentVars('', 'dark'), {});
  assert.deepEqual(accentVars('red', 'dark'), {});
  assert.equal(isHex('#a3e635'), true);
  assert.equal(ACCENTS[0][0], '');
});

test('dark page: the colour as it is, dark text on a bright button', () => {
  const v = accentVars('#a3e635', 'dark');
  assert.equal(v['--gold'], '#a3e635');
  assert.equal(v['--btn-bg'], '#a3e635');
  assert.equal(v['--btn-ink'], '#111111');
  assert.equal(v['--gold-soft'], 'rgb(163 230 53 / 13%)');
});

test('light page: a bright colour is darkened until text in it reads (4.5:1)', () => {
  const v = accentVars('#a3e635', 'light', '#f3f4f7');
  assert.notEqual(v['--gold'], '#a3e635');
  assert.ok(contrast(v['--gold'], '#f3f4f7') >= 4.5);
  assert.equal(v['--btn-bg'], '#a3e635'); // the button keeps the real colour
  const deep = accentVars('#1e3a8a', 'light');
  assert.equal(deep['--gold'], '#1e3a8a'); // already readable: untouched
  assert.equal(deep['--btn-ink'], '#ffffff');
});

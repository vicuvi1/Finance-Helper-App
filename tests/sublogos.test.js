// Subscription logos (js/sublogos.js). All data made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchBrand, logoFor, logoHTML, validLogo, searchBrands, isLight, BRANDS, MAX_IMG } from '../js/sublogos.js';

test('the brand is found in the name; the longest match wins', () => {
  assert.equal(matchBrand('Netflix Premium').slug, 'netflix');
  assert.equal(matchBrand('YouTube Music').slug, 'youtubemusic');
  assert.equal(matchBrand('YouTube Premium').slug, 'youtube');
  assert.equal(matchBrand('Apple Music').slug, 'applemusic');
  assert.equal(matchBrand('Gemini AI Pro').slug, 'googlegemini');
  assert.equal(matchBrand('Chat GPT').slug, 'chatgpt');
  assert.equal(matchBrand('ChatGPT Plus').slug, 'chatgpt');
  assert.equal(matchBrand('Claude Pro').slug, 'claude');
  assert.equal(matchBrand('GitHub Copilot').slug, 'githubcopilot');
  assert.equal(matchBrand('Spotifyish'), null, 'only whole words');
  assert.equal(matchBrand('Made-up gym'), null);
  assert.equal(matchBrand(''), null);
});

test('logoFor: your pick first, then the name, then the first letter', () => {
  assert.equal(logoFor({ note: 'Netflix' }).kind, 'svg');
  assert.equal(logoFor({ note: 'ChatGPT' }).kind, 'mono');
  const l = logoFor({ note: 'gym' });
  assert.equal(l.kind, 'letter');
  assert.equal(l.text, 'G');
  assert.equal(logoFor({ note: 'gym' }).hex, l.hex, 'the same colour each time');
  assert.equal(logoFor({ note: 'Netflix', logo: 'none' }).kind, 'letter');
  assert.equal(logoFor({ note: 'gym', logo: 'si:spotify' }).title, 'Spotify');
  assert.equal(logoFor({ note: 'gym', logo: 'emoji:🏋️' }).kind, 'emoji');
  const img = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(logoFor({ note: 'gym', logo: img }).src, img);
  assert.equal(logoFor({ note: 'Netflix', logo: 'si:nope' }).title, 'Netflix', 'an unknown pick falls back to the name');
});

test('validLogo refuses anything that is not a logo', () => {
  assert.ok(validLogo('si:netflix'));
  assert.ok(validLogo('none'));
  assert.ok(validLogo('emoji:🎮'));
  assert.ok(!validLogo('si:nope'));
  assert.ok(!validLogo('javascript:alert(1)'));
  assert.ok(!validLogo('data:image/svg+xml;base64,PHN2Zz4='), 'no SVG uploads (they can carry scripts)');
  assert.ok(!validLogo(`data:image/png;base64,${'A'.repeat(MAX_IMG)}`), 'not too big');
});

test('the HTML escapes names and picks a readable mark colour', () => {
  assert.ok(!logoHTML({ note: '<b>x' }).includes('<b>'));
  assert.ok(isLight('FFFFFF') && !isLight('000000'));
  assert.ok(logoHTML({ note: 'Netflix' }).includes('<svg'));
});

test('search finds brands by name; every brand has a colour', () => {
  assert.ok(searchBrands('spot').some((b) => b.slug === 'spotify'));
  assert.ok(searchBrands('').length > 40);
  assert.ok(BRANDS.every((b) => /^[0-9A-F]{6}$/i.test(b.hex)));
});

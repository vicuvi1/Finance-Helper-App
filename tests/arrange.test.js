// Arrange your own page: order and hidden sections (js/arrange.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mark, cleanLayout, sectionIds, arrangeHTML, moveSection, toggleSection, isUsual } from '../js/arrange.js';

const page = `<h1>Top</h1>${mark('a')}<p>A</p>${mark('b')}<p>B</p>${mark('c')}<p>C</p>`;
const IDS = ['a', 'b', 'c'];

test('with no layout the page is as written, minus the marks', () => {
  assert.deepEqual(sectionIds(page), IDS);
  assert.equal(arrangeHTML(page, null), '<h1>Top</h1><p>A</p><p>B</p><p>C</p>');
  assert.equal(arrangeHTML('<p>no marks</p>', { order: ['x'] }), '<p>no marks</p>');
  assert.equal(isUsual(null, IDS), true);
});

test('your order and hidden sections; what is above the first mark stays on top', () => {
  assert.equal(arrangeHTML(page, { order: ['c', 'a', 'b'], hidden: ['a'] }), '<h1>Top</h1><p>C</p><p>B</p>');
  let l = moveSection(null, IDS, 'c', -1);
  assert.deepEqual(l.order, ['a', 'c', 'b']);
  l = moveSection(l, IDS, 'a', -1); // already first: stays
  assert.deepEqual(l.order, ['a', 'c', 'b']);
  l = toggleSection(l, IDS, 'b');
  assert.deepEqual(l.hidden, ['b']);
  assert.equal(isUsual(l, IDS), false);
  assert.deepEqual(toggleSection(l, IDS, 'b').hidden, []);
  assert.deepEqual(toggleSection(l, IDS, 'nope').hidden, ['b']);
});

test('a stored layout survives sections coming and going', () => {
  // "b" was removed by an update, "d" is new after "a", unknown ids and repeats are dropped.
  const l = cleanLayout({ order: ['c', 'gone', 'a', 'c'], hidden: ['gone', 'c'] }, ['a', 'd', 'c']);
  assert.deepEqual(l.order, ['c', 'a', 'd']);
  assert.deepEqual(l.hidden, ['c']);
  assert.deepEqual(cleanLayout({ order: ['b'] }, IDS).order, ['a', 'b', 'c']);
  assert.deepEqual(cleanLayout('junk', IDS), { order: IDS, hidden: [] });
});

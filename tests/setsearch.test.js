// Settings search finds single settings. Made-up pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { namesIn, buildIndex, search } from '../js/setsearch.js';

const general = '<section class="card"><h2>Look</h2><fieldset><legend>Accent colour</legend><button class="pick">Gold</button></fieldset><label><span>Main currency</span><select><option>MDL</option><option>Currency USD</option></select></label><p>Some long explanation about currency that is not a name.</p><b>12</b></section>';
const data = '<section><h2>Backups</h2><button class="btn">Download a backup</button><label>Back up every night</label><h3>Currency rates</h3></section>';

test('namesIn: headings, labels and buttons; no option lists, no plain numbers, no paragraphs', () => {
  assert.deepEqual(namesIn(general).map((n) => n.text), ['Look', 'Accent colour', 'Gold', 'Main currency']);
});

test('search: a word takes you to that setting, best fit first', () => {
  const ix = buildIndex([{ id: 'general', label: 'General', html: general }, { id: 'data', label: 'Data & backups', html: data }]);
  const r = search(ix, 'currency');
  assert.deepEqual(r.map((x) => [x.text, x.sec]), [['Currency rates', 'data'], ['Main currency', 'general']]);
  assert.deepEqual(search(ix, 'back night').map((x) => x.text), ['Back up every night']);
  assert.equal(search(ix, 'c').length, 0, 'two letters at least');
  assert.equal(search(ix, 'zebra').length, 0);
  assert.equal(search(ix, 'accent')[0].sec, 'general');
});

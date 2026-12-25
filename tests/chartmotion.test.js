// How the charts move (js/chartmotion.js) and the two colours it came with.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { timeAt, pathHeights, barAxis, stagger } from '../js/chartmotion.js';
import { countValue } from '../js/flow.js';
import { contrast } from '../js/accent.js';
import { THEME_STYLES, DESIGN_THEMES } from '../js/screens/theming.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a dot appears when the line reaches it: in order, from the start to the end', () => {
  assert.equal(timeAt(0), 0);
  assert.equal(timeAt(1), 1);
  assert.equal(timeAt(-3), 0);
  let last = 0;
  for (let p = 0.05; p < 1; p += 0.05) { const t = timeAt(p); assert.ok(t > last && t < 1, `${p} → ${t}`); last = t; }
});

test('the same line at another width is the same chart; other amounts are not', () => {
  assert.equal(pathHeights('M0 10 C5 12 8 20.2 10 30'), pathHeights('M0 10 C50 12 80 19.9 100 30'));
  assert.notEqual(pathHeights('M0 10 L10 30'), pathHeights('M0 10 L10 44'));
  assert.equal(pathHeights(null), '');
});

test('finds bars by their inline size and leaves legend dots alone', () => {
  assert.equal(barAxis('width:40.0%'), 'x');
  assert.equal(barAxis('width:12%; background:red'), 'x');
  assert.equal(barAxis('--w:30%'), 'x');
  assert.equal(barAxis('height:55%'), 'y');
  assert.equal(barAxis('bottom:4%;height:12px'), 'y');
  assert.equal(barAxis('--h:33%'), 'y');
  assert.equal(barAxis('width:8px;height:8px;border-radius:50%'), '');
  assert.equal(barAxis('background:var(--income)'), '');
  assert.equal(barAxis(null), '');
});

test('many bars still finish together', () => {
  assert.equal(stagger(3, 12, 24), 72);
  assert.ok(stagger(299, 300, 24) <= 900);
});

test('a longer count still ends on the exact amount', () => {
  assert.equal(countValue(0, 123456, 1, 4), 123456);
  assert.ok(countValue(0, 100000, 0.4, 4) > countValue(0, 100000, 0.4));
});

test('Mint and Gold: in the gallery, painted before the first frame, and easy to read', () => {
  const css = read('css/app.css');
  const early = read('index.html').match(/const design = \[([^\]]+)\]/)[1];
  for (const id of DESIGN_THEMES) assert.ok(early.includes(`'${id}'`), `index.html knows ${id}`);
  for (const id of ['mint', 'honey']) {
    assert.ok(THEME_STYLES.some((t) => t[0] === id) && DESIGN_THEMES.includes(id));
    const block = css.split(`:root[data-design="${id}"] {`)[1].split('\n}')[0];
    const v = (k) => block.match(new RegExp(`--${k}: (#[0-9a-f]{6})`))[1];
    for (const k of ['text', 'muted', 'faint', 'gold', 'income', 'expense', 'warn']) {
      for (const on of ['bg', 'surface', 'surface-2']) assert.ok(contrast(v(k), v(on)) >= 4.5, `${id}: ${k} on ${on}`);
    }
    assert.ok(contrast(v('btn-ink'), v('btn-bg')) >= 4.5);
    assert.ok(contrast(v('chart-out'), v('surface')) >= 3);
  }
});

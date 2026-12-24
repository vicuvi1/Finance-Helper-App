// Phase 3 tests: lazy screen loader (js/lazy.js) and Service Worker offline
// manifest guard (every js/*.js, js/screens/*.js and css/*.css must be in sw.js SHELL).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lazyScreen } from '../js/lazy.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('lazyScreen loads a module once, rerenders, and forwards interactions', async () => {
  let renders = 0;
  let loads = 0;
  let clicked = '';
  const scr = lazyScreen(async () => {
    loads++;
    return {
      view: () => '<h1>Loaded!</h1>',
      onClick: (a) => { clicked = a; return true; },
      custom: (v) => v * 2,
    };
  }, { rerender: () => { renders++; }, label: 'Demo' });

  assert.equal(scr.loaded(), false);
  const firstHtml = scr.view();
  assert.match(firstHtml, /lazy-loading/);
  assert.equal(scr.onClick('before'), false);

  await scr.preload();
  assert.equal(scr.loaded(), true);
  assert.equal(loads, 1);
  assert.equal(renders, 1);
  assert.equal(scr.view(), '<h1>Loaded!</h1>');
  assert.equal(scr.onClick('tap'), true);
  assert.equal(clicked, 'tap');
  assert.equal(await scr.call('custom', 21), 42);
});

test('lazyScreen supports default exports and retry after an error', async () => {
  let fail = true;
  const scr = lazyScreen(async () => {
    if (fail) throw new Error('network');
    return { default: { view: () => '<p>Recovered</p>' } };
  }, { def: true, label: 'Net' });

  await assert.rejects(() => scr.retry());
  assert.match(scr.view(), /Could not load Net/);
  fail = false;
  await scr.retry();
  assert.equal(scr.view(), '<p>Recovered</p>');
});

test('sw.js SHELL covers every js/, js/screens/, and css/ asset and has no dead entries', () => {
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  const m = sw.match(/const SHELL = \[([\s\S]*?)\];/);
  assert.ok(m, 'SHELL array found in sw.js');
  const entries = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  const set = new Set(entries);

  for (const dir of ['js', 'js/screens', 'css']) {
    for (const name of readdirSync(join(ROOT, dir))) {
      if (!name.endsWith('.js') && !name.endsWith('.css')) continue;
      const rel = `./${dir}/${name}`;
      assert.ok(set.has(rel), `Missing from sw.js SHELL: ${rel}`);
    }
  }
  for (const rel of entries) {
    if (rel === './') continue;
    const abs = join(ROOT, rel.replace(/^\.\//, ''));
    assert.ok(existsSync(abs), `Dead entry in sw.js SHELL: ${rel}`);
  }
});

// The web app says "a new version is ready" only when sw.js itself changes, and its offline copy is kept per version.
test('sw.js cache name carries the version in package.json', () => {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const name = readFileSync(join(ROOT, 'sw.js'), 'utf8').match(/const CACHE = '([^']+)'/)[1];
  assert.ok(name.endsWith(`-${version}`), `sw.js CACHE is ${name}, the version is ${version}`);
});

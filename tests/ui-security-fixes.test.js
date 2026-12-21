// Regression tests for UI crash, sheet action dispatch, XSS sanitization, and accessibility fixes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { colorOf } from '../js/screens/people.js';
import { sheetHTML } from '../js/sheetview.js';
import { waterfallHTML } from '../js/flowcharts.js';
import { parseQuick } from '../js/quickadd.js';
import * as M from '../js/model.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

test('colorOf() rejects CSS/attribute injection payloads and allows valid CSS tokens/colors', () => {
  assert.equal(colorOf({ id: 'p1', color: '#1a2b3c' }), '#1a2b3c');
  assert.equal(colorOf({ id: 'p1', color: 'var(--c3)' }), 'var(--c3)');
  assert.equal(colorOf({ id: 'p1', color: 'c2' }), 'var(--c2)');
  const bad1 = colorOf({ id: 'p1', color: 'red; background:url(javascript:alert(1))' });
  assert.match(bad1, /^var\(--c[1-8]\)$/);
  const bad2 = colorOf({ id: 'p1', color: 'var(--c1)" onclick="alert(1)' });
  assert.match(bad2, /^var\(--c[1-8]\)$/);
  const bad3 = colorOf({ id: 'p1', color: 'rgb(1,2,3);--x:1' });
  assert.match(bad3, /^var\(--c[1-8]\)$/);
});

test('openWipeSheet() reads state.settings.accounts and SHEET_ACTS allows critical sheet buttons', () => {
  const app = read('js/app.js');
  assert.doesNotMatch(app, /state\.accounts\.length/, 'must read state.settings.accounts, not state.accounts');
  assert.match(app, /SHEET_ACTS\s*=\s*new Set\(/);
  for (const act of ['export-json', 'shortcuts-help', 'recap-open', 'cloud-revoke', 'pk-remove', 'copy-text', 'sheet-reset', 'phone-pay-reset', 'phone-copy']) {
    assert.ok(app.includes(`'${act}'`), `SHEET_ACTS must include ${act}`);
  }
});

test('theming.js restricts customWallpaper URLs to https or data:image base64 and memoizes DOM node', () => {
  const theming = read('js/screens/theming.js');
  assert.match(theming, /function safeWallpaperUrl/);
  assert.match(theming, /u\.protocol === 'https:'/);
  assert.match(theming, /lastWallpaperSig/);
});

test('sheetview.js uses accurate expense ARIA labels and flowcharts.js waterfall uses role="group"', () => {
  const s = M.defaultState();
  const html = sheetHTML(s, '2026-05', {
    today: '2026-05-10',
    fmt: (c) => String(c),
    tabs: { years: ['2026'], year: '2026', months: ['2026-05'], last: '2026-05' },
  });
  assert.ok(html.includes('aria-label="Amount spent"'));
  assert.ok(html.includes('aria-label="Expense note"'));
  assert.ok(!html.includes('Amount invested'));
  assert.ok(!html.includes('Description2'));

  const wf = waterfallHTML([
    { kind: 'start', label: 'Start', value: 10000 },
    { kind: 'in', label: 'Income', value: 5000, act: 'data-act="edit"' },
    { kind: 'end', label: 'End', value: 15000 },
  ], (v) => String(v));
  assert.ok(wf.includes('role="group"'));
  assert.ok(!wf.includes('role="img"'));
});

test('quickadd.js points to Money -> Accounts when no accounts exist', () => {
  const s = M.defaultState();
  s.settings.accounts = [];
  const res = parseQuick(s, '100 lunch', { today: '2026-05-10' });
  assert.equal(res.ok, false);
  assert.match(res.missing, /Money → Accounts/);
});

test('sw.js does not cache /api/ responses and index.html removes aria-live from main', () => {
  const sw = read('sw.js');
  assert.match(sw, /pathname\.startsWith\('\/api\/'\)/);
  const html = read('index.html');
  assert.match(html, /<main id="app" class="app"><\/main>/);
});

test('CSS stacking order keeps lock screen above palette/popovers and sheets above coach drawer, and scopes .rc-k', () => {
  const appCss = read('css/app.css');
  const coachCss = read('css/coach-screen.css');
  const planCss = read('css/plan-v2.css');
  const linksCss = read('css/coachlinks.css');
  const taxCss = read('css/tax.css');
  const chartTools = read('js/screens/charttools.js');

  assert.match(appCss, /--z-lock:\s*120;/);
  assert.match(appCss, /\.lock-root\s*\{[^}]*var\(--z-lock/);
  assert.match(appCss, /\.sheet-backdrop\s*\{[^}]*var\(--z-sheet/);
  assert.doesNotMatch(appCss, /z-index:\s*9999/);
  assert.doesNotMatch(planCss, /z-index:\s*1000/);
  assert.doesNotMatch(linksCss, /z-index:\s*1000/);
  assert.doesNotMatch(coachCss, /\.coach-drawer\s*\{\s*z-index:\s*40/);
  assert.doesNotMatch(taxCss, /^\.rc-k\s*\{/m, 'tax.css must scope .rc-k to .rc-row so Recap is not clobbered');
  assert.match(taxCss, /\.rc-row \.rc-k\s*\{/);
  assert.ok(chartTools.includes('.goal-card'), 'charttools.js must attach plot-tools to .goal-card rather than .gc-ring');
});

// Phase 20 architectural & CSS integrity regression checks (runs under `npm test`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('modular CSS split: files exist, braces balance, and life-embed.css is not render-blocking', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('href="css/coach-screen.css"'), 'coach-screen.css linked');
  assert.ok(html.includes('href="css/plan-v2.css"'), 'plan-v2.css linked');
  assert.ok(html.includes('href="css/design-v3.css"'), 'design-v3.css linked');
  assert.equal(html.includes('<link rel="stylesheet" href="css/life-embed.css">'), false, 'life-embed.css must load only inside Life System');
  assert.ok(html.includes("'css/life-embed.css'"), 'life-embed.css injected conditionally inside Life System');

  for (const rel of ['css/app.css', 'css/coach-screen.css', 'css/plan-v2.css', 'css/life-embed.css', 'css/print-report.css', 'css/design-v3.css']) {
    const abs = join(ROOT, rel);
    assert.ok(existsSync(abs), `${rel} exists`);
    const txt = readFileSync(abs, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'/g, '');
    const opens = (txt.match(/\{/g) || []).length;
    const closes = (txt.match(/\}/g) || []).length;
    assert.equal(opens, closes, `${rel} must have balanced braces (${opens} vs ${closes})`);
  }
});

test('extracted app.js screen modules export their expected functions', async () => {
  const theming = await import('../js/screens/theming.js');
  assert.equal(typeof theming.applyTheme, 'function');
  assert.equal(typeof theming.themePicker, 'function');
  assert.equal(typeof theming.accentPicker, 'function');

  const charttools = await import('../js/screens/charttools.js');
  assert.equal(typeof charttools.chartTools, 'function');
  assert.equal(typeof charttools.fitCharts, 'function');
  assert.equal(typeof charttools.initChartTools, 'function');

  const exportio = await import('../js/screens/exportio.js');
  assert.equal(typeof exportio.download, 'function');
  assert.equal(typeof exportio.exportJSON, 'function');
  assert.equal(typeof exportio.exportExcel, 'function');
});

test('e2e/v202.e2e.mjs regression suite exists and covers desktop, phone, and cross-theme checks', () => {
  const e2e = readFileSync(join(ROOT, 'e2e/v202.e2e.mjs'), 'utf8');
  assert.match(e2e, /pdf-preview-sheet/);
  assert.match(e2e, /fx-pnl-card/);
  assert.match(e2e, /balance-sheet-card/);
  assert.match(e2e, /width: 390/);
  assert.match(e2e, /samurai/);
});

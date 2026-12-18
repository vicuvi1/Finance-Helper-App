// Phase 10 tests: Design System v3 token hygiene and cross-theme coverage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('design-v3.css uses CSS tokens (no raw hex colors) and covers light, paper, ocean, and samurai', () => {
  const v3 = readFileSync(join(ROOT, 'css/design-v3.css'), 'utf8');
  assert.equal(/#[0-9a-fA-F]{3,6}\b/.test(v3), false, 'design-v3.css should rely on CSS tokens, not hardcoded hex colors');
  for (const sel of ['data-theme="light"', 'data-design="paper"', 'data-design="ocean"', 'data-design="samurai"']) {
    assert.ok(v3.includes(sel), `design-v3.css covers ${sel}`);
  }
  const usab = readFileSync(join(ROOT, 'css/usability.css'), 'utf8');
  assert.equal(/#[0-9a-fA-F]{3,6}\b/.test(usab), false, 'usability.css should rely on CSS tokens, not hardcoded hex colors');
});

test('index.html loads design-v3.css as the final stylesheet', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  assert.equal(links.at(-1), 'css/design-v3.css');
});

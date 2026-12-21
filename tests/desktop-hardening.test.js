// Regression tests for Electron main/Binance/Telegram/GDrive hardening.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { createBinance } = require('../electron/binance.cjs');
const { createTelegram } = require('../electron/telegram.cjs');
const { createDrive } = require('../electron/gdrive.cjs');

test('binance syncClock ignores non-OK error JSON instead of poisoning timestamp with NaN', async () => {
  const seen = [];
  const dir = mkdtempSync(join(tmpdir(), 'fh-bin-'));
  try {
    const net = {
      async fetch(url) {
        seen.push(url);
        if (url.includes('/api/v3/time')) {
          return { ok: false, status: 429, json: async () => ({ code: -1003, msg: 'Too many requests' }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ balances: [] }) };
      },
    };
    const app = { getPath: () => dir };
    const safeStorage = { isEncryptionAvailable: () => false };
    const b = createBinance({ app, net, safeStorage });
    await b.balances({ key: 'A'.repeat(32), secret: 'B'.repeat(32) });
    const acctCall = seen.find((u) => u.includes('/api/v3/account'));
    assert.ok(acctCall, 'account endpoint called');
    assert.ok(!acctCall.includes('timestamp=NaN'), `timestamp must not be NaN: ${acctCall}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('telegram refuses to store bot token in plaintext when OS safeStorage is unavailable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fh-tg-'));
  try {
    const net = {
      async fetch(url) {
        const method = url.split('/').pop();
        return { status: 200, json: async () => ({ ok: true, result: method === 'getMe' ? { username: 'test_bot' } : true }) };
      },
    };
    const app = { getPath: () => dir };
    const safeStorage = { isEncryptionAvailable: () => false };
    const bot = createTelegram({ app, net, safeStorage });
    await assert.rejects(
      bot.connect('123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'),
      /no secure key storage/i
    );
    assert.equal(existsSync(join(dir, 'telegram.bin')), false, 'no plaintext telegram.bin written');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('gdrive rejects path-traversal snapshot IDs and revokes token in POST body', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fh-gd-'));
  const calls = [];
  try {
    const app = { getPath: () => dir };
    const safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(s, 'utf8'),
      decryptString: (b) => b.toString('utf8'),
    };
    const net = {
      async fetch(url, opts = {}) {
        calls.push({ url, opts });
        return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
      },
    };
    const gd = createDrive({ app, net, safeStorage });
    await assert.rejects(gd.readSnapshot('../evil?x=1'), /Invalid Google Drive file id/);
    await assert.rejects(gd.deleteSnapshot('abc/def'), /Invalid Google Drive file id/);
    // Write a fake stored refresh token and verify disconnect POSTs it in body, not URL.
    const fs = await import('node:fs');
    fs.writeFileSync(join(dir, 'gdrive.bin'), Buffer.from(JSON.stringify({ refreshToken: 'secret-refresh-tok' })));
    await gd.disconnect();
    const rev = calls.find((c) => c.url.includes('oauth2.googleapis.com/revoke'));
    assert.ok(rev, 'revoke called');
    assert.equal(rev.url, 'https://oauth2.googleapis.com/revoke', 'token must not be in URL query');
    assert.match(String(rev.opts.body || ''), /token=secret-refresh-tok/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

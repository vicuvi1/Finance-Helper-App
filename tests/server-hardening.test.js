// Regression tests for backend auth, SQL guard, receipts, backups, AI URL safety, and capture/calendar hardening.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeTurso } from '../e2e/faketurso.mjs';
import { startDevServer } from '../e2e/devserver.mjs';
import { config, login, setupPin, changePin, run } from '../api/_lib.mjs';
import { pipelineProblem, stmtProblem } from '../api/_sqlguard.mjs';
import { putReceipt, deleteReceipt, getReceipt, resetReceiptsTableReady } from '../api/_receipts.mjs';
import { makeBackup, restoreBackup, listBackups } from '../api/_backups.mjs';
import { backupAlert } from '../api/cron.mjs';
import { otherUrl } from '../api/_ai.mjs';
import { pushCopy } from '../api/_money.mjs';
import { normalizeState, SCHEMA_VERSION } from '../js/model.js';

const SETUP = 'hardening-setup-key';
const PIN = '2468';
let turso;
let server;
let cfg;

before(async () => {
  turso = await startFakeTurso();
  server = await startDevServer({ env: { TURSO_URL: turso.url, TURSO_TOKEN: turso.token, CRON_SECRET: SETUP, SESSION_SECRET: 'hardening-session-secret' } });
  cfg = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token, SESSION_SECRET: 'hardening-session-secret' });
  const r = await setupPin(cfg, SETUP, PIN, 1_700_000_000_000, fetch, '10.0.0.1', { CRON_SECRET: SETUP });
  assert.equal(r.status, 200);
});
after(async () => { await server?.close(); await turso?.close(); });

test('guardedTry recovers cleanly after a parallel burst over quota (no permanent lockout)', async () => {
  const t0 = 1_700_000_100_000;
  // Send 8 parallel wrong tries from the same IP (IP free quota is 5).
  const burst = await Promise.all(
    Array.from({ length: 8 }, () => login(cfg, '0000', t0, fetch, '203.0.113.9'))
  );
  assert.ok(burst.some((r) => r.status === 429), 'burst triggers 429');
  // Immediately still blocked during the 60s wait.
  const during = await login(cfg, PIN, t0 + 10_000, fetch, '203.0.113.9');
  assert.equal(during.status, 429);
  // After the lockout window expires, the correct PIN succeeds instead of looping forever.
  const afterWait = await login(cfg, PIN, t0 + 120_000, fetch, '203.0.113.9');
  assert.equal(afterWait.status, 200, `expected 200 after lockout window, got ${JSON.stringify(afterWait)}`);
  assert.ok(afterWait.body?.session);
});

test('login endpoint blocks cross-site POSTs, bad JSON (400), and unauthenticated passkey register options', async () => {
  const cross = await fetch(`${server.url}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'Sec-Fetch-Site': 'cross-site' },
    body: JSON.stringify({ pin: '0000' }),
  });
  assert.equal(cross.status, 403);

  const badJson = await fetch(`${server.url}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{broken',
  });
  assert.equal(badJson.status, 400);

  const unauthOpts = await fetch(`${server.url}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passkey: 'options', op: 'register' }),
  });
  assert.equal(unauthOpts.status, 401);
});

test('changePin revokes other devices passkeys', async () => {
  const s1 = await login(cfg, PIN, 1_700_000_500_000, fetch, '10.0.0.2');
  assert.equal(s1.status, 200);
  await run(cfg, [
    ['CREATE TABLE IF NOT EXISTS sys_passkeys (id TEXT PRIMARY KEY, spki TEXT NOT NULL, alg INTEGER NOT NULL, counter INTEGER NOT NULL DEFAULT 0, label TEXT, created INTEGER NOT NULL, sid TEXT)'],
    ['INSERT OR REPLACE INTO sys_passkeys (id, spki, alg, counter, label, created, sid) VALUES (?, ?, -7, 0, ?, 1, ?)', ['pk-mine', 'spki', 'Mine', 'sid-mine']],
    ['INSERT OR REPLACE INTO sys_passkeys (id, spki, alg, counter, label, created, sid) VALUES (?, ?, -7, 0, ?, 1, ?)', ['pk-other', 'spki', 'Other', 'sid-other']],
  ]);
  const ch = await changePin(cfg, PIN, '1357', 'sid-mine', 1_700_000_510_000, fetch, '10.0.0.2');
  assert.equal(ch.status, 200);
  const [rows] = await run(cfg, [['SELECT id FROM sys_passkeys ORDER BY id']]);
  assert.deepEqual(rows.map((r) => r[0]), ['pk-mine']);
  // Restore original PIN for any later tests.
  const back = await changePin(cfg, '1357', PIN, 'sid-mine', 1_700_000_520_000, fetch, '10.0.0.2');
  assert.equal(back.status, 200);
});

test('_sqlguard blocks money_receipts, base64 pin_hash blobs, and multi-statement SQL', () => {
  assert.ok(stmtProblem({ sql: 'SELECT * FROM money_receipts' }));
  assert.ok(stmtProblem({ sql: 'DROP TABLE money_receipts' }));
  assert.ok(stmtProblem({ sql: 'SELECT value FROM settings WHERE key = ?', args: [{ type: 'blob', base64: Buffer.from('pin_hash').toString('base64') }] }));
  assert.ok(stmtProblem({ sql: 'SELECT 1; DROP TABLE settings' }));
  // Trailing semicolon with no second statement stays valid.
  assert.equal(pipelineProblem({ requests: [{ type: 'execute', stmt: { sql: 'SELECT 1;' } }] }), null);
});

test('deleted receipts are never resurrected by a stale client upload', async () => {
  resetReceiptsTableReady();
  const base = { rid: 'r-test123', txId: 't1', date: '2026-11-01', note: 'coffee', name: 'a.jpg', mime: 'image/jpeg', b64: 'AAAA', updatedAt: 1000 };
  await putReceipt(cfg, base, 1000);
  await deleteReceipt(cfg, 'r-test123', 2000);
  // Stale device uploads the old copy with updatedAt=1000 at server time 3000.
  await putReceipt(cfg, base, 3000);
  const got = await getReceipt(cfg, 'r-test123');
  assert.equal(got.deleted, true, 'deleted tombstone must win over stale upload');
  assert.equal(got.b64, '');
});

test('intentional restore does not trigger false shrink alarm on next backup, and protected daily backup stays intact', async () => {
  const mkTx = (n) => Array.from({ length: n }, (_, i) => ({ id: `bk${i}`, date: '2026-11-01', type: 'expense', amount: 1000 + i, account: 'cash', category: 'food', note: `n${i}`, createdAt: 1, updatedAt: 1 }));
  // 1) Save 10 records and take a backup.
  const small = normalizeState({ version: SCHEMA_VERSION, tx: mkTx(10) });
  await pushCopy(cfg, small, { edited: true, editedAt: 10_000 }, 10_000);
  const bSmall = await makeBackup(cfg, { kind: 'manual', now: 1_762_000_000_000 });
  // 2) Add 40 more records (50 total) and sync.
  const big = normalizeState({ version: SCHEMA_VERSION, tx: mkTx(50) });
  await pushCopy(cfg, big, { edited: true, editedAt: 20_000 }, 20_000);
  // 3) Intentionally restore the 10-record backup (creates before-restore at now with 50 records).
  const tRestore = 1_762_010_000_000;
  await restoreBackup(cfg, bSmall.id, { now: tRestore });
  // 4) Next daily backup must NOT false-alarm shrink against that before-restore copy.
  const nextDaily = await makeBackup(cfg, { kind: 'daily', now: tRestore + 60_000 });
  assert.equal(nextDaily.shrink, undefined, 'intentional restore must not trigger shrink alarm');
  assert.equal(nextDaily.mass, undefined, 'intentional restore must not trigger mass alarm');
  // 5) If a daily backup is marked keep=1, a second daily backup on the same day must not overwrite it.
  await run(cfg, [['UPDATE sys_money_backup_check SET keep = 1 WHERE id = ?', [nextDaily.id]]]);
  const secondDaily = await makeBackup(cfg, { kind: 'daily', now: tRestore + 120_000 });
  assert.notEqual(secondDaily.id, nextDaily.id, 'protected daily backup gets a fresh id instead of being overwritten');
  const all = await listBackups(cfg);
  assert.ok(all.some((b) => b.id === nextDaily.id && b.keep), 'protected daily backup remains kept');
});

test('backupAlert reports verifyError and combines co-occurring alerts', () => {
  const msg = backupAlert({
    verifyError: 'Turso timeout',
    offsiteError: 'Telegram 502',
    backup: { shrink: { from: 100, to: 50, kept: '2026-11-01' } },
  });
  assert.match(msg, /weekly backup check could not run/);
  assert.match(msg, /locked copy could not be sent/);
  assert.match(msg, /Records disappeared/);
});

test('otherUrl blocks private/metadata IPs and blocks localhost when allowLocal is false', () => {
  assert.equal(otherUrl('https://169.254.169.254/v1'), '');
  assert.equal(otherUrl('https://10.0.0.1/v1'), '');
  assert.equal(otherUrl('https://192.168.1.5/v1'), '');
  assert.equal(otherUrl('https://metadata.internal/v1'), '');
  assert.equal(otherUrl('http://localhost:11434/v1', { allowLocal: false }), '');
  assert.equal(otherUrl('http://127.0.0.1:1234/v1', { allowLocal: false }), '');
  assert.equal(otherUrl('https://api.openai.com/v1', { allowLocal: false }), 'https://api.openai.com/v1/chat/completions');
});

test('unauthenticated capture/calendar requests return 404 without creating secrets', async () => {
  const cap = await fetch(`${server.url}/api/capture?k=guess`, { method: 'POST', body: '100 coffee' });
  assert.equal(cap.status, 404);
  const [capRows] = await run(cfg, [['SELECT secret FROM sys_capture']]);
  assert.equal(capRows.length, 0, 'unauthenticated probe must not insert a capture secret');

  const cal = await fetch(`${server.url}/api/calendar?k=guess`);
  assert.equal(cal.status, 404);
  const [calRows] = await run(cfg, [['SELECT secret FROM sys_calendar']]);
  assert.equal(calRows.length, 0, 'unauthenticated probe must not insert a calendar secret');
});

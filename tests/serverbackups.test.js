// Daily backups on the server (api/_backups.mjs, api/cron.mjs, /api/money backups|restore),
// against the real server code and a local stand-in for Turso. Made-up data.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeTurso } from '../e2e/faketurso.mjs';
import { startDevServer } from '../e2e/devserver.mjs';
import { createCloud } from '../js/cloud.js';
import { normalizeState, SCHEMA_VERSION } from '../js/model.js';
import { pruneBackups, listBackups, verifyBackups, lastVerify, KEEP_DAYS } from '../api/_backups.mjs';
import { run } from '../api/_lib.mjs';
import { config } from '../api/_lib.mjs';

const SETUP = 'test-setup-key';
const PIN = '2468';
let turso;
let server;
before(async () => {
  turso = await startFakeTurso();
  server = await startDevServer({ env: { TURSO_URL: turso.url, TURSO_TOKEN: turso.token, CRON_SECRET: SETUP, SESSION_SECRET: 'test-session-secret' } });
  await post('/api/login', { setup: SETUP, pin: PIN });
});
after(async () => { await server?.close(); await turso?.close(); });

const post = (path, body, token) => fetch(`${server.url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
const transport = (path, body, token) => post(path, body, token);
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const tx = (id, amount) => ({ id, date: '2026-11-01', type: 'expense', amount, account: 'cash', category: 'food', note: `made-up ${id}`, createdAt: 1, updatedAt: 1 });
function device(initial) {
  let state = normalizeState({ version: SCHEMA_VERSION, tx: [], ...initial });
  const backups = [];
  const cloud = createCloud({ transport, store: memStore(), app: { getState: () => state, setState: (s) => { state = s; }, backup: async (l) => backups.push(l) } });
  return { cloud, backups, get state() { return state; }, set state(s) { state = s; } };
}
const cron = (job) => fetch(`${server.url}/api/cron?job=${job}`, { headers: { Authorization: `Bearer ${SETUP}` } }).then(async (r) => ({ status: r.status, json: await r.json() }));

test('only the scheduler runs the nightly job', async () => {
  const r = await fetch(`${server.url}/api/cron?job=morning`).then((x) => x.status);
  assert.equal(r, 401);
});

test('the nightly backup, then a restore that every device takes', async () => {
  const a = device({ tx: [tx('a1', 1000), tx('a2', 2000)] });
  await a.cloud.signIn(PIN);
  assert.equal((await a.cloud.sync()).ok, true);

  const night = await cron('morning');
  assert.equal(night.status, 200);
  assert.equal(night.json.backup.records, 2);
  const session = (await post('/api/login', { pin: PIN })).json.session;
  let list = (await post('/api/money', { op: 'backups' }, session)).json.backups;
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'daily');
  const nightly = list[0].id;

  // Something goes wrong: two records get deleted on a device and synced.
  const s = structuredClone(a.state);
  s.tx = [];
  s.deleted = { a1: Date.now(), a2: Date.now() };
  a.state = normalizeState(s);
  a.cloud.changed();
  await a.cloud.sync();
  const b = device();
  await b.cloud.signIn(PIN);
  await b.cloud.sync();
  assert.equal(b.state.tx.length, 0);

  // Restore last night's backup.
  const r = await post('/api/money', { op: 'restore', id: nightly }, session);
  assert.equal(r.status, 200);
  assert.equal(r.json.records, 2);
  assert.ok(r.json.before, 'how things were just before is saved too');
  list = (await post('/api/money', { op: 'backups' }, session)).json.backups;
  assert.equal(list.length, 2);
  assert.equal(list[0].kind, 'before-restore');

  // Both devices take the restored copy on their next sync, backing themselves up first.
  await b.cloud.sync();
  assert.deepEqual(b.state.tx.map((t) => t.id).sort(), ['a1', 'a2']);
  assert.ok(b.backups.length >= 1);
  await a.cloud.sync();
  assert.deepEqual(a.state.tx.map((t) => t.id).sort(), ['a1', 'a2']);
});

test('a device that signs in for the first time after a restore is merged, not replaced', async () => {
  // The server's copy keeps its restore mark. A new device (or the web app in a new browser) with
  // records of its own never synced before: the sign-in sheet promises a merge where nothing is deleted.
  const c = device({ tx: [tx('c1', 300)] });
  await c.cloud.signIn(PIN);
  assert.equal((await c.cloud.sync()).ok, true);
  assert.deepEqual(c.state.tx.map((t) => t.id).sort(), ['a1', 'a2', 'c1'], 'its own record is still here');
  assert.equal(c.backups.length, 0, 'nothing was replaced, so no "before a restore" backup');
  const d = device();
  await d.cloud.signIn(PIN);
  await d.cloud.sync();
  assert.ok(d.state.tx.some((t) => t.id === 'c1'), 'and it reached the server');
  // That device still takes the next restore like every other one.
  const session = (await post('/api/login', { pin: PIN })).json.session;
  const list = (await post('/api/money', { op: 'backups' }, session)).json.backups;
  const nightly = list.find((x) => x.kind === 'daily').id;
  assert.equal((await post('/api/money', { op: 'restore', id: nightly }, session)).status, 200);
  await c.cloud.sync();
  assert.deepEqual(c.state.tx.map((t) => t.id).sort(), ['a1', 'a2']);
  assert.equal(c.backups.length, 1);
});

test('back up now; each backup is read back and checked; old ones thinned to weekly and monthly', async () => {
  const session = (await post('/api/login', { pin: PIN })).json.session;
  const now = await post('/api/money', { op: 'backup-now' }, session);
  assert.equal(now.status, 200);
  assert.equal(now.json.backup.kind, 'manual');
  assert.match(now.json.backup.sha, /^[0-9a-f]{64}$/);
  const cfg = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token });
  const list = await listBackups(cfg);
  assert.ok(list[0].checked);
  assert.equal(list[0].total, list[0].records);
  // 31 days on: the ones made today are the first of their week and month, so they stay.
  await pruneBackups(cfg, { now: Date.now() + (KEEP_DAYS + 1) * 86400_000 });
  const left = await listBackups(cfg);
  const earliest = list.reduce((x, y) => (y.at < x.at ? y : x));
  assert.ok(left.some((b) => b.id === earliest.id), 'the first of the week and month stays');
  assert.ok(left.every((b) => b.id === earliest.id || b.kind === 'before-restore'), 'the rest of that day goes');
  // Two and a half years on: nothing is left.
  await pruneBackups(cfg, { now: Date.now() + 900 * 86400_000 });
  assert.equal((await listBackups(cfg)).length, 0);
});

test('the shrink guard: records disappearing protect the last good backup and warn on Telegram', async () => {
  const { fakeTelegram } = await import('../e2e/faketelegram.mjs');
  const tgFake = fakeTelegram();
  await new Promise((r) => tgFake.server.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { MONEY_BOT_TOKEN: 'made-up-token', MONEY_CHAT_ID: '42', FH_TG_API: tgFake.url() });
  try {
    const many = Array.from({ length: 40 }, (_, i) => tx(`g${i}`, 100 + i));
    const a = device({ tx: many });
    await a.cloud.signIn(PIN);
    await a.cloud.sync();
    const first = await cron('backup');
    assert.equal(first.status, 200);
    assert.equal(first.json.backup.shrink, undefined);
    assert.equal(first.json.alerted, undefined, 'nothing to say');
    // 30 of the 40 go (and the two older ones from the tests above).
    const s = structuredClone(a.state);
    const gone = s.tx.slice(0, 30).map((t) => t.id);
    s.tx = s.tx.slice(30);
    for (const id of gone) s.deleted[id] = Date.now();
    a.state = normalizeState(s);
    a.cloud.changed();
    assert.equal((await a.cloud.sync()).hold?.to, a.state.tx.length, 'the device asks first (the delete guard)');
    a.cloud.allowDelete(); // "Yes, I deleted them": the server's nightly guard is the second line
    await a.cloud.sync();
    const cfg = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token });
    const session = (await post('/api/login', { pin: PIN })).json.session;
    const manual = await post('/api/money', { op: 'backup-now' }, session);
    assert.ok(manual.json.backup.shrink, 'the guard tripped');
    const { from, to, kept } = manual.json.backup.shrink;
    assert.ok(from - to >= 30);
    const list = await listBackups(cfg);
    assert.equal(list.find((b) => b.id === kept).keep, true, 'the last good backup is protected');
    assert.match(list[0].note, /records in/);
    // The nightly job says it on Telegram (backupAlert), right away.
    const { backupAlert } = await import('../api/cron.mjs');
    assert.match(backupAlert({ backup: manual.json.backup }), /Records disappeared/);
    assert.match(backupAlert({ backupError: 'Database not reachable' }), /backup of your Money failed/);
    assert.equal(backupAlert({ backup: { id: 'x' } }), '');
    // Protected copies survive the thinning for 2 years.
    await pruneBackups(cfg, { now: Date.now() + 400 * 86400_000 });
    assert.ok((await listBackups(cfg)).some((b) => b.id === kept));
  } finally {
    for (const k of ['MONEY_BOT_TOKEN', 'MONEY_CHAT_ID', 'FH_TG_API']) delete process.env[k];
    tgFake.server.close();
  }
});

test('a restore made on a device: the server keeps a backup of now, and every device takes it', async () => {
  const a = device({ tx: [tx('r1', 100), tx('r2', 200)] });
  await a.cloud.signIn(PIN);
  await a.cloud.sync();
  const b = device();
  await b.cloud.signIn(PIN);
  await b.cloud.sync();
  assert.ok(b.state.tx.some((t) => t.id === 'r1'));
  // Device A restores an older file that has only r1, plus one record the server no longer has.
  const older = normalizeState({ version: SCHEMA_VERSION, tx: [tx('r1', 100), tx('back', 50)] });
  const r = await a.cloud.restoreEverywhere(older);
  assert.ok(r.before, 'how things were just before is a server backup');
  assert.match(r.restore, /^restore-/);
  a.state = older;
  a.cloud.changed();
  await a.cloud.sync();
  assert.deepEqual(a.state.tx.map((x) => x.id).sort(), ['back', 'r1'], 'the restore stays: nothing merged back in');
  await b.cloud.sync();
  assert.ok(!b.state.tx.some((x) => x.id === 'r2'), 'the other device takes it too');
  assert.ok(b.state.tx.some((x) => x.id === 'back'));
  assert.ok(b.backups.length >= 1, 'it backed itself up first');
  // Not Money data: refused, nothing changes.
  const session = (await post('/api/login', { pin: PIN })).json.session;
  const bad = await post('/api/money', { op: 'restore-data', text: '{"hello":1}' }, session);
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /not Money data/);
});

test('the weekly check reads every backup back, finds a damaged one, and does a trial restore', async () => {
  const a = device({ tx: [tx('w1', 100), tx('w2', 200), tx('w3', 300)] });
  await a.cloud.signIn(PIN);
  await a.cloud.sync();
  const session = (await post('/api/login', { pin: PIN })).json.session;
  await post('/api/money', { op: 'backup-now' }, session);
  await post('/api/money', { op: 'backup-now' }, session);
  const cfg = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token });
  let v = await verifyBackups(cfg);
  assert.equal(v.bad.length, 0);
  assert.ok(v.checked >= 2);
  assert.equal(v.drill.ok, true);
  // Damage the older one in the database.
  const [older] = (await listBackups(cfg)).slice(1);
  await run(cfg, [['UPDATE sys_money_backups SET data = ? WHERE id = ?', ['bm90IGd6aXA=', older.id]]]);
  v = (await post('/api/money', { op: 'backup-verify' }, session)).json.verify;
  assert.deepEqual(v.bad.map((b) => b.id), [older.id]);
  assert.equal(v.bad[0].why, 'cannot be read');
  const kept = (await post('/api/money', { op: 'backup-health' }, session)).json.verify;
  assert.equal(kept.bad.length, 1);
  assert.equal((await lastVerify(cfg)).checked, v.checked);
  const { backupAlert } = await import('../api/cron.mjs');
  assert.match(backupAlert({ verify: v }), /weekly check found 1 damaged backup/);
  assert.equal(backupAlert({ verify: { checked: 3, bad: [], drill: { ok: true } } }), '');
  // The nightly job with job=verify runs it too.
  const r = await cron('verify');
  assert.equal(r.json.verify.bad.length, 1);
});

test('the morning job runs the data check on the server copy too', async () => {
  const a = device({ tx: [tx('dc1', 100), { ...tx('dc2', 200), category: 'made-up-gone' }] });
  await a.cloud.signIn(PIN);
  await a.cloud.sync();
  const r = await cron('verify');
  const found = r.json.check.find((x) => x.id === 'missingCategory');
  assert.ok(found && found.count >= 1);
  const { dataAlert } = await import('../api/cron.mjs');
  assert.match(dataAlert(r.json.check), /needs a small tidy-up/);
});

test('the mass-change guard: many records rewritten at once protect the last backup and warn', async () => {
  const { massChanged } = await import('../api/_backups.mjs');
  const mk = (n, f = (t) => t) => ({ tx: Array.from({ length: n }, (_, i) => f({ id: `m${i}`, amount: 100 + i, date: '2026-11-01', type: 'expense', account: 'cash', currency: 'MDL', note: 'x' })) });
  assert.equal(massChanged(mk(200), mk(200, (t) => ({ ...t, note: 'edited' }))), null, 'notes and categories are not the guard\'s business');
  assert.equal(massChanged(mk(200), mk(200, (t) => (['m0', 'm1', 'm2'].includes(t.id) ? { ...t, amount: 1 } : t))), null, 'a few edits are fine');
  assert.deepEqual(massChanged(mk(200), mk(200, (t) => ({ ...t, amount: 0 }))), { changed: 200, of: 200 });
  // Through the real backup: 60 records' amounts zeroed by a "bug".
  const a = device({ tx: Array.from({ length: 60 }, (_, i) => tx(`mz${i}`, 500 + i)) });
  await a.cloud.signIn(PIN);
  await a.cloud.sync();
  const session = (await post('/api/login', { pin: PIN })).json.session;
  await post('/api/money', { op: 'backup-now' }, session);
  const s = structuredClone(a.state);
  for (const t of s.tx) if (t.id.startsWith('mz')) { t.amount = 1; t.updatedAt = Date.now(); }
  a.state = normalizeState(s);
  a.cloud.changed();
  await a.cloud.sync();
  const r = await post('/api/money', { op: 'backup-now' }, session);
  assert.equal(r.json.backup.mass.changed, 60);
  const cfg = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token });
  assert.equal((await listBackups(cfg)).find((b) => b.id === r.json.backup.mass.kept).keep, true);
  const { backupAlert } = await import('../api/cron.mjs');
  assert.match(backupAlert({ backup: r.json.backup }), /Many records changed at once/);
});

test('the locked weekly copy on Telegram: set up with a key from the password, sent, opened with the password', async () => {
  const { fakeTelegram } = await import('../e2e/faketelegram.mjs');
  const { keyFromPassword } = await import('../js/offsite.js');
  const { openWithPin } = await import('../js/cipher.js');
  const tgFake = fakeTelegram();
  await new Promise((r) => tgFake.server.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { MONEY_BOT_TOKEN: 'made-up-token', MONEY_CHAT_ID: '42', FH_TG_API: tgFake.url() });
  try {
    const session = (await post('/api/login', { pin: PIN })).json.session;
    let st = (await post('/api/money', { op: 'offsite-status' }, session)).json;
    assert.equal(st.on, false);
    assert.equal(st.bot, true);
    assert.equal((await post('/api/money', { op: 'offsite-setup', key: { key: 'bad', salt: 'x', iter: 1 } }, session)).status, 400);
    const k = await keyFromPassword('made-up-backup-pass', { iter: 100000 });
    assert.equal((await post('/api/money', { op: 'offsite-setup', key: k }, session)).json.on, true);
    const sent = (await post('/api/money', { op: 'offsite-send' }, session)).json;
    assert.match(sent.sent, /^finance-helper-\d{4}-\d{2}-\d{2}-locked\.json$/);
    assert.equal(tgFake.docs.length, 1);
    const file = tgFake.docs[0].match(/\{"app":"finance-helper"[^\r\n]*\}/)[0];
    assert.ok(!/made-up/.test(file.replace(/"app":"finance-helper"/, '')), 'nothing readable inside');
    const inside = JSON.parse(await openWithPin(JSON.parse(file), 'made-up-backup-pass'));
    assert.ok(Array.isArray(inside.tx) && inside.tx.length > 0, 'the password opens it, with the records');
    st = (await post('/api/money', { op: 'offsite-status' }, session)).json;
    assert.ok(st.lastAt > 0);
    assert.equal(st.lastError, '');
    assert.ok(!('key' in st), 'the key never comes back');
    // The Sunday job sends it too; a Telegram that refuses is kept as the error and announced.
    assert.ok((await cron('offsite')).json.offsite.sent);
    tgFake.revoke('made-up-token');
    const bad = await cron('offsite');
    assert.ok(bad.json.offsiteError);
    assert.ok((await post('/api/money', { op: 'offsite-status' }, session)).json.lastError);
    const { backupAlert } = await import('../api/cron.mjs');
    assert.match(backupAlert({ offsiteError: 'Unauthorized' }), /locked copy could not be sent/);
    assert.equal((await post('/api/money', { op: 'offsite-off' }, session)).json.on, false);
    assert.equal((await post('/api/money', { op: 'offsite-send' }, session)).json.skipped, 'off');
  } finally {
    for (const k of ['MONEY_BOT_TOKEN', 'MONEY_CHAT_ID', 'FH_TG_API']) delete process.env[k];
    tgFake.server.close();
  }
});

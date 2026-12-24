// Phone notifications without Telegram: the server side, with a pretend database and a pretend push service.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { startFakeTurso } from '../e2e/faketurso.mjs';
import { startDevServer } from '../e2e/devserver.mjs';
import { pushStatus, pushOn, queueAlerts, wake, peekMoney, pushAlerts, pushReady } from '../api/_moneypush.mjs';

const SETUP = 'test-setup-key';
const PIN = '2468';
const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
const VAPID = { VAPID_PUBLIC_KEY: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url'), VAPID_PRIVATE_KEY: jwk.d };
const PHONE = 'https://push.example.invalid/send/made-up-phone-1';
let turso; let server; let cfg;

before(async () => {
  turso = await startFakeTurso();
  server = await startDevServer({ env: { TURSO_URL: turso.url, TURSO_TOKEN: turso.token, CRON_SECRET: SETUP, SESSION_SECRET: 'test-session-secret', ...VAPID } });
  cfg = { url: turso.url, token: turso.token, secret: 'x', ok: true };
});
after(async () => { await server?.close(); await turso?.close(); });

const post = (path, body, token) => fetch(`${server.url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

test('each alert is told once; a phone that asked gets woken; gone phones are removed', async () => {
  assert.equal(pushReady(VAPID), true);
  assert.equal(pushReady({}), false);
  await pushOn(cfg, PHONE);
  await assert.rejects(() => pushOn(cfg, 'http://not-https.example/x'));
  assert.equal((await pushStatus(cfg, VAPID)).phones, 1);
  const now = Date.parse('2026-12-24T06:00:00Z');
  const alerts = [{ id: 'bill:r1:2026-12-25:soon', title: 'internet is due tomorrow', body: '250 MDL.' }, { id: 'budget:food:2026-12:80', title: 'Food: 82% of the budget used', body: '' }];
  assert.equal((await queueAlerts(cfg, alerts, now)).length, 2);
  assert.equal((await queueAlerts(cfg, alerts, now + 1000)).length, 0, 'told once');
  const calls = [];
  const okFetch = async (url, init) => { if (String(url).startsWith('https://push.')) { calls.push(init); return { status: 201 }; } return fetch(url, init); };
  assert.equal(await wake(cfg, VAPID, now, okFetch), 1);
  assert.match(calls[0].headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
  assert.equal(calls[0].headers['Content-Length'], '0', 'nothing about your money goes through the push service');
  // The phone asks what is new with its address; a stranger's address gets nothing; later than half an hour, nothing.
  assert.deepEqual((await peekMoney(cfg, PHONE, now + 60000)).map((a) => a.title).sort(), ['Food: 82% of the budget used', 'internet is due tomorrow']);
  assert.deepEqual(await peekMoney(cfg, 'https://push.example.invalid/send/someone-else', now + 60000), []);
  assert.deepEqual(await peekMoney(cfg, PHONE, now + 45 * 60000), []);
  // Nothing new: nobody is woken.
  const again = await pushAlerts(cfg, alerts, VAPID, now + 2000, okFetch);
  assert.deepEqual(again, { new: 0, reached: 0 });
  // The push service says the phone is gone: it is forgotten.
  const goneFetch = async (url, init) => (String(url).startsWith('https://push.') ? { status: 410 } : fetch(url, init));
  await pushAlerts(cfg, [{ id: 'x:1', title: 'One more' }], VAPID, now + 3000, goneFetch);
  assert.equal((await pushStatus(cfg, VAPID)).phones, 0);
});

test('the app turns notifications on with a session; the phone\'s helper peeks without one', async () => {
  await post('/api/login', { setup: SETUP, pin: PIN });
  const session = (await post('/api/login', { pin: PIN })).json.session;
  assert.equal((await post('/api/money', { op: 'push-status' })).status, 401);
  const st = (await post('/api/money', { op: 'push-status' }, session)).json;
  assert.equal(st.ready, true);
  assert.equal(st.key, VAPID.VAPID_PUBLIC_KEY);
  assert.equal((await post('/api/money', { op: 'push-on', endpoint: PHONE }, session)).json.on, true);
  const t = (await post('/api/money', { op: 'push-test' }, session)).json;
  assert.equal(t.new, 1);
  const peek = await post('/api/money', { op: 'push-peek', endpoint: PHONE });
  assert.equal(peek.status, 200);
  assert.ok(peek.json.alerts.some((a) => /Notifications work/.test(a.body)));
  assert.deepEqual((await post('/api/money', { op: 'push-peek', endpoint: 'https://push.example.invalid/other' })).json.alerts, []);
  assert.equal((await post('/api/money', { op: 'push-off', endpoint: PHONE }, session)).json.on, false);
});

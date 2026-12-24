// The web app with its own server (api/*.mjs) on a throwaway local database
// (made-up data): the first visit asks for the PIN and loads Money from the
// server, a record logged on the web reaches a desktop-like client, the
// update card and Import from Life System work. Run: npm run e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, openPage } from './helpers.mjs';
import { startFakeTurso } from './faketurso.mjs';
import { startDevServer } from './devserver.mjs';
import { createCloud } from '../js/cloud.js';
import { normalizeState, SCHEMA_VERSION } from '../js/model.js';

let turso;
let server;
let browser;
const PIN = '5791';

const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const transport = (path, body, token) => fetch(`${server.url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
// Dated today (local), so the Log, which opens on this month, always shows them.
const TODAY = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const tx = (id, amount, note) => ({ id, date: TODAY, type: 'expense', amount, account: 'wallet', category: 'food', note, createdAt: 1, updatedAt: 1 });

function desktopLike(initial) {
  let state = normalizeState({ version: SCHEMA_VERSION, tx: [], ...initial });
  const cloud = createCloud({ transport, store: memStore(), app: { getState: () => state, setState: (s) => { state = s; } } });
  return { cloud, get state() { return state; } };
}

before(async () => {
  turso = await startFakeTurso();
  server = await startDevServer({ env: { TURSO_URL: turso.url, TURSO_TOKEN: turso.token, CRON_SECRET: 'e2e-setup', SESSION_SECRET: 'e2e-secret' } });
  assert.equal((await transport('/api/login', { setup: 'e2e-setup', pin: PIN })).status, 200);
  // The desktop already has Money on the server.
  const desk = desktopLike({ tx: [tx('desk-1', 4200, 'made-up lunch'), tx('desk-2', 1500, 'made-up bus')] });
  await desk.cloud.signIn(PIN);
  assert.equal((await desk.cloud.sync()).ok, true);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
  await turso?.close();
});

test('first visit: sign in with the PIN and Money comes from the server; a web record reaches the desktop', async () => {
  const url = `${server.url}/`;
  const { page, errors, context } = await openPage(browser, url);
  await page.goto(url);
  await page.waitForSelector('[data-testid="cloud-pin"]', { timeout: 15000 });
  await page.fill('[data-testid="cloud-pin"]', '0000');
  await page.click('[data-testid="cloud-pin-go"]');
  await page.waitForFunction(() => /Wrong PIN/.test(document.getElementById('cloud-err')?.textContent || ''));
  await page.fill('[data-testid="cloud-pin"]', PIN);
  await page.click('[data-testid="cloud-pin-go"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="cloud-pin"]'));
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state') || '{}').tx?.some((t) => t.note === 'made-up lunch'), null, { timeout: 15000 });
  await page.evaluate(() => { location.hash = '#log'; });
  await page.waitForFunction(() => document.getElementById('app').innerHTML.includes('made-up lunch'), null, { timeout: 15000 });

  // Log a record on the web: it is sent a few seconds later.
  await page.keyboard.press('n');
  await page.waitForSelector('#tx-amount');
  await page.fill('#tx-amount', '77');
  await page.fill('#tx-note', 'made-up web coffee');
  await page.click('.sheet button[type=submit]');
  const desk = desktopLike();
  await desk.cloud.signIn(PIN);
  let found = false;
  for (let i = 0; i < 30 && !found; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    await desk.cloud.sync();
    found = desk.state.tx.some((t) => t.note === 'made-up web coffee');
  }
  assert.ok(found, 'the web record reached the desktop-like client');

  // The line under the app's name says it is in step (no more "Private & Offline").
  await page.waitForFunction(() => /^Synced /.test(document.querySelector('[data-testid="sync-status"]')?.textContent || ''), null, { timeout: 15000 });

  // A record logged on the desktop shows on the open web page without a reload (it checks when the window comes back).
  desk.state.tx.push(tx('desk-3', 2500, 'made-up desk taxi'));
  desk.cloud.changed();
  assert.equal((await desk.cloud.sync()).ok, true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(() => document.getElementById('app').innerHTML.includes('made-up desk taxi'), null, { timeout: 15000 });

  // A cell changed in the Log table is sent too (it is saved without the record sheet).
  await page.click('[data-view="table"]').catch(() => {});
  await page.waitForSelector('#tx-table');
  // Nothing else is waiting to be sent (switching the view is a change of its own).
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('finance-helper.cloud')).dirtyAt, null, { timeout: 15000 });
  const coffeeId = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === 'made-up web coffee').id);
  await page.fill(`#tx-table tr[data-id="${coffeeId}"] [data-col="note"]`, 'made-up web tea');
  await page.press(`#tx-table tr[data-id="${coffeeId}"] [data-col="note"]`, 'Tab');
  let edited = false;
  for (let i = 0; i < 20 && !edited; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    await desk.cloud.sync();
    edited = desk.state.tx.some((t) => t.note === 'made-up web tea');
  }
  assert.ok(edited, 'the table edit reached the desktop-like client');

  // Settings → Data & backups shows the cloud card as synced.
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.waitForSelector('#app header.top');
  await page.click('[data-act="set-tab"][data-sec="data"]');
  await page.waitForSelector('[data-testid="cloud-card"]');
  assert.match(await page.textContent('[data-testid="cloud-status"]'), /Synced|waiting/);
  // The watchdog: the first good sync found no server backup at all and asked for one, before any click.
  await page.waitForSelector('[data-testid="srv-restore"]', { timeout: 15000 });
  // Server backups: back up now, then it is listed with a Restore button.
  await page.click('[data-testid="srv-backup-now"]');
  await page.waitForSelector('[data-testid="srv-restore"]', { timeout: 15000 });
  await page.waitForFunction(() => /made by you/.test(document.querySelector('[data-testid="srv-backups"]')?.textContent || ''), null, { timeout: 15000 });
  assert.match(await page.textContent('[data-testid="srv-backups"]'), /✓ checked/); // read back and compared after saving
  // The locked weekly copy on Telegram is offered (this test server has no money bot, so it says what it needs).
  assert.match(await page.textContent('[data-testid="offsite"]'), /locked copy on Telegram/);
  // Check all now: every backup read back, and a trial restore of the newest.
  await page.click('[data-testid="srv-verify-now"]');
  await page.waitForFunction(() => /read back whole/.test(document.querySelector('[data-testid="srv-verify"]')?.textContent || ''), null, { timeout: 15000 });
  // Download it to keep, locked with a password.
  await page.click('[data-testid="srv-download"]');
  await page.fill('[data-testid="dl-pw"]', 'made-up-pass');
  await page.fill('[data-testid="dl-pw2"]', 'made-up-pass');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid="dl-go"]')]);
  const { readFileSync } = await import('node:fs');
  const box = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.equal(box.fh, 'enc1', 'the file is locked');
  assert.equal(box.app, 'finance-helper');
  const { openWithPin } = await import('../js/cipher.js');
  const inside = JSON.parse(await openWithPin(box, 'made-up-pass'));
  assert.ok(inside.tx.some((t) => t.note === 'made-up lunch'), 'the password opens it, with your records');
  // A Google Sheet copy: an =IMPORTDATA line whose link gives the records as CSV.
  await page.click('[data-testid="sheet-feed"]');
  await page.waitForSelector('[data-testid="sheet-records"]', { timeout: 15000 });
  const formula = await page.textContent('[data-testid="sheet-records"] code');
  const link = formula.match(/IMPORTDATA\("([^"]+)"\)/)[1].replace(/^https:\/\/[^/]+/, server.url);
  const csv = await (await fetch(link)).text();
  assert.match(csv, /^Date,Type,Amount/);
  assert.match(csv, /made-up lunch/);
  assert.equal((await fetch(link.replace(/s=[^&]+/, 's=wrong'))).status, 404);
  await page.click('.sheet [data-close]');
  // The delete guard: a sync that would remove many records everywhere stops and asks first.
  await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    for (let i = 0; i < 40; i++) ctx.state.tx.push({ id: `guard-${i}`, date: '2026-11-02', type: 'expense', amount: 100 + i, currency: 'MDL', account: 'cash', category: 'food', note: 'made-up guard', createdAt: 1, updatedAt: Date.now() });
    ctx.commit();
  });
  for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 500)); await desk.cloud.sync(); if (desk.state.tx.filter((t) => t.note === 'made-up guard').length === 40) break; }
  await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    const now = Date.now();
    for (const t of ctx.state.tx.filter((x) => x.note === 'made-up guard')) ctx.state.deleted[t.id] = now;
    ctx.state.tx = ctx.state.tx.filter((x) => x.note !== 'made-up guard');
    ctx.commit();
  });
  await page.waitForSelector('[data-testid="hold-keep"]', { timeout: 20000 });
  await page.click('[data-testid="hold-keep"]');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.filter((t) => t.note === 'made-up guard').length === 40, null, { timeout: 20000 });
  await page.waitForTimeout(2000);
  assert.equal(await page.locator('[data-testid="hold-keep"]').count(), 0, 'answered once, not asked again');
  // Payments recorded by themselves from the phone: the link takes a bank message once.
  // Inside the Android app (a stand-in for window.FHAndroid): two steps, the link is handed over.
  await page.evaluate(() => { window.FHAndroid = { setQuiet: (...a) => { window.__quiet = a; }, status: () => JSON.stringify({ listener: true, quiet: { on: true, from: window.__quiet?.[1] ?? 22, to: 8 }, askFirst: true, version: '1.133.0', latest: '1.133.0', waiting: 1, apps: [{ pkg: 'md.madeup.bank', label: 'Made-up Bank', example: 'Plata 10 MDL', on: false, seen: 1 }] }), setCapture: (u) => { window.__cap = u; }, setApp: (p, on) => { window.__app = [p, on]; }, openListenerSettings: () => {}, setWidgetLine: () => {}, setAskFirst: (on) => { window.__ask = on; }, checkUpdate: () => {}, setupStatus: () => JSON.stringify({ listener: true, banks: 0, battery: false, notify: true, capture: true }), fix: (w) => { window.__fix = w; } }; });
  await page.click('[data-testid="phone-pay"]');
  await page.waitForSelector('[data-testid="pp-link"]', { timeout: 15000 });
  assert.match(await page.textContent('[data-testid="pp-android"]'), /Step 1 done[\s\S]*Made-up Bank/);
  await page.check('[data-pp-app="md.madeup.bank"]');
  assert.match(await page.textContent('[data-testid="pp-setup"]'), /Setup check: \d of \d ready[\s\S]*Battery: Unrestricted/);
  await page.click('[data-pp-fix="battery"]');
  assert.equal(await page.evaluate(() => window.__fix), 'battery');
  await page.selectOption('[data-pp-quiet="from"]', '23');
  assert.deepEqual(await page.evaluate(() => window.__quiet), [true, 23, 8]);
  await page.uncheck('[data-pp-ask]');
  assert.equal(await page.evaluate(() => window.__ask), false);
  assert.deepEqual(await page.evaluate(() => window.__app), ['md.madeup.bank', true]);
  assert.match(await page.evaluate(() => window.__cap), /\/api\/capture\?k=/);
  await page.fill('[data-testid="pp-try"]', 'Plata 120,50 MDL la LINELLA, card *9999');
  assert.match(await page.textContent('[data-testid="pp-preview"]'), /Would save: spent 120,50.*Linella/);
  const ppLink = (await page.textContent('[data-testid="pp-link"] code')).replace(/^https:\/\/[^/]+/, server.url);
  const post = (body) => fetch(ppLink, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body }).then((r) => r.json());
  const first = await post('Plata 88,00 MDL la MADE-UP SHOP SRL, card *9999. Sold: 1 000 MDL');
  assert.equal(first.saved, true);
  assert.match(first.text, /88.*Made-Up Shop/);
  assert.equal((await post('Achitare 88.00 MDL MADE-UP SHOP *9999')).saved, false, 'the same payment twice is one record');
  assert.equal((await post('Codul de confirmare 123456')).saved, false);
  const safe = await fetch(`${ppLink}&q=safe`, { method: 'POST', body: '{}' }).then((r) => r.json());
  assert.match(safe.line, /^Safe to spend today: /, 'the Android widget gets today\'s line');
  const alerts = await fetch(`${ppLink}&q=alerts`, { method: 'POST', body: '{}' }).then((r) => r.json());
  assert.ok(Array.isArray(alerts.alerts), 'the Android app gets its alerts');
  const quick = await fetch(ppLink, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quick: '35 made-up tea', at: 1795000000000 }) }).then((r) => r.json());
  assert.equal(quick.saved, true);
  assert.match(quick.text, /35.*made-up tea/);
  const again = await fetch(ppLink, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quick: '35 made-up tea', at: 1795000000000 }) }).then((r) => r.json());
  assert.equal(again.saved, false, 'the same tap sent twice (offline retry) is one record');
  // Ask first: the preview saves nothing; Save with a changed category saves exactly that.
  const pv = await fetch(`${ppLink}&q=preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Plata 64,00 MDL la MADE-UP BAKERY', at: 1795100000000 }) }).then((r) => r.json());
  assert.equal(pv.payment, true);
  assert.equal(pv.amount, 6400);
  assert.ok(pv.categories.length > 1);
  const pick = pv.categories[1].id;
  const ok = await fetch(ppLink, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Plata 64,00 MDL la MADE-UP BAKERY', at: 1795100000000, confirm: true, category: pick }) }).then((r) => r.json());
  assert.equal(ok.saved, true);
  // The notification after a payment: what is left today, Change and Undo; only this phone's own records.
  const act = (body) => fetch(ppLink, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  assert.match(ok.said.title, /^✅ 64.*Made-Up Bakery/);
  assert.match(ok.said.body, /left today|Safe|safe|limit|Bills/);
  const changed = await act({ op: 'change', id: ok.id, amount_set: 6500, note: 'Made-up bread', category: pick });
  assert.match(changed.said.title, /^✅ 65.*Made-up bread/);
  assert.equal((await act({ op: 'undo', id: ok.id })).undone, true);
  assert.equal((await act({ op: 'undo', id: ok.id })).text, 'Already removed.');
  assert.equal((await act({ op: 'undo', id: 'x1' })).undone, undefined);
  assert.equal((await act({ op: 'paid', rule: 'none', date: '2026-12-21' })).saved, false);
  assert.equal((await fetch(ppLink.replace(/k=[^&]+/, 'k=wrong'), { method: 'POST', body: 'Plata 5 MDL' })).status, 404);
  await page.click('.sheet [data-close]');
  // The number pad behind the Android widget: what it offers, and a record from it (sent twice = one record).
  const offer = (await fetch(`${ppLink}&q=pad`, { method: 'POST', body: '{}' }).then((r) => r.json())).pad;
  assert.ok(offer.expense.categories.length > 1 && offer.accounts.length);
  const padBody = { op: 'add', type: 'expense', amount: 4200, category: offer.expense.categories[1].id, account: offer.accounts[0].id, note: 'Made-up tea', back: 0, at: Date.now() - 1000 };
  const p1 = await act(padBody);
  assert.match(p1.said.title, /^✅ 42.*Made-up tea/);
  assert.equal(p1.said.category, padBody.category);
  assert.equal((await act(padBody)).id, p1.id);
  assert.equal((await act({ op: 'undo', id: p1.id })).undone, true);
  assert.equal((await act(padBody)).saved, false, 'taken back: the queue sending it again brings nothing back');
  assert.equal((await act({ op: 'add', amount: 0 })).saved, false);
  // Cash from an ATM is a move to Cash; an advert is not saved, with the reason.
  const cash = await post('Retragere numerar 300 MDL ATM, card *9999');
  assert.equal(cash.saved, true);
  assert.match(cash.text, /300.*Cash withdrawal.*→/);
  const advert = await post('Oferta! Cashback pana la 500 MDL');
  assert.equal(advert.saved, false);
  assert.match(advert.text, /advert/);
  // Caught by the phone, not answered: To check lists them, Save keeps the picked category, Ignore saves nothing.
  await page.evaluate(() => {
    window.__wait = [{ id: 'w1', text: 'Plata 71,00 MDL la MADE-UP KIOSK', at: Date.now() - 60000 }, { id: 'w2', text: 'Plata 72,00 MDL la MADE-UP OTHER', at: Date.now() - 50000 }];
    window.FHAndroid.waiting = () => JSON.stringify(window.__wait);
    window.FHAndroid.waitingDone = (id) => { window.__wait = window.__wait.filter((x) => x.id !== id); };
    location.hash = '#tocheck';
  });
  await page.waitForSelector('[data-testid="ib-phone"]');
  assert.equal(await page.locator('[data-testid="pw-row"]').count(), 2);
  const picked = await page.locator('[data-id="w1"] [data-ib="category"] option').nth(2).getAttribute('value');
  await page.selectOption('[data-id="w1"] [data-ib="category"]', picked);
  // A sync may redraw the page between your pick and Save: the pick stays.
  await page.evaluate(async () => { const { ctx } = await import('./js/ctx.js'); ctx.render(); });
  assert.equal(await page.inputValue('[data-id="w1"] [data-ib="category"]'), picked);
  await page.click('[data-id="w1"] [data-testid="pw-save"]');
  await page.click('[data-id="w2"] [data-testid="pw-ignore"]');
  assert.equal(await page.locator('[data-testid="ib-phone"]').count(), 0, 'both answered');
  const kept = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.filter((t) => /Made-Up (Kiosk|Other)/.test(t.note)).map((t) => [t.note, t.amount, t.category]));
  assert.deepEqual(kept, [['Made-Up Kiosk', 7100, picked]]);
  await page.evaluate(() => { location.hash = '#settings'; });
  // Data & health: the server's space and how long it lasts, and the checks.
  await page.click('[data-act="set-tab"][data-sec="health"]');
  await page.waitForSelector('[data-testid="data-health"]');
  await page.waitForFunction(() => /of 5\.0 GB/.test(document.querySelector('[data-testid="dh-space"]')?.textContent || ''), null, { timeout: 15000 });
  assert.match(await page.textContent('[data-testid="dh-space"]'), /Lasts (more than 100 years|about)/);
  assert.match(await page.textContent('[data-testid="dh-check-sync"]'), /In sync|waiting/);
  // About & updates: the web build's update card.
  await page.click('[data-act="set-tab"][data-sec="about"]');
  assert.match(await page.textContent('#update-card'), /Up to date \(v\d+\.\d+\.\d+\)/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Import from Life System: preview, back up and merge (nothing deleted)', async () => {
  const url = `${server.url}/`;
  const { page, errors, context } = await openPage(browser, url);
  await page.goto(url);
  // Skip signing in this time.
  await page.waitForSelector('[data-testid="cloud-pin"]', { timeout: 15000 });
  await page.click('.sheet [data-close].btn');
  const dir = mkdtempSync(join(tmpdir(), 'life-'));
  const file = join(dir, 'life-system-money-2026-11-19.json');
  writeFileSync(file, JSON.stringify({ version: SCHEMA_VERSION, settings: {}, tx: [tx('life-1', 9900, 'made-up from Life'), tx('life-2', 300, 'made-up gum')], people: [] }));
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.waitForSelector('#app header.top');
  // The import card lives in Settings → Data & backups; the file input is the same wherever the card is drawn.
  await page.click('[data-act="set-tab"][data-sec="data"]');
  await page.waitForSelector('[data-testid="life-import-file"]', { state: 'attached', timeout: 10000 });
  await page.setInputFiles('[data-testid="life-import-file"]', file);
  await page.waitForSelector('[data-testid="life-import-preview"]');
  const preview = await page.textContent('[data-testid="life-import-preview"]');
  assert.match(preview, /New records to add\s*2/);
  page.on('download', () => {}); // the web backup file
  await page.click('[data-testid="life-import-go"]');
  await page.evaluate(() => { location.hash = '#log'; });
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state') || '{}').tx?.some((t) => t.note === 'made-up from Life'), null, { timeout: 10000 });
  await page.waitForFunction(() => document.getElementById('app').innerHTML.includes('made-up from Life'), null, { timeout: 10000 });
  // Not syncing: the line under the name says so and a click opens the sign-in.
  assert.equal(await page.textContent('[data-testid="sync-status"]'), 'Not synced · Sign in');
  await page.click('[data-testid="sync-status"]');
  await page.waitForSelector('[data-testid="cloud-pin"]');
  await page.click('.sheet [data-close].btn');
  // Money is here but not syncing: the next visit asks once to keep this device in step.
  await page.waitForTimeout(600); // the save waits a moment to group changes
  const page2 = await context.newPage();
  await page2.goto(url);
  await page2.waitForSelector('[data-testid="cloud-pin"]', { timeout: 15000 });
  assert.match(await page2.textContent('.sheet h3'), /Keep this device in step/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('fingerprint sign-in: set it up after the PIN, then sign in with it (virtual reader)', async () => {
  // Passkeys need a site name, not an IP address: the same server as localhost.
  const url = `${server.url.replace('127.0.0.1', 'localhost')}/`;
  const { page, errors, context } = await openPage(browser, url);
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
  await page.goto(url);
  await page.waitForSelector('[data-testid="cloud-pin"]', { timeout: 15000 });
  assert.equal(await page.$('[data-testid="pk-signin"]'), null, 'no fingerprint button before one is set up');
  await page.fill('[data-testid="cloud-pin"]', PIN);
  await page.click('[data-testid="cloud-pin-go"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="cloud-pin"]'));
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.waitForSelector('#app header.top');
  await page.click('[data-act="set-tab"][data-sec="data"]');
  await page.click('[data-testid="pk-setup"]');
  await page.waitForSelector('[data-testid="pk-on"]', { timeout: 15000 });
  // It is listed under Devices.
  await page.click('[data-testid="cloud-devices"]');
  await page.waitForSelector('[data-testid="passkey-list"]');
  assert.match(await page.textContent('[data-testid="passkey-list"]'), /this device/);
  await page.click('.sheet [data-close]');
  // Sign out, reload: the sign-in sheet offers the fingerprint first, and it works.
  await page.click('[data-act="cloud-signout"]');
  await page.reload();
  await page.waitForSelector('[data-testid="pk-signin"]', { timeout: 15000 });
  await page.click('[data-testid="pk-signin"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="pk-signin"]'), null, { timeout: 15000 });
  await page.waitForFunction(() => !!JSON.parse(localStorage.getItem('finance-helper.cloud') || '{}').session, null, { timeout: 15000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('Erase all data on a device that syncs: only this device is erased, the others keep everything', async () => {
  // Another device sets a spending limit and syncs it.
  const desk = desktopLike();
  await desk.cloud.signIn(PIN);
  await desk.cloud.sync();
  desk.state.settings.limit = { on: true, amount: 800000 };
  desk.state.settings.changedAt = { ...(desk.state.settings.changedAt || {}), limit: Date.now() };
  desk.state.settings.updatedAt = Date.now();
  desk.cloud.changed();
  assert.equal((await desk.cloud.sync()).ok, true);
  const before = desk.state.tx.length;
  assert.ok(before >= 2);

  const url = `${server.url}/`;
  const { page, context } = await openPage(browser, url);
  await page.goto(url);
  await page.waitForSelector('[data-testid="cloud-pin"]', { timeout: 15000 });
  await page.fill('[data-testid="cloud-pin"]', PIN);
  await page.click('[data-testid="cloud-pin-go"]');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state') || '{}').settings?.limit?.on === true, null, { timeout: 15000 });

  await page.evaluate(() => { location.hash = '#settings'; });
  await page.waitForSelector('#app header.top');
  await page.click('[data-act="set-tab"][data-sec="about"]');
  await page.waitForSelector('#danger-unlock-cb');
  await page.check('#danger-unlock-cb');
  await page.click('#btn-danger-wipe');
  await page.waitForSelector('[data-testid="wipe-sync-note"]');
  await page.fill('#wipe-confirm-input', 'ERASE');
  await page.click('#wipe-go');
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('finance-helper.cloud') || '{}').session);
  await page.waitForFunction(() => (JSON.parse(globalThis.__fhStore.getItem('finance-helper.state') || '{}').tx || []).length === 0);

  // Time for anything this device would have sent, then the other device looks.
  await new Promise((r) => setTimeout(r, 6000));
  await desk.cloud.sync();
  assert.equal(desk.state.tx.length, before, 'the records are still there');
  assert.deepEqual(desk.state.settings.limit, { on: true, amount: 800000 }, 'and so is the spending limit');
  await context.close();
});

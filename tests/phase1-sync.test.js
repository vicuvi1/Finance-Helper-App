// Phase 1 sync tests: receipts cloud storage (api/_receipts.mjs + api/money.mjs),
// coach chat slimming & merging, synced Money notebook & pinned Home cards.
// Made-up data only.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeTurso } from '../e2e/faketurso.mjs';
import { startDevServer } from '../e2e/devserver.mjs';
import { defaultState } from '../js/model.js';
import { mergeStates, toCloud } from '../js/sync.js';
import { settingsBase, stampSettings } from '../js/settingstamp.js';
import { addToNotebook, notebook, removeFromNotebook } from '../js/coachlinks.js';
import { slimChatsForSync, mergeCoachChats, migrateNotebook, notebookTarget, pinnedCardsOf } from '../js/coachsync.js';
import { receiptStatus, notInDrive, bytesToB64, b64ToBytes } from '../js/receipts.js';
import { receiptLink } from '../js/accountant.js';
import { resetReceiptsTableReady } from '../api/_receipts.mjs';

let turso;
let server;
let token = '';

before(async () => {
  resetReceiptsTableReady();
  turso = await startFakeTurso();
  server = await startDevServer({ env: { TURSO_URL: turso.url, TURSO_TOKEN: turso.token, CRON_SECRET: 'k1', SESSION_SECRET: 's1' } });
  const r = await fetch(`${server.url}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setup: 'k1', pin: '2468' }),
  });
  const j = await r.json();
  token = j.session;
});

after(async () => {
  await server?.close();
  await turso?.close();
});

const post = (body) => fetch(`${server.url}/api/money`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, json: await r.json() }));

test('receipts cloud API: put, list, get, delete and validation', async () => {
  const bytes = new TextEncoder().encode('fake-jpeg-receipt-bytes');
  const b64 = bytesToB64(bytes);
  assert.deepEqual(new Uint8Array(b64ToBytes(b64)), bytes);

  const bad = await post({ op: 'receipt-put', receipt: { rid: 'bad', mime: 'image/jpeg', b64 } });
  assert.equal(bad.status, 400);

  const put = await post({
    op: 'receipt-put',
    receipt: { rid: 'r-test123', txId: 't1', date: '2026-12-10', note: 'Groceries', name: 'shop.jpg', mime: 'image/jpeg', size: bytes.byteLength, b64 },
  });
  assert.equal(put.status, 200);
  assert.equal(put.json.cloud, true);

  const list = await post({ op: 'receipt-list' });
  assert.equal(list.status, 200);
  assert.equal(list.json.receipts.length, 1);
  assert.equal(list.json.receipts[0].rid, 'r-test123');
  assert.equal(list.json.receipts[0].deleted, false);

  const got = await post({ op: 'receipt-get', rid: 'r-test123' });
  assert.equal(got.status, 200);
  assert.equal(got.json.receipt.b64, b64);

  const del = await post({ op: 'receipt-del', rid: 'r-test123' });
  assert.equal(del.status, 200);
  assert.equal(del.json.deleted, true);

  const listAfter = await post({ op: 'receipt-list' });
  assert.equal(listAfter.json.receipts[0].deleted, true);
});

test('receiptStatus and accountant receiptLink recognize synced cloud receipts', () => {
  const idx = { 'r-1': { name: 'bill.jpg', cloud: true }, 'r-2': { name: 'local.jpg', local: true } };
  assert.equal(receiptStatus(idx, 'r-1'), 'cloud');
  assert.equal(receiptStatus(idx, 'r-2'), 'local');
  const st = defaultState();
  st.tx.push({ id: 't1', type: 'expense', amount: 5000, date: '2026-12-10', receipts: ['r-1', 'r-2'] });
  assert.equal(notInDrive(st, idx), 1);
  assert.match(receiptLink(idx, 'r-1').text, /Finance cloud/);
});

test('coachsync: slims images/thinking blocks and merges chats with tombstones', () => {
  const raw = [{
    id: 'c1',
    title: 'Budget check',
    at: '2026-12-18',
    updatedAt: 200,
    messages: [{ who: 'you', text: 'Check this', image: 'data:image/png;base64,HUGE' }, { who: 'coach', text: 'Looks good.' }],
    history: [{ role: 'user', content: [{ type: 'image', data: 'HUGE' }, { type: 'text', text: 'Check this' }] }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'Looks good.' }] }],
    proposals: [],
  }];
  const slim = slimChatsForSync(raw, 200);
  assert.equal(slim.length, 1);
  assert.equal(slim[0].messages[0].image, undefined);
  assert.equal(slim[0].messages[0].hasImage, true);
  assert.equal(slim[0].history[0].content.length, 1);
  assert.equal(slim[0].history[1].content.length, 1);

  const remote = [
    { id: 'c1', title: 'Budget check (edited)', at: '2026-12-18', updatedAt: 300, messages: [{ who: 'you', text: 'Newer' }], proposals: [], history: [] },
    { id: 'c2', title: 'Deleted chat', at: '2026-12-17', updatedAt: 100, messages: [{ who: 'you', text: 'Old' }], proposals: [], history: [] },
  ];
  const merged = mergeCoachChats(slim, remote, { c2: 500 });
  assert.deepEqual(merged.map((c) => c.id), ['c1']);
  assert.equal(merged[0].title, 'Budget check (edited)');
});

test('sync.js merges synced notebook, coachChats, and pinnedCards across two devices', () => {
  const devA = defaultState();
  devA.meta.notebook = [{ id: 'nb-legacy', at: 100, title: 'Old note', text: 'Legacy', cards: [] }];
  devA.meta.pinnedCards = [{ kind: 'month' }];
  assert.equal(migrateNotebook(devA, 100), true);
  assert.equal(devA.meta.notebook, undefined);
  assert.equal(pinnedCardsOf(devA).length, 1);

  let baseA = settingsBase(devA);
  addToNotebook(notebookTarget(devA), { title: 'From A', text: 'Save more' }, 1000);
  devA.settings.coachChats = slimChatsForSync([{ id: 'chatA', title: 'A chat', at: '2026-12-18', updatedAt: 1000, messages: [{ who: 'you', text: 'Hi' }], proposals: [], history: [] }], 1000);
  baseA = stampSettings(devA, baseA, 1000);

  const devB = defaultState();
  let baseB = settingsBase(devB);
  addToNotebook(notebookTarget(devB), { title: 'From B', text: 'Cut coffee' }, 1200);
  devB.settings.coachChats = slimChatsForSync([{ id: 'chatB', title: 'B chat', at: '2026-12-18', updatedAt: 1200, messages: [{ who: 'you', text: 'Yo' }], proposals: [], history: [] }], 1200);
  baseB = stampSettings(devB, baseB, 1200);

  const merged = mergeStates(devA, toCloud(devB, 'devB', 1200)).state;
  assert.equal(notebook(merged.settings).length, 3);
  assert.deepEqual(merged.settings.coachChats.map((c) => c.id).sort(), ['chatA', 'chatB']);
  assert.equal(merged.settings.pinnedCards.length, 1);

  // Deleting a notebook entry on A propagates to merged state.
  const baseM = settingsBase(merged);
  removeFromNotebook(merged.settings, 'nb-legacy');
  stampSettings(merged, baseM, 2000);
  const afterDel = mergeStates(devA, toCloud(merged, 'devM', 2000)).state;
  assert.equal(notebook(afterDel.settings).some((e) => e.id === 'nb-legacy'), false);
});

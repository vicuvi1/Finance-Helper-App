// Regression tests for client sync restore safety, apiStream fallback, store encryption/wipe safety, and integrity checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloud } from '../js/cloud.js';
import { enableEncryption, save, wipeStore, flush } from '../js/store.js';
import { dataCheck } from '../js/integrity.js';
import { defaultState, normalizeState, SCHEMA_VERSION } from '../js/model.js';

const KEY = 'finance-helper.state';
const ENC = 'finance-helper.enc';
const HEAD = 'finance-helper.head';

const memStore = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

test('cloud.js defers cfg.restore until state lands so a concurrent edit cannot undo a server restore', async () => {
  const serverData = {
    version: SCHEMA_VERSION,
    tx: [{ id: 'keep1', date: '2026-11-01', type: 'expense', amount: 500, currency: 'MDL', account: 'cash', category: 'food', note: 'restored', createdAt: 1, updatedAt: 1 }],
    settings: defaultState().settings,
    deleted: {},
  };
  const pushedTexts = [];
  const transport = async (path, body) => {
    if (path === '/api/money' && body.op === 'read') {
      return { status: 200, json: { raw: JSON.stringify({ savedAt: 200, editedAt: 200, data: serverData, restore: 'restore-abc' }) } };
    }
    if (path === '/api/money' && body.op === 'push') {
      pushedTexts.push(body.text || '');
      return { status: 200, json: { raw: JSON.stringify({ savedAt: 201, editedAt: 201, data: serverData, restore: 'restore-abc' }), changed: false, editedAt: 201 } };
    }
    return { status: 200, json: {} };
  };
  const cfgStore = memStore();
  // Already synced previously (okAt > 0), currently holding pre-restore record `old1`.
  cfgStore.setItem('finance-helper.cloud', JSON.stringify({ session: 'hdr.sig', okAt: 100, restore: '' }));
  let state = normalizeState({
    version: SCHEMA_VERSION,
    tx: [
      { id: 'keep1', date: '2026-11-01', type: 'expense', amount: 500, currency: 'MDL', account: 'cash', category: 'food', note: 'restored', createdAt: 1, updatedAt: 1 },
      { id: 'old1', date: '2026-11-02', type: 'expense', amount: 900, currency: 'MDL', account: 'cash', category: 'food', note: 'should go away', createdAt: 2, updatedAt: 2 },
    ],
  });
  let backupCalls = 0;
  const cloud = createCloud({
    transport,
    store: cfgStore,
    app: {
      getState: () => state,
      setState: (s) => { state = s; },
      backup: async () => {
        backupCalls++;
        // Simulate a concurrent edit happening during backup on the first restore attempt.
        if (backupCalls === 1) cloud.changed();
      },
    },
  });
  const first = await cloud.sync();
  assert.equal(first.again, true, 'first round defers due to concurrent edit');
  assert.ok(pushedTexts.every((t) => !t.includes('old1')), 'pre-restore record old1 was never pushed');
  // Second round MUST still apply the restore and remove old1!
  const second = await cloud.sync();
  assert.equal(second.ok, true);
  assert.deepEqual(state.tx.map((t) => t.id), ['keep1'], 'restore applied on retry; old1 is gone');
  assert.ok(pushedTexts.every((t) => !t.includes('old1')), 'old1 never leaked back to server');
});

test('cloud.apiStream rewrites op:stream to op:call when streamTransport is null (Desktop)', async () => {
  let seenBody = null;
  const cloud = createCloud({
    transport: async (_path, body) => { seenBody = body; return { status: 200, json: { status: 200, json: { content: [] } } }; },
    streamTransport: null,
    store: memStore(),
    app: { getState: () => defaultState(), setState: () => {} },
  });
  const res = await cloud.apiStream('/api/ai', { op: 'stream', provider: 'claude', model: 'claude-sonnet-5-5', body: {} }, () => {});
  assert.equal(seenBody.op, 'call', 'must downgrade op:stream to op:call when no streaming transport exists');
  assert.equal(res.status, 200);
});

test('enableEncryption leaves plaintext KEY intact if sealed read-back verification fails', async () => {
  const s = defaultState();
  s.tx.push({ id: 't1', date: '2026-11-01', type: 'expense', amount: 100, currency: 'MDL', account: 'cash', category: 'food', note: 'x', createdAt: 1, updatedAt: 1 });
  const backing = new Map();
  backing.set(KEY, JSON.stringify(s));
  const faultyStorage = {
    getItem: (k) => (k === ENC && backing.has(ENC) ? '{"broken":true}' : backing.get(k) ?? null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
    flush: async () => {},
  };
  await assert.rejects(enableEncryption(s, '1234', { storage: faultyStorage, iter: 1000 }));
  assert.ok(backing.has(KEY), 'plaintext KEY must remain intact on failed verification');
  assert.equal(backing.has(HEAD), false, 'HEAD must not be written before verification passes');
  assert.equal(backing.has(ENC), false, 'bad ENC is rolled back');
});

test('wipeStore cancels in-flight encrypted save so ENC cannot resurrect after reset', async () => {
  const s = defaultState();
  const storage = memStore();
  await enableEncryption(s, '1234', { storage, iter: 1000 });
  // Trigger an encrypted save, then wipe immediately before the async seal settles.
  save(s, storage);
  wipeStore(storage);
  await flush();
  assert.equal(storage.getItem(ENC), null, 'ENC must stay deleted after wipeStore');
  assert.equal(storage.getItem(HEAD), null, 'HEAD must stay deleted after wipeStore');
});

test('integrity deletedLive ignores legitimately restored records whose updatedAt is newer than tombstone', () => {
  const s = defaultState();
  s.tx.push(
    { id: 'restored', date: '2026-11-01', type: 'expense', amount: 100, currency: 'MDL', account: 'cash', category: 'food', note: 'ok', createdAt: 1, updatedAt: 500 },
    { id: 'stale', date: '2026-11-01', type: 'expense', amount: 100, currency: 'MDL', account: 'cash', category: 'food', note: 'bad', createdAt: 1, updatedAt: 100 },
  );
  s.deleted = { restored: 200, stale: 300 };
  const found = dataCheck(s).find((x) => x.id === 'deletedLive');
  assert.ok(found, 'stale record with newer tombstone is still flagged');
  assert.deepEqual(found.ids, ['stale'], 'restored record with newer updatedAt is not falsely flagged');
});

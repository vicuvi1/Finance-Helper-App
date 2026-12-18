// Receipts on records (Money v2 phase 3, plan D6). Finance Helper never keeps
// or uploads the file itself: it hands it to Life System (the page it runs
// in, same origin), which keeps a copy on this device (IndexedDB
// life-receipts) and uploads it straight to the owner's Google Drive
// ("Life System/Receipts/YYYY-MM", drive.file). The record keeps only the
// receipt ids (t.receipts = ['r-…']); names, sizes and Drive ids live in
// Life's own setting money_receipts, outside Finance's data.
//
// Outside Life System (Finance on its own, since 1.167.0) the file is kept on
// this device only (IndexedDB fh-receipts, photos shrunk to 1600px); the
// record still keeps only the id. Reports → Receipts shows them all.

import { touch, uid } from './model.js';

export const MAX_RECEIPT_BYTES = 20 * 1024 * 1024;
export const RECEIPT_TYPES = /^(image\/(jpeg|png|webp|heic|heif|gif)|application\/pdf)$/;

export const newReceiptId = () => `r-${uid()}`;
export const receiptIds = (t) => (Array.isArray(t?.receipts) ? t.receipts.filter((r) => typeof r === 'string') : []);

// Adds a receipt id to a record (touched, so it wins in a sync). Returns false
// when it was already there.
export function addReceiptId(t, rid, now = Date.now()) {
  const ids = receiptIds(t);
  if (ids.includes(rid)) return false;
  t.receipts = [...ids, rid];
  touch(t, now);
  return true;
}

// Takes a receipt off a record only (the file stays on this device and in Drive).
export function removeReceiptId(t, rid, now = Date.now()) {
  const ids = receiptIds(t);
  if (!ids.includes(rid)) return false;
  const left = ids.filter((x) => x !== rid);
  if (left.length) t.receipts = left; else delete t.receipts;
  touch(t, now);
  return true;
}

// 'drive' (backed up in Drive), 'cloud' (synced to your Finance server), 'local'
// (on this device, waiting for sync), 'gone' (removed) or 'unknown'.
export function receiptStatus(index, rid) {
  const r = index?.[rid];
  if (!r) return 'unknown';
  if (r.gone) return 'gone';
  if (r.driveId) return 'drive';
  if (r.cloud) return 'cloud';
  return 'local';
}

// Receipts on records that are not backed up yet (for the warning line).
export function notInDrive(state, index) {
  let n = 0;
  for (const t of state.tx) for (const rid of receiptIds(t)) {
    const st = receiptStatus(index, rid);
    if (st !== 'drive' && st !== 'cloud' && st !== 'gone') n++;
  }
  return n;
}

export function checkFile(file) {
  if (!file) return 'No file picked';
  if (!RECEIPT_TYPES.test(file.type || '')) return 'A receipt is a photo (JPEG, PNG, WebP, HEIC) or a PDF';
  if (file.size > MAX_RECEIPT_BYTES) return 'That file is over 20 MB';
  return null;
}

// ---------- Talking to Life System ----------

// Inside Life System = framed by a page of the same origin (index.html sets data-in-life).
export const inLife = () => {
  try { return typeof document !== 'undefined' && document.documentElement.dataset.inLife === '1'; } catch { return false; }
};

let index = {};
const listeners = new Set();
export const receiptIndex = () => index;
export function onIndex(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function setIndex(items) {
  if (!items || typeof items !== 'object') return;
  index = { ...index, ...items };
  for (const fn of listeners) { try { fn(index); } catch { /* a screen gone */ } }
}

const waiting = new Map();
let listening = false;
function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || e.data.type !== 'LIFE_FINANCE_RECEIPT') return;
    const d = e.data;
    if (d.items) setIndex(d.items);
    const w = d.req && waiting.get(d.req);
    if (w) { waiting.delete(d.req); clearTimeout(w.timer); if (d.ok) w.ok(d); else w.no(new Error(d.error || 'Life System could not do that')); }
  });
}

// ---------- On this device (Finance on its own) ----------

const DB = 'fh-receipts';
function db() {
  return new Promise((ok, no) => {
    if (typeof indexedDB === 'undefined') return no(new Error('This browser cannot keep files'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'rid' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error || new Error('Could not open the receipts store'));
  });
}
async function store(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const tx = d.transaction('files', mode);
    const req = fn(tx.objectStore('files'));
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = () => no(tx.error);
  });
}
const meta = (f) => ({ name: f.name, mime: f.mime, size: f.size, txId: f.txId, date: f.date, local: true, ...(f.cloud ? { cloud: true } : {}) });

// ---------- Cloud sync bridge (signed-in Finance server) ----------

let cloudApi = null;
let syncBusy = null;
/** Connected by js/standalone.js: fn(op, payload) → Promise<json>, or null when signed out. */
export function setReceiptCloud(fn) { cloudApi = typeof fn === 'function' ? fn : null; }
export const hasReceiptCloud = () => !!cloudApi;

export function bytesToB64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined') return Buffer.from(arr).toString('base64');
  let bin = '';
  for (let i = 0; i < arr.length; i += 0x8000) bin += String.fromCharCode(...arr.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function b64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') { const b = Buffer.from(b64, 'base64'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

const MAX_CLOUD_BYTES = 2_500_000;
async function pushOneToCloud(f) {
  if (!cloudApi || !f?.bytes || f.bytes.byteLength > MAX_CLOUD_BYTES) return false;
  await cloudApi('receipt-put', {
    receipt: { rid: f.rid, txId: f.txId || '', date: f.date || '', note: f.note || '', name: f.name || 'receipt', mime: f.mime || 'image/jpeg', size: f.size || f.bytes.byteLength, b64: bytesToB64(f.bytes), updatedAt: f.added || Date.now() },
  });
  f.cloud = true;
  await store('readwrite', (os) => os.put(f)).catch(() => null);
  setIndex({ [f.rid]: meta(f) });
  return true;
}

/** Syncs local receipts up to the server and pulls the server's index (deletions propagate too). */
export async function syncReceipts() {
  if (inLife() || !cloudApi) return { ok: false, uploaded: 0, remote: 0 };
  if (syncBusy) return syncBusy;
  syncBusy = (async () => {
    let uploaded = 0;
    const localAll = await store('readonly', (os) => os.getAll()).catch(() => []);
    const localById = new Map((localAll || []).map((f) => [f.rid, f]));
    const listRes = await cloudApi('receipt-list', {});
    const remoteList = Array.isArray(listRes?.receipts) ? listRes.receipts : [];
    const remoteById = new Map(remoteList.map((r) => [r.rid, r]));
    const items = {};
    for (const r of remoteList) {
      if (r.deleted) {
        if (localById.has(r.rid)) await store('readwrite', (os) => os.delete(r.rid)).catch(() => null);
        items[r.rid] = { gone: true };
      } else {
        const loc = localById.get(r.rid);
        if (loc && !loc.cloud) { loc.cloud = true; await store('readwrite', (os) => os.put(loc)).catch(() => null); }
        items[r.rid] = { name: r.name, mime: r.mime, size: r.size, txId: r.txId, date: r.date, cloud: true, local: !!loc };
      }
    }
    for (const f of localAll || []) {
      const rem = remoteById.get(f.rid);
      if (rem?.deleted) continue;
      if (!rem) {
        try {
          if (await pushOneToCloud(f)) uploaded++;
          else items[f.rid] = meta(f);
        } catch { items[f.rid] = meta(f); }
      }
    }
    if (Object.keys(items).length) setIndex(items);
    return { ok: true, uploaded, remote: remoteList.filter((r) => !r.deleted).length };
  })().finally(() => { syncBusy = null; });
  return syncBusy;
}

// A photo over 1 MB is shrunk to 1600px on its longest side (JPEG), so many fit on the device.
async function shrink(file, bytes) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || bytes.byteLength < 1024 * 1024 || typeof createImageBitmap !== 'function') return { bytes, mime: file.type };
  try {
    const bmp = await createImageBitmap(new Blob([bytes], { type: file.type }));
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size < bytes.byteLength ? { bytes: await blob.arrayBuffer(), mime: 'image/jpeg' } : { bytes, mime: file.type };
  } catch { return { bytes, mime: file.type }; }
}

async function keepLocal(t, file, bytes) {
  const s = await shrink(file, bytes);
  const f = { rid: newReceiptId(), txId: t.id, date: t.date, note: t.note || '', name: file.name || 'receipt', mime: s.mime, bytes: s.bytes, size: s.bytes.byteLength, added: Date.now(), cloud: false };
  await store('readwrite', (os) => os.put(f));
  setIndex({ [f.rid]: meta(f) });
  if (cloudApi) pushOneToCloud(f).catch(() => null);
  return f.rid;
}

// Every receipt kept on this device (without the bytes), newest first.
export async function localReceipts() {
  if (inLife()) return [];
  const all = await store('readonly', (os) => os.getAll()).catch(() => []);
  const items = {};
  for (const f of all || []) items[f.rid] = meta(f);
  setIndex(items);
  return (all || []).map((f) => ({ rid: f.rid, ...meta(f), added: f.added })).sort((a, b) => b.added - a.added);
}

// A small picture URL for the gallery (caller revokes it).
export async function receiptURL(rid) {
  const r = await openReceipt(rid);
  return { url: URL.createObjectURL(new Blob([r.bytes], { type: r.mime || 'application/octet-stream' })), mime: r.mime, name: r.name };
}

// Deletes a receipt kept on this device (and on the cloud server when signed in).
export async function deleteLocal(rid) {
  await store('readwrite', (os) => os.delete(rid));
  if (cloudApi) await cloudApi('receipt-del', { rid }).catch(() => null);
  index = { ...index, [rid]: { gone: true } };
  for (const fn of listeners) { try { fn(index); } catch { /* gone */ } }
}

function ask(action, payload, { timeout = 20000, transfer } = {}) {
  listen();
  return new Promise((ok, no) => {
    if (!inLife()) return no(new Error('Receipts work inside Life System'));
    const req = `rq-${uid()}`;
    const timer = setTimeout(() => { waiting.delete(req); no(new Error('Life System did not answer')); }, timeout);
    waiting.set(req, { ok, no, timer });
    try { window.parent.postMessage({ type: 'LIFE_SYSTEM_BRIDGE', action, payload: { ...payload, req } }, location.origin, transfer || []); } catch (err) { clearTimeout(timer); waiting.delete(req); no(err); }
  });
}

// Hands a file to Life System. Resolves with the new receipt id once Life
// has kept it on this device (the Drive upload follows by itself).
export async function sendReceipt(t, file) {
  const bad = checkFile(file);
  if (bad) throw new Error(bad);
  const bytes = await file.arrayBuffer();
  if (!inLife()) return keepLocal(t, file, bytes);
  const rid = newReceiptId();
  const r = await ask('FINANCE_RECEIPT_ADD', { rid, txId: t.id, date: t.date, note: t.note || '', name: file.name || 'receipt', mime: file.type, bytes }, { timeout: 30000 });
  return r.rid || rid;
}

// What Life or Cloud Sync knows about these receipts (status, names, Drive/cloud ids).
export async function refreshIndex(ids) {
  if (!inLife()) {
    await localReceipts().catch(() => null);
    if (cloudApi) await syncReceipts().catch(() => null);
    return index;
  }
  const r = await ask('FINANCE_RECEIPT_INDEX', { ids: ids || null }).catch(() => null);
  return r ? index : index;
}

// The file for viewing: from this device, or downloaded from your Finance server / Drive.
export async function openReceipt(rid) {
  if (inLife()) return ask('FINANCE_RECEIPT_OPEN', { rid }, { timeout: 60000 });
  const f = await store('readonly', (os) => os.get(rid)).catch(() => null);
  if (f && f.bytes) return f;
  if (cloudApi) {
    const res = await cloudApi('receipt-get', { rid });
    const r = res?.receipt;
    if (r && !r.deleted && r.b64) {
      const bytes = b64ToBytes(r.b64);
      const cached = { rid: r.rid, txId: r.txId || '', date: r.date || '', note: r.note || '', name: r.name || 'receipt', mime: r.mime || 'image/jpeg', bytes, size: bytes.byteLength, added: r.updatedAt || Date.now(), cloud: true };
      await store('readwrite', (os) => os.put(cached)).catch(() => null);
      setIndex({ [cached.rid]: meta(cached) });
      return cached;
    }
  }
  throw new Error('This receipt was added on another device');
}
// Sign in to Google again with Drive (only the app's own files).
export const connectDrive = () => ask('FINANCE_RECEIPT_CONNECT', {}, { timeout: 180000 });

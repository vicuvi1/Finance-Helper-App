// Backup places in the browser, apart from the server (js/screens/backups.js uses them):
//   folder    a folder on this computer you pick once (Chrome and Edge on a computer:
//             the File System Access API). A OneDrive, Dropbox or Google Drive folder works
//             best: the file then also leaves the computer. One file a day,
//             finance-helper-YYYY-MM-DD.json, thinned like the desktop's (js/backups.js
//             toPrune: 30 days, then one a month for 2 years). Every file is read back
//             after writing and compared with what was written.
//   browser   the browser's own storage (IndexedDB "fh-backups"): the last 7 days. It goes
//             if you clear the browser's data, so it is the last line, not the only one.
// The folder's handle is kept in IndexedDB too (handles can be stored there). The browser
// may ask again for permission to write after a restart: folderState() says 'ask' and the
// screen shows a button (asking needs a click).
// Each function takes what it works on (a handle, a store), so the logic is testable with
// stand-ins (tests/backupplaces.test.js).

import { toPrune, dateOf } from './backups.js';

const DB = 'fh-backups';
export const KEEP_BROWSER_DAYS = 7;
export const isBackupName = (n) => /^finance-helper-\d{4}-\d{2}-\d{2}\.json$/.test(String(n || ''));

// ---------- IndexedDB: browser copies and the folder's handle ----------

function openDb(idb = globalThis.indexedDB) {
  return new Promise((ok, no) => {
    if (!idb) return no(new Error('This browser cannot keep backups'));
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('snapshots', { keyPath: 'name' }); r.result.createObjectStore('handles'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error || new Error('Could not open the backup store'));
  });
}
async function withStore(name, mode, fn, idb) {
  const d = await openDb(idb);
  try {
    return await new Promise((ok, no) => {
      const tx = d.transaction(name, mode);
      const req = fn(tx.objectStore(name));
      tx.oncomplete = () => ok(req?.result);
      tx.onerror = () => no(tx.error || new Error('The backup store failed'));
      tx.onabort = () => no(tx.error || new Error('The backup store is full or blocked'));
    });
  } finally { d.close(); }
}

/** The browser's copies: write one, then thin to the last KEEP_BROWSER_DAYS days. → names left. */
export async function browserSave(name, text, today, { idb } = {}) {
  await withStore('snapshots', 'readwrite', (s) => s.put({ name, text, at: Date.now(), size: text.length }), idb);
  const back = await withStore('snapshots', 'readonly', (s) => s.get(name), idb);
  if (back?.text !== text) throw new Error('The browser copy did not read back whole');
  const names = await withStore('snapshots', 'readonly', (s) => s.getAllKeys(), idb);
  const gone = toPrune(names, today, { days: KEEP_BROWSER_DAYS, months: 0 });
  for (const n of gone) await withStore('snapshots', 'readwrite', (s) => s.delete(n), idb);
  return names.filter((n) => !gone.includes(n));
}
export const browserList = async ({ idb } = {}) => (await withStore('snapshots', 'readonly', (s) => s.getAll(), idb)).map((x) => ({ name: x.name, size: x.size, at: x.at }));
export const browserRead = async (name, { idb } = {}) => (await withStore('snapshots', 'readonly', (s) => s.get(name), idb))?.text ?? null;

// ---------- The folder ----------

export const folderSupported = () => typeof globalThis.showDirectoryPicker === 'function';
export const savedFolder = ({ idb } = {}) => withStore('handles', 'readonly', (s) => s.get('folder'), idb).catch(() => null);
export const forgetFolder = ({ idb } = {}) => withStore('handles', 'readwrite', (s) => s.delete('folder'), idb);

/** Asks you to pick a folder (needs a click). → the handle, kept for next time. */
export async function pickFolder({ idb } = {}) {
  const h = await globalThis.showDirectoryPicker({ id: 'finance-helper-backups', mode: 'readwrite', startIn: 'documents' });
  await withStore('handles', 'readwrite', (s) => s.put(h, 'folder'), idb);
  return h;
}

/** 'none' (no folder picked) | 'ok' (can write) | 'ask' (needs a click to allow again) | 'unsupported'. */
export async function folderState(handle) {
  if (!handle) return folderSupported() ? 'none' : 'unsupported';
  try {
    const p = await handle.queryPermission({ mode: 'readwrite' });
    return p === 'granted' ? 'ok' : 'ask';
  } catch { return 'ask'; }
}
/** Asks the browser for permission again (needs a click). → true when allowed. */
export const allowFolder = async (handle) => (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';

async function fileText(fh) { const f = await fh.getFile(); return f.text(); }

/**
 * Writes today's file into the folder, reads it back, then thins the folder's backups.
 * → { name, kept (backup files left) }. Only files named like backups are ever removed.
 */
export async function folderSave(handle, name, text, today) {
  if (!isBackupName(name)) throw new Error('Bad backup name');
  const fh = await handle.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
  if ((await fileText(fh)) !== text) throw new Error('The file in the backup folder did not read back whole');
  const names = await folderList(handle).then((l) => l.map((x) => x.name));
  const gone = toPrune(names, today);
  for (const n of gone) await handle.removeEntry(n).catch(() => {});
  return { name, kept: names.length - gone.length };
}

/** The backup files in the folder, newest first: [{ name, size }]. */
export async function folderList(handle) {
  const out = [];
  for await (const [n, h] of handle.entries()) {
    if (h.kind !== 'file' || !isBackupName(n)) continue;
    const f = await h.getFile();
    out.push({ name: n, size: f.size });
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}
export const folderRead = async (handle, name) => (isBackupName(name) ? fileText(await handle.getFileHandle(name)) : null);

/**
 * How each place is doing, for Data & health and the backup card. places = { key: { okAt, failAt, error } }
 * (meta.backupPlaces). A place that last failed, or hasn't worked for 2 days while it should,
 * is a problem: → [{ key, text }].
 */
export function placeProblems(places, now = Date.now(), active = Object.keys(places || {})) {
  const out = [];
  for (const key of active) {
    const p = places?.[key] || {};
    if (p.failAt && (!p.okAt || p.failAt > p.okAt)) out.push({ key, text: p.error || 'the last backup there failed' });
    else if (!p.okAt || now - p.okAt > 2 * 86400_000) out.push({ key, text: p.okAt ? 'no backup there for more than 2 days' : 'no backup there yet' });
  }
  return out;
}

export { dateOf };

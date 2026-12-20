// Backup places in the browser: a folder you pick (File System Access) and the browser's own copies
// (js/backupplaces.js). The folder is a stand-in with the same methods. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { folderSave, folderList, folderRead, folderState, isBackupName, placeProblems } from '../js/backupplaces.js';
import { backupName } from '../js/backups.js';
import { addDays } from '../js/dates.js';

// A folder in memory, like a FileSystemDirectoryHandle.
function folder({ granted = 'granted', corrupt = false } = {}) {
  const files = new Map();
  const fileHandle = (name) => ({
    kind: 'file',
    async getFile() { const t = files.get(name) ?? ''; return { size: t.length, text: async () => (corrupt ? t.slice(1) : t) }; },
    async createWritable() { let buf = ''; return { write: async (t) => { buf += t; }, close: async () => { files.set(name, buf); } }; },
  });
  return {
    name: 'OneDrive/Backups', files,
    async getFileHandle(name, opts = {}) { if (!files.has(name) && !opts.create) throw new Error('NotFound'); if (!files.has(name)) files.set(name, ''); return fileHandle(name); },
    async removeEntry(name) { files.delete(name); },
    async *entries() { for (const n of [...files.keys()]) yield [n, fileHandle(n)]; },
    async queryPermission() { return granted; },
  };
}

test('a file a day in the folder, read back after writing, thinned like the desktop', async () => {
  const h = folder();
  h.files.set('notes.txt', 'mine'); // anything else in the folder is never touched
  const today = '2026-12-20';
  for (let i = 60; i >= 0; i--) await folderSave(h, backupName(addDays(today, -i)), `{"day":${i}}`, addDays(today, -i));
  const list = await folderList(h);
  assert.ok(h.files.has('notes.txt'));
  assert.equal(list[0].name, backupName(today));
  assert.ok(list.length >= 30 && list.length <= 33, `${list.length}`); // 30 days + the first of 1-2 earlier months
  assert.equal(await folderRead(h, backupName(today)), '{"day":0}');
  assert.equal(await folderRead(h, 'notes.txt'), null);
  await assert.rejects(() => folderSave(h, '../evil.json', 'x', today), /Bad backup name/);
});

test('a file that does not read back whole is an error', async () => {
  await assert.rejects(() => folderSave(folder({ corrupt: true }), backupName('2026-12-20'), 'whole text', '2026-12-20'), /did not read back whole/);
});

test('the folder needs your OK again after a restart: ask', async () => {
  assert.equal(await folderState(folder()), 'ok');
  assert.equal(await folderState(folder({ granted: 'prompt' })), 'ask');
  assert.equal(isBackupName('finance-helper-2026-12-20.json'), true);
  assert.equal(isBackupName('finance-helper-2026-12-20.json.bak'), false);
});

test('place problems: a failure after the last success, or 2 days without one', () => {
  const now = Date.UTC(2026, 11, 20, 12);
  const h = 3600_000;
  const places = { folder: { okAt: now - 5 * h }, browser: { okAt: now - 50 * h }, drive: { okAt: now - 30 * h, failAt: now - h, error: 'Drive full' }, computer: { okAt: now - 2 * h, failAt: now - 3 * h } };
  const p = placeProblems(places, now);
  assert.deepEqual(p.map((x) => x.key).sort(), ['browser', 'drive']);
  assert.equal(p.find((x) => x.key === 'drive').text, 'Drive full');
  // Only the places in use are judged.
  assert.deepEqual(placeProblems(places, now, ['folder']), []);
  assert.equal(placeProblems({}, now, ['folder'])[0].text, 'no backup there yet');
});

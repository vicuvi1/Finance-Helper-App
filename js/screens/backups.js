// Automatic backups on this device, apart from the server's nightly ones (js/standalone.js):
// once a day a full copy goes to every place this device has:
//   computer  Documents/Finance Helper/Backups (the desktop app)
//   drive     Google Drive (when Drive sync is on)
//   folder    a folder you picked (Chrome or Edge on a computer; js/backupplaces.js)
//   browser   the browser's own storage, last 7 days (js/backupplaces.js)
// Each place is tried on its own: one failing never stops the others, and a place that
// failed is tried again every hour until it works. How each did is kept in
// meta.backupPlaces = { key: { day, okAt, failAt, error } } (this device only), shown here and
// in Data & health (js/datahealth.js backupCheck). Old files are thinned out (js/backups.js).
// Any of them can be restored from Settings.

import { ctx, esc } from '../ctx.js';
import { backupText } from '../store.js';
import { backupName, dateOf, toPrune } from '../backups.js';
import { todayISO } from '../dates.js';
import { driveIfConnected } from './sync.js';
import * as Places from '../backupplaces.js';

const local = () => window.desktop?.backups;
const st = { list: null, busy: false, folder: null, folderState: null, running: false };
export const PLACE_NAMES = { computer: 'this computer', drive: 'Google Drive', folder: 'your backup folder', browser: 'this browser' };

async function folderNow() {
  if (st.folder === null) st.folder = (await Places.savedFolder()) || false;
  st.folderState = await Places.folderState(st.folder || null);
  return st.folderState === 'ok' ? st.folder : null;
}

/** The places this device backs up to now (the folder only once picked). */
export async function activePlaces() {
  const out = [];
  if (local()) out.push('computer');
  if (driveIfConnected()?.putSnapshot) out.push('drive');
  if (Places.folderSupported() || st.folder) { await folderNow(); if (st.folder) out.push('folder'); }
  if (!local() && globalThis.indexedDB) out.push('browser'); // the desktop app has its own folder
  return out;
}

const writers = {
  async computer(name, text, today) {
    await local().write(name, text);
    if ((await local().read(name)) !== text) throw new Error('The file on this computer did not read back whole');
    const names = (await local().list()).map((f) => f.name);
    for (const n of toPrune(names, today)) await local().remove(n);
  },
  async drive(name, text, today) {
    const d = driveIfConnected();
    await d.putSnapshot(name, text);
    const files = await d.listSnapshots();
    if (!files.some((f) => f.name === name)) throw new Error('Google Drive did not list the new backup');
    const gone = new Set(toPrune(files.map((f) => f.name), today));
    for (const f of files) if (gone.has(f.name)) await d.deleteSnapshot(f.id);
  },
  async folder(name, text, today) {
    const h = await folderNow();
    if (!h) throw new Error(st.folderState === 'ask' ? 'The browser needs your OK to write to the folder again' : 'No backup folder');
    await Places.folderSave(h, name, text, today);
  },
  async browser(name, text, today) { await Places.browserSave(name, text, today); },
};

export async function autoBackup({ force = false } = {}) {
  if (ctx.DEMO || ctx.state._sealed || !ctx.state.tx.length || st.running) return [];
  st.running = true;
  try {
    const today = todayISO();
    const meta = ctx.state.meta;
    const places = (meta.backupPlaces && typeof meta.backupPlaces === 'object') ? meta.backupPlaces : (meta.backupPlaces = {});
    const todo = (await activePlaces()).filter((k) => force || places[k]?.day !== today);
    if (!todo.length) return [];
    const name = backupName(today);
    const text = await backupText(ctx.state);
    const done = [];
    for (const k of todo) {
      try {
        await writers[k](name, text, today);
        places[k] = { day: today, okAt: Date.now() };
        done.push(PLACE_NAMES[k]);
      } catch (e) {
        places[k] = { ...(places[k] || {}), failAt: Date.now(), error: String(e?.message || e).slice(0, 160) };
        console.warn(`Backup to ${k} failed`, e);
      }
    }
    if (done.length) {
      meta.lastAutoBackupDay = today;
      meta.lastAutoBackup = Date.now();
      meta.lastAutoBackupWhere = done.join(' and ');
    }
    ctx.persist({ quiet: true });
    return done;
  } finally { st.running = false; }
}

export function initBackups() {
  setTimeout(() => autoBackup(), 20000); // after start-up settles (and after sync)
  setInterval(() => autoBackup(), 60 * 60000); // a place that failed is tried again every hour
}

/** Problems with this device's backup places (for Data & health). → [{ key, name, text }] */
export async function placeProblems(now = Date.now()) {
  if (ctx.DEMO || ctx.state._sealed) return [];
  const act = await activePlaces();
  const out = Places.placeProblems(ctx.state.meta?.backupPlaces || {}, now, act).map((p) => ({ ...p, name: PLACE_NAMES[p.key] }));
  if (st.folderState === 'ask') out.unshift({ key: 'folder', name: PLACE_NAMES.folder, text: 'the browser needs your OK again: Settings → Data & backups → Allow' });
  return out;
}

async function loadList() {
  st.busy = true;
  refresh();
  const out = [];
  try { for (const f of (await local()?.list()) || []) out.push({ where: 'computer', id: f.name, name: f.name, size: f.size }); } catch { /* none */ }
  try { for (const f of (await driveIfConnected()?.listSnapshots?.()) || []) out.push({ where: 'drive', id: f.id, name: f.name, size: Number(f.size) }); } catch { /* none */ }
  try { const h = await folderNow(); if (h) for (const f of await Places.folderList(h)) out.push({ where: 'folder', id: f.name, name: f.name, size: f.size }); } catch { /* none */ }
  try { for (const f of await Places.browserList()) out.push({ where: 'browser', id: f.name, name: f.name, size: f.size }); } catch { /* none */ }
  st.list = out.sort((a, b) => b.name.localeCompare(a.name) || a.where.localeCompare(b.where));
  st.busy = false;
  refresh();
}

function refresh() {
  const el = document.getElementById('backup-card');
  if (el) el.outerHTML = settingsCard();
}

const when = (ms) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const WHERE_SHORT = { computer: 'computer', drive: 'Drive', folder: 'folder', browser: 'browser' };

function placeRow(key, status, extra = '') {
  const p = ctx.state.meta?.backupPlaces?.[key] || {};
  const failed = p.failAt && (!p.okAt || p.failAt > p.okAt);
  const state = status || (failed ? `<span class="bk-mark warn">⚠ ${esc(p.error || 'failed')}</span>` : p.okAt ? `<span class="bk-mark ok">✓ ${esc(when(p.okAt))}</span>` : '<span class="muted small">not yet</span>');
  return `<div class="kv bk-place" data-testid="bk-place-${key}"><span>${esc(PLACE_NAMES[key][0].toUpperCase() + PLACE_NAMES[key].slice(1))}</span><b>${state}${extra}</b></div>`;
}

function folderRow() {
  if (!Places.folderSupported() && !st.folder) return '';
  if (st.folder === null) { folderNow().then(refresh); return ''; }
  if (!st.folder) {
    return `<div class="kv bk-place" data-testid="bk-place-folder"><span>A backup folder <small class="muted">· a copy outside the server, e.g. in your OneDrive or Google Drive folder</small></span><b><button type="button" class="btn sm primary" data-act="bk-folder-pick" data-testid="bk-folder-pick">Choose a folder</button></b></div>`;
  }
  const name = esc(st.folder.name || 'folder');
  if (st.folderState === 'ask') return placeRow('folder', `<span class="bk-mark warn">needs your OK</span> <button type="button" class="btn sm primary" data-act="bk-folder-allow" data-testid="bk-folder-allow">Allow “${name}”</button>`);
  return placeRow('folder', '', ` <small class="muted">· “${name}”</small> <button type="button" class="card-link" data-act="bk-folder-pick">Change</button> <button type="button" class="card-link" data-act="bk-folder-forget">Stop</button>`);
}

export function settingsCard() {
  if (ctx.DEMO) return '';
  const m = ctx.state.meta;
  const rows = (st.list || []).slice(0, 60).map((b) => `<div class="kv"><span>${esc(dateOf(b.name))} · ${WHERE_SHORT[b.where]} · ${Math.max(1, Math.round(b.size / 1024))} KB</span><button class="card-link" data-act="bk-restore" data-where="${b.where}" data-id="${esc(b.id)}">Restore</button></div>`).join('');
  return `<section class="card" id="backup-card" data-testid="backup-card"><h2>Backups on this device</h2>
    <p class="muted small" style="margin-top:0">Every day a full copy goes to each place below, apart from your server's nightly backup. Each file is read back after it is written. Files are kept 30 days, then one a month for 2 years (this browser keeps 7 days). A place that fails is tried again every hour.</p>
    <div class="set-kv-list">
      ${local() ? placeRow('computer') : ''}
      ${driveIfConnected()?.putSnapshot ? placeRow('drive') : ''}
      ${folderRow()}
      ${!local() && globalThis.indexedDB ? placeRow('browser') : ''}
    </div>
    <div class="kv"><span>Last automatic backup</span><b>${m.lastAutoBackup ? `${esc(new Date(m.lastAutoBackup).toLocaleString())}${m.lastAutoBackupWhere ? ` · ${esc(m.lastAutoBackupWhere)}` : ''}` : 'not yet'}</b></div>
    ${st.list ? (rows || '<p class="muted small">No backups found yet.</p>') : ''}
    <div class="btns" style="margin-top:10px">
      <button class="btn" data-act="bk-now" data-testid="bk-now">Back up now</button>
      <button class="btn" data-act="bk-list" data-testid="bk-list" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Loading…' : st.list ? 'Refresh list' : 'Show backups'}</button>
      ${local() ? '<button class="btn" data-act="bk-folder">Open folder</button>' : ''}
    </div>
  </section>`;
}

export function onClick(act, el) {
  if (act === 'bk-now') {
    autoBackup({ force: true }).then((d) => {
      const bad = Object.entries(ctx.state.meta.backupPlaces || {}).filter(([, p]) => p.failAt && (!p.okAt || p.failAt > p.okAt)).map(([k]) => PLACE_NAMES[k]);
      ctx.toast(d?.length ? `Backed up to ${d.join(' and ')}${bad.length ? `. Failed: ${bad.join(', ')}` : ''}` : `Backup failed${bad.length ? `: ${bad.join(', ')}` : ''}. Run "Check everything".`);
      refresh();
    });
    return true;
  }
  if (act === 'bk-list') { loadList(); return true; }
  if (act === 'bk-folder') { local()?.openFolder(); return true; }
  if (act === 'bk-folder-pick') {
    Places.pickFolder().then((h) => { st.folder = h; st.folderState = 'ok'; return autoBackup({ force: true }); })
      .then((d) => { if (d?.length) ctx.toast(`Backed up to ${d.join(' and ')}`); refresh(); }, (e) => { if (e?.name !== 'AbortError') ctx.toast(`Couldn't use that folder: ${e.message || e}`); });
    return true;
  }
  if (act === 'bk-folder-allow') {
    Places.allowFolder(st.folder).then((ok) => { st.folderState = ok ? 'ok' : 'ask'; return ok ? autoBackup({ force: true }) : null; }).then(refresh, (e) => ctx.toast(e.message || String(e)));
    return true;
  }
  if (act === 'bk-folder-forget') {
    Places.forgetFolder().then(() => { st.folder = false; st.folderState = 'none'; delete ctx.state.meta.backupPlaces?.folder; ctx.persist(); refresh(); ctx.toast('The app no longer writes to that folder. The files in it stay.'); });
    return true;
  }
  if (act === 'bk-restore') {
    const { where, id } = el.dataset;
    const read = where === 'drive' ? driveIfConnected()?.readSnapshot(id) : where === 'folder' ? folderNow().then((h) => h && Places.folderRead(h, id)) : where === 'browser' ? Places.browserRead(id) : local()?.read(id);
    Promise.resolve(read).then((text) => (text ? ctx.restoreFromText(text) : ctx.toast('That backup is gone.'))).catch((e) => ctx.toast(`Couldn't read that backup: ${e.message || e}`));
    return true;
  }
  return false;
}

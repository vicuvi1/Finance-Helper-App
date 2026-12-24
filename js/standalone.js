// The standalone app's own pieces, kept out of the files copied from Life
// System (scripts/sync-from-mega.mjs) so a new copy never loses them. Wired
// into js/app.js by four small hooks (scripts/standalone-patches.mjs):
//  - Settings → Data & backups: "Cloud sync" (sign in with the server PIN,
//    status, Sync now) and "Import from Life System";
//  - the update badge next to the app's name (desktop: update available /
//    downloading / restart; web: reload to update);
//  - notifications (budget warnings, salary watch, check-up) on this device;
//  - on the web, a sign-in sheet the first time (to load Money from the server).

import { ctx, esc } from './ctx.js';
import { createCloud, DEFAULT_URL, syncSummary } from './cloud.js';
import { readLifeFile, incomingState, previewImport, mergeImport } from './lifeimport.js';
import { runNotices } from './notifier.js';
import { openImported, deviceStorage, flushSave } from './store.js';
import { todayISO } from './dates.js';
import { isMoneyHidden } from './money.js';
import { updateStatus, onUpdateChange, watchServiceWorker, webUpdateWaiting } from './screens/updates.js';
import { APP_VERSION } from './version.js';
import { notesSince, shouldShow, NOTES } from './whatsnew.js';
import { trayLine } from './trayline.js';
import { deriveKey, seal, newSalt } from './cipher.js';
import { readPayment, accountFor } from './phonepay.js';
import { setupItems, problems as setupProblems } from './phonesetup.js';
import { activeAccounts, touch } from './model.js';
import { formatMoney } from './money.js';
import { passkeyPossible, hasReader, hasLocalPasskey, setLocalPasskey, localPasskeyId, makePasskey, usePasskey, deviceLabel } from './passkey.js';
import { setReceiptCloud, syncReceipts } from './receipts.js';
import { refreshFromState as refreshCoachChats } from './screens/coach.js';

const isDesktop = () => typeof window !== 'undefined' && !!window.desktop?.isDesktop;
const isWeb = () => !isDesktop() && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
/** Where the server is: the desktop's chosen address, or (web) this site itself. */
const baseUrl = () => (isDesktop() ? cloud?.config.url || DEFAULT_URL : cloud?.config.url || location.origin);

/** Fingerprint / face sign-in works here: the web app on the server's own address. */
const passkeyHere = () => isWeb() && baseUrl() === location.origin && passkeyPossible();

function transport(path, body, token) {
  if (isDesktop()) return window.desktop.cloud.request(baseUrl(), path, body, token);
  const base = baseUrl();
  const url = base === location.origin ? path : `${base}${path}`;
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
}

/** Web only: a call whose answer is read as it comes (text/event-stream); JSON answers as usual. */
async function streamTransport(path, body, token, onChunk) {
  const base = baseUrl();
  const url = base === location.origin ? path : `${base}${path}`;
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  if (!/event-stream/.test(r.headers.get('content-type') || '') || !r.body) return { status: r.status, json: await r.json().catch(() => null) };
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(dec.decode(value, { stream: true }));
  }
  return { status: 200, json: null };
}

let cloud = null;
let timer = null;
let started = false;
// Web: is there a Money server on this site? (GitHub Pages or a plain file server has none: no card, no sign-in.)
let serverHere = null;
async function probeServer() {
  if (isDesktop()) return true;
  try {
    const r = await transport('/api/money', { op: 'read' }, '');
    serverHere = r.status === 401 || r.status === 200 || r.status === 503;
  } catch { serverHere = false; }
  refreshCard();
  return serverHere;
}

function soon(ms = 3000) {
  clearTimeout(timer);
  timer = setTimeout(() => cloud?.sync().then(after), ms);
}
function bindReceiptCloud() {
  if (!cloud || !cloud.config.signedIn || ctx.DEMO) { setReceiptCloud(null); return; }
  setReceiptCloud((op, payload) => cloud.api('/api/money', { op, ...(payload || {}) }));
}
function after(r) {
  bindReceiptCloud();
  // A good sync means the server holds a copy (and backs it up nightly): Home's "Make a backup" step stays away.
  if (r?.ok && ctx.state?.meta && !ctx.state._sealed) {
    ctx.state.meta.lastSync = Date.now();
    refreshCoachChats();
    syncReceipts().catch(() => null);
  }
  if (r?.again) soon(1500);
  else if (r && !r.ok && cloud.config.signedIn && cloud.config.dirty) soon(60_000);
  refreshCard();
}

const ago = (ms) => {
  if (!ms) return 'never';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
};

/** The Cloud sync card (Settings → Data & backups). */
export function cloudCard() {
  if (!cloud || ctx.DEMO) return '';
  if (!isDesktop() && !serverHere && !cloud.config.signedIn) return '<section class="card" id="cloud-card" hidden></section>';
  const st = cloud.status;
  const cfg = cloud.config;
  const line = !cfg.signedIn
    ? 'Not signed in. Sign in with your server PIN to keep the web and desktop apps in step.'
    : st.busy ? 'Syncing…'
      : st.state === 'error' ? esc(st.error)
        : st.state === 'skipped' ? esc(st.note)
          : cfg.dirty ? 'Your latest changes are waiting to be sent.'
            : `Synced ${ago(cfg.okAt)}. The server has everything this device has.`;
  const tone = !cfg.signedIn ? '' : st.state === 'error' ? 'danger' : cfg.dirty || st.busy ? 'accent' : 'success';
  return `<section class="card" id="cloud-card" data-testid="cloud-card"><h2>Cloud sync</h2>
    <div class="set-status-box ${tone}"><div class="set-sb-icon">${cfg.signedIn ? (st.state === 'error' ? '⚠️' : '☁️') : '🔑'}</div>
      <div class="set-sb-content"><b>${cfg.signedIn ? 'Signed in' : 'Signed out'}</b><p class="muted small" style="margin:2px 0 0" data-testid="cloud-status">${line}</p>${st.note && st.state === 'ok' ? `<p class="muted small" style="margin:4px 0 0">${esc(st.note)}</p>` : ''}</div></div>
    ${isDesktop() ? `<label class="field" style="margin-top:12px"><span>Server address</span><input id="cloud-url" type="url" value="${esc(baseUrl())}" placeholder="${DEFAULT_URL}" data-testid="cloud-url"></label>` : ''}
    ${cfg.signedIn
      ? `<div class="btns" style="margin-top:12px"><button class="btn primary" data-act="cloud-sync" data-testid="cloud-sync">Sync now</button><button class="btn" data-act="cloud-pin" data-testid="cloud-pin-change">Change PIN</button><button class="btn" data-act="cloud-devices" data-testid="cloud-devices">Devices</button><button class="btn" data-act="phone-guide" data-testid="phone-guide">📱 On your phone</button><button class="btn" data-act="phone-pay" data-testid="phone-pay">📲 Record payments automatically</button>${passkeyHere() ? (hasLocalPasskey() ? '<button class="btn" data-act="pk-devices" data-testid="pk-on">👆 Fingerprint sign-in: on</button>' : '<button class="btn" data-act="pk-setup" data-testid="pk-setup">👆 Sign in with fingerprint</button>') : ''}<button class="btn" data-act="cloud-signout">Sign out</button></div>`
      : `<div class="btns" style="margin-top:12px"><button class="btn primary" data-act="cloud-signin" data-testid="cloud-signin">Sign in</button></div>`}
    <p class="muted small" style="margin-bottom:0">Each record's newest edit wins and nothing is deleted by syncing. Your data stays on this device too and works offline.</p>
  </section>`;
}

/** The Import from Life System card. */
export function importCard() {
  if (ctx.DEMO) return '';
  return `<section class="card" id="life-import-card"><h2>Import from Life System</h2>
    <p class="muted small" style="margin-top:0">Bring your Money data over from Life System in one step. In Life System open <b>Data center → Money → Download</b> (or use a full backup), then pick that file here. You see what changes first; a backup is made before anything is merged, and nothing here is deleted.</p>
    <button class="btn block" data-act="life-import" data-testid="life-import">Import from Life System…</button>
    <input type="file" id="life-import-file" accept=".json,application/json" hidden data-testid="life-import-file">
  </section>`;
}

// ---------- What's new (js/whatsnew.js) ----------

export function openWhatsNew(from = null) {
  const list = from ? notesSince(from, APP_VERSION) : NOTES.filter((n) => !n.v || n.v <= APP_VERSION).slice(0, 8);
  if (!list.length) return;
  ctx.openSheet(`<h3>What's new ${from ? `in ${esc(APP_VERSION)}` : ''} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <div class="whatsnew" data-testid="whats-new">${list.map((n) => `<section><b>Version ${esc(n.v)}</b><ul>${n.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></section>`).join('')}</div>
    <div class="btns"><button type="button" class="btn primary" data-close>Got it</button></div>`);
}

export const dataCards = () => cloudCard() + serverBackupsCard() + importCard();

// ---------- The delete guard (js/cloud.js): many records about to go from every device ----------
function askAboutDeletes(hold) {
  if (typeof document === 'undefined' || document.querySelector('#hold-yes')) return; // already asking
  const n = hold.from - hold.to;
  ctx.openSheet(`<h3>Delete ${n.toLocaleString()} records on every device? <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p style="margin-top:0">This device is about to remove <b>${n.toLocaleString()}</b> records from your server and your other devices (${hold.from.toLocaleString()} → ${hold.to.toLocaleString()}). Sync is paused until you answer.</p>
    <p class="muted small">If you deleted them on purpose (a clean-up, an import you took back), go ahead. If not, something went wrong on this device: bring them back from the server and nothing is lost.</p>
    <div class="btns"><button class="btn" id="hold-keep" data-testid="hold-keep">No, bring them back</button><button class="btn danger" id="hold-yes" data-testid="hold-yes">Yes, I deleted them</button></div>`, (sheet) => {
    sheet.querySelector('#hold-yes').addEventListener('click', () => { cloud.allowDelete(); ctx.closeSheet(); cloud.sync().then(() => ctx.toast(`Deleted ${n.toLocaleString()} records everywhere`)); });
    sheet.querySelector('#hold-keep').addEventListener('click', () => {
      // Without this device's deletion marks, the next round brings them back from the server.
      for (const id of hold.ids) delete ctx.state.deleted[id];
      ctx.commit({ quiet: true });
      cloud.changed(); // at once: a round already under way must not ask again with the old marks
      ctx.closeSheet();
      cloud.sync().then((r) => ctx.toast(r?.ok ? `${hold.ids.length.toLocaleString()} records are back` : 'Sync is still paused: open Data & backups'));
    });
  });
  // Closing the sheet without an answer leaves sync paused; the next round asks again.
}

// ---------- Server backups (api/_backups.mjs): every night, each one checked; 30 days, then weekly and monthly ----------

let bk = null; // {list} | {error}
let bkBusy = '';
async function loadBackups() {
  if (!cloud?.config.signedIn) return;
  try { bk = { list: (await cloud.api('/api/money', { op: 'backups' })).backups || [], verify: (await cloud.api('/api/money', { op: 'backup-health' }).catch(() => ({}))).verify || null, offsite: await cloud.api('/api/money', { op: 'offsite-status' }).catch(() => null) }; }
  catch (e) { bk = { error: e.message }; }
  paintBackups();
  paintStatus();
}
function paintBackups() { const el = document.getElementById('srv-backups'); if (el) el.outerHTML = serverBackupsCard(); }
/** The newest server backup's time (for Data & health), or 0. */
export const lastServerBackup = () => bk?.list?.[0]?.at || 0;
/** The newest server backup's info (for Data & health), or null. */
export const newestServerBackup = () => bk?.list?.[0] || null;
/** The server's last weekly check of every backup, or null. */
export const lastBackupCheck = () => bk?.verify || null;
export function serverBackupsCard() {
  if (!cloud || ctx.DEMO) return '';
  const signed = cloud.config.signedIn;
  if (signed && !bk && !bkBusy) setTimeout(loadBackups, 0);
  const label = (b) => {
    const d = new Date(b.at);
    const when = d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    return `${when}${b.kind === 'before-restore' ? ' · before a restore' : b.kind === 'manual' ? ' · made by you' : ''}`;
  };
  const marks = (b) => {
    const out = [];
    if (b.checked) out.push('<span class="bk-mark ok" title="Read back after it was saved and matched what was saved">✓ checked</span>');
    if (b.keep) out.push('<span class="bk-mark keep" title="Records disappeared after this backup, so it is kept safe for 2 years">🛡 kept safe</span>');
    if (b.note && !b.keep) out.push(`<span class="bk-mark warn" title="${esc(b.note)}">⚠ fewer records than before</span>`);
    return out.join(' ');
  };
  const rows = (bk?.list || []).map((b) => `<div class="kv"><span>${esc(label(b))} <small class="muted">· ${(b.total ?? b.records).toLocaleString()} records</small> ${marks(b)}</span><b><button type="button" class="btn sm" data-act="srv-download" data-id="${esc(b.id)}" data-at="${b.at}" data-testid="srv-download" title="Download a copy to keep">⬇︎ Download</button> <button type="button" class="btn sm" data-act="srv-restore" data-id="${esc(b.id)}" data-testid="srv-restore">Restore</button></b></div>`).join('');
  return `<section class="card" id="srv-backups" data-testid="srv-backups"><h2>Server backups</h2>
    <p class="muted small" style="margin-top:0">${signed ? 'Your server saves a full copy of your Money every night (around 9:00), reads it back to check it, and keeps the last 30 days, then one a week for 3 months and one a month for 2 years. If records suddenly disappear, the last good copy is kept safe and the bot warns you. Restoring one puts it back on every device; how things were just before is saved first, so a restore can be undone.' : 'Sign in to Cloud sync (above) to see your server backups.'}</p>
    ${bk?.error ? `<p class="small" style="color:var(--expense)">${esc(bk.error)}</p>` : ''}
    ${signed && bk?.list ? (() => {
    const v = bk.verify;
    const when = v ? new Date(v.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '';
    const ok = v && !v.bad.length && (!v.drill || v.drill.ok);
    const text = !v ? 'Every Sunday the server reads all backups back and does a trial restore of the newest. Not done yet.'
      : ok ? `Weekly check, ${when}: all ${v.checked} backups read back whole, and a trial restore of the newest kept all ${v.drill ? v.drill.records.toLocaleString() : ''} records.`
        : `Weekly check, ${when}: ${v.bad.length ? `${v.bad.length} of ${v.checked} damaged (${v.bad.slice(0, 3).map((b) => `${b.id}: ${b.why}`).join('; ')})` : ''}${v.drill && !v.drill.ok ? ` Trial restore: ${v.drill.why}.` : ''} Press "Back up now" for a fresh one.`;
    return `<p class="small bk-verify ${v ? (ok ? 'ok' : 'bad') : ''}" data-testid="srv-verify">${esc(text)} <button type="button" class="card-link" data-act="srv-verify" data-testid="srv-verify-now"${bkBusy ? ' disabled' : ''}>${bkBusy === 'verify' ? 'Checking…' : 'Check all now'}</button></p>`;
  })() : ''}
    ${signed && bk?.list ? offsiteHTML(bk.offsite) : ''}
    ${signed ? `<div class="set-kv-list">${rows || '<div class="kv"><span class="muted">No backup yet. The first one is made tonight, or press Back up now.</span></div>'}</div>
    <div class="btns" style="margin-top:12px"><button type="button" class="btn" data-act="srv-backup-now" data-testid="srv-backup-now"${bkBusy ? ' disabled' : ''}>${bkBusy === 'now' ? 'Saving…' : 'Back up now'}</button><button type="button" class="btn" data-act="sheet-feed" data-testid="sheet-feed">📊 Copy in Google Sheets</button></div>` : ''}
  </section>`;
}
// The locked weekly copy on Telegram (api/_offsite.mjs, js/offsite.js).
function offsiteHTML(o) {
  if (!o) return '';
  const when = (ms) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  if (!o.on) {
    return `<div class="bk-offsite" data-testid="offsite"><b>A locked copy on Telegram, every Sunday</b>
      <p class="muted small">Your server also sends your Money, locked with a password you choose, as a file to your own Telegram chat. It is the copy that survives even if the server's database is lost, and it opens in this app with the password.</p>
      ${o.bot ? '<button type="button" class="btn sm primary" data-act="offsite-on" data-testid="offsite-on">Turn it on</button>' : '<p class="muted small">It needs the money bot on the server (Settings → Telegram &amp; Binance → the always-on bot).</p>'}</div>`;
  }
  const state = o.lastError ? `<span class="bk-mark warn">⚠ ${esc(o.lastError)}</span>` : o.lastAt ? `<span class="bk-mark ok">✓ last sent ${esc(when(o.lastAt))}</span>` : '<span class="muted small">first one on Sunday</span>';
  return `<div class="bk-offsite on" data-testid="offsite"><b>A locked copy on Telegram, every Sunday</b> ${state}
    <p class="muted small">Locked with your backup password; the server never kept the password. To restore one: save the file from Telegram, then restore it from a file here and type the password.</p>
    <div class="btns"><button type="button" class="btn sm" data-act="offsite-send" data-testid="offsite-send"${bkBusy ? ' disabled' : ''}>${bkBusy === 'offsite' ? 'Sending…' : 'Send one now'}</button><button type="button" class="btn sm" data-act="test-backup" data-testid="offsite-test">Test a locked file</button><button type="button" class="btn sm" data-act="offsite-off">Turn off</button></div></div>`;
}

function offsiteSheet() {
  ctx.openSheet(`<h3>A locked copy on Telegram <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">Choose a backup password. Every Sunday your server sends your Money to your Telegram chat, locked with it.</p>
    <label class="field"><span>Backup password (at least 8 characters)</span><input id="os-pw" type="password" autocomplete="new-password" data-testid="os-pw"></label>
    <label class="field"><span>Once more</span><input id="os-pw2" type="password" autocomplete="new-password" data-testid="os-pw2"></label>
    <p class="small"><b>Keep this password somewhere safe.</b> Without it the files cannot be opened, by you or anyone else. It is not your PIN and it is not stored anywhere.</p>
    <p class="lock-msg" id="os-msg" role="alert"></p>
    <div class="btns"><button class="btn" data-close>Cancel</button><button class="btn primary" id="os-go" data-testid="os-go">Turn on and send the first one</button></div>`, (sheet) => {
    const go = sheet.querySelector('#os-go');
    const msg = sheet.querySelector('#os-msg');
    go.addEventListener('click', async () => {
      const pw = sheet.querySelector('#os-pw').value;
      if (pw !== sheet.querySelector('#os-pw2').value) { msg.textContent = 'The two passwords are not the same.'; return; }
      go.disabled = true;
      go.textContent = 'Locking…';
      try {
        const { keyFromPassword } = await import('./offsite.js');
        const key = await keyFromPassword(pw);
        await cloud.api('/api/money', { op: 'offsite-setup', key });
        const r = await cloud.api('/api/money', { op: 'offsite-send' });
        ctx.closeSheet();
        ctx.toast(r.sent ? 'On. The first locked copy is in your Telegram.' : 'On. The first copy goes on Sunday.');
      } catch (e) {
        go.disabled = false;
        go.textContent = 'Turn on and send the first one';
        msg.textContent = e.message || String(e);
      }
      bk = null; loadBackups();
    });
  });
}

// The watchdog: once a day, after a good sync, if the server has no backup from the last 30 hours
// (the nightly job didn't run), the app asks for one; the server makes it and tells you on Telegram.
const WATCH_KEY = 'finance-helper.backup-watch';
async function backupWatchdog() {
  if (!cloud?.config.signedIn || ctx.DEMO || ctx.state._sealed || !(ctx.state.tx || []).length) return;
  const today = todayISO();
  try { if (localStorage.getItem(WATCH_KEY) === today) return; localStorage.setItem(WATCH_KEY, today); } catch { return; }
  try {
    const list = (await cloud.api('/api/money', { op: 'backups' })).backups || [];
    if (list[0] && Date.now() - list[0].at < 30 * 3600_000) return;
    await cloud.api('/api/money', { op: 'backup-now', late: true });
    bk = null;
    paintBackups();
  } catch { /* the next day tries again; Data & health shows a late backup meanwhile */ }
}

/** Download one server backup as a file to keep, locked with a password if you type one. */
function downloadSheet(id, at) {
  if (!id) return;
  const day = at ? new Date(at).toISOString().slice(0, 10) : todayISO();
  ctx.openSheet(`<h3>Download a backup to keep <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">A copy of all your Money from ${esc(new Date(at || Date.now()).toLocaleString())}, as one file. Keep it somewhere safe (a USB stick, your own cloud). To bring it back: Settings → Data & backups → Restore from a file.</p>
    <form id="dl-form">
      <label class="field"><span>Password (optional, recommended)</span><input id="dl-pw" type="password" autocomplete="new-password" data-testid="dl-pw" placeholder="Leave empty for a plain file"></label>
      <label class="field"><span>The same password again</span><input id="dl-pw2" type="password" autocomplete="new-password" data-testid="dl-pw2"></label>
      <p class="muted small">With a password, the file is locked (AES-256): nobody can read it without the password, and neither can you if you forget it. It isn't saved anywhere.</p>
      <p class="small" id="dl-err" role="alert" style="color:var(--expense)"></p>
      <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" data-testid="dl-go">Download</button></div>
    </form>`, (sheet) => {
    sheet.querySelector('#dl-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = sheet.querySelector('#dl-pw').value;
      const err = sheet.querySelector('#dl-err');
      if (pw !== sheet.querySelector('#dl-pw2').value) { err.textContent = 'The two passwords are not the same.'; return; }
      if (pw && pw.length < 6) { err.textContent = 'Use at least 6 characters (or none).'; return; }
      err.textContent = 'Preparing…';
      try {
        const r = await cloud.api('/api/money', { op: 'backup-get', id });
        const plain = JSON.stringify({ app: 'finance-helper', exportedAt: new Date().toISOString(), backupOf: day, ...r.data }, null, 1);
        let text = plain;
        if (pw) {
          const salt = newSalt();
          const box = await seal(plain, await deriveKey(pw, salt), salt);
          text = JSON.stringify({ app: 'finance-helper', exportedAt: new Date().toISOString(), backupOf: day, ...box });
        }
        ctx.download(`finance-helper-backup-${day}${pw ? '-locked' : ''}.json`, text, 'application/json');
        ctx.state.meta.heldBackup = todayISO().slice(0, 7);
        ctx.persist?.({ quiet: true });
        ctx.closeSheet();
        ctx.toast(pw ? 'Downloaded, locked with your password. Keep the password safe.' : 'Downloaded. Keep the file somewhere safe.');
      } catch (e2) {
        err.textContent = e2.message || 'Could not download it.';
      }
    });
  });
}

function confirmRestore(id) {
  const b = (bk?.list || []).find((x) => x.id === id);
  if (!b) return;
  ctx.openSheet(`<h3>Restore this backup? <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p style="margin-top:0">Your Money goes back to <b>${esc(new Date(b.at).toLocaleString())}</b> (${b.records.toLocaleString()} records) on every device.</p>
    <p class="muted small">Anything added after that is replaced. How things are right now is saved first as a backup, so you can restore that one to undo this.</p>
    <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn danger" id="srv-restore-go" data-testid="srv-restore-go">Restore</button></div>`, (sheet) => {
    sheet.querySelector('#srv-restore-go').addEventListener('click', async () => {
      sheet.querySelector('#srv-restore-go').disabled = true;
      try {
        const r = await cloud.api('/api/money', { op: 'restore', id });
        ctx.closeSheet();
        ctx.toast(`Restored: ${r.records.toLocaleString()} records. Syncing…`);
        const s = await cloud.sync({ check: true });
        after(s);
        bk = null; loadBackups();
      } catch (e) { ctx.closeSheet(); ctx.toast(e.message); }
    });
  });
}

// ---------- Always-on Telegram bot on your server (api/telegram.mjs) ----------

const BOT_MSGS = [
  ['morning', 'Morning (about 9:00)', 'Safe to spend today and the heads-up: bills coming soon and your pay the day before.'],
  ['evening', 'Evening (about 21:00)', 'Only if you logged nothing that day: a reminder to add it.'],
  ['weekly', 'Sunday morning', 'Your week: spent, kept, the biggest leak.'],
  ['monthly', 'On the 1st', 'Last month\'s recap.'],
];
const botMsgsOn = () => ({ morning: true, evening: true, weekly: true, monthly: true, ...(ctx.state.settings.botMsgs || {}) });
function botMsgsHTML() {
  const on = botMsgsOn();
  return `<div class="bot-msgs" data-testid="bot-msgs"><b class="small">Messages the bot sends you</b>
    ${BOT_MSGS.map(([k, t, d]) => `<label class="motion-setting"><span><b>${t}</b><small>${d}</small></span><input type="checkbox" data-bot-msg="${k}" ${on[k] ? 'checked' : ''} aria-label="${t}"></label>`).join('')}</div>`;
}

let botSt = null; // last status from the server
let botBusy = false;
async function loadBotStatus(op = 'status') {
  if (!cloud?.config.signedIn) return;
  botBusy = true; paintBotCard();
  try { botSt = await cloud.api('/api/telegram', { op }); botSt.error = ''; }
  catch (e) { botSt = { ...(botSt || {}), error: e.message }; }
  botBusy = false; paintBotCard();
  if (location.hash === '#telegram') ctx.render(); // the Telegram page shows this status too
  return botSt;
}
/** The always-on bot's last status (null until loaded); asks the server once when it isn't known yet. */
export function serverBot() {
  if (!botSt && !botBusy && cloud?.config.signedIn && !ctx.DEMO) setTimeout(() => loadBotStatus(), 0);
  return botSt;
}
/** The heads-up, sent by the always-on bot right now (api/telegram.mjs op 'soon'). */
export const sendSoonFromServer = () => cloud.api('/api/telegram', { op: 'soon' });
function paintBotCard() {
  const el = document.getElementById('srv-bot-card');
  if (el) el.outerHTML = botCard();
}
/** Settings → Telegram & Binance: the always-on bot that runs on your own server. */
export function botCard() {
  if (!cloud || ctx.DEMO) return '';
  const st = botSt;
  const signed = cloud.config.signedIn;
  let line;
  let btn = '';
  if (!signed) line = 'Sign in to Cloud sync first (the line under the app\'s name), then turn it on here.';
  else if (botBusy && !st) line = 'Checking…';
  else if (st?.error) { line = esc(st.error); btn = '<button class="btn" data-act="srv-bot-check">Check again</button>'; }
  else if (st && st.configured === false) line = esc(st.why);
  else if (st?.on) {
    line = `On: <b>@${esc(st.bot)}</b> answers day and night, even with your computer off. What you send goes straight into your Money and shows here within a minute.${st.lastError ? ` <br><span style="color:var(--expense)">Last problem: ${esc(st.lastError)}</span>` : ''}`;
    btn = '<button class="btn" data-act="srv-bot-off">Turn off</button>';
  } else if (st) {
    line = `Off. <b>@${esc(st.bot)}</b> is ready on your server.${st.elsewhere ? ' Telegram now sends its messages somewhere else (an old address): turning it on here takes them back.' : ''}`;
    btn = '<button class="btn primary" data-act="srv-bot-on" data-testid="srv-bot-on">Turn on</button>';
  } else line = 'Checking…';
  if (signed && !st && !botBusy) setTimeout(() => loadBotStatus(), 0);
  return `<section class="card" id="srv-bot-card" data-testid="srv-bot-card"><h2>Always-on bot (your server)</h2>
    <p class="muted small" style="margin-top:0">${line}</p>
    <p class="muted small">Type <code>coffee 35</code>, <code>+500 salary</code>, <code>yesterday 120 lunch</code>. Each reply has an Undo button. /today /month /balance /last /undo</p>
    ${st?.on ? botMsgsHTML() : ''}
    ${btn ? `<div class="btns">${btn}</div>` : ''}
  </section>`;
}


function refreshCard() {
  const el = document.getElementById('cloud-card');
  if (el) el.outerHTML = cloudCard();
  paintStatus();
}

/** Records that came from the other device show at once, but never while you are typing or in a sheet. */
let renderWaiting = false;
function renderWhenFree() {
  const a = document.activeElement;
  const typing = a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(a.type)) || a.isContentEditable);
  if (!typing && !document.querySelector('.sheet')) { renderWaiting = false; ctx.render(); return; }
  if (renderWaiting) return;
  renderWaiting = true;
  const again = () => setTimeout(() => { renderWaiting = false; renderWhenFree(); }, 300);
  document.addEventListener('focusout', again, { once: true });
}

// ---------- Sync status under the app's name (instead of "Private & Offline") ----------

const STYLE = `
.brand-sub.fh-sync{cursor:default;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;background:none;border:0;padding:2px 6px;margin-left:-6px;border-radius:6px;font:inherit;font-size:10.5px;font-weight:600;color:var(--faint);text-align:left;transition:background .15s,color .15s}
.brand-sub.fh-sync[data-act]{cursor:pointer}
.brand-sub.fh-sync[data-act]:hover,.brand-sub.fh-sync[data-act]:focus-visible{color:var(--text);background:color-mix(in srgb,var(--surface-2) 85%,transparent);outline:none}
.brand-sub.fh-sync[data-act]:focus-visible{box-shadow:0 0 0 2px var(--gold)}
.brand-sub.fh-sync.warn{color:var(--gold)}
.brand-sub.fh-sync.bad{color:var(--expense)}
.brand-sub.fh-sync .brand-dot{transition:background .3s}
.brand-sub.fh-sync.busy .brand-dot{background:var(--gold);box-shadow:0 0 6px var(--gold);animation:fhPulse 1s ease-in-out infinite}
.brand-sub.fh-sync.warn .brand-dot{background:var(--gold);box-shadow:none}
.brand-sub.fh-sync.bad .brand-dot{background:var(--expense);box-shadow:none}
.brand-sub.fh-sync.off .brand-dot{background:var(--faint);box-shadow:none}
@keyframes fhPulse{50%{opacity:.35}}
.whatsnew section{margin:0 0 12px}.whatsnew ul{margin:6px 0 0;padding-left:20px;color:var(--muted)}.whatsnew li{margin:3px 0}
.fh-ver{display:block;font-size:10px;font-weight:600;color:var(--faint);cursor:pointer;line-height:1.3;width:max-content}
.fh-ver:hover{color:var(--gold)}
#update-badge.fh-update{display:none}
@media (min-width:720px){#update-badge.fh-update{display:block;width:100%;margin:0 0 12px;padding:7px 10px;font-size:12.5px;white-space:nowrap;text-align:center}}
`;
function injectStyle() {
  if (document.getElementById('fh-standalone-style')) return;
  const st = document.createElement('style');
  st.id = 'fh-standalone-style';
  st.textContent = STYLE;
  document.head.appendChild(st);
}

/** The app's version, its own small line under the name (a click opens About & updates). */
function paintVersion() {
  const meta = document.querySelector('.tabbar .brand-meta');
  if (!meta || meta.querySelector('.fh-ver')) return;
  const v = document.createElement('span');
  v.className = 'fh-ver';
  v.dataset.testid = 'app-version';
  v.textContent = `Version ${APP_VERSION}`;
  v.title = 'Data & health';
  meta.appendChild(v);
}

/**
 * No internet: a small pill at the top on every screen (the sync line under the name is hidden on
 * phones). Everything keeps working; what you add is kept here and sent when you're back online.
 */
function paintOffline() {
  if (typeof document === 'undefined') return;
  const off = navigator.onLine === false;
  let el = document.getElementById('fh-offline');
  if (!off) { el?.remove(); return; }
  if (el) return;
  el = document.createElement('div');
  el.id = 'fh-offline';
  el.setAttribute('role', 'status');
  el.dataset.testid = 'offline-pill';
  el.title = 'No internet. What you add is kept here and sent when you\'re back.';
  // On a phone only "Offline" shows (css): the long line covered the page title.
  el.innerHTML = '<i></i>Offline<span> · what you add is kept and sent when you\'re back</span>';
  document.body.appendChild(el);
}

function backupTooltipPart() {
  const at = lastServerBackup();
  if (!at) return '';
  const d = new Date(at);
  const when = `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  return ` · Last server backup: ${when}`;
}

function paintStatus() {
  if (typeof document === 'undefined') return;
  const el = document.querySelector('.tabbar .brand-sub');
  if (el && (!cloud || ctx.DEMO)) { el.innerHTML = '<i class="brand-dot"></i>Example data'; paintVersion(); return; }
  if (!el) return;
  const st = cloud.status;
  const cfg = cloud.config;
  const s = syncSummary({
    server: isDesktop() || serverHere !== false || cfg.signedIn,
    signedIn: cfg.signedIn,
    busy: st.busy,
    state: st.state,
    dirty: cfg.dirty,
    okAt: cfg.okAt,
    online: typeof navigator === 'undefined' || navigator.onLine !== false,
  });
  el.className = `brand-sub fh-sync ${s.tone}`;
  el.innerHTML = `<i class="brand-dot"></i>${esc(s.text)}`;
  paintVersion();
  const bkPart = cfg.signedIn ? backupTooltipPart() : '';
  el.title = s.act === 'cloud-signin'
    ? 'Sign in so this device and your other one share the same Money'
    : s.act === 'cloud-sync'
      ? `Click to sync now${bkPart}`
      : `${s.text}${bkPart}`;
  el.dataset.testid = 'sync-status';
  if (s.act) {
    el.dataset.act = s.act;
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    if (!el.dataset.fhKey) {
      el.dataset.fhKey = '1';
      el.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && el.dataset.act) {
          e.preventDefault();
          el.click();
        }
      });
    }
  } else {
    delete el.dataset.act;
    el.removeAttribute('role');
    el.removeAttribute('tabindex');
  }
}
export const _probe = probeServer;

// ---------- Server PIN and devices ----------

function openChangePin() {
  ctx.openSheet(`<h3>Change your server PIN <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">The PIN you sign in with on the web and the desktop. This device stays signed in; on new devices use the new PIN.</p>
    <form id="cp-form"><label class="field"><span>Current PIN</span><input id="cp-old" type="password" inputmode="numeric" required autocomplete="current-password"></label>
      <label class="field"><span>New PIN (4 to 12 digits)</span><input id="cp-new" type="password" inputmode="numeric" required minlength="4" maxlength="12" autocomplete="new-password"></label>
      <label class="field"><span>New PIN again</span><input id="cp-new2" type="password" inputmode="numeric" required autocomplete="new-password"></label>
      <p class="small" id="cp-err" role="alert" style="color:var(--expense)"></p>
      <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" data-testid="cp-go">Change PIN</button></div></form>`, (sheet) => {
    sheet.querySelector('#cp-old').focus();
    sheet.querySelector('#cp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = sheet.querySelector('#cp-err');
      const a = sheet.querySelector('#cp-new').value;
      if (!/^\d{4,12}$/.test(a)) { err.textContent = 'Use 4 to 12 digits.'; return; }
      if (a !== sheet.querySelector('#cp-new2').value) { err.textContent = 'The two new PINs are different.'; return; }
      try { await cloud.changePin(sheet.querySelector('#cp-old').value, a); ctx.closeSheet(); ctx.toast('PIN changed'); } catch (e2) { err.textContent = e2.message; }
    });
  });
}

async function openDevices() {
  let r;
  try { r = await cloud.devices(); } catch (e) { ctx.toast(e.message); return; }
  const rows = (r.devices || []).map((d) => `<div class="kv"><span>${esc(d.label)}${d.sid === r.current ? ' <b class="income">· this device</b>' : ''}<br><small class="muted">last sign-in ${d.lastSeen ? esc(new Date(d.lastSeen).toLocaleString()) : '—'}</small></span><b>${d.sid === r.current ? '' : `<button type="button" class="btn sm" data-act="cloud-revoke" data-sid="${esc(d.sid)}">Sign out</button>`}</b></div>`).join('');
  const mine = localPasskeyId();
  const keys = (r.passkeys || []).map((k) => `<div class="kv"><span>👆 ${esc(k.label)}${k.id === mine ? ' <b class="income">· this device</b>' : ''}<br><small class="muted">fingerprint sign-in, made ${k.created ? esc(new Date(k.created).toLocaleDateString()) : '—'}</small></span><b><button type="button" class="btn sm" data-act="pk-remove" data-id="${esc(k.id)}" data-mine="${k.id === mine ? '1' : ''}">Remove</button></b></div>`).join('');
  if (document.querySelector('.sheet')) ctx.closeSheet();
  ctx.openSheet(`<h3>Your devices <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">Every device signed in to your server. Sign out one you no longer use (an old computer, Life System): it must enter the PIN again.</p>
    <div class="set-kv-list" data-testid="devices-list">${rows || '<div class="kv"><span class="muted">No devices listed.</span></div>'}</div>
    ${keys ? `<p class="muted small" style="margin:12px 0 4px">Fingerprint / face sign-in</p><div class="set-kv-list" data-testid="passkey-list">${keys}</div>` : ''}
    <div class="btns"><button type="button" class="btn" data-close>Close</button></div>`);
}

// ---------- A Google Sheet that keeps itself up to date ----------

async function openSheetFeed(reset = false) {
  let r;
  try { r = await cloud.api('/api/calendar', { op: reset ? 'sheet-reset' : 'sheet-link' }); } catch (e) { ctx.toast(e.message); return; }
  const formula = (u) => `=IMPORTDATA("${u}")`;
  const line = (title, u, id) => `<p class="small" style="margin:10px 0 4px"><b>${title}</b></p><div class="phone-link" data-testid="${id}"><code>${esc(formula(u))}</code><button type="button" class="btn sm" data-act="copy-text" data-text="${esc(formula(u))}">Copy</button></div>`;
  if (document.querySelector('.sheet')) ctx.closeSheet();
  ctx.openSheet(`<h3>Your Money in Google Sheets <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">A sheet that fills itself from your server and stays up to date (Google refreshes it about every hour). No Google sign-in needed. It only reads: changes in the sheet don't come back here.</p>
    <ol class="muted small" style="padding-left:18px;margin:6px 0"><li>Open <b>sheets.new</b> (a new Google Sheet).</li><li>Copy a line below and paste it in cell <b>A1</b>, press Enter.</li><li>For the second one, add a sheet (＋ bottom left) and paste it in A1 there.</li></ol>
    ${line('Every record', r.records, 'sheet-records')}
    ${line('Month by month', r.months, 'sheet-months')}
    <p class="muted small">Anyone with these lines can read your Money: keep the sheet private. "New links" stops the old ones working.</p>
    <div class="btns"><button type="button" class="btn" data-act="sheet-reset">New links</button><button type="button" class="btn primary" data-close>Done</button></div>`);
}

// ---------- Payments recorded by themselves from the phone ----------

/** The newest Android app: CI adds it to every release. */
export const ANDROID_APK = 'https://github.com/vicuvi1/Finance-Helper-App/releases/latest/download/finance-helper.apk';
/** Without a saved signing key each release is signed anew, and Android refuses it over the old app. */
const APK_NOTE = 'Android says it can\'t install it over the old one? Answer what waits in To check, see that the app is synced, uninstall the old app, then install the new one and allow notifications again.';

/** In the Android app: allow reading notifications, then pick the bank apps (window.FHAndroid, android/). */
const hourSel = (k, v) => `<select data-pp-quiet="${k}" aria-label="Quiet ${k}">${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === Number(v) ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`;
/** The three quiet-hour controls → the app keeps them. */
function saveQuiet(sheet) {
  const q = (k) => sheet.querySelector(`[data-pp-quiet="${k}"]`);
  const on = q('on').checked;
  const from = Number(q('from')?.value ?? 22);
  const to = Number(q('to')?.value ?? 8);
  try { window.FHAndroid.setQuiet(on, from, to); } catch { /* older app */ }
  ctx.toast(!on ? 'Quiet hours off' : from === to ? 'Pick two different hours' : `Quiet from ${String(from).padStart(2, '0')}:00 to ${String(to).padStart(2, '0')}:00`);
  paintAndroid(sheet);
}

function paintAndroid(sheet) {
  const box = sheet.querySelector('#pp-android-body');
  if (!box || !window.FHAndroid) return;
  let st = {};
  try { st = JSON.parse(window.FHAndroid.status() || '{}'); } catch { /* older app */ }
  const apps = (st.apps || []).sort((a, b) => (b.seen || 0) - (a.seen || 0));
  let setup = {};
  try { setup = JSON.parse(window.FHAndroid.setupStatus?.() || '{}'); } catch { /* older app */ }
  const items = window.FHAndroid.setupStatus ? setupItems(setup, ctx.state) : [];
  const okN = items.filter((x) => x.ok).length;
  const checkHTML = items.length ? `<div class="ppay-setup" data-testid="pp-setup"><b>${okN === items.length ? '✓ Everything is set' : `Setup check: ${okN} of ${items.length} ready`}</b>
    ${items.map((x) => `<div class="ppay-check ${x.ok ? 'ok' : 'bad'}"><span class="ppay-ic" aria-hidden="true">${x.ok ? '✓' : '!'}</span><span><b>${esc(x.title)}</b><small>${esc(x.text)}</small></span>${!x.ok && x.fix ? `<button type="button" class="btn sm${x.id === 'battery' || x.id === 'listener' ? ' primary' : ''}" data-pp-fix="${esc(x.fix)}">Fix</button>` : ''}</div>`).join('')}
    ${setup.queued ? `<p style="margin:6px 0 0">${setup.queued} waiting to be sent (no internet when they came).</p>` : ''}</div>` : '';
  box.innerHTML = `${checkHTML}${st.listener
    ? '<p style="margin:0 0 8px">✓ <b>Step 1 done:</b> the app can read notifications.</p>'
    : '<p style="margin:0 0 8px"><b>Step 1:</b> let the app read notifications (Android asks once). It sends only your bank apps\' payments to your server.</p><button type="button" class="btn primary sm" data-pp-android="allow">Allow reading notifications</button>'}
    <p style="margin:12px 0 6px"><b>Step 2:</b> your bank apps. ${apps.length ? 'Tick the ones whose payments to record:' : 'Pay once with your card (or wait for your bank\'s next notification): the bank app shows up here.'}</p>
    ${apps.map((a) => `<label class="ppay-app"><input type="checkbox" data-pp-app="${esc(a.pkg)}" ${a.on ? 'checked' : ''}><span><b>${esc(a.label)}</b><small>${esc(a.example)}</small>${a.held ? `<small data-testid="pp-held">${a.held} payment${a.held === 1 ? '' : 's'} kept on the phone: tick to record ${a.held === 1 ? 'it' : 'them'}.</small>` : ''}</span></label>`).join('')}
    ${st.queued ? `<p style="margin:8px 0 0">${st.queued} payment${st.queued === 1 ? '' : 's'} waiting to be sent (no internet).</p>` : ''}
    <label class="ppay-app" style="margin-top:10px"><input type="checkbox" data-pp-ask ${st.askFirst !== false ? 'checked' : ''}><span><b>Ask me before saving</b><small>Each payment comes as a question: "💳 120 MDL · Linella" with your two likeliest categories as buttons, and More… (every category, card, amount, note, Ignore). Off: saved by itself. Either way you then see "✅ 120 MDL · Linella" with what is left today, Undo and Change. On Android 16 (Samsung One UI 8) it also shows in the status bar and the Now Bar.</small></span></label>${st.waiting ? `<p style="margin:4px 0 0">${st.waiting} payment${st.waiting === 1 ? '' : 's'} waiting for your answer. ${window.FHAndroid.waiting ? '<button type="button" class="linkish" data-act="tocheck-open" data-testid="pp-waiting">See them in To check</button>' : 'Look in the notifications.'}</p>` : ''}
    ${st.skipped?.length ? `<details class="ppay-skipped" data-testid="pp-skipped"><summary>Not saved lately (${st.skipped.length})</summary><p>Messages with an amount that weren't a payment. A real one here? Add it by hand, and tell the developer how the bank wrote it.</p>${[...st.skipped].reverse().map((x) => `<div class="ppay-app"><span><b>${esc(x.why)}</b><small>${esc(x.text)}</small></span></div>`).join('')}</details>` : ''}
    <label class="ppay-app"><input type="checkbox" data-pp-alerts ${st.alerts !== false ? 'checked' : ''}><span><b>Phone alerts</b><small>A bill due soon (with Paid and Tomorrow buttons), a budget at 80%, money running low: checked about once an hour. A payment that takes a budget over says so at once.</small></span></label>
    ${st.quiet ? `<label class="ppay-app"><input type="checkbox" data-pp-quiet="on" ${st.quiet.on ? 'checked' : ''}><span><b>Quiet hours</b><small>No alerts (they come in the morning), and payment questions without a sound.</small></span></label>${st.quiet.on ? `<div class="ppay-quiet" data-testid="pp-quiet"><label>From ${hourSel('from', st.quiet.from)}</label><label>to ${hourSel('to', st.quiet.to)}</label></div>` : ''}` : ''}
    <p style="margin:10px 0 0">App version <b>${esc(st.version || '?')}</b>${st.latest && st.version && st.latest !== st.version ? ` · <b>${esc(st.latest)}</b> is out: check the notification to update` : ''} · <button type="button" class="linkish" data-pp-android="update">Check for an update</button></p>
    <p style="margin:6px 0 0">Add the <b>Safe to spend today</b> widget: press and hold the home screen → Widgets → Finance Helper.</p>
    <p style="margin:6px 0 0">Quick add from anywhere: swipe down twice from the top → ✏️ edit the tiles → drag <b>Add a record</b> in. Tap it (or + on the widget): a number pad with your usual categories, and one-tap buttons for what you log often. It also works without internet.</p>`;
}

async function openPhonePay(reset = false) {
  let url;
  try { url = (await cloud.api('/api/capture', { op: reset ? 'reset' : 'link' })).url; } catch (e) { ctx.toast(e.message); return; }
  const st = ctx.state;
  const cards = activeAccounts(st).filter((a) => a.kind !== 'crypto' && !a.savings);
  const def = st.settings.capture?.account || '';
  const rows = cards.map((a) => `<label class="ppay-card"><span>${esc(a.name)}</span><input inputmode="numeric" maxlength="4" placeholder="1234" value="${esc(a.last4 || '')}" data-pp-last4="${esc(a.id)}" aria-label="Last 4 digits of ${esc(a.name)}"></label>`).join('');
  if (document.querySelector('.sheet')) ctx.closeSheet();
  ctx.openSheet(`<h3>Record payments automatically <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">Each time you pay, your phone sends the payment to your server and it's recorded by itself: the amount, the shop and the card. The apps get it within a minute, and the Telegram bot (if it's on) tells you, with Undo. The same payment sent twice is recorded once.</p>
    <p class="small" style="margin:10px 0 4px"><b>Your private link</b> (anyone with it can add records: keep it to yourself)</p>
    <div class="phone-link" data-testid="pp-link"><code>${esc(url)}</code><button type="button" class="btn sm" data-act="copy-text" data-text="${esc(url)}">Copy</button></div>
    ${window.FHAndroid ? `<div class="ppay-how" data-testid="pp-android"><b>This phone</b><div id="pp-android-body" class="muted small" style="margin-top:6px">Checking…</div></div>` : ''}
    <details class="ppay-how"${window.FHAndroid ? '' : ' open'}><summary><b>iPhone</b> (Apple Pay)</summary><ol>
      <li>Open <b>Shortcuts</b> → <b>Automation</b> → <b>＋</b> → <b>Wallet</b>.</li>
      <li>Choose your cards, pick <b>Run Immediately</b>, then <b>Next</b> → <b>New Blank Automation</b>.</li>
      <li>Add the action <b>Get Contents of URL</b>. Paste the link. Tap ▸: Method <b>POST</b>, Request Body <b>JSON</b>, and add 3 text fields:
        <code>amount</code> = Shortcut Input › <b>Amount</b>, <code>merchant</code> = <b>Merchant</b>, <code>card</code> = <b>Card</b> (or Name).</li>
      <li>Optional: add <b>Get Dictionary Value</b> “text” and <b>Show Notification</b> to see what was saved.</li></ol></details>
    <details class="ppay-how"><summary><b>Android</b> (your bank's notification or SMS)</summary>
      <p class="small" style="margin:8px 0 4px"><b>Easiest:</b> install the <a href="${ANDROID_APK}" target="_blank" rel="noopener">Finance Helper app for Android</a> on the phone, open this screen there and follow two steps. ${APK_NOTE}</p><p class="small">Or, without the app:</p><ol>
      <li>Install <b>MacroDroid</b> (free, Play Store) and allow it to read notifications.</li>
      <li><b>Add macro</b> → Trigger <b>Notification</b> → <b>Notification received</b> → choose your bank's app (or Trigger <b>SMS received</b> from your bank).</li>
      <li>Action <b>Web interactions</b> → <b>HTTP request</b>: method <b>POST</b>, paste the link, Body <b>text/plain</b> with the magic text <b>[notification]</b> (for SMS: <b>[sms_message]</b>).</li>
      <li>Save. Codes, declined payments and messages without an amount are ignored.</li></ol></details>
    <p class="small" style="margin:12px 0 4px"><b>Which card is it?</b> The last 4 digits of each card (from the bank's message), so payments go to the right account.</p>
    <div class="ppay-cards">${rows || '<p class="muted small">No cards yet.</p>'}</div>
    <label class="field" style="margin-top:8px"><span>When the card isn't known</span><select id="pp-default"><option value="">The usual account for the category</option>${cards.map((a) => `<option value="${esc(a.id)}"${a.id === def ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
    <label class="field"><span>Try it: paste a bank message</span><textarea id="pp-try" rows="2" placeholder="Plata 120,50 MDL la LINELLA, card *4821" data-testid="pp-try"></textarea></label>
    <p class="muted small" id="pp-preview" data-testid="pp-preview" aria-live="polite"></p>
    <div class="btns"><button type="button" class="btn" data-act="phone-pay-reset">New link</button><button type="button" class="btn primary" data-close>Done</button></div>`, (sheet) => {
    const save = () => { st.settings.updatedAt = Date.now(); ctx.commit(); };
    if (window.FHAndroid) {
      try { window.FHAndroid.setCapture(url); } catch { /* older app */ }
      paintAndroid(sheet);
      const again = () => {
        if (!document.body.contains(sheet)) { document.removeEventListener('visibilitychange', again); return; }
        paintAndroid(sheet);
      };
      document.addEventListener('visibilitychange', again);
      sheet.addEventListener('click', (e) => {
        if (e.target.closest('[data-pp-android="allow"]')) window.FHAndroid.openListenerSettings();
        const fx = e.target.closest('[data-pp-fix]');
        if (fx) { try { window.FHAndroid.fix(fx.dataset.ppFix); } catch { window.FHAndroid.openListenerSettings(); } }
        if (e.target.closest('[data-pp-android="update"]')) { try { window.FHAndroid.checkUpdate(); ctx.toast('Checking… a notification says if there is a new version'); } catch { ctx.toast('Update this app once by hand to get this'); } }
      });
      sheet.addEventListener('change', (e) => { if (e.target.matches?.('[data-pp-quiet]')) { saveQuiet(sheet); return; } if (e.target.matches?.('[data-pp-ask]')) { try { window.FHAndroid.setAskFirst(e.target.checked); } catch { /* older app */ } ctx.toast(e.target.checked ? 'Each payment will ask you first' : 'Payments are saved by themselves (check them later)'); return; } if (e.target.matches?.('[data-pp-alerts]')) { try { window.FHAndroid.setAlerts(e.target.checked); } catch { /* older app */ } ctx.toast(e.target.checked ? 'Phone alerts on' : 'Phone alerts off'); return; } const pkg = e.target.dataset?.ppApp; if (pkg) { window.FHAndroid.setApp(pkg, e.target.checked); ctx.toast(e.target.checked ? 'Its payments will be recorded' : 'Not recorded any more'); setTimeout(() => paintAndroid(sheet), 400); } });
    }
    sheet.querySelectorAll('[data-pp-last4]').forEach((inp) => inp.addEventListener('change', () => {
      const a = st.settings.accounts.find((x) => x.id === inp.dataset.ppLast4);
      const v = inp.value.replace(/\D/g, '').slice(-4);
      inp.value = v;
      if (!a || (a.last4 || '') === v) return;
      a.last4 = v;
      touch(a);
      save();
    }));
    sheet.querySelector('#pp-default').addEventListener('change', (e) => {
      st.settings.capture = { ...(st.settings.capture || {}), account: e.target.value };
      save();
    });
    const prev = sheet.querySelector('#pp-preview');
    sheet.querySelector('#pp-try').addEventListener('input', (e) => {
      const p = readPayment({ text: e.target.value });
      if (!e.target.value.trim()) { prev.textContent = ''; return; }
      if (p.kind === 'skip') { prev.textContent = `Ignored: ${p.why}`; return; }
      if (p.kind === 'withdraw' || p.kind === 'own') {
        prev.textContent = `Would save as a move: ${formatMoney(p.amount, p.currency || st.settings.currency || 'MDL', { reveal: true })} · ${p.kind === 'withdraw' ? 'cash withdrawal, to your Cash account' : 'between your own accounts (when both cards are known)'}`;
        return;
      }
      const acc = st.settings.accounts.find((a) => a.id === accountFor(st, p));
      prev.textContent = `Would save: ${p.kind === 'income' ? 'money in' : 'spent'} ${formatMoney(p.amount, p.currency || st.settings.currency || 'MDL', { reveal: true })} · ${p.merchant || 'Card payment'} · ${acc ? acc.name : 'the usual account'}${p.last4 && !acc ? ` (no card ending ${p.last4} yet: type it above)` : ''}`;
    });
  });
}

// ---------- On your phone ----------

/** The web address to open on the phone: this site on the web, the server on the desktop. */
const phoneLink = () => (isWeb() ? location.origin : baseUrl());

function openPhoneGuide() {
  const link = phoneLink();
  if (document.querySelector('.sheet')) ctx.closeSheet();
  ctx.openSheet(`<h3>Money on your phone <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">The same app, with the same records: open this address on your phone, sign in with your PIN once, and add it to the home screen. It opens full screen, works offline and syncs with this ${isDesktop() ? 'computer' : 'device'}.</p>
    <div class="phone-link" data-testid="phone-link"><code>${esc(link)}</code><button type="button" class="btn sm" data-act="phone-copy">Copy</button></div>
    <div class="phone-steps">
      <div><b>Android</b><ol><li><b>Best:</b> <a href="${ANDROID_APK}" target="_blank" rel="noopener" data-testid="android-apk">download the Finance Helper app</a> on the phone and open it (Android asks to allow installing from your browser once). It records your bank's payments by itself and has a Safe to spend widget. ${APK_NOTE}</li><li>Or open the address in Chrome → ⋮ → <b>Install app</b>.</li></ol></div>
      <div><b>iPhone (Safari)</b><ol><li>Open the address in Safari.</li><li>Tap the Share button □↑ → <b>Add to Home Screen</b>.</li></ol></div>
    </div>
    <p class="muted small">Press and hold the icon on the home screen for <b>Add expense</b>, <b>Add income</b> and <b>Plan</b> straight away.</p>
    <div class="btns"><button type="button" class="btn" data-close>Close</button></div>`);
}

// ---------- Fingerprint / face sign-in (passkeys) ----------

async function setupPasskey() {
  if (!(await hasReader())) { ctx.toast('No fingerprint, face or Windows Hello found on this device. Set it up in the device settings first.'); return; }
  try {
    const opts = await cloud.passkeyOptions('register');
    const answer = await makePasskey(opts, { label: deviceLabel() });
    await cloud.passkeyRegister(answer);
    setLocalPasskey(answer.credentialId);
    ctx.toast('Done: next time, sign in with your fingerprint or face. The PIN still works too.');
    refreshCard();
  } catch (e) {
    ctx.toast(e?.name === 'NotAllowedError' ? 'Cancelled.' : e?.name === 'InvalidStateError' ? 'This device already has fingerprint sign-in.' : e.message || 'Could not set up fingerprint sign-in.');
  }
}

async function signInWithPasskey(sheet) {
  const err = sheet.querySelector('#cloud-err');
  err.textContent = 'Waiting for your fingerprint or face…';
  try {
    const answer = await usePasskey(await cloud.passkeyOptions('login'));
    await cloud.signInPasskey(answer);
    ctx.closeSheet();
    ctx.toast('Signed in. Syncing your Money…');
    const r = await cloud.sync();
    after(r);
    ctx.toast(r.ok ? (r.got ? `Synced: ${r.got} records came from the server` : 'Synced') : r.error);
    ctx.render();
  } catch (e) {
    if (/Unknown passkey/.test(e.message || '')) setLocalPasskey(false);
    err.textContent = e?.name === 'NotAllowedError' ? 'Cancelled. Use your PIN, or try again.' : e.message || 'Fingerprint sign-in failed: use your PIN.';
  }
}

// ---------- Sign in ----------

export function openSignIn({ first = false, keep = false } = {}) {
  ctx.openSheet(`<h3>${first ? 'Sign in to load your Money' : keep ? 'Keep this device in step' : 'Sign in to Cloud sync'} <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">${keep ? 'This device is not syncing, so the web and desktop apps can show different numbers. Sign in with your server PIN: the records here and on the server are merged (the newest edit of each wins, nothing is deleted).' : 'Your server PIN (the one Life System used). It is checked by the server and never stored here.'}</p>
    ${passkeyHere() && hasLocalPasskey() ? '<button type="button" class="btn primary" style="width:100%;margin-bottom:12px" data-testid="pk-signin" id="pk-signin">👆 Use fingerprint or face</button><p class="muted small" style="text-align:center;margin:0 0 8px">or your PIN</p>' : ''}
    <form id="cloud-form">
      <label class="field"><span id="cloud-pin-label">PIN</span><input id="cloud-pin" type="password" inputmode="numeric" autocomplete="current-password" required minlength="4" maxlength="12" data-testid="cloud-pin"></label>
      <details id="cloud-forgot" style="margin:8px 0" data-testid="cloud-forgot"><summary class="muted small">Forgot your PIN? (or first time on this server)</summary>
        <p class="muted small" style="margin:6px 0">Paste the server's setup key and type a <b>new</b> PIN above (4 to 8 digits). The key is <b>CRON_SECRET</b> in Vercel → your project → Settings → Environment Variables. Every other device is signed out and signs in again with the new PIN.</p>
        <label class="field"><span>Server setup key</span><input id="cloud-setup" type="password" autocomplete="off" data-testid="cloud-setup"></label></details>
      <p class="muted small" id="cloud-err" role="alert" style="color:var(--danger, #e66)"></p>
      <div class="btns">${first || keep ? '<button type="button" class="btn" data-close>Not now</button>' : '<button type="button" class="btn" data-close>Cancel</button>'}<button class="btn primary" data-testid="cloud-pin-go">Sign in</button></div>
    </form>`, (sheet) => {
    const form = sheet.querySelector('#cloud-form');
    const pk = sheet.querySelector('#pk-signin');
    if (pk) { pk.addEventListener('click', () => signInWithPasskey(sheet)); pk.focus(); } else sheet.querySelector('#cloud-pin').focus();
    sheet.querySelector('#cloud-forgot').addEventListener('toggle', (e) => {
      sheet.querySelector('#cloud-pin-label').textContent = e.target.open ? 'New PIN' : 'PIN';
      sheet.querySelector('[data-testid="cloud-pin-go"]').textContent = e.target.open ? 'Set the new PIN and sign in' : 'Sign in';
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = sheet.querySelector('#cloud-err');
      err.textContent = 'Signing in…';
      try {
        const setupKey = sheet.querySelector('#cloud-forgot').open ? sheet.querySelector('#cloud-setup').value.trim() : '';
        await cloud.signIn(sheet.querySelector('#cloud-pin').value, { setupKey });
        ctx.closeSheet();
        ctx.toast(setupKey ? 'New PIN set. Use it on your other devices too. Syncing your Money…' : 'Signed in. Syncing your Money…');
        const r = await cloud.sync();
        after(r);
        ctx.toast(r.ok ? (r.got ? `Synced: ${r.got} records came from the server` : 'Synced') : r.error);
        ctx.render();
      } catch (e2) {
        err.textContent = e2.message;
      }
    });
  });
}

// ---------- Import from Life System ----------

async function backupFirst(label) {
  try { await ctx.backupNow?.(); } catch { /* desktop/Drive backup is a bonus */ }
  if (!isDesktop()) {
    try { ctx.download(`finance-helper-before-life-import-${todayISO()}.json`, JSON.stringify({ app: 'finance-helper', exportedAt: new Date().toISOString(), note: label, ...ctx.state }), 'application/json'); } catch { /* ignore */ }
  }
}

async function onImportFile(text) {
  let read;
  try { read = readLifeFile(text); } catch (e) { ctx.toast(e.message); return; }
  if (read.kind === 'sealed') {
    ctx.openSheet(`<h3>Money was locked with its PIN <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
      <p class="muted" style="margin-top:0">Enter the Money PIN you used in Life System. The file is opened here only.</p>
      <form id="li-pin-form"><label class="field"><span>Money PIN</span><input id="li-pin" type="password" inputmode="numeric" required></label>
      <p class="muted small" id="li-err" role="alert"></p>
      <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Open</button></div></form>`, (sheet) => {
      sheet.querySelector('#li-pin').focus();
      sheet.querySelector('#li-pin-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const plain = await openImported(read.box, sheet.querySelector('#li-pin').value);
          ctx.closeSheet();
          onImportFile(plain);
        } catch { sheet.querySelector('#li-err').textContent = 'Wrong PIN for this file.'; }
      });
    });
    return;
  }
  if (ctx.state._sealed) { ctx.toast('Unlock the app first.'); return; }
  const incoming = incomingState(read.state);
  const p = previewImport(ctx.state, incoming);
  const range = p.first ? ` from ${p.first} to ${p.last}` : '';
  ctx.openSheet(`<h3>Import from Life System <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">${esc(read.from)}: ${p.records} records${range}.</p>
    <div class="set-kv-list" data-testid="life-import-preview">
      <div class="kv"><span>New records to add</span><b>${p.add}</b></div>
      <div class="kv"><span>Records with a newer edit in the file</span><b>${p.update}</b></div>
      <div class="kv"><span>Already the same here</span><b>${p.same}</b></div>
      <div class="kv"><span>Only on this device (kept)</span><b>${p.keep}</b></div>
      ${p.other ? `<div class="kv"><span>New people, bills, invoices, goals</span><b>${p.other}</b></div>` : ''}
    </div>
    <p class="muted small">A backup of this device's data is made first${isDesktop() ? ' (Documents → Finance Helper → Backups)' : ' (downloaded as a file)'}. Nothing is deleted; Ctrl+Z undoes the import.</p>
    <div class="btns"><button class="btn" data-close>Cancel</button><button class="btn primary" id="li-go" data-testid="life-import-go">Back up and import</button></div>`, (sheet) => {
    sheet.querySelector('#li-go').addEventListener('click', async () => {
      sheet.querySelector('#li-go').disabled = true;
      await backupFirst('Before importing from Life System');
      const merged = mergeImport(ctx.state, incoming);
      // An undoable change like any other (one step), then the cloud gets it.
      Object.assign(ctx.state, merged);
      for (const k of Object.keys(ctx.state)) if (!(k in merged)) delete ctx.state[k];
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(`Imported from Life System: ${p.add} new, ${p.update} updated`);
    });
  });
}

// ---------- Update badge (next to the app's name) ----------

function paintBadge() {
  const brand = document.querySelector('.tabbar .brand');
  if (!brand) return;
  let b = document.getElementById('update-badge');
  const u = updateStatus();
  const web = webUpdateWaiting();
  const show = web || ['available', 'downloading', 'ready', 'error'].includes(u.status) && u.status !== 'error';
  if (!show) { b?.remove(); return; }
  if (!b) {
    b = document.createElement('button');
    b.type = 'button';
    b.id = 'update-badge';
    b.className = 'btn small primary fh-update';
    b.dataset.testid = 'update-badge';
    // Its own row under the name, so the name and the sync line keep their room.
    brand.insertAdjacentElement('afterend', b);
  }
  const label = web ? 'Reload to update' : u.status === 'ready' ? 'Restart to update' : u.status === 'downloading' ? `Downloading ${u.percent}%` : 'Update available';
  b.textContent = label;
  b.dataset.act = web ? 'update-reload' : u.status === 'ready' ? 'update-install' : u.status === 'available' ? 'update-download' : 'go-updates';
  b.title = label;
}

// ---------- Clicks ----------

export function onClick(act, el) {
  if (act === 'cloud-signin') { openSignIn(); return true; }
  if (act === 'cloud-pin') { openChangePin(); return true; }
  if (act === 'cloud-devices') { openDevices(); return true; }
  if (act === 'phone-guide') { openPhoneGuide(); return true; }
  if (act === 'phone-pay' || act === 'phone-pay-reset') { openPhonePay(act === 'phone-pay-reset'); return true; }
  if (act === 'sheet-feed' || act === 'sheet-reset') { openSheetFeed(act === 'sheet-reset'); return true; }
  if (act === 'copy-text') {
    const t = el.dataset.text || '';
    (navigator.clipboard?.writeText(t) || Promise.reject()).then(() => ctx.toast('Copied.'), () => ctx.toast(t));
    return true;
  }
  if (act === 'pk-setup') { setupPasskey(); return true; }
  if (act === 'pk-devices') { openDevices(); return true; }
  if (act === 'pk-remove') {
    const id = el.dataset.id;
    cloud.removePasskey(id).then(() => { if (el.dataset.mine === '1') setLocalPasskey(false); ctx.toast('Fingerprint sign-in removed. The PIN still works.'); openDevices(); refreshCard(); }, (e) => ctx.toast(e.message));
    return true;
  }
  if (act === 'phone-copy') {
    const link = phoneLink();
    (navigator.clipboard?.writeText(link) || Promise.reject()).then(() => ctx.toast('Link copied. Send it to your phone.'), () => ctx.toast(link));
    return true;
  }
  if (act === 'cloud-revoke') {
    const sid = el?.dataset.sid;
    cloud.revokeDevice(sid).then(() => { ctx.toast('Signed out. That device asks for the PIN next time.'); openDevices(); }, (e) => ctx.toast(e.message));
    return true;
  }
  if (act === 'cloud-signout') { cloud.signOut(); refreshCard(); ctx.toast('Signed out of Cloud sync. Your data stays on this device.'); return true; }
  if (act === 'cloud-sync') {
    cloud.sync({ check: true }).then((r) => {
      after(r);
      if (r.ok && !bk && !bkBusy) loadBackups();
      const bkPart = r.ok ? backupTooltipPart() : '';
      ctx.toast(r.ok ? `${r.got ? `Synced: ${r.got} records came in` : 'Synced: the server has everything'}${bkPart}` : r.error || r.skipped);
    });
    refreshCard();
    return true;
  }
  if (act === 'life-import') { document.getElementById('life-import-file')?.click(); return true; }
  if (act === 'go-updates') { location.hash = '#settings'; return true; }
  if (act === 'whats-new') { openWhatsNew(); return true; }
  if (act === 'srv-bot-check') { loadBotStatus(); return true; }
  if (act === 'srv-restore') { confirmRestore(el?.dataset.id); return true; }
  if (act === 'srv-download') { downloadSheet(el?.dataset.id, Number(el?.dataset.at)); return true; }
  if (act === 'srv-download-latest') {
    (bk?.list?.length ? Promise.resolve() : loadBackups()).then(() => {
      const b = bk?.list?.[0];
      if (b) downloadSheet(b.id, b.at); else ctx.toast('No server backup yet: press Back up now first (Settings → Data & backups).');
    });
    return true;
  }
  if (act === 'offsite-on') { offsiteSheet(); return true; }
  if (act === 'offsite-send') {
    bkBusy = 'offsite'; paintBackups();
    cloud.api('/api/money', { op: 'offsite-send' }).then((r) => ctx.toast(r.sent ? 'A locked copy is in your Telegram' : `Not sent: ${r.skipped}`), (e) => ctx.toast(e.message)).finally(() => { bkBusy = ''; bk = null; loadBackups(); });
    return true;
  }
  if (act === 'offsite-off') {
    cloud.api('/api/money', { op: 'offsite-off' }).then(() => ctx.toast('Turned off. The files already in Telegram stay.'), (e) => ctx.toast(e.message)).finally(() => { bk = null; loadBackups(); });
    return true;
  }
  if (act === 'srv-verify') {
    bkBusy = 'verify'; paintBackups();
    cloud.api('/api/money', { op: 'backup-verify' }).then((r) => { const v = r.verify; ctx.toast(v.bad.length ? `${v.bad.length} damaged backup${v.bad.length === 1 ? '' : 's'} found` : `All ${v.checked} backups are whole`); }, (e) => ctx.toast(e.message)).finally(() => { bkBusy = ''; bk = null; loadBackups(); });
    return true;
  }
  if (act === 'srv-backup-now') {
    bkBusy = 'now'; paintBackups();
    cloud.api('/api/money', { op: 'backup-now' }).then(() => ctx.toast('Backup saved on your server'), (e) => ctx.toast(e.message)).finally(() => { bkBusy = ''; bk = null; loadBackups(); });
    return true;
  }
  if (act === 'srv-bot-on') {
    loadBotStatus('on').then((st) => {
      if (st?.on) {
        ctx.toast(`@${st.bot} is always on now. Send it "coffee 35" to try.`);
        // The desktop's own reader stands aside: Telegram can only send to one place.
        if (isDesktop() && window.desktop?.telegram) window.desktop.telegram.disconnect?.().catch(() => {});
      }
    });
    return true;
  }
  if (act === 'srv-bot-off') { loadBotStatus('off').then((st) => { if (st && !st.on) ctx.toast('Always-on bot is off.'); }); return true; }
  return false;
}

// ---------- Start ----------

/** Desktop: the tray icon's "Safe to spend today" (hover the icon by the clock). */
function updateTray() {
  if (ctx.DEMO || ctx.state?._sealed) return;
  if (window.FHAndroid) { try { window.FHAndroid.setWidgetLine(trayLine(ctx.state, todayISO()).line); } catch { /* older app */ } }
  if (!window.desktop?.tray) return;
  try { window.desktop.tray(trayLine(ctx.state, todayISO(), { hidden: isMoneyHidden() })).catch(() => {}); } catch { /* not critical */ }
}

function notifyNow() {
  if (ctx.DEMO || ctx.state._sealed) return;
  runNotices(ctx.state, todayISO(), { hidden: isMoneyHidden() }).catch(() => {});
}

export function init() {
  if (started || typeof document === 'undefined') return;
  started = true;
  // Where Money is kept on this device (IndexedDB behind a localStorage-like store): for tests and the console.
  try {
    const st = deviceStorage() || globalThis.localStorage;
    // A read writes a waiting save first (saves wait 400 ms to group a burst of changes).
    globalThis.__fhStore = { getItem: (k) => { flushSave(); return st.getItem(k); }, setItem: (k, v) => st.setItem(k, v), removeItem: (k) => st.removeItem(k), flush: () => st.flush?.() };
  } catch { /* no storage */ }
  cloud = createCloud({
    transport,
    streamTransport: isDesktop() ? null : streamTransport,
    store: globalThis.localStorage,
    app: {
      getState: () => ctx.state,
      setState: (next) => { ctx.replaceState(next); renderWhenFree(); },
      backup: (label) => backupFirst(label),
      locked: () => !!ctx.state._sealed,
    },
  });
  cloud.subscribe(() => {
    refreshCard();
    if (cloud.status.state === 'hold' && cloud.status.hold) askAboutDeletes(cloud.status.hold);
    // Answered (or sorted out by a later round): the question goes away by itself.
    else if (cloud.status.state === 'ok' && typeof document !== 'undefined' && document.querySelector('#hold-yes')) ctx.closeSheet();
    if (cloud.status.state === 'ok' && !cloud.status.busy) backupWatchdog();
  });
  paintOffline();
  if (window.desktop?.tray || window.FHAndroid) { setTimeout(updateTray, 3000); setInterval(updateTray, 60000); }
  // The Android app: once a day, if something on the phone would make payments be missed, say so.
  if (window.FHAndroid?.setupStatus && !ctx.DEMO) {
    setTimeout(() => {
      try {
        const day = todayISO();
        if (localStorage.getItem('finance-helper.setupNag') === day) return;
        const bad = setupProblems(JSON.parse(window.FHAndroid.setupStatus() || '{}'), ctx.state);
        if (!bad.length || !cloud?.config.signedIn) return;
        localStorage.setItem('finance-helper.setupNag', day);
        ctx.toast(`Phone setup: ${bad[0].title.toLowerCase()} needs a tap${bad.length > 1 ? ` (+${bad.length - 1} more)` : ''}`, 'Fix', () => openPhonePay());
      } catch { /* not critical */ }
    }, 4000);
  }
  // The Android app's notification "Payment seen from maib" opens #phone-pay.
  const phonePayHash = () => { if (location.hash === '#phone-pay') { history.replaceState(null, '', '#settings'); ctx.ui.settingsTab = 'data'; ctx.render(); if (cloud.config.signedIn) openPhonePay(); else ctx.toast('Sign in to Cloud sync first (Settings → Data & backups).'); } };
  window.addEventListener('hashchange', phonePayHash);
  setTimeout(phonePayHash, 1500);
  // "Backup before a risky step" (js/dupes.js): the desktop's own backup folder.
  if (isDesktop()) globalThis.__fhBackupBefore = () => ctx.backupNow?.();
  // Every change you make (js/screens/sync.js changed() calls this): sent a few seconds later, many changes as one.
  let noteTimer = null;
  globalThis.__fhCloudChanged = () => {
    if (ctx.DEMO) return;
    cloud.changed();
    if (cloud.config.signedIn) soon();
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { notifyNow(); updateTray(); }, 5000);
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('.fh-ver')) return;
    e.stopPropagation();
    ctx.ui.settingsTab = 'health';
    if (location.hash === '#settings') ctx.render(); else location.hash = '#settings';
  }, true);
  document.addEventListener('change', (e) => {
    const k = e.target?.dataset?.botMsg;
    if (k) {
      const s = ctx.state.settings;
      s.botMsgs = { ...botMsgsOn(), [k]: e.target.checked };
      s.updatedAt = Date.now();
      ctx.commit();
      const name = BOT_MSGS.find((m) => m[0] === k)?.[1] || 'Message';
      ctx.toast(`${name}: ${e.target.checked ? 'on' : 'off'}`, 'Undo', () => ctx.undo());
      return;
    }
    if (e.target?.id === 'cloud-url') { cloud.setUrl(e.target.value); ctx.toast('Server address saved'); }
    if (e.target?.id === 'life-import-file') {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) f.text().then(onImportFile);
    }
  });
  injectStyle();
  paintStatus();
  // After an update: what changed, once (this device).
  setTimeout(() => {
    const m = ctx.state?.meta;
    if (!m || ctx.DEMO || document.querySelector('.sheet') || !shouldShow(m, APP_VERSION)) return;
    const from = m.previousVersion;
    m.whatsNewSeen = APP_VERSION;
    ctx.persist?.();
    openWhatsNew(from);
  }, 2500);
  // Once (1.86.0): the moving background starts off, like on new installs. Say so, and where to turn it back on.
  try {
    if (!ctx.DEMO && !localStorage.getItem('fh-calm-bg-1')) {
      localStorage.setItem('fh-calm-bg-1', '1');
      if (ctx.state.settings?.themeMotion === true) {
        ctx.state.settings.themeMotion = false;
        ctx.persist?.();
        ctx.render();
        setTimeout(() => ctx.toast('The moving background is off now. Turn it back on in Settings → Extras.'), 1200);
      }
    }
  } catch { /* no storage: nothing to change */ }
  if (!ctx.DEMO) {
    window.addEventListener('online', () => { paintStatus(); paintOffline(); soon(500); });
    window.addEventListener('offline', () => { paintStatus(); paintOffline(); });
    window.addEventListener('focus', () => soon(1000));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(800); });
    // Always in step: while the app is on screen it checks the server every minute
    // (every 5 minutes in the background), so what you log on the other device shows here.
    let lastPull = Date.now();
    setInterval(() => {
      if (!cloud.config.signedIn || cloud.status.busy) return;
      const gap = document.hidden ? 5 * 60_000 : 60_000;
      if (Date.now() - lastPull < gap) return;
      lastPull = Date.now();
      cloud.sync().then(after);
    }, 15_000);
    cloud.subscribe(() => { bindReceiptCloud(); if (!cloud.status.busy) lastPull = Date.now(); });
    bindReceiptCloud();
    setInterval(paintStatus, 30_000);
    if (cloud.config.signedIn) soon(1500);
    // Desktop: when the always-on bot runs on the server, this computer's own bot reader stands aside
    // (Telegram can only send to one place; two readers would fight and the app would show a warning).
    if (isDesktop() && window.desktop?.telegram) {
      setTimeout(async () => {
        const st = await loadBotStatus().catch(() => null);
        const mine = await window.desktop.telegram.status?.().catch(() => null);
        if (st?.on && mine?.connected) {
          await window.desktop.telegram.disconnect?.().catch(() => {});
          ctx.toast(`Your bot @${st.bot} runs on your server now, so this computer stopped reading it.`);
        }
      }, 6000);
    }
    if (!cloud.config.signedIn && isWeb()) {
      probeServer().then((here) => {
        if (!here || cloud.config.signedIn || ctx.state._sealed || document.querySelector('.sheet')) return;
        // First visit with nothing here: sign in to load Money from the server.
        if (!(ctx.state.tx || []).length) { openSignIn({ first: true }); return; }
        // Money is here but not syncing: ask once per visit, so web and desktop never drift apart unnoticed.
        let asked = false;
        try { asked = sessionStorage.getItem('fh-keep-asked') === '1'; sessionStorage.setItem('fh-keep-asked', '1'); } catch { /* private window */ }
        if (!asked) openSignIn({ keep: true });
      });
    }
    // Desktop, signed out: the line under the name says so; nothing pops up by itself.
    notifyNow();
    setInterval(notifyNow, 30 * 60_000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) notifyNow(); });
  }
  onUpdateChange(paintBadge);
  watchServiceWorker();
  paintBadge();
}

/** For tests and the console: the cloud engine. */
export const cloudEngine = () => cloud;

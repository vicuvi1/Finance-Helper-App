// Reports → Receipts (#receipts): every receipt on your records in one place, newest
// first, grouped by month: a picture of each (kept on this device, js/receipts.js), the
// record it belongs to, and the big buys of the last 60 days that have no receipt yet.
// Read only except "Delete" (two taps, only files kept on this device).

import { ctx, esc } from '../ctx.js';
import { todayISO, monthLabel, dayLabel, addDays } from '../dates.js';
import * as R from '../receipts.js';

const g = { loaded: false, busy: false, urls: new Map(), filter: 'all' };
const BIG = 100000; // 1 000 in the main currency

R.onIndex(() => { if (ctx.ui?.tab === 'receipts') ctx.render?.(); });

function load() {
  if (g.busy) return;
  g.busy = true;
  R.refreshIndex().catch(() => null).then(() => { g.loaded = true; g.busy = false; if (ctx.ui?.tab === 'receipts') ctx.render(); });
}

// Pictures load after the page is drawn (object URLs, kept for this visit).
function paintThumbs() {
  if (typeof document === 'undefined') return;
  for (const el of document.querySelectorAll('.rg-pic[data-rid]:not([data-done])')) {
    const rid = el.dataset.rid;
    el.dataset.done = '1';
    const put = (u) => { if (/^image\//.test(u.mime)) el.innerHTML = `<img src="${u.url}" alt="">`; else el.innerHTML = '<span class="rg-doc">PDF</span>'; };
    if (g.urls.has(rid)) { put(g.urls.get(rid)); continue; }
    R.receiptURL(rid).then((u) => { g.urls.set(rid, u); put(u); }).catch(() => { el.innerHTML = '<span class="rg-doc">🧾</span>'; });
  }
}

const amountOf = (t) => (Number.isInteger(t.base) ? t.base : t.amount);

export function view() {
  const { state } = ctx;
  if (!g.loaded) load();
  setTimeout(paintThumbs, 0);
  const ix = R.receiptIndex();
  const byRid = new Map();
  for (const t of state.tx) for (const rid of R.receiptIds(t)) byRid.set(rid, t);
  const items = [...byRid.entries()].map(([rid, t]) => ({ rid, t, status: R.receiptStatus(ix, rid), name: ix[rid]?.name || 'Receipt' }))
    .filter((x) => x.status !== 'gone')
    .filter((x) => g.filter === 'all' || (g.filter === 'here' ? x.status === 'local' || x.status === 'drive' || x.status === 'cloud' : x.status === 'unknown'))
    .sort((a, b) => (b.t.date || '').localeCompare(a.t.date || ''));
  const today = todayISO();
  const since = addDays(today, -60);
  const missing = state.tx.filter((t) => t.type === 'expense' && t.date >= since && t.date <= today && amountOf(t) >= BIG && !R.receiptIds(t).length)
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
  const groups = new Map();
  for (const x of items) { const k = (x.t.date || '').slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  const tile = (x) => `<div class="rg-tile" data-testid="rg-tile">
      <button type="button" class="rg-pic" data-act="rg-open" data-rid="${esc(x.rid)}" data-id="${esc(x.t.id)}" aria-label="Open the record">${x.status === 'unknown' ? '<span class="rg-doc">🧾</span>' : '<span class="rg-load"></span>'}</button>
      <div class="rg-meta"><b>${esc(x.t.note || x.name)}</b><span class="muted small">${esc(dayLabel(x.t.date))} · <span class="expense">${ctx.money(amountOf(x.t))}</span>${x.status === 'cloud' ? ' · ☁️ Synced' : x.status === 'drive' ? ' · Drive' : x.status === 'local' ? ' · Local' : ''}</span>
      ${x.status === 'unknown' ? '<span class="muted small">Added on another device</span>' : `<span class="rg-acts"><button type="button" class="linkish small" data-act="rg-save" data-rid="${esc(x.rid)}">Save a copy</button><button type="button" class="linkish small rg-del" data-act="rg-del" data-rid="${esc(x.rid)}" data-id="${esc(x.t.id)}">Delete</button></span>`}</div>
    </div>`;
  const chip = (id, label) => `<button type="button" class="chip" data-act="rg-filter" data-f="${id}" aria-pressed="${g.filter === id}">${label}</button>`;
  const syncBtn = R.hasReceiptCloud() ? `<button type="button" class="btn sm" data-act="rg-sync" data-testid="rg-sync">${g.busy ? 'Syncing…' : '☁️ Sync receipts'}</button>` : '';
  return `<header class="top"><div><h1>Receipts</h1><div class="sub">Every receipt on your records · ${R.hasReceiptCloud() ? 'synced across your devices' : 'kept on this device (sign in to Cloud sync to share across devices)'}</div></div>${syncBtn}</header>
    <div class="chips" role="group" aria-label="Show">${chip('all', 'All')}${chip('here', 'Available')}${chip('other', 'Not synced yet')}</div>
    ${missing.length ? `<section class="card rg-missing" data-testid="rg-missing"><h2>Big buys with no receipt <span class="muted small">last 60 days</span></h2>
      <div class="list">${missing.map((t) => `<button type="button" class="tx" data-act="rg-attach" data-id="${esc(t.id)}"><span class="t"><b>${esc(t.note || 'No note')}</b><span>${esc(dayLabel(t.date))} · tap to attach a photo</span></span><span class="v expense">−${ctx.money(amountOf(t))}</span></button>`).join('')}</div></section>` : ''}
    <section class="card" data-testid="receipts-gallery">
      ${items.length ? [...groups.entries()].map(([k, xs]) => `<h3 class="rg-month">${esc(monthLabel(k))} <span class="muted small">${xs.length}</span></h3><div class="rg-grid">${xs.map(tile).join('')}</div>`).join('')
        : `<div class="empty"><b>${g.loaded ? 'No receipts yet' : 'Looking for receipts…'}</b>Open a spending record and tap "Attach receipt" to keep a photo or PDF with it.</div>`}
    </section>`;
}

export function onClick(act, el) {
  const { state } = ctx;
  if (act === 'rg-filter') { g.filter = el.dataset.f; ctx.render(); return true; }
  if (act === 'rg-sync') {
    g.busy = true;
    ctx.render();
    R.syncReceipts().then((r) => {
      g.busy = false;
      ctx.toast(r.ok ? `Receipts synced${r.uploaded ? ` (${r.uploaded} uploaded)` : ''}` : 'Sign in to Cloud sync first');
      ctx.render();
    }).catch((e) => { g.busy = false; ctx.toast(e.message || 'Could not sync receipts'); ctx.render(); });
    return true;
  }
  if (act === 'rg-open' || act === 'rg-attach') {
    const t = state.tx.find((x) => x.id === el.dataset.id);
    if (t) ctx.openTxSheet(t);
    return true;
  }
  if (act === 'rg-save') {
    R.openReceipt(el.dataset.rid).then((r) => {
      if (ctx.DEMO) { ctx.toast('The preview does not download files'); return; }
      ctx.download(r.name || 'receipt', new Uint8Array(r.bytes), r.mime || 'application/octet-stream');
    }).catch((e) => ctx.toast(e.message || 'Could not open it'));
    return true;
  }
  if (act === 'rg-del') {
    if (el.dataset.armed !== '1') { el.dataset.armed = '1'; el.textContent = 'Delete the file? Tap again'; return true; }
    const rid = el.dataset.rid;
    const t = state.tx.find((x) => x.id === el.dataset.id);
    R.deleteLocal(rid).then(() => {
      if (t && R.removeReceiptId(t, rid)) ctx.commit();
      const u = g.urls.get(rid); if (u) { URL.revokeObjectURL(u.url); g.urls.delete(rid); }
      ctx.toast('Receipt deleted from this device');
      ctx.render();
    }).catch((e) => ctx.toast(e.message || 'Could not delete it'));
    return true;
  }
  return false;
}

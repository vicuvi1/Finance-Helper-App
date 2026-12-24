// "To check" (#tocheck): the one inbox for everything waiting for your eye: records that came in
// by themselves (phone, quick tile, bot), statement rows not in the app yet, possible duplicates,
// numbers to fix (the data doctor, js/doctor.js, and stale rates) and balances not compared with
// the bank for a week. One tap each; every tap is a normal edit
// (Undo, Change history, sync). Logic: js/inbox.js. `open()` is what every "To check" button
// calls (Home step, check-in, palette).

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { formatMoney, isMoneyHidden } from '../money.js';
import { dayLabel, todayISO } from '../dates.js';
import { openPaydaySheet } from './paysheet.js';
import { inboxItems, inboxCounts, applyAction, approveArrived, minutesFor, weekOf, GROUPS, GROUP_LABEL } from '../inbox.js';
import * as Reconcile from './reconcile.js';
import { markRight } from '../reality.js';
import { active as onAPhone } from './padadd.js';
import { readWaiting, waitingRows, saveWaiting } from '../phonewait.js';

const g = { focus: null, picks: {}, all: new Set() };
const FIRST = 3; // on a phone each group shows this many, then "Show all"
// What you picked on a row and haven't saved yet: a sync that redraws the page must not undo it.
const picked = (id, key, value) => g.picks[id]?.[key] ?? value;
const BULK_FROM = 3; // "Mark all as right" once this many records wait

/** Opens the inbox; `group` ('records' | 'statement' | 'duplicates' | 'data' | 'balances') scrolls to it. */
export function open(opts = {}) {
  const group = typeof opts === 'string' ? opts : opts?.group;
  g.focus = GROUPS.includes(group) ? group : null;
  const st = ctx.state;
  // The weekly balance check is "done" for this week once you open it (Home stops asking).
  if (g.focus === 'balances' && st && !st._sealed) { st.meta.balanceWeek = weekOf(todayISO()); ctx.persist({ quiet: true }); }
  if (typeof location === 'undefined') return;
  if (location.hash === '#tocheck') { if (document.querySelector('.sheet')) ctx.closeSheet(); ctx.render(); } else location.hash = '#tocheck';
}

const plainAmount = (x) => x.kind === 'balance' || x.transfer;
const amountHTML = (x) => (x.amount == null ? '' : `<b class="ib-amt money ${x.amount > 0 && !plainAmount(x) ? 'income' : ''}">${esc(plainAmount(x) ? formatMoney(x.amount, x.currency) : formatMoney(x.amount, x.currency, { sign: x.amount > 0 }))}</b>`);

function catSelect(st, type, value, attr) {
  const cats = st.settings.categories.filter((c) => !c.archived && (c.type || 'expense') === (type === 'income' ? 'income' : 'expense'));
  return `<select ${attr} aria-label="Category">${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === value ? 'selected' : ''}>${esc(`${c.emoji || ''} ${c.name}`.trim())}</option>`).join('')}</select>`;
}

const btns = (x) => x.actions.map((a) => {
  if (a.id === 'delete' && !a.text) return `<button type="button" class="icon-btn" data-act="ib" data-id="${esc(x.id)}" data-a="delete" aria-label="Delete" title="Delete">🗑️</button>`;
  const test = x.kind === 'record' && a.id === 'ok' ? ' data-testid="tc-ok"' : ` data-testid="ib-${a.id}"`;
  return `<button type="button" class="btn sm${a.primary ? ' primary' : ''}" data-act="ib" data-id="${esc(x.id)}" data-a="${esc(a.id)}"${test}>${esc(a.label)}</button>`;
}).join('');

// ---------- Waiting on this phone (the Android app; js/phonewait.js) ----------
const onPhone = () => { try { return ctx.DEMO ? [] : readWaiting(globalThis.FHAndroid?.waiting?.()); } catch { return []; } };
const clock = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

/** How many payments wait on this phone (the pill above the page counts them too). */
export const phoneWaiting = () => onPhone().length;

// The bank's own words often carry your balance: not shown while amounts are hidden.
const said = (x) => (isMoneyHidden() ? '' : `"${x.text.length > 160 ? `${x.text.slice(0, 160)}…` : x.text}"`);

function waitingHTML(st, today) {
  const rows = waitingRows(st, onPhone(), { today });
  if (!rows.length) return '';
  const accSel = (id, p) => `<select data-ib="account" aria-label="${p.kind === 'transfer' ? 'From' : 'Card'}">${p.accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === picked(id, 'account', p.account) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`;
  return `<section class="card ib-group" id="ib-phone" data-testid="ib-phone">
    <div class="ib-head"><h2>Caught by this phone, not saved yet <span class="ib-n">${rows.length}</span></h2></div>
    <p class="muted small ib-lead">${onAPhone() ? "They don't count until you save them." : "Payments you haven't answered in the notification. They don't count anywhere until you save them."}</p>
    <div class="tc-list">${rows.map((x) => `<div class="tc-row ib-row" data-testid="pw-row" data-id="${esc(x.id)}">
      <div class="tc-top"><b class="ib-title">${esc(x.p ? x.p.note : 'Not a payment?')}</b>${x.p ? `<b class="ib-amt money ${x.p.kind === 'income' ? 'income' : ''}">${esc(formatMoney(x.p.kind === 'expense' ? -x.p.amount : x.p.amount, x.p.currency, { sign: x.p.kind === 'income' }))}</b>` : ''}</div>
      <div class="muted small">${esc([dayLabel(x.date), clock(x.at), x.p?.kind === 'transfer' ? `${x.p.categoryName}, not spending` : ''].filter(Boolean).join(' · '))}</div>
      ${x.why || said(x) ? `<div class="ib-why small">${esc([x.why, said(x)].filter(Boolean).join(' '))}</div>` : ''}
      <div class="tc-edit">${x.p ? `${x.p.kind === 'transfer' ? '' : catSelect(st, x.p.kind, picked(x.id, 'category', x.p.category), 'data-ib="category"')}${accSel(x.id, x.p)}` : ''}
      <span class="ib-btns">${x.p ? `<button type="button" class="btn sm primary" data-act="pw" data-a="save" data-id="${esc(x.id)}" data-testid="pw-save">Save</button>` : ''}<button type="button" class="btn sm" data-act="pw" data-a="ignore" data-id="${esc(x.id)}" data-testid="pw-ignore">${x.p ? 'Ignore' : 'Remove'}</button></span></div></div>`).join('')}</div></section>`;
}

function answerWaiting(el) {
  const x = onPhone().find((w) => w.id === el.dataset.id);
  if (!x) { ctx.render(); return true; }
  const gone = () => { delete g.picks[x.id]; try { globalThis.FHAndroid.waitingDone(x.id); } catch { /* answered in the notification */ } };
  if (el.dataset.a !== 'save') { gone(); ctx.render(); ctx.toast('Ignored: nothing was saved'); return true; }
  const row = el.closest('.ib-row');
  const r = saveWaiting(ctx.state, x, { today: todayISO(), category: row?.querySelector('[data-ib="category"]')?.value, account: row?.querySelector('[data-ib="account"]')?.value });
  if (!r.ok && !r.already) { ctx.toast(r.why || 'Could not save it'); return true; }
  gone();
  if (r.ok) { ctx.commit(); ctx.toast('Saved ✓', 'Undo', () => ctx.undo?.()); } else { ctx.render(); ctx.toast(r.why); }
  return true;
}

// Back from the notifications with this page open: what you answered there goes.
if (typeof window !== 'undefined') window.addEventListener('focus', () => {
  if (window.FHAndroid?.waiting && location.hash === '#tocheck' && !document.querySelector('.sheet') && document.activeElement?.tagName !== 'SELECT') ctx.render?.();
});

function rowHTML(st, x) {
  const top = `<div class="tc-top"><b class="ib-title">${esc(x.title)}</b>${amountHTML(x)}</div>`;
  if (x.kind === 'record') {
    const t = st.tx.find((r) => r.id === x.txId);
    const accs = M.activeAccounts(st).filter((a) => (a.currency || st.settings.currency) === t.currency || a.id === t.account);
    return `<div class="tc-row ib-row" data-testid="tc-row" data-id="${esc(x.id)}">${top}
      <div class="muted small">${esc(dayLabel(x.date))} · ${esc(x.detail)}</div>
      ${x.twin ? `<div class="ib-why small" data-testid="ib-twin">Maybe logged already: "${esc(x.twin.note || 'no note')}" on ${esc(dayLabel(x.twin.date))}${x.twin.account ? ` · ${esc(x.twin.account)}` : ''}</div>` : ''}
      <div class="tc-edit">${t.type === 'transfer' ? '' : `${catSelect(st, t.type, picked(x.id, 'category', t.category), 'data-ib="category"')}<select data-ib="account" aria-label="Card">${accs.map((a) => `<option value="${esc(a.id)}" ${a.id === picked(x.id, 'account', t.account) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`}
      <span class="ib-btns">${btns(x)}</span></div></div>`;
  }
  if (x.kind === 'statement') {
    return `<div class="tc-row ib-row" data-testid="ib-row" data-id="${esc(x.id)}">${top}
      <div class="muted small">${esc(dayLabel(x.date))} · ${esc(x.detail)}</div>
      ${x.match ? `<div class="ib-why small">Probably already logged: "${esc(x.match.note || 'no note')}" on ${esc(dayLabel(x.match.date))}${x.match.account ? ` · ${esc(x.match.account)}` : ''}</div>` : ''}
      <div class="tc-edit">${catSelect(st, x.type, x.category, 'data-ib="category"')}<span class="ib-btns">${btns(x)}</span></div></div>`;
  }
  if (x.kind === 'duplicate') {
    return `<div class="tc-row ib-row" data-testid="ib-row" data-id="${esc(x.id)}">${top}
      <ul class="ib-recs">${x.records.map((t) => `<li><span class="muted">${esc(dayLabel(t.date))}</span> <span>${esc(t.note || 'no note')}</span>${t.id === x.keep ? ' <span class="ib-keep small">kept</span>' : ''}</li>`).join('')}</ul>
      <div class="muted small">${esc(x.detail)}</div>
      <div class="tc-edit"><span class="ib-btns">${btns(x)}</span></div></div>`;
  }
  if (x.kind === 'doctor') {
    const pick = x.issue === 'noaccount'
      ? `<select data-ib="account" aria-label="Account">${M.activeAccounts(st).filter((a) => a.kind !== 'crypto').map((a) => `<option value="${esc(a.id)}" ${a.id === x.suggest ? 'selected' : ''}>${esc(`${a.name} (${a.currency || st.settings.currency})`)}</option>`).join('')}</select>`
      : '';
    return `<div class="tc-row ib-row" data-testid="ib-row" data-id="${esc(x.id)}" data-issue="${esc(x.issue)}">${top}
      <div class="muted small">${esc(dayLabel(x.date))} · ${esc(x.detail)}</div>
      <div class="tc-edit">${pick}<span class="ib-btns">${btns(x)}</span></div></div>`;
  }
  if (x.kind === 'rates') {
    return `<div class="tc-row ib-row" data-testid="ib-row" data-id="${esc(x.id)}">${top}
      <div class="muted small">${esc(x.detail)}</div>
      <div class="tc-edit"><span class="ib-btns">${btns(x)}</span></div></div>`;
  }
  if (x.group === 'links' || x.kind === 'unusual') {
    return `<div class="tc-row ib-row" data-testid="ib-row" data-id="${esc(x.id)}">${top}
      <div class="muted small">${esc(dayLabel(x.date))} · ${esc(x.detail)}</div>
      <div class="tc-edit"><span class="ib-btns">${btns(x)}</span></div></div>`;
  }
  return `<div class="tc-row ib-row" data-testid="ib-row" data-id="${esc(x.id)}">${top}
    <div class="muted small">${onAPhone() ? '' : 'What the app has now. Same in your bank app or wallet? · '}${esc(x.detail)}</div>
    <div class="tc-edit"><span class="ib-btns">${btns(x)}</span></div></div>`;
}

const statementTools = (lead) => `<div class="ib-stmt-tools">${lead ? `<p class="muted small">${lead}</p>` : ''}<div class="btns"><button type="button" class="btn" data-act="import-bank" data-testid="ib-import">${onAPhone() ? 'Import a statement' : 'Import a statement (CSV, Excel, PDF)'}</button><button type="button" class="btn" data-act="paste-bank">Paste statement text</button></div></div>`;

export function view() {
  const st = ctx.state;
  if (st._sealed) return '<header class="top"><div><h1>To check</h1></div></header><section class="card"><p>Unlock your data first.</p></section>';
  const today = todayISO();
  const items = inboxItems(st, today);
  const c = inboxCounts(items);
  const phone = waitingHTML(st, today);
  const nPhone = phone ? (phone.match(/data-testid="pw-row"/g) || []).length : 0;
  const n = c.total + nPhone;
  const sub = n ? `${n} thing${n === 1 ? '' : 's'} waiting · about ${minutesFor([...items, ...Array(nPhone).fill({ kind: 'record' })])} min` : 'Nothing waiting · your records match';
  if (g.focus && typeof document !== 'undefined') {
    const id = `ib-${g.focus}`;
    g.focus = null;
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
  }
  const small = onAPhone();
  const head = `<header class="top"><div><h1>To check</h1><div class="sub">${sub}</div></div>
    ${small ? '' : '<div class="top-actions"><button type="button" class="btn" data-act="import-bank">Import a statement</button></div>'}</header>`;
  const end = small ? '<span class="ib-end" hidden></span>' : ''; // the other checks go before this on a phone (app.js)
  if (!items.length) {
    if (phone) return `${head}<div class="ib-groups">${phone}</div>${small ? `<section class="card ib-stmt">${statementTools('')}</section>${end}` : ''}`;
    return `${head}<section class="card ib-empty" data-testid="ib-empty"><div class="empty"><b>All checked ✓</b>Payments from your phone, the bot and your statements land here, with duplicates and balances to compare once a week.</div>
      ${statementTools('Got a statement from the bank? Bring it in: rows already in the app are matched by themselves, the rest wait here.')}</section>${end}`;
  }
  const groups = GROUPS.filter((k) => c[k]).map((k) => {
    const list = items.filter((x) => x.group === k);
    const bulk = k === 'records' && list.length >= BULK_FROM ? `<button type="button" class="btn sm" data-act="ib-all" data-testid="tc-all">Mark all ${list.length} as right</button>`
      : k === 'unusual' && list.length >= 2 ? `<button type="button" class="btn sm" data-act="ib-odd-all" data-testid="tc-odd-all">All ${list.length} are right</button>` : '';
    const lead = small ? {
      records: 'They already count. Right category and card?',
      statement: 'Add it, or say which record it already is.',
      duplicates: 'Keep both if they really happened twice.',
      unusual: 'Not like your usual ones. Say it\'s right, or fix it.',
      data: 'They make a balance or a total wrong. One tap fixes each.',
      links: 'Bills, moves between your accounts and higher prices.',
      balances: 'What the app has now. Same in your bank app or wallet?',
    }[k] : {
      records: 'They already count everywhere. Right category and card? What you pick is what the next payment at the same shop gets.',
      statement: 'On the statement, not in the app. Add it, or say which record it already is.',
      duplicates: 'Same amount, a day apart, a similar note (or a phone payment and the same one on your card). Keep both if they really happened twice.',
      unusual: 'New records that look different from your usual ones: much bigger, income with no note, or dated long before you added them. Nothing was changed: say it\'s right, or fix it.',
      data: 'These records make a balance or a total wrong. One tap fixes each; Undo puts it back.',
      links: 'A payment that may be a monthly bill (linked, it counts once), money moved between your accounts logged as two records, a monthly payment that got dearer.',
      balances: 'Open your bank app and compare. If it differs, the next window explains it or fixes it with one adjustment.',
    }[k];
    const cut = small && list.length > FIRST + 1 && !g.all.has(k);
    return `<section class="card ib-group" id="ib-${k}" data-testid="ib-${k}">
      <div class="ib-head"><h2>${esc(GROUP_LABEL[k])} <span class="ib-n">${list.length}</span></h2>${bulk}</div>
      <p class="muted small ib-lead">${lead}</p>
      <div class="tc-list">${(cut ? list.slice(0, FIRST) : list).map((x) => rowHTML(st, x)).join('')}</div>
      ${cut ? `<button type="button" class="btn ib-more" data-act="ib-more" data-group="${k}" data-testid="ib-more">Show all ${list.length}</button>` : ''}</section>`;
  }).join('');
  return `${head}<div class="ib-groups">${phone}${groups}</div>
    ${c.statement && !small ? '' : `<section class="card ib-stmt">${statementTools(small ? '' : 'Statement rows that aren\'t in the app yet show up here after an import: choose "Check them in To check".')}</section>`}${end}`;
}

function done(res, undoable = true) {
  if (!res.ok) return;
  if (res.deviceOnly) { ctx.persist({ quiet: true }); ctx.render(); } else ctx.commit();
  if (undoable && !res.deviceOnly) ctx.toast(res.text, 'Undo', () => ctx.undo?.());
  else ctx.toast(res.text);
}

export function onClick(act, el) {
  if (act === 'pw') return answerWaiting(el);
  if (act === 'ib-more') { g.all.add(el.dataset.group); ctx.render(); return true; }
  if (act === 'ib-all') {
    const n = approveArrived(ctx.state, todayISO());
    if (n) { ctx.commit(); ctx.toast(`${n} checked ✓`, 'Undo', () => ctx.undo?.()); }
    return true;
  }
  if (act === 'ib-odd-all') {
    const ids = inboxItems(ctx.state, todayISO()).filter((x) => x.kind === 'unusual').map((x) => x.txId);
    const n = markRight(ctx.state, ids);
    if (n) { ctx.commit(); ctx.toast(`${n} marked as right`, 'Undo', () => ctx.undo?.()); }
    return true;
  }
  if (act !== 'ib') return false;
  const st = ctx.state;
  const today = todayISO();
  const item = inboxItems(st, today).find((x) => x.id === el.dataset.id);
  if (!item) { ctx.render(); return true; }
  const a = el.dataset.a;
  if (a === 'review-hide') {
    ((st.meta ||= {}).reviewSeen ||= {})[item.id] = today;
    ctx.persist({quiet:true});
    ctx.render();
    return true;
  }
  if (a === 'review-pay') { openPaydaySheet(item.ruleId,item.slot); return true; }
  if (a === 'review-subs') { ctx.ui.planTab = 'subtable'; location.hash = '#plan'; return true; }
  const row = el.closest('.ib-row');
  if (item.kind === 'balance') st.meta.balanceWeek = weekOf(today);
  if (a === 'edit') { ctx.openTxSheet(st.tx.find((t) => t.id === item.txId)); return true; }
  if (item.kind === 'rates') { ctx.updateRates?.({ force: true, announce: true }); return true; }
  if (a === 'check') { Reconcile.open(item.accountId); return true; }
  const patch = {};
  const cat = row?.querySelector('[data-ib="category"]')?.value;
  const acc = row?.querySelector('[data-ib="account"]')?.value;
  if (cat) patch.category = cat;
  if (acc) patch.account = acc;
  if (item.kind === 'statement' && a === 'add' && cat === item.category) delete patch.category; // untouched: keep "a guess"
  const res = applyAction(st, item, a, { today, patch });
  if (res.ok) delete g.picks[item.id];
  if (a === 'skip' && res.ok) {
    const key = item.key;
    ctx.persist({ quiet: true });
    ctx.render();
    ctx.toast(res.text, 'Undo', () => { const s = ctx.state.meta.stmtSkip || {}; delete s[key]; ctx.persist({ quiet: true }); ctx.render(); });
    return true;
  }
  done(res);
  return true;
}

export function onChange(el) {
  if (!el?.dataset?.ib) return false;
  const id = el.closest('.ib-row')?.dataset.id;
  if (id) (g.picks[id] ||= {})[el.dataset.ib] = el.value;
  return true;
}

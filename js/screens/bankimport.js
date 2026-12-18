// Import a bank statement (CSV or Excel from maib, Victoriabank or any bank):
// pick or confirm which column is what, the account it belongs to, check
// the preview and totals, import. The choices are remembered for the next
// statement with the same layout (settings.bankPresets, synced).

import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { FIELDS, guessMapping, parseStatement, signature } from '../bank.js';
import { detectBankProfile } from '../bankprofiles.js';
import { parseCSV } from '../csv.js';
import { pdfText, statementRows } from '../pdfstatement.js';
import { readWorkbook } from '../xlsx-read.js';
import { formatMoney } from '../money.js';
import { dayLabel, monthLabel, todayISO } from '../dates.js';
import { fillRate, fillKnownRates, skipNoRate } from '../importer.js';
import * as RateGaps from './rategaps.js';
import { bankMatch, confirmMatched } from '../bankmatch.js';
import { parkStatement } from '../inbox.js';
import * as ToCheck from './tocheck.js';
import { statementCheck, statementText } from '../reconcile.js';
import * as Reconcile from './reconcile.js';

// After the statement's rows are in the app: its closing balance against the app's
// (js/reconcile.js statementCheck). The toast says "Matches the bank ✓" or what may be off.
function closingCheck(st, res) {
  if (!res?.closing) return null;
  const acc = st.settings.accounts.find((a) => a.id === res.account);
  const r = statementCheck(st, res.account, res.closing);
  return r ? { ...r, text: statementText(r, (c) => formatMoney(c, acc?.currency || st.settings.currency)) } : null;
}
const reconToast = (msg, rc, account) => (rc && rc.diff
  ? ctx.toast(`${msg} ${rc.text}.`, 'See', () => Reconcile.open(account, { date: rc.point.date }))
  : ctx.toast(rc ? `${msg} ${rc.text}` : msg));

// Bank CSVs are often not UTF-8 (Windows Cyrillic or Central European).
export function decodeText(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    for (const enc of ['windows-1251', 'windows-1250']) {
      const text = new TextDecoder(enc).decode(buf);
      if (guessMapping(parseCSV(text))) return text;
    }
    return new TextDecoder('windows-1251').decode(buf);
  }
}

export async function rowsFromFile(file) {
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
    const text = await pdfText(await file.arrayBuffer());
    const rows = statementRows(text);
    if (rows.length > 1) return rows;
    const err = new Error('No statement lines found in this PDF');
    err.paste = true;
    throw err;
  }
  if (/\.xlsx$/i.test(file.name)) {
    const sheets = await readWorkbook(await file.arrayBuffer());
    const withData = sheets.filter((s) => guessMapping(s.rows));
    return (withData[0] || sheets[0])?.rows || [];
  }
  return parseCSV(decodeText(await file.arrayBuffer()));
}

function findPreset(rows) {
  const presets = ctx.state.settings.bankPresets || {};
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const p = presets[signature(rows, r)];
    if (p) return { ...p, headerRow: r };
  }
  return null;
}

// When a PDF has no readable text (a scan) or an odd layout: paste the statement's text.
export function openPasteStatement(why = '') {
  ctx.openSheet(`<h3>Paste the statement <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    ${why ? `<p class="mc-warn">${esc(why)}</p>` : ''}
    <p class="muted small">Open the statement, select all (Ctrl+A), copy (Ctrl+C) and paste it here. Lines that start with a date and have an amount become records you check before anything is added.</p>
    <label class="field"><span>Statement text</span><textarea id="ps-text" rows="10" data-testid="paste-statement" placeholder="03.11.2026  Linella  -245,50  9 754,50"></textarea></label>
    <p class="muted small" id="ps-count"></p>
    <div class="btns"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" id="ps-ok" data-testid="paste-statement-ok" disabled>Check the lines</button></div>`, (sheet) => {
    const ta = sheet.querySelector('#ps-text');
    const upd = () => {
      const n = Math.max(0, statementRows(ta.value).length - 1);
      sheet.querySelector('#ps-count').textContent = ta.value.trim() ? (n ? `${n} line${n === 1 ? '' : 's'} found` : 'No lines with a date and an amount yet') : '';
      sheet.querySelector('#ps-ok').disabled = !n;
    };
    ta.addEventListener('input', upd);
    setTimeout(() => ta.focus(), 30);
    sheet.querySelector('#ps-ok').addEventListener('click', () => { const rows = statementRows(ta.value); ctx.closeSheet(); openBankImport(rows, { fileName: 'pasted statement' }); });
  });
}

export function openBankImport(rows, { fileName = '' } = {}) {
  const { state } = ctx;
  const accounts = M.activeAccounts(state);
  const preset = findPreset(rows);
  const detected = detectBankProfile(rows);
  const guess = guessMapping(rows);
  const pickedBank = preset || detected || guess;
  const bankAcc = detected
    ? accounts.find((a) => new RegExp(detected.id, 'i').test(`${a.bank || ''} ${a.name || ''}`))
      || accounts.find((a) => a.currency === detected.currency && a.kind === 'card')
    : null;
  const cfg = {
    headerRow: pickedBank?.headerRow ?? 0,
    map: { ...(pickedBank?.map || {}) },
    flip: !!(preset?.flip ?? detected?.flip),
    account: accounts.some((a) => a.id === preset?.account) ? preset.account : bankAcc?.id || accounts.find((a) => a.kind === 'card')?.id || accounts[0]?.id,
  };
  let res = null;
  // Rows in another currency without a rate: a rate you set, or skipped (never 1:1).
  const fx = {};
  const skipCur = new Set();
  // The review: rows you untick stay out; categories you change are kept.
  // Keyed by date|amount|note|n so a repaint (new ids) keeps your choices.
  const unticked = new Set();
  const catPick = new Map();
  const rowKey = (t, i) => `${t.date}|${t.type}|${t.amount}|${t.note}|${i}`;
  const seeded = new Set(); // rows that start unticked once ("probably already logged")
  const chosen = () => (res?.tx || []).map((t, i) => {
    const { _likely, _level, ...rest } = t;
    const picked = catPick.get(rowKey(t, i));
    const out = { ...rest, category: picked || t.category, _k: rowKey(t, i) };
    if (picked) delete out.catBy; // your choice: the app learns from it
    return out;
  }).filter((t) => !unticked.has(t._k));

  // The match with the app: exact copies + rows left unticked as "probably already logged".
  const match = () => (res ? bankMatch(state, res, res.tx.filter((t, i) => t._likely && unticked.has(rowKey(t, i))).map((t) => t._likely.id)) : { matched: [], missing: [] });
  const matchHTML = () => {
    const m = match();
    if (!m.matched.length && !m.missing.length) return '';
    return `<div class="bk-match" data-testid="bk-match">
      ${m.matched.length ? `<div class="split-row"><span>✓ Matched with what's in the app (typed, phone, bot): marked checked</span><b>${m.matched.length}</b></div>` : ''}
      ${m.missing.length ? `<details class="bk-missing"><summary class="split-row"><span>In the app on these dates, but <b>not on the statement</b>: worth a look</span><b class="expense">${m.missing.length}</b></summary>
        <div class="list">${m.missing.map((t) => `<div class="bp-row"><span class="muted">${esc(dayLabel(t.date))}</span><span class="bp-note">${esc(t.note || '—')}</span><b class="${t.type === 'income' ? 'income' : ''}">${formatMoney(t.type === 'income' ? t.amount : -t.amount, t.currency, { sign: t.type === 'income' })}</b></div>`).join('')}</div>
        <p class="muted small">Paid in cash or from another card? Logged twice? A payment the bank hasn't booked yet? Open the Log to change or delete one.</p></details>` : ''}
    </div>`;
  };

  const header = () => (rows[cfg.headerRow] || []).map((h, i) => ({ i, name: String(h ?? '').trim() || `Column ${i + 1}` }));
  const colSelect = (f) => `<label class="field"><span>${esc(f.label)}</span><select data-map="${f.id}">
    <option value="">—</option>${header().map((h) => `<option value="${h.i}" ${cfg.map[f.id] === h.i ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select></label>`;

  const preview = () => {
    const ok = cfg.map.date != null && (cfg.map.amount != null || cfg.map.debit != null || cfg.map.credit != null);
    res = ok ? parseStatement(rows, cfg, state, cfg) : null;
    if (res) {
      const base = state.settings.currency;
      for (const [cur, r] of Object.entries(fx)) fillRate(res.tx, cur, r, base);
      fillKnownRates(res.tx, state);
      for (const cur of skipCur) res.tx = skipNoRate(res.tx, cur, base);
      res.income = res.tx.filter((t) => t.type === 'income').reduce((a, t) => a + t.base, 0);
      res.expense = res.tx.filter((t) => t.type === 'expense').reduce((a, t) => a + t.base, 0);
    }
    if (res) res.tx.forEach((t, i) => { const k = rowKey(t, i); if (t._likely && !seeded.has(k)) { seeded.add(k); unticked.add(k); } });
    if (!ok) return '<p class="lock-msg">Pick the date column and either the amount column or the money in / out columns.</p>';
    if (!res.tx.length) return res.duplicates ? `<p class="muted">All ${res.duplicates} records are already in the app.</p>${matchHTML()}<div class="btns" style="margin-top:12px"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="bk-check" data-testid="bk-check">Mark them checked</button></div>` : '<p class="muted">No rows with a date and an amount under these headings. Check the heading row and the columns.</p>';
    const cur = (t) => formatMoney(t.type === 'income' ? t.amount : -t.amount, t.currency, { sign: t.type === 'income' });
    return `<div class="split-row"><span>${res.tx.filter((t) => t.type === 'income').length} in</span><b class="money income">${ctx.money(res.income)}</b></div>
      <div class="split-row"><span>${res.tx.filter((t) => t.type === 'expense').length} out</span><b class="money expense">${ctx.money(res.expense)}</b></div>
      ${res.duplicates ? `<div class="split-row"><span class="muted">Already in the app, skipped</span><b>${res.duplicates}</b></div>` : ''}
      ${matchHTML()}
      ${res.likely ? `<div class="split-row" data-testid="bk-likely"><span class="muted">Probably already logged by you (same amount within 2 days), left unticked</span><b>${res.likely}</b></div>` : ''}
      ${res.unsure ? `<div class="split-row"><span class="muted">Category is a guess: check the ones marked ?</span><b>${res.unsure}</b></div>` : ''}
      ${res.skipped ? `<div class="split-row"><span class="muted">Rows without a date or amount (totals, notes)</span><b>${res.skipped}</b></div>` : ''}
      ${RateGaps.gapHTML(RateGaps.gapsOf(res.tx))}
      <p class="muted small">${res.months.map((m) => monthLabel(m)).join(', ')}. Check the totals against the statement.</p>
      <p class="small" style="margin:8px 0 4px"><b>Check each row.</b> Untick what you don't want; change a guessed category. <button type="button" class="linkish" data-bk="all">Tick all</button> · <button type="button" class="linkish" data-bk="none">Untick all</button></p>
      <div class="bank-prev bank-review">${res.tx.map((t, i) => {
    const k = rowKey(t, i);
    const cat = catPick.get(k) || t.category;
    const cats = state.settings.categories.filter((c) => c.type === t.type);
    const unsure = !t._likely && (t._level === 'guess' || t._level === 'none');
    return `<label class="bp-row bp-pick${t._likely ? ' bp-likely' : ''}"><input type="checkbox" data-bk-row="${esc(k)}" ${unticked.has(k) ? '' : 'checked'} aria-label="Import ${esc(t.note || 'this row')}"><span class="muted">${esc(dayLabel(t.date))}</span><span class="bp-note">${esc(t.note || '—')}${t._likely ? `<small class="bp-why">probably logged as "${esc(t._likely.note || 'no note')}" on ${esc(dayLabel(t._likely.date))}</small>` : ''}</span>${unsure ? '<span class="bp-q" title="A guess: check the category">?</span>' : ''}<select class="bp-cat" data-bk-cat="${esc(k)}" aria-label="Category">${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === cat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><b class="${t.type === 'income' ? 'income' : ''}">${cur(t)}</b></label>`;
  }).join('')}</div>
      <p class="muted small">Imported records don't earn points: they weren't logged on the day.</p>`;
  };

  const html = () => `<div class="grab"></div><h3>Import bank statement <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    ${detected ? `<div class="bank-badge" data-testid="bank-profile-badge">🏦 Recognized bank: <b>${esc(detected.name)}</b></div>` : ''}
    ${fileName ? `<p class="muted small" style="margin-top:0">${esc(fileName)}${preset ? ' · same layout as last time, settings remembered' : ''}</p>` : ''}
    <div class="row2">
      <label class="field"><span>Account</span><select id="bk-acc">${accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === cfg.account ? 'selected' : ''}>${esc(a.name)} · ${esc(a.currency)}</option>`).join('')}</select></label>
      <label class="field"><span>Headings are on row</span><input id="bk-head" type="number" min="1" max="${rows.length}" value="${cfg.headerRow + 1}"></label>
    </div>
    <details class="bank-map" ${guess || preset ? '' : 'open'}><summary>Columns: ${FIELDS.filter((f) => cfg.map[f.id] != null).map((f) => esc(f.label.replace(/ \(.*/, ''))).join(', ') || 'not set'}</summary>
      <div class="bank-cols">${FIELDS.map(colSelect).join('')}</div>
      ${cfg.map.amount != null ? `<label class="field check"><input type="checkbox" id="bk-flip" ${cfg.flip ? 'checked' : ''}><span>Money out shows as positive numbers</span></label>` : ''}
    </details>
    <div id="bk-preview">${preview()}</div>
    <div class="btns" style="margin-top:12px"><button class="btn" type="button" data-close>Cancel</button>${res?.tx.length ? `<button class="btn" type="button" id="bk-inbox" data-testid="bk-inbox" title="Each row waits in To check: Add, Already logged, or Skip" ${RateGaps.gapsOf(res.tx).length ? 'disabled' : ''}>Check them in To check</button>` : ''}<button class="btn primary" type="button" id="bk-go" ${chosen().length && !RateGaps.gapsOf(chosen()).length ? '' : 'disabled'}>Import ${chosen().length || ''}</button></div>`;

  ctx.openSheet('', (sheet) => {
    const paint = () => {
      const open = sheet.querySelector('.bank-map')?.open;
      sheet.innerHTML = html();
      if (open) sheet.querySelector('.bank-map').open = true;
    };
    paint();
    const goLabel = () => {
      const go = sheet.querySelector('#bk-go');
      const n = chosen().length;
      if (go) { go.textContent = `Import ${n || ''}`; go.disabled = !n || RateGaps.gapsOf(chosen()).length > 0; }
    };
    sheet.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.bkRow) { if (el.checked) unticked.delete(el.dataset.bkRow); else unticked.add(el.dataset.bkRow); goLabel(); const box = sheet.querySelector('[data-testid="bk-match"]'); if (box) box.outerHTML = matchHTML() || '<div data-testid="bk-match"></div>'; return; }
      if (el.dataset.bkCat) { catPick.set(el.dataset.bkCat, el.value); return; }
      if (el.dataset.map) {
        const v = el.value === '' ? null : Number(el.value);
        if (v == null) delete cfg.map[el.dataset.map];
        else {
          for (const k of Object.keys(cfg.map)) if (cfg.map[k] === v) delete cfg.map[k];
          cfg.map[el.dataset.map] = v;
        }
      } else if (el.id === 'bk-head') {
        cfg.headerRow = Math.max(0, Math.min(rows.length - 1, Number(el.value) - 1 || 0));
        const g = guessMapping(rows.slice(cfg.headerRow, cfg.headerRow + 1));
        cfg.map = g ? g.map : {};
      } else if (el.id === 'bk-flip') cfg.flip = el.checked;
      else if (el.id === 'bk-acc') cfg.account = el.value;
      paint();
    });
    sheet.addEventListener('click', (e) => {
      if (RateGaps.onGapClick(e, sheet, async (g) => {
        if (g.kind === 'set') fx[g.currency] = g.rate;
        else if (g.kind === 'skip') skipCur.add(g.currency);
        else if (g.kind === 'fetch') await RateGaps.fetchRates();
        paint();
      })) return;
      const bk = e.target.closest('[data-bk]');
      if (bk) {
        unticked.clear();
        if (bk.dataset.bk === 'none') (res?.tx || []).forEach((t, i) => unticked.add(rowKey(t, i)));
        for (const box of sheet.querySelectorAll('[data-bk-row]')) box.checked = !unticked.has(box.dataset.bkRow);
        goLabel();
        return;
      }
      if (e.target.closest('#bk-check')) {
        const n = confirmMatched(ctx.state, match().matched, todayISO());
        const rc = closingCheck(ctx.state, res);
        ctx.commit();
        ctx.closeSheet();
        reconToast(`Everything matches the statement ✓${n ? ` (${n} from your phone checked)` : ''}.`, rc, res.account);
        return;
      }
      // One by one in the To check inbox instead (js/inbox.js): each row waits there until it is
      // added, matched with a record, or skipped. Exact copies are marked checked now, as on import.
      if (e.target.closest('#bk-inbox') && res?.tx.length && !RateGaps.gapsOf(res.tx).length) {
        const st = ctx.state;
        st.settings.bankPresets = { ...(st.settings.bankPresets || {}), [signature(rows, cfg.headerRow)]: { map: cfg.map, flip: cfg.flip, account: cfg.account } };
        st.settings.updatedAt = Date.now();
        const n = parkStatement(st, res.tx.map(({ _likely, _level, ...t }, i) => ({ ...t, category: catPick.get(rowKey(t, i)) || t.category })), { file: fileName });
        const checked = confirmMatched(st, res.exactIds || [], todayISO());
        ctx.commit();
        ctx.closeSheet();
        ToCheck.open({ group: 'statement' });
        ctx.toast(`${n} row${n === 1 ? '' : 's'} to check${res.exactIds?.length ? `; ${res.exactIds.length} already in the app matched${checked ? ` (${checked} from your phone checked)` : ''}` : ''}.`);
        return;
      }
      const picked = chosen().map(({ _k, ...t }) => t);
      if (!e.target.closest('#bk-go') || !picked.length || RateGaps.gapsOf(picked).length) return;
      const st = ctx.state;
      st.settings.bankPresets = { ...(st.settings.bankPresets || {}), [signature(rows, cfg.headerRow)]: { map: cfg.map, flip: cfg.flip, account: cfg.account } };
      st.settings.updatedAt = Date.now();
      const matchedNow = match().matched;
      st.tx.push(...picked);
      const checkedPhone = confirmMatched(st, matchedNow, todayISO());
      // The statement's rows are in the app now (imported or already there): compare the closing balance.
      const rc = closingCheck(st, res);
      ctx.commit();
      ctx.closeSheet();
      if (res.months.length) ctx.ui.month = res.months.at(-1);
      location.hash = '#log';
      reconToast(`Imported ${picked.length} record${picked.length === 1 ? '' : 's'} from the statement${matchedNow.length ? `; ${matchedNow.length} already in the app matched${checkedPhone ? ` (${checkedPhone} from your phone checked)` : ''}` : ''}.`, rc, res.account);
    });
  });
}

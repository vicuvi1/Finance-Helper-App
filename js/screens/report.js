// Reports → Report: pick a period, preview an executive financial statement
// (Income Statement + Balance Sheet + FX Impact + Categories + Subscriptions),
// print / save as PDF, or export Excel. Numbers & HTML: js/report.js.

import { ctx, esc } from '../ctx.js';
import { todayISO, monthLabel } from '../dates.js';
import { workbook } from '../xlsx.js';
import { isMoneyHidden } from '../money.js';
import { ensureCSS } from '../lazy.js';
import { periods, reportData, reportSheets, reportHTML } from '../report.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function pick(sheet) {
  const p = sheet.querySelector('input[name="rep-period"]:checked')?.value;
  if (p === 'month') { const m = sheet.querySelector('#rep-month').value; return m ? { from: m, to: m, label: monthLabel(m) } : null; }
  if (p === 'range') { const a = sheet.querySelector('#rep-from-m').value; const b = sheet.querySelector('#rep-to-m').value; return a && b ? { from: a <= b ? a : b, to: a <= b ? b : a, label: '' } : null; }
  return periods(todayISO()).find((x) => x.id === p) || null;
}

function excel(per) {
  const { state } = ctx;
  const d = reportData(state, per.from, per.to, { title: per.label });
  const name = `finance-helper-report-${per.from}${per.to !== per.from ? `-to-${per.to}` : ''}.xlsx`;
  if (ctx.download(name, workbook(reportSheets(state, d)), XLSX)) ctx.toast(`${d.title}: Excel file saved`);
}

function printStatement(d, sections) {
  ensureCSS('css/print-report.css');
  const root = document.getElementById('print-root');
  root.innerHTML = reportHTML(d, { hidden: isMoneyHidden(), sections });
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); root.innerHTML = ''; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  if (ctx.DEMO) { setTimeout(done, 4000); ctx.toast('Print preview ready. In the app, choose "Save as PDF" in the print dialog.'); return; }
  ctx.toast('In the print window choose "Save as PDF" (or "Microsoft Print to PDF").');
  setTimeout(() => window.print(), 80);
}

/** Interactive preview sheet before printing / saving as PDF (toggle sections live). */
export function openPreview(per) {
  ensureCSS('css/print-report.css');
  const d = reportData(ctx.state, per.from, per.to, { title: per.label });
  const sections = { balance: true, fx: true, subs: true, accounts: true };
  ctx.openSheet(`<div class="rp-preview-sheet" data-testid="pdf-preview-sheet">
    <h3>Executive statement preview <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <div class="rp-sec-checks">
      <label><input type="checkbox" data-rp-sec="balance" checked> Balance sheet &amp; assets</label>
      <label><input type="checkbox" data-rp-sec="fx" checked> FX impact</label>
      <label><input type="checkbox" data-rp-sec="subs" checked> Subscriptions</label>
      <label><input type="checkbox" data-rp-sec="accounts" checked> Accounts</label>
    </div>
    <div class="rp-paper-wrap" id="rp-preview-body">${reportHTML(d, { hidden: isMoneyHidden(), sections })}</div>
    <div class="btns" style="margin-top:12px">
      <button type="button" class="btn" data-close>Close</button>
      <button type="button" class="btn" id="rp-prev-xlsx">Excel (.xlsx)</button>
      <button type="button" class="btn primary" id="rp-prev-print" data-testid="rp-prev-print">🖨️ Print / Save PDF</button>
    </div>
  </div>`, (sheet) => {
    sheet.addEventListener('change', (e) => {
      const k = e.target?.dataset?.rpSec;
      if (!k) return;
      sections[k] = e.target.checked;
      const body = sheet.querySelector('#rp-preview-body');
      if (body) body.innerHTML = reportHTML(d, { hidden: isMoneyHidden(), sections });
    });
    sheet.querySelector('#rp-prev-xlsx')?.addEventListener('click', () => excel(per));
    sheet.querySelector('#rp-prev-print')?.addEventListener('click', () => { ctx.closeSheet(); printStatement(d, sections); });
  });
}

export function open(preset = null) {
  ensureCSS('css/print-report.css');
  if (preset && preset.from && preset.to) { openPreview(preset); return; }
  const today = todayISO();
  const ps = periods(today);
  const m = today.slice(0, 7);
  ctx.openSheet(`<h3>Financial statement &amp; export <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted" style="margin-top:0">Income statement, balance sheet &amp; assets, FX impact, categories, subscriptions and accounts — preview as a printable PDF statement or export to Excel.</p>
    <div class="rep-periods" role="radiogroup" aria-label="Period">
      ${ps.map((p, i) => `<label class="field check"><input type="radio" name="rep-period" value="${p.id}" ${i === 1 ? 'checked' : ''}><span>${esc(p.label)}</span></label>`).join('')}
      <label class="field check"><input type="radio" name="rep-period" value="month"><span>A month: <input type="month" id="rep-month" value="${m}" max="${m}"></span></label>
      <label class="field check"><input type="radio" name="rep-period" value="range"><span>From <input type="month" id="rep-from-m" value="${m.slice(0, 4)}-01" max="${m}"> to <input type="month" id="rep-to-m" value="${m}" max="${m}"></span></label>
    </div>
    <div class="btns"><button type="button" class="btn" id="rep-preview" data-testid="rep-preview">Preview</button><button type="button" class="btn" id="rep-pdf" data-testid="rep-pdf">PDF (print)</button><button type="button" class="btn primary" id="rep-xlsx" data-testid="rep-xlsx">Excel</button></div>`, (sheet) => {
    for (const id of ['rep-month', 'rep-from-m', 'rep-to-m']) sheet.querySelector(`#${id}`).addEventListener('focus', (e) => { e.target.closest('label').querySelector('input[type=radio]').checked = true; });
    sheet.querySelector('#rep-xlsx').addEventListener('click', () => { const p = pick(sheet); if (!p) return ctx.toast('Pick the months first'); excel(p); });
    sheet.querySelector('#rep-preview').addEventListener('click', () => { const p = pick(sheet); if (!p) return ctx.toast('Pick the months first'); ctx.closeSheet(); openPreview(p); });
    sheet.querySelector('#rep-pdf').addEventListener('click', () => { const p = pick(sheet); if (!p) return ctx.toast('Pick the months first'); ctx.closeSheet(); printStatement(reportData(ctx.state, p.from, p.to, { title: p.label }), { balance: true, fx: true, subs: true, accounts: true }); });
  });
}

let bound = false;
export function init() {
  if (bound || typeof document === 'undefined') return;
  bound = true;
  document.addEventListener('click', (e) => { if (e.target.closest?.('[data-rep-open]')) open(); });
}

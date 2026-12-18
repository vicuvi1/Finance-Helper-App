// File downloads & data export helpers (JSON backup, CSV, full Excel workbook,
// filtered month Excel, clipboard TSV) extracted from js/app.js.
import { ctx, esc } from '../ctx.js';
import { backupText, hasSession } from '../store.js';
import { todayISO, monthKey, monthLabel } from '../dates.js';
import { toCSV } from '../csv.js';
import { exportRows, toTSV, monthSheet, overviewSheet } from '../importer.js';
import { workbook } from '../xlsx.js';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function download(name, text, type) {
  if (ctx.DEMO) {
    ctx.toast('Downloads work in the installed app, not in this preview.');
    return false;
  }
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export async function exportJSON() {
  const { state } = ctx;
  if (download(`finance-helper-backup-${todayISO()}.json`, await backupText(state), 'application/json') === false) return;
  state.meta.lastBackup = Date.now();
  ctx.commit();
  ctx.toast(hasSession() ? 'Encrypted backup saved. It opens only with your PIN.' : 'Backup saved. Keep it somewhere safe (Drive, Telegram Saved Messages).');
}

export function exportCSV() {
  download(`finance-helper-${todayISO()}.csv`, `\ufeff${toCSV(exportRows(ctx.state))}`, 'text/csv');
}

export function exportExcel() {
  const { state } = ctx;
  const months = [...new Set(state.tx.map((t) => monthKey(t.date)))].sort();
  if (!months.length) { ctx.toast('Nothing to export yet.'); return; }
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];
  const sheets = [
    ...years.map((y) => ({ name: `${y} Overview`, ...overviewSheet(state, Number(y)) })),
    ...months.map((m) => ({ name: monthLabel(m), ...monthSheet(state, m) })),
  ];
  if (download(`finance-helper-${todayISO()}.xlsx`, workbook(sheets), XLSX_TYPE)) {
    ctx.toast(`Exported ${months.length} month${months.length === 1 ? '' : 's'} to Excel`);
  }
}

export function exportMonthExcel(list) {
  const { state, ui } = ctx;
  const name = ui.search.trim() ? `Search ${ui.search.trim()}` : monthLabel(ui.month);
  if (download(`finance-helper-${ui.month}.xlsx`, workbook([{ name, ...monthSheet(state, ui.month, list) }]), XLSX_TYPE)) {
    ctx.toast(`${name} saved as an Excel file`);
  }
}

export async function copyTable(list) {
  const text = toTSV(exportRows(ctx.state, list));
  try {
    await navigator.clipboard.writeText(text);
    ctx.toast('Copied. Paste it into Excel or Google Sheets.');
  } catch {
    ctx.openSheet(`<h3>Copy table <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
      <p style="margin-top:0" class="muted small">Press Ctrl+C (⌘C on Mac), then paste into Excel or Google Sheets.</p>
      <textarea id="copy-text" rows="10" style="width:100%;font:13px/1.4 ui-monospace,monospace">${esc(text)}</textarea>`, (sheet) => {
      const ta = sheet.querySelector('#copy-text');
      ta.focus();
      ta.select();
    });
  }
}

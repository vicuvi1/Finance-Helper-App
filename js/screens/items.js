// What was on the receipt: the box where you type a record's items, and "Item prices"
// (what each thing cost over time). The rules are js/items.js (pure, tested).
import { ctx, esc } from '../ctx.js';
import * as M from '../model.js';
import { parseItems, cleanItems, itemsTotal, itemsText, priceHistory, itemList } from '../items.js';
import { formatMoney } from '../money.js';
import { dayLabel } from '../dates.js';

/** The items of a record, for the details panel beside the table. */
export function panelHTML(t) {
  if (t.type !== 'expense') return '';
  const items = cleanItems(t.items);
  const rows = items.map((x) => `<div class="txs-row"><span>${esc(x.name)}${x.qty !== 1 ? ` <span class="muted">${x.qty} × ${esc(formatMoney(Math.round(x.amount / x.qty), t.currency))}</span>` : ''}</span><b>${esc(formatMoney(x.amount, t.currency))}</b></div>`).join('');
  return `<div class="txs-sec" data-testid="txs-items"><h4>Items${items.length ? ` <span class="muted">${items.length}</span>` : ''}</h4>${rows}
    <button type="button" class="btn sm" data-act="row-items" data-id="${esc(t.id)}" data-testid="row-items">${items.length ? 'Change the items' : 'Add what was on the receipt'}</button></div>`;
}

export function openEdit(id) {
  const t = ctx.state.tx.find((x) => x.id === id);
  if (!t) return;
  const fmt = (c) => formatMoney(c, t.currency);
  ctx.openSheet(`<h2>What was on the receipt</h2>
    <p class="muted">One item a line, its price last: <b>milk 22.50</b>, <b>2 x bread 12</b>, <b>fuel 35 l 890</b>. ${esc(t.note || 'This record')} is ${esc(fmt(t.amount))}.</p>
    <textarea id="it-text" class="input it-text" rows="9" autocomplete="off" spellcheck="false" placeholder="milk 22.50&#10;2 x bread 12" data-testid="it-text">${esc(itemsText(t.items))}</textarea>
    <p id="it-sum" class="small" aria-live="polite" data-testid="it-sum"></p>
    <div class="btns"><button type="button" class="btn primary" id="it-save" data-testid="it-save">Save items</button>${cleanItems(t.items).length ? '<button type="button" class="btn" id="it-clear">Remove the items</button>' : ''}<button type="button" class="btn" data-close>Cancel</button></div>`, (sheet) => {
    const box = sheet.querySelector('#it-text');
    const sum = sheet.querySelector('#it-sum');
    const read = () => parseItems(box.value);
    const paint = () => {
      const r = read();
      const total = itemsTotal(r.items);
      const gap = t.amount - total;
      sum.innerHTML = !r.items.length && !r.bad.length ? '<span class="muted">Nothing typed yet.</span>'
        : `${r.items.length} item${r.items.length === 1 ? '' : 's'} · <b>${esc(fmt(total))}</b>${gap === 0 ? ' · <span class="good">adds up to the record</span>' : ` · <span class="muted">${esc(fmt(Math.abs(gap)))} ${gap > 0 ? 'of the record is not in the items (a bag, a discount, something not typed)' : 'more than the record'}</span>`}${r.bad.length ? `<br><span class="bad">No price in: ${r.bad.slice(0, 3).map(esc).join(', ')}${r.bad.length > 3 ? '…' : ''}</span>` : ''}`;
    };
    box.addEventListener('input', paint);
    paint();
    box.focus();
    const save = (items) => {
      if (items.length) t.items = items; else delete t.items;
      M.touch(t);
      ctx.commit();
      ctx.closeSheet();
      ctx.toast(items.length ? `${items.length} item${items.length === 1 ? '' : 's'} kept with the record` : 'Items removed', 'Undo', () => ctx.undo());
    };
    sheet.querySelector('#it-save').addEventListener('click', () => { const r = read(); if (r.bad.length && !r.items.length) { sum.innerHTML = '<span class="bad">Each line needs a price at its end.</span>'; return; } save(cleanItems(r.items)); });
    sheet.querySelector('#it-clear')?.addEventListener('click', () => save([]));
  });
}

/** "Item prices": the things you buy and what each cost over time. */
export function openPrices(open = '') {
  const state = ctx.state;
  const list = itemList(state);
  const hist = priceHistory(state);
  const row = (x) => {
    const up = x.change > 0.005;
    const down = x.change < -0.005;
    return `<li><button type="button" class="ip-row" data-ip="${esc(x.key)}" aria-expanded="${open === x.key}"><b>${esc(x.name)}</b><span class="muted">${x.count}×</span><span class="ip-last">${esc(formatMoney(x.last, x.currency))}</span><span class="ip-chg ${up ? 'bad' : down ? 'good' : 'muted'}">${x.count > 1 ? `${up ? '+' : ''}${Math.round(x.change * 100)}%` : ''}</span></button>
      ${open === x.key ? `<ul class="ip-hist">${[...hist.get(x.key)].reverse().map((r) => `<li><span class="muted">${esc(dayLabel(r.date))}</span><span>${esc(r.shop)}</span><span>${r.qty !== 1 ? `${r.qty} × ` : ''}<b>${esc(formatMoney(r.unit, r.currency))}</b></span></li>`).join('')}</ul>` : ''}</li>`;
  };
  ctx.openSheet(`<h2>Item prices</h2>
    ${list.length ? `<p class="muted">What each thing cost each time, from the items you kept with your records. The % is the last price against the first.</p><ul class="ip-list" data-testid="ip-list">${list.map(row).join('')}</ul>`
    : '<p class="muted">No items yet. Open a record\'s details in the Log table (the ◨ button on a row) and add what was on the receipt: then milk, fuel and the rest show here with their prices over time.</p>'}
    <div class="btns"><button type="button" class="btn" data-close>Close</button></div>`, (sheet) => {
    sheet.addEventListener('click', (e) => { const k = e.target.closest('[data-ip]')?.dataset.ip; if (k != null) openPrices(open === k ? '' : k); });
  });
}

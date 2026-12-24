// The Log screen's Table (edit like a spreadsheet) and Calendar views.
// Pure HTML builders; app.js wires up the clicks and edits.

import { formatMoney } from './money.js';
import { daysInMonth, weekday, todayISO, dowIndex, DOW_LONG, DOW_SHORT, MONTHS, addDays } from './dates.js';
import { transferPurpose, moveFxInfo, weekTotals, weekStart } from './logextras.js';
import { TYPE_LABEL } from './importer.js';
import { B, category } from './model.js';
import { countsAsSpending, countsAsIncome, signed, isNotCounted, isRefund } from './catshare.js';
import { tagHTML as sourceTag } from './incomesources.js';
import { subOf, subsOf } from './cattree.js';
import { formatRate } from './fx.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = (c) => formatMoney(c, '');
const compact = (c) => formatMoney(c, '', { compact: true });

export const COLUMNS = [
  { id: 'date', label: 'Date' },
  { id: 'type', label: 'Type' },
  { id: 'category', label: 'Category' },
  { id: 'note', label: 'Note' },
  { id: 'person', label: 'Who' },
  { id: 'account', label: 'Account' },
  { id: 'amount', label: 'Amount', num: true },
];

const COL_MAP = Object.fromEntries(COLUMNS.map((c) => [c.id, c]));
const ORDER_CLASSIC = ['date', 'type', 'category', 'note', 'person', 'account', 'amount'];
const ORDER_AMOUNT_FIRST = ['date', 'amount', 'type', 'account', 'person', 'category', 'note'];

export function tableColumns({ who = true, amountFirst = false } = {}) {
  const order = amountFirst ? ORDER_AMOUNT_FIRST : ORDER_CLASSIC;
  return order.filter((id) => who || id !== 'person').map((id) => COL_MAP[id]);
}

export function sortRows(state, list, { col = 'date', dir = 1 } = {}) {
  const name = (arr, id) => arr.find((x) => x.id === id)?.name || '';
  const typeLabel = (t) => (t.loan ? (t.type === 'expense' ? 'Lent' : 'Borrowed') : TYPE_LABEL[t.type] || t.type);
  const key = {
    date: (t) => t.date,
    type: (t) => typeLabel(t),
    category: (t) => (t.type === 'transfer' ? '' : name(state.settings.categories, t.category)),
    note: (t) => (t.note || '').toLowerCase(),
    person: (t) => name(state.people, t.person).toLowerCase(),
    account: (t) => name(state.settings.accounts, t.account || t.from),
    amount: (t) => B(t),
  }[col] || ((t) => t.date);
  return [...list].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x < y) return -dir;
    if (x > y) return dir;
    return ((a.createdAt || 0) - (b.createdAt || 0)) * dir;
  });
}

export function accountDisplayName(a, { baseCur = '', showCur = true } = {}) {
  if (!a) return '';
  const em = a.emoji || (a.kind === 'cash' ? '💵' : a.kind === 'card' ? '💳' : a.kind === 'virtual' ? '🌐' : a.kind === 'business' ? '💼' : (a.savings || a.kind === 'savings') ? '🏦' : a.kind === 'crypto' ? '🪙' : '👛');
  let name = a.name || 'Account';
  if ((a.id === 'wallet' || /^wallet$/i.test(name)) && !/^cash/i.test(name)) {
    name = `Cash (${name})`;
  } else if (/^(cash|numerar)$/i.test(name)) {
    name = 'Cash';
  }
  const bankPart = a.bank && !name.toLowerCase().includes(a.bank.toLowerCase()) ? ` · ${a.bank}` : '';
  const curPart = showCur && a.currency ? ` · ${a.currency}` : '';
  return `${em} ${name}${bankPart}${curPart}`.trim();
}

export function accountOptionsHTML(accounts, selectedId, { baseCur = '', includeEmpty = false, emptyLabel = 'Pick…' } = {}) {
  const groups = [
    { id: 'cash', label: '💵 Cash', match: (a) => a.kind === 'cash' || a.id === 'wallet' || /^(wallet|cash|numerar)$/i.test(a.name || '') },
    { id: 'cards', label: '💳 Cards & Banks', match: (a) => (a.kind === 'card' || a.kind === 'virtual') && !a.savings && a.kind !== 'savings' },
    { id: 'business', label: '💼 Business', match: (a) => a.kind === 'business' },
    { id: 'savings', label: '🏦 Savings & Safe', match: (a) => a.savings || a.kind === 'savings' },
    { id: 'crypto', label: '🪙 Crypto', match: (a) => a.kind === 'crypto' },
    { id: 'other', label: '📁 Other Accounts', match: () => true },
  ];

  const assigned = new Set();
  const grouped = [];
  for (const g of groups) {
    const items = [];
    for (const a of accounts) {
      if (!assigned.has(a.id) && g.match(a)) {
        assigned.add(a.id);
        items.push(a);
      }
    }
    if (items.length) {
      grouped.push({ label: g.label, items });
    }
  }

  let html = includeEmpty ? `<option value="" ${!selectedId ? 'selected' : ''}>${esc(emptyLabel)}</option>` : '';
  for (const g of grouped) {
    html += `<optgroup label="${esc(g.label)}">`;
    for (const a of g.items) {
      const isSel = a.id === selectedId;
      const label = accountDisplayName(a, { baseCur });
      html += `<option value="${esc(a.id)}" ${isSel ? 'selected' : ''}>${esc(label)}</option>`;
    }
    html += `</optgroup>`;
  }
  return html;
}

const accEmoji = (a) => {
  if (a.emoji) return `${a.emoji} `;
  const map = { cash: '💵', card: '💳', virtual: '🌐', business: '💼', savings: '🏦', crypto: '🪙' };
  return `${map[a.kind] || '👛'} `;
};

function options(items, selected, { emojiFn = null } = {}) {
  return items.map((i) => {
    const em = emojiFn ? emojiFn(i) : (i.emoji ? `${i.emoji} ` : '');
    return `<option value="${esc(i.id)}" ${i.id === selected ? 'selected' : ''}>${esc(`${em}${i.name}`.trim())}</option>`;
  }).join('');
}

export function typeOptions(t) {
  const isLoan = Boolean(t.loan);
  const curType = isLoan ? (t.type === 'income' ? 'loan-borrowed' : 'loan-lent') : t.type;
  return `<option value="expense" ${curType === 'expense' ? 'selected' : ''}>Spent</option>
    <option value="income" ${curType === 'income' ? 'selected' : ''}>Earned</option>
    <option value="transfer" ${curType === 'transfer' ? 'selected' : ''}>⇄ Move</option>
    <option value="loan-lent" ${curType === 'loan-lent' ? 'selected' : ''}>⚡ Lent</option>
    <option value="loan-borrowed" ${curType === 'loan-borrowed' ? 'selected' : ''}>⚡ Borrowed</option>`;
}

export function fxMovePillHTML(state, t) {
  const info = moveFxInfo(state, t);
  if (!info) return '';
  const rateText = formatRate(info.displayRate);
  let spreadText = '';
  let tone = '';
  if (info.spreadPct != null && Math.abs(info.spreadPct) >= 0.05) {
    const abs = Math.abs(info.spreadPct).toFixed(1);
    spreadText = info.spreadPct > 0 ? ` · −${abs}% vs ${info.source}` : ` · +${abs}% vs ${info.source}`;
    if (info.spreadPct >= 1.0) tone = ' warn';
    else if (info.spreadPct <= -0.1) tone = ' good';
  }
  const titleParts = [
    `Arrives: ${formatMoney(info.toAmount, info.toCur)}`,
    `Rate: 1 ${info.unitFrom} = ${rateText} ${info.unitTo}`,
  ];
  if (info.displayRef) {
    const abs2 = Math.abs(info.spreadPct || 0).toFixed(2);
    const cmp = Math.abs(info.spreadPct || 0) < 0.05
      ? `matches ${info.source}`
      : info.spreadPct > 0
        ? `${abs2}% below ${info.source}`
        : `${abs2}% better than ${info.source}`;
    titleParts.push(`${info.source}: ${formatRate(info.displayRef)} (${cmp})`);
  }
  return `<span class="fx-move-pill${tone}" data-testid="fx-move-pill" title="${esc(titleParts.join(' · '))}">→ ${esc(plain(info.toAmount))} ${esc(info.toCur)} · ${esc(rateText)}${esc(spreadText)}</span>`;
}

// A row's dropdowns hold only their chosen option until the row comes near the screen
// (fillRowSelects): a month of 200 records is a third of the elements to build.
const one = (list, id) => list.filter((x) => x.id === id);
function accOpts(state, id, lazy) {
  const { accounts } = state.settings;
  return accountOptionsHTML(lazy ? one(accounts, id) : accounts, id, { baseCur: state.settings.currency });
}
const catOpts = (state, t, lazy) => {
  const { categories } = state.settings;
  return `${t.category ? '' : '<option value="" selected>Pick…</option>'}${options(lazy ? one(categories, t.category) : categories.filter((c) => c.type === t.type), t.category)}`;
};

/** Gives a lazily drawn row its full dropdowns. Safe to call again. */
export function fillRowSelects(state, tr, t) {
  if (!tr || !t) return;
  for (const sel of tr.querySelectorAll('select[data-lazy]')) {
    const col = sel.dataset.col;
    const keep = sel.value;
    sel.innerHTML = col === 'category' ? catOpts(state, t, false) : accOpts(state, t[col], false);
    sel.value = keep;
    sel.removeAttribute('data-lazy');
  }
}

function cells(state, t, { who = true, amountFirst = false, isDraft = false, lazy = false, warn = null, bank = false, bar = 0 } = {}) {
  const bankBtn = bank && !isDraft ? `<button type="button" class="bank-tick${t.bankOk ? ' on' : ''}" data-act="bank-tick" data-id="${esc(t.id)}" data-testid="bank-tick" aria-pressed="${!!t.bankOk}" title="${t.bankOk ? 'Seen on the bank statement. Click to untick.' : 'Tick when you see it on the bank statement'}">${t.bankOk ? '✓' : ''}</button>` : '';
  const WARN = { dupe: 'Looks like one already logged', high: 'Far above what you usually pay for this', nocat: 'No category: nobody will know later what it was' };
  const warnBtn = warn ? `<button type="button" class="row-warn rw-${warn.kind}" data-act="row-warn" data-id="${esc(t.id)}" data-testid="row-warn" title="${esc(WARN[warn.kind])}. Click to see why." aria-label="${esc(WARN[warn.kind])}"></button>` : '';
  const { categories } = state.settings;
  const lz = lazy && !isDraft ? ' data-lazy' : '';
  const isLazy = !!lz;
  const isLoan = Boolean(t.loan);
  const typeSel = `<select data-col="type" aria-label="Type" class="${isLoan ? 'sel-loan' : `sel-${t.type}`}">${typeOptions(t)}</select>`;
  const isT = t.type === 'transfer';
  // A split record (js/splits.js): its lines' categories, and the amount is changed in the record (the lines must add up).
  const split = !isT && Array.isArray(t.splits) && t.splits.length > 0;
  const fromSel = `<label class="cell-pre"><span>from</span><select data-col="from" aria-label="From account"${lz}>${accOpts(state, t.from, isLazy)}</select></label>`;
  const toSel = `<label class="cell-pre"><span>to</span><select data-col="to" aria-label="To account"${lz}>${accOpts(state, t.to, isLazy)}</select></label>`;
  // On a Move row, "from" always stays to the left of "to", whichever column order is active.
  const cat = isT
    ? (amountFirst ? toSel : fromSel)
    : split ? `<span class="split-cell" data-testid="split-cell" title="Split: open the record to change its lines">${esc(t.splits.map((l) => categories.find((c) => c.id === l.category)?.name || 'Other').join(' · '))}</span>`
    : `<select data-col="category" aria-label="Category"${lz}>${catOpts(state, t, isLazy)}</select>`;
  const acc = isT
    ? (amountFirst ? fromSel : toSel)
    : `<select data-col="account" aria-label="Account"${lz}>${accOpts(state, t.account, isLazy)}</select>`;
  const di = t.date ? dowIndex(t.date) : 0;
  const shown = t.date ? `<span class="dow-tag dow-${di}">${DOW_SHORT[di]}</span><span class="dtext">${Number(t.date.slice(8, 10))} ${MONTHS[Number(t.date.slice(5, 7)) - 1].slice(0, 3)}</span>` : '';
  const ncTag = isNotCounted(t) ? `<span class="tbl-loan-badge not-counted-tag" data-testid="not-counted-tag" title="The balance changed, but this is left out of ${t.type === 'income' ? 'income' : 'spending'} totals">${t.type === 'income' ? 'not income' : 'not spending'}</span>` : '';
  const refundPill = !isDraft && isRefund(t) ? '<span class="tbl-refund-pill" data-testid="tbl-refund-pill" title="Refund: lowers this category\'s spending">↩ refund</span>' : '';
  const loanBadge = isLoan ? `<span class="tbl-loan-badge ${t.type === 'expense' ? 'lent' : 'borrowed'}" title="${t.type === 'expense' ? 'Loan given (Lent)' : 'Loan received (Borrowed)'}">⚡ ${t.type === 'expense' ? 'Lent' : 'Borrowed'}</span>` : '';
  const rcCount = !isDraft && Array.isArray(t.receipts) ? t.receipts.length : 0;
  const receiptBtn = rcCount ? `<button type="button" class="tbl-badge-btn tbl-receipt-btn" data-act="edit" data-id="${esc(t.id)}" data-testid="tbl-receipt-btn" title="${rcCount} receipt${rcCount === 1 ? '' : 's'} attached — click to open">🧾${rcCount > 1 ? ` ${rcCount}` : ''}</button>` : '';
  const sub = !isDraft && !isT && !split ? subOf(state, t) : null;
  const canSub = !isDraft && !isT && !split && !sub && t.type === 'expense' && t.category && subsOf(state, t.category).length > 0;
  const subPill = sub
    ? `<button type="button" class="tbl-badge-btn tbl-sub-pill" data-act="row-sub" data-id="${esc(t.id)}" data-testid="tbl-sub-pill" title="Subcategory: ${esc(sub.name)} — click to change">› ${esc(sub.name)}</button>`
    : canSub
      ? `<button type="button" class="tbl-badge-btn sub-add-hint" data-act="row-sub" data-id="${esc(t.id)}" data-testid="tbl-sub-add" title="Assign a subcategory">+ sub</button>`
      : '';
  const fxPill = isT ? fxMovePillHTML(state, t) : '';
  const debtTag = t.debt ? `<span class="cur-tag debt-cur-tag" title="Original loan: ${formatMoney(t.debt.amount, t.debt.currency)}">⚡ ${t.debt.amount ? plain(t.debt.amount) : ''} ${esc(t.debt.currency)}</span>` : '';
  const signPrefix = t.type === 'income' ? '+' : t.type === 'expense' ? '−' : '';
  const isBaseCur = !t.currency || t.currency === state.settings.currency;
  const byId = {
    date: `<td class="c-date"><span class="dcell">${shown}<input type="date" class="dpick" data-col="date" value="${esc(t.date)}" aria-label="Date"></span></td>`,
    type: `<td class="c-type">${typeSel}</td>`,
    category: `<td class="c-cat">${cat}</td>`,
    note: `<td class="c-note"><span class="note-cell">${bankBtn}${warnBtn}${sourceTag(state, t)}${ncTag}${refundPill}${loanBadge}${receiptBtn}${subPill}${fxPill}<input type="text" data-col="note" list="table-note-list" autocomplete="off" value="${esc(t.note)}" placeholder="${esc(isLoan ? 'Loan note' : isT ? transferPurpose(state, t) || 'What for?' : isDraft ? 'What for? Or all at once: 45 coffee cash yesterday' : 'What for?')}" aria-label="Note"></span></td>`,
    person: `<td class="c-who">${isT ? '' : `<input type="text" data-col="person" list="people-list" value="${esc(state.people.find((p) => p.id === t.person)?.name || t.personName || '')}" placeholder="—" aria-label="Who" autocomplete="off">`}</td>`,
    account: `<td class="c-acc">${acc}</td>`,
    amount: `<td class="c-amt"${bar ? ` style="--w:${bar}%"` : ''}><span class="amt-cell ${t.type}${isNotCounted(t) ? ' not-counted' : ''}"><span class="amt-sign" aria-hidden="true">${signPrefix}</span><input type="text" inputmode="decimal" class="amt" data-col="amount" value="${isDraft ? esc(t.amountText || '') : t.amount ? plain(t.amount) : ''}" placeholder="0" aria-label="Amount" autocomplete="off"${split ? ' readonly title="A split record: open it to change the amount and its lines"' : ''}>${debtTag || (!isBaseCur ? `<span class="cur-tag">${esc(t.currency)}</span>` : `<span class="cur-tag cur-faint">${esc(state.settings.currency || 'MDL')}</span>`)}</span></td>`,
  };
  return tableColumns({ who, amountFirst }).map((c) => byId[c.id]).join('');
}

// "Saturday 10 October · Today" with the day's totals.
export function dayLabelHTML(date, today) {
  const di = dowIndex(date);
  const rel = date === today ? 'Today' : date === addDays(today, -1) ? 'Yesterday' : date === addDays(today, 1) ? 'Tomorrow' : '';
  return `<span class="dow-pill dow-${di}">${DOW_LONG[di]}</span><b>${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}</b>${rel ? `<span class="rel-tag${rel === 'Today' ? ' today-tag' : ''}">${rel}</span>` : ''}`;
}

export function daySummaryParts(d, fmt0) {
  d = d || { in: 0, out: 0, n: 0 };
  const fmt = (c) => fmt0(Math.round(c / 100) * 100); // day totals in whole lei
  return [
    d.in ? `<span class="day-stat-pill in">+${fmt(d.in)}</span>` : '',
    d.out ? `<span class="day-stat-pill out">−${fmt(d.out)}</span>` : '',
    d.loanOut ? `<span class="day-stat-pill loan-out">⚡ −${fmt(d.loanOut)} lent</span>` : '',
    d.loanIn ? `<span class="day-stat-pill loan-in">⚡ +${fmt(d.loanIn)} back</span>` : '',
    d.n ? `<span class="day-stat-pill count">${d.n} record${d.n === 1 ? '' : 's'}</span>` : '<span class="day-stat-pill count empty">nothing logged</span>',
  ].filter(Boolean).join('');
}

function dayRow(date, d, today, fmt0, year, span = 9) {
  d = d || { in: 0, out: 0, n: 0 };
  const parts = daySummaryParts(d, fmt0);
  const add = date <= today ? `<button type="button" class="day-add" data-day-add="${date}" title="Add a record on this day" aria-label="Add a record on ${esc(date)}" data-testid="day-add">＋</button>` : '';
  return `<tr class="day-row dow-${dowIndex(date)}${date === today ? ' is-today' : ''}${d.n ? '' : ' empty-day'}" data-day="${date}"><td colspan="${span}"><div class="dr-wrap"><span class="dr">${dayLabelHTML(date, today)}${year ? `<span class="muted">${date.slice(0, 4)}</span>` : ''}${add}</span>${date <= today ? `<span class="day-quick-wrap" hidden><input type="text" class="day-quick" data-day-quick="${date}" placeholder="Type 120 lunch maib · Enter saves · Esc closes" aria-label="Add a record on ${esc(date)}" autocomplete="off"><span class="day-quick-hint" aria-live="polite"></span><button type="button" class="btn sm" data-day-form="${date}">Form…</button></span>` : ''}<div class="dr-sum">${parts}</div></div></td></tr>`;
}

export function tableFooterBarHTML(list, selected, fmtExact) {
  const fmt = (c) => fmtExact(Math.round(c / 100) * 100);
  const income = list.filter((t) => countsAsIncome(t)).reduce((a, t) => a + B(t), 0);
  const expense = list.filter((t) => countsAsSpending(t)).reduce((a, t) => a + signed(t, B(t)), 0);
  const loanOut = list.filter((t) => t.type === 'expense' && t.loan).reduce((a, t) => a + B(t), 0);
  const loanIn = list.filter((t) => t.type === 'income' && t.loan).reduce((a, t) => a + B(t), 0);
  return `<div class="tbl-footer-bar">
        <div class="tbl-footer-left">
          <span class="tbl-footer-badge count"><b>${list.length}</b> record${list.length === 1 ? '' : 's'}</span>
          ${selected.size ? `<span class="tbl-footer-badge sel"><b>${selected.size}</b> selected</span>` : ''}
        </div>
        <div class="tbl-footer-right">
          ${income ? `<span class="tbl-footer-pill in" title="Total Inflow">+${fmt(income)}</span>` : ''}
          ${expense ? `<span class="tbl-footer-pill out" title="Total Outflow">−${fmt(expense)}</span>` : ''}
          ${loanOut ? `<span class="tbl-footer-pill loan-out" title="Lent this month">⚡ −${fmt(loanOut)} lent</span>` : ''}
          ${loanIn ? `<span class="tbl-footer-pill loan-in" title="Borrowed/returned this month">⚡ +${fmt(loanIn)} back</span>` : ''}
          <span class="tbl-footer-pill net ${income - expense >= 0 ? 'good' : 'bad'}" title="Net Cash Flow (Inflow − Outflow)">
            <b>Net: ${income - expense >= 0 ? '+' : '−'}${fmt(Math.abs(income - expense))}</b>
          </span>
        </div>
      </div>`;
}

export function tableHTML(state, list, { sort, draft, fmt: fmtExact, selected = new Set(), years = false, extra = [], month = null, amountFirst = false, running = null, lazy = false, older = [], more = null, ghosts = [], warn = null, bank = false, colFilter = null, group = null, looks = null }) {
  const fmt = (c) => fmtExact(Math.round(c / 100) * 100); // totals in whole lei
  const rows = sortRows(state, older.length ? [...list, ...older.flatMap((o) => o.list)] : list, sort);
  // Thin bars behind the amounts: each against the biggest payment shown.
  const barMax = Math.max(0, ...rows.filter((t) => t.type !== 'transfer').map((t) => B(t)));
  const barOf = (t) => (barMax > 0 && t.type !== 'transfer' ? Math.max(2, Math.round((B(t) / barMax) * 100)) : 0);
  const today = todayISO();
  // The "Who" column only when someone is tagged this month: its width goes
  // to the note and the account otherwise.
  const who = rows.some((t) => t.person) || !!draft?.personName;
  const cols = tableColumns({ who, amountFirst });
  const hasBal = !!(running && running.balances);
  // `extra`: your own fields as columns ([{ label, cell(t) }], js/screens/recordx.js tableCols).
  const span = cols.length + 2 + extra.length + (hasBal ? 1 : 0);
  // Sorted by date: a header row for each day with its weekday and totals.
  const byDate = sort.col === 'date';
  const perDay = {};
  for (const t of rows) {
    const d = (perDay[t.date] ||= { in: 0, out: 0, n: 0, loanIn: 0, loanOut: 0 });
    d.n++;
    if (t.type === 'transfer') continue;
    if (isNotCounted(t)) continue;
    if (t.loan) {
      if (t.type === 'income') d.loanIn = (d.loanIn || 0) + B(t);
      else d.loanOut = (d.loanOut || 0) + B(t);
      continue;
    }
    // A refund is money back on what you spent: it lowers the day's spending (never "earned").
    if (isRefund(t)) d.out -= B(t); else if (t.type === 'income') d.in += B(t); else d.out += B(t);
  }
  // A month by date: every day up to today gets its header (with ＋), even the ones with nothing logged.
  const emptyHead = (date) => dayRow(date, null, today, fmt, years, span);
  const allDays = byDate && month ? (() => {
    const last = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
    const end = last < today ? last : today;
    const out = [];
    for (let d = `${month}-01`; d <= end; d = addDays(d, 1)) out.push(d);
    return out;
  })() : [];
  const balCell = (t) => {
    if (!hasBal) return '';
    const v = running.balances.get(t.id);
    if (v == null) return '<td class="c-bal">—</td>';
    return `<td class="c-bal${v < 0 ? ' neg' : ''}" data-testid="row-bal" title="Account balance after this record">${esc(formatMoney(v, running.currency))}</td>`;
  };
  const rowHTML = (t, newDay) => {
    const isLoan = Boolean(t.loan);
    const on = selected.has(t.id);
    return `<tr data-id="${esc(t.id)}" data-date="${esc(t.date)}" class="t-${t.type}${looks?.(t) ? ` rr-${looks(t)}` : ''}${isLoan ? ' is-loan' : ''}${newDay ? ' newday' : ''}${t.date === today ? ' is-today' : ''}${on ? ' selected' : ''}"><td class="selc">${byDate ? `<span class="drag-h" draggable="true" title="Drag onto another day to move it (ticked rows move together)" aria-hidden="true">⠿</span>` : ''}<input type="checkbox" class="sel" data-act="sel" data-id="${esc(t.id)}" ${on ? 'checked' : ''} aria-label="Select this record"></td>${cells(state, t, { who, amountFirst, lazy, warn: warn?.get(t.id), bank, bar: barOf(t) })}${extra.map((c) => `<td class="c-extra">${c.cell(t)}</td>`).join('')}${balCell(t)}
      <td class="c-del"><span class="row-acts"><button type="button" class="row-act row-star${t.star ? ' on' : ''}" data-act="row-star" data-id="${esc(t.id)}" data-testid="row-star" aria-pressed="${!!t.star}" aria-label="${t.star ? 'Remove the star' : 'Star to come back to it later'}" title="${t.star ? 'Remove the star' : 'Star to come back to it later'}">${t.star ? '★' : '☆'}</button><button type="button" class="row-act row-side" data-act="row-side" data-id="${esc(t.id)}" data-testid="row-side" aria-label="Show details beside the table" title="Details beside the table">◨</button>${t.type === 'transfer' || t.loan ? '' : `<button type="button" class="row-act row-split" data-act="row-split" data-id="${esc(t.id)}" data-testid="row-split" aria-label="Split into categories" title="Split into categories (300 Food + 100 Home)">⑂</button>`}<button type="button" class="row-act row-edit" data-act="edit" data-id="${esc(t.id)}" data-testid="row-edit" aria-label="Open full record" title="Open details">✎</button><button type="button" class="row-act row-dup" data-act="row-dup" data-id="${esc(t.id)}" data-testid="row-dup" aria-label="Duplicate to today" title="Duplicate to today">⧉</button><button type="button" class="row-act row-del" data-act="row-del" data-id="${esc(t.id)}" aria-label="Delete this record" title="Delete">×</button></span></td></tr>`;
  };
  // A week's line after its days: what it cost against a usual week.
  const weekRow = (anyDay) => {
    const w = weekTotals(state, anyDay);
    const part = w.to > today ? ' so far' : '';
    const vs = w.usual > 0 ? ` · a usual week ${fmt(w.usual)}${w.change != null && !part ? ` <b class="${w.change > 0.1 ? 'bad' : w.change < -0.1 ? 'good' : ''}">${w.change > 0 ? '+' : ''}${Math.round(w.change * 100)}%</b>` : ''}` : '';
    return `<tr class="week-row" data-week="${w.from}"><td colspan="${span}"><span>Week ${Number(w.from.slice(8))} ${MONTHS[Number(w.from.slice(5, 7)) - 1].slice(0, 3)} – ${Number(w.to.slice(8))} ${MONTHS[Number(w.to.slice(5, 7)) - 1].slice(0, 3)}</span><span>spent <b>${fmt(w.spent)}</b>${part}${vs}</span></td></tr>`;
  };
  let body;
  if (group?.by) {
    // Grouped: rows fold under each shop, category or account with its count and total (biggest first).
    const keyOf = (t) => (group.by === 'note' ? String(t.note || '').trim().toLowerCase() || '~none'
      : group.by === 'category' ? (t.type === 'transfer' ? '~move' : t.category || '~none')
      : (t.type === 'transfer' ? t.from : t.account) || '~none');
    const nameOf = (k, t) => (k === '~none' ? (group.by === 'note' ? 'No note' : 'None') : k === '~move' ? 'Moves'
      : group.by === 'note' ? String(t.note).trim()
      : group.by === 'category' ? `${category(state, k)?.emoji ? `${category(state, k).emoji} ` : ''}${category(state, k)?.name || k}`
      : state.settings.accounts.find((a) => a.id === k)?.name || k);
    const groups = new Map();
    for (const t of rows) { const k = keyOf(t); if (!groups.has(k)) groups.set(k, { key: k, name: nameOf(k, t), list: [], total: 0 }); const g = groups.get(k); g.list.push(t); const v = B(t); g.total += t.type === 'income' ? v : t.type === 'expense' ? -signed(t, v) : 0; g.moved = (g.moved || 0) + (t.type === 'transfer' ? v : 0); }
    body = [...groups.values()].sort((a, b) => Math.abs(b.total || b.moved || 0) - Math.abs(a.total || a.moved || 0) || a.name.localeCompare(b.name)).map((g) => {
      const open = group.open?.has(g.key);
      return `<tr class="group-row${open ? ' open' : ''}" data-group="${esc(g.key)}" data-testid="group-row"><td colspan="${span}"><button type="button" class="gr-btn" data-act="group-toggle" data-key="${esc(g.key)}" aria-expanded="${!!open}"><span class="gr-arrow">${open ? '▾' : '▸'}</span><b>${esc(g.name)}</b><span class="muted">${g.list.length}</span><span class="gr-total ${g.total > 0 ? 'income' : ''}">${g.total > 0 ? '+' : g.total < 0 ? '−' : ''}${esc(fmt(Math.abs(g.total || g.moved || 0)))}</span></button></td></tr>${open ? g.list.map((t) => rowHTML(t, true)).join('') : ''}`;
    }).join('');
  } else if (byDate && month) {
    const desc = sort.dir < 0;
    const byDay = new Map();
    for (const t of rows) { if (!byDay.has(t.date)) byDay.set(t.date, []); byDay.get(t.date).push(t); }
    // Bills and incomes due this month show on their day in grey, until you log them (one tap).
    const ghostBy = new Map();
    for (const g of ghosts) { if (!ghostBy.has(g.on)) ghostBy.set(g.on, []); ghostBy.get(g.on).push(g); }
    const ghostRow = (g) => `<tr class="ghost-row${g.late ? ' late' : ''}" data-ghost="${esc(g.id)}" data-testid="ghost-row"><td class="selc"></td><td colspan="${span - 1}"><div class="gh-wrap">
      <span class="gh-what"><b>${esc(g.note)}</b><span class="gh-when">${esc(g.when)}</span></span>
      <span class="gh-amt ${g.type === 'income' ? 'income' : ''}">${g.type === 'income' ? '+' : '−'}${esc(g.amount)}</span>
      <button type="button" class="btn small primary" data-act="rec-log" data-id="${esc(g.id)}" data-date="${esc(g.slot)}" data-testid="ghost-log">${g.type === 'income' ? 'It came' : 'Paid'}</button>
      <button type="button" class="btn small" data-act="rec-log-edit" data-id="${esc(g.id)}" data-date="${esc(g.slot)}" title="Another amount or day">Change</button></div></td></tr>`;
    const dates = [...new Set([...allDays, ...byDay.keys(), ...ghostBy.keys()])].sort((a, b) => (desc ? b.localeCompare(a) : a.localeCompare(b)));
    const out = [];
    let wk = null;
    let wkDay = null;
    // Keep scrolling: the months before follow, each under a line with its name and totals.
    const olderBy = new Map(older.map((o) => [o.month, o]));
    let curMonth = month;
    for (const d of dates) {
      const w = weekStart(d);
      const mk = d.slice(0, 7);
      if (wk && (w !== wk || mk !== curMonth)) out.push(weekRow(wkDay));
      if (mk !== curMonth && olderBy.has(mk)) {
        const o = olderBy.get(mk);
        out.push(`<tr class="month-row" data-month="${esc(mk)}" data-label="${esc(o.label)}" data-testid="month-row"><td colspan="${span}"><div class="mr-wrap"><b>${esc(o.label)}</b><span class="mr-totals">${o.totals || ''}</span></div></td></tr>`);
      }
      curMonth = mk;
      wk = w; wkDay = d;
      const list = byDay.get(d) || [];
      out.push(list.length ? dayRow(d, perDay[d], today, fmt, years, span) : emptyHead(d));
      list.forEach((t, i) => out.push(rowHTML(t, i === 0)));
      for (const g of ghostBy.get(d) || []) out.push(ghostRow(g));
    }
    if (wk) out.push(weekRow(wkDay));
    for (const o of older) if (!o.list.length && o.month < curMonth) out.push(`<tr class="month-row empty" data-month="${esc(o.month)}" data-label="${esc(o.label)}"><td colspan="${span}"><div class="mr-wrap"><b>${esc(o.label)}</b><span class="mr-totals">nothing logged</span></div></td></tr>`);
    if (more) out.push(`<tr class="more-row" data-more="${esc(more.month)}" data-testid="more-row"><td colspan="${span}"><button type="button" class="btn" data-act="log-more-months">Show ${esc(more.label)}</button></td></tr>`);
    body = out.join('');
  } else {
    let prevDate = null;
    body = rows.map((t) => {
      const newDay = t.date !== prevDate;
      prevDate = t.date;
      const head = byDate && newDay ? dayRow(t.date, perDay[t.date], today, fmt, years, span) : '';
      return head + rowHTML(t, newDay);
    }).join('');
  }
  const draftHTML = draft ? `<tr class="draft t-${draft.loan ? (draft.type === 'income' ? 'loan-borrowed' : 'loan-lent') : draft.type}" data-draft><td class="selc"></td>${cells(state, { ...draft, amount: 0 }, { who, amountFirst, isDraft: true })}${extra.map(() => '<td class="c-extra"></td>').join('')}${hasBal ? '<td class="c-bal"></td>' : ''}
        <td class="c-del"><button type="button" class="row-add" data-act="row-add" aria-label="Add this record" title="Add (Enter)">＋</button></td></tr>` : '';
  // Newest first: the empty row to add a record sits on top, next to today.
  const draftFirst = byDate && sort.dir < 0;
  const arrow = (id) => (sort.col === id ? (sort.dir > 0 ? ' ▲' : ' ▼') : '');
  const colClass = (id) => `col-${id}${!who && id === 'account' ? ' col-account-wide' : ''}${amountFirst && id === 'amount' ? ' col-amount-first' : ''}`;
  return `<div class="grid-wrap"><table class="grid${amountFirst ? ' amount-first' : ''}${byDate ? ' by-day' : ''}" id="tx-table">
    <colgroup>
      <col class="col-sel">
      ${cols.map((c) => `<col class="${colClass(c.id)}">`).join('')}
      ${extra.map(() => '<col class="col-extra">').join('')}
      ${hasBal ? '<col class="col-bal">' : ''}
      <col class="col-del">
    </colgroup>
    <thead><tr><th class="selc"><input type="checkbox" class="sel" data-act="sel-all" ${list.length && list.every((t) => selected.has(t.id)) ? 'checked' : ''} aria-label="Select all shown"></th>${cols.map((c) => `<th class="th-${c.id}${c.num ? ' num c-amt-h' : ''}"><button type="button" data-act="sort" data-col="${c.id}" aria-label="Sort by ${c.label}">${c.label}${arrow(c.id)}</button>${['category', 'account', 'person', 'amount'].includes(c.id) ? `<button type="button" class="th-filter${(c.id === 'amount' ? Number.isFinite(colFilter?.min) || Number.isFinite(colFilter?.max) : colFilter?.[c.id]?.length) ? ' on' : ''}" data-act="col-filter" data-fcol="${c.id}" data-testid="col-filter-${c.id}" aria-label="Filter by ${c.label}" title="Filter by ${c.label}">▾</button>` : ''}</th>`).join('')}${extra.map((c) => `<th class="c-extra">${esc(c.label)}</th>`).join('')}${hasBal ? '<th class="num c-bal-h"><span>Balance</span></th>' : ''}<th></th></tr></thead>
    <tbody>${draftFirst ? draftHTML : ''}${body}
      ${draftFirst ? '' : draftHTML}
    </tbody>
    <tfoot><tr><td colspan="${span}" class="tbl-footer-td">
      ${tableFooterBarHTML(list, selected, fmtExact)}
    </td></tr></tfoot>
  </table></div>`;
}

// Month grid, Monday first, with what came in and went out each day and a
// Month grid, Monday first, with what came in and went out each day and a
// weekly total. Modern financial calendar cards with emojis, week summaries, and insights.
export function calendarHTML(state, key) {
  const days = daysInMonth(key);
  const today = todayISO();
  const per = {};
  let totalMonthOut = 0;
  let totalMonthIn = 0;
  let highestSpendDay = null;
  let highestSpendAmt = 0;
  let activeDaysCount = 0;

  for (const t of state.tx) {
    if (!t.date.startsWith(key) || t.type === 'transfer') continue;
    const d = (per[t.date] ||= { in: 0, out: 0, n: 0, categories: [], topNote: '', maxSingleOut: 0 });
    if (t.loan || isNotCounted(t)) continue;
    if (isRefund(t)) { d.out -= B(t); totalMonthOut -= B(t); continue; } // money back lowers spending
    if (t.type === 'income') {
      const bAmt = B(t);
      d.in += bAmt;
      totalMonthIn += bAmt;
    } else {
      const bAmt = B(t);
      d.out += bAmt;
      totalMonthOut += bAmt;
      if (bAmt > d.maxSingleOut) {
        d.maxSingleOut = bAmt;
        d.topNote = t.note || '';
      }
    }
    const cat = category(state, t.category);
    if (cat?.emoji && !d.categories.includes(cat.emoji)) {
      d.categories.push(cat.emoji);
    }
    d.n++;
  }

  for (let d = 1; d <= days; d++) {
    const iso = `${key}-${String(d).padStart(2, '0')}`;
    const v = per[iso];
    if (v?.out) {
      activeDaysCount++;
      if (v.out > highestSpendAmt) {
        highestSpendAmt = v.out;
        highestSpendDay = { day: d, iso, amt: v.out, topNote: v.topNote };
      }
    }
  }

  const maxOut = Math.max(1, ...Object.values(per).map((d) => d.out));
  const lead = (weekday(`${key}-01`) + 6) % 7;
  const cellsHtml = [];
  let weekOut = 0;
  let weekIn = 0;
  let col = 0;
  let weekIndex = 1;

  const pushWeek = () => {
    const hasData = weekOut > 0 || weekIn > 0;
    const net = weekIn - weekOut;
    cellsHtml.push(`
      <div class="cal-week-card" aria-label="Week summary">
        <div class="cal-week-head"><span class="cal-week-badge">W${weekIndex++}</span></div>
        ${hasData ? `
          <div class="cal-week-stats">
            ${weekOut ? `<span class="cw-out" title="Weekly outflow">−${compact(weekOut)}</span>` : ''}
            ${weekIn ? `<span class="cw-in" title="Weekly inflow">+${compact(weekIn)}</span>` : ''}
            ${weekIn && weekOut ? `<span class="cw-net ${net >= 0 ? 'pos' : 'neg'}" title="Weekly net">${net >= 0 ? '+' : '−'}${compact(Math.abs(net))}</span>` : ''}
          </div>
        ` : '<span class="cw-empty">·</span>'}
      </div>
    `);
    weekOut = 0;
    weekIn = 0;
    col = 0;
  };

  for (let i = 0; i < lead; i++) {
    cellsHtml.push('<div class="cal-blank"></div>');
    col++;
  }

  for (let d = 1; d <= days; d++) {
    const iso = `${key}-${String(d).padStart(2, '0')}`;
    const v = per[iso];
    const dayOut = v?.out || 0;
    const dayIn = v?.in || 0;
    const count = v?.n || 0;
    weekOut += dayOut;
    weekIn += dayIn;

    const heatRatio = dayOut ? dayOut / maxOut : 0;
    const heat = dayOut ? (0.15 + 0.85 * heatRatio).toFixed(2) : 0;
    const isToday = iso === today;
    const isFuture = iso > today;
    const isWeekend = dowIndex(iso) >= 5;
    const topEmojis = (v?.categories || []).slice(0, 3).join('');

    cellsHtml.push(`
      <div class="cal-day-cell dow-${dowIndex(iso)}${isWeekend ? ' weekend' : ''}">
        <div class="cal-day${isToday ? ' today' : ''}${isFuture ? ' future' : ''}${dayOut ? ' has-spend' : ''}${dayIn ? ' has-income' : ''}" data-act="day" data-date="${iso}" style="--heat:${heat}" role="button" tabindex="0" aria-label="${iso}">
          <div class="cal-day-header">
            <span class="cal-date-badge">${d}</span>
            ${isToday ? '<span class="cal-today-pill">Today</span>' : ''}
            ${topEmojis ? `<span class="cal-emojis" title="Categories logged">${topEmojis}</span>` : ''}
            <button type="button" class="cal-quick-add" data-act="day-add" data-date="${iso}" title="Add record on day ${d}" aria-label="Add record on day ${d}">+</button>
          </div>

          <div class="cal-day-content">
            ${dayIn ? `<span class="cal-pill income" title="Earned: +${plain(dayIn)}"><span class="sign">+</span>${compact(dayIn)}</span>` : ''}
            ${dayOut ? `<span class="cal-pill expense" title="Spent: −${plain(dayOut)}"><span class="sign">−</span>${compact(dayOut)}</span>` : ''}
            ${count > 1 ? `<span class="cal-tx-count" title="${count} records">${count} items</span>` : ''}
          </div>

          ${dayOut ? `<div class="cal-intensity-bar" style="width:${Math.max(12, Math.round(heatRatio * 100))}%" title="Daily spend intensity"></div>` : ''}
        </div>
      </div>
    `);

    if (++col === 7) pushWeek();
  }

  if (col) {
    while (col < 7) {
      cellsHtml.push('<div class="cal-blank"></div>');
      col++;
    }
    pushWeek();
  }

  const todayDow = today.startsWith(key) ? dowIndex(today) : -1;
  const dows = DOW_SHORT.map((d, i) => `
    <div class="cal-dow dow-${i}${i >= 5 ? ' weekend' : ''}${i === todayDow ? ' on' : ''}">
      <span>${d}</span>
    </div>
  `).join('');

  const avgDaily = activeDaysCount ? Math.round(totalMonthOut / activeDaysCount) : 0;
  const zeroDays = days - activeDaysCount;

  return `
    <div class="cal-container">
      <div class="cal">
        ${dows}
        <div class="cal-dow cal-week-h"><span>Weekly</span></div>
        ${cellsHtml.join('')}
      </div>

      <div class="cal-insights-bar">
        <div class="cal-insight-pill">
          <span class="cip-icon">☕</span>
          <span>Daily avg: <strong>${compact(avgDaily)}</strong></span>
        </div>
        ${highestSpendDay ? `
          <div class="cal-insight-pill highlight">
            <span class="cip-icon">🏆</span>
            <span>Peak spend: <strong>Day ${highestSpendDay.day} (−${compact(highestSpendDay.amt)})</strong>${highestSpendDay.topNote ? ` <small class="muted">(${esc(highestSpendDay.topNote)})</small>` : ''}</span>
          </div>
        ` : ''}
        <div class="cal-insight-pill">
          <span class="cip-icon">🏖️</span>
          <span>No-spend days: <strong>${zeroDays}</strong></span>
        </div>
        <div class="cal-legend">
          <span class="leg-item"><span class="leg-dot income"></span> Inflow</span>
          <span class="leg-item"><span class="leg-dot expense"></span> Outflow</span>
          <span class="leg-item"><span class="leg-dot today"></span> Today</span>
        </div>
      </div>
    </div>
  `;
}

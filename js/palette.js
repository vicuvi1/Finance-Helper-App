// Pro Command Palette (Ctrl+K / Cmd+K): keyboard-first spotlight for fast
// math, currency conversion, navigation and app actions.

import { isMoneyHidden, evalAmount, formatMoney as formatMoneyShown } from './money.js';

// What you type in the box (a sum, a conversion) is shown as is.
const formatMoney = (c, cur, o) => formatMoneyShown(c, cur, { ...o, reveal: true });
import { convert } from './fx.js';
import { sound } from './audio.js';

let paletteEl = null;
let selectedIndex = 0;
let currentItems = [];
let prevFocus = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function isPaletteOpen() {
  return !!(paletteEl && paletteEl.classList.contains('open'));
}

export function closePalette({ restoreFocus = true } = {}) {
  if (!paletteEl) return;
  paletteEl.classList.remove('open');
  currentItems = [];
  paletteEl.querySelector('#cmd-list').replaceChildren();
  const inp = paletteEl.querySelector('#cmd-input');
  if (inp) inp.value = '';
  paletteEl.remove();
  paletteEl = null;
  const back = prevFocus;
  prevFocus = null;
  if (restoreFocus && back && back.isConnected && typeof back.focus === 'function') back.focus();
}

export function openPalette(ctx) {
  if (document.body.classList.contains('locked') || ctx.state._sealed) return;
  if (paletteEl) closePalette({ restoreFocus: false });
  prevFocus = document.activeElement;
  initPalette(ctx);
  paletteEl.classList.add('open');
  selectedIndex = 0;
  const inp = paletteEl.querySelector('#cmd-input');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  sound.click(ctx.state);
  renderResults(ctx, '');
}

function getCommands(ctx) {
  return [
    { id: 'add', icon: '➕', title: 'New record', shortcut: 'N', desc: 'Log an expense, income, or transfer', run: () => ctx.openNew() },
    { id: 'calc', icon: '🧮', title: 'Calculator', shortcut: '=', desc: 'Open floating desktop calculator', run: () => ctx.openCalc() },
    { id: 'home', icon: '🏠', title: 'Home', shortcut: '1', desc: 'Main dashboard and Safe-to-Spend', run: () => ctx.go('home') },
    { id: 'accounts', icon: '💳', title: 'Accounts & Net Worth', shortcut: '3', desc: 'Cards, cash, balances and crypto', run: () => ctx.go('accounts') },
    { id: 'goals', icon: '🎯', title: 'Goals', shortcut: '4', desc: 'Savings targets and progress', run: () => ctx.go('goals') },
    { id: 'log', icon: '📋', title: 'Log', shortcut: '2', desc: 'All transactions, spreadsheet & table', run: () => ctx.go('log') },
    { id: 'tocheck', icon: '✅', title: 'To check', desc: 'Phone and bot records, statement rows, duplicates, balances', run: () => ctx.go('tocheck') },
    { id: 'plan', icon: '✨', title: 'Plan & Subscriptions', shortcut: '5', desc: 'Subscriptions, AI tools, What-If simulator, and bills', run: () => ctx.go('plan') },
    { id: 'people', icon: '👥', title: 'People & Loans', shortcut: '6', desc: 'Track loans, debts, IOUs & contacts', run: () => ctx.go('people') },
    { id: 'clients', icon: '💼', title: 'Clients & Invoices', desc: 'Client tracking, hours, and invoicing', run: () => ctx.go('clients') },
    { id: 'reports', icon: '📊', title: 'Reports & Year in Review', shortcut: '7', desc: 'Spending breakdown and tax summary', run: () => ctx.go('reports') },
    { id: 'sankey', icon: '🌊', title: 'Cash Flow Flowchart (Sankey)', desc: 'Visual distribution of income into jars and spending', run: () => ctx.go('reports') },
    ...(ctx.openMeeting ? [{ id: 'meeting', icon: '🗓', title: '5-minute money meeting', desc: 'What to check, what to decide and what is next, one step at a time', run: () => ctx.openMeeting() }] : []),
    ...(ctx.askCoach ? [{ id: 'coach', icon: '✦', title: 'Ask the coach', desc: 'Type a question here, or open the AI coach next to this page', run: () => ctx.askCoach('') }] : []),
    { id: 'settings', icon: '⚙️', title: 'Settings', shortcut: '0', desc: 'Themes, sync, backups, and bot settings', run: () => ctx.go('settings') },
    ...(ctx.openSetupGuide ? [{ id: 'setup-guide', icon: '🧭', title: 'Setup guide', desc: 'Step-by-step checklist for accounts, plan, sync and capture', run: () => ctx.openSetupGuide() }] : []),
    { id: 'export-xlsx', icon: '📥', title: 'Export to Excel', desc: 'Download current data as .xlsx workbook', run: () => ctx.exportExcel() },
    ...(ctx.openPdfReport ? [{ id: 'pdf-report', icon: '📄', title: 'Printable PDF financial statement', desc: 'Preview and print monthly or annual statement with Balance Sheet & FX', run: () => ctx.openPdfReport() }] : []),
    { id: 'export-json', icon: '💾', title: 'Backup JSON', desc: 'Download full encrypted device backup', run: () => ctx.backupJSON() },
    { id: 'lock', icon: '🔒', title: 'Lock application', shortcut: 'L', desc: 'Secure the app with your PIN', run: () => ctx.lock() },
  ];
}

// Search locally. Don't expose names or records when amounts are hidden.
export function searchRecords(state, query) {
  const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const q = fold(query.trim());
  if (q.length < 2 || isMoneyHidden() || state._sealed) return [];
  const out = [];
  const group = (kind, icon, list, title, desc) => {
    let count = 0;
    for (const item of list || []) {
      if (item.archived || !fold(title(item) + ' ' + desc(item)).includes(q)) continue;
      out.push({ kind, icon, id: item.id, title: title(item), desc: desc(item) });
      if (++count === 4) break;
    }
  };
  const value = t => formatMoneyShown(t.amount, t.currency || state.settings.currency);
  group('account', '◉', state.settings.accounts, a => a.name, a => 'Account · ' + (a.currency || state.settings.currency));
  group('goal', '◎', state.goals, g => g.name, () => 'Savings goal');
  group('rule', '↻', state.recurring, r => r.note || 'Recurring payment', r => 'Recurring · ' + value(r));
  const cats = new Map(state.settings.categories.map(c => [c.id, c.name]));
  group('record', '↗', [...state.tx].sort((a, b) => b.date.localeCompare(a.date)),
    t => t.note || cats.get(t.category) || t.type, t => [t.date, cats.get(t.category), value(t)].filter(Boolean).join(' · '));
  return out;
}

function evaluateInput(query, ctx) {
  const q = query.trim();
  const items = [];
  const cur = ctx.state.settings?.currency || 'MDL';

  // 1. Math Evaluator (e.g., "120+45*2")
  if (/^[\d\s.,+\-*/()]+$/.test(q) && /[\d]/.test(q) && /[+\-*/]/.test(q)) {
    try {
      const val = evalAmount(q);
      if (val && val > 0) {
        items.push({
          id: 'math',
          icon: '🧮',
          title: `= ${formatMoney(val, cur)}`,
          desc: 'Press Enter to log this amount as a new record',
          run: () => ctx.openNew({ amount: val }),
        });
      }
    } catch { /* ignore math eval errors */ }
  }

  // 2. Currency Converter (e.g. "100 usd", "50 eur")
  const fxMatch = q.match(/^(\d+(?:[.,]\d+)?)\s*([a-zA-Z]{3})$/i);
  if (fxMatch && ctx.state.rates) {
    const rawAmt = Math.round(Number(fxMatch[1].replace(',', '.')) * 100);
    const fromCur = fxMatch[2].toUpperCase();
    if (fromCur !== cur) {
      const converted = convert(rawAmt, fromCur, cur, ctx.state.rates);
      if (converted && converted > 0) {
        items.push({
          id: 'fx',
          icon: '💵',
          title: `≈ ${formatMoney(converted, cur)}`,
          desc: `${fxMatch[1]} ${fromCur} at today's rate (Press Enter to log)`,
          run: () => ctx.openNew({ amount: converted }),
        });
      }
    }
  }

  // 3. A question: ask the coach (⌘K, type, Enter), from any page.
  if (ctx.askCoach && q.length >= 8 && (/\?$/.test(q) || q.split(/\s+/).length >= 3)) {
    items.push({ id: 'ask-coach', icon: '✦', title: `Ask the coach: ${q.length > 60 ? `${q.slice(0, 58)}…` : q}`, desc: 'The answer opens next to this page', run: () => ctx.askCoach(q) });
  }

  // 4. Command Matches
  const allCmds = getCommands(ctx);
  if(q && ctx.settings){
    for(const [id,title] of Object.entries({general:'Appearance, themes and keyboard shortcuts',spending:'Spending limits and salary',saving:'Saving and goals',data:'Backups and import',health:'Sync and devices',security:'PIN and encryption',about:'About and updates',coach:'AI coach providers',categories:'Categories and rules',connect:'Telegram and Binance',extras:'Extras',sources:'Income sources',buddy:'Bit, your buddy'})){
      allCmds.push({id:'settings-'+id,icon:'⚙',title,desc:'Settings',run:()=>ctx.settings(id)});
    }
    for(const [id,title] of Object.entries({explore:'Spending explorer',charts:'Charts and money flow',details:'Detailed reports'})){
      allCmds.push({id:'reports-'+id,icon:'↗',title,desc:'Reports',run:()=>ctx.report(id)});
    }
    for(const s of ctx.destinations) if(!allCmds.some(c=>c.id===s.id))
      allCmds.push({id:s.id,icon:'↗',title:s.name,desc:s.area,run:()=>ctx.go(s.id)});
  }
  const matched = q
    ? allCmds.filter((c) => c.title.toLowerCase().includes(q.toLowerCase()) || c.desc.toLowerCase().includes(q.toLowerCase()))
    : allCmds;

  const found = searchRecords(ctx.state, q).map(item => ({
    ...item, run: () => ctx.inspect(item.kind, item.id),
  }));
  return [...items.filter(i => i.id !== 'ask-coach'), ...found, ...matched, ...items.filter(i => i.id === 'ask-coach')];
}

function renderResults(ctx, query) {
  currentItems = evaluateInput(query, ctx);
  if (selectedIndex >= currentItems.length) selectedIndex = Math.max(0, currentItems.length - 1);
  const listEl = paletteEl.querySelector('#cmd-list');
  if (!listEl) return;

  if (!currentItems.length) {
    listEl.innerHTML = '<div class="cmd-empty muted small">No commands or calculations found.</div>';
    return;
  }

  listEl.innerHTML = currentItems.map((item, idx) => `
    <div class="cmd-item ${idx === selectedIndex ? 'selected' : ''}" data-idx="${idx}">
      <span class="cmd-icon">${item.icon}</span>
      <div class="cmd-text">
        <div class="cmd-title">${esc(item.title)}</div>
        <div class="cmd-desc muted small">${esc(item.desc)}</div>
      </div>
      ${item.shortcut ? `<span class="cmd-kbd">${esc(item.shortcut)}</span>` : ''}
    </div>
  `).join('');
  listEl.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
}

function initPalette(ctx) {
  paletteEl = document.createElement('div');
  paletteEl.id = 'command-palette';
  paletteEl.className = 'cmd-palette-backdrop';
  paletteEl.innerHTML = `
    <div class="cmd-palette-dialog" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="cmd-palette-search">
        <span class="cmd-search-icon">⚡</span>
        <input id="cmd-input" type="text" autocomplete="off" spellcheck="false" placeholder="Search records, accounts, goals, bills or commands…" />
        <span class="cmd-kbd-esc">ESC</span>
      </div>
      <div id="cmd-list" class="cmd-palette-list"></div>
    </div>
  `;

  document.body.appendChild(paletteEl);

  // Backdrop click to close
  paletteEl.addEventListener('click', (e) => {
    if (e.target === paletteEl) closePalette();
  });

  const inp = paletteEl.querySelector('#cmd-input');

  inp.addEventListener('input', (e) => {
    selectedIndex = 0;
    renderResults(ctx, e.target.value);
  });

  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (currentItems.length) {
        selectedIndex = (selectedIndex + 1) % currentItems.length;
        renderResults(ctx, inp.value);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentItems.length) {
        selectedIndex = (selectedIndex - 1 + currentItems.length) % currentItems.length;
        renderResults(ctx, inp.value);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = currentItems[selectedIndex];
      if (item && item.run) {
        sound.click(ctx.state);
        closePalette({ restoreFocus: false });
        item.run();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePalette();
    }
  });

  // Click on list item
  paletteEl.querySelector('#cmd-list').addEventListener('click', (e) => {
    const row = e.target.closest('.cmd-item');
    if (!row) return;
    const idx = Number(row.dataset.idx);
    const item = currentItems[idx];
    if (item && item.run) {
      sound.click(ctx.state);
      closePalette({ restoreFocus: false });
      item.run();
    }
  });
}

// Reports → "Ask an AI about your money": copy one long text with all your money data, built fresh
// every time (so it always has today's records), and paste it into any AI chat. Nothing is sent
// anywhere by the app. The text itself: js/aiprompt.js.

import { ctx, esc } from '../ctx.js';
import { buildPrompt } from '../aiprompt.js';
import { todayISO } from '../dates.js';
import { isHidden } from '../privacy.js';

const KINDS = [
  { id: 'none', label: 'Summary', hint: 'every month, categories, what you buy most, this month day by day' },
  { id: 'year', label: '+ last 12 months', hint: 'the summary plus each record of the last 12 months' },
  { id: 'all', label: '+ all records', hint: 'the summary plus every record since the start' },
];
let kind = 'none';
try { kind = localStorage.getItem('fh-ai-kind') || 'none'; } catch { /* private window */ }
let shown = false;

const build = () => buildPrompt(ctx.state, todayISO(), { records: kind });
const size = (chars) => (chars < 1000 ? `${chars} characters` : `about ${Math.round(chars / 1000).toLocaleString('en')} 000 characters`);

export function card() {
  if (ctx.state._sealed) return '';
  const p = build();
  const big = p.chars > 150000;
  // Amounts hidden (the eye): the text is all amounts, so it stays closed until they are shown.
  const open = shown && !isHidden();
  return `<section class="card ai-card" data-testid="ai-prompt">
    <h2 style="margin:0 0 4px">Ask an AI about your money</h2>
    <p class="muted" style="margin:0 0 12px">One text with all your numbers, made fresh from your records each time. Copy it, paste it into ChatGPT, Claude or Gemini, and ask anything. The app sends nothing: it only leaves when you paste it.</p>
    <div class="seg ai-kinds" role="radiogroup" aria-label="What to include">${KINDS.map((k) => `<button type="button" class="${kind === k.id ? 'active' : ''}" role="radio" aria-checked="${kind === k.id}" data-act="ai-kind" data-kind="${k.id}" title="${esc(k.hint)}">${esc(k.label)}</button>`).join('')}</div>
    <p class="muted small ai-size" style="margin:8px 0 12px">${p.months} months${p.records ? ` · ${p.records} records` : ''} · ${size(p.chars)}${big ? ' · long: if the AI says it is too long, use Summary' : ''}</p>
    <div class="ai-actions">
      <button type="button" class="btn primary" data-act="ai-copy" data-testid="ai-copy">Copy the text</button>
      ${ctx.DEMO ? '' : '<button type="button" class="btn" data-act="ai-save">Save as a file</button>'}
      <button type="button" class="btn ghost" data-act="ai-show" aria-expanded="${open}">${open ? 'Hide the text' : 'See the text'}</button>
    </div>
    ${open ? `<textarea class="ai-text" readonly rows="14" aria-label="The text for the AI" data-testid="ai-text">${esc(p.text)}</textarea>` : ''}
  </section>`;
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    ctx.toast('Copied. Paste it into your AI chat.');
  } catch {
    // Clipboard blocked: show the text, selected, to copy by hand.
    if (isHidden()) { ctx.toast('Copying is blocked here. Show amounts (the eye), then press See the text.'); return; }
    shown = true;
    ctx.render();
    const ta = document.querySelector('.ai-text');
    ta?.focus();
    ta?.select();
    ctx.toast('Press Ctrl+C (⌘C on Mac) to copy the selected text.');
  }
}

export function onClick(act, el) {
  if (act === 'ai-kind') {
    kind = el.dataset.kind;
    try { localStorage.setItem('fh-ai-kind', kind); } catch { /* fine */ }
    ctx.render();
    return true;
  }
  if (act === 'ai-copy') { copy(build().text); return true; }
  if (act === 'ai-save') {
    if (ctx.download(`money-for-ai-${todayISO()}.txt`, build().text, 'text/plain')) ctx.toast('Saved as a text file');
    return true;
  }
  if (act === 'ai-show') {
    if (isHidden()) { shown = false; ctx.toast('Amounts are hidden. Show them first (the eye, or Space).'); return true; }
    shown = !shown; ctx.render(); return true;
  }
  return false;
}

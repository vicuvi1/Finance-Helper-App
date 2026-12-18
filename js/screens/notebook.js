// Reports → Notebook (#notebook): coach answers and cards you kept (📒 under an answer or a
// compare table). Cards are kept as their spec (what to show, never the numbers), so they are
// drawn again from today's records each time: the "month" card shows this month, the compare
// table today's forecast. The coach's words stay as they were, with the day they were written.
// This device's own (meta.notebook), like the cards pinned to Home. Read only, except Remove.

import { ctx, esc } from '../ctx.js';
import * as Coach from './coach.js';
import * as L from '../coachlinks.js';
import { notebookTarget } from '../coachsync.js';

const day = (at) => { try { return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };

function entryHTML(e) {
  const cards = (e.cards || []).map((c, k) => Coach.cardHTML(c, `nb:${e.id}:${k}`, { notebook: true })).join('');
  return `<article class="card nb-entry" data-testid="nb-entry" data-nb="${esc(e.id)}">
    <header class="nb-h"><span class="nb-ic" aria-hidden="true">✦</span><span class="nb-t"><b>${esc(e.title)}</b><small>Kept ${esc(day(e.at))}${e.text ? ' · the coach\'s words as written then' : ''}${cards ? ' · cards with today\'s numbers' : ''}</small></span>
      <button type="button" class="btn sm" data-act="nb-ask" data-id="${esc(e.id)}" title="Ask the coach whether it still holds">Ask again</button>
      <button type="button" class="icon-btn" data-act="nb-del" data-id="${esc(e.id)}" aria-label="Remove from the notebook" title="Remove">✕</button></header>
    ${e.text ? `<div class="nb-text coach-msg coach">${Coach.mdLite(e.text)}</div>` : ''}
    ${cards ? `<div class="coach-cards nb-cards">${cards}</div>` : ''}
  </article>`;
}

export function view() {
  const { state } = ctx;
  const list = state._sealed ? [] : L.notebook(notebookTarget(state));
  const body = list.length
    ? list.map(entryHTML).join('')
    : `<section class="card nb-empty" data-testid="nb-empty"><h2>Nothing kept yet</h2>
        <p class="muted">Tap 📒 under a coach answer or a compare table to keep it here. Cards stay live: they are drawn again from your records every time you open this page.</p>
        <button type="button" class="btn primary" data-go="coach">Open the coach</button></section>`;
  return `<header class="top"><div><h1>Money notebook</h1><div class="sub">Answers and cards you kept from the coach · synced across devices</div></div></header>
    <div class="nb-list">${body}</div>`;
}

export function onClick(act, el) {
  const bag = notebookTarget(ctx.state);
  if (act === 'nb-del') {
    const gone = L.removeFromNotebook(bag, el.dataset.id);
    if (!gone) return true;
    ctx.commit?.({ quiet: true });
    ctx.render();
    ctx.toast('Removed from the notebook', 'Undo', () => { L.restoreToNotebook(bag, gone.entry, gone.index); ctx.commit?.({ quiet: true }); ctx.render(); });
    return true;
  }
  if (act === 'nb-ask') {
    const e = L.notebook(bag).find((x) => x.id === el.dataset.id);
    if (!e) return true;
    Coach.askHere(`I kept this in my notebook on ${day(e.at)}: "${e.title}". ${e.text ? `You said then:\n${e.text.slice(0, 1200)}\n\n` : ''}Does it still hold with today's numbers? What changed? Under 120 words. End with suggest_replies.`, `Still true? ${e.title}`.slice(0, 60));
    return true;
  }
  return false;
}

export default { view, onClick };

// The 5-minute money meeting: one step at a time in a sheet. The steps are js/meeting.js (pure, tested).
import { ctx, esc } from '../ctx.js';
import { meetingSteps, markMeeting } from '../meeting.js';
import { todayISO } from '../dates.js';

export function open() {
  if (ctx.state._sealed) { ctx.toast('Unlock your data first.'); return; }
  const today = todayISO();
  const steps = meetingSteps(ctx.state, today);
  let i = 0;
  const done = () => { markMeeting(ctx.state, today); ctx.persist({ quiet: true }); };
  const body = () => {
    const s = steps[i];
    return `<div class="mt-dots" aria-hidden="true">${steps.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'past' : ''}"></i>`).join('')}</div>
      <p class="mt-kicker" data-testid="mt-kicker">${esc(s.kicker)}</p>
      <h2 class="mt-title" data-testid="mt-title">${esc(s.title)}</h2>
      <ul class="mt-lines">${s.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      <div class="btns mt-btns">
        ${i > 0 ? '<button type="button" class="btn" data-mt="back">Back</button>' : ''}
        ${s.go ? `<button type="button" class="btn" data-mt="go" data-testid="mt-go">${esc(s.go.label)}</button>` : ''}
        <button type="button" class="btn primary" data-mt="next" data-testid="mt-next">${i === steps.length - 1 ? 'Finish' : 'Next'}</button>
      </div>
      <p class="muted small mt-hint">Enter = next · about a minute a step</p>`;
  };
  ctx.openSheet(`<div class="mt" data-testid="meeting"><div id="mt-body">${body()}</div></div>`, (sheet) => {
    const paint = () => { sheet.querySelector('#mt-body').innerHTML = body(); sheet.querySelector('[data-mt="next"]')?.focus(); };
    const next = () => { if (i === steps.length - 1) { done(); ctx.closeSheet(); ctx.toast('Meeting done. See you next week.'); } else { i++; paint(); } };
    sheet.addEventListener('click', (e) => {
      const a = e.target.closest('[data-mt]')?.dataset.mt;
      if (a === 'next') next();
      else if (a === 'back') { i = Math.max(0, i - 1); paint(); }
      else if (a === 'go') { const tab = steps[i].go.tab; if (i === steps.length - 1) done(); ctx.closeSheet(); if (location.hash === `#${tab}`) ctx.render(); else location.hash = `#${tab}`; }
    });
    sheet.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') next(); else if (e.key === 'ArrowLeft' && i > 0) { i--; paint(); } });
    sheet.querySelector('[data-mt="next"]')?.focus();
  });
}

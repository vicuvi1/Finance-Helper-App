// Guided Setup Wizard bottom sheet + compact Control center / Settings banner.
// Uses pure checklist logic from js/setupguide.js.

import { ctx, esc } from '../ctx.js';
import { todayISO } from '../dates.js';
import { setupChecklist } from '../setupguide.js';
import { cloudEngine } from '../standalone.js';

function envOpts() {
  const cl = cloudEngine?.();
  return {
    cloudSignedIn: !!cl?.config?.signedIn,
    botLinked: !!ctx.state?.settings?.tgChatId,
    coachOn: !!ctx.state?.meta?.ai?.on,
  };
}

/** Compact banner shown on Control center when setup steps remain. */
export function setupBannerHTML(state) {
  const c = setupChecklist(state, todayISO(), envOpts());
  if (!c.total || c.allDone) return '';
  return `<section class="card sg-banner" data-testid="setup-banner">
    <div class="sg-head">
      <div><b>Finish setting up Finance Helper</b>
      <p class="muted small" style="margin:3px 0 0">${c.done} of ${c.total} complete (${c.pct}%)${c.next ? ` · Next: ${esc(c.next.title)}` : ''}</p></div>
      <button type="button" class="btn primary sm" data-act="setup-guide" data-testid="setup-guide-open">Launch setup guide</button>
    </div>
    <div class="sg-progress" aria-hidden="true"><i style="width:${c.pct}%"></i></div>
  </section>`;
}

/** Opens the step-by-step Setup Guide bottom sheet. */
export function openSetupWizard() {
  const { state } = ctx;
  if (!state || state._sealed) return;
  const c = setupChecklist(state, todayISO(), envOpts());
  const rows = c.steps.map((st, idx) => `
    <div class="sg-step${st.done ? ' done' : st.id === c.next?.id ? ' next' : ''}" data-testid="sg-step-${st.id}">
      <span class="sg-num" aria-hidden="true">${st.done ? '✓' : idx + 1}</span>
      <div class="sg-body">
        <b>${st.icon} ${esc(st.title)}</b>
        <p class="muted small">${esc(st.why)}</p>
      </div>
      <button type="button" class="btn sm${!st.done && st.id === c.next?.id ? ' primary' : ''}" data-sg-tab="${esc(st.go.tab)}" data-sg-sec="${esc(st.go.sec || '')}">${st.done ? 'Review' : esc(st.action)}</button>
    </div>`).join('');

  ctx.openSheet(`<h3>Setup guide <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
    <p class="muted small" style="margin-top:0">${c.allDone ? 'Every core piece of Finance Helper is configured. You can jump straight to any area below.' : `${c.done} of ${c.total} milestones done (${c.pct}%). Pick any step below to finish in minutes.`}</p>
    <div class="sg-progress" style="margin-bottom:14px" aria-hidden="true"><i style="width:${c.pct}%"></i></div>
    <div class="sg-list">${rows}</div>
    <div class="btns" style="margin-top:14px"><button type="button" class="btn primary" data-close>Done</button></div>`, (sheet) => {
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sg-tab]');
      if (!b) return;
      const tab = b.dataset.sgTab;
      const sec = b.dataset.sgSec;
      ctx.closeSheet();
      if (tab === 'settings' && sec) ctx.ui.settingsTab = sec;
      const h = `#${tab}`;
      if (location.hash === h) ctx.render();
      else location.hash = h;
    });
  });
}

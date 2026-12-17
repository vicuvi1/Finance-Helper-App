// "What you use" (Settings → General; numbers: js/usage.js): which screens you opened in the
// last 30 days and which you never do. Counted on this device only: it is kept in `meta`,
// which is not synced and not shown to the bot or the AI coach.

import { ctx, esc } from '../ctx.js';
import { todayISO, dayLabel } from '../dates.js';
import { noteOpen, usageReport, setCounting, ENOUGH, WINDOW } from '../usage.js';

/** Called by the app when you move to another screen. */
export function note(tab) {
  const { state } = ctx;
  if (!state || state._sealed || !state.meta) return false;
  const next = noteOpen(state.meta.usage, tab, todayISO());
  if (next === state.meta.usage) return false;
  state.meta.usage = next;
  return true;
}

/** screens: [{ id, name, area }] in menu order. */
export function settingsCard(screens) {
  const today = todayISO();
  const r = usageReport(ctx.state.meta?.usage, today, screens);
  const used = r.rows.filter((x) => x.opens > 0);
  const row = (x) => `<a class="use-row" href="#${esc(x.id)}"><span class="use-n"><b>${esc(x.name)}</b>${x.area ? `<small>${esc(x.area)}</small>` : ''}</span><span class="use-bar"><i style="width:${Math.max(3, x.share * 100).toFixed(1)}%"></i></span><span class="use-c">${x.opens} time${x.opens === 1 ? '' : 's'} · ${x.days} day${x.days === 1 ? '' : 's'}</span></a>`;
  const since = r.since ? dayLabel(r.since).replace(/^\w+, /, '') : '';
  return `<section class="card use-card" data-testid="usage-card">
    <h2>What you use <button type="button" class="btn sm right" role="switch" aria-checked="${r.on}" data-act="usage-toggle" data-testid="usage-toggle">${r.on ? 'Counting: on' : 'Counting: off'}</button></h2>
    <p class="muted small" style="margin-top:0">How often you open each screen, so you can see what earns its place. Counted on this device only: it is never synced, sent or shown to the bot or the AI coach.</p>
    ${!r.tracked ? '<p class="muted">Nothing counted yet. Move around the app and come back.</p>' : `
    <p class="use-sum"><b>${r.total} screen opens</b> in the last ${Math.min(WINDOW, r.tracked)} day${Math.min(WINDOW, r.tracked) === 1 ? '' : 's'}${since ? ` · counting since ${esc(since)}` : ''}</p>
    ${used.length ? `<div class="use-list">${used.map(row).join('')}</div>` : ''}
    ${r.enough
    ? (r.unused.length ? `<h3 class="use-h">Not opened in the last ${WINDOW} days</h3><div class="use-unused" data-testid="usage-unused">${r.unused.map((x) => `<a class="chip" href="#${esc(x.id)}">${esc(x.name)}</a>`).join('')}</div>
        <p class="muted small">These may be worth hiding or dropping. Nothing is removed by itself.</p>` : `<p class="muted small">You opened every screen in the last ${WINDOW} days.</p>`)
    : `<p class="muted small">After ${ENOUGH} days of counting (${ENOUGH - r.tracked} to go) this also lists the screens you never open.</p>`}
    <div class="btns" style="margin-top:10px"><button type="button" class="btn sm" data-act="usage-reset" data-testid="usage-reset">Start counting again from today</button></div>`}
  </section>`;
}

export function onClick(act) {
  if (act !== 'usage-toggle' && act !== 'usage-reset') return false;
  const { state } = ctx;
  const today = todayISO();
  if (act === 'usage-reset') state.meta.usage = { since: today, tabs: {}, ...(state.meta.usage?.off ? { off: true } : {}) };
  else state.meta.usage = setCounting(state.meta.usage, Boolean(state.meta.usage?.off), today);
  ctx.commit({ quiet: true });
  ctx.toast(act === 'usage-reset' ? 'Counting again from today' : state.meta.usage.off ? 'Counting is off' : 'Counting is on');
  return true;
}

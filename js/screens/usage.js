// "What you use" (Settings → General; numbers: js/usage.js): which screens you opened in the
// last 30 days and which you never do. Counted on this device only, in its own storage
// (localStorage `finance-helper.usage`): not synced, not shown to the bot or the AI coach.

import { ctx, esc } from '../ctx.js';
import { todayISO, dayLabel } from '../dates.js';
import { noteOpen, usageReport, setCounting, ENOUGH, WINDOW } from '../usage.js';

// Kept apart from your money data, in this device's own storage (like the Log's view):
// counting a screen never saves, syncs or touches your records.
export const USAGE_KEY = 'finance-helper.usage';
const box = () => { try { return globalThis.localStorage || null; } catch { return null; } };
function read() { try { return JSON.parse(box()?.getItem(USAGE_KEY) || 'null'); } catch { return null; } }
function write(u) { try { box()?.setItem(USAGE_KEY, JSON.stringify(u)); } catch { /* storage full or blocked: counting is optional */ } }

/** Called by the app when you move to another screen. */
export function note(tab) {
  const old = read();
  const next = noteOpen(old, tab, todayISO());
  if (next !== old) write(next);
}

/** Erase everything / reset this device: the counter goes too. */
export function forget() { try { box()?.removeItem(USAGE_KEY); } catch { /* nothing kept */ } }

/** screens: [{ id, name, area }] in menu order. */
export function settingsCard(screens) {
  const today = todayISO();
  const r = usageReport(read(), today, screens);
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
  const today = todayISO();
  const old = read();
  const next = act === 'usage-reset' ? { since: today, tabs: {}, ...(old?.off ? { off: true } : {}) } : setCounting(old, Boolean(old?.off), today);
  write(next);
  ctx.render();
  ctx.toast(act === 'usage-reset' ? 'Counting again from today' : next.off ? 'Counting is off' : 'Counting is on');
  return true;
}

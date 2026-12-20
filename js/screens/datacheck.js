// "Data check" in Settings → Data & health (numbers: js/integrity.js): what in your data points
// at nothing or appears twice, each with its safe fix (a normal edit: Undo, sync), and the items
// the app couldn't read, kept aside on this device to download and look at.

import { ctx, esc } from '../ctx.js';
import { dataCheck, fixData, quarantineFile } from '../integrity.js';
import { todayISO } from '../dates.js';

export function card() {
  if (ctx.DEMO || ctx.state._sealed) return '';
  const list = dataCheck(ctx.state);
  const rows = list.map((x) => `<div class="dc-row" data-testid="dc-${esc(x.id)}">
      <div><b>${esc(x.title)}</b> <span class="dc-n">${x.count.toLocaleString()}</span><p class="muted small">${esc(x.text)}</p></div>
      <div class="dc-acts">${x.fix ? `<button type="button" class="btn sm primary" data-act="dc-fix" data-id="${esc(x.id)}" data-testid="dc-fix-${esc(x.id)}">${esc(x.fix)}</button>` : ''}
        ${x.id === 'quarantine' ? '<button type="button" class="btn sm" data-act="dc-q-get">Download them</button><button type="button" class="btn sm" data-act="dc-q-clear">Clear</button>' : ''}</div>
    </div>`).join('');
  return `<section class="card dh-card" data-testid="data-check"><h2>Data check</h2>
    ${list.length ? `<p class="muted small" style="margin-top:0">Links between your records that point at nothing, and records stored twice. Each fix is a normal change: Undo works, and it syncs.</p><div class="dc-list">${rows}</div>`
    : '<p class="dc-ok" data-testid="dc-ok">✅ Every record points at an account, category and person that exist, and nothing is stored twice.</p>'}
  </section>`;
}

export function onClick(act, el) {
  if (act === 'dc-fix') {
    const n = fixData(ctx.state, el.dataset.id);
    ctx.commit();
    ctx.toast(n ? `Fixed ${n}` : 'Nothing to fix', n ? 'Undo' : undefined, n ? () => ctx.undo() : undefined);
    return true;
  }
  if (act === 'dc-q-get') { ctx.download(`finance-helper-unreadable-${todayISO()}.json`, quarantineFile(ctx.state), 'application/json'); return true; }
  if (act === 'dc-q-clear') { delete ctx.state.meta.quarantine; ctx.commit({ quiet: true }); ctx.toast('Cleared'); return true; }
  return false;
}

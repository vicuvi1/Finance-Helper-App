// "Arrange this page" (numbers and rules: js/arrange.js): a sheet that lists a page's
// sections with ↑ ↓ and a switch each. Changes apply at once and stay on this device.
//   pageHTML(page, html)        the page in your order (screens call it on what they return)
//   footHTML(page)              the small "Arrange this page" button under a page
//   open(page, sections)        sections: [[id, name], …] in their usual order

import { ctx, esc } from '../ctx.js';
import { arrangeHTML, cleanLayout, moveSection, toggleSection, isUsual } from '../arrange.js';

const layouts = () => { const m = (ctx.state.meta ||= {}); return (m.pageLayout && typeof m.pageLayout === 'object' ? m.pageLayout : (m.pageLayout = {})); };
const stored = (page) => (ctx.state._sealed ? null : ctx.state.meta?.pageLayout?.[page] || null);

export function pageHTML(page,html,omit=[]) {
  const layout=stored(page);
  return arrangeHTML(html,omit.length?{...layout,hidden:[...(layout?.hidden || []),...omit]}:layout);
}
export const footHTML = (page) => `<div class="arrange-foot"><button type="button" class="btn sm" data-act="arrange-open" data-page="${esc(page)}" data-testid="arrange-open">Arrange this page</button><span class="muted small">Put the parts you read first on top and hide the rest. Kept on this device.</span></div>`;

export function open(page, sections) {
  const ids = sections.map(([id]) => id);
  const name = new Map(sections);
  const draw = (sheet) => {
    const l = cleanLayout(stored(page), ids);
    sheet.innerHTML = `<h3>Arrange this page <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
      <p class="muted small" style="margin-top:0">The page changes behind this as you go.</p>
      <div class="arr-list">${l.order.map((id, i) => {
    const on = !l.hidden.includes(id);
    return `<div class="arr-row${on ? '' : ' off'}" data-testid="arr-row" data-id="${esc(id)}">
          <button type="button" class="lev-sw" role="switch" aria-checked="${on}" data-arr="toggle" data-id="${esc(id)}" aria-label="${esc(name.get(id))}: ${on ? 'shown, tap to hide' : 'hidden, tap to show'}"><i></i></button>
          <b>${esc(name.get(id))}</b>
          <button type="button" class="icon-btn" data-arr="up" data-id="${esc(id)}" aria-label="Move ${esc(name.get(id))} up"${i ? '' : ' disabled'}>↑</button>
          <button type="button" class="icon-btn" data-arr="down" data-id="${esc(id)}" aria-label="Move ${esc(name.get(id))} down"${i < l.order.length - 1 ? '' : ' disabled'}>↓</button>
        </div>`;
  }).join('')}</div>
      <div class="btns" style="margin-top:12px">${isUsual(stored(page), ids) ? '' : '<button type="button" class="btn" data-arr="reset" data-testid="arr-reset">Back to the usual order</button>'}<button type="button" class="btn primary" data-close>Done</button></div>`;
  };
  ctx.openSheet('', (sheet) => {
    draw(sheet);
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('[data-arr]');
      if (!b) return;
      const all = layouts();
      if (b.dataset.arr === 'reset') delete all[page];
      else if (b.dataset.arr === 'toggle') all[page] = toggleSection(all[page], ids, b.dataset.id);
      else all[page] = moveSection(all[page], ids, b.dataset.id, b.dataset.arr === 'up' ? -1 : 1);
      ctx.commit({ quiet: true });
      draw(sheet);
    });
  });
}

// Interactive chart tools (full-screen expand, Save SVG, accessible data tables,
// width-fitting resize observer) extracted from js/app.js.
import { ctx } from '../ctx.js';
import { chartDetails, bindSankeyHover, noteChartWidth } from '../charts.js';

export const GRAPH_SELECTOR = [
  'svg.chart', 'svg[role="img"]', 'svg.spark', 'svg.g-ring', '.wr-canvas',
  '.waterfall', '.heat-year', '.trend-cards', '.hb-grid', '.rep-share-bar', '.rm-bar', '.rise-line meter',
  '.coach-bars', '.coach-split', '.coach-ring', '.jr-bars', '.lv-split', '.lv-sbars', '.src-bars',
  '.pr-bars', '.rc-bars2', '.rc-ring', '.rx-bars', '.sh-bars', '.yl-bars', '.ys-bars',
  '.ah-bar', '.ly-bar', '.sc-ly-bar', '.ef-bar', '.plan-flow', '.ph-bar', '.pp-flow', '.cl-share-bar',
  '.coach-goals', '.sub-dist-bar', '.jr-cat-bar', '.jr-driver-bar', '.lv-fy-bar', '.use-bar', '.dn-bar', '.mm-bar', '.cal-container', '.mc-grid', '.pc-grid', '.ex-plot',
].join(',');

let bound = false;
let fitBusy = false;
let fitTimer = null;

export function chartTools(root, { app, download }) {
  const target = root || app;
  if (!target) return;
  bindSankeyHover(target);
  for (const chart of target.querySelectorAll('svg.chart')) chartDetails(chart, ctx.money);
  const groups = new Map();
  for (const graph of target.querySelectorAll(GRAPH_SELECTOR)) {
    const host = graph.closest('.plan-fc,.coach-card,.goal-card,.card,.ph-panel,.sheet,section') || graph.closest('div');
    // The phone Home's pictures already fill the screen: no buttons over them.
    if (!host || host === app || host.matches('.ph-panel') || host.closest('button,a') || host.querySelector(':scope > .plot-tools, :scope > .sh-week .plot-tools')) continue;
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push(graph);
  }
  let found = false;
  let index = 0;
  for (const [host, graphs] of groups) {
    const svg = graphs.find((g) => g.matches('svg.line-chart')) || graphs.find((g) => g.matches('svg.chart'));
    const position = index++;
    const key = [ctx.ui.tab, host.dataset.testid || '', position, svg?.dataset.fit || ''].join('|');
    const persistent = target === app && !host.closest('.sheet,.coach-card,.ph-panel');
    const expanded = persistent && ctx.ui.expandedPlot === key;
    host.classList.toggle('plot-wide', expanded);
    found ||= expanded;
    const bar = document.createElement('div');
    bar.className = 'plot-tools';
    bar.innerHTML = `<button class="chip" type="button">${expanded ? 'Exit full screen' : 'Full screen'}</button><button class="chip" type="button">Save SVG</button>`;
    const toggle = bar.firstChild;
    const title = host.querySelector('h2,h3')?.firstChild?.textContent?.trim() || graphs[0].getAttribute('aria-label');
    if (title) toggle.title = title;
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.onclick = (e) => {
      e.stopPropagation();
      const open = !host.classList.contains('plot-wide');
      if (persistent) {
        ctx.ui.expandedPlot = open ? key : null;
        ctx.render();
        const button = app.querySelectorAll('.plot-tools > button:first-child')[position];
        if (button) {
          button.focus({ preventScroll: true });
          if (!open) button.scrollIntoView({ block: 'nearest' });
        }
      } else {
        host.classList.toggle('plot-wide', open);
        if (open) graphs[0].scrollIntoView({ block: 'center' });
        toggle.textContent = open ? 'Exit full screen' : 'Full screen';
        toggle.setAttribute('aria-expanded', String(open));
      }
    };
    if (!svg) bar.lastChild.remove();
    else {
      bar.lastChild.onclick = () => {
        const copy = svg.cloneNode(true);
        const nodes = svg.querySelectorAll('*');
        copy.querySelectorAll('*').forEach((el, i) => {
          const style = getComputedStyle(nodes[i]);
          for (const prop of ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'opacity', 'fill-opacity', 'stroke-opacity', 'font-size', 'font-family', 'font-weight', 'visibility', 'stop-color', 'stop-opacity']) {
            el.style.setProperty(prop, style.getPropertyValue(prop));
          }
        });
        copy.querySelectorAll('.chart-point,.line-selection,title').forEach((el) => el.remove());
        copy.style.background = getComputedStyle(document.body).getPropertyValue('--surface');
        download('finance-chart.svg', new XMLSerializer().serializeToString(copy), 'image/svg+xml');
      };
    }
    const heading = host.querySelector(':scope > .sh-week > .sh-week-k');
    if (heading) heading.firstElementChild.after(bar);
    else host.prepend(bar);
  }
  if (target === app && !found) delete ctx.ui.expandedPlot;
}

export function fitCharts(app, { enter = false } = {}) {
  if (!app) return;
  if (fitBusy) { fitBusy = false; return; }
  let changed = false;
  for (const svg of app.querySelectorAll('svg[data-fit]')) {
    if (noteChartWidth(svg.dataset.fit, svg.getBoundingClientRect().width)) changed = true;
  }
  if (changed) { fitBusy = true; ctx.render({ enter }); }
}

export function initChartTools({ app, sheetRoot, download }) {
  if (bound || typeof document === 'undefined') return;
  bound = true;
  new MutationObserver((records) => {
    if (!records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1 && (n.matches(GRAPH_SELECTOR) || n.querySelector(GRAPH_SELECTOR))))) return;
    for (const chart of app.querySelectorAll('svg.chart:not([data-details])')) chartDetails(chart, ctx.money);
    for (const panel of document.querySelectorAll('.sheet,.coach-card')) chartTools(panel, { app, download });
  }).observe(document.body, { subtree: true, childList: true });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const root = sheetRoot?.firstElementChild ? sheetRoot : document;
    const close = root.querySelector('.plot-wide .plot-tools button');
    if (close) {
      e.stopImmediatePropagation();
      close.click();
    }
  }, true);
  window.addEventListener('resize', () => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => { if (app.querySelector('svg[data-fit]')) fitCharts(app); }, 200);
  });
}

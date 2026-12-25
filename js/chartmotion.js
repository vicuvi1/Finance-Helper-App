// How the charts move (the owner's pick, from docs/design/glass): bars grow from the
// bottom one after another, lines draw themselves from left to right and then their
// colour fades in, rings sweep round, level bars run out from the left.
//
// - When a screen opens every chart plays once; one further down the page waits and
//   plays when you scroll to it.
// - After a tap (another period, filter, tab) only the charts whose picture really
//   changed play again. Typing, sliders and ordinary redraws never replay anything,
//   and a redraw in the middle of a drawing carries on from where it was.
// - Off with "reduce motion" and with finance-helper.motion = 'off' (js/flow.js).
//
// It only reads what is already drawn: no chart has to know about it. While it waits
// for its turn a chart is held at its first frame, never changed for good.

import { flowOff } from './flow.js';

const OUT = 'cubic-bezier(.165,.84,.44,1)'; // fast start, soft landing
const DRAW = 'cubic-bezier(.45,.05,.4,1)'; // a line being drawn
export const LINE_MS = 1000;
const LINE_DELAY = 160;
const LONGEST = 3200; // everything has finished by then

// ---------- Pure parts (tests/chartmotion.test.js) ----------

/** When (0..1) a line drawn with DRAW has reached `p` (0..1) of its width: its dots appear then. */
export function timeAt(p) {
  if (!(p > 0)) return 0;
  if (p >= 1) return 1;
  const b = (s, a, c) => 3 * a * s * (1 - s) ** 2 + 3 * c * s * s * (1 - s) + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (b(m, 0.05, 1) < p) lo = m; else hi = m; }
  return b((lo + hi) / 2, 0.45, 0.4);
}

/** The heights in a path: the same picture at another width is the same chart. */
export function pathHeights(d) {
  return (String(d || '').match(/-?\d+(?:\.\d+)?/g) || []).filter((_, i) => i % 2).map((v) => Math.round(Number(v))).join(',');
}

/** What an inline style draws: 'x' a level bar, 'y' a column, '' not a bar (a dot in a legend, a colour). */
export function barAxis(style) {
  const s = String(style || '');
  const has = (re) => re.test(s);
  const height = has(/(?:^|;)\s*(?:height|--h)\s*:\s*[\d.]/);
  const width = has(/(?:^|;)\s*width\s*:/);
  if (height && !width) return 'y';
  if (has(/(?:^|;)\s*(?:width|--w)\s*:\s*[\d.]+%/) && !height) return 'x';
  return '';
}

/** The delay of the i-th of n bars, in ms: `step` apart, the whole row within `most`. */
export const stagger = (i, n, step, most = 900) => Math.round(i * Math.min(step, most / Math.max(1, n)));

// ---------- What moves ----------

const LINES = '.lc-line,.ch-extra,.ch-bad,.lc-band,.lc-stack,.ph-line,.ph-usual,.tc-line,.fx-line,.lp-line,.lp-keep,.gx-line polyline';
const AREAS = 'path[fill^="url("],.tc-area';
const SKIP = '.chart-point,.line-selection,.plot-tools,.rc-slide,.recap,.coach-bar-t,.sg-progress,[data-still]';
let clips = 0;

const num = (el, name) => Number(el.getAttribute(name));

// One movement: held at its first frame until play(delay).
function hold(el, frames, { duration, delay = 0, easing = OUT }) {
  const a = el.animate(frames, { duration, delay, easing, fill: 'backwards' });
  a.pause();
  a.currentTime = 0;
  a._delay = delay;
  return a;
}

// Every path of the svg shows through one window that opens from the left, so the solid
// part, the dashed forecast and the range are drawn as one line.
function wipe(svg, paths) {
  const box = svg.viewBox.baseVal;
  const NS = 'http://www.w3.org/2000/svg';
  const clip = document.createElementNS(NS, 'clipPath');
  const rect = document.createElementNS(NS, 'rect');
  clip.id = `cm-${++clips}`;
  const W = box.width + 24;
  for (const [k, v] of [['x', box.x - 12], ['y', box.y - 40], ['width', W], ['height', box.height + 80]]) rect.setAttribute(k, v);
  rect.dataset.wipe = '';
  clip.append(rect);
  svg.append(clip);
  const mine = paths.filter((p) => !p.hasAttribute('clip-path'));
  for (const p of mine) p.setAttribute('clip-path', `url(#${clip.id})`);
  const a = hold(rect, [{ width: '0px' }, { width: `${W}px` }], { duration: LINE_MS, delay: LINE_DELAY, easing: DRAW });
  const clean = () => { clip.remove(); for (const p of mine) p.removeAttribute('clip-path'); };
  a.onfinish = clean;
  a._clean = clean;
  return a;
}

function lineParts(svg, lines, areas) {
  const box = svg.viewBox.baseVal;
  const out = [wipe(svg, [...lines, ...areas])];
  for (const a of areas) out.push(hold(a, [{ opacity: 0 }, {}], { duration: 700, delay: 600 }));
  // Dots, badges and the last figure come up as the line reaches them.
  const dots = svg.querySelectorAll('circle,.lc-marker,.lc-badge,.ch-low,.lc-last,.lp-mark');
  for (const d of dots) {
    if (d.closest('.chart-point,defs,.line-selection') || d.matches('.fx-hit') || d.parentElement.closest('.lc-marker,.lc-badge,.ch-low,.lp-mark')) continue;
    const at = d.matches('circle,text,rect') ? d : d.querySelector('circle,line,rect');
    const x = at ? num(at, 'cx') || num(at, 'x1') || num(at, 'x') : 0;
    out.push(hold(d, [{ opacity: 0 }, {}], { duration: 320, delay: LINE_DELAY + timeAt((x - box.x) / (box.width || 1)) * LINE_MS * 0.94 }));
  }
  return out;
}

// Each unit: { at: the element whose place on the page counts, sig, order, step, make() → animations }.
function units(root) {
  const list = [];
  const ok = (el) => !el.closest(SKIP);
  const all = (q, el = root) => [...el.querySelectorAll(q)].filter(ok);

  for (const svg of all('svg')) {
    if (svg.matches('.sankey-chart,.money-flow')) {
      const ribbons = all('.sankey-ribbon,.mf-ribbon', svg);
      const rest = all('.sankey-node,.mf-bar,.mf-trunk,.mf-name,.mf-amt', svg);
      if (ribbons.length) list.push({ at: svg, sig: `f${ribbons.map((r) => pathHeights(r.getAttribute('d'))).join('|')}`, make: () => [wipe(svg, ribbons), ...rest.map((r) => hold(r, [{ opacity: 0 }, {}], { duration: 420, delay: LINE_DELAY + 120 }))] });
      continue;
    }
    const lines = all(LINES, svg);
    if (lines.length) {
      const areas = all(AREAS, svg);
      list.push({ at: svg, sig: `l${lines.map((p) => pathHeights(p.getAttribute('d') || p.getAttribute('points'))).join('|')}`, step: 60, make: () => lineParts(svg, lines, areas) });
      continue;
    }
    const segs = all('.dn-seg', svg);
    if (segs.length) {
      // Every slice starts at the top and opens to its place, so the ring is one sweep.
      const labels = all('.dn-lab', svg);
      list.push({ at: svg, sig: `d${segs.map((s) => s.style.getPropertyValue('--len')).join()}`, make: () => [
        ...segs.map((s) => hold(s, [{ strokeDasharray: '0 100', strokeDashoffset: '0' }, {}], { duration: 950, delay: 220 })),
        ...labels.map((l) => hold(l, [{ opacity: 0 }, {}], { duration: 400, delay: 760 }))] });
      continue;
    }
    const ring = all('.g-prog,.ph-ring-fg', svg);
    if (ring.length) {
      list.push({ at: svg, sig: `r${ring.map((r) => r.getAttribute('stroke-dasharray') || r.getAttribute('style')).join()}`, step: 90, make: () => ring.map((r) => hold(r, r.matches('.g-prog')
        ? [{ strokeDashoffset: r.style.getPropertyValue('--c').trim() }, {}]
        : [{ strokeDasharray: `0 ${(r.getAttribute('stroke-dasharray') || '0 999').split(' ')[1]}` }, {}], { duration: 950, delay: 220 })) });
      continue;
    }
    const rects = svg.matches('.chart') ? all('rect:not(.ch-hit):not(.point-hit)', svg) : [];
    if (rects.length) {
      list.push({ at: svg, sig: `b${rects.map((r) => Math.round(num(r, 'height'))).join()}`, make: () => rects.map((r, i) => hold(r, [{ scale: '1 0' }, {}], { duration: 850, delay: 120 + stagger(i, rects.length, 24) })) });
    }
  }

  // Bars made of plain boxes: <i style="width:40%"> in a track, <i style="height:60%"> in a column.
  const tracks = new Map();
  const hosts = new Map();
  for (const i of all('i[style]')) {
    const axis = barAxis(i.getAttribute('style'));
    if (!axis) continue;
    const track = i.parentElement;
    if (axis === 'x') { if (!tracks.has(track)) tracks.set(track, []); tracks.get(track).push(i); continue; }
    const host = track.closest('.waterfall,[class*="bars"],.mini-months,.card,section') || track;
    if (!hosts.has(host)) hosts.set(host, []);
    hosts.get(host).push(i);
  }
  for (const [track, bars] of tracks) {
    // Several parts in one track (shares of a whole) open together, like one bar.
    list.push({ at: track, sig: `x${bars.map((b) => b.getAttribute('style').match(/[\d.]+%/)[0]).join()}`, step: 60, row: true, make: () => (bars.length > 1
      ? [hold(track, [{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% 0 -20% 0)' }], { duration: 900, delay: 160 })]
      : [hold(bars[0], [{ scale: '0 1', transformOrigin: 'left center' }, { scale: '1 1', transformOrigin: 'left center' }], { duration: 900, delay: 160 })]) });
  }
  for (const [host, bars] of hosts) {
    const low = bars.map((b) => parseFloat(b.style.bottom));
    const zero = Math.max(...low.filter(Number.isFinite));
    list.push({ at: host, sig: `y${bars.map((b) => b.style.height || b.getAttribute('style')).join()}`, make: () => bars.map((b, i) => {
      // Below the zero line a bar hangs down, so it grows downwards.
      const down = host.matches('.waterfall') ? !!b.closest('.out') : b.matches('.neg') || !!b.closest('.lv-sb-down') || low[i] < zero - 0.01;
      const opt = { duration: 850, delay: 120 + stagger(i, bars.length, 24) };
      if (b.childElementCount || b.textContent.trim()) return hold(b, [{ height: '0px' }, {}], opt); // its figure rides on top
      const from = down ? 'center top' : 'center bottom';
      return hold(b, [{ scale: '1 0', transformOrigin: from }, { scale: '1 1', transformOrigin: from }], opt);
    }).concat([...host.querySelectorAll('.wf-plot > b')].map((b, i, l) => hold(b, [{ opacity: 0 }, {}], { duration: 400, delay: 420 + stagger(i, l.length, 60) }))) });
  }
  // The year of squares lights up week by week.
  for (const grid of all('.hy-grid')) {
    const weeks = [...grid.children];
    list.push({ at: grid, sig: `h${grid.querySelectorAll('button').length}|${grid.querySelectorAll('.l4').length}`, make: () => weeks.map((w, i) => hold(w, [{ opacity: 0 }, {}], { duration: 300, delay: 200 + stagger(i, weeks.length, 24) })) });
  }
  return list;
}

// ---------- When it moves ----------

let lastPick = -1e9; // the last tap or choice (never a slider)
let bound = false;
const now = () => performance.now();
const places = new Map(); // root → { known, watch, entered, waiting }

function bind() {
  if (bound || typeof document === 'undefined') return;
  bound = true;
  const pick = (e) => { lastPick = e.target.closest?.('input[type="range"]') ? -1e9 : now(); };
  document.addEventListener('click', pick, true);
  document.addEventListener('change', (e) => { if (e.target.matches?.('select,input[type="radio"],input[type="checkbox"],input[type="range"]')) pick(e); }, true);
  // Paper gets the finished charts, also the ones you have not scrolled to.
  window.addEventListener('beforeprint', () => { for (const p of places.values()) finish(p); });
}

// What still waits is let go: the chart shows in full.
function finish(place) {
  place.watch?.disconnect();
  for (const w of place.waiting) for (const a of w.anims) { a._clean?.(); a.cancel(); }
  place.waiting = [];
}

/**
 * Call after `root` was drawn. enter: the screen just opened (every chart plays).
 * Safe to call after every redraw: what is running carries on, the rest stays still.
 */
export function chartsDrawn(root, { enter = false, off = flowOff() } = {}) {
  if (!root || typeof root.animate !== 'function') return;
  bind();
  let place = places.get(root);
  if (!place) places.set(root, place = { known: new Map(), watch: null, entered: -1e9, waiting: [] });
  finish(place);
  if (off) { place.known = new Map(); return; }
  const t = now();
  if (enter) { place.known = new Map(); place.entered = t; }
  // A chart measured for the first time is drawn twice in a row: still the same opening.
  const fresh = t - place.entered < 400 || t - lastPick < 800;
  const known = new Map();
  const count = new Map();
  for (const u of units(root)) {
    const n = count.get(u.sig) || 0;
    count.set(u.sig, n + 1);
    const key = `${u.sig}#${n}`;
    // New numbers while a chart is still being drawn (a sync, today's rates): the chart in
    // the same place goes on from there instead of jumping to the end.
    const type = `@${u.sig[0]}`;
    const nth = count.get(type) || 0;
    count.set(type, nth + 1);
    const here = place.known.get(`${type}${nth}`);
    let was = place.known.get(key);
    if (!was && here && (here.start === null || t - here.start < LONGEST / 2)) was = { ...here };
    if (!was) was = { start: fresh ? null : -1e9, extra: 0 };
    known.set(key, was);
    known.set(`${type}${nth}`, was);
    if (was.start === null) { place.waiting.push({ u, was, anims: u.make() }); continue; }
    const gone = t - was.start;
    if (gone < LONGEST) for (const a of u.make()) { a.effect.updateTiming({ delay: a._delay + was.extra }); a.currentTime = gone; a.play(); }
  }
  place.known = known;
  if (!place.waiting.length) return;
  const by = new Map(place.waiting.map((w) => [w.u.at, []]));
  for (const w of place.waiting) by.get(w.u.at).push(w);
  place.watch = new IntersectionObserver((seen) => {
    const start = now();
    let i = 0;
    for (const e of seen) {
      if (!e.isIntersecting) continue;
      place.watch.unobserve(e.target);
      for (const w of by.get(e.target) || []) {
        if (w.was.start !== null) continue;
        w.was.start = start;
        // Rows that come into view together follow each other.
        w.was.extra = w.u.step ? Math.min(900, i++ * w.u.step) : 0;
        for (const a of w.anims) { a.effect.updateTiming({ delay: a._delay + w.was.extra }); a.play(); }
        place.waiting = place.waiting.filter((x) => x !== w);
      }
    }
  });
  for (const el of by.keys()) place.watch.observe(el);
}

/** Sheets are drawn piece by piece: watch them. */
export function watchCharts(root) {
  if (!root || typeof MutationObserver === 'undefined') return;
  bind();
  let queued = false;
  let empty = true;
  new MutationObserver((records) => {
    // The window a drawing uses comes and goes inside the svg: not a redraw.
    if (queued || records.every((r) => r.target.closest?.('svg'))) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const open = root.childElementCount > 0;
      if (open) chartsDrawn(root, { enter: empty });
      empty = !open;
    });
  }).observe(root, { childList: true, subtree: true });
}

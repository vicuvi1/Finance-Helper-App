// Tiny inline-SVG charts. Colors come from CSS variables so both themes work.

import { isMoneyHidden } from './money.js';
import { monthLabel } from './dates.js';
const escapeText = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Income vs spending per month, side by side.
export function trendChart(rows, fmt) {
  const W = 340;
  const H = 170;
  const top = 10;
  const bottom = 24;
  const plotH = H - top - bottom;
  const max = Math.max(1, ...rows.flatMap((r) => [r.income, r.expense]));
  const slot = W / rows.length;
  const bw = Math.min(16, slot * 0.28);
  const y = (v) => top + plotH - (v / max) * plotH;
  const bars = rows.map((r, i) => {
    const cx = slot * i + slot / 2;
    const label = monthLabel(r.key, true).slice(0, 3);
    const tip = `${monthLabel(r.key)}: earned ${fmt(r.income)}, spent ${fmt(r.expense)}`;
    const bar = (v, x, color) => {
      const h = Math.max(v > 0 ? 2 : 0, top + plotH - y(v));
      return `<rect x="${x.toFixed(1)}" y="${(top + plotH - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" style="fill:var(${color})"/>`;
    };
    return `<g class="ch-click" data-act="open-month" data-key="${r.key}" tabindex="0" role="button" aria-label="${tip}. Open the month"><title>${tip}</title><rect class="ch-hit" x="${(slot * i).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${H}"/>${bar(r.income, cx - bw - 1, '--chart-in, var(--income)')}${bar(r.expense, cx + 1, '--chart-out, var(--expense)')}`
      + `<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle">${label}</text></g>`;
  }).join('');
  const base = `<line x1="0" x2="${W}" y1="${top + plotH + 0.5}" y2="${top + plotH + 0.5}" style="stroke:var(--line)"/>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Earned and spent per month">${base}${bars}</svg>`;
}

// Spending per day this month: one bar per day, a dashed line at the daily
// average, days still ahead shown as faint stubs.
export function dailyChart(days, fmt) {
  const W = 620;
  const H = 168;
  const top = 18;
  const bottom = 22;
  const left = 4;
  const plotH = H - top - bottom;
  const past = days.filter((d) => !d.future);
  const max = Math.max(1, ...past.map((d) => d.amount));
  const avg = past.length ? past.reduce((a, d) => a + d.amount, 0) / past.length : 0;
  const slot = (W - left) / days.length;
  const bw = Math.max(3, slot * 0.62);
  const y = (v) => top + plotH - (v / max) * plotH;
  const bars = days.map((d, i) => {
    const x = left + slot * i + (slot - bw) / 2;
    if (d.future) return `<rect x="${x.toFixed(1)}" y="${top + plotH - 2}" width="${bw.toFixed(1)}" height="2" rx="1" style="fill:var(--line)"/>`;
    const h = d.amount ? Math.max(2, top + plotH - y(d.amount)) : 2;
    const color = d.amount ? (d.amount > avg * 1.5 ? 'var(--expense)' : 'var(--chart-bar)') : 'var(--line)';
    return `<g class="ch-click" data-act="day" data-date="${d.iso}" tabindex="0" role="button" aria-label="${d.iso}: ${d.amount ? fmt(d.amount) : 'nothing spent'}. Open the day"><title>${d.iso}: ${d.amount ? fmt(d.amount) : 'nothing spent'}</title><rect class="ch-hit" x="${(left + slot * i).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${top + plotH}"/><rect x="${x.toFixed(1)}" y="${(top + plotH - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2" style="fill:${color}"/></g>`;
  }).join('');
  const labels = days.filter((d) => [1, 8, 15, 22, 29].includes(d.day))
    .map((d) => `<text x="${(left + slot * (d.day - 1) + slot / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle">${d.day}</text>`).join('');
  const avgY = y(avg).toFixed(1);
  const avgLine = avg ? `<line x1="${left}" x2="${W}" y1="${avgY}" y2="${avgY}" style="stroke:var(--muted);stroke-dasharray:3 4;opacity:.7"/>
    <text x="${W}" y="${(Number(avgY) - 5).toFixed(1)}" text-anchor="end">avg ${fmt(Math.round(avg / 100) * 100)}</text>` : '';
  const base = `<line x1="0" x2="${W}" y1="${top + plotH + 0.5}" y2="${top + plotH + 0.5}" style="stroke:var(--line)"/>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Spending per day this month">${base}${bars}${avgLine}${labels}</svg>`;
}

// Smooth curve through the points that never overshoots them (monotone
// cubic, Fritsch–Carlson): one [start, control, control, end] per segment.
function monotone(xy) {
  const n = xy.length;
  const sl = xy.slice(1).map(([x, y], i) => (y - xy[i][1]) / (x - xy[i][0] || 1));
  const t = xy.map((_, i) => (i === 0 ? sl[0] : i === n - 1 ? sl[n - 2] : sl[i - 1] * sl[i] <= 0 ? 0 : (sl[i - 1] + sl[i]) / 2));
  sl.forEach((m, i) => {
    if (m === 0) { t[i] = 0; t[i + 1] = 0; return; }
    const a = t[i] / m;
    const b = t[i + 1] / m;
    const h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m; t[i + 1] = k * b * m; }
  });
  return xy.slice(1).map(([x, y], i) => {
    const [x0, y0] = xy[i];
    const d = (x - x0) / 3;
    return [[x0, y0], [x0 + d, y0 + t[i] * d], [x - d, y - t[i + 1] * d], [x, y]];
  });
}
let lineId = 0;
// Line charts are drawn at the width they really get on screen (measured after each
// render by app.js fitCharts), so text and lines keep their real size instead of a
// 620-wide drawing stretched 2-3x on a wide window (huge labels) or squeezed on a phone.
const fitted = new Map();
export function noteChartWidth(key, px) {
  const w = Math.round(px);
  if (!key || !(w > 120)) return false;
  const old = fitted.get(key);
  if (old && Math.abs(old - w) / old < 0.04) return false;
  fitted.set(key, w);
  return true;
}
/** The width a chart with this label was last measured at on screen (px), or null before its first draw. */
export const fittedWidth = (key) => fitted.get(key) || null;
function fitSize(key, width, height) {
  const w = fitted.get(key);
  if (!w) return [width, height];
  const k = Math.min(1.4, Math.max(0.85, Math.sqrt(w / width)));
  return [w, Math.round(height * k)];
}
const niceDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? `${Number(d.slice(8))} ${monthLabel(d.slice(0, 7), true)}` : d);

// Round grid values (1, 2, 2.5 or 5 times a power of ten) from min to max; the
// chart's scale runs from the first to the last, so 0 sits on a grid line.
function niceTicks(min, max, count) {
  const raw = (max - min) / count || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return out.length > 1 ? out : [lo, lo + step];
}
const okBand = (b) => b && Number.isFinite(b.low) && Number.isFinite(b.high);
const KIND_COLOR = { income: 'var(--income)', estimate: 'var(--income)', save: 'var(--muted)', bill: 'var(--expense)', event: 'var(--muted)', goal: 'var(--text)', milestone: 'var(--surface)' };
const KIND_ORDER = ['goal', 'milestone', 'bill', 'income', 'estimate', 'buy', 'save', 'event'];
// A marker dot: income solid, an estimated income hollow, money put aside a small muted dot with a down arrow.
function markerDot(m, x, y, fallback, f, title) {
  const cls = `lc-marker${FIRST.has(m.kind) || m.kind === 'estimate' || m.kind === 'save' ? ` lc-m-${m.kind}` : ''}`;
  if (['bill','buy'].includes(m.kind)) return `<rect class="${cls}" x="${f(x-4)}" y="${f(y-4)}" width="8" height="8" rx="1" transform="rotate(${m.kind === 'buy' ? 45 : 0} ${f(x)} ${f(y)})" style="fill:var(--expense)"><title>${title}</title></rect>`;
  if (m.kind === 'estimate') return `<circle class="${cls}" cx="${f(x)}" cy="${f(y)}" r="4" style="fill:var(--surface);stroke:var(--income)"><title>${title}</title></circle>`;
  if (m.kind === 'save') {
    return `<g class="${cls}"><title>${title}</title><circle cx="${f(x)}" cy="${f(y)}" r="3.5" style="fill:var(--muted)"/>`
      + `<path class="lc-save-arrow" d="M${f(x - 3)} ${f(y + 7)} L${f(x + 3)} ${f(y + 7)} L${f(x)} ${f(y + 11)} Z" style="fill:var(--muted)"/></g>`;
  }
  return `<circle class="${cls}" cx="${f(x)}" cy="${f(y)}" r="${FIRST.has(m.kind) ? 5 : 4}" style="fill:${KIND_COLOR[m.kind] || fallback}"><title>${title}</title></circle>`;
}
const shortDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? `${Number(d.slice(8))} ${monthLabel(d.slice(0, 7), true).slice(0, 3)}` : '');
const numOf = (p) => (p == null ? NaN : typeof p === 'object' ? (p.value == null ? NaN : Number(p.value)) : Number(p));
const FIRST = new Set(['goal', 'milestone']); // always drawn (a round number reached, your goal's month)
const MAX_MARKERS = 8;
// Markers on the same point become one (all labels kept); at most 8 are drawn,
// the ones with the most labels first. Every label still shows in the hover card.
function groupMarkers(markers, n) {
  const byPoint = new Map();
  for (const m of Array.isArray(markers) ? markers : []) {
    const i = Number(m?.i);
    if (!Number.isInteger(i) || i < 0 || i >= n || !m.label) continue;
    if (!byPoint.has(i)) byPoint.set(i, []);
    const kind = KIND_ORDER.includes(m.kind) ? m.kind : 'event';
    byPoint.get(i).push({ label: String(m.label), kind, ...(kind === 'milestone' && m.badge ? { badge: String(m.badge) } : {}) });
  }
  const drawn = [...byPoint.entries()]
    .sort((a, b) => Number(b[1].some((x) => FIRST.has(x.kind))) - Number(a[1].some((x) => FIRST.has(x.kind))) || b[1].length - a[1].length || a[0] - b[0])
    .slice(0, MAX_MARKERS)
    .sort((a, b) => a[0] - b[0])
    .map(([i, list]) => ({ i, list, kind: KIND_ORDER.find((k) => list.some((x) => x.kind === k)) }));
  return { byPoint, drawn };
}
// Milestone badges: a small always-visible pill above each round-number ring ("250k · in 1 mo",
// the marker's `badge`), below it when above would clip or overlap another badge (or the Today
// tick, the goal's name), a step further up or down after that; a badge that still has no room
// is left out (the hover card keeps the full words). A narrow chart shows only the next one.
export const BADGE_NARROW = 520;
function milestoneBadges(drawn, { W, base, f, X, Y, avoid = [] }) {
  let list = drawn.map((m) => ({ i: m.i, text: m.list.find((x) => x.badge)?.badge })).filter((b) => b.text);
  if (W < BADGE_NARROW) list = list.slice(0, 1);
  const h = 18;
  const placed = avoid.slice();
  const hits = (x, y, w) => placed.some((p) => x < p.x + p.w + 4 && p.x < x + w + 4 && y < p.y + p.h + 2 && p.y < y + h + 2);
  return list.map(({ i, text }) => {
    const cx = X(i);
    const cy = Y(i);
    const w = Math.round(text.length * 6.1 + 16);
    const x = Math.max(2, Math.min(W - 2 - w, cx - w / 2));
    const y = [cy - 9 - h, cy + 9, cy - 13 - 2 * h, cy + 13 + h].find((t) => t >= 2 && t + h <= base - 2 && !hits(x, t, w));
    if (y == null) return '';
    placed.push({ x, y, w, h });
    const [y1, y2] = y > cy ? [cy + 5, y] : [y + h, cy - 5];
    return `<g class="lc-badge" data-i="${i}"><line class="lc-badge-stem" x1="${f(cx)}" x2="${f(cx)}" y1="${f(y1)}" y2="${f(y2)}"/>`
      + `<rect class="lc-badge-bg" x="${f(x)}" y="${f(y)}" width="${w}" height="${h}" rx="9"/>`
      + `<text class="lc-badge-t" x="${f(x + w / 2)}" y="${f(y + 12.5)}" text-anchor="middle">${escapeText(text)}</text></g>`;
  }).join('');
}

// The hover card: a small rounded box near the top of the plot, beside the guide
// line (flips to the other side near the right edge), never outside the chart.
// rows: { t: 'date' | 'value' | 'note' | 'series', text, name, value, color }
function hoverCard(x, W, rows, f, minX = 2) {
  const lineH = 16;
  const padX = 10;
  const est = (s, px) => String(s).length * px;
  const w = Math.min(W - 4, Math.max(...rows.map((r) => (r.t === 'series'
    ? 14 + est(r.name, 6.1) + 12 + est(r.value, 7)
    : (r.color ? 12 : 0) + est(r.text, r.t === 'value' ? 7.4 : r.t === 'date' ? 6 : 6.1)))) + padX * 2);
  const h = rows.length * lineH + 12;
  let cx = x + 12;
  if (cx + w > W - 2) cx = x - 12 - w;
  cx = Math.max(minX, Math.min(W - 2 - w, cx));
  const body = rows.map((r, k) => {
    const y = 6 + 15 + k * lineH;
    const tx = cx + padX;
    if (r.t === 'series') {
      return `<circle cx="${f(tx + 4)}" cy="${f(y - 4)}" r="4" style="fill:${r.color}"/><text class="pc-name" x="${f(tx + 14)}" y="${f(y)}">${escapeText(r.name)}</text><text class="pc-value" x="${f(cx + w - padX)}" y="${f(y)}" text-anchor="end">${escapeText(r.value)}</text>`;
    }
    const dot = r.color ? `<circle cx="${f(tx + 3)}" cy="${f(y - 4)}" r="3" style="fill:${r.color}"/>` : '';
    return `${dot}<text class="pc-${r.t}" x="${f(tx + (r.color ? 12 : 0))}" y="${f(y)}">${escapeText(r.text)}</text>`;
  }).join('');
  return `<g class="point-card"><rect class="pc-bg" x="${f(cx)}" y="4" width="${f(w)}" height="${f(h)}" rx="9"/>${body}</g>`;
}

// One drawing for lineChart and multiLineChart: round grid, optional range band,
// solid actual line then dashed forecast (after `split`), a Today tick, event
// markers and a hover card per point (mouse or keyboard focus).
function plotLines(list, fmt, { W, H, top, bottom, label, axis, split, markers, single, zero = true, target = null, stack = false }, more = {}) {
  const f = (v) => v.toFixed(1);
  const n = list[0].points.length;
  const plotH = H - top - bottom;
  const base = top + plotH;
  // Stacked: each series sits on the ones before it (areas between); the hover shows its own value.
  if (stack) {
    const sum = new Array(n).fill(0);
    list = list.map((s) => {
      const under = sum.slice();
      const points = s.points.map((p, i) => { sum[i] += Number.isFinite(p.value) ? p.value : 0; return { ...p, own: p.value, value: sum[i] }; });
      return { ...s, points, under, band: null, dash: false };
    });
  }
  const tgt = target && Number.isFinite(target.value) ? target : null;
  // lineChart extras (all optional; with none of them the drawing is exactly as before).
  const { yAxis = false, today: todayDate = null, floor = null, lowest = false, lowestNote = '', extra = null, bad = null } = more;
  const extras = (Array.isArray(extra) ? extra : []).filter((e) => Array.isArray(e?.points) && e.points.length)
    .map((e, k) => ({ label: String(e.label ?? `Line ${k + 1}`), color: escapeText(e.color || 'var(--muted)'), dash: e.dash, faint: Boolean(e.faint), vals: Array.from({ length: n }, (_, i) => numOf(e.points[i])) }));
  const badVals = Array.isArray(bad) ? Array.from({ length: n }, (_, i) => numOf(bad[i]))
    : single && list[0].points.some((p) => Number.isFinite(p?.bad)) ? list[0].points.map((p) => (Number.isFinite(p?.bad) ? p.bad : NaN)) : null;
  const flo = floor && Number.isFinite(floor.value) ? floor : null;
  const vals = list.flatMap((s) => [
    ...s.points.map((p) => p.value),
    ...(Array.isArray(s.band) ? s.band.filter(okBand).flatMap((b) => [b.low, b.high]) : []),
  ]).concat(tgt ? [tgt.value] : [], ...extras.map((e) => e.vals), badVals || [], flo ? [flo.value] : []).filter(Number.isFinite);
  // zero: 'auto' starts the scale near the line when it is far above 0 (so a climb shows);
  // it keeps 0 when the line comes near or under it. Stacked areas always start at 0.
  const vMin = Math.min(...vals);
  const vMax = Math.max(1, ...vals);
  const far = zero === 'auto' && !stack && vMin > 0 && vMin > (vMax - vMin) * 1.5;
  const pad = Math.max((vMax - vMin) * 0.12, vMax * 0.01);
  const ticks = niceTicks(far ? vMin - pad : Math.min(0, vMin), far ? vMax + pad / 2 : vMax, plotH < 130 ? 3 : 4);
  const lo = ticks[0];
  const span = ticks.at(-1) - lo || 1;
  const step = n > 1 ? (W - 8) / (n - 1) : W;
  const X = (i) => (n === 1 ? W / 2 : 4 + i * step);
  const Y = (v) => base - (((Number.isFinite(v) ? v : 0) - lo) / span) * plotH;
  const sp = Number.isInteger(split) && split >= 0 ? Math.min(split, n - 1) : null;
  const curve = (sg) => `C${f(sg[1][0])} ${f(sg[1][1])} ${f(sg[2][0])} ${f(sg[2][1])} ${f(sg[3][0])} ${f(sg[3][1])}`;
  const tickText = axis || ((v) => fmt(v, { compact: true }));
  // A smooth path through the finite values only (gaps break the line).
  const freeLine = (vs) => {
    const out = [];
    let run = [];
    const flush = () => {
      if (run.length > 1) { const xy = run.map((i) => [X(i), Y(vs[i])]); out.push(`M${f(xy[0][0])} ${f(xy[0][1])} ${monotone(xy).map(curve).join(' ')}`); }
      run = [];
    };
    vs.forEach((v, i) => (Number.isFinite(v) ? run.push(i) : flush()));
    flush();
    return out.join(' ');
  };

  const future = sp !== null && sp > 0 && sp < n - 1
    ? `<rect class="lc-future" x="${f(X(sp))}" y="${top - 4}" width="${f(W - X(sp))}" height="${f(plotH + 4)}"/>` : '';
  const grid = ticks.map((v) => `<line class="lc-grid" x1="0" x2="${W}" y1="${f(Y(v))}" y2="${f(Y(v))}"/>`).join('')
    + (axis && !yAxis ? ticks.map((v) => `<text class="lc-axis" x="2" y="${f(Y(v) - 4)}">${escapeText(axis(v))}</text>`).join('') : '')
    + (yAxis ? ticks.map((v) => `<text class="lc-axis ch-tick" x="2" y="${f(Y(v) - 4)}">${escapeText(tickText(v))}</text>`).join('') : '')
    + (lo < 0 ? `<line class="lc-zero" x1="0" x2="${W}" y1="${f(Y(0))}" y2="${f(Y(0))}"/>` : '');
  const today = future
    ? `<line class="lc-today-line" x1="${f(X(sp))}" x2="${f(X(sp))}" y1="${top - 4}" y2="${f(base)}"/><text class="lc-today" x="${f(Math.max(24, Math.min(W - 24, X(sp))))}" y="${yAxis ? 11 : top - 8}" text-anchor="middle">Today</text>` : '';

  // Today: the point with that date (or the last one before it); points without dates: the first.
  let ti = null;
  if (typeof todayDate === 'string' && todayDate) {
    const pts = list[0].points;
    if (pts.some((p) => p.date)) {
      const k = pts.findIndex((p) => p.date && p.date >= todayDate);
      ti = k < 0 ? null : pts[k].date === todayDate ? k : k > 0 ? k - 1 : null;
    } else ti = 0;
    if (ti !== null && today && ti === sp) ti = null; // the split's Today tick is already there
  }
  const tdx = ti !== null ? X(ti) : 0;
  const tdAnchor = tdx < 24 ? 'start' : tdx > W - 24 ? 'end' : 'middle';
  const todayMark = ti !== null
    ? `<g class="ch-today"><line class="ch-today-line" x1="${f(tdx)}" x2="${f(tdx)}" y1="${top - 4}" y2="${f(base)}"/><text class="ch-today-t" x="${f(tdx)}" y="${yAxis ? 11 : top - 8}" text-anchor="${tdAnchor}">Today</text></g>` : '';
  // Floor: a dashed level with the area under it tinted, named at the right end.
  let floorZone = '';
  let floorLine = '';
  let floorBox = null;
  if (flo) {
    const fy = Y(flo.value);
    const ft = flo.label != null ? String(flo.label) : `Floor ${fmt(flo.value, { compact: true })}`;
    const ty = fy - 5 < 12 ? fy + 13 : fy - 5;
    floorZone = `<rect class="ch-floor-zone" x="0" y="${f(fy)}" width="${W}" height="${f(Math.max(0, base - fy))}"/>`;
    floorLine = `<line class="ch-floor" x1="0" x2="${W}" y1="${f(fy)}" y2="${f(fy)}"/>${ft ? `<text class="ch-floor-t" x="${W - 4}" y="${f(ty)}" text-anchor="end">${escapeText(ft)}</text>` : ''}`;
    if (ft) floorBox = { x: W - 8 - ft.length * 6.4, y: ty - 12, w: ft.length * 6.4 + 4, h: 16 };
  }
  const extraLines = extras.map((e) => {
    const d = freeLine(e.vals);
    const dash = e.dash === true ? '6 5' : typeof e.dash === 'string' ? escapeText(e.dash) : '';
    return d ? `<path class="ch-extra${e.faint ? ' ch-faint' : ''}" d="${d}" style="fill:none;stroke:${e.color};stroke-width:${e.faint ? 1.5 : 2};stroke-linecap:round;${dash ? `stroke-dasharray:${dash};` : ''}"/>` : '';
  }).join('');
  const badD = badVals ? freeLine(badVals) : '';
  const badLine = badD ? `<path class="ch-bad" d="${badD}" style="fill:none;stroke:${list[0].color};stroke-width:1.5;stroke-linecap:round;stroke-dasharray:1.5 3.5;"/>` : '';

  let gid = '';
  const drawn = list.map((s) => {
    const xy = s.points.map((p, i) => [X(i), Y(p.value)]);
    const segs = monotone(xy);
    // Range band: runs of points that have { low, high }, the upper edge left to right, the lower back.
    let band = '';
    if (Array.isArray(s.band)) {
      let run = [];
      const flush = () => {
        if (run.length > 1) {
          const up = run.map((i) => [X(i), Y(s.band[i].high)]);
          const down = run.map((i) => [X(i), Y(s.band[i].low)]).reverse();
          band += `<path class="lc-band" d="M${f(up[0][0])} ${f(up[0][1])} ${monotone(up).map(curve).join(' ')} L${f(down[0][0])} ${f(down[0][1])} ${monotone(down).map(curve).join(' ')} Z" style="fill:${s.color}"/>`;
        }
        run = [];
      };
      s.points.forEach((_, i) => (okBand(s.band[i]) ? run.push(i) : flush()));
      flush();
    }
    // Solid where it happened, dashed where it is a forecast or an estimate.
    const dashedAt = (i) => (sp !== null && i >= sp) || s.points[i].snap === false || s.points[i + 1].snap === false;
    const dash = s.dash ? '6 5' : '5 4';
    const width = single ? 2.25 : stack ? 1.5 : s.dash ? 2 : 2.5;
    const runs = [];
    segs.forEach((sg, i) => {
      const d = !stack && (Boolean(s.dash) || dashedAt(i));
      if (runs.length && runs.at(-1).d === d) runs.at(-1).segs.push(sg);
      else runs.push({ d, segs: [sg] });
    });
    const lines = runs.map((r) => `<path class="lc-line${r.d && !s.dash ? ' lc-fc' : ''}" d="M${f(r.segs[0][0][0])} ${f(r.segs[0][0][1])} ${r.segs.map(curve).join(' ')}" style="fill:none;stroke:${s.color};stroke-width:${width};stroke-linecap:round;${r.d ? `stroke-dasharray:${dash};` : ''}"/>`).join('');
    let area = '';
    if (stack && segs.length) {
      const down = s.under.map((u, i) => [X(i), Y(u)]).reverse();
      area = `<path class="lc-stack" d="M${f(xy[0][0])} ${f(xy[0][1])} ${segs.map(curve).join(' ')} L${f(down[0][0])} ${f(down[0][1])} ${monotone(down).map(curve).join(' ')} Z" style="fill:${s.color}"/>`;
    }
    // With a range band the band is the shading: no second fill under the line (they stacked into one wall of colour).
    if (single && segs.length && !band) {
      gid = `lc${++lineId}`;
      const floor = f(Y(Math.max(0, lo))); // down to the zero line when the scale goes below zero
      area = `<path d="M${f(xy[0][0])} ${f(xy[0][1])} ${segs.map(curve).join(' ')} L${f(xy.at(-1)[0])} ${floor} L${f(xy[0][0])} ${floor} Z" fill="url(#${gid})"/>`;
    }
    const [lx, ly] = xy.at(-1);
    const end = single
      ? `<circle cx="${f(lx)}" cy="${f(ly)}" r="9" class="lc-halo" style="fill:${s.color}"/><circle cx="${f(lx)}" cy="${f(ly)}" r="4.5" style="fill:${s.color}"/>`
        + `<text class="lc-last" x="${f(Math.min(lx, W - 4))}" y="${f(Math.max(14, ly - 14))}" text-anchor="${n === 1 ? 'middle' : 'end'}">${escapeText(fmt(s.points.at(-1).value))}</text>`
      : stack ? '' : `<circle cx="${f(lx)}" cy="${f(ly)}" r="4" style="fill:${s.color}"/>`;
    return { band, area, lines, end };
  });

  const mk = groupMarkers(markers, n);
  const lead = list[0];
  const top1 = stack ? list.at(-1) : lead; // markers sit on the top line
  const kindColor = (k) => (k === 'milestone' ? 'var(--gold)' : KIND_COLOR[k] || lead.color);
  const marks = mk.drawn.map((m) => markerDot(m, X(m.i), Y(top1.points[m.i].value), lead.color, f, escapeText(m.list.map((x) => x.label).join(' · ')))).join('');
  // Lowest point: a dot and a pill "7 567 · 16 Dec" (plus lowestNote), below the dot when there is room.
  let lowMark = '';
  let lowBox = null;
  if (lowest) {
    let li = -1;
    lead.points.forEach((p, i) => { if (Number.isFinite(p.value) && (li < 0 || p.value < lead.points[li].value)) li = i; });
    if (li >= 0) {
      const p = lead.points[li];
      const text = [fmt(p.value), shortDate(p.date) || p.label || '', lowestNote || ''].filter(Boolean).join(' · ');
      const cx = X(li);
      const cy = Y(p.value);
      const h = 18;
      const w = Math.min(W - 4, Math.round(text.length * 6.1 + 16));
      const x = Math.max(2, Math.min(W - 2 - w, cx - w / 2));
      // Below the dot when it fits (under the floor line if the pill would cross it); else above.
      const fy = flo ? Y(flo.value) : null;
      const crosses = fy !== null && fy >= cy + 6 && fy <= cy + 12 + h;
      const y = crosses && fy + 4 + h <= base - 2 ? fy + 4 : !crosses && cy + 10 + h <= base - 2 ? cy + 10 : Math.max(2, cy - 10 - h);
      lowBox = { x, y, w, h };
      lowMark = `<g class="ch-low" data-i="${li}"><circle class="ch-low-dot" cx="${f(cx)}" cy="${f(cy)}" r="4.5" style="fill:${lead.color}"/>`
        + `<rect class="ch-low-bg" x="${f(x)}" y="${f(y)}" width="${w}" height="${h}" rx="9"/>`
        + `<text class="ch-low-t" x="${f(x + w / 2)}" y="${f(y + 12.5)}" text-anchor="middle">${escapeText(text)}</text></g>`;
    }
  }
  const badges = milestoneBadges(mk.drawn, { W, base, f, X, Y: (i) => Y(top1.points[i].value), avoid: [
    ...(today ? [{ x: X(sp) - 22, y: yAxis ? 0 : top - 20, w: 44, h: 16 }] : []),
    // The figure written at the end of the line (a badge on the last months sat on top of it).
    ...(single && n > 1 ? [(() => {
      const t = String(fmt(top1.points.at(-1).value));
      const w = t.length * 7.6 + 6;
      return { x: Math.min(X(n - 1), W - 4) - w, y: Math.max(14, Y(top1.points.at(-1).value) - 14) - 13, w, h: 17 };
    })()] : []),
    ...(todayMark ? [{ x: tdAnchor === 'start' ? tdx : tdAnchor === 'end' ? tdx - 44 : tdx - 22, y: top - 20, w: 44, h: 16 }] : []),
    ...(floorBox ? [floorBox] : []),
    ...(lowBox ? [lowBox] : []),
    ...(axis && !yAxis ? ticks.map((v) => ({ x: 0, y: Y(v) - 15, w: String(axis(v)).length * 6 + 4, h: 12 })) : []),
    ...(yAxis ? ticks.map((v) => ({ x: 0, y: Y(v) - 15, w: String(tickText(v)).length * 6 + 4, h: 12 })) : []),
    ...(tgt?.label && tgt.value >= lo && tgt.value <= ticks.at(-1) ? [{ x: W - 8 - tgt.label.length * 6.6, y: Y(tgt.value) - 18, w: tgt.label.length * 6.6 + 4, h: 16 }] : []),
  ] });
  // A target: a dashed level line with its name at the right end.
  const goal = tgt && tgt.value >= lo && tgt.value <= ticks.at(-1)
    ? `<line class="lc-target" x1="0" x2="${W}" y1="${f(Y(tgt.value))}" y2="${f(Y(tgt.value))}"/>${tgt.label ? `<text class="lc-target-t" x="${W - 4}" y="${f(Y(tgt.value) - 5)}" text-anchor="end">${escapeText(tgt.label)}</text>` : ''}` : '';

  // x labels: every few points; or, when points carry `tick` (e.g. "2028", "Jul"), only
  // those, thinned to fit (the ones marked `major` first), never overlapping.
  const fits = Math.max(2, Math.min(n > 30 ? 12 : 6, Math.floor(W / (n > 30 ? 88 : 105))));
  let show;
  if (lead.points.some((p) => p.tick)) {
    let cand = lead.points.map((p, i) => (p.tick ? i : -1)).filter((i) => i >= 0);
    if (cand.length > fits) cand = cand.filter((i) => lead.points[i].major);
    const k = Math.ceil(cand.length / fits);
    show = new Map(cand.filter((_, j) => j % k === 0).map((i) => [i, lead.points[i].tick]));
  } else {
    const every = Math.ceil(n / fits); // a label per ~95 px
    show = new Map(lead.points.map((p, i) => [i, p.label]).filter(([i]) => (i % every === 0 && n - 1 - i >= every * 0.8) || i === n - 1));
  }
  const labels = [...show].map(([i, text]) => `<text class="lc-x" x="${f(X(i))}" y="${H - 5}" text-anchor="${n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${escapeText(text)}</text>`).join('');

  const range = (b) => `likely ${fmt(Math.min(b.low, b.high))} – ${fmt(Math.max(b.low, b.high))}`;
  const names = single
    ? [more.primary || 'Value', ...extras.map(e => e.label), ...(badVals ? ['Bad case'] : [])]
    : list.map(s => s.name);
  const hovers = lead.points.map((p, i) => {
    const x = X(i);
    const when = niceDate(p.date) || p.label;
    const notes = (mk.byPoint.get(i) || []).map((m) => ({ t: 'note', text: m.label, color: kindColor(m.kind) }));
    const est = sp !== null && i > sp ? ' · Estimated' : '';
    let rows;
    let tip;
    if (single) {
      const snap = p.snap === false ? ' · Estimated' : p.snap === true ? ' · Actual balance' : est;
      const b = okBand(lead.band?.[i]) ? lead.band[i] : null;
      rows = [{ t: 'date', text: `${when}${snap}` }, { t: 'value', text: fmt(p.value) }];
      if (b) rows.push({ t: 'note', text: `L${range(b).slice(1)}` });
      tip = `${when}: ${fmt(p.value)}${snap}${b ? ` · ${range(b)}` : ''}`;
      const others = extras.filter((e) => Number.isFinite(e.vals[i])).map((e) => ({ name: e.label, v: e.vals[i], color: e.color }))
        .concat(badVals && Number.isFinite(badVals[i]) ? [{ name: 'Bad case', v: badVals[i], color: lead.color }] : []);
      for (const o of others) rows.push({ t: 'series', name: o.name, value: fmt(o.v), color: o.color });
      if (others.length) tip += ` · ${others.map((o) => `${o.name} ${fmt(o.v)}`).join(' · ')}`;
    } else {
      const here = list.filter((s) => s.points[i] && Number.isFinite(s.points[i].value));
      const own = (s) => (stack ? s.points[i].own : s.points[i].value);
      rows = [{ t: 'date', text: `${when}${est}` }];
      for (const s of (stack ? here.slice().reverse() : here)) {
        rows.push({ t: 'series', name: s.name, value: fmt(own(s)), color: s.color });
        if (okBand(s.band?.[i])) rows.push({ t: 'note', text: range(s.band[i]), color: 'transparent' });
      }
      if (stack) rows.push({ t: 'series', name: 'All', value: fmt(top1.points[i].value), color: 'transparent' });
      tip = `${when}: ${here.map((s) => `${s.name} ${fmt(own(s))}${okBand(s.band?.[i]) ? ` (${range(s.band[i])})` : ''}`).join(' · ')}`;
    }
    rows.push(...notes);
    if (notes.length) tip += ` · ${notes.map((m) => m.text).join(' · ')}`;
    const pts = (single ? [lead] : list).filter((s) => s.points[i] && Number.isFinite(s.points[i].value))
      .map((s) => `<circle class="point-mark" cx="${f(x)}" cy="${f(Y(s.points[i].value))}" r="${single ? 5 : 4.5}" style="fill:${s.color}"/>`).join('');
    const inspect = p.inspect ? `tabindex="-1" data-act="fc-pick" data-n="${Number.isInteger(p.n) ? p.n : i}"${p.picked ? ' data-picked' : ''}${p.danger ? ' data-danger' : ''}` : 'tabindex="0"';
    const values = single
      ? [p.value, ...extras.map(e => e.vals[i]), ...(badVals ? [badVals[i]] : [])]
      : list.map(s => stack ? s.points[i]?.own : s.points[i]?.value);
    const data = isMoneyHidden() ? '' :
      ` data-when="${escapeText(rows[0].text)}" data-notes="${escapeText(rows.filter(r => r.t === 'note').map(r => r.text).join(' · '))}" data-values="${escapeText(JSON.stringify(values))}"`;
    const tickClear = yAxis || axis ? Math.min(Math.round(W * 0.25), Math.max(0, ...ticks.map((v) => String(tickText(v)).length)) * 6.5 + 8) : 2;
    return `<g class="chart-point" ${inspect}${data} aria-label="${escapeText(tip)}"><rect class="point-hit" x="${f(Math.max(0, x - step / 2))}" y="0" width="${f(Math.min(step, W))}" height="${f(base)}" fill="transparent"/><line class="point-guide" x1="${f(x)}" x2="${f(x)}" y1="${top - 4}" y2="${f(base)}"/>${pts}${hoverCard(x, W, rows, f, tickClear)}</g>`;
  }).join('');

  const defs = gid ? `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${lead.color};stop-opacity:.3"/><stop offset="1" style="stop-color:${lead.color};stop-opacity:0"/></linearGradient></defs>` : '';
  // A legend chip per extra line (and the bad case) under the chart.
  const chip = (name, color, style, faint) => `<span class="ch-chip${faint ? ' ch-faint' : ''}"><i style="border-top-color:${color};border-top-style:${style}"></i>${escapeText(name)}</span>`;
  const legend = extras.length || badD
    ? `<div class="ch-legend">${extras.map((e) => chip(e.label, e.color, e.dash ? 'dashed' : 'solid', e.faint)).join('')}${badD ? chip('Bad case', lead.color, 'dotted', false) : ''}</div>` : '';
  return `<svg class="chart line-chart${single ? '' : ' multi-line'}" viewBox="0 0 ${W} ${H}" data-fit="${escapeText(label)}" data-series="${escapeText(JSON.stringify(names))}" role="group" aria-label="${escapeText(label)}">${defs}${future}${grid}${floorZone}${today}${todayMark}`
    + `${drawn.map((d) => d.band).join('')}${drawn.map((d) => d.area).join('')}${goal}${floorLine}${extraLines}${badLine}${drawn.map((d) => d.lines).join('')}${marks}${lowMark}${badges}${drawn.map((d) => d.end).join('')}${labels}${hovers}</svg>${legend}`;
}

// A value over time (e.g. savings at the end of each month): a smooth line over a
// soft gradient, round gridlines, and a hover card with the exact figure.
// Options (all optional):
//   label   name for screen readers, and the key the drawing width is measured by
//   color   line colour (a CSS variable); width/height the drawing size; axis(v) short grid amounts
//   band    [{ low, high }] per point (or null): a soft "likely" range behind the line
//   split   index of the last actual point: dashed after it (0 = all forecast), a "Today" tick
//           there; points with snap === false are dashed too
//   markers [{ i, label, kind, badge? }] kind income | bill | buy | event | goal | milestone: a dot on
//           the line at point i; a milestone's `badge` ("250k · in 1 mo") shows in a pill above it;
//           kind estimate = an expected (not yet confirmed) income, a hollow dot; save = money put
//           aside, a small muted dot with a down arrow
//   yAxis   true: amount labels on the round grid lines (3-4), from axis(v) or fmt(v, { compact: true })
//   today   'YYYY-MM-DD': a "Today" line at the point with that date (or the last one before it);
//           points without dates: at the first point
//   floor   { value, label? }: a dashed level with the area under it tinted, named at the right
//           ("Floor 12k"; default "Floor " + fmt(value, { compact: true }))
//   lowest  true: a dot and a pill at the lowest point "7 567 · 16 Dec"; lowestNote is appended
//   extra   [{ points, label, color, dash, faint }]: more lines on the same scale (points: numbers
//           or { value }, one per point), each with a legend chip under the chart and a hover row
//   bad     [values] (or points carrying `bad`): a thin dotted "bad case" line
// The extras add a <div class="ch-legend"> after the <svg> when extra or bad is given.
export function lineChart(points, fmt, { color = 'var(--gold)', label = 'Savings over time', width = 620, height = 170, axis = null, band = null, split = null, markers = null, yAxis = false, today = null, floor = null, lowest = false, lowestNote = '', extra = null, bad = null, primary = 'Value' } = {}) {
  if (!points?.length) return '';
  const [W, H] = fitSize(label, width, height);
  return plotLines([{ name: '', color, points, band }], fmt, { W, H, top: 26, bottom: 22, label, axis, split, markers, single: true }, { yAxis, today, floor, lowest, lowestNote, extra, bad, primary });
}

// Several lines over the same months (Plan → Future: as now and up to two plans).
// series: [{ name, color, points: [{ label, value, date? }], dash, band? }], all the same length.
// Same options as lineChart (label, width, height, axis, split, markers; markers sit on the first line), plus:
//   zero    true (default): the scale includes 0; 'auto': starts near the lines when they are far above 0
//   target  { value, label }: a dashed level line (e.g. your money goal)
//   stack   true: each series is stacked on the ones before (areas), markers on the top edge;
//           points may carry `tick` (x label text) and `major` (kept first when thinning)
export function multiLineChart(series, fmt, { width = 760, height = 220, label = 'Lines over time', axis = null, split = null, markers = null, zero = true, target = null, stack = false } = {}) {
  const list = (series || []).filter((x) => x.points?.length);
  if (!list.length) return '';
  const [W, H] = fitSize(label, width, height);
  return plotLines(list, fmt, { W, H, top: 22, bottom: 22, label, axis, split, markers, single: false, zero, target, stack });
}

// Interactive Cash Flow Sankey Diagram.
// Visualizes money entering from income sources, splitting across smart jars
// (70/10/10/10 or custom), and branching out into expense categories and net savings.
export function sankeyChart(data, fmt, { mode = 'jars', width = 760, height = 360 } = {}) {
  if (mode === 'detailed') return sankeyDetailed(data, fmt, { width, height: Math.max(height, 440) });
  const { income = 0, expense = 0, sources = [], jars = [], categories = [] } = data || {};
  const totalInflow = Math.max(income, expense);
  if (!totalInflow || totalInflow <= 0) {
    return `<div class="chart-empty muted" style="padding:48px 16px;text-align:center;">No cash flow recorded for this period yet.</div>`;
  }

  const W = width || 760;
  const H = height || 360;
  const padTop = 32;
  const padBottom = 26;
  const plotH = H - padTop - padBottom;
  const nodeW = 12;
  const minH = 10;
  const gap = 12;

  // 1. Prepare Columns and Nodes
  // Col 0: Inflows
  const srcNodes = [];
  const deficit = Math.max(0, expense - income);
  if (sources.length) {
    for (const s of sources) {
      if (s.amount > 0) {
        srcNodes.push({
          id: s.id,
          name: s.name,
          amount: s.amount,
          type: 'source',
          color: s.color || 'var(--income)',
        });
      }
    }
  }
  if (deficit > 0) {
    srcNodes.push({
      id: '_reserves',
      name: 'Reserves / Deficit',
      amount: deficit,
      type: 'source',
      color: 'var(--warn)',
    });
  }
  if (!srcNodes.length) {
    srcNodes.push({
      id: '_reserves',
      name: 'Reserves / Cash',
      amount: totalInflow,
      type: 'source',
      color: 'var(--chart-bar)',
    });
  }

  // Outflows (Expenses + Kept)
  const outNodes = [];
  const sortedCats = [...categories].filter((c) => c.amount > 0).sort((a, b) => b.amount - a.amount);
  const topCats = sortedCats.slice(0, 6);
  const restCats = sortedCats.slice(6);
  for (const c of topCats) {
    outNodes.push({
      id: c.id,
      name: c.name,
      amount: c.amount,
      jarId: c.jarId,
      type: 'category',
      color: c.color || 'var(--expense)',
    });
  }
  if (restCats.length) {
    const restAmt = restCats.reduce((sum, c) => sum + c.amount, 0);
    outNodes.push({
      id: '_other_expenses',
      name: `Other (${restCats.length})`,
      amount: restAmt,
      type: 'category',
      color: 'var(--chart-bar)',
    });
  }
  const netKept = Math.max(0, income - expense);
  if (netKept > 0) {
    outNodes.push({
      id: '_kept',
      name: 'Kept in Safe',
      amount: netKept,
      type: 'kept',
      color: 'var(--gold)',
    });
  }

  function layoutCol(nodes, x) {
    const n = nodes.length;
    if (!n) return;
    const totalVal = nodes.reduce((a, b) => a + b.amount, 0) || 1;
    const totalGap = (n - 1) * gap;
    const availH = Math.max(n * minH, plotH - totalGap);
    const colH = availH + totalGap;
    let currY = padTop + (colH < plotH ? (plotH - colH) / 2 : 0);

    for (const node of nodes) {
      const rawH = (node.amount / totalVal) * availH;
      node.h = Math.max(minH, rawH);
      node.x = x;
      node.y = currY;
      node.outY = currY;
      node.inY = currY;
      currY += node.h + gap;
    }
  }

  const gradients = [];
  const links = [];

  function addLink(source, target, amount) {
    if (!source || !target || amount <= 0) return;
    const linkId = `sankey-g-${links.length}`;
    gradients.push({
      id: linkId,
      fromColor: source.color || 'var(--income)',
      toColor: target.color || 'var(--expense)',
    });
    links.push({ source, target, amount, gradId: linkId });
  }

  let jarNodes = null;
  const colX = mode === 'jars' && jars.length
    ? [120, Math.round(W / 2 - nodeW / 2), W - 140]
    : [140, W - 150];

  if (mode === 'jars' && jars.length) {
    jarNodes = jars.map((j, i) => {
      const amt = Math.max(1, Math.round(totalInflow * (j.pct / 100)));
      return {
        id: j.id,
        name: j.name,
        emoji: j.emoji || '🫙',
        pct: j.pct,
        amount: amt,
        savings: j.savings,
        type: 'jar',
        color: j.savings ? 'var(--gold)' : (j.color || `var(--c${(i % 8) + 1})`),
      };
    });

    const jarSum = jarNodes.reduce((a, b) => a + b.amount, 0);
    const diff = totalInflow - jarSum;
    if (diff !== 0 && jarNodes.length) {
      jarNodes[0].amount += diff;
    }

    layoutCol(srcNodes, colX[0]);
    layoutCol(jarNodes, colX[1]);
    layoutCol(outNodes, colX[2]);

    // Connect Sources -> Jars
    for (const s of srcNodes) {
      for (const j of jarNodes) {
        const flow = Math.round(s.amount * (j.amount / totalInflow));
        if (flow > 0) addLink(s, j, flow);
      }
    }

    // Connect Jars -> Outflows
    const catsByJar = new Map();
    for (const out of outNodes) {
      if (out.type === 'category' && out.jarId) {
        const list = catsByJar.get(out.jarId) || [];
        list.push(out);
        catsByJar.set(out.jarId, list);
      }
    }
    const keptNode = outNodes.find((n) => n.id === '_kept');

    for (const j of jarNodes) {
      const jarCats = catsByJar.get(j.id) || [];
      const spentInJar = jarCats.reduce((a, b) => a + b.amount, 0);
      for (const c of jarCats) {
        addLink(j, c, c.amount);
      }
      if (j.savings) {
        if (keptNode) addLink(j, keptNode, j.amount);
      } else {
        const unspent = Math.max(0, j.amount - spentInJar);
        if (unspent > 0 && keptNode) {
          addLink(j, keptNode, unspent);
        }
      }
    }

    // Any remaining categories not assigned to a jar
    for (const out of outNodes) {
      if (out.inY === out.y && out.id !== '_kept') {
        const targetJar = jarNodes.find((j) => !j.savings) || jarNodes[0];
        if (targetJar) addLink(targetJar, out, out.amount);
      }
    }
  } else {
    layoutCol(srcNodes, colX[0]);
    layoutCol(outNodes, colX[1]);

    for (const s of srcNodes) {
      for (const o of outNodes) {
        const flow = Math.round(s.amount * (o.amount / totalInflow));
        if (flow > 0) addLink(s, o, flow);
      }
    }
  }

  // Generate ribbon paths
  const ribbonPaths = links.map(({ source, target, amount, gradId }) => {
    const srcThick = Math.max(1, (amount / source.amount) * source.h);
    const tgtThick = Math.max(1, (amount / target.amount) * target.h);

    const y0 = source.outY;
    const y1 = Math.min(source.y + source.h, y0 + srcThick);
    source.outY = y1;

    const y2 = target.inY;
    const y3 = Math.min(target.y + target.h, y2 + tgtThick);
    target.inY = y3;

    const x0 = source.x + nodeW;
    const x1 = target.x;
    const cx = (x0 + x1) / 2;

    const d = `M ${x0.toFixed(1)} ${y0.toFixed(1)} `
      + `C ${cx.toFixed(1)} ${y0.toFixed(1)}, ${cx.toFixed(1)} ${y2.toFixed(1)}, ${x1.toFixed(1)} ${y2.toFixed(1)} `
      + `L ${x1.toFixed(1)} ${y3.toFixed(1)} `
      + `C ${cx.toFixed(1)} ${y3.toFixed(1)}, ${cx.toFixed(1)} ${y1.toFixed(1)}, ${x0.toFixed(1)} ${y1.toFixed(1)} Z`;

    const tip = `${escapeText(source.name)} → ${escapeText(target.name)}: ${escapeText(fmt(amount))}`;
    return `<path class="sankey-ribbon" data-source-id="${escapeText(source.id)}" data-target-id="${escapeText(target.id)}" d="${d}" fill="url(#${gradId})"><title>${tip}</title></path>`;
  }).join('');

  // Node rects & labels
  const leftSvg = srcNodes.map((n) => {
    const tip = `${escapeText(n.name)}: ${escapeText(fmt(n.amount))}`;
    return `<g class="sankey-node" data-node-id="${escapeText(n.id)}" ${n.id === '_reserves' ? '' : `data-act="rep-cat" data-cat="${escapeText(n.id)}" data-type="income"`} tabindex="0">
      <title>${tip}</title>
      <rect x="${n.x.toFixed(1)}" y="${n.y.toFixed(1)}" width="${nodeW}" height="${n.h.toFixed(1)}" rx="3" fill="${n.color}"/>
      <text x="${(n.x - 8).toFixed(1)}" y="${(n.y + n.h / 2).toFixed(1)}" text-anchor="end" class="sankey-label">
        <tspan class="sankey-name" x="${(n.x - 8).toFixed(1)}" dy="-2">${escapeText(n.name)}</tspan>
        <tspan class="sankey-val" x="${(n.x - 8).toFixed(1)}" dy="12">${escapeText(fmt(n.amount))}</tspan>
      </text>
    </g>`;
  }).join('');

  const centerSvg = (jarNodes ? jarNodes.map((n) => {
    const tip = `${escapeText(n.name)} (${n.pct}%): ${escapeText(fmt(n.amount))}`;
    return `<g class="sankey-node" data-node-id="${escapeText(n.id)}" tabindex="0">
      <title>${tip}</title>
      <rect x="${n.x.toFixed(1)}" y="${n.y.toFixed(1)}" width="${nodeW}" height="${n.h.toFixed(1)}" rx="3" fill="${n.color}"/>
      <text x="${(n.x + nodeW / 2).toFixed(1)}" y="${(n.y + n.h / 2).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" class="sankey-center-label">
        <tspan class="sankey-name">${escapeText(n.emoji)} ${escapeText(n.name)}</tspan>
        <tspan class="sankey-val" x="${(n.x + nodeW / 2).toFixed(1)}" dy="12">${escapeText(fmt(n.amount))} (${n.pct}%)</tspan>
      </text>
    </g>`;
  }).join('') : '');

  const rightSvg = outNodes.map((n) => {
    const tip = `${escapeText(n.name)}: ${escapeText(fmt(n.amount))}`;
    const act = n.type === 'category' && n.id !== '_other_expenses' ? `data-act="rep-drill" data-cat="${escapeText(n.id)}"` : '';
    return `<g class="sankey-node" data-node-id="${escapeText(n.id)}" ${act} tabindex="0">
      <title>${tip}</title>
      <rect x="${n.x.toFixed(1)}" y="${n.y.toFixed(1)}" width="${nodeW}" height="${n.h.toFixed(1)}" rx="3" fill="${n.color}"/>
      <text x="${(n.x + nodeW + 8).toFixed(1)}" y="${(n.y + n.h / 2).toFixed(1)}" text-anchor="start" class="sankey-label">
        <tspan class="sankey-name" x="${(n.x + nodeW + 8).toFixed(1)}" dy="-2">${escapeText(n.name)}</tspan>
        <tspan class="sankey-val" x="${(n.x + nodeW + 8).toFixed(1)}" dy="12">${escapeText(fmt(n.amount))}</tspan>
      </text>
    </g>`;
  }).join('');

  const headers = jarNodes ? `
    <text x="${(colX[0] + nodeW / 2).toFixed(1)}" y="16" text-anchor="middle" class="sankey-col-hdr">INCOME SOURCES</text>
    <text x="${(colX[1] + nodeW / 2).toFixed(1)}" y="16" text-anchor="middle" class="sankey-col-hdr">SMART JARS</text>
    <text x="${(colX[2] + nodeW / 2).toFixed(1)}" y="16" text-anchor="middle" class="sankey-col-hdr">SPENDING &amp; SAVINGS</text>
  ` : `
    <text x="${(colX[0] + nodeW / 2).toFixed(1)}" y="16" text-anchor="middle" class="sankey-col-hdr">INFLOWS</text>
    <text x="${(colX[1] + nodeW / 2).toFixed(1)}" y="16" text-anchor="middle" class="sankey-col-hdr">OUTFLOWS &amp; SAVINGS</text>
  `;

  const gradDefs = gradients.map((g) => `
    <linearGradient id="${g.id}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${g.fromColor}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="${g.toColor}" stop-opacity="0.45"/>
    </linearGradient>
  `).join('');

  return `<svg class="chart sankey-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cash flow flowchart">
    <defs>${gradDefs}</defs>
    ${headers}
    <g class="sankey-ribbons">${ribbonPaths}</g>
    <g class="sankey-nodes">${leftSvg}${centerSvg}${rightSvg}</g>
  </svg>`;
}

// "Detailed": income sources -> categories -> subcategories, so the flow ends
// where the money really went (Food › Cafés & coffee). Categories and
// subcategories open the drill-down in Reports.
function sankeyDetailed(data, fmt, { width = 760, height = 440 } = {}) {
  const { income = 0, expense = 0, sources = [], categories = [], subs = [] } = data || {};
  const total = Math.max(income, expense);
  if (!total) return `<div class="chart-empty muted" style="padding:48px 16px;text-align:center;">No cash flow recorded for this period yet.</div>`;
  const W = width;
  const H = height;
  const padTop = 30;
  const plotH = H - padTop - 18;
  const nodeW = 12;
  const minH = 6;
  const gap = 7;
  const colX = [118, Math.round(W * 0.47), W - 178];

  const left = sources.filter((x) => x.amount > 0).map((x) => ({ ...x, kind: 'source' }));
  if (expense > income) left.push({ id: '_reserves', name: 'Reserves / Deficit', amount: expense - income, color: 'var(--warn)', kind: 'source' });
  if (!left.length) left.push({ id: '_reserves', name: 'Reserves / Cash', amount: total, color: 'var(--chart-bar)', kind: 'source' });

  // Middle: the biggest categories (the rest folded together), and what was kept.
  const cats = [...categories].filter((c) => c.amount > 0).sort((a, b) => b.amount - a.amount);
  const shown = cats.slice(0, 7);
  const rest = cats.slice(7);
  const mid = shown.map((c) => ({ ...c, kind: 'category' }));
  if (rest.length) mid.push({ id: '_rest', name: `Other (${rest.length})`, amount: rest.reduce((a, c) => a + c.amount, 0), color: 'var(--chart-bar)', kind: 'rest' });
  if (income > expense) mid.push({ id: '_kept', name: 'Kept', amount: income - expense, color: 'var(--gold)', kind: 'kept' });

  // Right: the biggest subcategories of the shown categories; the rest of each
  // category flows into one "Everything else" node.
  const shownIds = new Set(shown.map((c) => c.id));
  const candidates = subs.filter((x) => x.amount > 0 && shownIds.has(x.parent)).sort((a, b) => b.amount - a.amount);
  const right = candidates.slice(0, 13).map((x) => ({ ...x, kind: 'sub' }));
  const leftover = new Map();
  for (const x of candidates.slice(13)) leftover.set(x.parent, (leftover.get(x.parent) || 0) + x.amount);
  const restAmt = [...leftover.values()].reduce((a, b) => a + b, 0) + (rest.length ? mid.find((m) => m.id === '_rest').amount : 0);
  if (restAmt > 0) right.push({ id: '_more', name: 'Everything else', amount: restAmt, color: 'var(--chart-bar)', kind: 'more' });
  // Order the right column by category, so ribbons cross less.
  const catOrder = new Map(mid.map((m, i) => [m.id, i]));
  right.sort((a, b) => (catOrder.get(a.parent) ?? 99) - (catOrder.get(b.parent) ?? 99) || b.amount - a.amount);

  const layout = (nodes, x) => {
    const sum = nodes.reduce((a, n) => a + n.amount, 0) || 1;
    const avail = Math.max(nodes.length * minH, plotH - (nodes.length - 1) * gap);
    let y = padTop;
    for (const n of nodes) { n.h = Math.max(minH, (n.amount / sum) * avail); n.x = x; n.y = y; n.inY = y; n.outY = y; y += n.h + gap; }
  };
  layout(left, colX[0]);
  layout(mid, colX[1]);
  layout(right, colX[2]);

  const links = [];
  const link = (a, b, amount) => { if (a && b && amount > 0) links.push({ a, b, amount }); };
  for (const sNode of left) for (const m of mid) link(sNode, m, Math.round(sNode.amount * (m.amount / total)));
  const moreNode = right.find((n) => n.id === '_more');
  for (const m of mid) {
    if (m.kind === 'kept') continue;
    if (m.kind === 'rest') { link(m, moreNode, m.amount); continue; }
    for (const r of right) if (r.parent === m.id) link(m, r, r.amount);
    link(m, moreNode, leftover.get(m.id) || 0);
  }
  const grads = [];
  const ribbons = links.map(({ a, b, amount }, i) => {
    const t0 = Math.max(1, (amount / a.amount) * a.h);
    const t1 = Math.max(1, (amount / b.amount) * b.h);
    const y0 = a.outY; const y1 = Math.min(a.y + a.h, y0 + t0); a.outY = y1;
    const y2 = b.inY; const y3 = Math.min(b.y + b.h, y2 + t1); b.inY = y3;
    const x0 = a.x + nodeW; const x1 = b.x; const cx = (x0 + x1) / 2;
    const id = `sk-d-${i}`;
    grads.push(`<linearGradient id="${id}" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="${a.color}" stop-opacity="0.45"/><stop offset="100%" stop-color="${b.color}" stop-opacity="0.45"/></linearGradient>`);
    const d = `M ${x0.toFixed(1)} ${y0.toFixed(1)} C ${cx.toFixed(1)} ${y0.toFixed(1)}, ${cx.toFixed(1)} ${y2.toFixed(1)}, ${x1.toFixed(1)} ${y2.toFixed(1)} L ${x1.toFixed(1)} ${y3.toFixed(1)} C ${cx.toFixed(1)} ${y3.toFixed(1)}, ${cx.toFixed(1)} ${y1.toFixed(1)}, ${x0.toFixed(1)} ${y1.toFixed(1)} Z`;
    return `<path class="sankey-ribbon" data-source-id="${escapeText(a.id)}" data-target-id="${escapeText(b.id)}" d="${d}" fill="url(#${id})"><title>${escapeText(a.name)} → ${escapeText(b.name)}: ${escapeText(fmt(amount))}</title></path>`;
  }).join('');

  const node = (n, side) => {
    const act = n.kind === 'source' && n.id !== '_reserves' ? `data-act="rep-cat" data-cat="${escapeText(n.id)}" data-type="income"`
      : n.kind === 'category' ? `data-act="rep-drill" data-cat="${escapeText(n.id)}"`
        : n.kind === 'sub' && !String(n.id).startsWith('__none') ? `data-act="rep-drill" data-cat="${escapeText(n.parent)}" data-sub="${escapeText(n.id)}"`
          : n.kind === 'sub' ? `data-act="rep-drill" data-cat="${escapeText(n.parent)}"` : '';
    const name = `${n.emoji ? `${n.emoji} ` : ''}${n.name}`;
    const small = n.h < 15;
    const lx = side === 'left' ? n.x - 7 : n.x + nodeW + 7;
    const anchor = side === 'left' ? 'end' : 'start';
    const label = side === 'mid'
      ? `<text x="${(n.x + nodeW + 6).toFixed(1)}" y="${(n.y + n.h / 2 + 4).toFixed(1)}" class="sankey-mid-label"><tspan class="sankey-name">${escapeText(name)}</tspan><tspan class="sankey-val" dx="5">${escapeText(fmt(n.amount))}</tspan></text>`
      : `<text x="${lx.toFixed(1)}" y="${(n.y + n.h / 2 + (small ? 4 : 0)).toFixed(1)}" text-anchor="${anchor}" class="sankey-label"><tspan class="sankey-name" x="${lx.toFixed(1)}" ${small ? '' : 'dy="-2"'}>${escapeText(name)}</tspan>${small ? `<tspan class="sankey-val" dx="5">${escapeText(fmt(n.amount))}</tspan>` : `<tspan class="sankey-val" x="${lx.toFixed(1)}" dy="12">${escapeText(fmt(n.amount))}</tspan>`}</text>`;
    return `<g class="sankey-node" data-node-id="${escapeText(n.id)}" ${act} tabindex="0"><title>${escapeText(name)}: ${escapeText(fmt(n.amount))}</title>
      <rect x="${n.x.toFixed(1)}" y="${n.y.toFixed(1)}" width="${nodeW}" height="${n.h.toFixed(1)}" rx="3" fill="${n.color}"/>${label}</g>`;
  };
  const hdr = (x, t) => `<text x="${(x + nodeW / 2).toFixed(1)}" y="15" text-anchor="middle" class="sankey-col-hdr">${t}</text>`;
  return `<svg class="chart sankey-chart sankey-detailed" viewBox="0 0 ${W} ${H}" role="img" aria-label="Detailed cash flow: income, categories and subcategories">
    <defs>${grads.join('')}</defs>
    ${hdr(colX[0], 'INCOME')}${hdr(colX[1], 'CATEGORIES')}${hdr(colX[2], 'SUBCATEGORIES')}
    <g class="sankey-ribbons">${ribbons}</g>
    <g class="sankey-nodes">${left.map((n) => node(n, 'left')).join('')}${mid.map((n) => node(n, 'mid')).join('')}${right.map((n) => node(n, 'right')).join('')}</g>
  </svg>`;
}

// Keep direct category links. A select also reaches small ribbons on touch screens.
export function bindSankeyHover(root) {
  for (const chart of root.querySelectorAll('.rep-sankey-wrap svg')) {
    const wrap = chart.parentElement;
    if (wrap.nextElementSibling?.matches('.flow-reader')) continue;
    const nodes = [...chart.querySelectorAll('.mf-node,.sankey-node')];
    const paths = [...chart.querySelectorAll('.sankey-ribbon')];
    const items = [...nodes,...paths];
    if (!items.length) continue;
    chart.setAttribute('role','group');
    // Limit long names and amounts to their own column. Full text remains
    // available through the selector and the live readout.
    for (const label of chart.querySelectorAll('.mf-name,.mf-amt')) {
      const x = Number(label.getAttribute('x'));
      const room = (label.getAttribute('text-anchor') === 'end' ? x : chart.viewBox.baseVal.width - x) - 4;
      if (room > 0 && label.getComputedTextLength() > room) {
        label.setAttribute('lengthAdjust','spacingAndGlyphs');
        label.setAttribute('textLength',room);
      }
    }
    const panel = document.createElement('div');
    panel.className = 'flow-reader';
    panel.innerHTML = `<select aria-label="Trace money flow"><option value="">All flows</option></select>
      <button class="chip" type="button" hidden>Open records</button><output></output>`;
    const select = panel.querySelector('select');
    const open = panel.querySelector('button');
    const output = panel.querySelector('output');
    const describe = el => el.querySelector('title').textContent;
    const hint = paths.length ? 'Choose a category or ribbon. Connections show allocations, not individual transfers.'
      : 'Choose a flow to highlight its share of the total.';
    items.forEach((el,i) => {
      const text = describe(el);
      select.add(new Option(text,String(i)));
      if (i >= nodes.length) return;
      el.setAttribute('tabindex','0');
      el.setAttribute('role','button');
      el.setAttribute('aria-label',text);
    });
    const pinned = () => items[select.value];
    function show(item) {
      const connected = new Set();
      for (const path of paths) {
        const {sourceId,targetId} = path.dataset;
        const id = item?.dataset.nodeId;
        const on = path === item || (id != null && (sourceId === id || targetId === id));
        path.classList.toggle('highlight',on);
        path.classList.toggle('dimmed',!!item && !on);
        if (on) { connected.add(sourceId); connected.add(targetId); }
      }
      for (const node of nodes) {
        const on = node === item || connected.has(node.dataset.nodeId);
        node.classList.toggle('highlight',on);
        node.classList.toggle('flow-muted',!!item && !on);
      }
      output.textContent = item ? describe(item) : hint;
      open.hidden = !pinned()?.dataset.act;
    }
    function pin(item) {
      select.value = item === pinned() ? '' : String(items.indexOf(item));
      show(pinned());
    }
    const find = e => e.target.closest('.mf-node,.sankey-node,.sankey-ribbon');
    select.onchange = () => show(pinned());
    open.onclick = () => pinned()?.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    chart.onmouseover = e => show(find(e) || pinned());
    chart.addEventListener('focusin',e => show(find(e) || pinned()));
    chart.onmouseleave = () => show(pinned());
    chart.addEventListener('focusout',() => show(pinned()));
    chart.onclick = e => {
      const item = find(e);
      if (item && !item.dataset.act) pin(item);
    };
    chart.onkeydown = e => {
      if (!find(e) || !['Enter',' '].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      find(e).dispatchEvent(new MouseEvent('click',{bubbles:true}));
    };
    show();
    wrap.after(panel);
  }
}

// Build rows only when requested. Use the same points and labels as the visible
// chart, so zoomed dates, forecast notes and privacy agree with the drawing.
export function chartDetails(chart, money) {
  if (chart.hasAttribute('data-details')) return;
  const points = [...chart.querySelectorAll('.chart-point,.ch-click')];
  if (!points.length) return;
  chart.setAttribute('data-details','');
  chart.setAttribute('role','group');
  const line = points[0].matches('.chart-point');
  const canRead = line && !points[0].dataset.act;
  if (canRead) {
    for (const p of points.slice(1)) p.setAttribute('tabindex','-1');
  }
  const panel = document.createElement('div');
  panel.className = 'chart-access';
  panel.innerHTML = `${canRead ? '<button type="button" class="chip">Explore</button>' : ''}
    <button type="button" class="chip" aria-expanded="false">View table</button>`;
  const button = panel.lastElementChild;
  if (canRead) panel.firstElementChild.onclick = () => {
    const point = chart.querySelector('[tabindex="0"].chart-point');
    point.focus({preventScroll:true});
    chart.nextElementSibling.querySelector('input')?.focus({preventScroll:true});
    chart.nextElementSibling.scrollIntoView({block:'nearest'});
  };
  const box = chart.closest('.plan-chart');
  const anchor = box?.nextElementSibling?.matches('.plan-flow') ? box.nextElementSibling : box || chart;
  anchor.after(panel);
  button.onclick = () => {
    const old = panel.querySelector('.chart-table');
    button.setAttribute('aria-expanded',String(!old));
    button.textContent = old ? 'View table' : 'Hide table';
    if (old) { old.remove(); return; }
    const names = points[0].dataset.values ? JSON.parse(chart.dataset.series) : [];
    const notes = points.some(p => p.dataset.notes);
    const headings = names.length ? ['Period', ...names, ...(notes ? ['Notes'] : [])] : ['Period','Details'];
    const rows = points.map((p,i) => {
      const label = p.getAttribute('aria-label');
      const split = label.indexOf(': ');
      const cells = names.length ? [p.dataset.when,...valuesOf(p).map(v => Number.isFinite(v) ? money(v) : '—'),
        ...(notes ? [p.dataset.notes] : [])] : split < 0 ? [i+1,label] : [label.slice(0,split),label.slice(split+2)];
      const first = line ? escapeText(cells[0]) : `<button type="button" data-row="${i}">${escapeText(cells[0])}</button>`;
      return `<tr><th scope="row">${first}</th>${cells.slice(1).map(c => `<td>${escapeText(c)}</td>`).join('')}</tr>`;
    });
    panel.insertAdjacentHTML('beforeend',`<div class="chart-table" tabindex="0" role="region" aria-label="Chart data">
      <table><caption>${escapeText(chart.getAttribute('aria-label'))}</caption>
      <thead><tr>${headings.map(h => `<th scope="col">${escapeText(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>`);
    const table = panel.lastElementChild;
    table.onclick = e => {
      const link = e.target.closest('[data-row]');
      if (link) points[link.dataset.row].dispatchEvent(new MouseEvent('click',{bubbles:true}));
    };
    table.focus({preventScroll:true});
    table.scrollIntoView({block:'nearest'});
  };
}

// Delegate so charts replaced by sliders and route changes work immediately.
// Plan has its own detailed reader and range control.
export function chartChanges(from, to) {
  return from.map((v,i) => Number.isSafeInteger(v) && Number.isSafeInteger(to[i]) ? to[i] - v : null);
}

export function rangeExtremes(rows, start, end, series) {
  let low, high;
  for (let i = Math.min(start,end); i <= Math.max(start,end); i++) {
    const v = rows[i][series];
    if (!Number.isSafeInteger(v)) continue;
    if (low == null || v < rows[low][series]) low = i;
    if (high == null || v > rows[high][series]) high = i;
  }
  return low == null ? null : {low,high};
}

const valuesOf = point => JSON.parse(point.dataset.values);

function explore(chart, reader, point, money, points, rows) {
  const at = points.indexOf(point);
  const slider = reader.querySelector('input');
  slider.max = points.length - 1;
  slider.value = at;
  slider.setAttribute('aria-valuetext', point.getAttribute('aria-label'));
  slider.hidden = points.length < 2;
  const tools = reader.querySelector('.line-range');
  tools.hidden = !rows || points.length < 2;
  if (tools.hidden) return;
  const pin = points.findIndex(p => p.hasAttribute('data-pin'));
  const start = pin < 0 ? 0 : Math.min(pin,at);
  const end = pin < 0 ? points.length - 1 : Math.max(pin,at);
  const band = chart.querySelector('.line-selection');
  if (pin < 0) band?.remove();
  else {
    const rect = band || document.createElementNS(chart.namespaceURI, 'rect');
    const x = i => Number(points[i].querySelector('.point-guide').getAttribute('x1'));
    rect.setAttribute('class','line-selection');
    rect.setAttribute('x', x(start));
    rect.setAttribute('width', x(end) - x(start));
    rect.setAttribute('height', point.querySelector('.point-hit').getAttribute('height'));
    if (!band) points[0].before(rect);
  }
  tools.querySelector('small').textContent = pin < 0 ? 'Whole chart' : 'Selected range';
  const series = tools.querySelector('select').selectedIndex;
  const bounds = rangeExtremes(rows,start,end,series);
  for (const key of ['low','high']) {
    const btn = tools.querySelector('.line-' + key);
    const i = bounds?.[key];
    btn.disabled = i == null;
    btn.dataset.jump = i ?? '';
    const label = key === 'low' ? 'Low' : 'High';
    btn.textContent = i == null ? label + ' —' : `${label}  ${money(rows[i][series])} · ${points[i].dataset.when}`;
  }
}

function comparison(chart, reader, point, money) {
  const pin = chart.querySelector('[data-pin]');
  const button = reader.querySelector('[data-compare]');
  const result = reader.querySelector('.line-diff');
  button.hidden = !point.dataset.values || !chart.querySelector('.chart-point + .chart-point');
  button.textContent = pin ? 'Clear comparison' : 'Compare from here';
  result.replaceChildren();
  if (!pin) return;
  if (pin === point) {
    result.textContent = `Pinned ${pin.dataset.when}. Choose a second point or use the arrows.`;
    return;
  }
  const names = JSON.parse(chart.dataset.series);
  const from = valuesOf(pin), to = valuesOf(point);
  const rows = chartChanges(from,to).map((change,i) => {
    const amount = v => Number.isSafeInteger(v) ? escapeText(money(v)) : '—';
    return `<div><strong>${escapeText(names[i])}</strong><span>${amount(from[i])} → ${amount(to[i])}</span>
      <b>${change == null ? 'Unavailable' : escapeText(money(change,{sign:true}))}</b></div>`;
  });
  result.innerHTML = `<strong>${escapeText(pin.dataset.when)} → ${escapeText(point.dataset.when)}</strong>${rows.join('')}`;
}

export function bindLineReader(root, money) {
  const pointFor = target => target.closest('.line-chart .chart-point:not([data-act])');
  function read(point) {
    const chart = point.closest('svg');
    for (const p of chart.querySelectorAll('.chart-point')) {
      p.setAttribute('tabindex', p === point ? '0' : '-1');
      p.toggleAttribute('data-reading', p === point);
    }
    let reader = chart.nextElementSibling;
    if (!reader?.matches('.line-reader')) {
      reader = document.createElement('div');
      reader.className = 'line-reader';
      reader.innerHTML = '<button type="button" aria-label="Previous point">‹</button><output></output><button type="button" aria-label="Next point">›</button><button type="button" data-close aria-label="Close chart details">×</button><button type="button" data-compare></button><div class="line-diff" aria-live="polite"></div>';
      const points = [...chart.querySelectorAll('.chart-point')];
      const rows = point.dataset.values ? points.map(valuesOf) : null;
      const names = JSON.parse(chart.dataset.series);
      reader.insertAdjacentHTML('beforeend', `<input type="range" min="0" aria-label="Explore chart points">
        <div class="line-range"><small></small><select aria-label="Line for highs and lows" ${names.length < 2 ? 'hidden' : ''}>
          ${names.map(name => `<option>${escapeText(name)}</option>`).join('')}
        </select><button type="button" class="line-low"></button><button type="button" class="line-high"></button></div>`);
      chart.after(reader);
      reader.updateRange = current => explore(chart,reader,current,money,points,rows);
      reader.querySelector('input').oninput = e => read(points[e.target.value]);
      reader.querySelector('select').onchange = () => reader.updateRange(chart.querySelector('[data-reading]'));
      reader.addEventListener('click', e => {
        const active = chart.querySelector('[data-reading]');
        const btn = e.target.closest('button');
        if (!btn || !active) return;
        if (btn.hasAttribute('data-jump')) { read(points[btn.dataset.jump]); return; }
        if (btn.hasAttribute('data-compare')) {
          const pin = chart.querySelector('[data-pin]');
          if (pin) pin.removeAttribute('data-pin');
          else active.setAttribute('data-pin','');
          read(active);
          return;
        }
        if (btn.hasAttribute('data-close')) { close(active); return; }
        const next = btn === reader.firstElementChild ? active.previousElementSibling : active.nextElementSibling;
        if (next?.matches('.chart-point')) read(next);
      });
    }
    reader.updateRange(point);
    comparison(chart, reader, point, money);
    reader.querySelector('output').textContent = point.getAttribute('aria-label');
    reader.firstElementChild.disabled = !point.previousElementSibling?.matches('.chart-point');
    reader.querySelectorAll('button')[1].disabled = !point.nextElementSibling?.matches('.chart-point');
  }
  function close(point) {
    const reader = point.closest('svg').nextElementSibling;
    if (reader?.matches('.line-reader')) reader.remove();
    point.closest('svg').querySelector('.line-selection')?.remove();
    point.closest('svg').querySelector('[data-pin]')?.removeAttribute('data-pin');
    point.removeAttribute('data-reading');
    point.blur();
    point.closest('svg').nextElementSibling?.querySelector('.chip')?.focus({preventScroll:true});
  }
  root.addEventListener('click', e => {
    const p = pointFor(e.target);
    if (p) read(p);
  });
  root.addEventListener('focusin', e => {
    const p = pointFor(e.target);
    if (p) read(p);
  });
  root.addEventListener('keydown', e => {
    // A bar that opens its records (.ch-click): Enter or Space is a click.
    const bar = e.target.closest?.('.chart .ch-click');
    if (bar && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); bar.dispatchEvent(new MouseEvent('click', { bubbles: true })); return; }
    const p = pointFor(e.target);
    if (!p || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { close(p); return; }
    const points = [...p.closest('svg').querySelectorAll('.chart-point')];
    const index = e.key === 'Home' ? 0 : e.key === 'End' ? points.length - 1 : points.indexOf(p) + (e.key === 'ArrowLeft' ? -1 : 1);
    points[index]?.focus({ preventScroll: true });
  });
}

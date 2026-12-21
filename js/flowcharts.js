// Charts for Reports and Plan beyond lines and bars (drawing only; the numbers come from
// js/repdata.js, js/model.js and the screens):
//   moneyFlowChart  where the money came from and where it went: two sorted columns joined by
//                   one stream, labels outside, no ribbon ever crosses another
//   waterfallHTML   a start, steps up and down, an end (HTML bars: they keep their size on a phone)
//   heatYearHTML    a year of days as small squares, darker = more spent; a day opens its records
//   trendCardsHTML  one small line per category for the last months
// Colours only through the theme tokens.

import { fittedWidth } from './charts.js';
import { monthLabel, MONTHS } from './dates.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f1 = (v) => v.toFixed(1);

/**
 * data: { income, expense, sources: [{ id, name, amount, color }], categories: [{ id, name, amount, color }] }.
 * Left: where it came from (plus "From savings" when more went out than came in). Right: where
 * it went, biggest first, the small ones as "Everything else", then what was kept.
 */
export function moneyFlowChart(data, fmt, { label = 'Money flow', max = 7 } = {}) {
  const { income = 0, expense = 0, sources = [], categories = [] } = data || {};
  const total = Math.max(income, expense);
  if (!(total > 0)) return '<div class="chart-empty muted" style="padding:48px 16px;text-align:center;">No cash flow recorded for this period yet.</div>';
  const W = Math.max(320, Math.round(fittedWidth(label) || 1000));
  const narrow = W < 640;
  const left = sources.filter((s) => s.amount > 0).sort((a, b) => b.amount - a.amount).map((s) => ({ ...s, type: 'income' }));
  const known = left.reduce((a, s) => a + s.amount, 0);
  if (income - known > 0) left.push({ id: '', name: 'Other income', amount: income - known, color: 'var(--income)', type: 'income' });
  if (expense > income) left.push({ id: '', name: 'From savings', amount: expense - income, color: 'var(--muted)', type: '' });
  const cats = categories.filter((c) => c.amount > 0).sort((a, b) => b.amount - a.amount);
  const right = cats.slice(0, max).map((c) => ({ ...c, type: 'expense' }));
  const rest = cats.slice(max).reduce((a, c) => a + c.amount, 0);
  if (rest > 0) right.push({ id: '', name: 'Everything else', amount: rest, color: 'var(--muted)', type: '' });
  if (income > expense) right.push({ id: '', name: 'Kept', amount: income - expense, color: 'var(--gold)', type: 'kept' });

  const rowH = narrow ? 40 : 34;
  const gap = narrow ? 8 : 10;
  const top = 34;
  const H = Math.max(narrow ? 300 : 320, top + Math.max(left.length, right.length) * rowH + 16);
  const plotH = H - top - 12;
  const padL = narrow ? Math.round(W * 0.3) : 210;
  const padR = narrow ? Math.round(W * 0.34) : 250;
  const nodeW = 10;
  const xL = padL;
  const xR = W - padR - nodeW;
  const mid = (xL + xR + nodeW) / 2;
  const trunkW = Math.max(24, (xR - xL) * 0.16);
  const xa = mid - trunkW / 2;
  const xb = mid + trunkW / 2;
  // One scale for everything, so a ribbon is as thick as its amount where it meets the
  // stream. Every name still gets room for its two lines (`slot`), however small the amount.
  const slot = narrow ? 34 : 32;
  const fits = (kk) => [left, right].every((nodes) => nodes.reduce((a, n) => a + Math.max(n.amount * kk, slot), 0) + gap * (nodes.length - 1) <= plotH);
  let k = plotH / total;
  for (let i = 0; i < 40 && !fits(k); i++) k *= 0.93;
  const place = (nodes) => {
    const h = nodes.reduce((a, n) => a + Math.max(n.amount * k, slot), 0) + gap * (nodes.length - 1);
    let y = top + (plotH - h) / 2;
    return nodes.map((n) => {
      const room = Math.max(n.amount * k, slot);
      const bar = Math.max(2, n.amount * k);
      const o = { ...n, y: y + (room - bar) / 2, h: bar };
      y += room + gap;
      return o;
    });
  };
  const L = place(left);
  const R = place(right);
  const trunkTop = top + (plotH - total * k) / 2;
  const ribbon = (x0, y0, x1, y1, h) => {
    const c = (x1 - x0) * 0.5;
    return `M${f1(x0)} ${f1(y0)} C${f1(x0 + c)} ${f1(y0)} ${f1(x1 - c)} ${f1(y1)} ${f1(x1)} ${f1(y1)} L${f1(x1)} ${f1(y1 + h)} C${f1(x1 - c)} ${f1(y1 + h)} ${f1(x0 + c)} ${f1(y0 + h)} ${f1(x0)} ${f1(y0 + h)} Z`;
  };
  const share = (n) => n.amount * 100 < total ? '&lt;1%' : `${Math.round((n.amount / total) * 100)}%`;
  const act = (n) => (n.id && n.type ? ` data-act="rep-cat" data-cat="${esc(n.id)}" data-type="${n.type}" tabindex="0" role="button"` : '');
  const text = (n, x, anchor) => {
    const cy = n.y + n.h / 2;
    const name = narrow && n.name.length > 16 ? `${n.name.slice(0, 15)}…` : n.name;
    return `<text class="mf-name" x="${f1(x)}" y="${f1(cy - 2)}" text-anchor="${anchor}">${esc(name)}</text><text class="mf-amt" x="${f1(x)}" y="${f1(cy + 13)}" text-anchor="${anchor}">${esc(fmt(n.amount))}${narrow ? '' : ' · ' + share(n)}</text>`;
  };
  let ty = trunkTop;
  const leftG = L.map((n) => {
    const d = ribbon(xL + nodeW, n.y, xa, ty, n.amount * k);
    ty += n.amount * k;
    return `<g class="mf-node${n.id && n.type ? ' mf-click' : ''}"${act(n)} style="--c:${esc(n.color || 'var(--income)')}"><title>${esc(n.name)}: ${esc(fmt(n.amount))} · ${share(n)} of total</title><path class="mf-ribbon" d="${d}"/><rect class="mf-bar" x="${f1(xL)}" y="${f1(n.y)}" width="${nodeW}" height="${f1(n.h)}" rx="3"/>${text(n, xL - 10, 'end')}</g>`;
  }).join('');
  ty = trunkTop;
  const rightG = R.map((n) => {
    const d = ribbon(xb, ty, xR, n.y, n.amount * k);
    ty += n.amount * k;
    return `<g class="mf-node${n.type === 'kept' ? ' mf-kept' : ''}${n.id && n.type ? ' mf-click' : ''}"${act(n)} style="--c:${esc(n.color || 'var(--expense)')}"><title>${esc(n.name)}: ${esc(fmt(n.amount))} · ${share(n)} of total</title><path class="mf-ribbon" d="${d}"/><rect class="mf-bar" x="${f1(xR)}" y="${f1(n.y)}" width="${nodeW}" height="${f1(n.h)}" rx="3"/>${text(n, xR + nodeW + 10, 'start')}</g>`;
  }).join('');
  const trunk = `<rect class="mf-trunk" x="${f1(xa)}" y="${f1(trunkTop)}" width="${f1(trunkW)}" height="${f1(total * k)}"/>`;
  const heads = `<text class="mf-head" x="${f1(xL + nodeW)}" y="16" text-anchor="end">Came from</text><text class="mf-head" x="${f1(mid)}" y="16" text-anchor="middle">${esc(fmt(total))}</text><text class="mf-head" x="${f1(xR)}" y="16" text-anchor="start">Went to</text>`;
  return `<svg class="chart money-flow${narrow ? ' narrow' : ''}" viewBox="0 0 ${W} ${H}" data-fit="${esc(label)}" role="group" aria-label="${esc(label)}">${heads}${trunk}${leftG}${rightG}</svg>`;
}

/**
 * steps: [{ kind: 'start' | 'in' | 'out' | 'save' | 'end', label, value, sub?, act? (attributes for a click) }].
 * start/end are levels; the others move the level up (value > 0) or down. `fmt` writes an amount.
 */
export function waterfallHTML(steps, fmt, { label = 'How the amount changes' } = {}) {
  const list = (steps || []).filter(Boolean);
  if (list.length < 2) return '';
  let level = 0;
  const bars = list.map((s) => {
    if (s.kind === 'start' || s.kind === 'end') { level = s.value; return { ...s, lo: Math.min(0, s.value), hi: Math.max(0, s.value) }; }
    const from = level;
    level += s.value;
    return { ...s, lo: Math.min(from, level), hi: Math.max(from, level) };
  });
  const hi = Math.max(1, ...bars.map((b) => b.hi));
  // When every step is small next to the amounts themselves, the scale starts just under
  // the lowest level instead of at zero (marked `cut`), so the steps can be seen.
  const levels = bars.map((b) => (b.kind === 'start' || b.kind === 'end' ? b.value : null)).concat(bars.filter((b) => b.kind !== 'start' && b.kind !== 'end').flatMap((b) => [b.lo, b.hi])).filter((v) => v != null);
  const floorV = Math.min(...levels);
  const cut = floorV > 0 && floorV > hi * 0.6;
  const lo = cut ? floorV - (hi - floorV) * 0.6 : Math.min(0, ...bars.map((b) => b.lo));
  for (const b of bars) if (cut && (b.kind === 'start' || b.kind === 'end')) b.lo = lo;
  const span = hi - lo || 1;
  const pct = (v) => ((v - lo) / span) * 100;
  const cols = bars.map((b) => {
    const sign = b.kind === 'start' || b.kind === 'end' ? (b.value < 0 ? '−' : '') : b.value >= 0 ? '+' : '−';
    const cls = b.kind === 'start' || b.kind === 'end' ? `${b.kind}${b.value < 0 ? ' neg' : ''}` : b.kind === 'save' ? 'save' : b.value >= 0 ? 'in' : 'out';
    const h = Math.max(1.2, pct(b.hi) - pct(b.lo));
    const tag = b.act ? 'button type="button"' : 'div';
    return `<${tag} class="wf-col ${cls}"${b.act ? ` ${b.act}` : ''} title="${esc(`${b.label}: ${sign}${fmt(Math.abs(b.value))}`)}">
      <span class="wf-plot"><i style="bottom:${pct(b.lo).toFixed(2)}%;height:${h.toFixed(2)}%"></i><b style="bottom:calc(${pct(b.hi).toFixed(2)}% + 4px)">${sign}${esc(fmt(Math.abs(b.value)))}</b></span>
      <span class="wf-k">${esc(b.label)}</span>${b.sub ? `<span class="wf-s">${esc(b.sub)}</span>` : ''}
    </${b.act ? 'button' : 'div'}>`;
  }).join('');
  return `<div class="waterfall${cut ? ' cut' : ''}" role="group" aria-label="${esc(label)}" style="--wf-zero:${cut ? '0' : pct(0).toFixed(2)}%">${cols}</div>${cut ? '<p class="wf-note muted small">The bars do not start at zero here, so the small steps can be seen.</p>' : ''}`;
}

/** heat: repdata.yearHeat. A day opens its records (app.js act "day"). */
export function heatYearHTML(heat, fmt) {
  if (!heat?.weeks?.length) return '';
  let shown = '';
  const months = heat.weeks.map((w) => {
    const d = w.find(Boolean);
    const first = w.find((x) => x && x.date.slice(8) <= '07');
    const mm = first ? first.date.slice(5, 7) : '';
    if (!mm || mm === shown) return '<span></span>';
    shown = mm;
    return `<span>${MONTHS[Number(mm) - 1].slice(0, 3)}</span>`;
  }).join('');
  const cols = heat.weeks.map((w) => `<div class="hy-week">${w.map((d) => (!d ? '<i class="none"></i>'
    : d.level < 0 ? '<i class="ahead"></i>'
      : `<button type="button" class="l${d.level}" data-act="day" data-date="${d.date}" title="${esc(`${d.date}: ${d.amount ? fmt(d.amount) : 'nothing spent'}`)}" aria-label="${esc(`${d.date}: ${d.amount ? fmt(d.amount) : 'nothing spent'}`)}"></button>`)).join('')}</div>`).join('');
  return `<div class="heat-year" data-testid="heat-year"><div class="hy-scroll"><div class="hy-months" style="grid-template-columns:repeat(${heat.weeks.length},1fr)">${months}</div><div class="hy-grid">${cols}</div></div>
    <div class="hy-legend muted small"><span>Less</span><i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span>More</span></div></div>`;
}

/** rows: repdata.categoryTrends, each with name, emoji and color added by the screen. */
export function trendCardsHTML(rows, fmt) {
  if (!rows?.length) return '';
  const W = 220;
  const H = 54;
  return `<div class="trend-cards" data-testid="trend-cards">${rows.map((r) => {
    const max = Math.max(1, ...r.months.map((m) => m.amount));
    const n = r.months.length;
    const xy = r.months.map((m, i) => [4 + (i * (W - 8)) / Math.max(1, n - 1), H - 6 - (m.amount / max) * (H - 14)]);
    const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${f1(x)} ${f1(y)}`).join(' ');
    const area = `${line} L${f1(xy.at(-1)[0])} ${H - 2} L${f1(xy[0][0])} ${H - 2} Z`;
    const ch = r.change;
    const word = ch == null ? '' : Math.abs(ch) < 0.05 ? 'steady' : `${ch > 0 ? '▲' : '▼'} ${Math.round(Math.abs(ch) * 100)}%`;
    const tip = r.months.map((m) => `${monthLabel(m.key, true)}: ${fmt(m.amount)}`).join('\n');
    return `<button type="button" class="trend-card" data-act="rep-cat" data-cat="${esc(r.id)}" data-type="expense" style="--c:${esc(r.color || 'var(--gold)')}" title="${esc(tip)}">
      <span class="tc-h"><span class="tc-n">${esc(r.emoji || '')} ${esc(r.name)}</span>${word ? `<em class="${ch == null || Math.abs(ch) < 0.05 ? '' : ch > 0 ? 'up' : 'down'}">${word}</em>` : ''}</span>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="tc-area" d="${area}"/><path class="tc-line" d="${line}"/><circle cx="${f1(xy.at(-1)[0])}" cy="${f1(xy.at(-1)[1])}" r="2.5"/></svg>
      <span class="tc-f"><b>${esc(fmt(r.avg))}</b><small>a month on average</small></span>
      ${r.next != null && r.avg > 0 && Math.abs(r.next - r.avg) / r.avg >= 0.1 ? `<span class="tc-next ${r.next > r.avg ? 'up' : 'down'}">Heading to about ${esc(fmt(r.next))} next month</span>` : ''}
    </button>`;
  }).join('')}</div>`;
}

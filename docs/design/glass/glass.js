/* Glass UI motion and charts. No libraries. Everything hangs on window.Glass. */
(() => {
  const OUT = 'cubic-bezier(.165,.84,.44,1)';      // GSAP power3.out: fast start, soft landing
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ease = t => 1 - (1 - t) ** 4;              // the same curve, for numbers
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const $$ = (q, el) => [...el.querySelectorAll(q)];
  const play = (el, frames, o) => still() ? null : el.animate(frames, { easing: OUT, fill: 'backwards', ...o });

  /* The sliding pill. The edge that leads arrives in .36s; the edge that trails takes .55s and starts slowly,
     so the pill stretches over both items, then snaps shut. Works for menus (copy: true), segments and tab lines. */
  function slide(box, target, { copy = false, animate = true } = {}) {
    let ink = box.querySelector(':scope > .g-ink');
    if (!ink) {
      ink = document.createElement('div'); ink.className = 'g-ink'; ink.setAttribute('aria-hidden', 'true');
      if (copy) for (const n of [...box.children]) {
        const c = document.createElement(n.tagName === 'HR' ? 'hr' : 'span');
        c.className = n.className; c.innerHTML = n.innerHTML; ink.append(c);
      }
      box.append(ink); animate = false;
    }
    const W = ink.offsetWidth, H = ink.offsetHeight, x = target.offsetLeft - ink.offsetLeft, y = copy ? target.offsetTop - ink.offsetTop : 0;
    const to = { t: y, l: x, r: W - x - target.offsetWidth, b: copy ? H - y - target.offsetHeight : 0 };
    const was = ink._at || to; ink._at = to;
    ink.classList.remove('fwd', 'back');
    if (animate && !still()) ink.classList.add(to.t > was.t || to.l > was.l ? 'fwd' : 'back');
    for (const k in to) ink.style.setProperty('--ink-' + k, to[k] + 'px');
  }

  /* A group of buttons with a pill: slides on click, keeps itself right when the window changes size. */
  function group(box, onPick, { copy = true, attr = 'aria-pressed', on = 0 } = {}) {
    const items = $$(':scope > button', box); let now = items[on];
    const mark = (el, animate) => { now = el; items.forEach(b => b.setAttribute(attr, attr === 'aria-current' ? (b === el ? 'page' : 'false') : b === el)); slide(box, el, { copy, animate }); };
    mark(now, false);
    items.forEach((b, i) => b.addEventListener('click', () => { if (b !== now) { mark(b, true); onPick?.(i, b); } }));
    new ResizeObserver(() => box.isConnected && slide(box, now, { copy, animate: false })).observe(box);
    return i => mark(items[i], true);
  }

  /* Title: every letter rises out of its own mask. Screen readers get the plain words. */
  function title(el) {
    const text = el.textContent; if (still()) return;
    el.setAttribute('aria-label', text); let i = 0;
    el.innerHTML = text.split(' ').map(w => `<span class="w" aria-hidden="true">${[...w].map(c => `<span class="m"><span>${esc(c)}</span></span>`).join('')}</span>`).join(' ');
    $$('.m > span', el).forEach(s => play(s, [{ transform: 'translateY(105%)' }, { transform: 'none' }], { duration: 480, delay: 30 + i++ * 24 }));
  }

  /* Numbers count up: <b data-count="24935.57" data-pre="$" data-dec="2">$24,935.57</b> */
  const fmt = (n, pre = '', dec = 0, post = '') => pre + n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + post;
  function count(el, ms = 1050) {
    const { count: v, pre = '', dec = 0, post = '' } = el.dataset, end = fmt(+v, pre, +dec, post);
    if (still()) { el.textContent = end; return; }
    const t0 = performance.now();
    const step = t => { const k = Math.min(1, Math.max(0, t - t0) / ms); el.textContent = k < 1 ? fmt(v * ease(k), pre, +dec, post) : end; if (k < 1 && el.isConnected) requestAnimationFrame(step); };
    step(t0);
  }

  /* A page comes in: title letters, then panels one after another out of a blur, then their charts. */
  function enter(page) {
    const h = page.querySelector('.g-title'); if (h) title(h);
    $$('[data-in]', page).forEach((el, i) => play(el, [
      { opacity: 0, transform: 'translateY(14px) scale(.985)', filter: 'blur(9px)' },
      { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 560, delay: 70 + i * 70 }));
    $$('[data-count]', page).forEach(el => count(el));
    $$('.g-fill', page).forEach((el, i) => play(el, [{ height: 0 }, {}], { duration: 850, delay: 120 + i * 24 }));
    $$('.g-hbar i', page).forEach((el, i) => play(el, [{ width: 0 }, {}], { duration: 900, delay: 160 + i * 60 }));
    $$('.g-donut .v', page).forEach(el => play(el, [{ strokeDashoffset: 100 }, {}], { duration: 950, delay: 220 }));
    $$('.g-heat i', page).forEach((el, i) => play(el, [{ opacity: 0 }, {}], { duration: 300, delay: 250 + (i % 12) * 35 }));
    $$('.g-card', page).forEach(el => { const i = +el.style.getPropertyValue('--i');
      play(el, [{ opacity: 0, transform: `translateY(${50 - i * 8}px) rotate(${i % 2 ? 5 : -5}deg) rotateX(24deg) scale(.92)` }, {}], { duration: 720, delay: 160 + (2 - i) * 90 }); });
  }
  /* A page goes out: heading first, panels right behind it, a small step left into a blur. About .2s in all. */
  function leave(page) {
    if (still()) return Promise.resolve();
    const parts = [...$$('.g-head, .g-tabs', page), ...$$('[data-in]', page)].slice(0, 8);
    return Promise.all(parts.map((el, i) => el.animate([{}, { opacity: 0, transform: 'translateX(-6px)', filter: 'blur(8px)' }],
      { duration: 150, delay: Math.min(i, 3) * 18, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => 0)));
  }
  /* swap(main, draw): old page out, draw() puts the new HTML in, new page in. A fast second click wins. */
  let turn = 0;
  async function swap(page, draw) {
    const mine = ++turn; if (page.firstElementChild) await leave(page);
    if (mine !== turn) return; draw(); page.closest('.g-main')?.scrollTo(0, 0); enter(page);
  }

  /* ----- charts: each returns HTML or draws into an element ----- */
  const bars = (rows, { max, pre = '$', step = max / 4 }) => `<div class="g-bars"><div class="g-axis">${Array.from({ length: Math.round(max / step) + 1 }, (_, i) =>
    `<span style="bottom:${i * step / max * 100}%">${pre}${i ? i * step / 1000 + 'k' : 0}</span>`).join('')}</div><div class="g-cols">${rows.map(([m, a, b], i) =>
    `<div class="g-col${i === rows.length - 1 ? ' now' : ''}" style="--top:${Math.max(a, b) / max * 100}%"><div class="g-pair"><div class="g-track"><div class="g-fill" style="--v:${a / max * 100}%"></div></div><div class="g-track"><div class="g-fill" style="--v:${b / max * 100}%"></div></div></div>${esc(m)}<div class="g-tip g-num"><b>${fmt(a, pre)}</b>out ${fmt(b, pre)}</div></div>`).join('')}</div></div>`;

  const hbar = (name, v, max, { was, color, pre = '$' } = {}) => `<div class="g-hbar"${color ? ` style="--c:${color}"` : ''}><span>${esc(name)}</span><div>${was ? `<u style="--v:${was / max * 100}%"></u>` : ''}<i style="--v:${v / max * 100}%"></i></div><b class="g-num" data-count="${v}" data-pre="${pre}">${fmt(v, pre)}</b></div>`;

  const donut = (pct, label) => `<div class="g-donut"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43" stroke="var(--fill-2)" stroke-width="10"/><circle class="v" cx="50" cy="50" r="43" stroke="var(--accent)" stroke-width="10" pathLength="100" stroke-dasharray="${pct} 100"/></svg><div><b data-count="${pct}" data-post="%">${pct}%</b>${esc(label)}</div></div>`;

  const spark = v => { const a = Math.min(...v), b = Math.max(...v), d = v.map((n, i) => `${i ? 'L' : 'M'}${i / (v.length - 1) * 88} ${28 - (n - a) / (b - a || 1) * 24}`).join('');
    return `<svg class="g-spark" viewBox="0 0 88 30" aria-hidden="true"><path d="${d}" fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>`; };

  /* line(el, {points:[{label,v,dot}], from: index where the forecast starts, min, max, ticks, labels}) */
  function line(el, o) {
    const id = 'g' + Math.random().toString(36).slice(2, 8), pre = o.pre ?? '$', P = o.points, N = o.from ?? P.length - 1; let first = true;
    const draw = () => {
      const W = el.clientWidth, H = el.clientHeight; if (!W) return;
      const L = o.ticks ? 54 : 3, B = o.labels ? 24 : 6, T = o.from != null ? 26 : 10, R = 6;
      const x = i => L + i / (P.length - 1) * (W - L - R), y = v => T + (o.max - v) / (o.max - o.min) * (H - T - B);
      const path = (a, b) => P.slice(a, b + 1).map((p, i) => `${i ? 'L' : 'M'}${x(a + i).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
      const area = path(0, N) + `L${x(N)} ${H - B}L${L} ${H - B}Z`, every = Math.ceil(P.length / Math.max(2, Math.floor((W - L) / 92)));
      el.innerHTML = `<svg role="img" aria-label="${esc(o.title || 'Line chart')}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".34"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient><clipPath id="${id}c"><rect class="wipe" x="0" y="-9" width="${W + 9}" height="${H + 18}"/></clipPath></defs>
        ${(o.ticks || []).map(t => `<path d="M${L} ${y(t)}H${W - R}" stroke="var(--line)" stroke-dasharray="1 3"/><text y="${y(t) + 4}">${fmt(t, pre)}</text>`).join('')}
        ${o.labels ? P.map((p, i) => i % every === 0 && x(i) < W - 96 ? `<text x="${x(i)}" y="${H - 4}">${esc(p.label)}</text>` : '').join('') + `<text x="${W - R}" y="${H - 4}" text-anchor="end">${esc(P.at(-1).label)}</text>` : ''}
        ${o.from != null ? `<path d="M${x(N)} ${T - 4}V${H - B}" stroke="var(--line)"/><rect x="${x(N) - 25}" y="0" width="50" height="20" rx="10" fill="var(--fill-2)"/><text x="${x(N)}" y="14" text-anchor="middle">Today</text>` : ''}
        <g clip-path="url(#${id}c)"><path class="area" d="${area}" fill="url(#${id})"/><path d="${path(0, N)}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
        ${N < P.length - 1 ? `<path d="${path(N, P.length - 1)}" fill="none" stroke="var(--ink-2)" stroke-width="1.8" stroke-dasharray=".1 5" stroke-linecap="round"/>` : ''}
        ${P.map((p, i) => p.dot ? `<circle cx="${x(i)}" cy="${y(p.v)}" r="4.5" fill="${p.dot}"/>` : '').join('')}</g>
        <g class="hover" visibility="hidden"><path stroke="var(--edge)"/><circle r="5" fill="var(--accent)" stroke="var(--ground)" stroke-width="2"/></g></svg><div class="g-tip g-num" hidden></div>`;
      if (first) { first = false;
        play(el.querySelector('.wipe'), [{ width: 0 }, { width: W + 9 + 'px' }], { duration: 1000, delay: 160, easing: 'cubic-bezier(.45,.05,.4,1)' });
        play(el.querySelector('.area'), [{ opacity: 0 }, {}], { duration: 700, delay: 600 }); }
      const g = el.querySelector('.hover'), tip = el.querySelector('.g-tip');
      el.onpointermove = e => { const i = Math.max(0, Math.min(P.length - 1, Math.round((e.clientX - el.getBoundingClientRect().left - L) / (W - L - R) * (P.length - 1)))), X = x(i), Y = y(P[i].v);
        g.setAttribute('visibility', 'visible'); g.children[0].setAttribute('d', `M${X} ${T}V${H - B}`); g.children[1].setAttribute('cx', X); g.children[1].setAttribute('cy', Y);
        tip.hidden = false; tip.innerHTML = `<b>${fmt(P[i].v, pre)}</b>${esc(P[i].label)}`; tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, X + 12)) + 'px'; tip.style.top = Math.max(0, Y - 56) + 'px'; };
      el.onpointerleave = () => { g.setAttribute('visibility', 'hidden'); tip.hidden = true; };
    };
    let w = 0; new ResizeObserver(() => { if (el.isConnected && el.clientWidth !== w) { w = el.clientWidth; draw(); } }).observe(el);
  }

  /* Card stack: drag the top card aside, tap to turn it over, or use next()/prev(). */
  function stack(el, onChange) {
    let order = $$('.g-card', el);
    const lay = () => { order.forEach((c, i) => { c.style.setProperty('--i', i); if (i) c.classList.remove('flip'); c.tabIndex = i ? -1 : 0; c.toggleAttribute('inert', i > 0); }); onChange?.(order[0]); };
    const next = (dir = 1) => { const c = order[0]; order.push(order.shift());
      const a = play(c, [{}, { transform: `translateX(${dir * 116}%) rotate(${dir * 11}deg)`, zIndex: 20, offset: .45 }, {}], { duration: 620 }); c.style.zIndex = a ? 20 : '';
      if (a) setTimeout(() => { c.style.zIndex = ''; }, 270); c.style.transform = ''; lay(); };
    const prev = () => { order.unshift(order.pop()); lay(); };
    const flip = () => order[0].classList.toggle('flip');
    let x0 = null, dx = 0;
    el.addEventListener('pointerdown', e => { if (order[0].contains(e.target)) { x0 = e.clientX; dx = 0; el.setPointerCapture(e.pointerId); } });
    el.addEventListener('pointermove', e => { if (x0 === null) return; dx = e.clientX - x0; if (Math.abs(dx) > 4) { order[0].style.transition = 'none'; order[0].style.transform = `translateX(${dx}px) rotate(${dx / 28}deg)`; } });
    const end = () => { if (x0 === null) return; x0 = null; const c = order[0]; c.style.transition = '';
      if (Math.abs(dx) > 90) next(Math.sign(dx)); else { c.style.transform = ''; if (Math.abs(dx) < 5) flip(); } };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', () => { dx = 6; end(); });
    el.addEventListener('keydown', e => { const f = { ArrowRight: () => next(), ArrowLeft: prev, Enter: flip, ' ': flip }[e.key]; if (f) { e.preventDefault(); f(); } });
    lay(); return { next, prev, flip, top: () => order[0] };
  }

  function toast(text) { document.querySelector('.g-toast')?.remove(); const t = document.createElement('div'); t.className = 'g-toast'; t.setAttribute('role', 'status'); t.textContent = text; document.body.append(t); setTimeout(() => t.remove(), 2600); }

  window.Glass = { slide, group, title, count, enter, leave, swap, bars, hbar, donut, spark, line, stack, toast, fmt, esc };
})();

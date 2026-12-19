// Lazy screen & stylesheet loader (zero build step, native ES import()).
// Keeps cold boot fast by deferring secondary screens (Reports, Journey, Review,
// Long view, Reality check, Clients, Rates, Receipts, Notebook, Control, Telegram hub)
// until first visit or pointer hover.

const loadedCSS = new Set();

export function ensureCSS(href) {
  if (!href || loadedCSS.has(href) || typeof document === 'undefined') return;
  loadedCSS.add(href);
  if (document.querySelector(`link[href="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head?.appendChild(link);
}

/**
 * Wraps a dynamic `() => import('./screens/foo.js')` into a standard SCREENS entry.
 * `rerender` is called once the module resolves so the view swaps in seamlessly.
 */
export function lazyScreen(loader, { css = [], def = false, rerender = null, onLoaded = null, label = '' } = {}) {
  let mod = null;
  let pending = null;
  let err = null;

  const load = () => {
    for (const href of css) ensureCSS(href);
    if (mod) return Promise.resolve(mod);
    if (!pending) {
      pending = Promise.resolve().then(loader).then((m) => {
        mod = def ? (m.default || m) : m;
        err = null;
        onLoaded?.(mod);
        rerender?.();
        return mod;
      }).catch((e) => {
        err = e;
        pending = null;
        rerender?.();
        throw e;
      });
    }
    return pending;
  };

  return {
    loaded: () => !!mod,
    preload: () => load().catch(() => null),
    call: (fn, ...args) => (mod ? mod[fn]?.(...args) : load().then((m) => m?.[fn]?.(...args)).catch(() => null)),
    view: () => {
      if (mod) return mod.view();
      if (err) {
        return `<section class="card lazy-err"><h2>Could not load${label ? ` ${label}` : ''}</h2>
          <p class="muted small">Check your connection or reload the page.</p>
          <button type="button" class="btn primary sm" data-act="lazy-retry">Try again</button></section>`;
      }
      load().catch(() => null);
      const title = label || 'Loading';
      return `<header class="top"><div><h1>${title}</h1><div class="sub">Opening ${title.toLowerCase()}…</div></div></header>
      <div class="lazy-loading" role="status" aria-live="polite" aria-label="Loading ${title}">
        <div class="card lazy-card"><div class="lazy-bar w40"></div><div class="lazy-bar w85"></div><div class="lazy-bar w65"></div><p class="muted small" style="margin:4px 0 0">Loading ${title.toLowerCase()} view…</p></div>
      </div>`;
    },
    retry: () => { err = null; pending = null; return load(); },
    onClick: (a, el) => {
      if (a === 'lazy-retry' && err) { err = null; pending = null; load().catch(() => null); rerender?.(); return true; }
      return mod?.onClick?.(a, el) || false;
    },
    onChange: (el) => mod?.onChange?.(el) || false,
    onInput: (el) => mod?.onInput?.(el) || false,
    onKey: (e) => mod?.onKey?.(e) || false,
  };
}

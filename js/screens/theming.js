// App themes, accent colour, living atmosphere and wallpapers (extracted from js/app.js).
import { ctx, esc } from '../ctx.js';
import { ACCENTS, accentVars, isHex } from '../accent.js';

export const THEME_STYLES = [
  ['dark', 'Midnight', 'Golden stars in a midnight sky', '#0b0d12', '#e3b95f'],
  ['ocean', 'Ocean', 'Blue tides and drifting bubbles', '#08131f', '#82caff'],
  ['forest', 'Forest', 'Soft greens and falling leaves', '#0b1712', '#b8d88d'],
  ['paper', 'Paper', 'Warm pages and floating flecks', '#f5f0e6', '#875523'],
  ['samurai', 'Samurai', 'Sakura petals, blood moon & bushido spirit', '#0c080e', '#ff4d6d'],
  ['light', 'Classic light', 'Clean whites and a soft shimmer', '#f3f4f7', '#8a6a22'],
  ['system', 'Follow system', 'Matches your device appearance', '#303b4b', '#c6d3e2'],
];

let ownTheme = false;
let ambientKey = '';
let accentKeys = [];
let bound = false;

export const inLifeNow = () => typeof document !== 'undefined' && document.documentElement.dataset.inLife === '1';

export const themeChoice = () => {
  const s = ctx.state?.settings || {};
  return inLifeNow() ? s.themeInLife || 'life' : s.theme;
};

export function lifeMode() {
  const r = document.documentElement;
  if (r.dataset.lifeMode === 'light' || r.dataset.lifeMode === 'dark') return r.dataset.lifeMode;
  try {
    const t = window.parent.document.documentElement.dataset.theme;
    if (t === 'light' || t === 'dark') return t;
  } catch {}
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function themePicker() {
  const styles = inLifeNow()
    ? [['life', 'Match Life System', 'Life’s light or dark, and it follows when you switch', '#11151d', '#c8f135'], ...THEME_STYLES]
    : THEME_STYLES;
  const picked = themeChoice();
  return '<fieldset class="style-picker"><legend>Choose your atmosphere</legend><div class="style-grid">' + styles.map(([id, name, detail, bg, accent]) =>
    `<label class="style-choice"><input type="radio" name="app-theme" data-set="theme" value="${id}" ${picked === id ? 'checked' : ''}><span class="style-preview style-${id}" style="--preview-bg:${bg};--preview-accent:${accent}"><span class="preview-sidebar"></span><span class="preview-heading"></span><span class="preview-panel"></span><span class="preview-panel second"></span><span class="preview-motif"></span><span class="style-check" aria-hidden="true">✓</span></span><span class="style-name">${name}</span><span class="style-detail">${detail}</span></label>`
  ).join('') + '</div></fieldset>';
}

export function applyAtmosphere() {
  const s = ctx.state?.settings || {};
  const active = s.themeMotion === true && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && themeChoice() !== 'life';
  const key = active ? themeChoice() || 'system' : '';
  if (key === ambientKey) return;
  ambientKey = key;
  document.getElementById('theme-atmosphere')?.remove();
  if (!key) return;
  const layer = document.createElement('div');
  layer.id = 'theme-atmosphere';
  layer.className = 'theme-atmosphere atmosphere-' + key;
  layer.setAttribute('aria-hidden', 'true');
  const count = key === 'samurai' ? 18 : 12;
  for (let i = 0; i < count; i++) {
    const particle = document.createElement('span');
    particle.className = 'atmosphere-particle';
    particle.style.cssText = `--x:${(i * 37 + 9) % 100}%;--delay:-${i * 2.7}s;--duration:${18 + i % 5 * 3}s;--size:${9 + i % 4 * 4}px;--drift:${i % 2 ? -70 : 70}px;`;
    layer.append(particle);
  }
  document.body.prepend(layer);
  layer.classList.toggle('paused', document.hidden);
}

let lastWallpaperSig = null;

function safeWallpaperUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || /[\r\n\0]/.test(s)) return '';
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:') return u.href;
  } catch { /* invalid URL */ }
  return '';
}

export function applyWallpaper() {
  const s = ctx.state?.settings || {};
  let wp = s.wallpaper;
  if (!wp || wp === 'auto') {
    if (s.theme === 'samurai') wp = 'samurai-moon';
    else if (s.theme === 'paper') wp = 'paper-warm';
    else if (s.theme === 'forest') wp = 'forest-canopy';
    else if (s.theme === 'ocean') wp = 'ocean-tides';
  }
  const presets = ['samurai-moon', 'samurai-katana', 'paper-warm', 'forest-canopy', 'ocean-tides'];
  const customUrl = wp === 'custom' ? safeWallpaperUrl(s.customWallpaper) : '';
  const active = wp && wp !== 'none' && (presets.includes(wp) || !!customUrl);
  const opacity = s.wallpaperOpacity != null ? Math.max(0.05, Math.min(1, Number(s.wallpaperOpacity))) : 0.45;
  const sig = active ? `${wp}|${customUrl}|${opacity}` : 'none';
  const existing = document.getElementById('theme-wallpaper');
  if (sig === lastWallpaperSig && (active ? !!existing : !existing)) return;
  lastWallpaperSig = sig;
  existing?.remove();
  if (!active) return;
  const layer = document.createElement('div');
  layer.id = 'theme-wallpaper';
  layer.className = 'theme-wallpaper';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.opacity = opacity;
  if (presets.includes(wp)) layer.classList.add(`wp-${wp}`);
  else if (customUrl) layer.style.backgroundImage = `url("${customUrl.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}")`;
  document.body.prepend(layer);
}

export function applyAccent() {
  const root = document.documentElement;
  for (const k of accentKeys) root.style.removeProperty(k);
  accentKeys = [];
  const hex = ctx.state?.meta?.accent;
  if (!isHex(hex) || themeChoice() === 'life') return;
  const mode = root.dataset.theme || (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  const vars = accentVars(hex, mode, /^#[0-9a-f]{6}$/i.test(bg) ? bg : undefined);
  for (const [k, v] of Object.entries(vars)) { root.style.setProperty(k, v); accentKeys.push(k); }
}

export function applyTheme() {
  applyAtmosphere();
  applyWallpaper();
  const choice = themeChoice();
  const design = ['ocean', 'forest', 'paper', 'samurai'].includes(choice) ? choice : '';
  document.documentElement.dataset.design = design;
  if (choice === 'life') document.documentElement.dataset.look = 'life';
  else delete document.documentElement.dataset.look;
  document.documentElement.toggleAttribute('data-calm', inLifeNow() || ctx.state?.settings?.themeMotion !== true);
  const t = choice === 'life' ? lifeMode() : design ? (design === 'paper' ? 'light' : 'dark') : choice;
  if (t === 'dark' || t === 'light') {
    document.documentElement.dataset.theme = t;
    ownTheme = true;
  } else if (ownTheme) {
    delete document.documentElement.dataset.theme;
    ownTheme = false;
  }
  applyAccent();
}

export function setAccent(hex) {
  ctx.state.meta.accent = isHex(hex) ? hex.toLowerCase() : '';
  ctx.persist({ quiet: true });
  applyAccent();
  ctx.render();
}

export function accentPicker() {
  const cur = ctx.state?.meta?.accent || '';
  const custom = cur && !ACCENTS.some(([c]) => c === cur);
  return `<fieldset class="accent-picker" data-testid="accent-picker"><legend>Accent colour</legend>
    <div class="accent-row">${ACCENTS.map(([c, name]) => `<button type="button" class="accent-sw${c ? '' : ' theme'}" data-act="accent" data-c="${c}" aria-pressed="${cur === c}" title="${name}" aria-label="${name}" style="${c ? `--sw:${c}` : ''}">${c ? '' : 'A'}</button>`).join('')}
      <label class="accent-sw custom${custom ? ' on' : ''}" title="Pick any colour" style="${custom ? `--sw:${cur}` : ''}"><input type="color" id="accent-custom" value="${esc(cur || '#e3b95f')}" aria-label="Pick any colour"><span aria-hidden="true">+</span></label>
    </div>
    <p class="muted small">Buttons, highlights and charts take this colour, on this device. On a light page it is darkened so text stays readable.</p></fieldset>`;
}

export function initTheming() {
  if (bound || typeof document === 'undefined') return;
  bound = true;
  document.addEventListener('visibilitychange', () => document.getElementById('theme-atmosphere')?.classList.toggle('paused', document.hidden));
  window.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener('change', applyAtmosphere);
  window.addEventListener('life-theme', () => {
    if (!ctx.state?._sealed && !document.getElementById('life-tabs')?.dataset.ready) ctx.render();
    else if (themeChoice() === 'life') applyTheme();
  });
}

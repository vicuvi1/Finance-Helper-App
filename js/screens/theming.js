// App themes, accent colour, living atmosphere and wallpapers (extracted from js/app.js).
import { ctx, esc } from '../ctx.js';
import { ACCENTS, accentVars, isHex } from '../accent.js';

export const THEME_STYLES = [
  ['mint', 'Mint', 'Soft mint light on deep green-black', '#070c09', '#7de2a9'],
  ['honey', 'Gold', 'The same soft light in warm gold', '#0b0a07', '#ecc987'],
  ['dark', 'Midnight', 'Golden stars in a midnight sky', '#0b0d12', '#e3b95f'],
  ['obsidian', 'Obsidian OLED', 'Pitch-black matte metal & champagne glow', '#050507', '#e6c373'],
  ['aurora', 'Aurora Glass', 'Frosted glass over northern-lights mesh', '#0a0d1a', '#8b7dff'],
  ['velvet', 'Velvet Noir', 'Moody espresso-plum lounge & rose gold', '#0e0911', '#e8a282'],
  ['linear', 'Cyber Slate', 'Crisp carbon bevels & electric indigo', '#090b10', '#7c8cff'],
  ['emerald', 'Emerald Wealth', 'Private-bank vault green & brushed gold', '#06110d', '#34d399'],
  ['porcelain', 'Porcelain & Ink', 'Editorial ivory daylight & deep burgundy', '#f7f5f0', '#9b2c49'],
  ['ocean', 'Ocean', 'Blue tides and drifting bubbles', '#08131f', '#82caff'],
  ['forest', 'Forest', 'Soft greens and falling leaves', '#0b1712', '#b8d88d'],
  ['paper', 'Paper', 'Warm pages and floating flecks', '#f5f0e6', '#875523'],
  ['samurai', 'Samurai', 'Sakura petals, blood moon & bushido spirit', '#0c080e', '#ff4d6d'],
  ['light', 'Classic light', 'Clean whites and a soft shimmer', '#f3f4f7', '#8a6a22'],
  ['system', 'Follow system', 'Matches your device appearance', '#303b4b', '#c6d3e2'],
];

export const DESIGN_THEMES = ['mint', 'honey', 'obsidian', 'aurora', 'velvet', 'linear', 'emerald', 'porcelain', 'ocean', 'forest', 'paper', 'samurai'];
export const LIGHT_DESIGNS = ['paper', 'porcelain'];
export const GLASS_MODES = [
  ['off', 'Clean', 'Crisp solid surfaces'],
  ['subtle', 'Glass', 'Soft frost & ambient glow'],
  ['rich', 'Rich Glow', 'Deeper glass & lighting'],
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

export const glassChoice = () => {
  const g = ctx.state?.meta?.glass;
  return g === 'off' || g === 'rich' ? g : 'subtle';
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

export function applyGlass() {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.glass = inLifeNow() ? 'off' : glassChoice();
}

export function applyTheme() {
  applyAtmosphere();
  applyWallpaper();
  applyGlass();
  const choice = themeChoice();
  const design = DESIGN_THEMES.includes(choice) ? choice : '';
  document.documentElement.dataset.design = design;
  if (choice === 'life') document.documentElement.dataset.look = 'life';
  else delete document.documentElement.dataset.look;
  document.documentElement.toggleAttribute('data-calm', inLifeNow() || ctx.state?.settings?.themeMotion !== true);
  const t = choice === 'life' ? lifeMode() : design ? (LIGHT_DESIGNS.includes(design) ? 'light' : 'dark') : choice;
  if (t === 'dark' || t === 'light') {
    document.documentElement.dataset.theme = t;
    ownTheme = true;
  } else if (ownTheme) {
    delete document.documentElement.dataset.theme;
    ownTheme = false;
  }
  applyAccent();
  applyReading();
}

export function setThemeChoice(id) {
  if (!ctx.state?.settings) return;
  if (inLifeNow()) ctx.state.settings.themeInLife = id;
  else ctx.state.settings.theme = id;
  ctx.state.settings.updatedAt = Date.now();
  applyTheme();
  ctx.persist({ quiet: true });
}

export function setGlass(mode) {
  if (!ctx.state?.meta) return;
  ctx.state.meta.glass = mode === 'off' || mode === 'rich' ? mode : 'subtle';
  applyGlass();
  ctx.persist({ quiet: true });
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

// Text size and spacing, on this device (meta.textSize 's' | '' | 'l', meta.dense).
export function applyReading() {
  const root = document.documentElement;
  const m = ctx.state?.meta || {};
  if (m.textSize === 's' || m.textSize === 'l') root.dataset.text = m.textSize; else delete root.dataset.text;
  if (m.dense) root.dataset.dense = ''; else delete root.dataset.dense;
}
export function setReading(key, value) {
  if (key === 'textSize') ctx.state.meta.textSize = value === 's' || value === 'l' ? value : '';
  else if (key === 'dense') ctx.state.meta.dense = value === '1';
  ctx.persist({ quiet: true });
  applyReading();
  ctx.render();
}
export function readingPicker() {
  const m = ctx.state?.meta || {};
  const btn = (key, v, label, on) => `<button type="button" class="pick${on ? ' on' : ''}" data-act="reading" data-key="${key}" data-v="${v}" aria-pressed="${on}">${label}</button>`;
  return `<fieldset class="reading-picker" data-testid="reading-picker"><legend>Text size and spacing</legend>
    <div class="picks" role="group" aria-label="Text size">${btn('textSize', 's', 'Smaller text', m.textSize === 's')}${btn('textSize', '', 'Normal', !m.textSize)}${btn('textSize', 'l', 'Larger text', m.textSize === 'l')}</div>
    <div class="picks" role="group" aria-label="Spacing">${btn('dense', '', 'Roomy', !m.dense)}${btn('dense', '1', 'Compact', !!m.dense)}</div>
    <p class="muted small">On this device. Compact leaves less empty space on every page, for a big screen.</p></fieldset>`;
}

export function openThemeDrawer() {
  const paint = (sheet) => {
    const picked = themeChoice();
    const curGlass = glassChoice();
    const curAccent = ctx.state?.meta?.accent || '';
    const custom = curAccent && !ACCENTS.some(([c]) => c === curAccent);
    sheet.classList.add('theme-drawer-sheet');
    sheet.innerHTML = `<div class="grab"></div>
      <h3>Appearance <button type="button" class="icon-btn" data-close aria-label="Close">✕</button></h3>
      <p class="muted small" style="margin:-6px 0 12px">Tap any theme to preview it live across your app.</p>
      <div class="td-sec-label">Surface &amp; Lighting</div>
      <div class="glass-seg" role="group" aria-label="Surface feel" data-testid="glass-seg">
        ${GLASS_MODES.map(([id, label, hint]) => `<button type="button" data-td-glass="${id}" aria-pressed="${curGlass === id}" title="${esc(hint)}">${esc(label)}</button>`).join('')}
      </div>
      <div class="td-sec-label">Accent</div>
      <div class="accent-row td-accents">
        ${ACCENTS.map(([c, name]) => `<button type="button" class="accent-sw${c ? '' : ' theme'}" data-td-accent="${c}" aria-pressed="${curAccent === c}" title="${esc(name)}" aria-label="${esc(name)}" style="${c ? `--sw:${c}` : ''}">${c ? '' : 'A'}</button>`).join('')}
        <label class="accent-sw custom${custom ? ' on' : ''}" title="Pick any colour" style="${custom ? `--sw:${curAccent}` : ''}"><input type="color" id="td-accent-custom" value="${esc(curAccent || '#e3b95f')}" aria-label="Pick any colour"><span aria-hidden="true">+</span></label>
      </div>
      <div class="td-sec-label">Designer Themes</div>
      <div class="style-grid td-grid" data-testid="theme-drawer-grid">
        ${THEME_STYLES.map(([id, name, detail, bg, accent]) => `<button type="button" class="style-choice td-choice" data-td-theme="${id}" aria-pressed="${picked === id}">
          <span class="style-preview style-${id}" style="--preview-bg:${bg};--preview-accent:${accent}"><span class="preview-sidebar"></span><span class="preview-heading"></span><span class="preview-panel"></span><span class="preview-panel second"></span><span class="preview-motif"></span><span class="style-check" aria-hidden="true">✓</span></span>
          <span class="style-name">${esc(name)}</span>
          <span class="style-detail">${esc(detail)}</span>
        </button>`).join('')}
      </div>
      <div class="btns" style="margin-top:14px"><button type="button" class="btn primary" data-close>Done</button></div>`;
  };
  ctx.openSheet('<div class="td-boot"></div>', (sheet) => {
    paint(sheet);
    sheet.addEventListener('click', (e) => {
      const th = e.target.closest('[data-td-theme]');
      if (th) {
        setThemeChoice(th.dataset.tdTheme);
        paint(sheet);
        return;
      }
      const gl = e.target.closest('[data-td-glass]');
      if (gl) {
        setGlass(gl.dataset.tdGlass);
        paint(sheet);
        return;
      }
      const ac = e.target.closest('[data-td-accent]');
      if (ac) {
        const hex = ac.dataset.tdAccent;
        ctx.state.meta.accent = isHex(hex) ? hex.toLowerCase() : '';
        ctx.persist({ quiet: true });
        applyAccent();
        paint(sheet);
      }
    });
    sheet.addEventListener('input', (e) => {
      if (e.target.id === 'td-accent-custom') {
        ctx.state.meta.accent = e.target.value.toLowerCase();
        ctx.persist({ quiet: true });
        applyAccent();
        paint(sheet);
      }
    });
  });
}

function bindSpotlight() {
  if (typeof document === 'undefined' || window.matchMedia?.('(pointer: coarse)').matches) return;
  let raf = 0;
  let lastTarget = null;
  let lastX = 0;
  let lastY = 0;
  document.addEventListener('pointermove', (e) => {
    const el = e.target?.closest?.('.overview-tile, .safe-hero, .acc-hero, .side-card');
    if (!el) return;
    lastTarget = el;
    lastX = e.clientX;
    lastY = e.clientY;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!lastTarget) return;
      const r = lastTarget.getBoundingClientRect();
      lastTarget.style.setProperty('--mx', `${Math.round(lastX - r.left)}px`);
      lastTarget.style.setProperty('--my', `${Math.round(lastY - r.top)}px`);
    });
  }, { passive: true });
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
  bindSpotlight();
}

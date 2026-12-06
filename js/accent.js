// Your own accent colour (Settings → Look). One colour becomes the accent tokens
// (--gold and friends in css/app.css): buttons, highlights, charts, links. On a
// light page a bright colour is darkened until text in it is readable, and the
// text on buttons is black or white, whichever reads better. Pure and tested;
// kept per device (meta.accent), like the theme.

export const ACCENTS = [
  ['', 'Theme colour'],
  ['#e3b95f', 'Champagne'],
  ['#ff7a90', 'Rose'],
  ['#a78bfa', 'Violet'],
  ['#5eead4', 'Teal'],
  ['#7cc4ff', 'Sky'],
  ['#a3e635', 'Lime'],
  ['#fb923c', 'Orange'],
];

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (s) => HEX.test(String(s || ''));

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = ([r, g, b]) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/** Relative luminance (WCAG), 0 (black) to 1 (white). */
export function luminance(hex) {
  const c = rgb(hex).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** Mixes the colour toward black (amount 0..1). */
const darken = (hex, k) => toHex(rgb(hex).map((v) => v * (1 - k)));

/**
 * The CSS custom properties for an accent on a 'dark' or 'light' page.
 * Empty object for no accent (the theme's own colours stay).
 */
export function accentVars(hex, mode = 'dark', bg = mode === 'light' ? '#f3f4f7' : '#0b0d12') {
  if (!isHex(hex)) return {};
  let text = hex.toLowerCase();
  // Text in the accent must read on the page: at least 4.5:1, darkening (light) step by step.
  for (let k = 0.08; mode === 'light' && contrast(text, bg) < 4.5 && k < 0.9; k += 0.08) text = darken(hex, k);
  const [r, g, b] = rgb(hex);
  const ink = contrast(hex, '#111111') >= contrast(hex, '#ffffff') ? '#111111' : '#ffffff';
  return {
    '--gold': text,
    '--gold-ink': text,
    '--gold-soft': `rgb(${r} ${g} ${b} / ${mode === 'light' ? 12 : 13}%)`,
    '--btn-bg': hex.toLowerCase(),
    '--btn-ink': ink,
    '--chart-bar': hex.toLowerCase(),
    '--spot': `rgb(${r} ${g} ${b} / 7%)`,
    '--ambient': `rgb(${r} ${g} ${b} / 8%)`,
  };
}

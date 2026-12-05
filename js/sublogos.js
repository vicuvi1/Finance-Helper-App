// Logos for subscriptions (Plan → Subscriptions). Pure and tested (tests/sublogos.test.js).
// A subscription's logo, in this order:
//   rule.logo = 'data:image/…'  a picture you uploaded (made small first, ≤ MAX_IMG characters)
//   rule.logo = 'si:<slug>'     a brand you picked from the built-in icons
//   rule.logo = 'emoji:🎮'      an emoji you picked
//   rule.logo = 'none'          just the first letter
//   no rule.logo                the brand found in the name ("ChatGPT Plus" → ChatGPT), else the first letter
// The built-in icons are simple-icons (CC0, js/sublogos-data.js). A few services have no icon there;
// they get a tile in their own colour with short text (MONO).

import { ICONS } from './sublogos-data.js';

export const MAX_IMG = 24000; // characters of a data: URL (a 64×64 picture is about 4–8 000)

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Services without a built-in icon: a coloured tile with short text. */
export const MONO = [
  { slug: 'chatgpt', title: 'ChatGPT', hex: '10A37F', text: 'GPT', words: 'chat ?gpt|openai|open ai' },
  { slug: 'microsoft365', title: 'Microsoft 365', hex: '0078D4', text: 'M365', words: 'microsoft|office 365|m365|xbox|game pass' },
  { slug: 'adobe', title: 'Adobe', hex: 'DA1F26', text: 'Ad', words: 'adobe|photoshop|lightroom|creative cloud|acrobat' },
  { slug: 'primevideo', title: 'Prime Video', hex: '00A8E1', text: 'prime', words: 'prime video|amazon prime|amazon' },
  { slug: 'disneyplus', title: 'Disney+', hex: '113CCF', text: 'D+', words: 'disney' },
  { slug: 'midjourney', title: 'Midjourney', hex: '000000', text: 'MJ', words: 'midjourney' },
  { slug: 'canva', title: 'Canva', hex: '00C4CC', text: 'Ca', words: 'canva' },
  { slug: 'linkedin', title: 'LinkedIn', hex: '0A66C2', text: 'in', words: 'linkedin' },
  { slug: 'megogo', title: 'Megogo', hex: '1E1E1E', text: 'MG', words: 'megogo' },
];

export const BRANDS = [
  ...ICONS.map(([slug, title, hex, words, path]) => ({ slug, title, hex, words, path })),
  ...MONO,
].map((b) => ({ ...b, re: new RegExp(`(?:^|[^a-z0-9])(${b.words})(?:$|[^a-z0-9])`) }));

export const brandBySlug = (slug) => BRANDS.find((b) => b.slug === slug) || null;

/** The brand a name speaks of; the longest match wins ("YouTube Music" over "YouTube"). */
export function matchBrand(name) {
  const n = fold(name);
  if (!n) return null;
  let best = null;
  let len = 0;
  for (const b of BRANDS) {
    const m = n.match(b.re);
    if (m && m[1].length > len) { best = b; len = m[1].length; }
  }
  return best;
}

/** Brands whose name has `q` (for the picker), alphabetical. */
export function searchBrands(q, max = 60) {
  const f = fold(q).trim();
  return BRANDS.filter((b) => !f || fold(b.title).includes(f) || fold(b.words).includes(f))
    .sort((a, b) => a.title.localeCompare(b.title)).slice(0, max);
}

// A calm colour for a letter tile, the same for the same name.
const TILE = ['5B6CFF', '0EA5E9', '10B981', 'F59E0B', 'EF4444', 'A855F7', 'EC4899', '14B8A6', 'F97316', '64748B'];
const tileColor = (name) => { let h = 0; for (const ch of fold(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return TILE[h % TILE.length]; };

/** Is a colour light (then the mark on it is dark)? */
export function isLight(hex) {
  const n = parseInt(String(hex).slice(0, 6), 16);
  if (!Number.isFinite(n)) return false;
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
}

export const validLogo = (v) => typeof v === 'string' && (
  v === 'none'
  || (/^si:[a-z0-9]+$/.test(v) && !!brandBySlug(v.slice(3)))
  || (/^emoji:.{1,8}$/u.test(v))
  || (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= MAX_IMG));

/** What to draw: { kind: 'img'|'svg'|'mono'|'emoji'|'letter', title, hex, path?, text?, src? }. */
export function logoFor(rule) {
  const name = rule?.note || '';
  const v = rule?.logo;
  if (typeof v === 'string' && validLogo(v)) {
    if (v.startsWith('data:')) return { kind: 'img', src: v, title: name };
    if (v.startsWith('emoji:')) return { kind: 'emoji', text: v.slice(6), title: name };
    if (v.startsWith('si:')) return brandLogo(brandBySlug(v.slice(3)));
    if (v === 'none') return letter(name);
  }
  const b = matchBrand(name);
  return b ? brandLogo(b) : letter(name);
}

function brandLogo(b) {
  return b.path ? { kind: 'svg', title: b.title, hex: b.hex, path: b.path } : { kind: 'mono', title: b.title, hex: b.hex, text: b.text };
}

function letter(name) {
  const t = String(name || '?').trim();
  const ch = [...t][0] || '?';
  return { kind: 'letter', title: t, hex: tileColor(t), text: ch.toUpperCase() };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The logo as a tile (HTML). size in px. */
export function logoHTML(rule, size = 36) {
  return tileHTML(logoFor(rule), size);
}

export function tileHTML(l, size = 36) {
  const st = `--lg:${size}px`;
  const label = `aria-label="${esc(l.title || '')}" role="img"`;
  if (l.kind === 'img') return `<span class="sublogo img" style="${st}" ${label}><img src="${esc(l.src)}" alt=""></span>`;
  if (l.kind === 'emoji') return `<span class="sublogo emoji" style="${st}" ${label}>${esc(l.text)}</span>`;
  const fg = isLight(l.hex) ? '#111' : '#fff';
  const bg = `background:#${l.hex};color:${fg}`;
  if (l.kind === 'svg') return `<span class="sublogo" style="${st};${bg}" ${label}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${l.path}"/></svg></span>`;
  return `<span class="sublogo txt${l.text.length > 2 ? ' long' : ''}" style="${st};${bg}" ${label}>${esc(l.text)}</span>`;
}

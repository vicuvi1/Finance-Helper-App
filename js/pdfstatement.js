// Bank statements as PDF (no libraries): pull the text out of the PDF, then turn
// lines that start with a date and carry an amount into rows for the normal
// statement import (js/bank.js + js/screens/bankimport.js: the same column
// guess, preview and duplicate check).
//
// pdfText(bytes): reads the page content streams (Flate or plain), maps glyph
// codes through each font's ToUnicode table when there is one, and starts a new
// line when the text moves down. Scanned PDFs (pictures) have no text: then the
// sheet asks you to paste the text instead, and statementRows(text) reads that.
// statementRows is pure and tested; pdfText needs DecompressionStream (browsers,
// Node 18+).

const latin1 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return s; };

async function inflate(u8) {
  if (typeof DecompressionStream !== 'function') throw new Error('This app cannot open PDFs here');
  for (const kind of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(kind);
      const out = new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer();
      return new Uint8Array(await out);
    } catch { /* try the next kind */ }
  }
  return null;
}

// Every "n 0 obj … endobj": its dictionary text and its stream (inflated), plus objects packed in object streams.
async function objects(bytes) {
  const raw = latin1(bytes);
  const objs = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  const starts = [];
  while ((m = re.exec(raw))) starts.push({ n: Number(m[1]), at: m.index + m[0].length });
  for (let i = 0; i < starts.length; i++) {
    const { n, at } = starts[i];
    const end = raw.indexOf('endobj', at);
    const body = raw.slice(at, end < 0 ? (starts[i + 1]?.at ?? raw.length) : end);
    const si = body.search(/\bstream\r?\n/);
    let dict = body;
    let data = null;
    if (si >= 0) {
      dict = body.slice(0, si);
      const begin = at + si + body.slice(si).match(/^stream\r?\n/)[0].length;
      const lenM = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
      let stop = lenM ? begin + Number(lenM[1]) : raw.indexOf('endstream', begin);
      if (stop < begin || raw.slice(stop, stop + 30).indexOf('endstream') < 0) stop = raw.indexOf('endstream', begin);
      let u8 = bytes.subarray(begin, stop);
      if (/\/FlateDecode/.test(dict)) u8 = await inflate(u8);
      else if (/\/Filter/.test(dict)) u8 = null; // pictures and other filters: not text
      data = u8 ? latin1(u8) : null;
    }
    objs.set(n, { dict, data });
  }
  // Object streams (PDF 1.5+): fonts and resources may live inside them.
  for (const o of [...objs.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(o.dict) || !o.data) continue;
    const first = Number(o.dict.match(/\/First\s+(\d+)/)?.[1] || 0);
    const nums = o.data.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < nums.length; i += 2) {
      const from = first + nums[i + 1];
      const to = i + 3 < nums.length ? first + nums[i + 3] : o.data.length;
      if (!objs.has(nums[i])) objs.set(nums[i], { dict: o.data.slice(from, to), data: null });
    }
  }
  return objs;
}

// A ToUnicode table: glyph code (hex) → text.
function cmap(text) {
  const map = new Map();
  const hexText = (h) => { let s = ''; for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); if (h.length === 2) s = String.fromCharCode(parseInt(h, 16)); return s; };
  for (const block of text.match(/beginbfchar[\s\S]*?endbfchar/g) || []) {
    for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(m[1].toLowerCase(), hexText(m[2]));
  }
  for (const block of text.match(/beginbfrange[\s\S]*?endbfrange/g) || []) {
    for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const a = parseInt(m[1], 16);
      const b = parseInt(m[2], 16);
      const w = m[1].length;
      if (b - a > 5000) continue;
      const list = m[5] ? [...m[5].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1]) : null;
      for (let c = a; c <= b; c++) {
        const key = c.toString(16).padStart(w, '0');
        if (list) { if (list[c - a]) map.set(key, hexText(list[c - a])); } else {
          const base = parseInt(m[4], 16) + (c - a);
          map.set(key, String.fromCharCode(base));
        }
      }
    }
  }
  return map;
}

// Font resource name (/F1) → its ToUnicode table and code width.
function fonts(objs) {
  const out = new Map();
  const ref = (n) => objs.get(Number(n));
  for (const o of objs.values()) {
    for (const fm of o.dict.matchAll(/\/Font\s*(<<([\s\S]*?)>>|(\d+)\s+\d+\s+R)/g)) {
      const body = fm[2] ?? ref(fm[3])?.dict ?? '';
      for (const m of body.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
        if (out.has(m[1])) continue;
        const font = ref(m[2]);
        if (!font) continue;
        const tu = font.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
        const table = tu && ref(tu[1])?.data ? cmap(ref(tu[1]).data) : null;
        const two = /Identity-H|Type0/.test(font.dict);
        out.set(m[1], { table, two });
      }
    }
  }
  return out;
}

function pdfString(s, i) {
  // Literal string starting at s[i] === '(' → [bytes as latin1, next index]
  let depth = 1; let out = ''; i++;
  while (i < s.length && depth) {
    const c = s[i];
    if (c === '\\') {
      const n = s[i + 1];
      const esc = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[n];
      if (esc !== undefined) { out += esc; i += 2; continue; }
      const oct = s.slice(i + 1, i + 4).match(/^[0-7]{1,3}/);
      if (oct) { out += String.fromCharCode(parseInt(oct[0], 8)); i += 1 + oct[0].length; continue; }
      i += 2; continue;
    }
    if (c === '(') depth++;
    if (c === ')') { depth--; if (!depth) { i++; break; } }
    out += c; i++;
  }
  return [out, i];
}

function decode(str, font) {
  if (!font?.table) return str;
  const w = font.two ? 2 : 1;
  let out = '';
  for (let i = 0; i < str.length; i += w) {
    const code = [...str.slice(i, i + w)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    out += font.table.get(code) ?? (w === 1 ? str[i] : '');
  }
  return out;
}

// The text of one content stream, a line per row of text.
function contentText(s, fontMap) {
  const lines = [];
  let line = '';
  let font = null;
  let y = null;
  const nl = () => { if (line.trim()) lines.push(line.replace(/\s+/g, ' ').trim()); line = ''; };
  const nums = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '(') { const [str, j] = pdfString(s, i); nums.push({ str }); i = j; continue; }
    if (c === '<' && s[i + 1] !== '<') {
      const j = s.indexOf('>', i);
      const hex = s.slice(i + 1, j).replace(/\s/g, '');
      let str = ''; for (let k = 0; k < hex.length; k += 2) str += String.fromCharCode(parseInt(hex.slice(k, k + 2).padEnd(2, '0'), 16));
      nums.push({ str }); i = j + 1; continue;
    }
    if (c === '[') { nums.push({ arr: true }); i++; continue; }
    if (c === ']') { const k = nums.map((x) => x.arr).lastIndexOf(true); const parts = nums.splice(k).slice(1); nums.push({ list: parts }); i++; continue; }
    if (/[\s]/.test(c)) { i++; continue; }
    const m = s.slice(i, i + 40).match(/^(-?\d*\.?\d+|\/[^\s/<>[\]()]+|[A-Za-z'"*]+)/);
    if (!m) { i++; continue; }
    const tok = m[1];
    i += tok.length;
    if (/^-?\d*\.?\d+$/.test(tok)) { nums.push({ n: Number(tok) }); continue; }
    if (tok[0] === '/') { nums.push({ name: tok.slice(1) }); continue; }
    const args = nums.splice(0);
    const n = args.filter((a) => 'n' in a).map((a) => a.n);
    if (tok === 'Tf') { font = fontMap.get(args.find((a) => a.name)?.name) || null; }
    else if (tok === 'Tm') { const ny = n[5]; if (y != null && Math.abs(ny - y) > 2) nl(); else if (y != null) line += ' '; y = ny; }
    else if (tok === 'Td' || tok === 'TD') { if (Math.abs(n[1] || 0) > 2) { nl(); y = (y ?? 0) + n[1]; } else line += ' '; }
    else if (tok === 'T*' || tok === "'" || tok === '"') { nl(); }
    else if (tok === 'BT') { /* text block */ }
    if (tok === 'Tj' || tok === "'" || tok === '"') { const st = args.reverse().find((a) => 'str' in a); if (st) line += decode(st.str, font); }
    else if (tok === 'TJ') {
      const list = args.find((a) => a.list)?.list || [];
      for (const p of list) { if ('str' in p) line += decode(p.str, font); else if ('n' in p && p.n < -180) line += ' '; }
    }
  }
  nl();
  return lines;
}

/** All the text of a PDF, one line per row of text. Resolves '' for scanned PDFs. */
export async function pdfText(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (latin1(u8.subarray(0, 8)).indexOf('%PDF') < 0) throw new Error('That is not a PDF file');
  if (/\/Encrypt\s/.test(latin1(u8.subarray(Math.max(0, u8.length - 4096))))) throw new Error('This PDF is locked with a password: open it, then save or print it as a new PDF');
  const objs = await objects(u8);
  const fontMap = fonts(objs);
  const contents = new Set();
  for (const o of objs.values()) {
    if (!/\/Type\s*\/Page(?!s)/.test(o.dict)) continue;
    const c = o.dict.match(/\/Contents\s*(\[([^\]]*)\]|(\d+)\s+\d+\s+R)/);
    if (!c) continue;
    for (const r of (c[2] ? [...c[2].matchAll(/(\d+)\s+\d+\s+R/g)].map((x) => x[1]) : [c[3]])) contents.add(Number(r));
  }
  const out = [];
  for (const n of contents) { const d = objs.get(n)?.data; if (d) out.push(...contentText(d, fontMap)); }
  return out.join('\n');
}

// ---------- Text → statement rows (pure) ----------

const DATE = /(^|\s)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?=\s|$)|(^|\s)(\d{4})-(\d{2})-(\d{2})(?=\s|$)/;
// 1 234,56 · 1,234.56 · -1234.56 · +12,00 · 1.234,56 (two decimals: amounts, not ids or times)
const AMOUNT = /(^|\s)([+−-]?)\s?(\d{1,3}(?:[ ., ]\d{3})*|\d+)([.,])(\d{2})(?=\s|$|\s?(?:MDL|LEI|USD|EUR|RON|RUB|UAH|GBP|lei)\b)/gi;
const IN_WORDS = /incas|alimentar|depunere|salariu|credit(?!ar)|primit|intrare|refund|rambursare|deposit|received|incoming|поступ|зачисл|пополн|возврат/i;
const CUR = /\b(MDL|USD|EUR|RON|RUB|UAH|GBP)\b/i;

const toNumber = (int, dec) => Number(`${int.replace(/[ ., ]/g, '')}.${dec}`);

/**
 * Lines of statement text → rows for js/bank.js: a header row
 * ['Date', 'Description', 'Amount', 'Amount 2', 'Balance', 'Currency'] then one
 * row per line that starts (or nearly starts) with a date and has an amount.
 * With 2 or more amounts the last one is taken as the running balance. When
 * no line has a sign, spending is negative and lines that read like money in
 * are positive. Returns [] when nothing looks like a statement line.
 */
export function statementRows(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const found = [];
  let pending = null;
  for (const line of lines) {
    const d = line.match(DATE);
    const dateAt = d ? line.indexOf(d[0].trim()) : -1;
    if (d && dateAt <= 12) {
      const date = d[6] ? `${d[6]}-${d[7]}-${d[8]}` : `${d[4].length === 2 ? `20${d[4]}` : d[4]}-${d[3].padStart(2, '0')}-${d[2].padStart(2, '0')}`;
      let rest = line.slice(dateAt + d[0].trim().length);
      // A second date right after (value date): drop it.
      rest = rest.replace(new RegExp(`^\\s*${DATE.source}`), ' ');
      const amounts = [...rest.matchAll(AMOUNT)].map((m) => ({ v: toNumber(m[3], m[5]) * (/[−-]/.test(m[2]) ? -1 : 1), signed: !!m[2], at: m.index }));
      if (!amounts.length) { pending = { date, desc: rest.trim() }; continue; }
      const desc = rest.slice(0, amounts[0].at).replace(CUR, '').trim() || (pending?.desc || '');
      found.push({ date, desc, amounts, cur: (rest.match(CUR)?.[1] || '').toUpperCase(), line });
      pending = null;
    } else if (pending) {
      // The amount on the next line (some layouts wrap).
      const amounts = [...line.matchAll(AMOUNT)].map((m) => ({ v: toNumber(m[3], m[5]) * (/[−-]/.test(m[2]) ? -1 : 1), signed: !!m[2], at: m.index }));
      if (amounts.length) { found.push({ date: pending.date, desc: `${pending.desc} ${line.slice(0, amounts[0].at)}`.trim(), amounts, cur: (line.match(CUR)?.[1] || '').toUpperCase(), line }); pending = null; }
      else pending.desc = `${pending.desc} ${line}`.trim().slice(0, 200);
    } else if (found.length && !line.match(AMOUNT) && line.length < 80 && !/^(pag|page|стр|total|sold|balance|итого)/i.test(line)) {
      // A wrapped description under the last row.
      const last = found[found.length - 1];
      if (last.desc.length < 120) last.desc = `${last.desc} ${line}`.trim();
    }
  }
  if (!found.length) return [];
  const anySign = found.some((r) => r.amounts.some((a) => a.signed && a.v < 0));
  const fmt = (v) => (v == null ? '' : v.toFixed(2));
  const rows = [['Date', 'Description', 'Amount', 'Amount 2', 'Balance', 'Currency']];
  for (const r of found) {
    const a = r.amounts.slice();
    const balance = a.length >= 2 ? a.pop().v : null;
    let first = a[0].v;
    if (!anySign) first = IN_WORDS.test(r.desc) ? Math.abs(first) : -Math.abs(first);
    rows.push([r.date, r.desc, fmt(first), a[1] ? fmt(a[1].v) : '', fmt(balance), r.cur]);
  }
  return rows;
}

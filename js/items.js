// What was on the receipt (pure, tested: tests/items.test.js). A record can keep its items
// (tx.items = [{ name, qty, amount }], amount = the line's total in the record's currency, bani),
// so you can see what milk or fuel cost over time.
import { evalAmount } from './money.js';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const itemKey = (name) => clean(name).toLowerCase();

/**
 * Lines typed or pasted, one item a line: "milk 22.50", "2 x bread 12", "fuel 35.2 l 890",
 * "eggs 10 buc 38". The last number is the line's total; "2 x" or "2 buc" before or after the
 * name is how many. Returns { items, bad: [lines that have no amount] }.
 */
export function parseItems(text) {
  const items = [];
  const bad = [];
  for (const raw of String(text ?? '').split(/\n|;/)) {
    const line = clean(raw);
    if (!line) continue;
    const m = line.match(/^(.*?)[\s:=]+(-?[\d][\d\s.,]*)\s*(?:lei|mdl|leu|usd|eur|\$|€)?$/i);
    const amount = m ? evalAmount(m[2].replace(/\s/g, '')) : null;
    if (!m || !(amount > 0)) { bad.push(line); continue; }
    let name = clean(m[1]);
    let qty = 1;
    let q = name.match(/^(\d+(?:[.,]\d+)?)\s*(?:x|×|buc|pcs|kg|l|g)?\s+(.+)$/i) || name.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(?:x|×|buc|pcs|kg|l|g)$/i);
    if (q) {
      const first = /^\d/.test(q[1]);
      const n = Number(String(first ? q[1] : q[2]).replace(',', '.'));
      if (n > 0 && n < 10000) { qty = n; name = clean(first ? q[2] : q[1]); }
    }
    name = name.replace(/^[x×]\s+/i, '').replace(/[-–:]+$/, '').trim();
    if (!name) { bad.push(line); continue; }
    items.push({ name: name.slice(0, 60), qty, amount });
  }
  return { items, bad };
}

/** Items as stored: a name, how many (above 0) and a whole amount above 0; 60 at most. */
export function cleanItems(items) {
  return (Array.isArray(items) ? items : []).map((x) => ({ name: clean(x?.name).slice(0, 60), qty: Number(x?.qty) > 0 ? Number(x.qty) : 1, amount: Math.round(Number(x?.amount)) }))
    .filter((x) => x.name && Number.isSafeInteger(x.amount) && x.amount > 0).slice(0, 60);
}
export const itemsTotal = (items) => cleanItems(items).reduce((a, x) => a + x.amount, 0);
/** Items back as text, for the box you edit them in. */
export const itemsText = (items) => cleanItems(items).map((x) => `${x.qty !== 1 ? `${x.qty} x ` : ''}${x.name} ${x.amount / 100}`).join('\n');

/** Every time each thing was bought: Map key → [{ id, date, name, qty, amount, unit, currency, shop }], oldest first. */
export function priceHistory(state) {
  const out = new Map();
  for (const t of state.tx || []) {
    if (t.type !== 'expense' || !Array.isArray(t.items)) continue;
    for (const x of cleanItems(t.items)) {
      const k = itemKey(x.name);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push({ id: t.id, date: t.date, name: x.name, qty: x.qty, amount: x.amount, unit: Math.round(x.amount / x.qty), currency: t.currency, shop: t.note || '' });
    }
  }
  for (const rows of out.values()) rows.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

/** The things you buy, most bought first: [{ key, name, count, last, first, low, high, change (share, last against first), currency }]. */
export function itemList(state) {
  const out = [];
  for (const [key, rows] of priceHistory(state)) {
    const units = rows.map((r) => r.unit);
    const first = rows[0];
    const last = rows.at(-1);
    out.push({ key, name: last.name, count: rows.length, last: last.unit, lastDate: last.date, first: first.unit, low: Math.min(...units), high: Math.max(...units), change: rows.length > 1 && first.unit > 0 ? (last.unit - first.unit) / first.unit : 0, currency: last.currency });
  }
  return out.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

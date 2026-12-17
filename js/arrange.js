// Arrange your own page: the sections of a long page (Plan, Reports) in the order you want,
// with the ones you never read hidden. Pure and tested (tests/arrange.test.js); the sheet is
// js/screens/arrange.js.
//   A screen writes its page as usual and puts mark(id) before each movable section.
//   arrangeHTML(html, layout) puts the sections in your order and leaves the hidden ones out.
//   meta.pageLayout = { [page]: { order: [id…], hidden: [id…] } }   (this device only)
// A section the layout doesn't know yet (added by an update) keeps its usual place.

const RE = /<!--sec:([a-z0-9-]+)-->/g;
export const mark = (id) => `<!--sec:${id}-->`;

/** A stored layout made safe for the sections a page has now (`ids` in their usual order). */
export function cleanLayout(raw, ids) {
  const known = new Set(ids);
  const mine = (Array.isArray(raw?.order) ? raw.order : []).filter((id, i, a) => known.has(id) && a.indexOf(id) === i);
  const order = [...mine];
  // New sections go where they usually sit: right after the section before them.
  ids.forEach((id, i) => {
    if (order.includes(id)) return;
    const before = ids.slice(0, i).reverse().find((x) => order.includes(x));
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id);
  });
  return { order, hidden: (Array.isArray(raw?.hidden) ? raw.hidden : []).filter((id, i, a) => known.has(id) && a.indexOf(id) === i) };
}

/** The ids marked in a page, in the order written. */
export const sectionIds = (html) => [...String(html).matchAll(RE)].map((m) => m[1]);

/** The page with its marked sections in the layout's order, hidden ones left out. What comes before the first mark stays on top. */
export function arrangeHTML(html, raw) {
  const parts = String(html).split(RE); // [head, id, chunk, id, chunk, …]
  if (parts.length < 3) return html;
  const chunks = new Map();
  for (let i = 1; i < parts.length; i += 2) chunks.set(parts[i], (chunks.get(parts[i]) || '') + parts[i + 1]);
  const { order, hidden } = cleanLayout(raw, [...chunks.keys()]);
  return parts[0] + order.filter((id) => !hidden.includes(id)).map((id) => chunks.get(id)).join('');
}

/** One section up (dir −1) or down (+1). */
export function moveSection(raw, ids, id, dir) {
  const l = cleanLayout(raw, ids);
  const i = l.order.indexOf(id);
  const j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= l.order.length) return l;
  [l.order[i], l.order[j]] = [l.order[j], l.order[i]];
  return l;
}

/** Shows a hidden section, hides a shown one. */
export function toggleSection(raw, ids, id) {
  const l = cleanLayout(raw, ids);
  if (!ids.includes(id)) return l;
  l.hidden = l.hidden.includes(id) ? l.hidden.filter((x) => x !== id) : [...l.hidden, id];
  return l;
}

/** True when the layout is the usual one (nothing moved, nothing hidden). */
export const isUsual = (raw, ids) => { const l = cleanLayout(raw, ids); return !l.hidden.length && l.order.every((id, i) => id === ids[i]); };

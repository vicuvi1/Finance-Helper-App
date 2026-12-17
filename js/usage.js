// What you really use: how often each screen is opened, counted on this device only.
// Pure and tested (tests/usage.test.js); the card is js/screens/usage.js (Settings → General).
//
//   { since: 'YYYY-MM-DD', off?: true, tabs: { [screen]: { [day]: opens } } }
//   kept by the screen in this device's own storage (localStorage `finance-helper.usage`), apart
//   from your money data: it is not synced and not in what the bot or the coach see.
//   Days older than KEEP are dropped, so this stays a few kilobytes.
// noteOpen() is called when you move to another screen (not on every redraw).

import { addDays, daysBetween } from './dates.js';

export const KEEP = 90; // days kept
export const WINDOW = 30; // "lately"
export const ENOUGH = 14; // days of counting before a screen is called unused

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const clean = (u) => (u && typeof u === 'object' && DAY.test(u.since || '') && u.tabs && typeof u.tabs === 'object' ? u : null);

/** The counter with one more open of `tab` on `today` (a new object; unchanged while switched off). */
export function noteOpen(usage, tab, today) {
  const u = clean(usage) || { since: today, tabs: {} };
  if (u.off || !tab) return u;
  const cut = addDays(today, -KEEP);
  const tabs = {};
  for (const [k, days] of Object.entries(u.tabs)) {
    const kept = Object.fromEntries(Object.entries(days || {}).filter(([d, n]) => DAY.test(d) && d > cut && n > 0));
    if (Object.keys(kept).length) tabs[k] = kept;
  }
  tabs[tab] = { ...(tabs[tab] || {}), [today]: (tabs[tab]?.[today] || 0) + 1 };
  return { ...u, since: u.since > today ? today : u.since, tabs };
}

/**
 * screens: [{ id, name, area? }] in menu order. →
 * { on, since, tracked (days of counting, at most KEEP), enough (tracked ≥ ENOUGH),
 *   rows: [{ id, name, area, opens (last 30 days), days (distinct days of them), last ('YYYY-MM-DD' | null), share }] most used first,
 *   unused: [rows not opened in the last 30 days] (only once `enough`), total }
 */
export function usageReport(usage, today, screens) {
  const u = clean(usage);
  const from = addDays(today, -WINDOW + 1);
  const rows = screens.map((s) => {
    const days = Object.entries(u?.tabs?.[s.id] || {}).filter(([d]) => DAY.test(d) && d <= today);
    const recent = days.filter(([d]) => d >= from);
    return { id: s.id, name: s.name, area: s.area || '', opens: recent.reduce((a, [, n]) => a + n, 0), days: recent.length, last: days.map(([d]) => d).sort().at(-1) || null };
  });
  const total = rows.reduce((a, r) => a + r.opens, 0);
  const max = Math.max(1, ...rows.map((r) => r.opens));
  for (const r of rows) r.share = r.opens / max;
  const tracked = u ? Math.min(KEEP, Math.max(1, daysBetween(u.since, today) + 1)) : 0;
  const enough = tracked >= ENOUGH;
  const sorted = [...rows].sort((a, b) => b.opens - a.opens || (b.last || '').localeCompare(a.last || ''));
  return { on: !u?.off, since: u?.since || null, tracked, enough, rows: sorted, unused: enough ? rows.filter((r) => !r.opens) : [], total };
}

/** Counting switched on or off (what was counted stays). */
export function setCounting(usage, on, today) {
  const { off: _off, ...u } = clean(usage) || { since: today, tabs: {} };
  return on ? u : { ...u, off: true };
}

// Backup history rules (pure, tested): one file per day named
// finance-helper-YYYY-MM-DD.json; keep the last 30 days, and the first
// backup of each month for 24 months.

export const backupName = (iso) => `finance-helper-${iso}.json`;
export const dateOf = (name) => /(\d{4}-\d{2}-\d{2})/.exec(name)?.[1] || null;

// Names to delete from a list of backup file names.
export function toPrune(names, today, { days = 30, months = 24 } = {}) {
  const t = Date.parse(`${today}T00:00:00Z`);
  const dated = names.map((n) => ({ n, d: dateOf(n) })).filter((x) => x.d).sort((a, b) => a.d.localeCompare(b.d));
  const firstOfMonth = new Set();
  const seen = new Set();
  for (const x of dated) {
    const m = x.d.slice(0, 7);
    if (!seen.has(m)) { seen.add(m); firstOfMonth.add(x.n); }
  }
  return dated.filter((x) => {
    const age = (t - Date.parse(`${x.d}T00:00:00Z`)) / 864e5;
    if (age < days) return false;
    if (firstOfMonth.has(x.n) && age < months * 31) return false;
    return true;
  }).map((x) => x.n);
}

// ---------- The server's backups (api/_backups.mjs) ----------
// Which to keep, from their info rows [{ id, at (ms), kind, keep? }]:
//   - everything from the last 30 days;
//   - "before a restore" copies for 90 days;
//   - the first backup of each week for 13 weeks, and of each month for 2 years;
//   - a backup protected by the shrink guard (`keep`: the last good copy before records
//     disappeared) for 2 years.
// → the ids to delete. Pure: callers pass `now`.
export const SERVER_KEEP = { days: 30, restoreDays: 90, weeks: 13, months: 24, protectedDays: 730 };
const DAY = 86400_000;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
// The Monday of the week a day is in ('YYYY-MM-DD').
const weekKey = (ms) => { const d = new Date(ms); const w = (d.getUTCDay() + 6) % 7; return dayKey(ms - w * DAY); };

export function serverPrune(list, now, rules = SERVER_KEEP) {
  const rows = (list || []).filter((b) => b && typeof b.id === 'string' && Number.isFinite(b.at)).sort((a, b) => a.at - b.at);
  const firstOf = (key) => { const seen = new Set(); const out = new Set(); for (const b of rows) { const k = key(b.at); if (!seen.has(k)) { seen.add(k); out.add(b.id); } } return out; };
  const weekFirst = firstOf(weekKey);
  const monthFirst = firstOf((ms) => dayKey(ms).slice(0, 7));
  return rows.filter((b) => {
    const age = (now - b.at) / DAY;
    if (age < rules.days) return false;
    if (b.kind === 'before-restore' && age < rules.restoreDays) return false;
    if (b.keep && age < rules.protectedDays) return false;
    if (weekFirst.has(b.id) && age < rules.weeks * 7) return false;
    if (monthFirst.has(b.id) && age < rules.months * 31) return false;
    return true;
  }).map((b) => b.id);
}

/** Every record a copy holds: the everyday list and the archived years (js/archive.js). */
export function recordCount(data) {
  const years = data?.settings?.archive?.years || {};
  return (Array.isArray(data?.tx) ? data.tx.length : 0) + Object.values(years).reduce((n, y) => n + (Array.isArray(y) ? y.length : 0), 0);
}

/**
 * The shrink guard: true when `now` records is clearly fewer than `before` (at least
 * 20 records and at least 10% gone). A normal day of deleting a few never trips it.
 */
export const shrank = (before, now) => Number.isFinite(before) && Number.isFinite(now) && before - now >= Math.max(20, Math.ceil(before * 0.1));

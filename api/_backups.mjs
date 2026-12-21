// Daily backups of Money on your own server. Every night (the morning cron,
// api/cron.mjs) the whole stored copy is saved, compressed, in sys_money_backups
// (a sys_ table: /api/db can't touch it). Restoring puts a backup back as the
// shared copy with a new `restore` mark, so every device takes it on its next
// sync (js/cloud.js: it backs itself up first).
//
// Every backup is read back right after it is written and compared with what was
// saved (a SHA-256 of the text, and its record count): one that doesn't read back
// whole is removed and the night counts as failed. Kept (js/backups.js serverPrune):
// 30 days, then one a week for 13 weeks and one a month for 2 years; copies made
// before a restore 90 days.
// The shrink guard: when tonight's copy holds clearly fewer records than the last
// backup (at least 20 and 10%: js/backups.js shrank), that last backup is protected
// for 2 years and the result says so (`shrink`), so the cron can warn you.
// The mass-change guard: when many records (at least 50 and a quarter of those in both) have a
// different amount, date, type, account or currency than in the last backup (a bug rewriting
// them), that backup is protected the same way and the result says so (`mass`).
// sys_money_backup_check keeps, per backup: its SHA-256, all records (archive
// included), `keep` (protected) and a note.

import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash, randomBytes } from 'node:crypto'
import { serverPrune, recordCount, shrank } from '../js/backups.js'
import { normalizeState } from '../js/model.js'
import { run } from './_lib.mjs'
import { atomic, readValue, readRaw, writeValue, wholeText } from './_money.mjs'

const T = 'CREATE TABLE IF NOT EXISTS sys_money_backups (id TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (id, idx))'
const TI = 'CREATE TABLE IF NOT EXISTS sys_money_backup_info (id TEXT PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, records INTEGER NOT NULL, chars INTEGER NOT NULL, size INTEGER NOT NULL)'
const TC = 'CREATE TABLE IF NOT EXISTS sys_money_backup_check (id TEXT PRIMARY KEY, sha TEXT NOT NULL, total INTEGER NOT NULL, keep INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT \'\')'
const TV = 'CREATE TABLE IF NOT EXISTS sys_money_backup_verify (id TEXT PRIMARY KEY, at INTEGER NOT NULL, checked INTEGER NOT NULL, bad TEXT NOT NULL, drill TEXT NOT NULL)'
const CHUNK = 600_000 // characters of base64 per row (well under a request's size)
export const KEEP_DAYS = 30 // everything from the last 30 days (longer: js/backups.js SERVER_KEEP)
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')
const isCasConflict = (e) => /sys_cas|CHECK constraint failed|ok = 1|parts_ok/i.test(String(e?.message ?? e))

const parse = (raw) => { try { return raw ? JSON.parse(raw) : null } catch { return null } }

/** The calendar day in Moldova. */
const dayOf = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Chisinau', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))

/**
 * Saves the current server copy. kind: 'daily' (one per day: a second one that day
 * replaces it unless the first was protected) | 'manual' | 'before-restore'. Returns
 * the backup's info (with `sha`, `total` and, when the shrink guard tripped,
 * `shrink: { from, to, kept }`), or null when there is nothing to save yet. Throws when
 * the backup doesn't read back whole.
 */
export async function makeBackup(cfg, { kind = 'daily', now = Date.now(), fetchImpl = fetch } = {}) {
  const { raw } = await readRaw(cfg, fetchImpl)
  if (raw == null) return null
  const text = await wholeText(cfg, raw, fetchImpl)
  const value = parse(text)
  if (!value?.data) return null
  const existing = await listBackups(cfg, fetchImpl)
  let id = kind === 'daily' ? dayOf(now) : `${dayOf(now)}-${kind}-${now.toString(36)}`
  // Never overwrite a protected (keep = 1) daily backup on the same day.
  if (kind === 'daily' && existing.some((b) => b.id === id && b.keep)) {
    id = `${dayOf(now)}-daily-${now.toString(36)}`
  }
  const sha = sha256(text)
  const total = recordCount(value.data)
  const b64 = gzipSync(Buffer.from(text, 'utf8')).toString('base64')
  const tmpId = `__tmp_${id}_${randomBytes(6).toString('hex')}`
  const rows = []
  for (let i = 0; i * CHUNK < b64.length; i++) rows.push(['INSERT INTO sys_money_backups (id, idx, data) VALUES (?, ?, ?)', [tmpId, i, b64.slice(i * CHUNK, (i + 1) * CHUNK)]])
  const info = { id, at: now, kind, records: (value.data.tx || []).length, chars: text.length, size: b64.length, sha, total }

  // The shrink guard: compared with the newest other backup.
  const prev = existing.find((b) => b.id !== id)
  let note = ''
  // A restore you made on purpose at or after that backup is not a loss (its mark is restore-<time in base 36>).
  const restoredAt = /^restore-([0-9a-z]+)$/.test(value.restore || '') ? parseInt(value.restore.slice(8), 36) : 0
  const protect = (why) => run(cfg, [[TC], ['UPDATE sys_money_backup_check SET keep = 1 WHERE id = ?', [prev.id]],
    ['INSERT OR IGNORE INTO sys_money_backup_check (id, sha, total, keep, note) VALUES (?, ?, ?, 1, ?)', [prev.id, prev.sha || '', prev.total, why]]], fetchImpl)
  if (prev && shrank(prev.total, total) && !(restoredAt >= prev.at)) {
    info.shrink = { from: prev.total, to: total, kept: prev.id }
    note = `${prev.total} records in ${prev.id}, ${total} now`
    await protect('kept: records disappeared after it')
  } else if (prev && !(restoredAt >= prev.at)) {
    // The mass-change guard: many records whose amount, date, type, account or currency changed at once.
    const before = parse(await readBackup(cfg, prev.id, fetchImpl).catch(() => null))?.data
    const changed = before ? massChanged(before, value.data) : null
    if (changed) {
      info.mass = { changed: changed.changed, of: changed.of, kept: prev.id }
      note = `${changed.changed} of ${changed.of} records changed since ${prev.id}`
      await protect('kept: many records changed after it')
    }
  }

  // Write chunks under a staging id first, read back and verify, and only then atomically swap into place
  // so a failed write or read-back never destroys today's earlier good backup.
  await run(cfg, [[T], [TI], [TC]], fetchImpl)
  try {
    for (let i = 0; i < rows.length; i += 2) await run(cfg, rows.slice(i, i + 2), fetchImpl)
    const back = await readBackup(cfg, tmpId, fetchImpl).catch(() => null)
    if (back == null || sha256(back) !== sha || recordCount(parse(back)?.data) !== total) {
      throw new Error('The backup did not read back whole, so it was not kept')
    }
    await atomic(cfg, [
      ['DELETE FROM sys_money_backup_info WHERE id = ?', [id]],
      ['DELETE FROM sys_money_backup_check WHERE id = ?', [id]],
      ['DELETE FROM sys_money_backups WHERE id = ?', [id]],
      ['UPDATE sys_money_backups SET id = ? WHERE id = ?', [id, tmpId]],
      ['INSERT INTO sys_money_backup_check (id, sha, total, keep, note) VALUES (?, ?, ?, 0, ?)', [id, sha, total, note]],
      ['INSERT INTO sys_money_backup_info (id, at, kind, records, chars, size) VALUES (?, ?, ?, ?, ?, ?)', [id, now, kind, info.records, info.chars, info.size]],
    ], fetchImpl)
  } catch (e) {
    await run(cfg, [['DELETE FROM sys_money_backups WHERE id = ?', [tmpId]]], fetchImpl).catch(() => {})
    throw e
  }
  await pruneBackups(cfg, { now, fetchImpl })
  return info
}

/** Keeps what js/backups.js serverPrune keeps (30 days, then weekly and monthly, protected copies). */
export async function pruneBackups(cfg, { now = Date.now(), fetchImpl = fetch } = {}) {
  const gone = serverPrune(await listBackups(cfg, fetchImpl, { limit: 2000 }), now)
  for (let i = 0; i < gone.length; i += 20) {
    const ids = gone.slice(i, i + 20)
    const q = ids.map(() => '?').join(', ')
    await run(cfg, [[T], [TI], [TC],
      [`DELETE FROM sys_money_backups WHERE id IN (${q})`, ids],
      [`DELETE FROM sys_money_backup_check WHERE id IN (${q})`, ids],
      [`DELETE FROM sys_money_backup_info WHERE id IN (${q})`, ids],
    ], fetchImpl)
  }
  return gone.length
}

/**
 * All backups, newest first: [{ id, at, kind, records, chars, size, sha ('' for one made before
 * checks existed), total (all records, archive included), checked, keep, note }].
 */
export async function listBackups(cfg, fetchImpl = fetch, { limit = 100 } = {}) {
  const [, , , rows] = await run(cfg, [[T], [TI], [TC], [`SELECT i.id, i.at, i.kind, i.records, i.chars, i.size, c.sha, c.total, c.keep, c.note FROM sys_money_backup_info i LEFT JOIN sys_money_backup_check c ON c.id = i.id ORDER BY i.at DESC LIMIT ${Math.max(1, Math.min(5000, Number(limit) || 100))}`]], fetchImpl)
  return rows.map(([id, at, kind, records, chars, size, sha, total, keep, note]) => ({
    id: String(id), at: Number(at), kind: String(kind), records: Number(records), chars: Number(chars), size: Number(size),
    sha: sha ? String(sha) : '', total: total == null ? Number(records) : Number(total), checked: !!sha, keep: Number(keep) === 1, note: note ? String(note) : '',
  }))
}

/** A backup's whole text, or null. */
export async function readBackup(cfg, id, fetchImpl = fetch) {
  const [, rows] = await run(cfg, [[T], ['SELECT data FROM sys_money_backups WHERE id = ? ORDER BY idx', [String(id)]]], fetchImpl)
  if (!rows.length) return null
  return gunzipSync(Buffer.from(rows.map((r) => String(r[0])).join(''), 'base64')).toString('utf8')
}

/**
 * Puts a backup back: first a backup of how things are now (so this can be undone by
 * restoring that one), then the backup becomes the shared copy with a new restore mark.
 */
export async function restoreBackup(cfg, id, { now = Date.now(), fetchImpl = fetch } = {}) {
  const text = await readBackup(cfg, id, fetchImpl)
  const old = parse(text)
  if (!old?.data) throw new Error('That backup is gone or damaged')
  // Checked backups must still match what was saved.
  const info = (await listBackups(cfg, fetchImpl, { limit: 2000 })).find((b) => b.id === String(id))
  if (info?.sha && sha256(text) !== info.sha) throw new Error('That backup has changed since it was saved, so it was not restored')
  return { restored: id, ...(await putBack(cfg, old.data, { now, fetchImpl })) }
}

/**
 * A restore made on a device (from a file or one of its own backups): `text` is the restored
 * Money (the shared part, js/cloud.js share). Same as restoreBackup: a backup of now first,
 * then it becomes the shared copy with a new restore mark, so every device takes it.
 */
export async function restoreData(cfg, text, { now = Date.now(), fetchImpl = fetch } = {}) {
  const data = parse(text)
  if (!data || typeof data !== 'object' || !Array.isArray(data.tx) || !data.settings || typeof data.settings !== 'object') throw new Error('That is not Money data, so nothing was restored')
  return { restored: 'device', ...(await putBack(cfg, data, { now, fetchImpl })) }
}

async function putBack(cfg, data, { now, fetchImpl }) {
  const before = await makeBackup(cfg, { kind: 'before-restore', now, fetchImpl })
  const mark = `restore-${now.toString(36)}`
  let last
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await readValue(cfg, fetchImpl)
    const at = now + attempt
    const next = JSON.stringify({ savedAt: at, editedAt: at, data, restore: mark })
    try {
      await writeValue(cfg, next, cur.raw, at, fetchImpl)
      return { records: (data.tx || []).length, before: before?.id || null, restore: mark }
    } catch (e) {
      last = e
      if (!isCasConflict(e)) throw e
    }
  }
  throw last
}

/**
 * The weekly check of every backup (api/cron.mjs, Sundays, or op backup-verify): each one is
 * read back and compared with its SHA-256 from when it was saved; then a trial restore of the
 * newest one (loaded the way the app loads data) must keep every record. A backup made before
 * checks existed is checked for being readable only.
 * → { at, checked, bad: [{ id, why }], drill: { id, records, ok, why } | null }, also kept for
 * the app (lastVerify).
 */
export async function verifyBackups(cfg, { now = Date.now(), fetchImpl = fetch } = {}) {
  const list = await listBackups(cfg, fetchImpl, { limit: 2000 })
  const bad = []
  let checked = 0
  let drill = null
  for (const b of list) {
    let text = null
    try { text = await readBackup(cfg, b.id, fetchImpl) } catch { /* below */ }
    const value = parse(text)
    let why = ''
    if (!text || !value?.data) why = 'cannot be read'
    else if (b.sha && sha256(text) !== b.sha) why = 'changed since it was saved'
    else if (b.sha && recordCount(value.data) !== b.total) why = 'holds a different number of records than when it was saved'
    checked++
    if (why) { bad.push({ id: b.id, why }); continue }
    if (!drill) {
      // The trial restore: what the app would keep of it.
      const kept = normalizeState(value.data)
      const want = (value.data.tx || []).length
      drill = { id: b.id, records: want, ok: kept.tx.length === want, why: kept.tx.length === want ? '' : `${want - kept.tx.length} records would not load` }
    }
  }
  const out = { at: now, checked, bad, drill }
  await run(cfg, [[TV], ['INSERT OR REPLACE INTO sys_money_backup_verify (id, at, checked, bad, drill) VALUES (?, ?, ?, ?, ?)', ['last', now, checked, JSON.stringify(bad), JSON.stringify(drill)]]], fetchImpl)
  return out
}

/** The last weekly check (verifyBackups), or null before the first. */
export async function lastVerify(cfg, fetchImpl = fetch) {
  const [, rows] = await run(cfg, [[TV], ['SELECT at, checked, bad, drill FROM sys_money_backup_verify WHERE id = ?', ['last']]], fetchImpl)
  if (!rows.length) return null
  const [at, checked, bad, drill] = rows[0]
  return { at: Number(at), checked: Number(checked), bad: parse(String(bad)) || [], drill: parse(String(drill)) }
}

/** How many records kept their id but changed what they are (amount, date, type, account, currency). null below the guard's line. */
export function massChanged(before, after) {
  const sig = (t) => `${t.amount}|${t.date}|${t.type}|${t.account ?? t.from ?? ''}|${t.currency ?? ''}`
  const old = new Map((before?.tx || []).filter((t) => t && typeof t.id === 'string').map((t) => [t.id, sig(t)]))
  let of = 0
  let changed = 0
  for (const t of after?.tx || []) {
    if (!t || !old.has(t.id)) continue
    of++
    if (old.get(t.id) !== sig(t)) changed++
  }
  return changed >= Math.max(50, Math.ceil(of * 0.25)) ? { changed, of } : null
}

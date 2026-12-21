// Synced receipt files on the server (accessed only through POST /api/money
// with a verified Bearer session — never exposed to /api/db).
// Images are already shrunk client-side (≤ 1600px JPEG); we cap each payload
// safely below Vercel's 4.5 MB request limit.
import { run } from './_lib.mjs'

export const RECEIPTS_TABLE = 'money_receipts'
export const MAX_B64_CHARS = 3_400_000 // ~2.55 MB binary
const RID_RE = /^r-[a-z0-9_-]{3,80}$/i
const MIME_RE = /^(image\/(jpeg|png|webp|heic|heif|gif)|application\/pdf)$/i

const DDL = `CREATE TABLE IF NOT EXISTS ${RECEIPTS_TABLE} (
  rid TEXT PRIMARY KEY,
  tx_id TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT 'receipt',
  mime TEXT NOT NULL DEFAULT 'image/jpeg',
  size INTEGER NOT NULL DEFAULT 0,
  b64 TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0
)`

let ready = false
async function ensureTable(cfg, fetchImpl = fetch) {
  if (ready) return
  await run(cfg, [[DDL]], fetchImpl)
  ready = true
}

/** For tests (when switching in-memory SQLite instances). */
export function resetReceiptsTableReady() { ready = false }

export function cleanReceiptMeta(row) {
  const [rid, txId, date, note, name, mime, size, updatedAt, deleted] = row
  return {
    rid: String(rid),
    txId: String(txId || ''),
    date: String(date || ''),
    note: String(note || ''),
    name: String(name || 'receipt'),
    mime: String(mime || 'image/jpeg'),
    size: Number(size) || 0,
    updatedAt: Number(updatedAt) || 0,
    deleted: !!Number(deleted),
  }
}

export async function listReceipts(cfg, fetchImpl = fetch) {
  await ensureTable(cfg, fetchImpl)
  const [rows] = await run(cfg, [[
    `SELECT rid, tx_id, date, note, name, mime, size, updated_at, deleted FROM ${RECEIPTS_TABLE} ORDER BY updated_at DESC`,
  ]], fetchImpl)
  return rows.map(cleanReceiptMeta)
}

export async function putReceipt(cfg, item = {}, now = Date.now(), fetchImpl = fetch) {
  const rid = String(item.rid || '')
  if (!RID_RE.test(rid)) throw new Error('Invalid receipt id')
  const mime = String(item.mime || 'image/jpeg')
  if (!MIME_RE.test(mime)) throw new Error('Unsupported receipt file type')
  const b64 = String(item.b64 || '')
  if (!b64 || b64.length > MAX_B64_CHARS) throw new Error('Receipt file is too large for cloud sync (max ~2.5 MB)')
  const txId = String(item.txId || '').slice(0, 80)
  const date = String(item.date || '').slice(0, 16)
  const note = String(item.note || '').slice(0, 200)
  const name = String(item.name || 'receipt').slice(0, 160)
  const size = Math.max(0, Number(item.size) || Math.floor(b64.length * 0.75))
  const updatedAt = Number(item.updatedAt) || now
  await ensureTable(cfg, fetchImpl)
  await run(cfg, [[
    `INSERT INTO ${RECEIPTS_TABLE} (rid, tx_id, date, note, name, mime, size, b64, updated_at, deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(rid) DO UPDATE SET
       tx_id = excluded.tx_id,
       date = excluded.date,
       note = excluded.note,
       name = excluded.name,
       mime = excluded.mime,
       size = excluded.size,
       b64 = excluded.b64,
       updated_at = excluded.updated_at,
       deleted = 0
     WHERE (${RECEIPTS_TABLE}.deleted = 0 AND excluded.updated_at >= ${RECEIPTS_TABLE}.updated_at)
        OR (${RECEIPTS_TABLE}.deleted = 1 AND excluded.updated_at > ${RECEIPTS_TABLE}.updated_at)`,
    [rid, txId, date, note, name, mime, size, b64, updatedAt],
  ]], fetchImpl)
  return { rid, size, updatedAt, cloud: true }
}

export async function getReceipt(cfg, rid, fetchImpl = fetch) {
  const id = String(rid || '')
  if (!RID_RE.test(id)) throw new Error('Invalid receipt id')
  await ensureTable(cfg, fetchImpl)
  const [rows] = await run(cfg, [[
    `SELECT rid, tx_id, date, note, name, mime, size, updated_at, deleted, b64 FROM ${RECEIPTS_TABLE} WHERE rid = ?`,
    [id],
  ]], fetchImpl)
  if (!rows.length) return null
  const row = rows[0]
  const meta = cleanReceiptMeta(row)
  if (meta.deleted) return { ...meta, b64: '' }
  return { ...meta, b64: String(row[9] || '') }
}

export async function deleteReceipt(cfg, rid, now = Date.now(), fetchImpl = fetch) {
  const id = String(rid || '')
  if (!RID_RE.test(id)) throw new Error('Invalid receipt id')
  await ensureTable(cfg, fetchImpl)
  await run(cfg, [[
    `INSERT INTO ${RECEIPTS_TABLE} (rid, tx_id, date, note, name, mime, size, b64, updated_at, deleted)
     VALUES (?, '', '', '', '', 'image/jpeg', 0, '', ?, 1)
     ON CONFLICT(rid) DO UPDATE SET b64 = '', size = 0, updated_at = excluded.updated_at, deleted = 1`,
    [id, now],
  ]], fetchImpl)
  return { rid: id, deleted: true, updatedAt: now }
}

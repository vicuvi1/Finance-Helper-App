// The locked copy that leaves the server (js/offsite.js says why and how it is locked): once a
// week (the Sunday morning job, api/cron.mjs) or on demand, your Money as a file locked with your
// password goes to your own Telegram chat through the money bot. Kept in sys_money_offsite (a
// sys_ table: /api/db can't read it): the key and salt the browser made from your password, on/off,
// and how the last send went. Turning it off forgets the key.

import { run } from './_lib.mjs'
import { readRaw, wholeText } from './_money.mjs'
import { lockWithKey, validKey, offsiteName } from '../js/offsite.js'
import { botConfig } from './_tgbot.mjs'

const T = 'CREATE TABLE IF NOT EXISTS sys_money_offsite (id TEXT PRIMARY KEY, key TEXT NOT NULL, salt TEXT NOT NULL, iter INTEGER NOT NULL, at INTEGER NOT NULL, last_at INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT \'\', last_name TEXT NOT NULL DEFAULT \'\')'
const dayOf = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Chisinau', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))

async function read(cfg, fetchImpl) {
  const [, rows] = await run(cfg, [[T], ['SELECT key, salt, iter, at, last_at, last_error, last_name FROM sys_money_offsite WHERE id = ?', ['cfg']]], fetchImpl)
  if (!rows.length) return null
  const [key, salt, iter, at, lastAt, lastError, lastName] = rows[0]
  return { key: String(key), salt: String(salt), iter: Number(iter), at: Number(at), lastAt: Number(lastAt), lastError: String(lastError || ''), lastName: String(lastName || '') }
}

/** { on, bot (the money bot is set up), since, lastAt, lastError, lastName } — never the key. */
export async function offsiteStatus(cfg, { env = process.env, fetchImpl = fetch } = {}) {
  const c = await read(cfg, fetchImpl)
  const bot = botConfig(env)
  return { on: !!c, bot: !!(bot.token && bot.chat), since: c?.at || 0, lastAt: c?.lastAt || 0, lastError: c?.lastError || '', lastName: c?.lastName || '' }
}

/** Turns it on with a key the browser made ({ key, salt, iter }). */
export async function offsiteSetup(cfg, k, { now = Date.now(), fetchImpl = fetch } = {}) {
  if (!validKey(k)) throw new Error('Not a usable key, so nothing was changed')
  await run(cfg, [[T], ['INSERT OR REPLACE INTO sys_money_offsite (id, key, salt, iter, at) VALUES (?, ?, ?, ?, ?)', ['cfg', k.key, k.salt, k.iter, now]]], fetchImpl)
  return { on: true }
}

export async function offsiteOff(cfg, { fetchImpl = fetch } = {}) {
  await run(cfg, [[T], ['DELETE FROM sys_money_offsite WHERE id = ?', ['cfg']]], fetchImpl)
  return { on: false }
}

/**
 * Locks the current copy and sends it to the money bot's chat. → { sent: name, size } or
 * { skipped: why }. Throws when sending fails (and keeps the error for the app to show).
 */
export async function sendOffsite(cfg, { now = Date.now(), env = process.env, fetchImpl = fetch } = {}) {
  const c = await read(cfg, fetchImpl)
  if (!c) return { skipped: 'off' }
  const bot = botConfig(env)
  const note = (err, name = '') => run(cfg, [['UPDATE sys_money_offsite SET last_error = ?, last_at = CASE WHEN ? = \'\' THEN ? ELSE last_at END, last_name = CASE WHEN ? = \'\' THEN ? ELSE last_name END WHERE id = ?', [err, err, now, err, name, 'cfg']]], fetchImpl)
  try {
    if (!bot.token || !bot.chat) throw new Error('The money bot is not set up on the server (its token and chat)')
    const { raw } = await readRaw(cfg, fetchImpl)
    if (raw == null) return { skipped: 'nothing saved yet' }
    const text = await wholeText(cfg, raw, fetchImpl)
    const box = await lockWithKey(JSON.stringify({ app: 'finance-helper', exportedAt: new Date(now).toISOString(), backupOf: dayOf(now), ...JSON.parse(text).data }), c)
    const name = offsiteName(dayOf(now))
    const body = JSON.stringify({ app: 'finance-helper', backupOf: dayOf(now), ...box })
    const form = new FormData()
    form.append('chat_id', bot.chat)
    form.append('caption', `🔒 Your Money, ${dayOf(now)}. Locked with your backup password. To restore: Settings → Data & backups → restore from a file.`)
    form.append('document', new Blob([body], { type: 'application/json' }), name)
    const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(25_000) : undefined
    const r = await fetchImpl(`${bot.api}/bot${bot.token}/sendDocument`, { method: 'POST', body: form, ...(signal ? { signal } : {}) })
    const j = await r.json().catch(() => null)
    if (!j?.ok) throw new Error(j?.description || `Telegram answered ${r.status}`)
    await note('', name)
    return { sent: name, size: body.length }
  } catch (e) {
    await note(String(e.message || e).slice(0, 200)).catch(() => {})
    throw e
  }
}

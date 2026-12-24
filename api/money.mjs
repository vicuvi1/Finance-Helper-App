// POST /api/money (Bearer session): Money's copy on the server (api/_money.mjs).
//   {op:'read'}                 → {raw, sealed, len}  the stored value (a manifest or the whole text)
//   {op:'read', from}           → {slice, len}        a slice of a whole value too big for one answer
//   {op:'parts', ids}           → {parts: {id: text}} pieces of a manifest
//   {op:'has', ids}             → {have: [id]}        which pieces the server already has
//   {op:'upload', parts}        → {n}                 pieces of a big copy, before {op:'push', manifest}
//   {op:'push', text|manifest, edited, editedAt} → {raw, changed, editedAt, restore, sealed}
//   {op:'heal', text}           → {healed}            puts back pieces the server lost
//   {op:'backups'} → {backups}   {op:'backup-now'} → {backup}   {op:'restore', id} → {restored, before}
//   {op:'restore-data', text} → {restored, records, before, restore}: a device's restore, taken by every device
//   {op:'backup-verify'} → {verify}: every backup read back now   {op:'backup-health'} → {verify}: the last such check
//   {op:'offsite-status'|'offsite-setup' {key}|'offsite-off'|'offsite-send'}: the locked weekly copy on Telegram (api/_offsite.mjs)
//   {op:'stats'}                → {moneyChars, pieces, dbBytes, devices}  Data & health
//   {op:'push-status'|'push-on' {endpoint}|'push-off' {endpoint}|'push-test'}: phone notifications (api/_moneypush.mjs)
//   {op:'push-peek', endpoint} → {alerts}: asked by the phone's offline helper WITHOUT a session; its push address is the proof
// Our own session check is the only 401; a database problem is a 503 (never a sign-out).
import { bearer, config, readBody, requireSession, send, countCall } from './_lib.mjs'
import { ANSWER_CHARS, hasParts, healCopy, incomingText, moneyStats, pushCopy, readParts, readRaw, readSlice, uploadParts } from './_money.mjs'
import { listDevices } from './_devices.mjs'
import { listBackups, makeBackup, readBackup, restoreBackup, restoreData, verifyBackups, lastVerify } from './_backups.mjs'
import { offsiteStatus, offsiteSetup, offsiteOff, sendOffsite } from './_offsite.mjs'
import { botConfig, tg, firstTime } from './_tgbot.mjs'
import { listReceipts, putReceipt, getReceipt, deleteReceipt } from './_receipts.mjs'
import { pushStatus, pushOn, pushOff, pushAlerts, peekMoney } from './_moneypush.mjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' })
  const cfg = config()
  if (!cfg.ok) return send(res, 503, { error: 'Server not set up: add TURSO_URL and TURSO_TOKEN in Vercel' })
  let body
  try {
    body = await readBody(req)
  } catch {
    return send(res, 400, { error: 'Bad request' })
  }
  // The offline helper has no session: it shows only what was queued for phones in the last half hour.
  if (body?.op === 'push-peek') {
    try { return send(res, 200, { alerts: await peekMoney(cfg, body.endpoint) }) } catch { return send(res, 503, { error: 'Not reachable now' }) }
  }
  if (!(await requireSession(res, cfg, bearer(req)))) return
  try {
    const op = body?.op
    let out
    if (op === 'read') {
      if (body.from != null) out = await readSlice(cfg, body.from)
      else {
        const r = await readRaw(cfg)
        const tooBig = r.raw != null && r.raw.length > ANSWER_CHARS
        out = { raw: tooBig ? null : r.raw, len: r.raw?.length ?? 0, sliced: tooBig, sealed: r.sealed }
      }
    } else if (op === 'parts') {
      if (!Array.isArray(body.ids) || body.ids.length > 400) return send(res, 400, { error: 'ids: up to 400' })
      const all = await readParts(cfg, body.ids)
      const parts = {}
      let size = 0
      for (const id of body.ids) {
        const t = all[id]
        if (t == null || parts[id] != null) continue
        if (size && size + t.length > ANSWER_CHARS) break
        parts[id] = t
        size += t.length
      }
      out = { parts }
    } else if (op === 'has') {
      if (!Array.isArray(body.ids) || body.ids.length > 2000) return send(res, 400, { error: 'ids: up to 2000' })
      out = { have: await hasParts(cfg, body.ids) }
    } else if (op === 'upload') {
      out = { n: await uploadParts(cfg, body.parts) }
    } else if (op === 'push') {
      let incoming
      try {
        incoming = JSON.parse(await incomingText(cfg, body))
      } catch (e) {
        return send(res, 400, { error: `Not a Money copy: ${e.message}` })
      }
      out = await pushCopy(cfg, incoming, { edited: !!body.edited, editedAt: Number(body.editedAt) || 0 })
    } else if (op === 'backups') {
      out = { backups: await listBackups(cfg) }
    } else if (op === 'offsite-status') {
      out = await offsiteStatus(cfg)
    } else if (op === 'offsite-setup') {
      out = await offsiteSetup(cfg, body.key)
    } else if (op === 'offsite-off') {
      out = await offsiteOff(cfg)
    } else if (op === 'offsite-send') {
      out = await sendOffsite(cfg)
    } else if (op === 'backup-verify') {
      out = { verify: await verifyBackups(cfg) }
    } else if (op === 'backup-health') {
      out = { verify: await lastVerify(cfg) }
    } else if (op === 'backup-now') {
      out = { backup: await makeBackup(cfg, { kind: body.late ? 'daily' : 'manual' }) }
      // The app saw no backup for over 30 hours and made one: the nightly job isn't running. Say it once a day.
      if (body.late) {
        const bot = botConfig()
        const id = `late-backup:${new Date().toISOString().slice(0, 10)}`
        if (bot.token && bot.chat && await firstTime(cfg, id).catch(() => false)) {
          out.alerted = await tg(bot, 'sendMessage', { chat_id: bot.chat, parse_mode: 'HTML', text: '⚠️ <b>The nightly backup did not run</b>\nThe app noticed no server backup for over a day and made one now, so you are covered. The nightly job on Vercel seems to be off: Vercel → your project → Settings → Cron Jobs.' }).then(() => true, () => false)
        }
      }
    } else if (op === 'backup-get') {
      // One backup's data, to download and keep (the app can lock the file with a password).
      if (typeof body.id !== 'string' || !body.id) return send(res, 400, { error: 'Which backup?' })
      const text = await readBackup(cfg, body.id)
      if (!text) return send(res, 404, { error: 'That backup is gone' })
      let data
      try { data = JSON.parse(text).data } catch { data = null }
      if (!data) return send(res, 500, { error: 'That backup is damaged' })
      out = { data }
    } else if (op === 'restore') {
      if (typeof body.id !== 'string' || !body.id) return send(res, 400, { error: 'Which backup?' })
      out = await restoreBackup(cfg, body.id)
    } else if (op === 'restore-data') {
      // A restore made on a device: its data becomes the shared copy (a backup of now first).
      if ((typeof body.text !== 'string' || !body.text) && typeof body.manifest !== 'string') return send(res, 400, { error: 'Nothing to restore' })
      out = await restoreData(cfg, await incomingText(cfg, body))
    } else if (op === 'push-status') {
      out = await pushStatus(cfg)
    } else if (op === 'push-on') {
      out = await pushOn(cfg, body.endpoint)
    } else if (op === 'push-off') {
      out = await pushOff(cfg, body.endpoint)
    } else if (op === 'push-test') {
      out = await pushAlerts(cfg, [{ id: `test:${Date.now()}`, title: 'Finance Helper', body: 'Notifications work on this phone.' }])
    } else if (op === 'stats') {
      const st = await moneyStats(cfg)
      const dev = await listDevices(cfg).catch(() => ({ devices: [] }))
      out = { ...st, devices: dev.devices }
    } else if (op === 'heal') {
      out = await healCopy(cfg, body.text)
    } else if (op === 'receipt-list') {
      out = { receipts: await listReceipts(cfg) }
    } else if (op === 'receipt-put') {
      out = await putReceipt(cfg, body.receipt || body)
    } else if (op === 'receipt-get') {
      const r = await getReceipt(cfg, body.rid)
      if (!r) return send(res, 404, { error: 'Receipt not found on server' })
      out = { receipt: r }
    } else if (op === 'receipt-del') {
      out = await deleteReceipt(cfg, body.rid)
    } else {
      return send(res, 400, { error: 'Unknown op' })
    }
    await countCall(cfg, 'money')
    send(res, 200, out)
  } catch (e) {
    const msg = String(e?.message || e)
    if (/piece|parts/i.test(msg)) return send(res, 409, { error: msg, damaged: true })
    if (/Not a Money copy|not Money data|Not a usable key|money bot is not set up|Invalid receipt|Unsupported receipt|too large for cloud/i.test(msg)) return send(res, 400, { error: msg })
    send(res, 503, { error: `Database not reachable: ${msg.slice(0, 200)}` })
  }
}

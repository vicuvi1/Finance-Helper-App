// GET/POST /api/cron?job=morning|evening — run by Vercel's scheduler (vercel.json "crons"),
// which sends Authorization: Bearer CRON_SECRET. Morning: the daily backup of Money
// (api/_backups.mjs), then the bot's morning messages. Evening: the bot's evening nudge.
// When the backup fails, or the shrink guard trips (records disappeared since the last
// backup), the bot says so at once (when it is set up): backupAlert below.
// Every morning the data check (js/integrity.js) also runs on the server's copy: a new kind of
// problem (broken links, records stored twice…) is told once (dataAlert).
import { config, cronSecretOk, run, send } from './_lib.mjs'
import { makeBackup, verifyBackups } from './_backups.mjs'
import { sendOffsite } from './_offsite.mjs'
import { runBotJob, botConfig, tg, firstTime } from './_tgbot.mjs'
import { readValue } from './_money.mjs'
import { normalizeState } from '../js/model.js'
import { dataCheck } from '../js/integrity.js'
import { phoneAlerts } from '../js/phonealerts.js'
import { pushAlerts } from './_moneypush.mjs'

export default async function handler(req, res) {
  if (!cronSecretOk(req)) return send(res, 401, { error: 'Only the scheduler' })
  const cfg = config()
  if (!cfg.ok) return send(res, 503, { error: 'Server not set up' })
  const job = new URL(req.url, 'http://x').searchParams.get('job') || 'morning'
  const out = { job }
  try {
    if (job === 'morning' || job === 'backup') out.backup = await makeBackup(cfg, { kind: 'daily' })
  } catch (e) { out.backupError = e.message }
  // Sundays (Moldova), or job=verify: every backup read back, and a trial restore of the newest.
  const sunday = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Chisinau', weekday: 'short' }).format(new Date()) === 'Sun'
  if ((job === 'morning' && sunday) || job === 'verify') {
    try { out.verify = await verifyBackups(cfg) } catch (e) { out.verifyError = e.message }
  }
  // Sundays (or job=offsite): the locked copy to your Telegram, when it is on.
  if ((job === 'morning' && sunday) || job === 'offsite') {
    try { out.offsite = await sendOffsite(cfg) } catch (e) { out.offsiteError = e.message }
  }
  if (job === 'morning' || job === 'verify') {
    try {
      const cur = await readValue(cfg)
      if (cur.value?.data) out.check = dataCheck(normalizeState(cur.value.data)).filter((x) => x.id !== 'quarantine').map(({ id, title, count }) => ({ id, title, count }))
      // Phone notifications without Telegram: today's alerts, each told once (api/_moneypush.mjs).
      if (job === 'morning' && cur.value?.data) {
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Chisinau', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
        try { out.push = await pushAlerts(cfg, phoneAlerts(normalizeState(cur.value.data), day)) } catch (e) { out.pushError = e.message }
      }
    } catch (e) { out.checkError = e.message }
  }
  const bot = botConfig()
  const alert = backupAlert(out)
  if (alert && bot.token && bot.chat) out.alerted = await tg(bot, 'sendMessage', { chat_id: bot.chat, text: alert, parse_mode: 'HTML' }).then(() => true, () => false)
  // The data check: each kind of problem is told once (until it is fixed and comes back).
  if (out.check && !out.check.length) {
    await run(cfg, [["DELETE FROM sys_bot_sent WHERE id LIKE 'datacheck:%'"]]).catch(() => {})
  } else if (out.check?.length && bot.token && bot.chat) {
    const sig = `datacheck:${out.check.map((x) => x.id).sort().join(',')}`
    if (await firstTime(cfg, sig).catch(() => false)) out.checkAlerted = await tg(bot, 'sendMessage', { chat_id: bot.chat, text: dataAlert(out.check), parse_mode: 'HTML' }).then(() => true, () => false)
  }
  try {
    if (job === 'morning' || job === 'evening') out.bot = await runBotJob(cfg, job)
  } catch (e) { out.botError = e.message }
  return send(res, (out.backupError || out.verifyError) ? 503 : 200, out)
}

const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
/** The Telegram warning for a night's backup, or '' when all is well. */
export function backupAlert(out) {
  const parts = []
  if (out.backupError) parts.push(`⚠️ <b>Tonight's backup of your Money failed</b>\n${esc(out.backupError)}\n\nYour records are still on your devices and the server. Open Settings → Data &amp; backups and press "Back up now". If it fails again, the server needs a look.`)
  if (out.verifyError) parts.push(`⚠️ <b>The weekly backup check could not run</b>\n${esc(out.verifyError)}\n\nOpen Settings → Data &amp; backups and press "Check all now".`)
  const v = out.verify
  if (v && (v.bad.length || (v.drill && !v.drill.ok))) {
    const lines = v.bad.slice(0, 5).map((b) => `• ${esc(b.id)}: ${esc(b.why)}`)
    if (v.drill && !v.drill.ok) lines.push(`• Trial restore of ${esc(v.drill.id)}: ${esc(v.drill.why)}`)
    parts.push(`⚠️ <b>The weekly check found ${v.bad.length ? `${v.bad.length} damaged backup${v.bad.length === 1 ? '' : 's'}` : 'a problem'}</b>\n${lines.join('\n')}\n\nThe other ${v.checked - v.bad.length} are whole. Press "Back up now" in Settings → Data &amp; backups to have a fresh one, and download one to keep.`)
  }
  if (out.offsiteError) parts.push(`⚠️ <b>This week's locked copy could not be sent</b>\n${esc(out.offsiteError)}\n\nYour server backups are fine. Open Settings → Data &amp; backups → "Send one now" to try again.`)
  const m = out.backup?.mass
  if (m) parts.push(`⚠️ <b>Many records changed at once</b>\n${m.changed} of ${m.of} records have a different amount, date, account or type than in the last backup.\n\nIf you didn't do that (an import, a currency fix…), restore the backup <b>${esc(m.kept)}</b>: Settings → Data &amp; backups → Server backups. It is kept safe for 2 years.`)
  const s = out.backup?.shrink
  if (s) parts.push(`⚠️ <b>Records disappeared from your Money</b>\nThe last backup had ${s.from} records, now there are ${s.to} (${s.from - s.to} fewer).\n\nIf you didn't delete them, restore the backup <b>${esc(s.kept)}</b>: Settings → Data &amp; backups → Server backups. It is kept safe for 2 years.`)
  return parts.join('\n\n')
}

/** The Telegram note for what the data check found (items: [{ title, count }]). */
export function dataAlert(items) {
  return `🧹 <b>Your Money needs a small tidy-up</b>\n${items.map((x) => `• ${esc(x.title)}: ${x.count}`).join('\n')}\n\nOpen Settings → Data &amp; health → Data check: most have a one-tap fix.`
}

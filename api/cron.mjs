// GET/POST /api/cron?job=morning|evening — run by Vercel's scheduler (vercel.json "crons"),
// which sends Authorization: Bearer CRON_SECRET. Morning: the daily backup of Money
// (api/_backups.mjs), then the bot's morning messages. Evening: the bot's evening nudge.
// When the backup fails, or the shrink guard trips (records disappeared since the last
// backup), the bot says so at once (when it is set up): backupAlert below.
import { config, cronSecretOk, send } from './_lib.mjs'
import { makeBackup, verifyBackups } from './_backups.mjs'
import { runBotJob, botConfig, tg } from './_tgbot.mjs'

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
  const alert = backupAlert(out)
  if (alert) {
    const bot = botConfig()
    if (bot.token && bot.chat) out.alerted = await tg(bot, 'sendMessage', { chat_id: bot.chat, text: alert, parse_mode: 'HTML' }).then(() => true, () => false)
  }
  try {
    if (job === 'morning' || job === 'evening') out.bot = await runBotJob(cfg, job)
  } catch (e) { out.botError = e.message }
  return send(res, out.backupError ? 503 : 200, out)
}

const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
/** The Telegram warning for a night's backup, or '' when all is well. */
export function backupAlert(out) {
  if (out.backupError) return `⚠️ <b>Tonight's backup of your Money failed</b>\n${esc(out.backupError)}\n\nYour records are still on your devices and the server. Open Settings → Data &amp; backups and press "Back up now". If it fails again, the server needs a look.`
  const v = out.verify
  if (v && (v.bad.length || (v.drill && !v.drill.ok))) {
    const lines = v.bad.slice(0, 5).map((b) => `• ${esc(b.id)}: ${esc(b.why)}`)
    if (v.drill && !v.drill.ok) lines.push(`• Trial restore of ${esc(v.drill.id)}: ${esc(v.drill.why)}`)
    return `⚠️ <b>The weekly check found ${v.bad.length ? `${v.bad.length} damaged backup${v.bad.length === 1 ? '' : 's'}` : 'a problem'}</b>\n${lines.join('\n')}\n\nThe other ${v.checked - v.bad.length} are whole. Press "Back up now" in Settings → Data &amp; backups to have a fresh one, and download one to keep.`
  }
  const s = out.backup?.shrink
  if (s) return `⚠️ <b>Records disappeared from your Money</b>\nThe last backup had ${s.from} records, now there are ${s.to} (${s.from - s.to} fewer).\n\nIf you didn't delete them, restore the backup <b>${esc(s.kept)}</b>: Settings → Data &amp; backups → Server backups. It is kept safe for 2 years.`
  return ''
}

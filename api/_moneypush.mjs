// Phone notifications without Telegram (Web Push, VAPID keys in Vercel: VAPID_PUBLIC_KEY /
// VAPID_PRIVATE_KEY). The morning job works out today's alerts from Money's copy on the server
// (js/phonealerts.js: bills due, your pay, budgets, a tight stretch), keeps each one once and
// wakes every phone that asked for notifications with an empty push. The phone's offline helper
// (sw.js) then asks "what is new?" with its own push address and shows them. Nothing about
// your money travels through the push service itself.
import { run } from './_lib.mjs'
import { subscribe, unsubscribe, vapidAuth, vapidPublic, validEndpoint } from './_push.mjs'

const T_PUSH = 'CREATE TABLE IF NOT EXISTS sys_push (endpoint TEXT PRIMARY KEY, created INTEGER NOT NULL, last_at TEXT)'
const T_SENT = 'CREATE TABLE IF NOT EXISTS sys_money_push (id TEXT PRIMARY KEY, at INTEGER NOT NULL, title TEXT NOT NULL, body TEXT)'
const KEEP_MS = 60 * 86400e3
const FRESH_MS = 30 * 60e3

export const pushReady = (env = process.env) => vapidPublic(env).length > 80 && !!String(env.VAPID_PRIVATE_KEY || '').trim()

/** For the app's card: can this server push, its public key, and how many phones are on. */
export async function pushStatus(cfg, env = process.env, fetchImpl = fetch) {
  const [, rows] = await run(cfg, [[T_PUSH], ['SELECT COUNT(*) FROM sys_push']], fetchImpl)
  return { ready: pushReady(env), key: pushReady(env) ? vapidPublic(env) : '', phones: Number(rows[0]?.[0]) || 0 }
}

export async function pushOn(cfg, endpoint, fetchImpl = fetch) {
  if (!validEndpoint(endpoint)) throw new Error('Not a push address')
  await subscribe(cfg, endpoint, fetchImpl)
  return { on: true }
}
export async function pushOff(cfg, endpoint, fetchImpl = fetch) {
  await unsubscribe(cfg, String(endpoint || ''), fetchImpl)
  return { on: false }
}

/** Keeps the alerts not told before. Returns the new ones. */
export async function queueAlerts(cfg, alerts, now = Date.now(), fetchImpl = fetch) {
  const list = (alerts || []).filter((a) => a && a.id && a.title).slice(0, 12)
  await run(cfg, [[T_SENT], ['DELETE FROM sys_money_push WHERE at < ?', [now - KEEP_MS]]], fetchImpl)
  if (!list.length) return []
  const res = await run(cfg, list.map((a) => ['INSERT OR IGNORE INTO sys_money_push (id, at, title, body) VALUES (?, ?, ?, ?) RETURNING id', [String(a.id).slice(0, 200), now, String(a.title).slice(0, 120), String(a.body || '').slice(0, 300)]]), fetchImpl)
  return list.filter((_, i) => res[i]?.length)
}

/** An empty push to every phone. Gone addresses (404/410) are removed. Returns how many were reached. */
export async function wake(cfg, env = process.env, now = Date.now(), fetchImpl = fetch) {
  if (!pushReady(env)) return 0
  const [, subs] = await run(cfg, [[T_PUSH], ['SELECT endpoint FROM sys_push']], fetchImpl)
  let sent = 0
  for (const [endpoint] of subs) {
    const auth = vapidAuth(String(endpoint), env, now)
    if (!auth) return sent
    const r = await fetchImpl(String(endpoint), { method: 'POST', headers: { TTL: '43200', Urgency: 'normal', Authorization: auth, 'Content-Length': '0' } }).catch(() => null)
    if (r && (r.status === 404 || r.status === 410)) await unsubscribe(cfg, endpoint, fetchImpl)
    else if (r && r.status < 300) sent++
  }
  return sent
}

/** The phone's offline helper asks what is new, proving itself with its push address: the newest three of the last half hour. */
export async function peekMoney(cfg, endpoint, now = Date.now(), fetchImpl = fetch) {
  const [, known] = await run(cfg, [[T_PUSH], ['SELECT 1 FROM sys_push WHERE endpoint = ?', [String(endpoint || '')]]], fetchImpl)
  if (!known.length) return []
  const [, rows] = await run(cfg, [[T_SENT], ['SELECT id, title, body FROM sys_money_push WHERE at >= ? AND at <= ? ORDER BY at DESC, id LIMIT 3', [now - FRESH_MS, now]]], fetchImpl)
  return rows.map(([id, title, body]) => ({ id: String(id), title: String(title), body: body == null ? '' : String(body) }))
}

/** The morning job (and "Send a test"): tell what is new, once. */
export async function pushAlerts(cfg, alerts, env = process.env, now = Date.now(), fetchImpl = fetch) {
  const fresh = await queueAlerts(cfg, alerts, now, fetchImpl)
  return { new: fresh.length, reached: fresh.length ? await wake(cfg, env, now, fetchImpl) : 0 }
}

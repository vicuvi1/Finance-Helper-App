// POST /api/ai (Bearer session): the AI coach for the web app and the phone.
//   {op:'status'}                         → {claude, openai, gemini, openrouter, other, saved:{…}, otherHost}
//   {op:'setKey', provider, key, url?}    → same as status. Typed in the app; '' removes it.
//   {op:'call', provider, model, body}    → the provider's JSON answer
//   {op:'stream', provider:'claude', …}   → Claude's server-sent events as they come (an error: JSON)
// Keys: typed in the app (kept sealed in sys_ai_keys, never sent back: see api/_ai.mjs), or in
// Vercel's settings (they win): ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, and for
// any other OpenAI-style service OTHER_AI_URL with OTHER_AI_KEY. The coach never changes data
// here: it only answers; every change it proposes waits for your tap in the app.
import { bearer, config, readBody, requireSession, run, send } from './_lib.mjs'
import { AI_PROVIDERS, callProvider, keyFor, keyLooksOk, openKey, otherUrl, sealKey, streamProvider } from './_ai.mjs'

const T_KEYS = 'CREATE TABLE IF NOT EXISTS sys_ai_keys (provider TEXT PRIMARY KEY, enc TEXT NOT NULL, at INTEGER NOT NULL)'

/** The keys typed in the app: { claude: 'sk-…', other: {url, key} }. */
export async function savedKeys(cfg, fetchImpl = fetch) {
  const [, rows] = await run(cfg, [[T_KEYS], ['SELECT provider, enc FROM sys_ai_keys']], fetchImpl)
  const out = {}
  for (const [p, enc] of rows || []) {
    const v = openKey(cfg.secret, enc)
    if (!v) continue
    if (p === 'other') { try { out.other = JSON.parse(v) } catch { /* broken: ignore */ } } else out[p] = v
  }
  return out
}

const urlOpts = () => ({ allowLocal: !process.env.VERCEL })

/** Which keys work, from Vercel or typed in the app (never the keys themselves). */
export function statusOf(saved, env = process.env) {
  const opts = urlOpts()
  const otherAddr = otherUrl(env.OTHER_AI_URL, opts) ? env.OTHER_AI_URL : saved.other?.url || ''
  let otherHost = ''
  try { otherHost = otherAddr ? new URL(otherAddr).host : '' } catch { /* none */ }
  return {
    claude: !!(keyFor('claude', env) || saved.claude),
    openai: !!(keyFor('openai', env) || saved.openai),
    gemini: !!(keyFor('gemini', env) || saved.gemini),
    openrouter: !!(keyFor('openrouter', env) || saved.openrouter),
    other: !!otherUrl(otherAddr, opts),
    saved: Object.fromEntries(AI_PROVIDERS.map((p) => [p, !!saved[p]])),
    vercel: { claude: !!keyFor('claude', env), openai: !!keyFor('openai', env), gemini: !!keyFor('gemini', env), openrouter: !!keyFor('openrouter', env), other: !!otherUrl(env.OTHER_AI_URL, opts) },
    otherHost
  }
}

export async function setKey(cfg, { provider, key = '', url = '' }, fetchImpl = fetch, now = Date.now()) {
  if (!AI_PROVIDERS.includes(provider)) return { error: 'Unknown AI provider' }
  key = String(key || '').trim()
  url = String(url || '').trim()
  if (provider === 'other' ? !url && !key : !key) {
    await run(cfg, [[T_KEYS], ['DELETE FROM sys_ai_keys WHERE provider = ?', [provider]]], fetchImpl)
    return { ok: true }
  }
  if (provider === 'other') {
    if (!otherUrl(url, urlOpts())) return { error: 'The address must start with https:// (or http://localhost for a model on your PC) and end in /v1.' }
    if (key && !keyLooksOk(key)) return { error: 'That key does not look right: copy it again, without spaces.' }
  } else if (!keyLooksOk(key)) return { error: 'That key does not look right: copy it again, without spaces.' }
  const plain = provider === 'other' ? JSON.stringify({ url, key }) : key
  await run(cfg, [[T_KEYS], ['INSERT INTO sys_ai_keys (provider, enc, at) VALUES (?, ?, ?) ON CONFLICT(provider) DO UPDATE SET enc = excluded.enc, at = excluded.at', [provider, sealKey(cfg.secret, plain), now]]], fetchImpl)
  return { ok: true }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' })
  const cfg = config()
  if (!cfg.ok) return send(res, 503, { error: 'Server not set up: add TURSO_URL and TURSO_TOKEN in Vercel' })
  if (!(await requireSession(res, cfg, bearer(req)))) return
  let body
  try {
    body = await readBody(req)
  } catch {
    return send(res, 400, { error: 'Bad request' })
  }
  if (body?.op === 'status') {
    try {
      return send(res, 200, statusOf(await savedKeys(cfg)))
    } catch {
      return send(res, 503, { error: 'Your server\'s database did not answer. Try again in a minute.' })
    }
  }
  if (body?.op === 'setKey') {
    try {
      const r = await setKey(cfg, body)
      if (r.error) return send(res, 400, { error: r.error })
      return send(res, 200, statusOf(await savedKeys(cfg)))
    } catch {
      return send(res, 503, { error: 'Your server\'s database did not answer. Try again in a minute.' })
    }
  }
  if (body?.op !== 'call' && body?.op !== 'stream') return send(res, 400, { error: 'Unknown op' })
  let saved
  try {
    saved = await savedKeys(cfg)
  } catch {
    return send(res, 503, { error: 'Your server\'s database did not answer. Try again in a minute.' })
  }
  const opts = urlOpts()
  const envUrl = otherUrl(process.env.OTHER_AI_URL, opts) ? process.env.OTHER_AI_URL : ''
  const url = envUrl || saved.other?.url || ''
  const key = body.provider === 'other' ? (envUrl ? keyFor('other') : saved.other?.key || '') : keyFor(body.provider) || saved[body.provider] || ''
  if (body.provider === 'other' && !otherUrl(url, opts)) return send(res, 400, { error: 'No address for Other yet: add it in the coach (Choose AI → Other).' })
  if (!key && body.provider !== 'other') return send(res, 400, { error: 'No key for this AI yet: add it in the coach (⚙ Settings).' })
  if (body.op === 'stream' && body.provider === 'claude') {
    let started = false
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), 55_000)
    const onClose = () => ac.abort()
    req.on?.('close', onClose)
    try {
      const r = await streamProvider('claude', body.model, body.body || {}, key, (chunk) => {
        if (res.writableEnded || res.destroyed) return
        if (!started) { started = true; res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' }) }
        res.write(chunk)
      }, fetch, { signal: ac.signal })
      if (started) return res.end()
      return send(res, 200, { status: r.status, json: r.json })
    } catch (e) {
      if (started) return res.end()
      return send(res, 502, { error: `The AI could not be reached: ${String(e?.message || e).split('\n')[0]}` })
    } finally {
      clearTimeout(timer)
      req.off?.('close', onClose)
    }
  }
  try {
    const r = await callProvider(body.provider, body.model, body.body || {}, key, fetch, url, opts)
    return send(res, 200, { status: r.status, json: r.json })
  } catch (e) {
    return send(res, 502, { error: `The AI could not be reached: ${String(e?.message || e).split('\n')[0]}` })
  }
}

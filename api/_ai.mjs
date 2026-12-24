// Where the coach's requests go, for the server (api/ai.mjs). The desktop app has
// the same rules in electron/ai.cjs. The page builds the request body (js/ai.js);
// only these four hosts, or the one Other address set in the server's settings, are ever called, with the key added here, never in the page.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

export const MODEL_RE = /^[a-z0-9][a-z0-9.\-]{1,60}$/
export const OR_MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,40}\/[a-z0-9][a-z0-9._:-]{0,80}$/ // company/model
export const MAX_BODY = 1_500_000
export const OTHER_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,120}$/

const PRIVATE_HOST_RE = /^(0\.0\.0\.0|10\.\d+\.\d+\.\d+|127\.\d+\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+|\[::\]|\[::1\]|\[f[cd][0-9a-f]{2}:.*\]|\[fe[89ab][0-9a-f]:.*\])$/i

/**
 * The address of an "Other" (OpenAI-style) service: https anywhere (never private/metadata IPs),
 * or http only on this computer (Ollama, LM Studio) when `allowLocal` is true. A base like
 * https://api.openai.com/v1 gets /chat/completions. Returns the full URL, or '' when it is not allowed.
 */
export function otherUrl(raw, { allowLocal = true } = {}) {
  let u
  try { u = new URL(String(raw || '').trim()) } catch { return '' }
  const host = u.hostname.toLowerCase()
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(host)
  if (u.username || u.password) return ''
  if (local) {
    if (!allowLocal || (u.protocol !== 'http:' && u.protocol !== 'https:')) return ''
  } else {
    if (u.protocol !== 'https:' || PRIVATE_HOST_RE.test(host) || host.endsWith('.local') || host.endsWith('.internal')) return ''
  }
  u.hash = ''
  if (!/\/chat\/completions$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/+$/, '') + '/chat/completions'
  return u.toString()
}

/** { url, headers } for a provider call, or null when the provider or model is not allowed. */
export function target(provider, model, key, url = '', opts = {}) {
  if (provider === 'other') {
    // Address from the server's settings (OTHER_AI_URL), never from the request; the key is optional.
    const full = otherUrl(url, opts)
    if (!full || !OTHER_MODEL_RE.test(String(model || ''))) return null
    return { url: full, headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) } }
  }
  if (!key) return null
  if (provider === 'openrouter') {
    if (!OR_MODEL_RE.test(String(model || ''))) return null
    return {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-title': 'Finance Helper' }
    }
  }
  if (!MODEL_RE.test(String(model || ''))) return null
  if (provider === 'claude') {
    return {
      url: 'https://api.anthropic.com/v1/messages',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' }
    }
  }
  if (provider === 'openai') {
    return {
      url: 'https://api.openai.com/v1/responses',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }
    }
  }
  if (provider === 'gemini') {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key }
    }
  }
  return null
}

export const keyFor = (provider, env = process.env) =>
  (provider === 'claude' ? env.ANTHROPIC_API_KEY : provider === 'openai' ? env.OPENAI_API_KEY : provider === 'gemini' ? env.GEMINI_API_KEY || env.GOOGLE_API_KEY : provider === 'openrouter' ? env.OPENROUTER_API_KEY : provider === 'other' ? env.OTHER_AI_KEY : '')?.trim() || ''

/** Makes the call; { status, json }. The model in the body must be the one asked for. */
export async function callProvider(provider, model, body, key, fetchImpl = fetch, url = '', opts = {}) {
  const t = target(provider, model, key, url, opts)
  if (!t) return { status: 400, json: { error: { message: 'Unknown AI provider or model' } } }
  const sendBody = provider === 'gemini' ? body : { ...body, model }
  const text = JSON.stringify(sendBody)
  if (text.length > MAX_BODY) return { status: 413, json: { error: { message: 'This conversation is too long: start a new one.' } } }
  const signal = opts.signal || (typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(55_000) : undefined)
  const r = await fetchImpl(t.url, { method: 'POST', headers: t.headers, body: text, ...(signal ? { signal } : {}) })
  const raw = await r.text()
  let json
  try { json = JSON.parse(raw) } catch { json = { error: { message: raw.slice(0, 300) } } }
  return { status: r.status, json }
}

/**
 * Claude's answer as it is written (server-sent events), passed to `write(chunk)` as it comes.
 * Returns {status, done: true}, or {status, json} when Claude answered with an error.
 */
export async function streamProvider(provider, model, body, key, write, fetchImpl = fetch, opts = {}) {
  const t = provider === 'claude' ? target('claude', model, key) : null
  if (!t) return { status: 400, json: { error: { message: 'Streaming works with Claude only' } } }
  const text = JSON.stringify({ ...body, model, stream: true })
  if (text.length > MAX_BODY) return { status: 413, json: { error: { message: 'This conversation is too long: start a new one.' } } }
  const signal = opts.signal || (typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(55_000) : undefined)
  const r = await fetchImpl(t.url, { method: 'POST', headers: t.headers, body: text, ...(signal ? { signal } : {}) })
  if (r.status !== 200 || !/event-stream/.test(r.headers.get('content-type') || '') || !r.body) {
    const raw = await r.text()
    let json
    try { json = JSON.parse(raw) } catch { json = { error: { message: raw.slice(0, 300) } } }
    return { status: r.status, json }
  }
  const reader = r.body.getReader()
  const dec = new TextDecoder()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      write(dec.decode(value, { stream: true }))
    }
  } finally {
    reader.releaseLock?.()
  }
  return { status: 200, done: true }
}

// ---------- Keys typed in the app (web/phone), kept on your server ----------
// The page sends a key once (signed in); the server keeps it sealed with AES-256-GCM
// in sys_ai_keys (a sys_ table: /api/db never serves it) and never sends it back.
// The sealing key comes from SESSION_SECRET (or the database token), so a copy of
// the database alone doesn't reveal it. Keys in Vercel's settings still win.
export const AI_PROVIDERS = ['claude', 'openai', 'gemini', 'openrouter', 'other']
const sealer = (secret) => createHash('sha256').update('fh-ai-keys:' + secret).digest()
export function sealKey(secret, plain) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', sealer(secret), iv)
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()])
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.')
}
export function openKey(secret, sealed) {
  try {
    const [iv, tag, enc] = String(sealed).split('.').map((x) => Buffer.from(x, 'base64url'))
    const d = createDecipheriv('aes-256-gcm', sealer(secret), iv)
    d.setAuthTag(tag)
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8')
  } catch {
    return ''
  }
}
/** A key looks like one: printable, no spaces, not huge. */
export const keyLooksOk = (k) => typeof k === 'string' && /^[\x21-\x7e]{8,500}$/.test(k.trim())

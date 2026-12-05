// Where the coach's requests go, for the server (api/ai.mjs). The desktop app has
// the same rules in electron/ai.cjs. The page builds the request body (js/ai.js);
// only these three hosts, or the one Other address set in the server's settings, are ever called, with the key added here, never in the page.

export const MODEL_RE = /^[a-z0-9][a-z0-9.\-]{1,60}$/
export const OR_MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,40}\/[a-z0-9][a-z0-9._:-]{0,80}$/ // company/model
export const MAX_BODY = 1_500_000
export const OTHER_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,120}$/

/**
 * The address of an "Other" (OpenAI-style) service: https anywhere, or http only on this
 * computer (Ollama, LM Studio). A base like https://api.openai.com/v1 gets /chat/completions.
 * Returns the full URL, or '' when it is not allowed.
 */
export function otherUrl(raw) {
  let u
  try { u = new URL(String(raw || '').trim()) } catch { return '' }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && local))) return ''
  u.hash = ''
  if (!/\/chat\/completions$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/+$/, '') + '/chat/completions'
  return u.toString()
}

/** { url, headers } for a provider call, or null when the provider or model is not allowed. */
export function target(provider, model, key, url = '') {
  if (provider === 'other') {
    // Address from the server's settings (OTHER_AI_URL), never from the request; the key is optional.
    const full = otherUrl(url)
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
  if (provider === 'gemini') {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key }
    }
  }
  return null
}

export const keyFor = (provider, env = process.env) =>
  (provider === 'claude' ? env.ANTHROPIC_API_KEY : provider === 'gemini' ? env.GEMINI_API_KEY || env.GOOGLE_API_KEY : provider === 'openrouter' ? env.OPENROUTER_API_KEY : provider === 'other' ? env.OTHER_AI_KEY : '')?.trim() || ''

/** Makes the call; { status, json }. The model in the body must be the one asked for. */
export async function callProvider(provider, model, body, key, fetchImpl = fetch, url = '') {
  const t = target(provider, model, key, url)
  if (!t) return { status: 400, json: { error: { message: 'Unknown AI provider or model' } } }
  const sendBody = provider === 'gemini' ? body : { ...body, model }
  const text = JSON.stringify(sendBody)
  if (text.length > MAX_BODY) return { status: 413, json: { error: { message: 'This conversation is too long: start a new one.' } } }
  const r = await fetchImpl(t.url, { method: 'POST', headers: t.headers, body: text })
  const raw = await r.text()
  let json
  try { json = JSON.parse(raw) } catch { json = { error: { message: raw.slice(0, 300) } } }
  return { status: r.status, json }
}

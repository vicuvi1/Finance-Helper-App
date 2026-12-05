// POST /api/ai (Bearer session): the AI coach for the web app and the phone.
//   {op:'status'}                         → {claude, gemini, openrouter}  which keys the server has
//   {op:'call', provider, model, body}    → the provider's JSON answer
// The keys live only in Vercel's settings: ANTHROPIC_API_KEY (console.anthropic.com) and
// GEMINI_API_KEY (aistudio.google.com), OPENROUTER_API_KEY (openrouter.ai). The coach never changes data here: it only answers;
// every change it proposes waits for your tap in the app.
import { bearer, config, readBody, requireSession, send } from './_lib.mjs'
import { callProvider, keyFor } from './_ai.mjs'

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
  if (body?.op === 'status') return send(res, 200, { claude: !!keyFor('claude'), gemini: !!keyFor('gemini'), openrouter: !!keyFor('openrouter') })
  if (body?.op !== 'call') return send(res, 400, { error: 'Unknown op' })
  const key = keyFor(body.provider)
  if (!key) return send(res, 400, { error: `No ${({ gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY' })[body.provider] || 'ANTHROPIC_API_KEY'} on the server: add it in Vercel → Settings → Environment Variables, then redeploy.` })
  try {
    const r = await callProvider(body.provider, body.model, body.body || {}, key)
    return send(res, 200, { status: r.status, json: r.json })
  } catch (e) {
    return send(res, 502, { error: `The AI could not be reached: ${String(e?.message || e).split('\n')[0]}` })
  }
}

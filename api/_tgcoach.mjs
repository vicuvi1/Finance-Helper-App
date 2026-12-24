// The AI coach in Telegram (/ask how was my week?), for the always-on bot (api/_tgbot.mjs).
// Same brain as the app (js/ai.js): it reads your synced copy, answers, and every change it
// suggests comes as Accept / Reject buttons. Nothing changes until you tap Accept; then the
// change goes into the synced copy like an edit in the app (pushCopy).
// Keys: Vercel's (ANTHROPIC_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY) or the ones typed in the app.
import * as AI from '../js/ai.js'
import { tgHTML, proposalButtons, botModel } from '../js/coachplus.js'
import { callProvider, keyFor } from './_ai.mjs'
import { savedKeys } from './ai.mjs'
import { pushCopy, readValue } from './_money.mjs'
import { run } from './_lib.mjs'

export const T_AI = 'CREATE TABLE IF NOT EXISTS sys_bot_ai (id TEXT PRIMARY KEY, json TEXT NOT NULL, created INTEGER NOT NULL)'

/** Which AI the bot can use: {provider, model, effort, key} or null. */
export async function botAI(cfg, fetchImpl = fetch, env = process.env) {
  const saved = await savedKeys(cfg, fetchImpl).catch(() => ({}))
  const keys = Object.fromEntries(['claude', 'openrouter', 'gemini', 'openai'].map((p) => [p, keyFor(p, env) || saved[p] || '']))
  const m = botModel(keys)
  return m ? { ...m, key: keys[m.provider] } : null
}

/**
 * Answers one question. `state` is the synced copy (normalized). Returns {text, markup}.
 * Proposals are kept in sys_bot_ai (for their buttons) for 7 days.
 */
export async function askCoach(cfg, state, question, today, { fetchImpl = fetch, now = Date.now(), env = process.env, aiFetch = fetchImpl, askId = null } = {}) {
  const ai = await botAI(cfg, fetchImpl, env)
  if (!ai) return { text: '🧠 No AI key yet. Add one in the app: AI coach → ⚙ Settings (or ANTHROPIC_API_KEY in Vercel).' }
  // Telegram sends a message again (and again) when the server didn't confirm it in time: a slow
  // AI, a busy database. Each question (its update id) is noted before the AI is asked, so a
  // repeat never pays for the AI twice.
  if (askId != null) {
    const id = `ask-${askId}`
    const [, , inserted] = await run(cfg, [[T_AI], ['DELETE FROM sys_bot_ai WHERE created < ?', [now - 7 * 864e5]], ['INSERT OR IGNORE INTO sys_bot_ai (id, json, created) VALUES (?, ?, ?) RETURNING id', [id, '{}', now]]], fetchImpl)
    if (!inserted.length) return { text: '🧠 The coach took too long on that one. Ask again, or ask something narrower.' }
  }
  const send = async (body) => {
    const r = await callProvider(ai.provider, ai.model, body, ai.key, aiFetch)
    if (r.status !== 200) throw new Error(r.json?.error?.message || `the AI answered ${r.status}`)
    return r.json
  }
  let r
  try {
    r = await AI.runTurn({ state, today, provider: ai.provider, model: ai.model, effort: ai.effort, text: `(Asked from Telegram: answer in under 120 words, no cards; changes become buttons under your answer.)\n\n${question}`, send, rateOf: () => null, maxSteps: 5, now: () => Date.now() })
  } catch (e) {
    // The bot sends HTML: an error with a bare < or & in it (a gateway's error page) would be refused.
    const why = String(e?.message || e).split('\n')[0].slice(0, 200).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    return { text: `🧠 The coach could not answer: ${why}` }
  }
  let props = r.proposals.slice(0, 6)
  if (props.length) {
    // The answer is paid for: if its buttons can't be kept (the database hiccuped), it still arrives, without them.
    try {
      await run(cfg, [[T_AI], ['DELETE FROM sys_bot_ai WHERE created < ?', [now - 7 * 864e5]], ...props.map((p) => ['INSERT OR REPLACE INTO sys_bot_ai (id, json, created) VALUES (?, ?, ?)', [p.id, JSON.stringify({ title: p.title, proposal: p.proposal }), now]])], fetchImpl)
    } catch {
      props = []
    }
  }
  const foot = `\n\n<i>${AI.modelName(r.model)} · ${AI.usd(r.cost)}${props.length ? ' · nothing changes until you tap ✓' : ''}</i>`
  return { text: `✦ ${tgHTML(r.text || '(no answer)')}${foot}`, ...(props.length ? { markup: { inline_keyboard: proposalButtons(props) } } : {}) }
}

/** A tap on ✓ (accept) or ✕ (reject) under an answer. Returns the text for the tap's toast. */
export async function decideProposal(cfg, id, accept, { fetchImpl = fetch, now = Date.now(), state } = {}) {
  // Atomically claim the proposal so double-tapping ✓ can never apply it twice.
  const [, rows] = await run(cfg, [[T_AI], ['DELETE FROM sys_bot_ai WHERE id = ? RETURNING json, created', [id]]], fetchImpl)
  const raw = rows?.[0]?.[0]
  const created = Number(rows?.[0]?.[1]) || now
  if (!raw) return { text: 'Already decided' }
  if (!accept) return { text: 'Rejected', done: true }
  const p = JSON.parse(raw)
  const s = state(await readValue(cfg, fetchImpl).then((c) => c.value))
  let out
  try { out = AI.applyProposal(s, p.proposal, now) } catch (e) { return { text: String(e?.message || e).slice(0, 180) } }
  try {
    await pushCopy(cfg, s, { edited: true, editedAt: now }, now, fetchImpl)
  } catch (e) {
    // Restore the proposal so Telegram's retry can still apply it.
    await run(cfg, [[T_AI], ['INSERT OR IGNORE INTO sys_bot_ai (id, json, created) VALUES (?, ?, ?)', [id, String(raw), created]]], fetchImpl).catch(() => {})
    throw e
  }
  return { text: out?.text || 'Done', done: true }
}

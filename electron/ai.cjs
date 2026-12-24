// The AI coach for the desktop app. Your Claude / GPT / Gemini / OpenRouter API keys are encrypted with
// the operating system's key store (Electron safeStorage) in this device's app data
// folder: never sent to the page, never synced, never written in plain text. The page
// builds the request body (js/ai.js); this file adds the key and calls only
// api.anthropic.com, api.openai.com, generativelanguage.googleapis.com, openrouter.ai or the one Other address
// you saved here (https, or http on this computer). Same rules as api/_ai.mjs.

const fs = require('node:fs');
const path = require('node:path');

const MODEL_RE = /^[a-z0-9][a-z0-9.\-]{1,60}$/;
const OR_MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,40}\/[a-z0-9][a-z0-9._:-]{0,80}$/; // company/model
const MAX_BODY = 1_500_000;
const PROVIDERS = ['claude', 'openai', 'gemini', 'openrouter'];
const OTHER_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,120}$/;

/**
 * The address of an "Other" (OpenAI-style) service: https anywhere, or http only on this
 * computer (Ollama, LM Studio). A base like https://api.openai.com/v1 gets /chat/completions.
 * Returns the full URL, or '' when it is not allowed.
 */
function otherUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()) } catch { return '' }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && local))) return ''
  u.hash = ''
  if (!/\/chat\/completions$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/+$/, '') + '/chat/completions'
  return u.toString()
}


function target(provider, model, key, url = '') {
  if (provider === 'other') {
    const full = otherUrl(url);
    if (!full || !OTHER_MODEL_RE.test(String(model || ''))) return null;
    return { url: full, headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) } };
  }
  if (!key) return null;
  if (provider === 'openrouter') {
    if (!OR_MODEL_RE.test(String(model || ''))) return null;
    return { url: 'https://openrouter.ai/api/v1/chat/completions', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-title': 'Finance Helper' } };
  }
  if (!MODEL_RE.test(String(model || ''))) return null;
  if (provider === 'claude') {
    return { url: 'https://api.anthropic.com/v1/messages', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' } };
  }
  if (provider === 'openai') {
    return { url: 'https://api.openai.com/v1/responses', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` } };
  }
  if (provider === 'gemini') {
    return { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'content-type': 'application/json', 'x-goog-api-key': key } };
  }
  return null;
}

function createAI({ app, net, safeStorage }) {
  const file = () => path.join(app.getPath('userData'), 'ai-keys.bin');
  const read = () => {
    try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(file()))) || {}; } catch { return {}; }
  };
  const write = (keys) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer has no secure key storage available.');
    fs.writeFileSync(file(), safeStorage.encryptString(JSON.stringify(keys)), { mode: 0o600 });
  };

  return {
    status() {
      const k = read();
      let otherHost = '';
      try { otherHost = k.other?.url ? new URL(k.other.url).host : ''; } catch { /* bad */ }
      return { claude: !!k.claude, openai: !!k.openai, gemini: !!k.gemini, openrouter: !!k.openrouter, other: !!k.other?.url, otherHost };
    },
    setKey(provider, key) {
      if (!PROVIDERS.includes(provider)) throw new Error('Unknown AI provider');
      const v = String(key || '').trim();
      if (v.length < 20 || /\s/.test(v)) throw new Error('That does not look like an API key.');
      write({ ...read(), [provider]: v });
      return this.status();
    },
    /** The Other service: its address (checked) and an optional key, kept together. */
    setOther(url, key) {
      if (!otherUrl(url)) throw new Error('Use an https:// address (or http://localhost for a model on this computer).');
      const v = String(key || '').trim();
      if (v && (v.length < 8 || /\s/.test(v))) throw new Error('That does not look like an API key.');
      write({ ...read(), other: { url: String(url).trim(), key: v } });
      return this.status();
    },
    forget(provider) {
      const k = read();
      delete k[provider];
      if (Object.keys(k).length) write(k); else { try { fs.unlinkSync(file()); } catch { /* gone */ } }
      return this.status();
    },
    /**
     * Claude only: the answer as it is written. Each piece of the event stream goes to
     * `onChunk(text)`; returns {status, done: true} at the end, or {status, json} for an error.
     */
    async stream(provider, model, body, onChunk) {
      const k = read();
      const t = provider === 'claude' ? target('claude', model, k.claude) : null;
      if (!t) return this.call(provider, model, body);
      const text = JSON.stringify({ ...(body || {}), model, stream: true });
      if (text.length > MAX_BODY) return { status: 413, json: { error: { message: 'This conversation is too long: start a new one.' } } };
      try {
        const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(90_000) : undefined;
        const r = await net.fetch(t.url, { method: 'POST', headers: { ...t.headers, 'user-agent': `FinanceHelper/${app.getVersion()}` }, body: text, ...(signal ? { signal } : {}) });
        if (r.status !== 200 || !/event-stream/.test(r.headers.get('content-type') || '') || !r.body) {
          const raw = await r.text();
          let json;
          try { json = JSON.parse(raw); } catch { json = { error: { message: raw.slice(0, 300) } }; }
          return { status: r.status, json };
        }
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            onChunk(dec.decode(value, { stream: true }));
          }
        } finally {
          reader.releaseLock?.();
        }
        return { status: 200, done: true };
      } catch (err) {
        return { status: 0, json: { error: { message: String(err?.message || err).split('\n')[0] } } };
      }
    },
    async call(provider, model, body) {
      const k = read();
      const t = provider === 'other' ? target('other', model, k.other?.key, k.other?.url) : target(provider, model, k[provider]);
      if (!t) return { status: 0, json: { error: { message: (provider === 'other' ? k.other?.url : k[provider]) ? 'Unknown AI model' : provider === 'other' ? 'No address for the Other service yet: add it in Choose model… → Other.' : 'No API key on this computer yet: add it in Settings → AI coach.' } } };
      const text = JSON.stringify(provider === 'gemini' ? (body || {}) : { ...(body || {}), model });
      if (text.length > MAX_BODY) return { status: 413, json: { error: { message: 'This conversation is too long: start a new one.' } } };
      try {
        const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(90_000) : undefined;
        const r = await net.fetch(t.url, { method: 'POST', headers: { ...t.headers, 'user-agent': `FinanceHelper/${app.getVersion()}` }, body: text, ...(signal ? { signal } : {}) });
        const raw = await r.text();
        let json;
        try { json = JSON.parse(raw); } catch { json = { error: { message: raw.slice(0, 300) } }; }
        return { status: r.status, json };
      } catch (err) {
        return { status: 0, json: { error: { message: String(err?.message || err).split('\n')[0] } } };
      }
    },
  };
}

module.exports = { createAI, target, otherUrl };

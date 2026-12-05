// The AI coach for the desktop app. Your Claude / Gemini / OpenRouter API keys are encrypted with
// the operating system's key store (Electron safeStorage) in this device's app data
// folder: never sent to the page, never synced, never written in plain text. The page
// builds the request body (js/ai.js); this file adds the key and calls only
// api.anthropic.com, generativelanguage.googleapis.com or openrouter.ai. Same rules as api/_ai.mjs.

const fs = require('node:fs');
const path = require('node:path');

const MODEL_RE = /^[a-z0-9][a-z0-9.\-]{1,60}$/;
const OR_MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,40}\/[a-z0-9][a-z0-9._:-]{0,80}$/; // company/model
const MAX_BODY = 1_500_000;
const PROVIDERS = ['claude', 'gemini', 'openrouter'];

function target(provider, model, key) {
  if (!key) return null;
  if (provider === 'openrouter') {
    if (!OR_MODEL_RE.test(String(model || ''))) return null;
    return { url: 'https://openrouter.ai/api/v1/chat/completions', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-title': 'Finance Helper' } };
  }
  if (!MODEL_RE.test(String(model || ''))) return null;
  if (provider === 'claude') {
    return { url: 'https://api.anthropic.com/v1/messages', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' } };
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
      return { claude: !!k.claude, gemini: !!k.gemini, openrouter: !!k.openrouter };
    },
    setKey(provider, key) {
      if (!PROVIDERS.includes(provider)) throw new Error('Unknown AI provider');
      const v = String(key || '').trim();
      if (v.length < 20 || /\s/.test(v)) throw new Error('That does not look like an API key.');
      write({ ...read(), [provider]: v });
      return this.status();
    },
    forget(provider) {
      const k = read();
      delete k[provider];
      if (Object.keys(k).length) write(k); else { try { fs.unlinkSync(file()); } catch { /* gone */ } }
      return this.status();
    },
    async call(provider, model, body) {
      const t = target(provider, model, read()[provider]);
      if (!t) return { status: 0, json: { error: { message: read()[provider] ? 'Unknown AI model' : 'No API key on this computer yet: add it in Settings → AI coach.' } } };
      const text = JSON.stringify(provider === 'gemini' ? (body || {}) : { ...(body || {}), model });
      if (text.length > MAX_BODY) return { status: 413, json: { error: { message: 'This conversation is too long: start a new one.' } } };
      try {
        const r = await net.fetch(t.url, { method: 'POST', headers: { ...t.headers, 'user-agent': `FinanceHelper/${app.getVersion()}` }, body: text });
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

module.exports = { createAI, target };

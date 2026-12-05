import test from 'node:test';
import assert from 'node:assert/strict';
import { target, keyFor, callProvider, MAX_BODY } from '../api/_ai.mjs';
import { createRequire } from 'node:module';

const { target: desktopTarget } = createRequire(import.meta.url)('../electron/ai.cjs');

test('only Claude and Gemini hosts, a sane model name, and a key are allowed', () => {
  assert.equal(target('claude', 'claude-opus-5-5', 'k').url, 'https://api.anthropic.com/v1/messages');
  assert.equal(target('claude', 'claude-opus-5-5', 'k').headers['anthropic-version'], '2026-10-21');
  assert.match(target('gemini', 'gemini-2.5-pro', 'k').url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-pro:generateContent$/);
  assert.equal(target('openai', 'gpt', 'k'), null);
  assert.equal(target('claude', '../../evil', 'k'), null);
  assert.equal(target('gemini', 'x/../y', 'k'), null);
  assert.equal(target('claude', 'claude-opus-5-5', ''), null);
  // The desktop app follows the same rules.
  assert.deepEqual(desktopTarget('claude', 'claude-opus-5-5', 'k'), target('claude', 'claude-opus-5-5', 'k'));
  assert.equal(desktopTarget('gemini', 'a b', 'k'), null);
});

test('keys come only from the server settings', () => {
  assert.equal(keyFor('claude', { ANTHROPIC_API_KEY: ' a ' }), 'a');
  assert.equal(keyFor('gemini', { GOOGLE_API_KEY: 'g' }), 'g');
  assert.equal(keyFor('other', { ANTHROPIC_API_KEY: 'a' }), '');
});

test('the call sends the asked model, refuses huge bodies, passes errors through', async () => {
  let seen;
  const fake = async (url, init) => { seen = { url, init }; return { status: 200, text: async () => '{"content":[]}' }; };
  const r = await callProvider('claude', 'claude-sonnet-5-5', { model: 'claude-fable-5-2', messages: [] }, 'secret', fake);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(seen.init.body).model, 'claude-sonnet-5-5', 'the body cannot pick another model');
  assert.equal(seen.init.headers['x-api-key'], 'secret');
  const big = await callProvider('claude', 'claude-opus-5-5', { x: 'a'.repeat(MAX_BODY) }, 'k', fake);
  assert.equal(big.status, 413);
  const bad = await callProvider('claude', 'claude-opus-5-5', {}, 'k', async () => ({ status: 401, text: async () => 'nope' }));
  assert.equal(bad.status, 401);
  assert.equal(bad.json.error.message, 'nope');
});

test('OpenRouter: its one host, company/model names, the key as a Bearer token', async () => {
  const t = target('openrouter', 'openai/gpt-5', 'sk-or-x');
  assert.equal(t.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(t.headers.authorization, 'Bearer sk-or-x');
  assert.equal(target('openrouter', 'gpt-5', 'k'), null);
  assert.equal(target('openrouter', 'a/b c', 'k'), null);
  assert.equal(target('openrouter', 'openai/gpt-5', ''), null);
  assert.deepEqual(desktopTarget('openrouter', 'openai/gpt-5', 'k'), target('openrouter', 'openai/gpt-5', 'k'));
  assert.equal(keyFor('openrouter', { OPENROUTER_API_KEY: ' o ' }), 'o');
  let seen;
  const fake = async (url, init) => { seen = { url, init }; return { status: 200, text: async () => '{"choices":[]}' }; };
  await callProvider('openrouter', 'openai/gpt-5-mini', { model: 'x-ai/grok-4', messages: [] }, 'k', fake);
  assert.equal(JSON.parse(seen.init.body).model, 'openai/gpt-5-mini');
});

test('Other: the address comes from the settings (https, or http on this computer), the key is optional', async () => {
  const { otherUrl } = await import('../api/_ai.mjs');
  const { otherUrl: desktopUrl } = createRequire(import.meta.url)('../electron/ai.cjs');
  for (const f of [otherUrl, desktopUrl]) {
    assert.equal(f('https://api.openai.com/v1'), 'https://api.openai.com/v1/chat/completions');
    assert.equal(f('https://api.groq.com/openai/v1/'), 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(f('https://x.io/v1/chat/completions'), 'https://x.io/v1/chat/completions');
    assert.equal(f('http://localhost:11434/v1'), 'http://localhost:11434/v1/chat/completions');
    assert.equal(f('http://127.0.0.1:1234/v1'), 'http://127.0.0.1:1234/v1/chat/completions');
    assert.equal(f('http://evil.example/v1'), '', 'plain http only on this computer');
    assert.equal(f('https://user:pw@x.io/v1'), '');
    assert.equal(f('file:///etc/passwd'), '');
    assert.equal(f('not a url'), '');
  }
  const t = target('other', 'gpt-5', 'sk-x', 'https://api.openai.com/v1');
  assert.equal(t.headers.authorization, 'Bearer sk-x');
  assert.equal(target('other', 'llama3.1:8b', '', 'http://localhost:11434/v1').headers.authorization, undefined);
  assert.equal(target('other', 'gpt-5', 'k', ''), null);
  assert.equal(target('other', 'bad name', 'k', 'https://x.io/v1'), null);
  assert.deepEqual(desktopTarget('other', 'gpt-5', 'k', 'https://x.io/v1'), target('other', 'gpt-5', 'k', 'https://x.io/v1'));
  assert.equal(keyFor('other', { OTHER_AI_KEY: 'o' }), 'o');
  let seen;
  const fake = async (url, init) => { seen = { url, init }; return { status: 200, text: async () => '{"choices":[]}' }; };
  await callProvider('other', 'gpt-5-mini', { model: 'x', messages: [] }, 'k', fake, 'https://api.openai.com/v1');
  assert.equal(seen.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(JSON.parse(seen.init.body).model, 'gpt-5-mini');
});

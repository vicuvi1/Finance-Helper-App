import test from 'node:test';
import assert from 'node:assert/strict';
import { target, keyFor, callProvider, MAX_BODY } from '../api/_ai.mjs';
import { createRequire } from 'node:module';

const { target: desktopTarget } = createRequire(import.meta.url)('../electron/ai.cjs');

test('only known hosts, a sane model name, and a key are allowed', () => {
  assert.equal(target('claude', 'claude-opus-5-5', 'k').url, 'https://api.anthropic.com/v1/messages');
  assert.equal(target('claude', 'claude-opus-5-5', 'k').headers['anthropic-version'], '2026-10-21');
  assert.match(target('gemini', 'gemini-2.5-pro', 'k').url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-pro:generateContent$/);
  assert.equal(target('openai', 'gpt-6.2-sol', 'sk-x').url, 'https://api.openai.com/v1/responses');
  assert.equal(target('openai', 'gpt-6.2-sol', 'sk-x').headers.authorization, 'Bearer sk-x');
  assert.equal(target('openai', 'gpt-6.2-sol', ''), null);
  assert.deepEqual(desktopTarget('openai', 'gpt-6.2-sol', 'k'), target('openai', 'gpt-6.2-sol', 'k'));
  assert.equal(target('nobody', 'gpt', 'k'), null);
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
  assert.equal(keyFor('openai', { OPENAI_API_KEY: 'o' }), 'o');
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

// Keys typed in the app (web/phone): sealed on the server, never sent back.
test('keys typed in the app are sealed, and only work with the server secret', async () => {
  const { sealKey, openKey, keyLooksOk } = await import('../api/_ai.mjs');
  const sealed = sealKey('secret-1', 'sk-ant-made-up-key-123');
  assert.ok(!sealed.includes('made-up'), 'not readable in the database');
  assert.equal(openKey('secret-1', sealed), 'sk-ant-made-up-key-123');
  assert.equal(openKey('secret-2', sealed), '', 'another secret opens nothing');
  assert.notEqual(sealKey('secret-1', 'x'.repeat(10)), sealKey('secret-1', 'x'.repeat(10)), 'fresh nonce each time');
  assert.equal(keyLooksOk('sk-ant-abc12345'), true);
  assert.equal(keyLooksOk('has space key'), false);
  assert.equal(keyLooksOk('short'), false);
});

test('status says which keys work without ever returning one; Vercel keys win', async () => {
  const { statusOf, setKey } = await import('../api/ai.mjs');
  const st = statusOf({ claude: 'sk-ant-made-up-1', other: { url: 'https://api.example-ai.test/v1', key: 'k-made-up-1' } }, { GEMINI_API_KEY: 'AIza-made-up' });
  assert.deepEqual([st.claude, st.gemini, st.openrouter, st.other], [true, true, false, true]);
  assert.deepEqual(st.saved, { claude: true, openai: false, gemini: false, openrouter: false, other: true });
  assert.equal(st.vercel.gemini, true);
  assert.equal(st.otherHost, 'api.example-ai.test');
  assert.ok(!JSON.stringify(st).includes('made-up'), 'no key in the answer');
  // Bad input is refused before the database is touched.
  const noDb = () => { throw new Error('database touched'); };
  assert.match((await setKey({ secret: 's' }, { provider: 'claude', key: 'bad key' }, noDb)).error, /does not look right/);
  assert.match((await setKey({ secret: 's' }, { provider: 'other', url: 'http://evil.test/v1', key: 'k-made-up-1' }, noDb)).error, /https/);
  assert.match((await setKey({ secret: 's' }, { provider: 'nope', key: 'sk-made-up-123' }, noDb)).error, /Unknown/);
});

test('streaming: Claude events pass through as they come; an error comes back as JSON', async () => {
  const { streamProvider } = await import('../api/_ai.mjs');
  const sseBody = 'event: message_start\ndata: {"type":"message_start","message":{"content":[]}}\n\n';
  const ok = async (url, init) => {
    assert.equal(JSON.parse(init.body).stream, true);
    return new Response(sseBody, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  let got = '';
  const r = await streamProvider('claude', 'claude-haiku-5-5', { messages: [] }, 'sk-ant-test-key-123456', (c) => { got += c; }, ok);
  assert.deepEqual(r, { status: 200, done: true });
  assert.equal(got, sseBody);
  const bad = async () => new Response('{"error":{"message":"overloaded"}}', { status: 529, headers: { 'content-type': 'application/json' } });
  const e = await streamProvider('claude', 'claude-haiku-5-5', {}, 'sk-ant-test-key-123456', () => {}, bad);
  assert.equal(e.status, 529);
  assert.equal(e.json.error.message, 'overloaded');
  assert.equal((await streamProvider('gemini', 'gemini-x', {}, 'k', () => {}, ok)).status, 400);
});

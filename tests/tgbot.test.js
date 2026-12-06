// The always-on Telegram bot on the server (api/telegram.mjs + api/_tgbot.mjs), against the
// real server code, a local stand-in for Turso and a fake Telegram. All data made up.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startFakeTurso } from '../e2e/faketurso.mjs';
import { startDevServer } from '../e2e/devserver.mjs';
import { createCloud } from '../js/cloud.js';
import { normalizeState, SCHEMA_VERSION } from '../js/model.js';
import { moneyDay, webhookSecret } from '../api/_tgbot.mjs';
import { config } from '../api/_lib.mjs';

const SETUP = 'test-setup-key';
const PIN = '2468';
const CHAT = '777000';
const SECRET = 'test-session-secret';
let turso;
let server;
let fakeTg;
const sent = []; // what the bot sent to Telegram
let hook = { url: '' };

function startFakeTelegram() {
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const p = body ? JSON.parse(body) : {};
      sent.push({ method, p });
      const ok = (result) => res.end(JSON.stringify({ ok: true, result }));
      if (method === 'getMe') return ok({ username: 'madeup_money_bot' });
      if (method === 'setWebhook') { hook = { url: p.url, secret: p.secret_token }; return ok(true); }
      if (method === 'deleteWebhook') { hook = { url: '' }; return ok(true); }
      if (method === 'getWebhookInfo') return ok({ url: hook.url, pending_update_count: 0 });
      return ok({ message_id: 1 });
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() })));
}

before(async () => {
  turso = await startFakeTurso();
  fakeTg = await startFakeTelegram();
  server = await startDevServer({ env: { TURSO_URL: turso.url, TURSO_TOKEN: turso.token, CRON_SECRET: SETUP, SESSION_SECRET: SECRET, FINANCE_BOT_TOKEN: '123456:made-up-token', TELEGRAM_CHAT_ID: CHAT, FH_TG_API: fakeTg.url } });
});
after(async () => { await server?.close(); await turso?.close(); await fakeTg?.close(); });

const post = (path, body, headers = {}) => fetch(`${server.url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
const transport = (path, body, token) => post(path, body, token ? { Authorization: `Bearer ${token}` } : {});
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
function app(initial) {
  let state = normalizeState({ version: SCHEMA_VERSION, tx: [], ...initial });
  const cloud = createCloud({ transport, store: memStore(), app: { getState: () => state, setState: (s) => { state = s; } } });
  return { cloud, get state() { return state; } };
}
const hookHeaders = () => ({ 'X-Telegram-Bot-Api-Secret-Token': webhookSecret(config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token, SESSION_SECRET: SECRET })) });
let uid = 1000;
const message = (text, chat = CHAT, date = Math.floor(Date.now() / 1000)) => ({ update_id: ++uid, message: { message_id: uid, date, chat: { id: Number(chat) }, from: { id: Number(chat) }, text } });

let session;
test('the app turns the bot on with its session; status shows it', async () => {
  assert.equal((await post('/api/telegram', { op: 'status' })).status, 401, 'needs a session');
  session = (await transport('/api/login', { setup: SETUP, pin: PIN })).json.session;
  const desk = app({ tx: [{ id: 'd1', date: '2026-11-01', type: 'expense', amount: 4200, account: 'cash', category: 'food', note: 'made-up lunch', createdAt: 1, updatedAt: 1 }] });
  await desk.cloud.signIn(PIN);
  assert.equal((await desk.cloud.sync()).ok, true);
  const on = await transport('/api/telegram', { op: 'on' }, session);
  assert.equal(on.status, 200);
  assert.equal(on.json.on, true);
  assert.equal(on.json.bot, 'madeup_money_bot');
  assert.match(hook.url, /\/api\/telegram$/);
});

test('only Telegram with the secret is heard, and only your chat', async () => {
  assert.equal((await post('/api/telegram', message('coffee 35'), { 'X-Telegram-Bot-Api-Secret-Token': 'wrong' })).status, 401);
  sent.length = 0;
  assert.equal((await post('/api/telegram', message('coffee 35', '999'), hookHeaders())).status, 200);
  assert.equal(sent.filter((x) => x.method === 'sendMessage').length, 0, 'a stranger gets nothing');
});

test('a message becomes a record in the synced copy; the apps get it; Telegram retries are one record', async () => {
  sent.length = 0;
  const m = message('taxi 45');
  assert.equal((await post('/api/telegram', m, hookHeaders())).status, 200);
  assert.equal((await post('/api/telegram', m, hookHeaders())).status, 200); // Telegram sent it twice
  const reply = sent.find((x) => x.method === 'sendMessage');
  assert.match(reply.p.text, /45/);
  assert.equal(reply.p.reply_markup.inline_keyboard[0][0].callback_data, `undo:tg-${m.update_id}`);
  const web = app();
  await web.cloud.signIn(PIN);
  assert.equal((await web.cloud.sync()).ok, true);
  const got = web.state.tx.filter((t) => t.id === `tg-${m.update_id}`);
  assert.equal(got.length, 1);
  assert.equal(got[0].amount, 4500);
  assert.equal(got[0].source, 'telegram');
  assert.equal(got[0].date, moneyDay(m.message.date * 1000));
  assert.ok(web.state.tx.some((t) => t.note === 'made-up lunch'), 'what was there stays');
});

test('"yesterday" goes on yesterday; Undo removes it everywhere', async () => {
  const m = message('yesterday 120 made-up bread');
  await post('/api/telegram', m, hookHeaders());
  const web = app();
  await web.cloud.signIn(PIN);
  await web.cloud.sync();
  const t = web.state.tx.find((x) => x.id === `tg-${m.update_id}`);
  const today = moneyDay(m.message.date * 1000);
  assert.ok(t.date < today);
  sent.length = 0;
  await post('/api/telegram', { update_id: ++uid, callback_query: { id: 'cq1', data: `undo:${t.id}`, from: { id: Number(CHAT) }, message: { message_id: 5, chat: { id: Number(CHAT) } } } }, hookHeaders());
  assert.equal(sent.find((x) => x.method === 'answerCallbackQuery').p.text, 'Removed');
  await web.cloud.sync();
  assert.equal(web.state.tx.some((x) => x.id === t.id), false);
  assert.ok(web.state.deleted[t.id], 'removed with a deletion marker, so no device brings it back');
});

test('a saved record can change its category and account from the buttons', async () => {
  const m = message('77 made-up lunch');
  sent.length = 0;
  await post('/api/telegram', m, hookHeaders());
  const id = `tg-${m.update_id}`;
  const btns = sent.find((x) => x.method === 'sendMessage').p.reply_markup.inline_keyboard[0].map((b) => b.callback_data);
  assert.deepEqual(btns, [`undo:${id}`, `rc:${id}`, `ra:${id}`]);
  const cq = (data) => ({ update_id: ++uid, callback_query: { id: `cq${uid}`, data, from: { id: Number(CHAT) }, message: { message_id: 9, chat: { id: Number(CHAT) } } } });
  sent.length = 0;
  await post('/api/telegram', cq(`rc:${id}`), hookHeaders());
  const kb = sent.find((x) => x.method === 'editMessageReplyMarkup').p.reply_markup.inline_keyboard;
  const pick = kb[0][0];
  assert.match(pick.callback_data, new RegExp(`^sc:${id}:\\d+$`));
  sent.length = 0;
  await post('/api/telegram', cq(pick.callback_data), hookHeaders());
  assert.match(sent.find((x) => x.method === 'answerCallbackQuery').p.text, /^Changed to /);
  assert.ok(sent.find((x) => x.method === 'editMessageText'));
  const web = app();
  await web.cloud.signIn(PIN);
  await web.cloud.sync();
  const t = web.state.tx.find((x) => x.id === id);
  const idx = Number(pick.callback_data.split(':').pop());
  assert.equal(t.category, web.state.settings.categories[idx].id);
});

test('smarter: several records at once with Undo all, plain questions with follow-ups, reminders', async () => {
  const lastText = () => [...sent].reverse().find((x) => x.method === 'sendMessage')?.p.text.replace(/<[^>]+>/g, '').replace(/\s/g, ' ') || '';
  // Several records in one message.
  const m = message('made-up lunch 120, made-up bus 45, made-up coffee 30');
  sent.length = 0;
  await post('/api/telegram', m, hookHeaders());
  assert.match(lastText(), /3 records/);
  const kb = sent.find((x) => x.method === 'sendMessage').p.reply_markup.inline_keyboard[0][0];
  assert.equal(kb.callback_data, `undoall:${m.update_id}`);
  const web = app();
  await web.cloud.signIn(PIN);
  await web.cloud.sync();
  assert.equal(web.state.tx.filter((t) => String(t.id).startsWith(`tg-${m.update_id}-`)).length, 3);
  // A question, then a follow-up.
  sent.length = 0;
  await post('/api/telegram', message('how much on made-up coffee this month'), hookHeaders());
  assert.match(lastText(), /made-up coffee.*this month.*30 MDL/);
  sent.length = 0;
  await post('/api/telegram', message('and last month?'), hookHeaders());
  assert.match(lastText(), /made-up coffee.*nothing|made-up coffee.*0 MDL/);
  // Undo all removes the three.
  sent.length = 0;
  await post('/api/telegram', { update_id: ++uid, callback_query: { id: 'ua', data: kb.callback_data, from: { id: Number(CHAT) }, message: { message_id: 7, chat: { id: Number(CHAT) } } } }, hookHeaders());
  assert.equal(sent.find((x) => x.method === 'answerCallbackQuery').p.text, 'Removed 3');
  await web.cloud.sync();
  assert.equal(web.state.tx.filter((t) => String(t.id).startsWith(`tg-${m.update_id}-`)).length, 0);
  // A reminder, listed, then sent in the morning.
  sent.length = 0;
  await post('/api/telegram', message('remind me to pay made-up internet tomorrow'), hookHeaders());
  assert.match(lastText(), /remind you on .* pay made-up internet/);
  sent.length = 0;
  await post('/api/telegram', message('/reminders'), hookHeaders());
  assert.match(lastText(), /pay made-up internet/);
  const { runBotJob } = await import('../api/_tgbot.mjs');
  const cfgNow = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token, SESSION_SECRET: SECRET });
  sent.length = 0;
  await runBotJob(cfgNow, 'morning', { now: Date.now() + 36 * 3600e3 /* tomorrow or later, also on the night clocks go back */, env: { FINANCE_BOT_TOKEN: '123456:made-up-token', TELEGRAM_CHAT_ID: CHAT, FH_TG_API: fakeTg.url } });
  assert.ok(sent.some((x) => x.method === 'sendMessage' && /Reminder[\s\S]*pay made-up internet/.test(x.p.text)));
});

test('commands answer from the synced copy; a message without an amount gets help', async () => {
  sent.length = 0;
  await post('/api/telegram', message('/balance'), hookHeaders());
  await post('/api/telegram', message('hello'), hookHeaders());
  const texts = sent.filter((x) => x.method === 'sendMessage').map((x) => x.p.text);
  assert.match(texts[0], /All my money/);
  assert.match(texts[1], /amount/i);
});

test('"/afford 25000 march" and "can I afford 25000 in march?" answer on the next 12 months; never a record', async () => {
  const before = await (async () => { const w = app(); await w.cloud.signIn(PIN); await w.cloud.sync(); return w.state.tx.length; })();
  sent.length = 0;
  await post('/api/telegram', message('/afford 25000 march'), hookHeaders());
  await post('/api/telegram', message('can I afford 25000 in march?'), hookHeaders());
  await post('/api/telegram', message('/afford'), hookHeaders());
  const texts = sent.filter((x) => x.method === 'sendMessage').map((x) => x.p.text.replace(/\s/g, ' '));
  assert.equal(texts.length, 3);
  assert.match(texts[0], /25 000 MDL in March 20\d\d\?/);
  assert.match(texts[1], /25 000 MDL in March 20\d\d\?/);
  assert.match(texts[2], /\/afford 25000 march/);
  const w = app();
  await w.cloud.signIn(PIN);
  await w.cloud.sync();
  assert.equal(w.state.tx.length, before, 'asking saves nothing');
});

test('scheduled messages: morning with what is due, evening only when nothing was logged, each can be turned off', async () => {
  const cron = (job) => fetch(`${server.url}/api/cron?job=${job}`, { headers: { Authorization: `Bearer ${SETUP}` } }).then((r) => r.json());
  // A subscription due tomorrow, from the made-up desktop's copy.
  const desk = app();
  await desk.cloud.signIn(PIN);
  await desk.cloud.sync();
  // The day after the bot's today (not now + 24 hours: that is the same day on the night clocks go back).
  const { addDays } = await import('../js/dates.js');
  const tomorrow = addDays(moneyDay(Date.now()), 1);
  const st = structuredClone(desk.state);
  st.recurring.push({ id: 'sub1', type: 'expense', subscription: true, note: 'Made-up Stream', amount: 19900, currency: 'MDL', account: st.settings.accounts[0].id, category: 'other', every: 'month', start: tomorrow, lastDone: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Chisinau' }), createdAt: 1, updatedAt: Date.now() });
  Object.assign(desk.state, st);
  desk.cloud.changed();
  assert.equal((await desk.cloud.sync()).ok, true);

  sent.length = 0;
  const m = await cron('morning');
  assert.equal(m.bot.sent >= 1, true, JSON.stringify(m));
  const morning = sent.find((x) => x.method === 'sendMessage').p.text;
  assert.match(morning, /Good morning/);
  assert.match(morning, /Made-up Stream/);
  assert.match(morning, /due tomorrow/);
  assert.ok(m.backup, 'the morning job also makes the backup');

  // Records were logged today (the bot test above), so no evening nudge.
  sent.length = 0;
  assert.equal((await cron('evening')).bot.sent, 0);

  // Turned off in settings: nothing in the morning either.
  const st2 = structuredClone(desk.state);
  st2.settings.botMsgs = { morning: false, weekly: false, monthly: false, evening: false };
  st2.settings.botHeads = { on: false }; // the heads-up has its own switch (js/headsup.js)
  st2.settings.updatedAt = Date.now() + 1000;
  Object.assign(desk.state, st2);
  desk.cloud.changed();
  await desk.cloud.sync();
  sent.length = 0;
  assert.equal((await cron('morning')).bot.sent, 0);
});

test('/soon lists what is coming; the heads-up still comes with the morning message off', async () => {
  const cron = (job) => fetch(`${server.url}/api/cron?job=${job}`, { headers: { Authorization: `Bearer ${SETUP}` } }).then((r) => r.json());
  sent.length = 0;
  await post('/api/telegram', message('/soon'), hookHeaders());
  assert.match(sent.find((x) => x.method === 'sendMessage').p.text, /Heads-up[\s\S]*Made-up Stream[\s\S]*due tomorrow/);
  const desk = app();
  await desk.cloud.signIn(PIN);
  await desk.cloud.sync();
  desk.state.settings.botMsgs = { morning: false, weekly: false, monthly: false, evening: false };
  desk.state.settings.botHeads = { on: true, billDays: 3, payDays: 1 };
  desk.state.settings.updatedAt = Date.now() + 1500; // under the next test's +2000, so its settings win the merge
  desk.cloud.changed();
  assert.equal((await desk.cloud.sync()).ok, true);
  sent.length = 0;
  const m = await cron('morning');
  assert.equal(m.bot.sent, 1, JSON.stringify(m));
  const text = sent.find((x) => x.method === 'sendMessage').p.text;
  assert.match(text, /^🔔 <b>Heads-up<\/b>/);
  assert.ok(!/Good morning/.test(text));
});

test('"used gym" counts a use; "used books 200" with no such subscription is saved as a purchase', async () => {
  const today = moneyDay(Date.now());
  const desk = app();
  await desk.cloud.signIn(PIN);
  await desk.cloud.sync();
  desk.state.recurring.push({ id: 'r-gym', type: 'expense', subscription: true, note: 'Made-up gym', amount: 30000, currency: 'MDL', account: 'cash', category: 'other', every: 'month', start: today, lastDone: today, createdAt: 1, updatedAt: Date.now() });
  desk.cloud.changed();
  assert.equal((await desk.cloud.sync()).ok, true);
  sent.length = 0;
  await post('/api/telegram', message('used gym'), hookHeaders());
  assert.match(sent.find((x) => x.method === 'sendMessage').p.text, /used 1 time this month/);
  const m = message('used books 200');
  sent.length = 0;
  await post('/api/telegram', m, hookHeaders());
  assert.doesNotMatch(sent.find((x) => x.method === 'sendMessage').p.text, /No subscription called/);
  await desk.cloud.sync();
  const t = desk.state.tx.find((x) => x.id === `tg-${m.update_id}`);
  assert.equal(t?.amount, 20000);
  assert.equal(desk.state.recurring.find((r) => r.id === 'r-gym').uses[today.slice(0, 7)], 1);
});

test('/ask: the coach answers in Telegram; its changes wait for ✓', async () => {
  sent.length = 0;
  await post('/api/telegram', message('/ask'), hookHeaders());
  assert.match(sent.find((x) => x.method === 'sendMessage').p.text, /Ask your coach/);
  sent.length = 0;
  await post('/api/telegram', message('/ask how was my week?'), hookHeaders());
  assert.match(sent.find((x) => x.method === 'sendMessage').p.text, /No AI key yet/, 'no key on this server');

  // With a key (a made-up one) and a fake Claude that proposes one record.
  const { askCoach, decideProposal } = await import('../api/_tgcoach.mjs');
  const cfg = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token, SESSION_SECRET: SECRET });
  let calls = 0;
  const fakeClaude = async (url, init) => {
    assert.match(String(url), /api\.anthropic\.com/);
    const body = JSON.parse(init.body);
    calls++;
    const reply = calls === 1
      ? { content: [{ type: 'text', text: '**A calm week.**' }, { type: 'tool_use', id: 't1', name: 'propose_add_record', input: { type: 'expense', date: '2026-11-20', amount: 55, category: 'Food', note: 'made-up bakery', reason: 'you mentioned it' } }], stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 }, model: body.model }
      : { content: [{ type: 'text', text: 'Tap ✓ to add it.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, model: body.model };
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const st = normalizeState({ version: SCHEMA_VERSION, tx: [] });
  const a = await askCoach(cfg, st, 'add my bakery 55', '2026-11-20', { env: { ANTHROPIC_API_KEY: 'sk-ant-made-up-key-0000000000' }, aiFetch: fakeClaude });
  assert.match(a.text, /<b>A calm week\.<\/b>/);
  const btn = a.markup.inline_keyboard[0][0];
  assert.match(btn.callback_data, /^aiy:/);
  const pid = btn.callback_data.slice(4);
  const state = (value) => normalizeState({ ...(value?.data || {}), version: SCHEMA_VERSION });
  const r = await decideProposal(cfg, pid, true, { state });
  assert.equal(r.done, true);
  assert.equal((await decideProposal(cfg, pid, true, { state })).text, 'Already decided', 'one tap only');
  const desk = app({});
  await desk.cloud.signIn(PIN);
  await desk.cloud.sync();
  assert.ok(desk.state.tx.some((t) => t.note === 'made-up bakery' && t.amount === 5500 && t.by === 'ai'));
});

test('/ask: Telegram sending the same message again never pays for the AI twice', async () => {
  const { askCoach } = await import('../api/_tgcoach.mjs');
  const cfg = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token, SESSION_SECRET: SECRET });
  const env = { ANTHROPIC_API_KEY: 'sk-ant-made-up-key-0000000000' };
  let calls = 0;
  const fakeClaude = async (url, init) => { calls++; return new Response(JSON.stringify({ content: [{ type: 'text', text: 'On track.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, model: JSON.parse(init.body).model }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const st = normalizeState({ version: SCHEMA_VERSION, tx: [] });
  const first = await askCoach(cfg, st, 'how was my week?', '2026-11-20', { env, aiFetch: fakeClaude, askId: 424242 });
  assert.match(first.text, /On track/);
  assert.equal(calls, 1);
  // The server was too slow to confirm, so Telegram delivers update 424242 again (and again).
  const again = await askCoach(cfg, st, 'how was my week?', '2026-11-20', { env, aiFetch: fakeClaude, askId: 424242 });
  assert.equal(calls, 1, 'the AI is not asked again');
  assert.match(again.text, /took too long/);
  await askCoach(cfg, st, 'how was my week?', '2026-11-20', { env, aiFetch: fakeClaude, askId: 424243 });
  assert.equal(calls, 2, 'a new message is a new question');
  // An error from the AI service with < or & in it still arrives (the bot sends HTML).
  const broken = async () => new Response('<html><body>502 Bad Gateway & more</body></html>', { status: 502 });
  const bad = await askCoach(cfg, st, 'hi', '2026-11-20', { env, aiFetch: broken, askId: 424244 });
  assert.match(bad.text, /could not answer/);
  assert.equal(/<(?!\/?(b|i|code)>)/.test(bad.text), false, 'no stray < for Telegram to refuse');
});

test('/plan and /week answer from the synced copy; "money gets tight" comes once in the morning', async () => {
  const { addDays } = await import('../js/dates.js');
  const today = moneyDay(Date.now());
  const desk = app();
  await desk.cloud.signIn(PIN);
  await desk.cloud.sync();
  const st = structuredClone(desk.state);
  const acc = st.settings.accounts.find((a) => a.kind === 'card') || st.settings.accounts[0];
  // Plenty on the card, then a made-up rent bigger than all of it in 5 days (a day no earlier test warned about).
  acc.start = (acc.start || 0) + 50000000
  st.recurring.push({ id: 'plan-rent', type: 'expense', note: 'Made-up rent', amount: 99900000, currency: 'MDL', account: acc.id, category: 'other', every: 'month', start: addDays(today, 5), createdAt: 1, updatedAt: Date.now() });
  st.settings.botMsgs = { morning: true, weekly: false, monthly: false, evening: false };
  st.settings.updatedAt = Date.now() + 2000;
  Object.assign(desk.state, st);
  desk.cloud.changed();
  assert.equal((await desk.cloud.sync()).ok, true);

  sent.length = 0;
  await post('/api/telegram', message('/plan'), hookHeaders());
  await post('/api/telegram', message('/week'), hookHeaders());
  const texts = sent.filter((x) => x.method === 'sendMessage').map((x) => x.p.text);
  assert.match(texts[0], /Next 30 days[\s\S]*Money runs out[\s\S]*Made-up rent/);
  assert.match(texts[1], /This week<\/b>: /);

  const { runBotJob } = await import('../api/_tgbot.mjs');
  const cfgNow = config({ TURSO_URL: turso.url, TURSO_TOKEN: turso.token, SESSION_SECRET: SECRET });
  const env = { FINANCE_BOT_TOKEN: '123456:made-up-token', TELEGRAM_CHAT_ID: CHAT, FH_TG_API: fakeTg.url };
  sent.length = 0;
  await runBotJob(cfgNow, 'morning', { env });
  assert.ok(sent.some((x) => x.method === 'sendMessage' && /Money runs out on the \d+(st|nd|rd|th)<\/b>/.test(x.p.text)), JSON.stringify(sent));
  sent.length = 0;
  await runBotJob(cfgNow, 'morning', { env });
  assert.ok(sent.some((x) => x.method === 'sendMessage' && /Good morning/.test(x.p.text)), 'the morning message still comes');
  assert.ok(!sent.some((x) => x.method === 'sendMessage' && /Money runs out on/.test(x.p.text)), 'the same alert is not sent twice');
});

test('the app turns it off', async () => {
  const off = await transport('/api/telegram', { op: 'off' }, session);
  assert.equal(off.status, 200);
  assert.equal(off.json.on, false);
});

test('the evening nudge comes only on a day with nothing logged', async () => {
  const { eveningText } = await import('../api/_tgbot.mjs');
  const st = normalizeState({ tx: [{ id: 'x', date: '2026-11-19', type: 'expense', amount: 100, createdAt: Date.parse('2026-11-19T10:00:00Z') }] });
  assert.match(eveningText(st, '2026-11-20'), /Nothing logged today/);
  assert.equal(eveningText(st, '2026-11-19'), null);
});

test('morning: a good day to change dollars', async () => {
  const { morningText } = await import('../api/_tgbot.mjs');
  const tx = [];
  for (let i = 1; i <= 10; i++) tx.push({ id: `u${i}`, date: `2026-11-${String(i).padStart(2, '0')}`, type: 'income', amount: 1000, currency: 'USD', rate: 17 + i / 100, account: 'usd', category: 'other-in', createdAt: 1, updatedAt: 1 });
  const st = normalizeState({ tx, settings: { accounts: [{ id: 'usd', name: 'Made-up USD', currency: 'USD', kind: 'card' }] }, lastRates: { date: '2026-11-20', usd: { MDL: 18.6, USD: 1 } } });
  assert.match(morningText(st, '2026-11-20') || '', /Good day to change dollars/);
});

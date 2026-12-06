// The desktop bot (js/screens/telegram.js) speaks "plan": /plan and /week answer from
// js/planbrief.js, the week ahead comes on Monday morning and "money gets tight" once
// per day it gets tight. A fake desktop bridge stands in for Electron. Made-up data only.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ctx } from '../js/ctx.js';
import { defaultState } from '../js/model.js';
import { addDays } from '../js/dates.js';

const sent = [];
let onUpdates = null;
globalThis.document = { getElementById: () => null, activeElement: null };
globalThis.location = { hash: '' };
globalThis.window = { addEventListener: () => {}, desktop: { telegram: {
  onUpdates: (f) => { onUpdates = f; },
  onEvent: () => {},
  status: async () => ({ linked: true }),
  send: async (text) => { sent.push(text); },
  ack: () => {},
  snapshot: async () => {},
} } };

function state() {
  const s = defaultState();
  // 2 000 on the card, 20 000 in Safe, 100 lei a day; rent 1 500 on Thu 10 Dec, salary on the 15th.
  s.settings.accounts.find((a) => a.id === 'card').start = 200000 + 100 * 10000;
  s.settings.accounts.find((a) => a.id === 'safe').start = 2000000;
  for (let d = 1; d <= 100; d++) s.tx.push({ id: `t${d}`, type: 'expense', amount: 10000, currency: 'MDL', rate: 1, base: 10000, date: addDays('2026-08-29', d), category: 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1 });
  s.recurring = [
    { id: 'rent', type: 'expense', amount: 150000, currency: 'MDL', account: 'card', category: 'home', note: 'Rent', every: 'month', start: '2026-12-10' },
    { id: 'pay', type: 'income', amount: 1200000, currency: 'MDL', account: 'card', category: 'work', note: 'Salary', every: 'month', start: '2026-12-15' },
  ];
  return s;
}

test('/plan and /week answer; Monday 09:00 sends the week and the tight alert once', async () => {
  // Monday 7 Dec 2026, 09:30 local time.
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: new Date(2026, 11, 7, 9, 30).getTime() });
  Object.assign(ctx, { state: state(), ui: {}, DEMO: false, persist: () => {}, commit: () => {}, toast: () => {}, render: () => {}, suggestedRate: () => 1 });
  const TG = await import('../js/screens/telegram.js');
  TG.initTelegram();
  await Promise.resolve(); await Promise.resolve(); // the status check
  const date = Math.floor(Date.now() / 1000);
  await onUpdates([{ update_id: 1, message: { message_id: 1, date, chat: { id: 1 }, text: '/plan' } }, { update_id: 2, message: { message_id: 2, date, chat: { id: 1 }, text: '/week' } }]);
  assert.match(sent[0], /^<b>🗓 Next 30 days<\/b>/);
  assert.match(sent[0], /Next income: Salary/);
  assert.match(sent[1], /^<b>📅 This week<\/b>: 1 bill \(Rent 1.500 Thu\), money runs out Sun\.$/);

  sent.length = 0;
  mock.timers.tick(8000); // the first scheduled check
  await Promise.resolve();
  assert.ok(sent.some((x) => /This week/.test(x)), sent.join('\n---\n'));
  const tight = sent.find((x) => /Money gets tight on the 10th/.test(x));
  assert.ok(tight, sent.join('\n---\n'));
  assert.match(tight, /Move 700.MDL from Safe on the 8th/);
  assert.equal(ctx.state.meta.tgTightSent, 'tight:2026-12-10');

  sent.length = 0;
  mock.timers.tick(60000); // a minute later: nothing again
  await Promise.resolve();
  assert.equal(sent.filter((x) => /This week|Money gets tight/.test(x)).length, 0, sent.join('\n---\n'));
  mock.timers.reset();
});

// Finance Helper: always-on Telegram bot (Google Apps Script).
//
// Runs in YOUR Google account (script.google.com), free. While the Finance
// Helper app is closed or the PC is off, Google runs poll() every minute: it
// reads your bot's new messages, answers them ("saved, it will be logged
// when the app opens") and keeps them here until the app collects them.
// While the app is open it reads Telegram itself and this script stays quiet.
//
// Your bot token and chat are stored in this project's Script Properties
// (only you can see them). Every call from the app needs KEY, which only
// your app knows. Don't share the web app link.
//
// Set up from the app: Settings → Telegram → Always on.

const KEY = '__KEY__';
const API = 'https://api.telegram.org';
const APP_ALIVE_MS = 90 * 1000; // the app collected messages this recently: it's open
const MAX_KEEP = 250; // messages kept at most (safe under Apps Script's 500 KB property cap)
const MAX_TEXT_LEN = 2000; // per-message cap (safe under 9 KB per-property limit)
const PREVIEW_LEN = 200; // echoed preview cap (safe under Telegram's 4,096-char limit)

function props_() { return PropertiesService.getScriptProperties(); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function cfg_() { const p = props_(); return { token: p.getProperty('token'), chat: Number(p.getProperty('chat') || 0) }; }

function escHtml_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function preview_(s) {
  const str = String(s || '');
  return str.length > PREVIEW_LEN ? str.slice(0, PREVIEW_LEN) + '…' : str;
}

function tg_(method, params, tokenOverride) {
  const token = tokenOverride || cfg_().token;
  const r = UrlFetchApp.fetch(API + '/bot' + token + '/' + method, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(params || {}), muteHttpExceptions: true,
  });
  let j = null;
  try { j = JSON.parse(r.getContentText()); } catch (e) { /* not JSON */ }
  if (!j || !j.ok) throw new Error((j && j.description) || ('Telegram HTTP ' + r.getResponseCode()));
  return j.result;
}

// Messages waiting for the app, one property each (u_<update id>).
function inbox_() {
  const all = props_().getProperties();
  return Object.keys(all).filter(function (k) { return k.indexOf('u_') === 0; })
    .map(function (k) { try { return JSON.parse(all[k]); } catch (e) { return null; } })
    .filter(Boolean).sort(function (a, b) { return a.update_id - b.update_id; });
}

// Only what the app needs from an update.
function slim_(u) {
  const out = { update_id: u.update_id };
  const m = u.message || u.edited_message;
  if (m) {
    const raw = m.text || m.caption || '';
    const text = raw.length > MAX_TEXT_LEN ? raw.slice(0, MAX_TEXT_LEN) : raw;
    out.message = { message_id: m.message_id, date: m.date, text: text, chat: { id: m.chat.id, type: m.chat.type }, from: { first_name: (m.from && m.from.first_name) || '' } };
  }
  if (u.callback_query) {
    const q = u.callback_query;
    out.callback_query = { id: q.id, data: q.data, message: q.message ? { message_id: q.message.message_id, chat: { id: q.message.chat.id } } : null };
  }
  return out;
}

const ASKS_ = /^(\/|📊|📅|💰|🧾|❓)/;
function offlineText_(text, queuedCount) {
  if (ASKS_.test(text)) return '📴 Your PC is off, so I can\'t see your numbers right now. Ask again when Finance Helper is open. Records you send are saved.';
  const count = queuedCount > 1 ? ' (' + queuedCount + ' waiting)' : '';
  return '📝 Saved: <b>' + escHtml_(preview_(text)) + '</b>' + count + '. Your PC is off; it will be logged on today\'s date as soon as Finance Helper opens.';
}

function isQueuedRecord_(item) {
  return !!(item && item.message && item.message.text && !ASKS_.test(item.message.text.trim()));
}

function pendingReply_(waiting) {
  const recs = waiting.filter(isQueuedRecord_);
  if (!recs.length) return '📭 No records waiting in the offline queue.';
  const lines = recs.slice(-15).map(function (it, idx) {
    return (idx + 1) + '. ' + escHtml_(preview_(it.message.text));
  });
  const header = '📋 <b>' + recs.length + ' waiting</b> (logged when Finance Helper opens):';
  return header + '\n' + lines.join('\n');
}

// Every minute (time trigger): read the bot while the app is closed.
function poll() {
  const c = cfg_();
  if (!c.token || !c.chat) return;
  const p = props_();
  p.setProperty('lastTick', String(Date.now())); // shows the app that Google is checking
  if (Date.now() - Number(p.getProperty('lastPull') || 0) < APP_ALIVE_MS) return; // the app reads Telegram itself
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    // Re-check after acquiring lock in case the app pulled while we waited.
    if (Date.now() - Number(p.getProperty('lastPull') || 0) < APP_ALIVE_MS) return;
    const offset = Number(p.getProperty('offset') || 0);
    const updates = tg_('getUpdates', { offset: offset, timeout: 0, allowed_updates: ['message', 'edited_message', 'callback_query'] });
    let next = offset;
    const waiting = inbox_();
    const batch = {};
    const toDelete = [];
    updates.forEach(function (u) {
      next = Math.max(next, u.update_id + 1);
      const m = u.message || u.edited_message || (u.callback_query && u.callback_query.message);
      if (!m || m.chat.id !== c.chat) return; // only your chat

      // Handle edits to already-queued offline messages.
      if (u.edited_message) {
        const editedText = (u.edited_message.text || u.edited_message.caption || '').trim();
        const capped = editedText.length > MAX_TEXT_LEN ? editedText.slice(0, MAX_TEXT_LEN) : editedText;
        let found = null;
        for (let i = waiting.length - 1; i >= 0; i--) {
          if (waiting[i].message && waiting[i].message.message_id === u.edited_message.message_id) { found = waiting[i]; break; }
        }
        if (found && capped) {
          found.message.text = capped;
          batch['u_' + found.update_id] = JSON.stringify(found);
          try {
            tg_('sendMessage', { chat_id: c.chat, text: '✏️ Updated queued record: <b>' + escHtml_(preview_(capped)) + '</b>.', parse_mode: 'HTML', reply_to_message_id: u.edited_message.message_id });
          } catch (e) { /* keep edit even if reply fails */ }
        }
        return;
      }

      // Handle callback queries.
      if (u.callback_query) {
        const item = slim_(u);
        try {
          tg_('answerCallbackQuery', { callback_query_id: u.callback_query.id, text: 'Saved. It is applied when Finance Helper opens.' });
        } catch (e) { /* keep even if reply fails */ }
        batch['u_' + u.update_id] = JSON.stringify(item);
        waiting.push(item);
        return;
      }

      // Regular message: extract text or caption.
      const rawText = (u.message.text || u.message.caption || '').trim();
      if (!rawText) {
        try {
          tg_('sendMessage', { chat_id: c.chat, text: '📎 Media without text isn\'t supported while your PC is off. Send a text note (e.g. "coffee 35") and I\'ll save it.', reply_to_message_id: u.message.message_id });
        } catch (e) { /* ignore reply error */ }
        return;
      }

      // Offline queue inspection: /pending or /queue.
      if (/^\/(pending|queue)(@\w+)?$/i.test(rawText)) {
        try {
          tg_('sendMessage', { chat_id: c.chat, text: pendingReply_(waiting), parse_mode: 'HTML', reply_to_message_id: u.message.message_id });
        } catch (e) { /* ignore reply error */ }
        return;
      }

      // Offline undo: remove the last queued record before the PC opens.
      if (/^\/undo(@\w+)?$/i.test(rawText)) {
        let idx = -1;
        for (let i = waiting.length - 1; i >= 0; i--) {
          if (isQueuedRecord_(waiting[i])) { idx = i; break; }
        }
        if (idx >= 0) {
          const removed = waiting.splice(idx, 1)[0];
          delete batch['u_' + removed.update_id];
          toDelete.push('u_' + removed.update_id);
          const left = waiting.filter(isQueuedRecord_).length;
          try {
            tg_('sendMessage', {
              chat_id: c.chat,
              text: '↩️ Removed from offline queue: <b>' + escHtml_(preview_(removed.message.text)) + '</b>' + (left ? ' (' + left + ' left).' : '.'),
              parse_mode: 'HTML',
              reply_to_message_id: u.message.message_id,
            });
          } catch (e) { /* ignore reply error */ }
        } else {
          try {
            tg_('sendMessage', {
              chat_id: c.chat,
              text: '📴 Your PC is off and the offline queue is empty. Use /undo when Finance Helper is open to undo an already-logged record.',
              reply_to_message_id: u.message.message_id,
            });
          } catch (e) { /* ignore reply error */ }
        }
        return;
      }

      const item = slim_(u);
      waiting.push(item);
      const recCount = waiting.filter(isQueuedRecord_).length;
      try {
        const r = tg_('sendMessage', { chat_id: c.chat, text: offlineText_(rawText, recCount), parse_mode: 'HTML', reply_to_message_id: u.message.message_id });
        item.relayReply = r.message_id;
      } catch (e) { /* the message is kept even if the reply fails */ }
      batch['u_' + u.update_id] = JSON.stringify(item);
    });

    if (next !== offset) batch.offset = String(next);
    batch.lastRun = String(Date.now());
    if (Object.keys(batch).length) p.setProperties(batch);
    toDelete.forEach(function (k) { p.deleteProperty(k); });
    for (let i = 0; i < waiting.length - MAX_KEEP; i++) p.deleteProperty('u_' + waiting[i].update_id);
    if (next !== offset) tg_('getUpdates', { offset: next, timeout: 0, limit: 1 }); // confirms them to Telegram
    p.deleteProperty('lastError');
  } catch (e) {
    p.setProperty('lastError', String(e && e.message ? e.message : e));
    p.setProperty('lastRun', String(Date.now()));
  } finally {
    lock.releaseLock();
  }
}

// Run this once from the editor if the app says Google isn't checking.
function install() {
  const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'poll'; });
  if (!has) ScriptApp.newTrigger('poll').timeBased().everyMinutes(1).create();
}

function status_() {
  const p = props_();
  return {
    version: 2,
    configured: !!p.getProperty('token'),
    trigger: ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'poll'; }),
    lastTick: Number(p.getProperty('lastTick') || 0),
    lastRun: Number(p.getProperty('lastRun') || 0),
    lastError: p.getProperty('lastError') || '',
    waiting: inbox_().length,
  };
}

function api_(q, isPost) {
  if (q.k !== KEY) return out_({ ok: false, error: 'Wrong key: copy the script again from the app.' });
  if (!isPost && (q.a === 'setup' || q.token)) return out_({ ok: false, error: 'Use POST for setup.' });
  if (q.a === 'status') { const s = status_(); s.ok = true; return out_(s); }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return out_({ ok: false, error: 'Relay is busy, try again.' });
  try {
    const p = props_();
    // The app already handled everything below "from": never answer those again.
    if (/^\d+$/.test(String(q.from || '')) && Number(q.from) > Number(p.getProperty('offset') || 0)) p.setProperty('offset', String(q.from));
    if (q.a === 'setup') {
      if (!q.token || !q.chat) return out_({ ok: false, error: 'Missing bot token or chat.' });
      try { tg_('getMe', {}, String(q.token)); } catch (e) { return out_({ ok: false, error: 'Telegram: ' + e.message }); }
      p.setProperties({ token: String(q.token), chat: String(q.chat), lastPull: String(Date.now()) });
      let triggerError = '';
      try { install(); } catch (e) { triggerError = String(e && e.message ? e.message : e); }
      const s = status_();
      s.triggerError = triggerError;
      s.ok = true;
      return out_(s);
    }
    if (q.a === 'pull') {
      p.setProperty('lastPull', String(Date.now()));
      const s = status_();
      s.ok = true;
      s.updates = inbox_();
      return out_(s);
    }
    if (q.a === 'ack') {
      String(q.ids || '').split(',').forEach(function (id) { if (/^\d+$/.test(id)) p.deleteProperty('u_' + id); });
      return out_({ ok: true });
    }
    if (q.a === 'off') {
      ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'poll') ScriptApp.deleteTrigger(t); });
      p.deleteAllProperties();
      return out_({ ok: true });
    }
    return out_({ ok: false, error: 'Unknown action.' });
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) { return api_((e && e.parameter) || {}, false); }
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { /* not JSON */ }
  const q = {};
  Object.keys((e && e.parameter) || {}).forEach(function (k) { q[k] = e.parameter[k]; });
  Object.keys(body).forEach(function (k) { q[k] = body[k]; });
  return api_(q, true);
}

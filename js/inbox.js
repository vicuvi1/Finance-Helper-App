// "To check" (#tocheck): one inbox for everything waiting for your eye, so the records stay true
// with a minute a day. Pure and tested (tests/inbox.test.js); js/screens/tocheck.js draws it.
// Five groups, newest first inside each:
//   records     arrived by themselves (phone `ph-…`, quick tile `qa-…`, bot `tg-…`) and not looked
//               at yet: `review: true` (js/tocheck.js), or a guessed category (`catBy: 'auto'`,
//               last 30 days). "Looks right" (category/card as picked), edit, delete.
//   statement   rows of a bank statement you sent here from the import (kept on this device in
//               `meta.stmtRows`) that no record covers yet: "Add", "Already logged as …", "Skip".
//               A row is done once a record carries its key (`tx.stmt`), so Undo brings it back.
//               Statement imports' guessed categories (`source: 'bank'`) wait here too. A phone
//               record flagged as maybe logged already (`maybeDupe`) asks "Both happened" / delete.
//   duplicates  likely duplicates of the last 60 days (js/dupes.js, the one duplicate rule):
//               "Keep both" / "Merge".
//   unusual     new records that look unusual (js/reality.js guardFlags: far above the usual,
//               income with no source or note, odd dates): "It's right" (guardOk) or Fix.
//   data        the data doctor (js/doctor.js): numbers that can't be right (unknown account,
//               currency other than the account's, moves between currencies without what arrived,
//               counted 1:1, far-future dates) with one-tap fixes, and stale exchange rates.
//   links       a bill that may be a monthly rule's date, two records that are one move between
//               your accounts, a monthly payment that got dearer (js/linkcheck.js).
//   balances    accounts whose balance wasn't compared with the bank for 7+ days (reconcile
//               points and the reality check's `settings.checkupLast`): "Matches" or "Check".
// Every action is a normal edit (the app's commit gives Undo, Change history and sync), except
// "Skip" on a statement row, which only this device needs to know (`meta.stmtSkip`).

import { accountBalances, activeAccounts, removeTx, touch, uid, category as catOf, account as accOf } from './model.js';
import { addDays, daysBetween, dowIndex } from './dates.js';
import { lastRecon, addRecon, appBalanceOn } from './reconcile.js';
import { findDuplicates, markNotDuplicate, removeDuplicates, dupeContext, isCaptured } from './dupes.js';
import { applyCheckup } from './checkup.js';
import { moveToAccount } from './bulk.js';
import { rateToBase } from './fx.js';
import { doctorIssues, fixAction, applyFix, rateItem, suggestAccount, KIND_TITLE as DOCTOR_TITLE } from './doctor.js';
import { rateFromText } from './ratedate.js';
import { lastChecked, noBankCheck } from './lastcheck.js';
import { finishAccount, newCheckId, guardFlags, markRight, flagWhy } from './reality.js';
import { dueItems } from './recurring.js';
import { findSubscriptions } from './subs.js';
import { linkItems, applyLinkAction } from './linkcheck.js';

export const BALANCE_DAYS = 7;
export const GUESS_DAYS = 30;
export const DUPE_DAYS = 60;
export const MAX_ROWS = 400;
export const GROUPS = ['records', 'statement', 'duplicates', 'data', 'unusual', 'links', 'balances'];
export const GROUP_LABEL = { records: 'Came in by themselves', statement: 'From your statement, not in the app yet', duplicates: 'Maybe logged twice', data: 'Numbers to fix', unusual: 'Look unusual', links: 'Link and tidy', balances: 'Balances to compare with the bank' };

const AUTO_ID = /^(ph|qa|tg)-/;

/** Where a record came from, in words. */
export function sourceOf(t) {
  const id = String(t?.id || '');
  if (id.startsWith('qa-')) return 'Quick tile';
  if (id.startsWith('tg-') || t?.source === 'telegram') return 'Telegram';
  if (id.startsWith('ph-') || t?.source === 'phone') return 'Phone';
  if (t?.source === 'bank') return 'Statement';
  return 'Recorded by itself';
}

/** Records that arrived by themselves and wait for one look. */
export function arrivedRecords(state, today) {
  const from = addDays(today, -GUESS_DAYS);
  return (state.tx || []).filter((t) => t.review === true
    || (t.type !== 'transfer' && t.catBy === 'auto' && (AUTO_ID.test(String(t.id)) || t.source === 'phone' || t.source === 'telegram' || t.source === 'bank') && t.date >= from && t.date <= today))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
}

const touches = (t, id) => t.account === id || t.from === id || t.to === id;

// The last day an account was compared with the bank: one answer for the whole app (js/lastcheck.js).
export { lastChecked };

/**
 * Accounts not compared with the bank for `days` or more. Never checked: due once its first
 * record is that old (a new account isn't nagged on day one). Archived and crypto accounts
 * (their balance comes from the exchange) are left out. Longest unchecked first.
 */
export function balancesDue(state, today, days = BALANCE_DAYS) {
  const out = [];
  for (const a of activeAccounts(state)) {
    if (noBankCheck(a)) continue;
    const last = lastChecked(state, a.id);
    if (last) {
      const age = daysBetween(last, today);
      if (age >= days) out.push({ account: a, last, days: age });
      continue;
    }
    const first = (state.tx || []).filter((t) => touches(t, a.id)).reduce((m, t) => (!m || t.date < m ? t.date : m), null);
    if (first && daysBetween(first, today) >= days) out.push({ account: a, last: '', days: null });
  }
  return out.sort((x, y) => (x.last || '').localeCompare(y.last || ''));
}

/** Monday of the week `today` is in: the weekly balance check's key. */
export const weekOf = (today) => addDays(today, -dowIndex(today));

// ---------- Statement rows ----------

function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/** A row's key: the same statement line gives the same key on every import. */
export function rowKeys(rows) {
  const seen = new Map();
  return rows.map((r) => {
    const base = `${r.account}|${r.date}|${r.type}|${r.amount}|${String(r.note || '').trim().toLowerCase()}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return `st-${hash(`${base}|${n}`)}`;
  });
}

const linkedKeys = (state) => new Set((state.tx || []).map((t) => t.stmt).filter(Boolean));

/**
 * Keeps a statement's rows on this device until each one is added, matched or skipped.
 * `rows` are parsed records (js/bank.js parseStatement). Rows already waiting stay once.
 * Returns how many are new.
 */
export function parkStatement(state, rows, { file = '', now = Date.now() } = {}) {
  const meta = state.meta || (state.meta = {});
  const linked = linkedKeys(state);
  const skip = meta.stmtSkip || {};
  // Done rows go: what's left is still waiting.
  const keep = (meta.stmtRows || []).filter((r) => !linked.has(r.key) && !skip[r.key]);
  const have = new Set(keep.map((r) => r.key));
  const keys = rowKeys(rows);
  let added = 0;
  rows.forEach((t, i) => {
    const key = keys[i];
    if (have.has(key) || linked.has(key) || skip[key]) return;
    have.add(key);
    keep.push({ key, account: t.account, date: t.date, type: t.type, amount: t.amount, currency: t.currency, rate: t.rate ?? null, base: t.base ?? t.amount,
      note: t.note || '', category: t.category, ...(t.catBy ? { catBy: t.catBy } : {}), ...(t.orig ? { orig: t.orig } : {}), file, at: now });
    added++;
  });
  meta.stmtRows = keep.sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_ROWS);
  return added;
}

/**
 * A record this row is probably already logged as: same type, amount and currency, within 3 days,
 * not linked to another row, on the statement's account (or a phone/bot record on the capture's
 * fallback card: the phone couldn't tell which card paid).
 */
export function rowMatch(state, row, taken = new Set()) {
  const base = state.settings?.currency || 'MDL';
  const fallback = dupeContext(state).captureAccount;
  const sameCard = (t) => t.account === row.account || (isCaptured(t) && (!t.account || t.account === fallback));
  const near = (state.tx || []).filter((t) => t.type === row.type && t.amount === row.amount && (t.currency || base) === (row.currency || base)
    && sameCard(t) && t.date && Math.abs(daysBetween(t.date, row.date)) <= 3
    && !t.stmt && !taken.has(t.id) && !t.reconcile && !t.checkup)
    .sort((a, b) => (b.account === row.account) - (a.account === row.account) || Math.abs(daysBetween(a.date, row.date)) - Math.abs(daysBetween(b.date, row.date)));
  return near[0] || null;
}

/** The parked rows still waiting (not linked to a record, not skipped). */
export function pendingRows(state, rows = state.meta?.stmtRows || []) {
  const linked = linkedKeys(state);
  const skip = state.meta?.stmtSkip || {};
  return rows.filter((r) => r && r.key && !linked.has(r.key) && !skip[r.key]);
}

// ---------- The inbox ----------

const signed = (t) => (t.type === 'income' ? t.amount : -t.amount);
const catName = (state, id) => catOf(state, id)?.name || 'Other';
const accName = (state, id) => accOf(state, id)?.name || '';

/** Everything waiting: [{ id, kind, group, date, title, detail, amount, currency, actions, … }]. */
export function inboxItems(state, today, { statementRows } = {}) {
  if (!state || state._sealed) return [];
  const out = [];
  const A = (id, label, extra = {}) => ({ id, label, ...extra });

  for (const t of arrivedRecords(state, today)) {
    // Flagged at capture as maybe logged already (js/phonepay.js twinOf), while that one still exists.
    const twin = t.maybeDupe && !t.notDupe ? (state.tx || []).find((x) => x.id === t.maybeDupe) : null;
    out.push({ id: `rec:${t.id}`, kind: 'record', group: 'records', date: t.date, txId: t.id, type: t.type,
      title: t.note || (t.type === 'income' ? 'Money in' : 'Payment'),
      detail: [sourceOf(t), t.type === 'transfer' ? 'Move' : `${catName(state, t.category)}${t.catBy === 'auto' ? ' (a guess)' : ''}`, accName(state, t.account || t.from)].filter(Boolean).join(' · '),
      amount: t.type === 'transfer' ? t.amount : signed(t), currency: t.currency, guess: t.catBy === 'auto',
      twin: twin ? { id: twin.id, note: twin.note || '', date: twin.date, account: accName(state, twin.account) } : null,
      actions: [A('ok', twin ? 'Both happened' : 'Looks right', { primary: !twin }), ...(twin ? [A('delete', 'Logged twice: delete this one', { primary: true, text: true })] : []), A('edit', 'Edit'), ...(twin ? [] : [A('delete', 'Delete')])] });
  }

  const taken = new Set();
  for (const r of pendingRows(state, statementRows)) {
    const m = rowMatch(state, r, taken);
    if (m) taken.add(m.id);
    out.push({ id: `stmt:${r.key}`, kind: 'statement', group: 'statement', date: r.date, key: r.key, type: r.type,
      title: r.note || (r.type === 'income' ? 'Money in' : 'Payment'),
      detail: [accName(state, r.account), catName(state, r.category) + (r.catBy === 'auto' ? ' (a guess)' : '')].filter(Boolean).join(' · '),
      amount: signed(r), currency: r.currency, category: r.category,
      match: m ? { id: m.id, note: m.note || '', date: m.date, account: accName(state, m.account) } : null,
      actions: [A('add', 'Add', { primary: !m }), ...(m ? [A('same', `Already logged as "${m.note || 'no note'}"`, { primary: true })] : []), A('skip', 'Skip')] });
  }

  const since = addDays(today, -DUPE_DAYS);
  for (const g of findDuplicates(state)) {
    const last = g.records.at(-1);
    if (last.date < since || g.records[0].date > today) continue;
    const keep = g.records.find((t) => t.id === g.keep) || g.records[0];
    out.push({ id: `dup:${g.id}`, kind: 'duplicate', group: 'duplicates', date: last.date, ids: g.records.map((t) => t.id), keep: keep.id,
      title: keep.note || catName(state, keep.category),
      detail: `${g.records.length} records, same amount · ${[...new Set(g.records.map((t) => accName(state, t.account)))].filter(Boolean).join(' and ')}`,
      amount: signed(keep), currency: keep.currency, records: g.records,
      actions: [A('keep', 'Keep both'), A('merge', g.records.length > 2 ? `Keep one, remove ${g.records.length - 1}` : 'Merge into one', { primary: true })] });
  }

  // Data doctor (js/doctor.js): numbers that can't be right, each with its fix.
  const rates = rateItem(state, today);
  if (rates) {
    out.push({ id: 'rates', kind: 'rates', group: 'data', date: today, title: `Exchange rates are ${rates.days} days old`,
      detail: `${rateFromText(rates.date)}: amounts in other currencies are priced with it`, amount: null, currency: null,
      actions: [A('refresh', 'Refresh rates', { primary: true })] });
  }
  for (const d of doctorIssues(state, today)) {
    const t = d.tx;
    const fix = fixAction(state, d);
    out.push({ id: `doc:${t.id}`, kind: 'doctor', group: 'data', date: t.date, txId: t.id, issue: d.kind, type: t.type,
      title: t.note || (t.type === 'transfer' ? 'Move' : t.type === 'income' ? 'Money in' : catName(state, t.category)),
      detail: [DOCTOR_TITLE[d.kind], t.type === 'transfer' ? [accName(state, t.from) || 'unknown account', accName(state, t.to) || 'unknown account'].join(' → ') : accName(state, t.account) || 'unknown account'].join(' · '),
      amount: t.type === 'transfer' ? t.amount : signed(t), currency: t.currency,
      ...(d.kind === 'noaccount' ? { suggest: suggestAccount(state, t) } : {}),
      actions: [...(fix ? [A(fix.id, fix.label, { primary: true, text: true })] : []), A('edit', 'Edit')] });
  }
  // New records that look unusual (the reality check's guard); not ones already listed above.
  const listed = new Set(out.map((x) => x.txId).filter(Boolean));
  for (const ids of out.filter((x) => x.ids).map((x) => x.ids)) for (const i of ids) listed.add(i);
  for (const f of guardFlags(state, today)) {
    const t = f.tx;
    if (listed.has(t.id)) continue;
    const reasons = f.reasons.filter((r) => r.code !== 'dupe'); // the duplicates group has those
    if (!reasons.length) continue;
    out.push({ id: `odd:${t.id}`, kind: 'unusual', group: 'unusual', date: t.date, txId: t.id, type: t.type,
      title: t.note || (t.type === 'income' ? 'Money in' : catName(state, t.category)),
      detail: [flagWhy(state, t, reasons), accName(state, t.type === 'transfer' ? t.from : t.account)].filter(Boolean).join(' · '),
      amount: t.type === 'transfer' ? t.amount : signed(t), currency: t.currency,
      actions: [A('right', "It's right", { primary: true }), A('edit', 'Fix')] });
  }
  // Link and tidy (js/linkcheck.js): a bill that may be a rule's date, two records that are one move, a price rise.
  out.push(...linkItems(state, today));
  const seen = state.meta?.reviewSeen || {};
  const recent = addDays(today,-30);
  for (const {rule, date, on, amount} of dueItems(state,today)) {
    const id = 'missing:'+rule.id+':'+date;
    if (rule.type !== 'income' || on >= today || on < recent || seen[id] || out.some(x=>x.ruleId===rule.id && x.ruleDate===date)) continue;
    out.push({id,kind:'missing',group:'links',date:on,ruleId:rule.id,slot:date,
      title:rule.note || 'Expected income',detail:'Past due without a linked record. Check the account before logging.',
      amount,currency:rule.currency,actions:[A('review-pay','Review date'),A('review-hide','Dismiss')]});
  }
  for (const sub of findSubscriptions(state,today)) {
    const id = 'usage:'+sub.key+':'+sub.last;
    if (sub.cancelled || sub.next<today || sub.next>addDays(today,7) || seen[id]) continue;
    out.push({id,kind:'usage',group:'links',date:sub.next,title:sub.name,
      detail:'Possible renewal in the next week. Still using it? Usage cannot be detected from payments.',
      amount:-sub.amount,currency:sub.currency,actions:[A('review-subs','Review bills'),A('review-hide','Dismiss')]});
  }

  const bal = accountBalances(state, today);
  for (const d of balancesDue(state, today)) {
    const a = d.account;
    out.push({ id: `bal:${a.id}`, kind: 'balance', group: 'balances', date: d.last, accountId: a.id,
      title: a.name, detail: d.last ? `Last compared ${d.days} days ago` : 'Never compared with the bank',
      amount: bal[a.id] || 0, currency: a.currency || state.settings.currency,
      actions: [A('matches', 'Matches ✓', { primary: true }), A('check', 'Different…')] });
  }

  const order = (g) => GROUPS.indexOf(g);
  return out.map((x, i) => ({ x, i })).sort((p, q) => order(p.x.group) - order(q.x.group)
    || (p.x.group === 'balances' ? p.i - q.i : (q.x.date || '').localeCompare(p.x.date || '') || p.i - q.i)).map((o) => o.x);
}

/** How many wait in each group: { records, statement, duplicates, data, unusual, links, balances, total }. */
export function inboxCounts(items) {
  const c = { records: 0, statement: 0, duplicates: 0, data: 0, unusual: 0, links: 0, balances: 0, total: items.length };
  for (const x of items) c[x.group]++;
  return c;
}

/** About how long the inbox takes, in minutes (a few seconds a record, a minute a balance). */
export const minutesFor = (items) => Math.max(1, Math.round(items.reduce((s, x) => s + (x.kind === 'balance' ? 40 : x.kind === 'duplicate' ? 15 : 8), 0) / 60));

/**
 * Does one action of an item. `patch` = what you picked on the row (category, account).
 * Returns { ok, tx?, removed?, text } (text = the toast). `check` / `edit` open a window in
 * the screen and change nothing here.
 */
export function applyAction(state, item, action, { today, now = Date.now(), patch = {}, id } = {}) {
  const no = { ok: false, text: '' };
  if (!item) return no;
  if (item.kind === 'record') {
    const t = state.tx.find((x) => x.id === item.txId);
    if (!t) return no;
    if (action === 'ok') {
      if (patch.category && patch.category !== t.category) { t.category = patch.category; delete t.sub; }
      // Another card in another currency: converted, never just relabelled (js/bulk.js moveToAccount).
      if (patch.account && patch.account !== t.account && t.type !== 'transfer'
        && !moveToAccount(state, t, patch.account, { rateFor: (c) => rateToBase(state, c) })) return { ok: false, text: 'No exchange rate for that card yet (Accounts → Rates)' };
      if (t.maybeDupe) { delete t.maybeDupe; t.notDupe = true; } // "Looks right" = it really happened
      delete t.review;
      if (t.catBy === 'auto') t.catBy = 'you';
      touch(t, now);
      return { ok: true, tx: t, text: 'Checked ✓' };
    }
    if (action === 'delete') { const r = removeTx(state, t.id, now); return { ok: !!r, removed: r ? [r] : [], text: 'Deleted' }; }
    return no;
  }
  if (item.kind === 'statement') {
    const row = (state.meta?.stmtRows || []).find((r) => r.key === item.key);
    if (!row) return no;
    if (action === 'add') {
      const cat = patch.category || row.category;
      const tx = { id: id || uid(), createdAt: now, updatedAt: now, type: row.type, amount: row.amount, currency: row.currency, rate: row.rate, base: row.base, date: row.date,
        note: row.note, account: row.account, category: cat, source: 'bank', stmt: row.key, bankOk: today, ...(row.orig ? { orig: { ...row.orig } } : {}),
        ...(row.catBy === 'auto' && !patch.category ? { catBy: 'auto' } : {}) };
      state.tx.push(tx);
      return { ok: true, tx, text: 'Added from the statement' };
    }
    if (action === 'same') {
      const t = item.match && state.tx.find((x) => x.id === item.match.id);
      if (!t) return no;
      t.stmt = row.key;
      t.bankOk = today;
      delete t.review;
      touch(t, now);
      return { ok: true, tx: t, text: 'Matched with the statement ✓' };
    }
    if (action === 'skip') {
      state.meta.stmtSkip = { ...(state.meta.stmtSkip || {}), [row.key]: today };
      return { ok: true, deviceOnly: true, text: 'Skipped' };
    }
    return no;
  }
  if (item.kind === 'duplicate') {
    if (action === 'keep') return { ok: markNotDuplicate(state, item.ids, now) > 0, text: 'Kept both: not asked again' };
    if (action === 'merge') { const r = removeDuplicates(state, [{ keep: item.keep, ids: item.ids }], now); return { ok: r.length > 0, removed: r, text: r.length === 1 ? 'One copy removed' : `${r.length} copies removed` }; }
    return no;
  }
  if (item.kind === 'unusual') return action === 'right' ? { ok: markRight(state, [item.txId], now) > 0, text: 'OK, marked as right' } : no;
  if (item.kind === 'doctor') return applyFix(state, item.txId, item.issue, action, { patch, now });
  if (item.kind === 'bill' || item.kind === 'move' || item.kind === 'rise') return applyLinkAction(state, item, action, { now, id });
  if (item.kind === 'balance') {
    if (action === 'matches') {
      // One check, saved everywhere: the reality check's history (accuracy and drift count it) and
      // a reconciliation point with the app's balance (diff 0), so every "last checked" agrees.
      finishAccount(state, item.accountId, null, today, { checkId: newCheckId(), now });
      addRecon(state, { account: item.accountId, date: today, real: appBalanceOn(state, item.accountId, today), now, ...(id ? { id } : {}) });
      return { ok: true, text: `${item.title} matches the bank ✓` };
    }
    return no;
  }
  return no;
}

/** "All look right": every record of the records group, checked in one go. Returns how many. */
export function approveArrived(state, today, now = Date.now()) {
  let n = 0;
  for (const t of arrivedRecords(state, today)) {
    delete t.review;
    if (t.catBy === 'auto') t.catBy = 'you';
    touch(t, now);
    n++;
  }
  return n;
}

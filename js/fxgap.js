// A missing exchange (pure, tested in tests/fxgap.test.js).
//
// The usual way it happens: you change dollars into lei, then take euros out of the lei card.
// The withdrawal is logged, the exchange is not, so the lei card goes far below zero while the
// dollar account still holds the money. This finds an account that went below zero lately and
// another account in a different currency whose money would cover it, and says which exchange
// is probably missing. Home shows it as a step, the coach knows it, one tap proposes it.

import { accountBalances } from './model.js';
import { rateOnDay } from './fx.js';
import { addDays } from './dates.js';

const SMALL = 100000; // 1 000 in the main currency: a forgotten exchange is big; smaller gaps are something else (To check finds those)

/**
 * → [{ account, accountName, currency, deficit, from, fromName, fromCurrency, amount, received, all, since }]
 * Money in bani: `deficit` and `received` in the account's currency, `amount` in the other one.
 * `all` = the whole balance of `from` (you changed all of it). Largest gap first.
 */
export function fxGaps(state, today) {
  const main = state?.settings?.currency || 'MDL';
  const accs = (state?.settings?.accounts || []).filter((a) => !a.archived && a.kind !== 'crypto' && !(a.holdings || []).length);
  if (accs.length < 2) return [];
  const bal = accountBalances(state);
  const monthAgo = accountBalances(state, addDays(today, -31));
  const cur = (a) => a.currency || main;
  const rate = (c) => (c === main ? 1 : Number(rateOnDay(state, c, today)) || 0);
  const curOf = (id) => cur(accs.find((x) => x.id === id) || {});
  const justChanged = new Set(state.tx.filter((t) => t.type === 'transfer' && t.date > addDays(today, -31) && Number.isInteger(t.toAmount) && curOf(t.from) !== curOf(t.to)).map((t) => t.to));
  const out = [];
  for (const a of accs) {
    const deficit = -(bal[a.id] || 0);
    if (!(deficit > 0)) continue;
    if ((monthAgo[a.id] || 0) < 0) continue; // below zero for a long time: not a fresh missing record
    const rA = rate(cur(a));
    if (!(rA > 0) || deficit * rA < SMALL) continue;
    // Where this account's money went lately (the euros you took out): that is the other end, not the source.
    const fed = new Set(state.tx.filter((t) => t.type === 'transfer' && t.from === a.id && t.date > addDays(today, -31)).map((t) => t.to));
    let best = null;
    for (const b of accs) {
      if (b.id === a.id || fed.has(b.id) || cur(b) === cur(a) || !((bal[b.id] || 0) > 0)) continue;
      if (justChanged.has(b.id)) continue; // money that just arrived from an exchange isn't changed back
      const rB = rate(cur(b));
      if (!(rB > 0)) continue;
      const worth = Math.round((bal[b.id] * rB) / rA); // all of b, in a's currency
      if (worth < deficit * 0.5) continue;
      const fit = Math.abs(worth - deficit) / deficit;
      if (!best || fit < best.fit) best = { b, worth, rB, fit };
    }
    if (!best) continue;
    const { b, worth, rB } = best;
    // About all of it (or not enough): you changed everything. Much more: just what covers the gap, in whole units.
    const all = worth <= deficit * 1.5;
    const amount = all ? bal[b.id] : Math.min(bal[b.id], Math.ceil((deficit * rA) / rB / 100) * 100);
    const received = all ? worth : Math.round((amount * rB) / rA);
    out.push({ account: a.id, accountName: a.name, currency: cur(a), deficit, from: b.id, fromName: b.name, fromCurrency: cur(b), amount, received, all, since: sinceDay(state, a.id, today) });
  }
  return out.sort((x, y) => y.deficit - x.deficit);
}

/** The day the account went below zero (the last 31 days), else today. */
function sinceDay(state, id, today) {
  const from = addDays(today, -31);
  const days = [...new Set(state.tx.filter((t) => t.date > from && t.date <= today && (t.account === id || t.from === id || t.to === id)).map((t) => t.date))].sort();
  for (const d of days) if ((accountBalances(state, d)[id] || 0) < 0) return d;
  return today;
}

// ---------- Once, after 1.189.0: the owner asked the app to add their missing exchange itself ----------

export const AUTO_UNTIL = '2027-01-15'; // after this day the app only shows the Home step, it never adds by itself
const AUTO_FROM = '2026-12-01';

/** The id of the exchange added for a gap: the same on every device, so sync keeps one copy. */
export const autoId = (g) => `fxfix-${g.account}-${g.since}`;

/**
 * Adds the missing exchange for each gap where all of the other account was changed (the clear case),
 * estimated at that day's rate, marked to check with the bank. Never twice: not when the record is
 * there, was deleted (Undo, on any device) or was already added once on this device (`meta.fxAuto`).
 * Changes `state`; returns the records added.
 */
export function autoFixGaps(state, today, now = Date.now()) {
  if (!today || today > AUTO_UNTIL || today < AUTO_FROM) return [];
  const main = state.settings.currency || 'MDL';
  const seen = new Set(Array.isArray(state.meta?.fxAuto) ? state.meta.fxAuto : []);
  const added = [];
  for (const g of fxGaps(state, today)) {
    if (!g.all || g.since < AUTO_FROM) continue;
    const id = autoId(g);
    if (seen.has(id) || state.deleted?.[id] || state.tx.some((t) => t.id === id)) continue;
    const rate = g.fromCurrency === main ? 1 : Number(rateOnDay(state, g.fromCurrency, g.since)) || 0;
    if (!(rate > 0)) continue;
    const tx = {
      id, createdAt: now, updatedAt: now, type: 'transfer', date: g.since, from: g.from, to: g.account,
      amount: g.amount, toAmount: g.received, currency: g.fromCurrency, rate, base: Math.round(g.amount * rate),
      note: `Exchange ${g.fromCurrency} → ${g.currency} (added by the app, estimated: check with the bank)`, by: 'app',
    };
    state.tx.push(tx);
    seen.add(id);
    added.push({ tx, gap: g });
  }
  if (added.length) state.meta = { ...(state.meta || {}), fxAuto: [...seen].slice(-20) };
  return added;
}

// Small helpers for the Log table (pure, tested in tests/logextras.test.js):
//  - transferPurpose: what a Move is for when you didn't write a note
//    ("To savings", "Cash withdrawal", "Exchange USD → MDL"…), shown greyed, never saved;
//  - moveFxInfo: implied rate and official/BNM spread for a cross-currency Move;
//  - bulkTotals: accurate sums for selected rows (with refunds, loans, and moves);
//  - weekTotals: what a week cost, against a usual week (the 8 weeks before).
import { addDays, dowIndex } from './dates.js';
import { B, knownRates, accountBalances } from './model.js';
import { countsAsSpending, countsAsIncome, signed } from './catshare.js';
import { pairRate, rateOnDay, convert } from './fx.js';

const isSavings = (a) => !!a && (a.savings || a.kind === 'savings');

export function transferPurpose(state, t) {
  if (t.type !== 'transfer') return '';
  const accs = state.settings.accounts || [];
  const from = accs.find((a) => a.id === t.from);
  const to = accs.find((a) => a.id === t.to);
  if (!from || !to) return 'Between accounts';
  const fc = from.currency || state.settings.currency;
  const tc = to.currency || state.settings.currency;
  if (fc !== tc) return `Exchange ${fc} → ${tc}`;
  if (isSavings(to) && !isSavings(from)) return 'To savings';
  if (isSavings(from) && !isSavings(to)) return 'From savings';
  if (to.kind === 'cash' && from.kind !== 'cash') return 'Cash withdrawal';
  if (from.kind === 'cash' && to.kind !== 'cash') return 'Cash deposit';
  if (to.kind === 'crypto') return 'To crypto';
  if (from.kind === 'crypto') return 'From crypto';
  if (from.kind === 'business' && to.kind !== 'business') return 'Pay yourself';
  return `${from.name} → ${to.name}`;
}

/**
 * Cross-currency Move summary: arrival amount, implied exchange rate, and spread vs
 * official/BNM rate on that date (or latest known rates). Returns null for same-currency
 * moves or when `toAmount` is missing.
 */
export function moveFxInfo(state, t) {
  if (!t || t.type !== 'transfer' || !(t.amount > 0) || !Number.isInteger(t.toAmount) || t.toAmount <= 0) return null;
  const accs = state?.settings?.accounts || [];
  const baseCur = state?.settings?.currency || 'MDL';
  const from = accs.find((a) => a.id === t.from);
  const to = accs.find((a) => a.id === t.to);
  const fromCur = from?.currency || t.currency || baseCur;
  const toCur = to?.currency || baseCur;
  if (!fromCur || !toCur || fromCur === toCur) return null;

  const implied = t.toAmount / t.amount; // toCur per 1 fromCur
  let refRate = null;
  if (t.date) {
    if (toCur === baseCur) refRate = rateOnDay(state, fromCur, t.date);
    else if (fromCur === baseCur) {
      const r = rateOnDay(state, toCur, t.date);
      refRate = r ? 1 / r : null;
    } else {
      const rf = rateOnDay(state, fromCur, t.date);
      const rt = rateOnDay(state, toCur, t.date);
      refRate = rf && rt ? rf / rt : null;
    }
  }
  if (!(refRate > 0)) refRate = pairRate(fromCur, toCur, knownRates(state));

  // Orient the displayed rate so it reads naturally (e.g. "1 USD = 17,73 MDL" even on MDL → USD).
  const invert = implied < 1;
  const unitFrom = invert ? toCur : fromCur;
  const unitTo = invert ? fromCur : toCur;
  const displayRate = invert ? 1 / implied : implied;
  const displayRef = refRate > 0 ? (invert ? 1 / refRate : refRate) : null;

  let refToAmount = null;
  let diffToAmount = null;
  let spreadPct = null;
  if (refRate > 0) {
    refToAmount = Math.round(t.amount * refRate);
    diffToAmount = t.toAmount - refToAmount;
    spreadPct = ((refRate - implied) / refRate) * 100;
  }
  const source = state?.rates?.sources?.mdl?.name ? 'BNM' : 'official';
  return {
    fromCur,
    toCur,
    amount: t.amount,
    toAmount: t.toAmount,
    implied,
    refRate: refRate > 0 ? refRate : null,
    refToAmount,
    diffToAmount,
    spreadPct,
    unitFrom,
    unitTo,
    displayRate,
    displayRef,
    source,
  };
}

/** Accurate totals for a selection of rows in the Log table. */
export function bulkTotals(list = []) {
  let out = 0;
  let inc = 0;
  let loanOut = 0;
  let loanIn = 0;
  let moves = 0;
  let moveTotal = 0;
  for (const t of list) {
    if (t.type === 'transfer') {
      moves++;
      moveTotal += B(t);
    } else if (t.loan) {
      if (t.type === 'income') loanIn += B(t);
      else loanOut += B(t);
    } else {
      if (countsAsSpending(t)) out += signed(t, B(t));
      if (countsAsIncome(t)) inc += B(t);
    }
  }
  return { count: list.length, out, inc, net: inc - out, loanOut, loanIn, moves, moveTotal };
}

/** Most-used notes across all record types, for the Log table's note autocomplete. */
export function tableNoteSuggestions(state, limit = 60) {
  const counts = new Map();
  for (const t of state?.tx || []) {
    const n = String(t?.note || '').trim();
    if (!n) continue;
    const entry = counts.get(n) || { n, c: 0, last: '' };
    entry.c++;
    if (t.date && t.date > entry.last) entry.last = t.date;
    counts.set(n, entry);
  }
  return [...counts.values()]
    .sort((a, b) => b.c - a.c || b.last.localeCompare(a.last))
    .slice(0, limit)
    .map((x) => x.n);
}

/** The Monday of a date's week. */
export const weekStart = (iso) => addDays(iso, -dowIndex(iso));

const spentOn = (list, from, to) => list.filter((t) => t.date >= from && t.date <= to && countsAsSpending(t) && t.type === 'expense').reduce((a, t) => a + signed(t, B(t)), 0);

/** {from, to, spent, usual, change} for the week holding `iso` (Monday–Sunday). */
export function weekTotals(state, iso) {
  const from = weekStart(iso);
  const to = addDays(from, 6);
  const spent = spentOn(state.tx || [], from, to);
  let total = 0;
  let weeks = 0;
  const first = (state.tx || []).reduce((m, t) => (t.date && (!m || t.date < m) ? t.date : m), null);
  for (let i = 1; i <= 8; i++) {
    const a = addDays(from, -7 * i);
    if (first && addDays(a, 6) < first) break;
    total += spentOn(state.tx || [], a, addDays(a, 6));
    weeks++;
  }
  const usual = weeks ? Math.round(total / weeks) : 0;
  return { from, to, spent, usual, change: usual > 0 ? (spent - usual) / usual : null };
}

/**
 * Running own-currency balance after each transaction affecting `accId`.
 * Matches `accountBalances(state)[accId]` exactly (including `start` and archived years).
 * Returns `{ currency, balances: Map<txId, number> }` or `null` if account not found.
 */
export function accountRunningBalances(state, accId) {
  if (!accId) return null;
  const acc = (state?.settings?.accounts || []).find((a) => a.id === accId);
  if (!acc) return null;
  const endBal = accountBalances(state)[accId] || 0;
  const deltaOf = (t) => {
    if (t.type === 'income' && t.account === accId) return t.amount || 0;
    if (t.type === 'expense' && t.account === accId) return -(t.amount || 0);
    if (t.type === 'transfer') {
      let d = 0;
      if (t.from === accId) d -= t.amount || 0;
      if (t.to === accId) d += Number.isInteger(t.toAmount) ? t.toAmount : (t.amount || 0);
      return d;
    }
    return 0;
  };
  const relevant = (state.tx || [])
    .filter((t) => (t.type === 'transfer' ? (t.from === accId || t.to === accId) : t.account === accId))
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))
      || ((a.createdAt || 0) - (b.createdAt || 0))
      || String(a.id || '').localeCompare(String(b.id || '')));
  const totalDelta = relevant.reduce((sum, t) => sum + deltaOf(t), 0);
  let cur = endBal - totalDelta;
  const balances = new Map();
  for (const t of relevant) {
    cur += deltaOf(t);
    balances.set(t.id, cur);
  }
  return { currency: acc.currency || state?.settings?.currency || 'MDL', balances };
}

/**
 * Aggregates cross-currency Moves in `list` by currency pair (`USD → MDL`, `EUR → MDL`, ...),
 * computing total exchanged, weighted average rate vs official/BNM rate, and total spread cost in base currency.
 */
export function fxExchangeSummary(state, list = []) {
  const baseCur = state?.settings?.currency || 'MDL';
  const rates = knownRates(state);
  const byPair = new Map();
  let count = 0;
  let totalSpreadBase = 0;
  let hasSpread = false;
  const source = state?.rates?.sources?.mdl?.name ? 'BNM' : 'official';

  for (const t of list) {
    const info = moveFxInfo(state, t);
    if (!info) continue;
    count++;
    const key = `${info.fromCur}→${info.toCur}`;
    let g = byPair.get(key);
    if (!g) {
      g = {
        key,
        fromCur: info.fromCur,
        toCur: info.toCur,
        unitFrom: info.unitFrom,
        unitTo: info.unitTo,
        count: 0,
        totalFrom: 0,
        totalTo: 0,
        refToSum: 0,
        refFromSum: 0,
        diffTo: 0,
        diffBase: 0,
        hasRef: false,
      };
      byPair.set(key, g);
    }
    g.count++;
    g.totalFrom += info.amount;
    g.totalTo += info.toAmount;
    if (info.refToAmount != null) {
      g.hasRef = true;
      g.refToSum += info.refToAmount;
      g.refFromSum += info.amount;
      g.diffTo += info.diffToAmount;
      const inBase = info.toCur === baseCur
        ? info.diffToAmount
        : convert(info.diffToAmount, info.toCur, baseCur, rates);
      if (inBase != null) {
        g.diffBase += inBase;
        totalSpreadBase += inBase;
        hasSpread = true;
      }
    }
  }

  const pairs = [...byPair.values()].map((g) => {
    const implied = g.totalFrom > 0 ? g.totalTo / g.totalFrom : 0;
    const invert = implied > 0 && implied < 1;
    const weightedRate = implied > 0 ? (invert ? 1 / implied : implied) : null;
    const refImplied = g.hasRef && g.refFromSum > 0 ? g.refToSum / g.refFromSum : null;
    const weightedRef = refImplied > 0 ? (invert ? 1 / refImplied : refImplied) : null;
    const spreadPct = g.hasRef && g.refToSum > 0 ? ((g.refToSum - g.totalTo) / g.refToSum) * 100 : null;
    return {
      ...g,
      unitFrom: invert ? g.toCur : g.fromCur,
      unitTo: invert ? g.fromCur : g.toCur,
      weightedRate,
      weightedRef,
      spreadPct,
    };
  }).sort((a, b) => b.count - a.count || b.totalTo - a.totalTo);

  return { count, pairs, totalSpreadBase: hasSpread ? totalSpreadBase : null, source };
}

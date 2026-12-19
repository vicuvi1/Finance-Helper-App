// Subscription finder & price history (pure, tested: tests/subs-radar.test.js):
// Detects both monthly AND annual repeating charges you never set up as
// recurring, tracks price creep / hikes over time, and computes price history
// for tracked subscriptions.
//   settings.subsCancelled = { key: 'YYYY-MM-DD' }  marked as cancelled
//   settings.subsHidden    = { key: true }          "not a subscription"

import { addDays, daysBetween } from './dates.js';

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// The payee from a note: words only (no dates, card numbers or amounts).
export function payeeKey(note) {
  const words = fold(note).replace(/#[\p{L}\p{N}_-]+/gu, ' ').replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1);
  return words.slice(0, 3).join(' ');
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

function buildPriceHistory(list, every = 'month') {
  const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const points = sorted.map((t) => ({ date: t.date, amount: t.amount }));
  if (!points.length) {
    return { count: 0, points: [], firstAmount: 0, latestAmount: 0, delta: 0, deltaPct: 0, hiked: false, yearlyExtra: 0 };
  }
  const firstAmount = points[0].amount;
  const latestAmount = points.at(-1).amount;
  const delta = latestAmount - firstAmount;
  const deltaPct = firstAmount > 0 ? delta / firstAmount : 0;
  const hiked = points.length >= 2 && delta > 0 && deltaPct >= 0.05;
  const mult = every === 'year' ? 1 : every === 'week' ? 52 : every === '3months' ? 4 : 12;
  return {
    count: points.length,
    points,
    firstAmount,
    latestAmount,
    delta,
    deltaPct,
    hiked,
    yearlyExtra: hiked ? Math.round(delta * mult) : 0,
  };
}

/**
 * Price history for an existing tracked subscription rule from logged payments.
 * Matches records linked by `recurring === rule.id` or matching payeeKey + currency.
 */
export function subscriptionPriceHistory(state, rule) {
  if (!state || !rule) return buildPriceHistory([], 'month');
  const pKey = payeeKey(rule.note);
  const matches = [];
  for (const t of state.tx || []) {
    if (!t || t.deleted || t.type !== 'expense' || t.loan || t.notSpending) continue;
    const byId = t.recurring && t.recurring === rule.id;
    const byPayee = pKey && t.currency === rule.currency && payeeKey(t.note) === pKey;
    if (byId || byPayee) matches.push(t);
  }
  return buildPriceHistory(matches, rule.every || 'month');
}

export function findSubscriptions(state, today, { minCount = 3, lookbackDays = 400, includeAnnual = true } = {}) {
  const fromMonthly = addDays(today, -lookbackDays);
  const fromScan = includeAnnual ? addDays(today, -Math.max(lookbackDays, 800)) : fromMonthly;
  const cancelled = state.settings.subsCancelled || {};
  const hidden = state.settings.subsHidden || {};
  const haveRec = new Set((state.recurring || []).filter((r) => r.type === 'expense').map((r) => `${payeeKey(r.note)}|${r.currency}`));
  const groups = new Map();
  for (const t of state.tx) {
    if (t.type !== 'expense' || t.loan || t.notSpending || t.recurring || t.date < fromScan || t.date > today) continue;
    const p = payeeKey(t.note);
    if (!p) continue;
    const key = `${p}|${t.currency}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const out = [];
  const baseOf = (t) => (Number.isInteger(t.base) ? t.base : t.amount);
  for (const [key, fullList] of groups) {
    if (haveRec.has(key) || hidden[key]) continue;
    fullList.sort((a, b) => (a.date < b.date ? -1 : 1));

    // 1) Try monthly detection inside `lookbackDays` (allow up to 35% drift so price hikes stay detected).
    const recent = fullList.filter((t) => t.date >= fromMonthly);
    let matched = null;
    if (recent.length >= minCount) {
      const mid = median(recent.map((t) => t.amount));
      const similar = recent.filter((t) => Math.abs(t.amount - mid) <= mid * 0.35);
      if (similar.length >= minCount) {
        const gaps = [];
        for (let i = 1; i < similar.length; i++) gaps.push(daysBetween(similar[i - 1].date, similar[i].date));
        const gap = median(gaps);
        if (gap >= 25 && gap <= 35 && !gaps.some((g) => g < 15)) {
          const last = similar.at(-1);
          const monthly = median(similar.map(baseOf));
          matched = { every: 'month', similar, amount: last.amount, monthly, yearly: monthly * 12, gap };
        }
      }
    }

    // 2) Try annual detection across up to 800 days (at least 2 payments, 340–395 days apart).
    if (!matched && includeAnnual && fullList.length >= 2) {
      const mid = median(fullList.map((t) => t.amount));
      const similar = fullList.filter((t) => Math.abs(t.amount - mid) <= mid * 0.35);
      if (similar.length >= 2) {
        const gaps = [];
        for (let i = 1; i < similar.length; i++) gaps.push(daysBetween(similar[i - 1].date, similar[i].date));
        const gap = median(gaps);
        if (gap >= 340 && gap <= 395 && !gaps.some((g) => g < 300)) {
          const last = similar.at(-1);
          const yearly = median(similar.map(baseOf));
          matched = { every: 'year', similar, amount: last.amount, monthly: Math.round(yearly / 12), yearly, gap };
        }
      }
    }

    if (!matched) continue;
    const { every, similar, amount, monthly, yearly, gap } = matched;
    const last = similar.at(-1);
    const cancelledOn = cancelled[key] || null;
    out.push({
      key,
      every,
      name: last.note,
      amount,
      currency: last.currency,
      monthly,
      yearly,
      count: similar.length,
      first: similar[0].date,
      last: last.date,
      next: addDays(last.date, gap),
      category: last.category,
      account: last.account,
      cancelled: !!(cancelledOn && last.date <= cancelledOn),
      cancelledOn: cancelledOn && last.date <= cancelledOn ? cancelledOn : null,
      priceHistory: buildPriceHistory(similar, every),
    });
  }
  return out.sort((a, b) => Number(a.cancelled) - Number(b.cancelled) || b.yearly - a.yearly);
}

// "Make recurring": a monthly or yearly item from what was found.
export function recurringFrom(sub, now = Date.now(), id = `rec-${now.toString(36)}`) {
  return { id, createdAt: now, updatedAt: now, type: 'expense', amount: sub.amount, currency: sub.currency, account: sub.account, category: sub.category, note: sub.name, every: sub.every === 'year' ? 'year' : 'month', start: sub.last, lastDone: sub.last, auto: false, paused: false };
}

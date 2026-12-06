// Currencies and conversion. Rates are kept as "units per 1 USD" (the shape
// free rate APIs use), so any two currencies convert through USD. Crypto
// prices are kept as USD per coin.

export const FIAT = [
  { code: 'MDL', name: 'Moldovan leu' },
  { code: 'USD', name: 'US dollar' },
  { code: 'EUR', name: 'Euro' },
  { code: 'RON', name: 'Romanian leu' },
  { code: 'GBP', name: 'British pound' },
  { code: 'UAH', name: 'Ukrainian hryvnia' },
  { code: 'CHF', name: 'Swiss franc' },
  { code: 'PLN', name: 'Polish złoty' },
  { code: 'TRY', name: 'Turkish lira' },
  { code: 'CAD', name: 'Canadian dollar' },
];
export const CRYPTO = ['BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'ADA', 'DOGE', 'TON', 'USDT', 'USDC'];
// Stablecoins track the dollar; no price lookup needed.
const STABLE = { USDT: 1, USDC: 1, FDUSD: 1, BUSD: 1 };

// Units of `code` per 1 USD, or null when unknown.
export function perUsd(rates, code) {
  if (code === 'USD') return 1;
  const v = rates?.usd?.[code];
  return v > 0 ? v : null;
}

// Converts integer cents between fiat currencies. Returns null without a rate.
export function convert(cents, from, to, rates) {
  if (from === to) return cents;
  const a = perUsd(rates, from);
  const b = perUsd(rates, to);
  if (!a || !b) return null;
  return Math.round((cents / a) * b);
}

// How many `to` units one `from` unit is worth (e.g. 1 USD = 17.62 MDL).
export function pairRate(from, to, rates) {
  if (from === to) return 1;
  const a = perUsd(rates, from);
  const b = perUsd(rates, to);
  return a && b ? b / a : null;
}

// The rate to the base currency for a new record in `cur`. Rates are kept as
// units per 1 USD (state.rates.usd), so EUR→MDL goes through USD: never look
// up state.rates[cur]. Today's rate when known (4 decimals), else the rate of
// your latest record in that currency (one that was really converted), else
// null. Never 1 for a foreign currency just because no rate is known.
export function rateToBase(state, cur) {
  const base = state?.settings?.currency || 'MDL';
  if (!cur || cur === base) return 1;
  const live = pairRate(cur, base, state?.rates);
  if (live) return Math.round(live * 10000) / 10000;
  let best = null;
  for (const t of state?.tx || []) {
    if (!t || t.currency !== cur || !(t.rate > 0) || (t.rate === 1 && t.base === t.amount)) continue;
    if (!best || String(t.date) > String(best.date) || (t.date === best.date && (t.createdAt || 0) > (best.createdAt || 0))) best = t;
  }
  return best ? best.rate : null;
}

// The rate of a given day from the saved history: that day, else the nearest
// earlier day that has the currency, else the nearest later one, else today's.
// (A weekend or a day the app wasn't opened takes Friday's rate, not today's.)
export function rateOnDay(state, cur, date) {
  const base = state?.settings?.currency || 'MDL';
  if (!cur || cur === base) return 1;
  const hist = state?.rates?.history || {};
  const at = (d) => (hist[d] ? pairRate(cur, base, { usd: hist[d] }) : null);
  const exact = at(date);
  if (exact) return exact;
  const days = Object.keys(hist).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (let i = days.length - 1; i >= 0; i--) if (days[i] < date) { const r = at(days[i]); if (r) return r; }
  for (const d of days) if (d > date) { const r = at(d); if (r) return r; }
  return pairRate(cur, base, state?.rates);
}

// USD price of one coin.
export function coinUsd(rates, asset) {
  if (STABLE[asset]) return STABLE[asset];
  const p = rates?.crypto?.[asset];
  return p > 0 ? p : null;
}

// Value of a coin amount in any fiat currency, as integer cents.
export function coinValue(qty, asset, to, rates) {
  const usd = coinUsd(rates, asset);
  if (usd == null || !Number.isFinite(qty)) return null;
  return convert(Math.round(qty * usd * 100), 'USD', to, rates);
}

// Human rate, enough digits to be useful: 17.6234 → "17.62", 0.0567 → "0.0567".
export function formatRate(r) {
  if (r == null) return '–';
  let t;
  if (r >= 100) t = r.toFixed(2);
  else if (r >= 1) t = r.toFixed(r >= 10 ? 2 : 4).replace(/0+$/, '').replace(/\.$/, '');
  else t = String(Number(r.toPrecision(4)));
  return t.replace('.', ','); // decimal comma, as amounts are written in Moldova
}

export function formatQty(q) {
  if (!Number.isFinite(q)) return '–';
  const abs = Math.abs(q);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 4 : 8;
  return q.toFixed(digits).replace(/\.?0+$/, '').replace('.', ',');
}

const isCoin = (code) => CRYPTO.includes(code) || code in STABLE;

// Converts a plain number (e.g. 100, 0.25) between any fiat currency or coin.
// Used by the converter; money stored in records stays in integer cents.
export function convertAny(value, from, to, rates) {
  if (!Number.isFinite(value)) return null;
  if (from === to) return value;
  const toUsd = isCoin(from) ? coinUsd(rates, from) : (perUsd(rates, from) ? 1 / perUsd(rates, from) : null);
  if (toUsd == null) return null;
  const usd = value * toUsd;
  if (isCoin(to)) {
    const p = coinUsd(rates, to);
    return p ? usd / p : null;
  }
  const r = perUsd(rates, to);
  return r ? usd * r : null;
}

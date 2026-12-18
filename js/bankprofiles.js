// Built-in bank statement profiles for Moldova & popular EU/freelance banks
// (pure, tested: tests/phase7-capture.test.js).
// Recognizes standard CSV/Excel header exports from maib, Moldindconbank (MICB),
// Victoriabank, OTP Bank, Revolut, Wise and Payoneer automatically.

const norm = (s) => String(s ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');

export const BANK_PROFILES = [
  {
    id: 'maib',
    name: 'maib',
    currency: 'MDL',
    flip: false,
    match: (h) => h.some((c) => /data tranzact|data operat|дата операц/.test(c))
      && h.some((c) => /descriere|detalii|назначен|comerciant/.test(c))
      && (h.some((c) => /suma|сумма/.test(c)) || (h.some((c) => /debit|дебет/.test(c)) && h.some((c) => /credit|кредит/.test(c))))
      && h.some((c) => /maib|nr\.? card|card|sold|valuta|валюта/.test(c)),
    cols: {
      date: [/data tranzact|data operat|дата операц|^data$|^дата$/],
      debit: [/debit|дебет|iesiri|списан/],
      credit: [/credit|кредит|intrari|зачисл/],
      amount: [/^suma$|suma tranzact|suma operat|^сумма$/],
      currency: [/^valuta$|^валюта$|^moneda$/],
      desc: [/descriere|detalii|comerciant|назначен|описан/],
      balance: [/sold|остаток|баланс/],
    },
  },
  {
    id: 'micb',
    name: 'Moldindconbank (MICB)',
    currency: 'MDL',
    flip: false,
    match: (h) => h.some((c) => /data inregistr|data contabil|data efectuar|дата проведен/.test(c))
      && h.some((c) => /destinatia|explicat|beneficiar|контрагент|описан/.test(c)),
    cols: {
      date: [/data efectuar|data operat|data inregistr|data contabil|дата проведен|^data$/],
      debit: [/debit|дебет|retrager/],
      credit: [/credit|кредит|incas/],
      amount: [/suma|сумма/],
      currency: [/valuta|валюта/],
      desc: [/destinatia|explicat|beneficiar|контрагент|описан|detalii/],
      balance: [/sold|остаток|баланс/],
    },
  },
  {
    id: 'victoriabank',
    name: 'Victoriabank',
    currency: 'MDL',
    flip: false,
    match: (h) => h.some((c) => /transaction date|data tranzact/.test(c))
      && h.some((c) => /merchant|comerciant|description|descriere/.test(c))
      && h.some((c) => /billing amount|suma in valuta|card number|nr\.? card/.test(c)),
    cols: {
      date: [/transaction date|data tranzact|posting date/],
      amount: [/billing amount|suma in valuta|^amount$|^suma$/],
      currency: [/billing currency|currency|valuta/],
      desc: [/merchant|comerciant|description|descriere/],
      balance: [/balance|sold/],
    },
  },
  {
    id: 'revolut',
    name: 'Revolut',
    currency: 'EUR',
    flip: false,
    match: (h) => h.includes('type') && h.includes('product') && h.some((c) => c === 'started date' || c === 'completed date') && h.includes('amount') && h.includes('currency'),
    cols: {
      date: [/^completed date$/, /^started date$/],
      amount: [/^amount$/],
      currency: [/^currency$/],
      desc: [/^description$/],
      balance: [/^balance$/],
    },
  },
  {
    id: 'wise',
    name: 'Wise',
    currency: 'EUR',
    flip: false,
    match: (h) => h.includes('transferwise id') || (h.includes('date') && h.includes('amount') && h.includes('running balance') && h.some((c) => /payer|payee|merchant|description/.test(c))),
    cols: {
      date: [/^date$/],
      amount: [/^amount$/],
      currency: [/^currency$/],
      desc: [/^merchant$/, /^description$/, /^payee name$/, /^payer name$/],
      balance: [/^running balance$/],
    },
  },
  {
    id: 'payoneer',
    name: 'Payoneer',
    currency: 'USD',
    flip: false,
    match: (h) => h.some((c) => /transaction date|date/.test(c)) && h.some((c) => /debit amount|credit amount|amount/.test(c)) && h.some((c) => /status|transaction id/.test(c)) && h.some((c) => /description/.test(c)),
    cols: {
      date: [/^transaction date$/, /^date$/],
      debit: [/^debit amount$/, /^debit$/],
      credit: [/^credit amount$/, /^credit$/],
      amount: [/^amount$/],
      currency: [/^currency$/],
      desc: [/^description$/],
      balance: [/^running balance$/, /^balance$/],
    },
  },
];

function mapWithProfile(headers, profile) {
  const map = {};
  const used = new Set();
  for (const [field, patterns] of Object.entries(profile.cols)) {
    for (const re of patterns) {
      const idx = headers.findIndex((h, i) => h && !used.has(i) && re.test(h));
      if (idx >= 0) {
        map[field] = idx;
        used.add(idx);
        break;
      }
    }
  }
  if (map.date == null || (map.amount == null && map.debit == null && map.credit == null)) return null;
  return map;
}

/**
 * Scans the first 40 rows of a statement for a known Moldova / EU bank profile.
 * Returns { id, name, currency, headerRow, map, flip } or null.
 */
export function detectBankProfile(rows = []) {
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const h = (rows[r] || []).map(norm);
    if (h.filter(Boolean).length < 3) continue;
    for (const p of BANK_PROFILES) {
      if (!p.match(h)) continue;
      const map = mapWithProfile(h, p);
      if (map) return { id: p.id, name: p.name, currency: p.currency, headerRow: r, map, flip: !!p.flip };
    }
  }
  return null;
}

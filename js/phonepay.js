// Payments recorded by themselves from your phone. Your phone sends each
// payment to your server (api/capture.mjs):
//  - iPhone: a Shortcuts automation that runs when you pay with Apple Pay
//    (Wallet → "When I tap…") sends {amount, merchant, card};
//  - Android: MacroDroid (or Tasker) forwards your bank's notification or SMS
//    text: "Plata 120,50 MDL la LINELLA, card *4821. Sold: 3 400 MDL".
// This file reads either one into a record. Pure and tested (tests/phonepay.test.js).

import { parseQuick } from './quickadd.js';
import { canonicalFor } from './shopnames.js';
import { activeAccounts, knownRates } from './model.js';
import { samePayment, dupeContext } from './dupes.js';
import { daysBetween } from './dates.js';
import { pairRate, rateToBase } from './fx.js';

const CURS = { MDL: 'MDL', LEI: 'MDL', LEU: 'MDL', L: 'MDL', USD: 'USD', $: 'USD', EUR: 'EUR', '€': 'EUR', RON: 'RON', RUB: 'RUB', UAH: 'UAH', GBP: 'GBP', '£': 'GBP', 'ЛЕЙ': 'MDL', 'ЛЕЕВ': 'MDL', 'ЛЕЯ': 'MDL', 'РУБ': 'RUB', '₽': 'RUB' };
const CUR = '(MDL|LEI|LEU|USD|EUR|RON|RUB|UAH|GBP|ЛЕЙ|ЛЕЕВ|ЛЕЯ|РУБ|\\$|€|£|₽)';
// A number: "120", "120,50", or thousands in groups of exactly three ("1 234,56", "1,234.56", "1.200").
// Never glued to what stands before it: card digits ("*4821 120,50" is 120,50, not 4 821 120,50) or a
// time or date ("14:05 120,50" is 120,50, not 5 120,50).
const NUM = "((?<![\\d*•#]|\\d[:.,/])(?:\\d{1,3}(?:[ \\u00a0\\u202f.,']\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)(?!\\d))";

/** "1 234,56" / "1,234.56" / "120.5" / "120" → bani (or null). */
export function parseAmount(text) {
  let s = String(text ?? '').replace(/[\s  ']/g, '');
  const m = s.match(/\d[\d.,]*/);
  if (!m) return null;
  s = m[0].replace(/[.,]$/, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let dec = -1;
  if (lastDot >= 0 && lastComma >= 0) dec = Math.max(lastDot, lastComma);
  else if (lastComma >= 0 || lastDot >= 0) {
    const at = Math.max(lastComma, lastDot);
    const sep = s[at];
    const after = s.length - at - 1;
    // One separator with 1–2 digits after it is the decimal point; with 3 it's thousands ("1.200", "1,200").
    if ((after === 1 || after === 2) && s.split(sep).length === 2) dec = at;
  }
  const whole = (dec >= 0 ? s.slice(0, dec) : s).replace(/[.,]/g, '');
  const frac = dec >= 0 ? s.slice(dec + 1).padEnd(2, '0').slice(0, 2) : '00';
  const v = Number(whole) * 100 + Number(frac);
  return Number.isFinite(v) && v > 0 ? v : null;
}

const SKIP = /refuz|respins|declin|insuficien|fonduri insuf|отказ|отклон|недостаточно|\bcod\b|codul|\bcode\b|parol|password|\bOTP\b|3-?D ?Secure|verificare/i;
const INCOME = /alimentar|suplini|depunere|\bdeposit(ed)?\b|внесен|primit|încasa|incasa|credit(ed|are)|received|top.?up|зачисл|поступ|пополн|rambursa|refund|возврат|anulare|reversal/i;
const BALANCE = /(sold|balance|disponibil|остаток|баланс|доступно)\W{0,3}$/i;

// ---------- What kind of message is it? (read without diacritics: "plată" = "plata") ----------
const plain = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = (list) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${list})(?![\\p{L}\\p{N}_])`, 'iu');
// Something that has happened, said right before the amount ("Achitare 45 MDL", "Ati primit 300 MDL").
const DONE = new RegExp('(?<![\\p{L}])(?:plata|platit|achitare|achitat|achitata|cumparare|cumparat|debitare|debitat|tranzactie|transfer|transferat|retragere|retras|comision|primit|incasat|alimentare|suplinire|rambursare|paid|purchase|spent|payment|charged|sent|received|credited|refund|оплата|оплачено|покупка|списание|списано|перевод|снятие|получено|зачислено|пополнение)(?![\\p{L}])[^\\d\\n]{0,25}\\d', 'iu');
const ADVERT = words('oferta|oferte|ofera|promo|promotie|promotii|cashback|reducere|reduceri|discount|castiga|castigi|castig|bonus|gratuit|voucher|tombola|loterie|pana la|up to|win|special offer|скидка|скидки|скидку|акция|акции|кэшбэк|бонус|бонусы|выиграй|подарок');
// Money still to be paid: a reminder, never a payment.
const TO_PAY = /trebuie (sa )?(achit|plat)|de achitat|spre plata|suma minima|(va|vor) fi (debitat|retras|achitat|incasat)|will be (charged|debited|taken)|upcoming payment|payment (is )?due|nu uita|reminder|к оплате|будет списан|оплатите/i;
const BILL = words('scadent|scadenta|scadenta la|factura noua|factura emisa|due|срок оплаты');
const OWN = /(intre|din|in) (propriile )?contur\p{L}* (proprii|tale|dvs|dumneavoastra|mele)|intre (cardurile|conturile|carduri|conturi)|transfer propriu|between (your |my |own )*(accounts|cards|pockets)|между (своими|собственными|вашими|моими)( \p{L}+)?|между (счетами|картами)/iu;
const CASH_OUT = words('retragere|retras|retragerea|withdrawal|withdrew|eliberare numerar|снятие|выдача наличных');
const ATM = words('atm|bancomat|банкомат');
const FEE = words('comision|comisionul|comisioane|fee|комиссия');

/** The amount and currency in a bank message, skipping the balance ("Sold: 3 400 MDL"). */
function findAmount(text) {
  const re = new RegExp(`${CUR}\\s*${NUM}|${NUM}\\s*${CUR}`, 'gi');
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 16), m.index);
    if (BALANCE.test(before)) continue;
    const cur = (m[1] || m[4] || '').toUpperCase();
    const amount = parseAmount(m[2] || m[3]);
    if (amount) return { amount, currency: CURS[cur] || CURS[cur.replace(/\W/g, '')] || 'MDL', at: m.index, end: m.index + m[0].length };
  }
  return null;
}

const W = '(?<![\\p{L}\\p{N}_])';
const E = '(?![\\p{L}\\p{N}_])';

// Words that can stand right after the amount but aren't a shop ("85 MDL efectuat cu succes").
const NOT_SHOP = words('card|cardul|sold|soldul|disponibil|balance|data|ora|efectuat|efectuata|efectuat[ăa]|cu|succes|reusit|reusita|tranzactie|tranzactia|numerar|cash|with|paid|on|at|from|din|de|pe|cont|contul|a|au|fost|via|prin|was|is|has|your|approved|aprobat|aprobata|comision|fee|ref|rrn|id|terminal|creditat|creditata|credited|credit|debit|debitat|debitata|primit|received|alimentare|depunere|suplinire|trebuie|azi|today|multumim|va|thank|card[a-z]*|карта|карты|карте|карту|с|на|со|остаток|баланс|доступно|успешно|зачислено|поступление|пополнение|списано|оплачено');
// Titles and first words that name the bank or the kind of message, not a shop.
const NOT_TITLE = /^(maib|moldova|victoriabank|vb|micb|moldindconbank|mobias|otp|exim|fincombank|energbank|comertbank|procredit|revolut|wise|payoneer|paypal|google|apple|wallet|portofel|sms|mesaj|message|notific|plat[aă]|payment|tran[sz]|card|cont|cump|achit|debit|credit|alim|retrag|suma|amount|новое|сообщение|покупка|оплата|списание|перевод|карта|банк|bank|\+?\d)/iu;
const shopLike = (s) => /\p{L}.*\p{L}/u.test(s) && s.split(/\s+/).length <= 6;

/**
 * The shop when no "la/at" says so: right after the amount ("85 MDL, KAUFLAND, card…",
 * "45 MDL STARBUCKS 12:44"), else the title the amount follows ("Linella. MDL 120,50 with Visa").
 */
function shopAround(text, f) {
  if (!f) return '';
  const gap = text.slice(f.end).match(/^[\s,;:.|·\-–—]*/)[0];
  let after = text.slice(f.end + gap.length).replace(/^(?:catre|către|to|pentru|for|spre|в)\s+/iu, '')
    .split(/[,;|\n*•]|\.\s|\s[-–—·]\s|\s\d{1,2}[:.]\d{2}(?!\d)|\s\d{1,2}[./]\d{1,2}(?!\d)/)[0];
  const cut = after.match(new RegExp(`\\s(?:card|cardul|sold|balance|disponibil|data|on|pe|din|cu|with|from|карта|карты|карте|остаток|баланс|доступно)${E}`, 'iu'));
  if (cut) after = after.slice(0, cut.index);
  after = after.replace(/[."'«»]+$/g, '').trim();
  const first = plain(after.split(/\s+/)[0] || '');
  // After a full stop a new sentence starts: only a name in capitals is a shop there.
  const sentence = /\.\s/.test(gap) && after !== after.toUpperCase();
  if (after && !sentence && shopLike(after) && !(NOT_SHOP.test(first) && first.length === (first.match(NOT_SHOP)?.[0].length || 0))) return after.slice(0, 60);
  const before = text.slice(0, f.at).match(/(?:^|\.\s|\n)([^\n]{2,60}?)(?:\.\s|\n)\s*$/);
  const title = before ? before[1].split(/\.\s/).pop().trim() : '';
  return title && shopLike(title) && !NOT_TITLE.test(title) ? title : '';
}

function findMerchant(text) {
  // \b only knows Latin letters, so "в Linella" needs Unicode-aware word edges (W).
  const m = text.match(new RegExp(`(?:${W}(?:la|at|в|catre|către)${E}|merchant|comerciant|beneficiar|magazin|магазин|продавец)\\s*[:\\-]?\\s*([^\\n,;|]+?)(?=\\s*(?:[,;|\\n]|\\.\\s|\\s(?:sold|balance|disponibil|data|on|pe|card|остаток|баланс|доступно|карта|карты|карте|карту)${E}|$))`, 'iu'));
  return m ? m[1].replace(/[.*"'«»]+$/g, '').trim().slice(0, 60) : '';
}

const tidy = (name) => {
  const s = String(name || '').replace(/\s+/g, ' ').trim();
  // "LINELLA SRL" → "Linella"; keep names with lower case as they are.
  const noForm = s.replace(/\b(S\.?R\.?L\.?|S\.?A\.?|I\.?I\.?|LLC|LTD|INC|ÎI)\b\.?/gi, '').replace(/\s+/g, ' ').trim() || s;
  return noForm === noForm.toUpperCase() ? noForm.toLowerCase().replace(/(^|[\s\-/&])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : noForm;
};

/**
 * What the phone sent → {kind, amount, currency, merchant, last4, card, why}. Kinds: 'expense', 'income',
 * 'withdraw' (cash from an ATM: your money moved to Cash, not spent), 'own' (a move between your own
 * accounts; `cards` has the digits it names) and 'skip' (a code, declined, an advert, a bill still to pay).
 * input: {text} (a notification or SMS) and/or {amount, merchant, card, currency} (iPhone Shortcuts).
 */
export function readPayment(input = {}) {
  const text = String(input.text || '').trim();
  const out = { kind: 'expense', amount: null, currency: null, merchant: '', last4: '', card: String(input.card || '').trim().slice(0, 60), why: '' };
  if (text && SKIP.test(text)) return { ...out, kind: 'skip', why: 'Not a payment (a code, or a payment that was declined).' };
  const CARD = /(?:\*+|x{2,}|•+|·{2,}|\.{3,}|card\s*(?:nr\.?|no\.?)?\s*|карт\S*\s*)\s*(\d{4})(?!\d)/gi;
  const cards = [...new Set([...`${text} ${out.card}`.matchAll(CARD)].map((m) => m[1]))];
  out.last4 = cards[0] || out.card.match(/(\d{4})\s*$/)?.[1] || '';
  if (input.amount != null && input.amount !== '') {
    const a = String(input.amount);
    out.amount = parseAmount(a);
    const c = a.match(new RegExp(CUR, 'i'))?.[1]?.toUpperCase() || String(input.currency || '').toUpperCase();
    out.currency = CURS[c] || null;
    out.merchant = tidy(input.merchant || '');
  }
  if (text) {
    const f = findAmount(text);
    if (!out.amount && f) { out.amount = f.amount; out.currency = f.currency; }
    const said = findMerchant(text);
    const shop = said || shopAround(text, f);
    // The bank's own words, without the shop's name ("la ALIMENTARA" is a grocery, "la PROMO SHOP" is no advert).
    const own = shop ? text.replace(shop, ' ') : text;
    const p = plain(own);
    // A card number or the balance left are only in messages about money that moved.
    const real = cards.length > 0 || /(sold|disponibil|balance|остаток|баланс|доступно)\P{L}{0,3}\d/iu.test(p) || DONE.test(p);
    if (TO_PAY.test(p) || (BILL.test(p) && !real)) return { ...out, kind: 'skip', why: 'A bill to pay, not a payment yet.' };
    if (ADVERT.test(plain(text)) && !real) return { ...out, kind: 'skip', why: 'Looks like an advert, not a payment.' };
    if (!out.merchant) out.merchant = tidy(shop);
    if (INCOME.test(own)) out.kind = 'income';
    // The bank's fee for a withdrawal is a cost; "la ATM CAFE" is a shop, "500 MDL ATM MAIB" is cash.
    const fee = !!f && FEE.test(plain(text.slice(0, f.at)));
    if (OWN.test(plain(text))) { out.kind = 'own'; out.cards = cards; out.merchant = ''; }
    else if (fee && out.kind === 'expense') { if (!said) out.merchant = 'Bank fee'; }
    else if (out.kind === 'expense' && (CASH_OUT.test(plain(text)) || ATM.test(p) || (!said && ATM.test(plain(shop))))) { out.kind = 'withdraw'; out.merchant = ''; }
  }
  if (!out.amount) return { ...out, kind: 'skip', why: 'No amount found.' };
  return out;
}

/** The account for a card: by its last 4 digits, else by the card's name ("maib Visa"). */
export function accountFor(state, p) {
  const accs = activeAccounts(state);
  if (p.last4) {
    const a = accs.find((x) => String(x.last4 || '') === p.last4);
    if (a) return a.id;
  }
  const name = String(p.card || '').toLowerCase();
  if (name) {
    const a = accs.find((x) => x.name && (name.includes(x.name.toLowerCase()) || x.name.toLowerCase().includes(name)));
    if (a) return a.id;
  }
  return state.settings?.capture?.account || null;
}

/** A record of the last 3 days the new one looks like (js/dupes.js samePayment), or null. */
export function twinOf(state, tx, days = 3) {
  const opts = dupeContext(state);
  let best = null;
  for (const t of state.tx || []) {
    if (!t.date || t.id === tx.id || Math.abs(daysBetween(t.date, tx.date)) > days) continue;
    if (!samePayment(tx, t, opts)) continue;
    if (!best || (t.createdAt || 0) > (best.createdAt || 0)) best = t;
  }
  return best;
}

const hash = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

/** One id per payment: the same payment sent twice within the same 2 minutes is one record. */
export const captureId = (p, now) => `ph-${hash(`${p.kind}|${p.amount}|${p.currency}|${(p.merchant || '').toLowerCase()}|${Math.floor(now / 120000)}`)}`;

/** One shop written two ways ("Linella" in the wallet, "LINELLA 23 CHISINAU" in the SMS). */
const sameShop = (a, b) => a.startsWith(b) || b.startsWith(a);

const isCash = (a) => a.kind === 'cash' && !a.savings;
const cashFor = (state, cur) => activeAccounts(state).find((a) => isCash(a) && (a.currency || state.settings.currency) === cur) || null;

/**
 * Cash from an ATM, or a move between two of your accounts → {tx} (without id and times), {why}, or
 * {skip, why}. {} = no Cash account in that currency: the caller records it as spending, as before.
 */
function moveRecord(state, p, picked) {
  const base = state.settings.currency || 'MDL';
  const cur = p.currency || base;
  const accs = activeAccounts(state);
  let from = null;
  let to = null;
  if (p.kind === 'own') {
    [from, to] = (p.cards || []).map((d) => accs.find((a) => String(a.last4 || '') === d)).filter(Boolean);
    if (!from || !to || from === to) return { skip: true, why: 'A move between your own accounts: not spending. Add it as a Move if you want it here.' };
  } else {
    to = cashFor(state, cur);
    if (!to) return {};
    from = accs.find((a) => a.id === picked.account && a.id !== to.id) || accs.find((a) => a.id === accountFor(state, p) && a.id !== to.id)
      || accs.find((a) => a.kind === 'card' && !a.savings && (a.currency || base) === cur) || accs.find((a) => a.kind === 'card' && !a.savings);
    if (!from) return {};
  }
  const fromCur = from.currency || base;
  const toCur = to.currency || base;
  const left = fromCur === cur ? 1 : pairRate(cur, fromCur, knownRates(state));
  const came = toCur === cur ? 1 : pairRate(cur, toCur, knownRates(state));
  const rate = rateToBase(state, fromCur);
  if (!(left > 0) || !(came > 0) || !(rate > 0)) return { why: `No exchange rate for ${cur} yet (Accounts → Rates).` };
  const amount = Math.round(p.amount * left);
  return { tx: { type: 'transfer', amount, currency: fromCur, rate, base: Math.round(amount * rate), from: from.id, to: to.id,
    ...(toCur !== fromCur ? { toAmount: Math.round(p.amount * came) } : {}),
    note: String(picked.note || '').trim().slice(0, 80) || (p.kind === 'own' ? 'Between my accounts' : 'Cash withdrawal') } };
}

/**
 * A payment → {ok, tx} | {ok:false, skip?, why}. `now` and `today` (YYYY-MM-DD in Moldova).
 * `dayOf(ms)` gives the calendar day of a time: with it the record gets the day the payment was made
 * (`input.at`), not the day the server got it (a queued payment, or one sent just after midnight).
 * The same amount already recorded in the last 10 minutes (by the phone, the bot or you) is skipped:
 * the bank's SMS and its app notification often come for one payment. Two phone payments at
 * different shops are two payments.
 */
export function paymentRecord(state, input, { now = Date.now(), today, dayOf }) {
  const p = readPayment(input);
  if (p.kind === 'skip') return { ok: false, skip: true, why: p.why, p };
  // Asked first on the phone: what you confirmed or changed (amount, note, category, card).
  const confirmed = input.confirm === true;
  if (confirmed && Number(input.amount_set) > 0) p.amount = Math.round(Number(input.amount_set));
  const at = Number(input.at) > 0 ? Number(input.at) : now; // when the bank's notification came
  const id = captureId(p, at);
  if ((state.tx || []).some((t) => t.id === id) || state.deleted?.[id]) return { ok: false, skip: true, why: 'Already recorded.', p };
  // The very same bank message again within two days (the phone sent it again after a timeout, or
  // from its queue): a bank's text carries its own time or balance, so the same words are the same payment.
  const msg = typeof input.text === 'string' && input.text.trim().length >= 20 ? hash(input.text.trim().replace(/\s+/g, ' ')) : '';
  if (msg && !confirmed && (state.tx || []).some((t) => t.msg === msg && Math.abs((t.createdAt || 0) - now) < 2 * 86400000)) return { ok: false, skip: true, why: 'Already recorded.', p };
  // The payment's own day; a time that can't be right (ahead of now, or over 60 days old) is ignored.
  const day = dayOf && at !== now && at <= now + 10 * 60000 && at > now - 60 * 86400000 ? dayOf(at) : today;
  const shop = (p.merchant || '').toLowerCase();
  // "A moment ago" is about when the payments were MADE (paidAt), not when they were saved: two
  // bus fares paid hours apart and confirmed one after the other are two payments.
  const near = (t) => Math.abs((t.paidAt || t.createdAt || 0) - at) < 10 * 60000;
  const type = p.kind === 'withdraw' || p.kind === 'own' ? 'transfer' : p.kind;
  const recent = (state.tx || []).find((t) => t.type === type && (t.date === day || t.date === today) && near(t) && (t.amount === p.amount || t.original?.amount === p.amount)
    && !(shop && t.source === 'phone' && t.shop && !sameShop(t.shop, shop)));
  // One you confirmed yourself is never dropped: it is kept and To check asks "logged twice?".
  if (recent && !confirmed) return { ok: false, skip: true, why: 'Already recorded a moment ago.', p, existing: recent.id };
  if (type === 'transfer') {
    const m = moveRecord(state, p, confirmed ? input : {});
    if (m.skip) return { ok: false, skip: true, why: m.why, p };
    if (m.why) return { ok: false, why: m.why, p };
    if (m.tx) {
      const tx = { id, createdAt: now, updatedAt: now, ...m.tx, date: day, source: 'phone', ...(msg ? { msg } : {}), ...(at !== now ? { paidAt: at } : {}), ...(confirmed ? { confirmedAt: now } : { review: true }) };
      // The same move typed by hand, today or the day before: kept, and To check asks.
      const twin = (state.tx || []).find((t) => t.type === 'transfer' && !t.notDupe && t.date && t.source !== 'phone' && t.from === tx.from && t.to === tx.to && t.amount === tx.amount && Math.abs(daysBetween(t.date, day)) <= 1);
      if (twin) tx.maybeDupe = twin.id;
      return { ok: true, p, tx };
    }
  }
  const what = confirmed && String(input.note || '').trim() ? String(input.note).trim().slice(0, 80) : p.merchant ? canonicalFor(state, p.merchant) : p.kind === 'income' ? 'Money in' : p.kind === 'withdraw' ? 'Cash withdrawal' : 'Card payment';
  // Only the amount and currency are read as typed text; the shop's name goes in as the note, as it is
  // ("Linella 23" is not a second amount, "Mon Cafe" is not last Monday, "Card payment" is not the account "Card").
  const text = `${p.kind === 'income' ? '+' : ''}${(p.amount / 100).toFixed(2)} ${p.currency || ''}`.trim();
  const accountId = confirmed && activeAccounts(state).some((a) => a.id === input.account) ? input.account : accountFor(state, p);
  const catOk = confirmed && (state.settings.categories || []).some((c) => c.id === input.category);
  const r = parseQuick(state, text, { today: day, accountId, note: what, ...(catOk ? { catOverride: input.category } : {}) });
  if (!r.ok) return { ok: false, why: r.missing || 'Could not read it.', p };
  // Confirmed on the phone: no "to check" needed.
  const tx = { id, createdAt: now, updatedAt: now, ...r.tx, note: what, source: 'phone', ...(msg ? { msg } : {}), ...(at !== now ? { paidAt: at } : {}), ...(shop ? { shop } : {}), ...(confirmed ? { confirmedAt: now } : { review: true }) };
  // Already logged by you or the bank in the last 3 days (the one duplicate rule, js/dupes.js)?
  // Kept, never dropped: flagged so To check asks "logged twice?".
  const twin = twinOf(state, tx) || (recent && confirmed ? recent : null);
  if (twin) tx.maybeDupe = twin.id;
  return { ok: true, p, tx };
}

/** What the phone offers to pick for a record: your 8 most used categories (its own first) and your accounts. */
export function choicesFor(state, t) {
  const used = {};
  for (const x of state.tx || []) if (x.type === t.type) used[x.category] = (used[x.category] || 0) + 1;
  return {
    categories: (state.settings.categories || []).filter((c) => !c.archived && (c.type || 'expense') === t.type)
      .sort((a, b) => (b.id === t.category) - (a.id === t.category) || (used[b.id] || 0) - (used[a.id] || 0)).slice(0, 8)
      .map((c) => ({ id: c.id, name: c.name, emoji: c.emoji || '' })),
    accounts: activeAccounts(state).filter((a) => a.kind !== 'crypto').map((a) => ({ id: a.id, name: a.name, currency: a.currency || state.settings.currency })),
  };
}

/**
 * What a payment would be saved as, without saving it (the phone asks you first): the record,
 * your 8 most used categories of that kind and your cards, for the "Change" window.
 */
export function paymentPreview(state, input, { now = Date.now(), today, dayOf }) {
  const r = paymentRecord(state, input, { now, today, dayOf });
  if (!r.ok) return r;
  const t = r.tx;
  if (t.type === 'transfer') {
    const accounts = activeAccounts(state).filter((a) => a.kind !== 'crypto' && a.id !== t.to).map((a) => ({ id: a.id, name: a.name, currency: a.currency || state.settings.currency }));
    const name = (id) => activeAccounts(state).find((a) => a.id === id)?.name || '';
    return { ok: true, tx: t, amount: r.p.amount, currency: r.p.currency || state.settings.currency, note: t.note, category: '', categoryName: `Move to ${name(t.to)}`, account: t.from, accountName: name(t.from), kind: 'transfer', categories: [], accounts };
  }
  const { categories: cats, accounts: accs } = choicesFor(state, t);
  const cat = (state.settings.categories || []).find((c) => c.id === t.category);
  const acc = accs.find((a) => a.id === t.account);
  return { ok: true, tx: t, amount: r.p.amount, currency: r.p.currency || state.settings.currency, note: t.note, category: t.category, categoryName: cat?.name || 'Other', account: t.account, accountName: acc?.name || '', kind: t.type, categories: cats, accounts: accs };
}

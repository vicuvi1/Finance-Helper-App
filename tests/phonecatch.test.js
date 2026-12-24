// Part 1 of the phone work: every real payment is caught, and only real payments.
// Made-up messages, shops and cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPayment, paymentRecord, paymentPreview } from '../js/phonepay.js';
import { defaultState, normalizeState, accountBalances } from '../js/model.js';
import { loggedText } from '../js/telegram.js';
import { monthSummary } from '../js/model.js';

const today = '2026-12-20';
const now = Date.parse('2026-12-20T10:00:00Z');
const withCard = () => {
  const s = defaultState();
  s.settings.accounts = [
    { id: 'visa', name: 'Made-up Visa', kind: 'card', currency: 'MDL', last4: '4821', start: 0 },
    { id: 'wallet', name: 'Wallet', kind: 'cash', currency: 'MDL', start: 0 },
    { id: 'second', name: 'Second card', kind: 'card', currency: 'MDL', last4: '1111', start: 0 },
  ];
  return normalizeState(s);
};

test('the shop is found when no "la" or "at" says so', () => {
  const cases = [
    ['Cumparare 85.00 MDL, KAUFLAND CHISINAU, Card: **4821, Disponibil: 1200.00 MDL', 8500, 'Kaufland Chisinau'],
    ['Achitare 45,00 MDL STARBUCKS 12:44 card 4821', 4500, 'Starbucks'],
    ['Linella. MDL 120.50 with Visa •••• 4821', 12050, 'Linella'],
    ['Google Wallet. Linella. MDL 120.50 with Visa •••• 4821', 12050, 'Linella'],
    ['Netflix. €12.40 · Paid with card', 1240, 'Netflix'],
    ['Оплата 230 MDL Yandex Go, карта *4821, остаток 900 MDL', 23000, 'Yandex Go'],
    ['Tranzactie 1 200,00 MDL FARMACIA MADE-UP 24.12.2026 13:40 Sold 5 000,00 MDL', 120000, 'Farmacia Made-Up'],
    ['Transfer catre Ion P. 300 MDL efectuat cu succes', 30000, 'Ion P'],
    ['Plata 99 MDL pentru Netflix, card *4821', 9900, 'Netflix'],
  ];
  for (const [text, amount, shop] of cases) {
    const p = readPayment({ text });
    assert.deepEqual([p.kind, p.amount, p.merchant], ['expense', amount, shop], text);
  }
  // Ordinary words after the amount are not a shop, and neither is the bank's name.
  for (const text of ['maib. 120 MDL efectuat cu succes', 'Achitare 50 MDL. Multumim!', 'Cumparare 75,00 MDL. Card *4821. Sold 900 MDL', 'Plata. 75 MDL']) assert.equal(readPayment({ text }).merchant, '', text);
  assert.equal(readPayment({ text: 'Linella. MDL 120.50 with Visa •••• 4821' }).last4, '4821');
});

test('adverts and bills still to pay are not payments', () => {
  for (const text of ['Oferta! Cashback pana la 500 MDL la Linella', 'Primesti cashback 500 MDL la prima plata', 'Credit aprobat pana la 50 000 MDL', 'Скидка 300 MDL на первый заказ',
    'Factura Made-up Energy 640 MDL trebuie achitata pana pe 25', 'Va fi debitata suma de 99 MDL maine pentru Netflix', 'Suma minima de plata 300 MDL, card *4821, scadenta 25.12', 'Factura noua: 640 MDL']) {
    const p = readPayment({ text });
    assert.equal(p.kind, 'skip', text);
    assert.ok(p.why, 'it says why');
  }
});

test('a real payment is never taken for an advert, a reminder or a withdrawal because of a word in it', () => {
  for (const text of ['Plata 120 MDL la PROMO SHOP', 'Ai platit 100 MDL la Linella. Cashback 2 MDL', 'Achitare 30 MDL BONUS MARKET *4821', 'BONUS MARKET. 120 MDL with Visa •••• 4821', 'Plata 40 MDL la DUE AMICI',
    'Ati achitat factura 640 MDL Made-up Energy', 'Plata rata scadenta 500 MDL card *4821', 'Achitare 60 MDL la WIN PUB', 'Plata 75 MDL la ATM CAFE', 'Plata 60 MDL la Reminder Cafe', 'Comision retragere numerar 15 MDL card *4821']) {
    assert.equal(readPayment({ text }).kind, 'expense', text);
  }
  assert.equal(readPayment({ text: 'Ati primit cashback 12 MDL' }).kind, 'income');
  assert.equal(readPayment({ text: 'Comision retragere numerar 15 MDL card *4821' }).merchant, 'Bank fee');
});

test('cash from an ATM is a move to Cash: the same money, not spending', () => {
  const s = withCard();
  const r = paymentRecord(s, { text: 'Retragere numerar 500 MDL ATM MAIB, card *4821. Sold 900 MDL' }, { now, today });
  assert.equal(r.ok, true, r.why);
  assert.deepEqual([r.tx.type, r.tx.amount, r.tx.from, r.tx.to, r.tx.note, r.tx.date, r.tx.review], ['transfer', 50000, 'visa', 'wallet', 'Cash withdrawal', today, true]);
  s.tx.push(r.tx);
  const next = normalizeState(JSON.parse(JSON.stringify(s)));
  assert.equal(monthSummary(next, '2026-12').expense, 0);
  const bal = accountBalances(next, today);
  assert.deepEqual([bal.visa, bal.wallet], [-50000, 50000]);
  assert.match(loggedText(next, r.tx, today), /500[\s\S]*Cash withdrawal[\s\S]*Made-up Visa → Wallet/);
  // The SMS about the same withdrawal a minute later: one record.
  assert.equal(paymentRecord(next, { text: 'Withdrawal 500 MDL ATM' }, { now: now + 60000, today }).ok, false);
  // Asked first: the question says where it goes, and Save keeps it a move.
  const pv = paymentPreview(withCard(), { text: 'Retragere 500 MDL, card *4821' }, { now, today });
  assert.deepEqual([pv.kind, pv.categoryName, pv.account, pv.categories.length], ['transfer', 'Move to Wallet', 'visa', 0]);
  assert.ok(!pv.accounts.some((a) => a.id === 'wallet'));
  const saved = paymentRecord(withCard(), { text: 'Retragere 500 MDL, card *4821', at: now, confirm: true, account: 'second', category: '' }, { now, today });
  assert.deepEqual([saved.tx.type, saved.tx.from, saved.tx.to, saved.tx.review], ['transfer', 'second', 'wallet', undefined]);
});

test('no Cash account in that currency: kept as spending to check, never lost', () => {
  const s = withCard();
  s.settings.accounts = s.settings.accounts.filter((a) => a.id !== 'wallet');
  const r = paymentRecord(s, { text: 'Retragere 500 MDL, card *4821' }, { now, today });
  assert.deepEqual([r.ok, r.tx.type, r.tx.note, r.tx.review], [true, 'expense', 'Cash withdrawal', true]);
});

test('cash in another currency leaves the card in the card\'s own currency', () => {
  const s = withCard();
  s.settings.accounts.push({ id: 'eur', name: 'Euro cash', kind: 'cash', currency: 'EUR', start: 0 });
  s.rates = { usd: { MDL: 18, EUR: 0.9 }, fetchedAt: now };
  const r = paymentRecord(s, { text: 'Retragere 100 EUR, card *4821' }, { now, today });
  assert.equal(r.ok, true, r.why);
  assert.deepEqual([r.tx.to, r.tx.currency, r.tx.amount, r.tx.toAmount], ['eur', 'MDL', 200000, 10000]);
});

test('between your own accounts: a move when both cards are known, otherwise left out with the reason', () => {
  const s = withCard();
  const r = paymentRecord(s, { text: 'Transfer de pe *1111 pe *4821 intre conturile tale 700 MDL' }, { now, today });
  assert.deepEqual([r.tx.type, r.tx.from, r.tx.to, r.tx.amount], ['transfer', 'second', 'visa', 70000]);
  const q = paymentRecord(s, { text: 'Transfer intre conturile proprii 1000 MDL' }, { now, today });
  assert.deepEqual([q.ok, q.skip], [false, true]);
  assert.match(q.why, /own accounts/);
});

test('one shop written two ways is one payment; a move typed by hand is asked about', () => {
  const s = withCard();
  const a = paymentRecord(s, { text: 'Linella. MDL 120.50 with Visa •••• 4821' }, { now, today });
  s.tx.push(a.tx);
  assert.equal(paymentRecord(s, { text: 'Cumparare 120.50 MDL, LINELLA 23 CHISINAU, card *4821' }, { now: now + 20000, today }).ok, false);
  s.tx.push({ id: 'typed', type: 'transfer', amount: 50000, currency: 'MDL', rate: 1, base: 50000, date: today, from: 'visa', to: 'wallet', note: 'cash', createdAt: now - 5 * 3600000, updatedAt: now });
  assert.equal(paymentRecord(s, { text: 'Retragere 500 MDL, card *4821' }, { now, today }).tx.maybeDupe, 'typed');
});

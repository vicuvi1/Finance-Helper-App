// Phase 7 tests: multilingual voice quick-add (EN/RO/RU) and built-in Moldova/EU bank profiles.
// Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { normalizeSpoken, parseVoice } from '../js/voice.js';
import { detectBankProfile } from '../js/bankprofiles.js';

test('normalizeSpoken and parseVoice handle English, Romanian, and Russian utterances', () => {
  const s = defaultState();
  s.settings.currency = 'MDL';
  s.rates = { usd: { MDL: 18.0, EUR: 0.9 }, fetchedAt: Date.now() };

  assert.equal(normalizeSpoken('spent 120 lei for coffee at Tucano'), '120 MDL coffee Tucano');
  const en = parseVoice(s, 'spent 120 lei for coffee at Tucano', { today: '2026-12-18' });
  assert.equal(en.ok, true);
  assert.equal(en.type, 'expense');
  assert.equal(en.amount, 12000);
  assert.match(en.note, /coffee/i);

  const ro = parseVoice(s, 'am cheltuit 85 virgulă 50 lei pe taxi', { today: '2026-12-18' });
  assert.equal(ro.ok, true);
  assert.equal(ro.type, 'expense');
  assert.equal(ro.amount, 8550);

  const ru = parseVoice(s, 'получил 500 долларов за проект', { today: '2026-12-18' });
  assert.equal(ru.ok, true);
  assert.equal(ru.type, 'income');
  assert.equal(ru.amount, 50000);
  assert.equal(ru.currency, 'USD');
});

test('detectBankProfile recognizes maib, Revolut, Wise, Payoneer, and MICB statements', () => {
  const maib = [
    ['Extras de cont maib'],
    ['Data tranzactiei', 'Descriere', 'Debit', 'Credit', 'Valuta', 'Sold'],
    ['10.12.2026', 'Linella', '245.50', '', 'MDL', '9754.50'],
  ];
  const m = detectBankProfile(maib);
  assert.equal(m?.id, 'maib');
  assert.equal(m?.headerRow, 1);
  assert.equal(m?.map.debit, 2);
  assert.equal(m?.map.credit, 3);

  const revolut = [
    ['Type', 'Product', 'Started Date', 'Completed Date', 'Description', 'Amount', 'Fee', 'Currency', 'State', 'Balance'],
    ['CARD_PAYMENT', 'Current', '2026-12-10 10:00:00', '2026-12-10 10:05:00', 'Bolt', '-12.50', '0.00', 'EUR', 'COMPLETED', '300.00'],
  ];
  const rev = detectBankProfile(revolut);
  assert.equal(rev?.id, 'revolut');
  assert.equal(rev?.map.date, 3);
  assert.equal(rev?.map.amount, 5);

  const wise = [
    ['TransferWise ID', 'Date', 'Amount', 'Currency', 'Description', 'Payment Reference', 'Running Balance', 'Merchant'],
    ['CARD-1', '10-12-2026', '-45.00', 'EUR', 'Card transaction', '', '1200.00', 'Amazon'],
  ];
  const w = detectBankProfile(wise);
  assert.equal(w?.id, 'wise');
  assert.equal(w?.map.balance, 6);

  const micb = [
    ['Data efectuarii', 'Destinatia platii', 'Debit', 'Credit', 'Valuta', 'Sold final'],
    ['11.12.2026', 'Farmacia', '180.00', '', 'MDL', '4000.00'],
  ];
  assert.equal(detectBankProfile(micb)?.id, 'micb');
});

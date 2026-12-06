// Records batch (1.167.0): bills with paid / due / late, notes on many records,
// a tag as an event, and PDF bank statements. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { defaultState } from '../js/model.js';
import { monthCalendar } from '../js/moneycal.js';
import { applyBulk, countApplicable, noteAfter } from '../js/bulk.js';
import { tagEvent } from '../js/tags.js';
import { statementRows, pdfText } from '../js/pdfstatement.js';
import { guessMapping } from '../js/bank.js';

const tx = (id, date, type, amount, extra = {}) => ({ id, type, amount, currency: 'MDL', rate: 1, base: amount, date, category: type === 'income' ? 'work' : 'food', account: 'card', note: '', createdAt: 1, updatedAt: 1, ...extra });

test('bills of the month: paid, due, late and left to pay', () => {
  const s = defaultState();
  s.recurring = [
    { id: 'net', type: 'expense', amount: 15000, currency: 'MDL', account: 'card', category: 'home', note: 'Internet', every: 'month', start: '2026-09-05', lastDone: '2026-11-05' },
    { id: 'gym', type: 'expense', amount: 40000, currency: 'MDL', account: 'card', category: 'home', note: 'Gym', every: 'month', start: '2026-09-10', lastDone: '2026-10-10' },
    { id: 'rent', type: 'expense', amount: 300000, currency: 'MDL', account: 'card', category: 'home', note: 'Rent', every: 'month', start: '2026-09-25', lastDone: '2026-10-25' },
  ];
  const m = monthCalendar(s, '2026-11-13', '2026-11');
  assert.deepEqual(m.bills.list.map((b) => [b.label, b.status]), [['Internet', 'paid'], ['Gym', 'late'], ['Rent', 'due']]);
  assert.equal(m.bills.paid, 15000);
  assert.equal(m.bills.late, 40000);
  assert.equal(m.bills.due, 300000);
  assert.equal(m.bills.left, 340000);
  assert.equal(m.bills.lateCount, 1);
});

test('notes on many records: add, replace, clear', () => {
  assert.equal(noteAfter('Lunch', { mode: 'add', text: '#trip' }), 'Lunch #trip');
  assert.equal(noteAfter('Lunch #trip', { mode: 'add', text: '#trip' }), 'Lunch #trip');
  assert.equal(noteAfter('', { mode: 'add', text: '#trip' }), '#trip');
  assert.equal(noteAfter('Lunch', { mode: 'set', text: 'Dinner' }), 'Dinner');
  assert.equal(noteAfter('Lunch', { mode: 'clear' }), '');
  assert.equal(noteAfter('Lunch', { mode: 'set', text: '  ' }), null);
  const s = defaultState();
  s.tx.push(tx('a', '2026-11-01', 'expense', 1000, { note: 'Taxi' }), tx('b', '2026-11-02', 'expense', 2000), tx('c', '2026-11-03', 'expense', 3000, { note: 'Hotel #trip' }));
  assert.equal(countApplicable(s, ['a', 'b', 'c'], 'note', { mode: 'add', text: '#trip' }), 2);
  const r = applyBulk(s, ['a', 'b', 'c'], 'note', { mode: 'add', text: '#trip' }, { now: 5 });
  assert.deepEqual(r, { changed: 2, skipped: 0 });
  assert.deepEqual(s.tx.map((t) => t.note), ['Taxi #trip', '#trip', 'Hotel #trip']);
  assert.equal(s.tx[0].updatedAt, 5);
  applyBulk(s, ['b'], 'note', { mode: 'clear' });
  assert.equal(s.tx[1].note, undefined);
});

test('a tag as an event: dates, days, cost, a day, top categories', () => {
  const s = defaultState();
  const cat = (n) => s.settings.categories.find((c) => c.type === 'expense' && c.name === n)?.id || s.settings.categories.find((c) => c.type === 'expense').id;
  s.tx.push(
    tx('h', '2026-07-10', 'expense', 300000, { note: 'Hotel #rome', category: cat('Home & bills') }),
    tx('f', '2026-07-12', 'expense', 60000, { note: 'Pasta #rome', category: cat('Food') }),
    tx('m', '2026-07-14', 'expense', 40000, { note: 'Museum #rome' }),
    tx('x', '2026-07-15', 'expense', 9999, { note: 'Not tagged' }),
  );
  const e = tagEvent(s, 'rome');
  assert.equal(e.first, '2026-07-10');
  assert.equal(e.last, '2026-07-14');
  assert.equal(e.days, 5);
  assert.equal(e.spent, 400000);
  assert.equal(e.perDay, 80000);
  assert.equal(e.count, 3);
  assert.equal(e.top[0].amount, 300000);
  assert.equal(e.top[0].pct, 75);
  assert.equal(tagEvent(s, 'nothing'), null);
});

test('statement text: signed amounts, running balance, wrapped lines', () => {
  const text = [
    'Extras de cont 01.11.2026 - 30.11.2026',
    'Data Descriere Suma Sold',
    '03.11.2026 03.11.2026 Linella Chisinau -245,50 MDL 9 754,50',
    '05.11.2026 Salariu luna octombrie +12 000,00 MDL 21 754,50',
    '07.11.2026 Plata card Netflix.com',
    '-150,00 21 604,50',
    'Pagina 1 din 2',
  ].join('\n');
  const rows = statementRows(text);
  assert.deepEqual(rows[0], ['Date', 'Description', 'Amount', 'Amount 2', 'Balance', 'Currency']);
  assert.deepEqual(rows.slice(1).map((r) => [r[0], r[1], r[2], r[4]]), [
    ['2026-11-03', 'Linella Chisinau', '-245.50', '9754.50'],
    ['2026-11-05', 'Salariu luna octombrie', '12000.00', '21754.50'],
    ['2026-11-07', 'Plata card Netflix.com', '-150.00', '21604.50'],
  ]);
  const g = guessMapping(rows);
  assert.equal(g.map.date, 0);
  assert.equal(g.map.amount, 2);
});

test('statement text without signs: spending out, money-in words in', () => {
  const rows = statementRows('2026-11-02 Coffee shop 45.00\n2026-11-04 Incasare transfer 1,500.00\n12:30 not a line 3.50');
  assert.deepEqual(rows.slice(1).map((r) => r[2]), ['-45.00', '1500.00']);
  assert.deepEqual(statementRows('Nothing here'), []);
});

// A tiny real PDF: one page, a compressed content stream, a font with a ToUnicode table.
function makePdf() {
  const content = deflateSync(Buffer.from('BT /F1 10 Tf 1 0 0 1 50 700 Tm <0001000200030004> Tj /F2 10 Tf 1 0 0 1 50 680 Tm (02.11.2026 Cafe -45,00) Tj ET'));
  const cmapText = 'begincmap\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n2 beginbfchar\n<0001> <0044>\n<0002> <0061>\nendbfchar\n1 beginbfrange\n<0003> <0004> <0074>\nendbfrange\nendcmap';
  const parts = [];
  const obj = (n, body) => parts.push(Buffer.from(`${n} 0 obj\n${body}\nendobj\n`));
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R /F2 7 0 R >> >> /Contents 4 0 R >>');
  parts.push(Buffer.concat([Buffer.from(`4 0 obj\n<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`), content, Buffer.from('\nendstream\nendobj\n')]));
  obj(5, '<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /ToUnicode 6 0 R >>');
  obj(7, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  parts.push(Buffer.from(`6 0 obj\n<< /Length ${cmapText.length} >>\nstream\n${cmapText}\nendstream\nendobj\n`));
  return new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.4\n'), ...parts, Buffer.from('trailer << /Root 1 0 R >>\n%%EOF')]));
}

test('pdfText reads compressed pages and maps glyphs through ToUnicode', async () => {
  const text = await pdfText(makePdf());
  assert.deepEqual(text.split('\n'), ['Datu', '02.11.2026 Cafe -45,00']);
  await assert.rejects(pdfText(new Uint8Array([1, 2, 3])), /not a PDF/);
});

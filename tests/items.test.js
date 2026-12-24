// What was on the receipt. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, normalizeState } from '../js/model.js';
import { parseItems, cleanItems, itemsTotal, itemsText, priceHistory, itemList } from '../js/items.js';

test('parseItems: one item a line, the last number is the line total', () => {
  const r = parseItems('milk 22.50\n2 x bread 12\nfuel 35 l 890\neggs 10 buc 38 lei\njust words\n\ncoffee beans: 189,90');
  assert.deepEqual(r.items, [
    { name: 'milk', qty: 1, amount: 2250 }, { name: 'bread', qty: 2, amount: 1200 }, { name: 'fuel', qty: 35, amount: 89000 },
    { name: 'eggs', qty: 10, amount: 3800 }, { name: 'coffee beans', qty: 1, amount: 18990 },
  ]);
  assert.deepEqual(r.bad, ['just words']);
  assert.equal(itemsTotal(r.items), 115240);
  assert.deepEqual(parseItems(itemsText(r.items)).items, r.items, 'what the box shows reads back the same');
  assert.deepEqual(cleanItems([{ name: ' ', amount: 5 }, { name: 'x', amount: 0 }, { name: 'ok', amount: 5.4, qty: -1 }]), [{ name: 'ok', qty: 1, amount: 5 }]);
});

test('what a thing cost over time, and items stay on the record', () => {
  const s = normalizeState(defaultState());
  const t = (id, date, items) => ({ id, type: 'expense', date, amount: itemsTotal(items), currency: 'MDL', rate: 1, base: itemsTotal(items), account: s.settings.accounts[0].id, category: 'food', note: 'made-up market', items, createdAt: 1, updatedAt: 1 });
  s.tx = [t('a', '2026-10-01', [{ name: 'Milk', qty: 1, amount: 2000 }, { name: 'fuel', qty: 30, amount: 72000 }]), t('b', '2026-12-01', [{ name: 'milk', qty: 2, amount: 4600 }])];
  const kept = normalizeState(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(kept.tx[0].items[0], { name: 'Milk', qty: 1, amount: 2000 }, 'the items survive a reload');
  const h = priceHistory(kept).get('milk');
  assert.deepEqual(h.map((r) => [r.date, r.unit]), [['2026-10-01', 2000], ['2026-12-01', 2300]]);
  const list = itemList(kept);
  assert.equal(list[0].name, 'milk');
  assert.equal(list[0].count, 2);
  assert.equal(Math.round(list[0].change * 100), 15, 'milk is 15% dearer than the first time');
  assert.equal(list.find((x) => x.key === 'fuel').last, 2400, 'per litre');
});

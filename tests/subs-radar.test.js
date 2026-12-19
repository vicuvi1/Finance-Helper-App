import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeState } from '../js/model.js';
import { findSubscriptions, subscriptionPriceHistory, recurringFrom } from '../js/subs.js';
import { addSubscription, editSubscription, subscriptionTable, subscriptionNotices, trialStatus, sanitizeUrl } from '../js/subtable.js';

function makeState(tx = []) {
  const s = normalizeState({ tx });
  s.rates = { usd: { MDL: 18, EUR: 0.9, USD: 1 } };
  return s;
}

describe('Annual subscription radar & price history (js/subs.js)', () => {
  it('detects annual renewals across 2 years and preserves every: year in recurringFrom', () => {
    const s = makeState([
      { id: 'y1', type: 'expense', amount: 120000, base: 120000, currency: 'MDL', date: '2025-04-10', note: 'Cloudflare Domain', category: 'work', account: 'a1' },
      { id: 'y2', type: 'expense', amount: 132000, base: 132000, currency: 'MDL', date: '2026-04-11', note: 'Cloudflare Domain', category: 'work', account: 'a1' },
    ]);
    const found = findSubscriptions(s, '2026-05-01');
    assert.equal(found.length, 1);
    assert.equal(found[0].every, 'year');
    assert.equal(found[0].priceHistory.hiked, true);
    assert.equal(Math.round(found[0].priceHistory.deltaPct * 100), 10);
    const rec = recurringFrom(found[0], 123, 'rec-cf');
    assert.equal(rec.every, 'year');
  });

  it('tracks price hikes on monthly subscriptions up to 35% drift', () => {
    const s = makeState([
      { id: 'm1', type: 'expense', amount: 15000, base: 15000, currency: 'MDL', date: '2026-01-10', note: 'StreamBox', category: 'fun', account: 'a1' },
      { id: 'm2', type: 'expense', amount: 15000, base: 15000, currency: 'MDL', date: '2026-02-10', note: 'StreamBox', category: 'fun', account: 'a1' },
      { id: 'm3', type: 'expense', amount: 18900, base: 18900, currency: 'MDL', date: '2026-03-10', note: 'StreamBox', category: 'fun', account: 'a1' },
    ]);
    const found = findSubscriptions(s, '2026-03-20');
    assert.equal(found.length, 1);
    assert.equal(found[0].every, 'month');
    assert.equal(found[0].amount, 18900);
    assert.equal(found[0].priceHistory.hiked, true);
    assert.equal(found[0].priceHistory.yearlyExtra, 3900 * 12);
  });

  it('computes subscriptionPriceHistory for a tracked subscription rule', () => {
    const s = makeState([
      { id: 'p1', type: 'expense', amount: 2000, currency: 'USD', date: '2025-10-01', note: 'Demo AI', recurring: 'r1' },
      { id: 'p2', type: 'expense', amount: 2400, currency: 'USD', date: '2026-02-01', note: 'Demo AI', recurring: 'r1' },
    ]);
    const ph = subscriptionPriceHistory(s, { id: 'r1', note: 'Demo AI', currency: 'USD', every: 'month' });
    assert.equal(ph.count, 2);
    assert.equal(ph.hiked, true);
    assert.equal(ph.delta, 400);
    assert.equal(Math.round(ph.deltaPct * 100), 20);
  });
});

describe('Free-trial kill-switch & safe URLs (js/subtable.js)', () => {
  it('sanitizes cancel URLs to http(s) only', () => {
    assert.equal(sanitizeUrl('https://example.com/billing'), 'https://example.com/billing');
    assert.equal(sanitizeUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeUrl('data:text/html,hi'), '');
  });

  it('tracks trial countdown, emits urgent notices <= 3d, and supports editing trial fields', () => {
    const s = makeState([]);
    const r = addSubscription(s, {
      name: 'Demo Pro Trial',
      amount: 1999,
      currency: 'USD',
      trial: true,
      trialEnds: '2026-06-12',
      cancelUrl: 'https://example.com/cancel',
    }, { id: 'tr1', today: '2026-06-10' });

    const ts = trialStatus(r, '2026-06-10');
    assert.equal(ts.days, 2);
    assert.equal(ts.urgent, true);
    assert.equal(ts.cancelUrl, 'https://example.com/cancel');

    const tbl = subscriptionTable(s, '2026-06-10');
    assert.equal(tbl.trials.length, 1);
    assert.equal(tbl.rows[0].trial.urgent, true);

    const notices = subscriptionNotices(s, '2026-06-10');
    assert.equal(notices.length, 1);
    assert.match(notices[0].key, /^sub-trial:/);
    assert.match(notices[0].title, /Free trial ends in 2 days/);

    // Hidden mode omits amount
    const hiddenNotices = subscriptionNotices(s, '2026-06-10', { hidden: true });
    assert.doesNotMatch(hiddenNotices[0].body, /19\.99/);

    // Turning off trial removes trial fields
    assert.equal(editSubscription(s, 'tr1', 'trial', false), true);
    assert.equal(trialStatus(s.recurring[0], '2026-06-10'), null);
  });
});

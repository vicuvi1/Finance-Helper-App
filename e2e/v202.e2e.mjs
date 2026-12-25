// End-to-end & visual/layout regression suite for v1.202.0–1.203.0 features:
// lazy screens, Settings groups & search, Reports More popover, Check & Health strip,
// Balance sheet & assets, FX P&L 2-column desktop guard, Executive PDF statement preview,
// New-record receipt snap, Setup guide wizard, and cross-theme desktop/phone overflow checks.
// Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openPage } from './helpers.mjs';

test('v1.202+ features: zero page errors, Settings filter, Reports More, Assets, FX P&L, PDF preview & Setup wizard', async () => {
  const server = await serve();
  const browser = await launch();
  try {
    const { page, context, errors } = await openPage(browser, server.url, { width: 1440, height: 900 });
    page.setDefaultTimeout(8000);
    await page.goto(`${server.url}#home`);
    await page.waitForSelector('#app .top');

    // Seed made-up multi-currency data & rates so FX P&L, Year in review and Balance Sheet populate.
    await page.evaluate(async () => {
      const { ctx } = await import('./js/ctx.js');
      const { todayISO } = await import('./js/dates.js');
      const s = ctx.state;
      const today = todayISO();
      s.settings.accounts.push({ id: 'usd-e2e', name: 'USD E2E Card', kind: 'card', currency: 'USD', start: 0, color: 2 });
      s.rates = { usd: { MDL: 18.0, EUR: 0.9 }, history: { [today]: { MDL: 18.0, EUR: 0.9 } }, fetchedAt: Date.now() };
      s.tx.push(
        { id: 'e2e-inc', type: 'income', account: 'usd-e2e', amount: 100000, currency: 'USD', rate: 17.5, base: 1750000, date: today, category: 'work', note: 'Client invoice', createdAt: 1, updatedAt: 1 },
        { id: 'e2e-exp', type: 'expense', account: 'card', amount: 25000, currency: 'MDL', rate: 1, base: 25000, date: today, category: 'food', note: 'Groceries', createdAt: 2, updatedAt: 2 },
      );
      ctx.commit({ quiet: true });
    });

    // 1. Settings: 5 groups, live filter, and Setup Guide wizard.
    await page.evaluate(() => { location.hash = '#settings'; });
    await page.waitForSelector('[data-testid="set-filter"]');
    assert.equal(await page.locator('.set-group').count(), 5);
    await page.fill('[data-testid="set-filter"]', 'telegram');
    assert.equal(await page.locator('.set-tab:not([hidden])').count(), 1);
    await page.fill('[data-testid="set-filter"]', '');
    assert.equal(await page.locator('.set-tab:not([hidden])').count(), 12);
    await page.click('[data-testid="settings-setup-guide"]');
    await page.waitForSelector('[data-testid="sg-step-accounts"]');
    assert.equal(await page.locator('[data-testid^="sg-step-"]').count(), 6);
    await page.keyboard.press('Escape');

    // 2. Reports: lazy load + unclipped More popover -> Receipts.
    await page.evaluate(() => { location.hash = '#reports'; });
    await page.waitForSelector('[data-testid="sub-more"]');
    // The finished page replaces the loading one (and an open menu with it), so wait for it.
    await page.waitForSelector('.rep-sum');
    await page.waitForSelector('#app .lazy-loading', { state: 'detached' });
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    await page.click('[data-testid="sub-more"] > summary');
    const menuBox = await page.locator('.sub-more-menu').boundingBox();
    assert.ok(menuBox && menuBox.height > 60 && menuBox.x >= 0 && menuBox.x + menuBox.width <= 1440, 'More menu is visible and unclipped');
    await page.click('.sub-more-menu a[href="#receipts"]');
    await page.waitForSelector('[data-testid="receipts-gallery"]');

    // 3. Year in review -> Executive PDF statement preview with Balance Sheet & FX sections.
    await page.evaluate(() => { location.hash = '#review'; });
    await page.waitForSelector('[data-testid="pdf-report-btn"]');
    await page.click('[data-testid="pdf-report-btn"]');
    await page.waitForSelector('[data-testid="pdf-preview-sheet"]');
    const stmtText = await page.locator('[data-testid="pdf-statement"]').innerText();
    assert.match(stmtText, /Balance sheet snapshot/i);
    assert.match(stmtText, /Multi-currency FX impact/i);
    await page.keyboard.press('Escape');

    // 4. Control center + Reality check lazy load + unified Health strip.
    await page.evaluate(() => { location.hash = '#control'; });
    await page.waitForSelector('[data-testid="health-strip"]');
    assert.equal(await page.locator('[data-testid="health-strip"] a').count(), 3);
    await page.click('[data-testid="health-strip"] a[href="#reality"]');
    await page.waitForSelector('#app .top');

    // 5. Accounts: Balance sheet & portfolio CRUD (full-width card + deposit/investment fields).
    await page.evaluate(() => { location.hash = '#accounts'; });
    await page.waitForSelector('[data-testid="balance-sheet-card"]');
    await page.click('[data-testid="asset-add"]');
    // The form puts the cursor in Name a moment after it opens; typing sooner sends the amount there.
    await page.waitForFunction(() => document.activeElement?.id === 'as-name');
    await page.fill('#as-name', 'E2E Deposit');
    await page.fill('#as-val', '25000');
    await page.fill('#as-apr', '6.5');
    await page.click('[data-testid="asset-save"]');
    await page.waitForSelector('[data-testid="asset-row"]');
    await page.waitForSelector('[data-testid="portfolio-strip"]');

    // 5b. Long view: 5-up metrics row includes Age of money.
    await page.evaluate(() => { location.hash = '#longview'; });
    await page.waitForSelector('[data-metric="ageofmoney"]');

    // 6. Rates: FX P&L card + strict 2-column non-overlap check at 1440px.
    await page.evaluate(() => { location.hash = '#rates'; });
    await page.waitForSelector('[data-testid="fx-pnl-card"]');
    const cols = await page.locator('.rates-col').evaluateAll((els) => els.map((e) => {
      const r = e.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    }));
    assert.equal(cols.length, 2);
    assert.ok(cols[0].right <= cols[1].left + 2, `Rates columns must not overlap (${cols[0].right} vs ${cols[1].left})`);

    // 7. New record sheet: 1-tap receipt snap control present.
    await page.click('[data-act="add"]');
    await page.waitForSelector('[data-testid="tx-snap"]');
    await page.keyboard.press('Escape');

    assert.deepEqual(errors, [], `No uncaught page errors expected, got: ${errors.join('; ')}`);
    await context.close();
  } finally {
    await browser.close();
    server.close();
  }
});

test('cross-theme and phone (390px) layout check: zero horizontal overflow and zero page errors', async () => {
  const server = await serve();
  const browser = await launch();
  try {
    const { page, context, errors } = await openPage(browser, server.url, { width: 390, height: 844 });
    page.setDefaultTimeout(8000);
    await page.goto(`${server.url}#home`);
    await page.waitForSelector('#app .top');

    for (const theme of ['dark', 'light', 'paper', 'samurai']) {
      await page.evaluate(async (t) => {
        const { ctx } = await import('./js/ctx.js');
        ctx.state.settings.theme = t;
        ctx.render();
      }, theme);
      for (const route of ['home', 'settings', 'accounts', 'control', 'rates']) {
        await page.evaluate((r) => { location.hash = `#${r}`; }, route);
        await page.waitForSelector('#app .top');
        await page.waitForSelector('#app .lazy-loading', { state: 'detached' }).catch(() => {});
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 2, `Overflow on #${route} (${theme} @ 390px): ${overflow}px`);
      }
    }

    assert.deepEqual(errors, [], `No uncaught page errors expected, got: ${errors.join('; ')}`);
    await context.close();
  } finally {
    await browser.close();
    server.close();
  }
});

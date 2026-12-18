import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openPage } from './helpers.mjs';

test('forecast by day and purchase preview on desktop and phone', async () => {
  const server = await serve();
  const browser = await launch();
  try {
    for (const width of [1366, 390]) {
      const { page, errors, context } = await openPage(browser, server.url, { width });
      await page.goto(server.url + '#plan');
      const card = page.getByTestId('plan-forecast');
      await card.waitFor();
      const records = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'))?.tx || []);
      const before = await records();
      if (width < 720) await card.locator('.fc-fold summary').first().click();
      // Layers switch parts of the chart off and on; a drag across it zooms in (mouse only).
      await card.getByTestId('plan-layer-flow').click();
      assert.equal(await card.getByTestId('plan-layer-flow').getAttribute('aria-pressed'), 'false');
      assert.equal(await card.getByTestId('plan-flow').count(), 0);
      await card.getByTestId('plan-layer-flow').click();
      assert.equal(await card.getByTestId('plan-layer-flow').getAttribute('aria-pressed'), 'true');
      if (width > 1000) {
        const chart = card.locator('.plan-chart');
        await chart.scrollIntoViewIfNeeded();
        const box = await chart.boundingBox();
        await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 6 });
        await page.mouse.up();
        await card.getByTestId('plan-zoom').waitFor();
        assert.ok(await card.locator('.chart-point').count() < 80);
        await card.locator('[data-act=plan-zoom-out]').click();
        await card.getByTestId('plan-zoom').waitFor({ state: 'detached' });
      }
      const slider = card.locator('[data-fc-slider]');
      await slider.press('Home');
      await slider.press('ArrowRight');
      assert.equal(await slider.inputValue(), '1');
      await card.locator('[data-act=fc-days][data-n="7"]').click();
      await card.locator('.chart-point[data-n="4"] .point-hit').click();
      assert.equal(await slider.inputValue(), '4');
      if (width < 720) await card.locator('.fc-movements summary').click();
      await card.locator('[data-act=fc-anchor]').click();
      await slider.press('ArrowLeft');
      await card.locator('.fc-measure').waitFor();
      await slider.press('ArrowLeft');
      await card.locator('[data-act=fc-zoom-selection]').click();
      await card.locator('[data-act=plan-zoom-out]').click();
      await card.locator('[data-act=fc-anchor]').click();
      await card.locator('.plot-tools button').first().click();
      await page.locator('.plot-wide').waitFor();
      assert.equal(Math.round((await page.locator('.plot-wide').boundingBox()).width),width);
      await page.keyboard.press('Escape');
      await card.locator('.fd-buy summary').click();
      await card.locator('[data-fc-price]').fill('500+20');
      await card.locator('[data-act=fc-compare]').click();
      assert.match(await card.locator('.fd-trial').innerText(), /520/);
      await card.locator('[data-act=fc-clear]').click();
      await card.locator('[data-act=fc-days][data-n="365"]').click();
      assert.equal(await slider.getAttribute('max'), '365');
      await card.locator('[data-act=stress-open]').click();
      await page.locator('#stress-form input[name=price]').fill('110+5');
      await page.locator('#stress-form button').click();
      assert.match(await page.locator('.stress-table').innerText(), /115/);
      await page.keyboard.press('Escape');
      assert.deepEqual(await records(), before);
      assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
      // The shared reader also works on Past & future with a synthetic history.
      await page.evaluate(async () => {
        const { ctx } = await import('./js/ctx.js');
        const { todayISO } = await import('./js/dates.js');
        ctx.state.tx.push({ id: 'made-up', type: 'income', category: 'work', account: 'card', currency: 'MDL', amount: 10000, base: 10000, date: todayISO() });
        location.hash = 'journey';
      });
      const graph = page.getByTestId('jr-chart');
      const points = graph.locator('.chart-point');
      await points.nth(1).locator('.point-hit').click();
      await page.keyboard.press('ArrowRight');
      const output = graph.locator('.line-reader output');
      assert.equal(await output.textContent(), await points.nth(2).getAttribute('aria-label'));
      await graph.getByLabel('Previous point').click();
      assert.equal(await output.textContent(), await points.nth(1).getAttribute('aria-label'));
      await graph.getByLabel('Close chart details').click();
      assert.equal(await output.count(), 0);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); server.close(); }
});

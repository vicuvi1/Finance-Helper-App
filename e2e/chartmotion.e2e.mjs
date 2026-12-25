// The charts draw themselves when a screen opens, end complete, and stay still on ordinary
// redraws and with "reduce motion"; Mint is on first and your own choice stays.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openPage } from './helpers.mjs';

let server;
let browser;
before(async () => { server = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); server?.close(); });

// Our animations carry _delay (js/chartmotion.js hold()).
const moving = (page) => page.evaluate(() => document.getAnimations().filter((a) => a._delay != null && a.playState === 'running').length);
const held = (page) => page.evaluate(() => document.getAnimations().filter((a) => a._delay != null && a.playState === 'paused' && a.effect.target.closest('#app')?.checkVisibility?.() && a.effect.target.checkVisibility()).length);

test('charts play on opening, finish whole, and do not replay on a plain redraw', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.addInitScript(() => { window.FH_DEMO = true; }); // example data
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(`${server.url}#settings`);
  await page.waitForSelector('#app header.top');
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = 'journey'; });
  await page.waitForSelector('#app .line-chart');
  await page.waitForFunction(() => document.querySelector('.line-chart rect[data-wipe]') && document.getAnimations().some((a) => a._delay != null && a.playState === 'running'));
  await page.waitForFunction(() => !document.getAnimations().some((a) => a._delay != null && a.playState === 'running'), null, { timeout: 6000 });
  assert.equal(await page.locator('.line-chart [data-wipe]').count(), 0, 'the drawing window is gone');
  assert.equal(await page.locator('.line-chart [clip-path]').count(), 0, 'every line shows in full');
  // What is further down plays when you get there; nothing stays hidden.
  await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 250) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 50)); } });
  await page.waitForTimeout(400);
  assert.equal(await held(page), 0);
  await page.waitForTimeout(2600);
  await page.keyboard.press('Space'); // hides the amounts: a redraw, same picture
  await page.waitForTimeout(200);
  assert.equal(await moving(page), 0, 'a redraw does not replay');
  assert.deepEqual(errors, []);
  await context.close();
});

test('with reduce motion the charts are simply there', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.addInitScript(() => { window.FH_DEMO = true; }); // example data
  await page.goto(`${server.url}#journey`);
  await page.waitForSelector('#app .line-chart');
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => document.getAnimations().filter((a) => a._delay != null).length), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Mint is on first, once: Gold or any other colour you pick stays', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(server.url);
  await page.waitForSelector('[data-testid="theme-drawer-btn"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.design), 'mint');
  await page.click('[data-testid="theme-drawer-btn"]');
  await page.click('[data-td-theme="honey"]');
  await page.click('.sheet [data-close]');
  await page.reload();
  await page.waitForSelector('#app header.top');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.design), 'honey');
  assert.deepEqual(errors, []);
  await context.close();
});

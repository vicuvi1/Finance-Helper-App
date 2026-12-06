// Your pay (Plan → Next 90 days): two paydays with their own amounts, then one
// payday changed by hand (another amount this time). Run: npm run e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openPage } from './helpers.mjs';

let server;
let browser;
before(async () => { server = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); server?.close(); });

const rulesOf = () => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring || [];

test('Your pay: two paydays with their own amounts, then one payday changed by hand', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#plan`);
  await page.waitForSelector('[data-testid="plan-pay"]');
  await page.click('[data-testid="plan-pay-open"]');
  await page.waitForSelector('.pay-sheet');
  if ((await page.$$('.ps-row')).length < 2) await page.click('[data-testid="ps-add"]');
  const amts = await page.$$('.ps-row [data-f="amountText"]');
  await amts[0].fill('20000');
  await page.selectOption('.ps-row >> nth=0 >> [data-f="day"]', '1');
  await amts[1].fill('30000');
  await page.selectOption('.ps-row >> nth=1 >> [data-f="day"]', '15');
  await page.click('[data-testid="ps-save"]');
  await page.waitForFunction(() => /on the 1st, .* on the 15th/.test(document.querySelector('[data-testid="plan-pay"]')?.textContent || ''));
  const pay = (await page.evaluate(rulesOf)).filter((r) => r.pay);
  assert.deepEqual(pay.map((r) => [r.dom, r.amount]).sort((a, b) => a[0] - b[0]), [[1, 2000000], [15, 3000000]]);
  const manual = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.incomeManual);
  assert.equal(manual, true);
  // Change the next payday only.
  await page.click('[data-testid="plan-pay"] [data-act="pay-one"] >> nth=0');
  await page.waitForSelector('#pd-amt');
  await page.fill('#pd-amt', '25000');
  await page.click('[data-testid="pd-save"]');
  await page.waitForFunction(() => (JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring || [])
    .some((r) => r.overrides && Object.values(r.overrides).some((o) => o.amount === 2500000)));
  assert.deepEqual(errors, []);
  await context.close();
});

// The web app from a clean start: every screen opens, logging, undo/redo,
// search, importing a sheet with the import check, and data surviving a
// reload. Run: npm run e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { serve, launch, openPage, ROOT } from './helpers.mjs';
import { keyFromPassword, lockWithKey } from '../js/offsite.js';

let server;
let browser;
before(async () => { server = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); server?.close(); });

const SCREENS = ['home', 'log', 'accounts', 'rates', 'goals', 'plan', 'future', 'clients', 'people', 'reports', 'review', 'settings'];

test('every screen opens without errors, at desktop and phone width', async () => {
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const { page, errors, context } = await openPage(browser, server.url, size);
    await page.goto(server.url);
    await page.waitForSelector('#app header.top');
    for (const s of SCREENS) {
      await page.evaluate((h) => { location.hash = h; }, s);
      await page.waitForFunction((h) => document.getElementById('app').className.includes(`view-${h}`), s);
      assert.ok((await page.textContent('#app')).trim().length > 20, `${s} rendered something`);
    }
    assert.deepEqual(errors, [], `no page errors at ${size.width}px`);
    await context.close();
  }
});

test('no page is wider than the window, so every tab at the top can be reached', async () => {
  for (const width of [1120, 1280, 1366, 1440, 390]) {
    const { page, context } = await openPage(browser, server.url, { width, height: 860 });
    await page.goto(server.url);
    await page.waitForSelector('#app header.top');
    for (const s of [...SCREENS, 'reality', 'tocheck', 'control', 'longview', 'taxes', 'notebook', 'journey']) {
      await page.evaluate((h) => { location.hash = h; }, s);
      await page.waitForFunction((h) => document.getElementById('app').className.includes(`view-${h}`), s);
      await page.waitForFunction(() => !document.querySelector('#app .skeleton'));
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(wide <= 1, `${s} at ${width}px is ${wide}px too wide`);
    }
    await context.close();
  }
});

test('log a record, undo, redo, search, and it survives a reload', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.keyboard.press('n');
  await page.waitForSelector('#tx-amount');
  await page.fill('#tx-amount', '120+45');
  await page.fill('#tx-note', 'e2e coffee');
  await page.click('.sheet button[type=submit]');
  await page.waitForFunction(() => !document.querySelector('.sheet:not(.closing)') || !document.querySelector('#tx-amount'));
  const count = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.filter((t) => t.note === 'e2e coffee').length);
  assert.equal(await count(), 1);
  const amount = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === 'e2e coffee').amount);
  assert.equal(amount, 16500, 'the calculator adds 120+45');

  await page.click('body', { position: { x: 900, y: 20 } });
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => !JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e coffee'));
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e coffee'));

  await page.fill('#search', 'e2e >100');
  await page.waitForSelector('.search-card');
  assert.match(await page.textContent('.search-card'), /1 record/);

  await page.reload();
  await page.waitForSelector('#app header.top');
  assert.equal(await count(), 1, 'still there after a reload');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a record for an earlier day: Yesterday under the Date, and "yesterday" in Quick add', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  const dayOf = (note) => page.evaluate((n) => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === n)?.date, note);
  const yesterday = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await page.keyboard.press('n');
  await page.waitForSelector('[data-testid="day-chips"]');
  await page.fill('#tx-amount', '35');
  await page.fill('#tx-note', 'e2e remembered bread');
  await page.click('[data-day-back="1"]');
  assert.equal(await page.inputValue('#tx-date'), yesterday);
  await page.click('.sheet button[type=submit]');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e remembered bread'));
  assert.equal(await dayOf('e2e remembered bread'), yesterday);

  await page.evaluate(() => { location.hash = '#home'; });
  await page.waitForSelector('[data-testid="qa-input"]');
  await page.fill('[data-testid="qa-input"]', 'yesterday 60 e2e late taxi');
  await page.waitForSelector('[data-testid="qa-day"]');
  assert.equal(await page.textContent('[data-testid="qa-day"]'), 'Yesterday');
  await page.press('[data-testid="qa-input"]', 'Enter');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e late taxi'));
  assert.equal(await dayOf('e2e late taxi'), yesterday);
  assert.deepEqual(errors, []);
  await context.close();
});

test('subscriptions table: add one in USD, edit it, pick a type; Quick add keeps the subcategory', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#plan`);
  await page.click('[data-testid="plan-group-bills"]');
  await page.waitForSelector('[data-testid="sub-table"]');
  await page.click('[data-testid="sub-view-table"]');
  await page.waitForSelector('[data-st-new="name"]');
  await page.fill('[data-st-new="name"]', 'Made-up AI');
  await page.fill('[data-st-new="amount"]', '20');
  await page.selectOption('[data-st-new="currency"]', 'USD');
  await page.click('[data-testid="sub-add"]');
  await page.waitForSelector('[data-testid="sub-row"]');
  const rule = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring.find((r) => r.note === 'Made-up AI'));
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring.some((r) => r.note === 'Made-up AI'));
  let r = await rule();
  assert.equal(r.amount, 2000);
  assert.equal(r.currency, 'USD');
  assert.equal(r.subscription, true);
  // Edit the amount in place.
  await page.fill('[data-testid="sub-row"] [data-st="amount"]', '25');
  await page.press('[data-testid="sub-row"] [data-st="amount"]', 'Enter');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring.find((x) => x.note === 'Made-up AI').amount === 2500);
  // Pick a type (subcategory) when there is one.
  const types = await page.$$eval('[data-testid="sub-row"] [data-st="sub"] option', (o) => o.map((x) => x.value).filter((v) => v && v !== '__new'));
  if (types.length) {
    await page.selectOption('[data-testid="sub-row"] [data-st="sub"]', types[0]);
    await page.waitForFunction((id) => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring.find((x) => x.note === 'Made-up AI').sub === id, types[0]);
  }
  // Quick add: choose the Subscriptions category, then a type.
  await page.evaluate(() => { location.hash = '#home'; });
  await page.waitForSelector('[data-testid="qa-input"]');
  await page.fill('[data-testid="qa-input"]', '450 made-up gpt');
  await page.waitForSelector('[data-testid="qa-cat"]');
  const subsCat = await page.$$eval('[data-testid="qa-cat"] option', (o) => o.find((x) => /subscri/i.test(x.textContent))?.value);
  if (subsCat) {
    await page.selectOption('[data-testid="qa-cat"]', subsCat);
    await page.waitForSelector('[data-testid="qa-sub"]');
    const opt = await page.$$eval('[data-testid="qa-sub"] option', (o) => o.map((x) => x.value).find(Boolean));
    await page.selectOption('[data-testid="qa-sub"]', opt);
    await page.click('[data-testid="qa-save"]');
    await page.waitForFunction((id) => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'made-up gpt' && t.sub === id), opt);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('Reports → Report: Excel for last month, and the printable page', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.keyboard.press('n');
  await page.waitForSelector('#tx-amount');
  await page.fill('#tx-amount', '42');
  await page.fill('#tx-note', 'e2e report item');
  await page.click('.sheet button[type=submit]');
  await page.evaluate(() => { location.hash = '#reports'; });
  await page.waitForSelector('[data-testid="report-open"]');
  await page.click('[data-testid="report-open"]');
  await page.check('input[name="rep-period"][value="this-month"]');
  const dl = page.waitForEvent('download');
  await page.click('[data-testid="rep-xlsx"]');
  const file = await dl;
  assert.match(file.suggestedFilename(), /^finance-helper-report-\d{4}-\d{2}\.xlsx$/);
  await page.evaluate(() => { window.print = () => {}; });
  await page.click('[data-testid="rep-pdf"]');
  await page.waitForSelector('#print-root .report');
  assert.match(await page.textContent('#print-root .report'), /Where the money went/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Show on Home: Calm Home hides the extras, a card can come back', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('[data-testid="home-pick-open"]');
  await page.click('[data-testid="home-pick-open"]');
  await page.waitForSelector('[data-testid="home-pick"]');
  await page.click('[data-testid="home-calm"]');
  const hidden = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.homeHidden);
  assert.equal(hidden.jars, true);
  assert.equal(hidden.recent, undefined);
  await page.check('[data-home-card="jars"]');
  const after = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.homeHidden);
  assert.equal(after.jars, undefined);
  await page.evaluate(() => { location.hash = ''; });
  await page.waitForSelector('[data-testid="home-pick-open"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('To check: a payment recorded by the phone is checked with one tap', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); // today here, not in UTC
    st.tx.push({ id: 'ph-madeup1', date: d, type: 'expense', amount: 4500, currency: st.settings.currency || 'MDL', account: acc, category: 'other', note: 'Made-up Cafe', source: 'phone', review: true, createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.reload();
  await page.waitForSelector('[data-act="tocheck-open"]');
  await page.click('[data-act="tocheck-open"]');
  await page.waitForSelector('[data-testid="tc-row"]');
  await page.click('[data-testid="tc-ok"]');
  await page.waitForFunction(() => !JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'ph-madeup1').review);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Budgets that set themselves: one tap turns it on', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#plan`);
  await page.waitForSelector('[data-tab="budgets"]');
  await page.click('[data-tab="budgets"]');
  await page.waitForSelector('[data-testid="budget-auto-start"]');
  await page.click('[data-testid="budget-auto-start"]');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.budgetAuto === true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Sunday check-in: four steps, file an "Other" record, mark the week done', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); // today here, not in UTC
    st.tx.push({ id: 'ci-other1', date: d, type: 'expense', amount: 3000, currency: st.settings.currency || 'MDL', account: acc, category: 'other', note: 'Made-up kiosk', createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.reload();
  await page.waitForSelector('#app header.top');
  // Open it the way the "Do this next" step does (that step shows only Saturday to Monday).
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.act = 'checkin-open'; document.getElementById('app').append(b); b.click(); });
  await page.waitForSelector('[data-testid="checkin"]');
  assert.equal(await page.$$eval('.ci-step', (x) => x.length), 4);
  const cat = await page.$eval('.ci-other select option:nth-child(2)', (o) => o.value);
  await page.selectOption('.ci-other select', cat);
  await page.waitForFunction((c) => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'ci-other1').category === c, cat);
  await page.click('[data-testid="checkin-done"]');
  await page.waitForFunction(() => Object.keys(JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.checkins || {}).length === 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Year: from Reports to Year in review, with month by month and net worth', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); // today here, not in UTC
    st.tx.push({ id: 'yr-1', date: d, type: 'expense', amount: 12300, currency: st.settings.currency || 'MDL', account: acc, category: 'other', note: 'Made-up lamp', createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.goto(`${server.url}#reports`);
  await page.reload();
  await page.waitForSelector('.subtabs a[href="#review"]');
  await page.click('.subtabs a[href="#review"]');
  await page.waitForSelector('[data-testid="year-months"]');
  assert.equal(await page.$$eval('[data-testid="year-months"] tbody tr', (r) => r.length), 12);
  assert.deepEqual(errors, []);
  await context.close();
});

test('One name for each shop: tidy a shop written two ways', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); // today here, not in UTC
    for (const [id, note, amount] of [['sn1', 'Madeupmart', 2000], ['sn2', 'MADEUPMART SRL 123', 2650]]) st.tx.push({ id, date: d, type: 'expense', amount, // two amounts: the same amount would be a likely double (js/dupes.js)
      currency: st.settings.currency || 'MDL', account: acc, category: 'other', note, createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.reload();
  await page.waitForSelector('[data-act="shops-open"]');
  await page.click('[data-act="shops-open"]');
  await page.waitForSelector('[data-testid="shopnames"]');
  await page.click('[data-testid="shopnames-go"]');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'sn2').note === 'Madeupmart');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Past & future: the line, a slider draws your change, links go deeper', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  // Five areas in the sidebar; Insights opens Past & future with Reports as a tab next to it.
  assert.deepEqual(await page.$$eval('.tabbar > a[data-area]', (as) => as.filter((a) => !a.hidden).map((a) => a.dataset.area)), ['home', 'money', 'plan', 'insights', 'coach']);
  await page.click('[data-testid="nav-journey"]');
  await page.waitForSelector('[data-testid="jr-main"]');
  assert.deepEqual(await page.$$eval('.area-tabs a', (as) => as.map((a) => a.textContent.trim())), ['Past & future', 'Reports']);
  assert.equal(await page.getAttribute('[data-testid="nav-journey"]', 'aria-current'), 'page');
  assert.match(await page.textContent('[data-testid="jr-main"]'), /If you go on like this/);
  assert.match(await page.textContent('[data-testid="jr-result"]'), /Move a slider/);
  // While dragging (input events only), the green line and the result already follow.
  await page.$eval('[data-testid="jr-income"]', (el) => { el.value = el.max; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction(() => /more than going on like this/.test(document.querySelector('[data-testid="jr-result"]').textContent));
  assert.equal(await page.locator('[data-testid="jr-chart"] .ch-extra').count(), await page.locator('[data-testid="jr-chart"]').count()); // a chart once there are records
  await page.$eval('[data-testid="jr-income"]', (el) => { el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => /Move a slider/.test(document.querySelector('[data-testid="jr-result"]').textContent));
  await page.$eval('[data-testid="jr-spend"]', (el) => { el.value = el.min; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForSelector('[data-testid="jr-reset"]');
  assert.match(await page.textContent('[data-testid="jr-result"]'), /more than going on like this/);
  await page.click('[data-testid="jr-span-3"]');
  await page.waitForSelector('[data-testid="jr-span-3"][aria-pressed="true"]');
  await page.click('[data-testid="jr-reset"]');
  await page.waitForSelector('[data-testid="jr-reset"]', { state: 'detached' });
  await page.click('[data-act="jr-more"][data-id="wishlist"]');
  await page.waitForSelector('[data-testid="wishlist"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Freedom number in Long view; the return can be changed', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived && a.kind !== 'crypto').id;
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); // today here, not in UTC
    const back = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10); // last month or the one before
    st.tx.push({ id: 'fr-0', date: back, type: 'income', amount: 900000, currency: st.settings.currency || 'MDL', account: acc, category: st.settings.categories.find((c) => c.type === 'income')?.id || 'other-in', note: 'Made-up pay', createdAt: Date.now(), updatedAt: Date.now() });
    st.tx.push({ id: 'fr-00', date: back, type: 'expense', amount: 300000, currency: st.settings.currency || 'MDL', account: acc, category: 'other', note: 'Made-up shop', createdAt: Date.now(), updatedAt: Date.now() });
    st.tx.push({ id: 'fr-1', date: d, type: 'expense', amount: 50000, currency: st.settings.currency || 'MDL', account: acc, category: 'other', note: 'Made-up rent', createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.goto(`${server.url}#longview`);
  await page.reload();
  await page.waitForSelector('[data-testid="lv-freedom"]');
  // What moved your net worth: saving against other changes, and the facts.
  assert.match(await page.textContent('[data-testid="lv-story"]'), /From saving[\s\S]*Other changes[\s\S]*Best month/);
  assert.match(await page.textContent('[data-testid="lv-networth"] thead'), /From saving\s*Other/);
  await page.fill('[data-fi-return]', '3');
  await page.dispatchEvent('[data-fi-return]', 'change');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.fiReturn === 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Bank statement: phone payments matched and checked, what the bank lacks is listed', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  const acc = await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const a = st.settings.accounts.find((x) => !x.archived && x.kind !== 'cash' && x.kind !== 'crypto') || st.settings.accounts[0];
    const base = { currency: st.settings.currency || 'MDL', account: a.id, category: 'other', createdAt: Date.now(), updatedAt: Date.now() };
    st.tx.push({ ...base, id: 'bm-ph', date: '2026-11-03', type: 'expense', amount: 12050, note: 'Madeupmart', source: 'phone', review: true });
    st.tx.push({ ...base, id: 'bm-gone', date: '2026-11-04', type: 'expense', amount: 7700, note: 'Made-up only here' });
    st.settings.bankPresets = {};
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
    return a.id;
  });
  await page.reload();
  await page.waitForSelector('#app header.top');
  const csv = 'Date,Description,Amount\n03.11.2026,MADEUPMART SRL,-120.50\n05.11.2026,NEW MADE-UP SHOP,-30.00\n';
  await page.setInputFiles('#file-bank', { name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.waitForSelector('[data-testid="bk-match"]');
  // The bank import asks which account: the one with the records.
  const pick = await page.$('#bk-acc');
  if (pick) { await pick.selectOption(acc); await page.waitForSelector('[data-testid="bk-match"]'); }
  const text = await page.textContent('[data-testid="bk-match"]');
  assert.match(text, /Matched/);
  assert.match(text, /not on the statement/);
  await page.click('#bk-go');
  await page.waitForFunction(() => !JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'bm-ph').review);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Future planner: add a goal, see if it fits, a slider changes the answer', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#future`);
  await page.waitForSelector('[data-testid="plan-tab-life"]');
  await page.click('[data-testid="plan-tab-life"]');
  await page.waitForSelector('[data-testid="life-planner"]');
  await page.fill('[data-lp="name"]', 'Made-up car');
  await page.fill('[data-lp="amount"]', '90000');
  // A month about a year and a half from today (a fixed month would one day be in the past).
  const later = new Date();
  later.setDate(1);
  later.setMonth(later.getMonth() + 18);
  await page.fill('[data-lp="month"]', `${later.getFullYear()}-${String(later.getMonth() + 1).padStart(2, '0')}`);
  await page.click('[data-testid="lp-add"]');
  await page.waitForSelector('[data-testid="lp-row"]');
  const st = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.lifeGoals);
  assert.equal(st[0].amount, 9000000);
  // Coming in 30 000 a month and spending 10 000: it fits.
  for (const [k, v] of [['income', 3000000], ['spending', 1000000]]) {
    await page.$eval(`[data-lp-slider="${k}"]`, (el, val) => { el.max = String(Math.max(Number(el.max), val)); el.value = String(val); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  }
  await page.waitForFunction(() => /fits/i.test(document.querySelector('.lp-answer')?.textContent || ''));
  const plan = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.lifePlan);
  assert.equal(plan.income, 3000000);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Phone Home: four swipe screens on a phone, the long Home on the desktop, Classic Home on request', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 390, height: 844 });
  await page.goto(server.url);
  await page.waitForSelector('#app header.top, [data-testid="phone-home"]');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10); // today here, not in UTC
    st.tx.push({ id: 'phh-1', date: d, type: 'expense', amount: 4500, currency: st.settings.currency || 'MDL', account: acc, category: 'other', note: 'Made-up tea', createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="phone-home"]');
  assert.equal(await page.$$eval('.ph-panel', (x) => x.length), 4);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, 'nothing wider than the phone');
  if (process.env.FH_SHOTS) {
    for (const [i, n] of ['today', 'month', 'safety', 'next'].entries()) {
      await page.evaluate((k) => { const t = document.querySelector('.ph-track'); t.scrollLeft = k * t.clientWidth; }, i);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${process.env.FH_SHOTS}/ph-${n}.png` });
    }
  }
  await page.click('[data-ph-go="1"]');
  await page.waitForFunction(() => document.querySelector('[data-ph-go="1"]').getAttribute('aria-selected') === 'true');
  // The page is as long as the screen you see, not as the longest of the four.
  await page.waitForFunction(() => { const t = document.querySelector('.ph-track'); return Math.abs(t.offsetHeight - t.children[1].offsetHeight) <= 2; });
  await page.click('[data-act="phone-home-classic"]');
  await page.waitForSelector('[data-testid="home-pick-open"]');
  assert.equal(await page.$('[data-testid="phone-home"]'), null);
  assert.deepEqual(errors, []);
  await context.close();
  const desk = await openPage(browser, server.url);
  await desk.page.goto(server.url);
  await desk.page.waitForSelector('#app header.top');
  assert.equal(await desk.page.$('[data-testid="phone-home"]'), null, 'the desktop keeps its Home');
  await desk.context.close();
});

test('Add on a phone: the number pad, a usual category, one-tap repeat with Undo; the desktop keeps the full form', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 390, height: 844 });
  await page.goto(server.url);
  await page.waitForSelector('#app header.top, [data-testid="phone-home"]');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    const day = (n) => new Date(Date.now() - n * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    for (const n of [5, 9]) st.tx.push({ id: `pad-${n}`, date: day(n), type: 'expense', amount: 3500, currency: 'MDL', rate: 1, base: 3500, account: acc, category: 'food', note: 'Made-up tea', createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="phone-home"]');
  const txs = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.filter((t) => !t.id.startsWith('pad-')).map((t) => [t.amount, t.category, t.note]));
  const press = async (...keys) => { for (const k of keys) await page.click(`[data-pad-key="${k}"]`); };
  // Amount, category, Save.
  await page.click('.fab[data-act="add"]');
  await page.waitForSelector('[data-testid="pad"]');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  const fits = await page.evaluate(() => { const r = document.querySelector('[data-testid="pad-save"]').getBoundingClientRect(); return r.bottom <= window.innerHeight && r.height >= 44; });
  assert.ok(fits, 'Save is on the screen, in thumb reach');
  await page.click('[data-testid="pad-save"]');
  assert.deepEqual(await txs(), [], 'no amount: nothing saved');
  await press('1', '2', '0', '+', '4', '5');
  assert.match((await page.textContent('[data-testid="pad-amount"]')).replace(/\s/g, ' '), /120\+45 MDL= 165 MDL/);
  const second = await page.locator('[data-pad-cat]').nth(1).getAttribute('data-pad-cat');
  await page.click(`[data-pad-cat="${second}"]`);
  await page.click('[data-testid="pad-save"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="pad"]'));
  assert.deepEqual(await txs(), [[16500, second, '']]);
  // The same again: asked first, then kept.
  await page.click('.fab[data-act="add"]');
  await page.keyboard.type('165');
  await page.click(`[data-pad-cat="${second}"]`);
  await page.click('[data-testid="pad-save"]');
  await page.waitForSelector('[data-testid="pad-twin"]');
  assert.equal((await txs()).length, 1);
  await page.click('[data-testid="pad-save"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="pad"]'));
  assert.equal((await txs()).length, 2);
  // One tap logs a usual one; Undo takes back just that.
  await page.click('.fab[data-act="add"]');
  await page.locator('[data-testid="pad-rep"]', { hasText: 'Made-up tea' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="pad"]'));
  assert.deepEqual((await txs()).filter((t) => t[0] === 3500), [[3500, 'food', 'Made-up tea']]);
  assert.equal((await txs()).length, 3);
  await page.click('#toast button');
  assert.deepEqual((await txs()).map((t) => t[0]), [16500, 16500], 'only the repeat is taken back');
  // Everything else is in the full form, with what you typed.
  await page.click('.fab[data-act="add"]');
  await press('7', '5');
  await page.fill('#pad-note', 'Made-up gift');
  await page.click('[data-testid="pad-full"]');
  await page.waitForSelector('#tx-form');
  assert.deepEqual([await page.inputValue('#tx-amount'), await page.inputValue('#tx-note')], ['75', 'Made-up gift']);
  assert.deepEqual(errors, []);
  await context.close();
  const desk = await openPage(browser, server.url);
  await desk.page.goto(server.url);
  await desk.page.waitForSelector('#app header.top');
  await desk.page.click('[data-act="add"]');
  await desk.page.waitForSelector('#tx-form');
  assert.equal(await desk.page.$('[data-testid="pad"]'), null);
  await desk.context.close();
});

test('Phone: Log starts with your records, To check shows a few of each kind; the desktop is as before', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 390, height: 844 });
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    const { todayISO, addDays } = await import('./js/dates.js');
    const s = ctx.state;
    const base = { currency: s.settings.currency, rate: 1, account: s.settings.accounts[0].id, createdAt: Date.now(), updatedAt: Date.now() };
    for (let i = 0; i < 7; i++) s.tx.push({ ...base, id: `ph4-${i}`, type: 'expense', category: 'food', date: addDays(todayISO(), -200 - i), amount: 1000 + i * 700, base: 1000 + i * 700, note: `Made-up old ${i}` }); // dated long before added: "Look unusual"
    s.tx.push({ ...base, id: 'ph4-now', type: 'expense', category: 'food', date: todayISO(), amount: 3500, base: 3500, note: 'Made-up tea' }, { ...base, id: 'ph4-in', type: 'income', category: s.settings.categories.find((c) => c.type === 'income').id, date: todayISO(), amount: 90000, base: 90000, note: 'Made-up job' });
    ctx.commit();
  });
  // Records high on the page; the desktop's boxes aren't there.
  const first = page.locator('#app .day').first();
  await first.waitFor();
  assert.ok((await first.boundingBox()).y < 340, 'the first record is in the upper part of the screen');
  assert.equal(await page.$('#qa-input'), null);
  // Filters: one tap opens them, what is on shows as a chip that clears it.
  await page.click('[data-testid="log-filters"]');
  await page.click('[data-testid="log-filter-panel"] [data-filter="income"]');
  await page.waitForFunction(() => !document.querySelector('#app').textContent.includes('Made-up tea'));
  assert.match(await page.textContent('[data-testid="log-filters"]'), /Filters · 1/);
  await page.click('.lq-clear[data-filter="all"]');
  await page.waitForFunction(() => document.querySelector('#app').textContent.includes('Made-up tea'));
  await page.click('[data-testid="log-filters"]');
  assert.equal(await page.$('[data-testid="log-filter-panel"]'), null);
  // Search keeps the cursor and finds in every month.
  await page.fill('#search', 'old 3');
  await page.waitForFunction(() => document.querySelector('#app').textContent.includes('Made-up old 3'));
  await page.click('[data-act="log-clear-search"]');
  // The views are in ⋯.
  await page.click('[data-testid="log-more"] > summary');
  await page.click('[data-view="calendar"]');
  await page.waitForFunction(() => document.querySelector('[data-view="calendar"]').getAttribute('aria-pressed') === 'true');
  // To check: three of a kind, the rest on request; the other checks come last.
  await page.evaluate(() => { location.hash = '#tocheck'; });
  const odd = page.locator('[data-testid="ib-unusual"]');
  await odd.waitFor();
  assert.equal(await odd.locator('[data-testid="ib-row"]').count(), 3);
  assert.ok(await page.evaluate(() => { const a = document.querySelector('.ib-groups'); const b = document.querySelector('.health-strip'); return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); }));
  assert.equal(await page.locator('[data-testid="ib-import"]').count(), 1, 'the import is still there');
  await odd.locator('[data-testid="ib-more"]').click();
  assert.ok(await odd.locator('[data-testid="ib-row"]').count() >= 7);
  // Pinned pages moved into More.
  await page.click('[data-act="more"]');
  await page.click('[data-testid="more-pages"]');
  await page.waitForSelector('.sheet [data-quick-calc]');
  assert.deepEqual(errors, []);
  await context.close();
  const desk = await openPage(browser, server.url);
  await desk.page.goto(`${server.url}#log`);
  await desk.page.waitForSelector('#qa-input');
  assert.ok(await desk.page.isVisible('[data-view="sheet"]'));
  assert.equal(await desk.page.$('[data-testid="log-phone"]'), null);
  await desk.context.close();
});

test('Offline: a small pill says so, and goes when the internet is back', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 390, height: 844 });
  await page.goto(server.url);
  await page.waitForSelector('#app');
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.waitForSelector('[data-testid="offline-pill"]');
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => !document.querySelector('[data-testid="offline-pill"]'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('subscriptions: add one from the sheet, it gets its logo, shows on the calendar, edit it', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#plan`);
  await page.click('[data-testid="plan-group-bills"]');
  await page.waitForSelector('[data-testid="sub-table"]');
  await page.click('[data-testid="sub-view-cards"]');
  await page.click('[data-testid="sub-new-btn"]');
  await page.waitForSelector('[data-testid="sub-sheet"]');
  await page.fill('[data-testid="sub-sheet-name"]', 'Netflix made-up plan');
  await page.fill('[data-testid="sub-sheet-amount"]', '199');
  await page.click('[data-testid="sub-sheet-save"]');
  await page.waitForSelector('[data-testid="sub-card"]');
  // The logo was found from the name.
  assert.equal(await page.getAttribute('[data-testid="sub-card"] .sublogo', 'aria-label'), 'Netflix');
  // The calendar shows it this month (its first payment is today).
  await page.click('[data-testid="sub-view-calendar"]');
  await page.waitForSelector('[data-testid="sub-cal"] .sbc-day.has .sublogo');
  // Edit: pick another logo and a new price.
  await page.click('[data-testid="sub-cal"] .sbc-row');
  await page.waitForSelector('[data-testid="sub-sheet"]');
  await page.click('#sbp-toggle');
  await page.fill('#sbp-q', 'spotify');
  await page.click('.sbp-brand[data-brand="spotify"]');
  await page.fill('[data-testid="sub-sheet-amount"]', '250');
  await page.click('[data-testid="sub-sheet-save"]');
  await page.waitForFunction(() => { const r = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring.find((x) => x.note === 'Netflix made-up plan'); return r && r.amount === 25000 && r.logo === 'si:spotify'; });
  assert.deepEqual(errors, []);
  await context.close();
});

test('Is it worth it?: + counts a use and shows the cost per use', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#plan`);
  await page.click('[data-testid="plan-group-bills"]');
  await page.waitForSelector('[data-testid="sub-table"]');
  await page.click('[data-testid="sub-view-table"]');
  await page.waitForSelector('[data-st-new="name"]');
  await page.fill('[data-st-new="name"]', 'Made-up Gym');
  await page.fill('[data-st-new="amount"]', '600');
  await page.click('[data-testid="sub-add"]');
  await page.waitForSelector('[data-testid="cost-per-use"]');
  await page.click('[data-testid="cpu-plus"]');
  await page.click('[data-testid="cpu-plus"]');
  await page.waitForFunction(() => /300.*a use/.test(document.querySelector('[data-testid="cpu-row"]')?.textContent.replace(/\s/g, ' ') || ''));
  const uses = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring.find((r) => r.note === 'Made-up Gym').uses);
  assert.equal(Object.values(uses)[0], 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Reports → Ask an AI: copies a fresh text with the records, and shows it', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.keyboard.press('n');
  await page.waitForSelector('#tx-amount');
  await page.fill('#tx-amount', '75');
  await page.fill('#tx-note', 'e2e made-up lunch');
  await page.click('.sheet button[type=submit]');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e made-up lunch'));
  await page.evaluate(() => { location.hash = '#reports'; });
  await page.click('[data-act=report-view][data-view=details]');
  await page.waitForSelector('[data-testid="ai-prompt"]');
  await page.evaluate(() => { globalThis.__copied = null; navigator.clipboard.writeText = async (t) => { globalThis.__copied = t; }; });
  await page.click('[data-testid="ai-copy"]');
  await page.waitForFunction(() => typeof globalThis.__copied === 'string');
  const text = await page.evaluate(() => globalThis.__copied);
  assert.match(text, /What I would like from you/);
  assert.match(text, /## Every month/);
  assert.match(text, /e2e made-up lunch/);
  await page.click('[data-act="ai-kind"][data-kind="all"]');
  await page.click('[data-act="ai-show"]');
  const shown = await page.inputValue('[data-testid="ai-text"]');
  assert.match(shown, /date,type,amount,currency,category,account,note/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Plan has two tabs; old #calendar and #wishlist links land on their part', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#plan`);
  await page.waitForSelector('.subtabs');
  // The Plan area (Plan, Goals), then Plan's own two tabs.
  assert.deepEqual(await page.$$eval('.area-tabs a', (as) => as.map((a) => a.textContent.trim())), ['Plan', 'Goals']);
  assert.deepEqual(await page.$$eval('.subtabs.sub2 a', (as) => as.map((a) => a.textContent)), ['Next 90 days', 'This year']);
  await page.waitForSelector('[data-testid="money-calendar"]');
  // The money calendar's taps work here: a day opens its sheet.
  await page.click('[data-testid="mc-day"]');
  await page.waitForSelector('.sheet h3');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#calendar'; });
  await page.waitForFunction(() => location.hash === '#plan');
  await page.waitForSelector('[data-testid="money-calendar"]');
  await page.evaluate(() => { location.hash = '#wishlist'; });
  await page.waitForFunction(() => location.hash === '#future' && document.getElementById('app').className.includes('view-future'));
  await page.waitForSelector('[data-testid="future"]');
  await page.waitForSelector('[data-testid="big-plans"]');
  // This year's order: the 12-month line, Year so far, Your long view, Big plans, …, the investing starter last.
  const order = await page.$$eval('[data-testid="future"], [data-testid="year-so-far"], [data-testid="long-view"], [data-testid="big-plans"], [data-testid="fu-invest"]', (els) => els.map((e) => e.dataset.testid));
  assert.deepEqual(order, ['future', 'year-so-far', 'long-view', 'big-plans', 'fu-invest']);
  await page.fill('#wl-name', 'Made-up headphones');
  await page.fill('#wl-price', '1500');
  await page.click('[data-act="wl-add"]');
  await page.waitForSelector('[data-testid="wl-item"]');
  assert.match(await page.textContent('[data-testid="wl-total"]'), /1 item/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Plan: the ⋯ menu moves one payment a week later, Undo brings it back, arrows walk the forecast', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#plan`);
  await page.waitForSelector('[data-testid="plan-forecast"]');
  const start = await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    const { todayISO, addDays } = await import('./js/dates.js');
    const day = addDays(todayISO(), 3);
    ctx.state.recurring.push({ id: 'made-up-bill', type: 'expense', amount: 12300, currency: ctx.state.settings.currency, account: ctx.state.settings.accounts[0].id, category: 'home', note: 'made-up bill', every: 'month', start: day, updatedAt: Date.now() });
    ctx.commit();
    return day;
  });
  const row = page.locator('[data-testid="plan-agenda"] .ag-item', { hasText: 'made-up bill' }).first();
  await row.waitFor();
  await row.locator('.pm-btn').click();
  await page.locator('.pm-menu button', { hasText: 'Move a week later' }).click();
  await page.waitForFunction(() => document.querySelector('.pm-menu') === null);
  const overrides = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring.find((r) => r.id === 'made-up-bill').overrides || null);
  const moved = await overrides();
  assert.equal(Object.keys(moved)[0], start);
  assert.equal(moved[start].date > start, true);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => !JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).recurring.find((r) => r.id === 'made-up-bill').overrides);
  const slider = page.locator('[data-fc-slider]');
  await slider.press('Home');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await slider.inputValue(), '2');
  // "How?" on a top figure shows the sum behind it.
  await page.click('[data-testid="plan-answer-perDay"]');
  await page.waitForSelector('[data-testid="plan-why"] .why-row.end');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="plan-why"]', { state: 'detached' });
  // Arrange this page: hide a section, it is gone and remembered; the usual order brings it back.
  assert.equal(await page.locator('[data-testid="plan-agenda"]').count(), 1);
  await page.click('[data-testid="arrange-open"]');
  await page.click('[data-arr="toggle"][data-id="coming"]');
  await page.waitForSelector('[data-testid="plan-agenda"]', { state: 'detached' });
  const layout = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).meta.pageLayout.plan);
  assert.deepEqual(layout.hidden, ['coming']);
  await page.click('[data-testid="arr-reset"]');
  await page.waitForSelector('[data-testid="plan-agenda"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Backups on this device: the browser keeps its own copy, checked, listed and restorable', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    st.tx.push({ id: 'bk-1', date: '2026-12-01', type: 'expense', amount: 4500, currency: st.settings.currency || 'MDL', account: acc, category: 'other', note: 'Made-up tea', createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.goto(`${server.url}#settings`);
  await page.reload();
  await page.locator('[data-act="set-tab"][data-sec="data"]').click();
  const card = page.getByTestId('backup-card');
  await card.waitFor();
  assert.equal(await card.getByTestId('bk-folder-pick').count(), 1, 'Chromium can pick a backup folder');
  await card.getByTestId('bk-now').click();
  await page.waitForFunction(() => /✓/.test(document.querySelector('[data-testid="bk-place-browser"]')?.textContent || ''));
  const places = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).meta.backupPlaces);
  assert.ok(places.browser.okAt > 0);
  await page.getByTestId('bk-list').click();
  const row = page.locator('[data-testid="backup-card"] [data-act="bk-restore"][data-where="browser"]').first();
  await row.waitFor();
  await row.click();
  await page.waitForSelector('#restore-go');
  assert.match(await page.textContent('[data-testid="restore-preview"]'), /that go/);
  await page.click('#restore-go');
  await page.waitForSelector('#restore-go', { state: 'detached' });
  assert.ok(await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.id === 'bk-1')));
  assert.deepEqual(errors, []);
  await context.close();
});

test('Data check: a record in a category that no longer exists is found and fixed, with Undo', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    st.tx.push({ id: 'dc-1', date: '2026-12-01', type: 'expense', amount: 700, currency: st.settings.currency || 'MDL', account: acc, category: 'made-up-gone', note: 'Made-up', createdAt: 1, updatedAt: 1 });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.goto(`${server.url}#settings`);
  await page.reload();
  await page.locator('[data-act="set-tab"][data-sec="health"]').click();
  await page.getByTestId('dc-missingCategory').waitFor();
  await page.getByTestId('dc-fix-missingCategory').click();
  await page.getByTestId('dc-ok').waitFor();
  const cat = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'dc-1').category);
  assert.equal(await cat(), 'other');
  await page.keyboard.press('Control+z');
  await page.getByTestId('dc-missingCategory').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('What you use: screens are counted on this device and shown in Settings, with an off switch', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#home`);
  await page.waitForSelector('#app');
  for (const tab of ['plan', 'reports', 'plan']) { await page.evaluate((t) => { location.hash = t; }, tab); await page.waitForTimeout(250); }
  await page.evaluate(() => { location.hash = 'settings'; });
  await page.locator('[data-act="set-tab"][data-sec="general"]').click();
  const card = page.getByTestId('usage-card');
  await card.waitFor();
  assert.match(await card.innerText(), /Plan[\s\S]*2 times/);
  const usage = await page.evaluate(() => JSON.parse(localStorage.getItem('finance-helper.usage')));
  assert.equal(await page.evaluate(async () => 'usage' in (await import('./js/ctx.js')).ctx.state.meta), false); // apart from the money data
  const today = Object.keys(usage.tabs.plan)[0];
  assert.equal(usage.tabs.plan[today], 2);
  assert.equal(usage.tabs.home[today], 1);
  await card.getByTestId('usage-toggle').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="usage-toggle"]').getAttribute('aria-checked') === 'false');
  await page.evaluate(() => { location.hash = 'plan'; });
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('finance-helper.usage')).tabs.plan)[0]), 2); // off: not counted
  assert.deepEqual(errors, []);
  await context.close();
});

test('Your plans: a named plan with a dated step, saved in settings, switched off, copied and deleted', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#future`);
  const card = page.getByTestId('saved-plans');
  await card.waitFor();
  await card.getByTestId('sp-new').click();
  await page.fill('#sp-name', 'New job');
  await page.click('#sp-save');
  await card.getByTestId('sp-step-add').click();
  await page.click('#sheet-root [data-kind="raise"]');
  await page.fill('#sp-s-monthly', '2000+500');
  await page.click('#sp-s-save');
  await card.getByTestId('sp-step').waitFor();
  assert.match(await card.getByTestId('sp-step').innerText(), /2\s500/);
  const saved = async () => JSON.parse(await page.evaluate(() => globalThis.__fhStore.getItem('finance-helper.state'))).settings.savedPlans;
  let list = await saved();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'New job');
  assert.equal(list[0].steps[0].monthly, 250000);
  await card.locator('[data-act="sp-step-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="sp-step"]').classList.contains('off'));
  await card.locator('[data-act="sp-copy"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sp-plan"]').length === 2);
  list = await saved();
  assert.equal(list[1].name, 'New job (copy)');
  assert.equal(list[1].steps[0].on, false);
  await card.locator('[data-act="sp-del"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sp-plan"]').length === 1);
  await card.getByTestId('sp-span-3').click();
  await page.waitForSelector('[data-testid="sp-span-3"][aria-pressed="true"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Future: 3 years, a ready-made plan in one tap, by what it is for, a money goal saved in settings', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#future`);
  await page.waitForSelector('[data-testid="future"]');
  await page.click('[data-testid="fu-span-3"]');
  await page.waitForSelector('[data-testid="fu-span-3"][aria-pressed="true"]');
  // A ready-made plan in one tap is a saved plan now (the "Your plans" card under the chart).
  await page.click('[data-testid="sp-ready-trip"]');
  await page.waitForSelector('[data-testid="sp-plan"] [data-testid="sp-step"]');
  await page.click('[data-testid="fu-mode-layers"]');
  await page.waitForSelector('[data-testid="fu-mode-layers"][aria-pressed="true"]');
  const meta = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).meta);
  assert.equal(meta.futureSpan, 3);
  assert.equal(meta.futureMode, 'layers');
  const trip = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.savedPlans[0]);
  assert.equal(trip.name, 'A trip');
  assert.equal(trip.steps[0].oneOff, 3000000);
  await page.click('[data-testid="fu-goal-set"]');
  await page.fill('#fu-goal-amount', '2000000');
  await page.selectOption('#fu-goal-year', String(new Date().getFullYear() + 4));
  await page.click('[data-testid="fu-goal-save"]');
  await page.waitForSelector('[data-testid="fu-goal"] [data-act="fu-goal"]:not([data-testid])');
  const goal = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.wealthGoal);
  assert.equal(goal.amount, 200000000);
  assert.match(goal.date, /^\d{4}-\d{2}$/);
  assert.ok(goal.updatedAt > 0);
  assert.match(await page.textContent('[data-testid="fu-goal"]'), /Your goal/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Plan → This year → Planned: add a big expense, it is spread over the months', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#future`);
  await page.waitForSelector('[data-testid="plan-tab-planned"]');
  await page.click('[data-testid="plan-tab-planned"]');
  await page.waitForSelector('[data-testid="planned-card"]');
  await page.fill('[data-pl="name"]', 'Made-up insurance');
  await page.fill('[data-pl="amount"]', '3600');
  await page.click('[data-testid="plan-add"]');
  await page.waitForSelector('[data-testid="plan-row"]');
  assert.match(await page.textContent('[data-testid="plan-row"]'), /a month/);
  const saved = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.planned);
  assert.equal(saved[0].amount, 360000);
  // Debts: hidden until you add one from here.
  assert.equal(await page.$('[data-testid="plan-tab-debts"]'), null);
  await page.click('[data-testid="debts-open"]');
  await page.waitForSelector('[data-testid="debts-card"]');
  await page.fill('[data-debt="name"]', 'Made-up loan');
  await page.fill('[data-debt="balance"]', '50000');
  await page.fill('[data-debt="payment"]', '2000');
  await page.fill('[data-debt="rate"]', '18');
  await page.click('[data-testid="debt-add"]');
  await page.waitForSelector('[data-testid="debt-row"]');
  assert.match(await page.textContent('[data-testid="debt-row"]'), /payments left/);
  await page.waitForSelector('[data-testid="plan-tab-debts"]');
  const st = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')));
  assert.equal(st.settings.debts[0].balance, 5000000);
  assert.ok(st.recurring.some((r) => r.debtId === st.settings.debts[0].id && r.amount === 200000));
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: changing a record to "Move" makes a real move between two accounts', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.click('[data-view="table"]').catch(() => {});
  await page.waitForSelector('#tx-table');
  const day = (await page.$$eval('[data-day-add]', (b) => b.map((x) => x.dataset.dayAdd))).sort().at(-1);
  await page.click(`[data-day-add="${day}"]`);
  await page.waitForSelector(`[data-day-quick="${day}"]:visible`);
  await page.fill(`[data-day-quick="${day}"]`, '40 e2e to move');
  await page.press(`[data-day-quick="${day}"]`, 'Enter');
  const stored = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === 'e2e to move'));
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e to move'));
  const before = await stored();
  assert.equal(before.type, 'expense');
  await page.selectOption(`#tx-table tr[data-id="${before.id}"] [data-col="type"]`, 'transfer');
  await page.waitForFunction((id) => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === id)?.from, before.id);
  const after = await stored();
  // It was left as "Spent" with no account: no balance counted it any more.
  assert.equal(after.type, 'transfer');
  assert.equal(after.from, before.account);
  assert.ok(after.to && after.to !== after.from);
  assert.equal(after.account, undefined);
  assert.equal(after.category, undefined);
  assert.equal(await page.$eval(`#tx-table tr[data-id="${before.id}"] [data-col="type"]`, (el) => el.value), 'transfer');
  // A move into another currency: a new amount changes what arrives too (same rate).
  await page.evaluate((d) => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    st.settings.accounts.push({ id: 'e2e-usd', name: 'E2E dollars', kind: 'card', currency: 'USD', start: 0, color: 3 });
    const to = st.settings.accounts.find((a) => !a.archived && a.id !== 'e2e-usd').id;
    st.tx.push({ id: 'mv-usd', type: 'transfer', amount: 10000, currency: 'USD', rate: 17.5, base: 175000, toAmount: 175000, from: 'e2e-usd', to, date: d, note: 'e2e dollars home', createdAt: Date.now(), updatedAt: Date.now() });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  }, day);
  await page.reload();
  await page.waitForSelector('#tx-table tr[data-id="mv-usd"]');
  await page.fill('#tx-table tr[data-id="mv-usd"] [data-col="amount"]', '200');
  await page.press('#tx-table tr[data-id="mv-usd"] [data-col="amount"]', 'Tab');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'mv-usd')?.amount === 20000);
  const mv = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'mv-usd'));
  assert.deepEqual([mv.amount, mv.toAmount, mv.base], [20000, 350000, 350000]);
  // The new row with its date cleared: the record still gets a day (one without a day is dropped at the next start).
  await page.waitForSelector('#tx-table tr[data-draft] [data-col="date"]');
  await page.fill('#tx-table tr[data-draft] [data-col="date"]', '');
  await page.fill('#tx-table tr[data-draft] [data-col="amount"]', '12');
  await page.fill('#tx-table tr[data-draft] [data-col="note"]', 'e2e no date');
  await page.press('#tx-table tr[data-draft] [data-col="note"]', 'Enter');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e no date'));
  const nd = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === 'e2e no date'));
  assert.match(nd.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: Amount left by default, one-click toggle to classic reverse persists across reload', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.click('[data-view="table"]');
  await page.waitForSelector('#tx-table');
  const cols = () => page.$$eval('#tx-table thead th button[data-col]', (els) => els.map((e) => e.dataset.col));
  assert.deepEqual(await cols(), ['date', 'amount', 'type', 'account', 'category', 'note']);
  assert.match(await page.textContent('[data-testid="table-order"]'), /Amount left/);

  await page.click('[data-testid="table-order"]');
  assert.deepEqual(await cols(), ['date', 'type', 'category', 'note', 'account', 'amount']);
  assert.match(await page.textContent('[data-testid="table-order"]'), /Amount right/);

  await page.reload();
  await page.waitForSelector('#tx-table');
  assert.deepEqual(await cols(), ['date', 'type', 'category', 'note', 'account', 'amount'], 'order persists after reload');

  await page.click('[data-testid="table-order"]');
  assert.deepEqual(await cols(), ['date', 'amount', 'type', 'account', 'category', 'note'], 'flips back cleanly');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: ＋ on a past day, type a record in its row; drag a record onto another day', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.click('[data-view="table"]').catch(() => {});
  await page.waitForSelector('#tx-table');
  const days = await page.$$eval('[data-day-add]', (b) => b.map((x) => x.dataset.dayAdd));
  assert.ok(days.length >= 1, 'every day up to today has a ＋');
  const first = days.sort()[0];
  // ＋ opens a line in the day's row: type like Quick add, Enter saves.
  await page.click(`[data-day-add="${first}"]`);
  await page.waitForSelector(`[data-day-quick="${first}"]:visible`);
  await page.fill(`[data-day-quick="${first}"]`, '15 e2e plus day');
  await page.press(`[data-day-quick="${first}"]`, 'Enter');
  await page.waitForFunction((d) => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e plus day' && t.date === d), first);
  const id = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === 'e2e plus day').id);
  const target = days.find((d) => d !== first);
  if (target) {
    await page.waitForSelector(`#tx-table tr[data-id="${id}"]`);
    await page.evaluate((i) => document.querySelector(`#tx-table tr[data-id="${i}"]`).scrollIntoView({ block: 'center' }), id);
    const h = await (await page.$(`#tx-table tr[data-id="${id}"] .drag-h`)).boundingBox();
    const to = await (await page.$(`#tx-table tr[data-day="${target}"]`)).boundingBox();
    await page.mouse.move(h.x + 4, h.y + 8);
    await page.mouse.down();
    await page.mouse.move(h.x + 30, h.y + 20, { steps: 5 });
    await page.mouse.move(to.x + 100, to.y + 10, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(([i, d]) => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === i)?.date === d, [id, target]);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('Close the month: the checklist, then marked as checked', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  // Go to last month, log something there, then close it.
  await page.keyboard.press('ArrowLeft');
  await page.waitForSelector('[data-testid="log-close-month"]');
  await page.click('[data-testid="log-close-month"]');
  await page.waitForSelector('[data-testid="cm-steps"]');
  assert.equal(await page.$$eval('[data-testid="cm-steps"] li', (x) => x.length), 4);
  await page.click('[data-testid="cm-close"]');
  await page.waitForFunction(() => Object.keys(JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.closedMonths || {}).length === 1);
  await page.waitForFunction(() => /Checked/.test(document.querySelector('[data-testid="log-close-month"]')?.textContent || ''));
  assert.deepEqual(errors, []);
  await context.close();
});

test('Home: a verdict, a spending limit that sets Safe to spend, and the month recap story', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#home`);
  await page.waitForSelector('#app header.top');
  await page.keyboard.press('n');
  await page.waitForSelector('#tx-amount');
  await page.fill('#tx-amount', '200');
  await page.fill('#tx-note', 'e2e lunch');
  await page.click('.sheet button[type=submit]');
  await page.waitForSelector('.safe-hero');
  assert.match(await page.textContent('.home-top h1'), /month|today|limit|first until/i, 'the title is a verdict');
  // Where you're heading: three tiles that open This year; the month in one row.
  await page.waitForSelector('[data-testid="home-heading"] [data-testid="hd-goal"]');
  assert.match(await page.textContent('[data-testid="hd-goal"]'), /Set a goal/);
  assert.ok(await page.$('[data-testid="home-month"]'), 'the month row is on Home');

  // Set a limit from the hero: 3 000 a month.
  await page.click('.sh-setlimit');
  await page.waitForSelector('#limit-amount');
  await page.fill('#limit-amount', '3000');
  assert.match(await page.textContent('#limit-preview'), /a day/);
  await page.click('#limit-form button[type=submit]');
  await page.waitForSelector('.sh-limit');
  const lim = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.limit);
  assert.deepEqual(lim, { on: true, amount: 300000 });
  assert.match(await page.textContent('.sh-limit'), /200\sMDL of 3\s000/);

  // "How?" shows Safe to spend as lines that add up, without the AI.
  const shown = (await page.textContent('.sh-fig')).replace(/\D/g, '');
  await page.click('[data-testid="safe-how"]');
  await page.waitForSelector('[data-testid="safe-how-lines"]');
  assert.ok(await page.$('[data-testid="safe-how-accounts"]'), 'starts from your spending money');
  assert.match(await page.textContent('[data-testid="safe-how-lines"]'), /Spent today/);
  assert.match(await page.textContent('[data-testid="safe-how-lines"]'), /monthly limit/);
  assert.equal((await page.textContent('[data-testid="safe-how-left"] b')).replace(/\D/g, ''), shown, 'ends at the number on Home');
  await page.click('[data-sw="limit"]');
  await page.waitForSelector('#limit-amount');
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('.sheet-backdrop')?.click());

  // The recap: opens from Reports, moves with the arrow keys, closes with Esc.
  await page.evaluate(() => { location.hash = 'reports'; });
  await page.waitForSelector('[data-act="recap-open"]');
  await page.click('[data-act="recap-open"]');
  await page.waitForSelector('.recap .rc-slide.on');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('.recap')?.dataset.slide === '1');
  assert.match(await page.textContent('.rc-slide.on'), /spent|kept/i);
  await page.click('.rc-tap.next');
  await page.waitForFunction(() => document.querySelector('.recap')?.dataset.slide === '2');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.recap'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('import the sample sheet: records in, import check flags the stray row', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#settings`);
  await page.waitForSelector('#app header.top');
  await page.setInputFiles('#file-csv', join(ROOT, 'tests/fixtures/sample-month.csv'));
  await page.waitForSelector('#imp-go');
  await page.click('#imp-go');
  await page.waitForSelector('.ic-sum');
  assert.match(await page.textContent('.ic-sum'), /doesn't match/);
  assert.match(await page.textContent('.ic-why'), /Row 34 "Decembrie"/);
  const totals = await page.evaluate(() => {
    const s = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const m = s.tx.filter((t) => t.date.startsWith('2026-03'));
    return [m.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0), m.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0)];
  });
  assert.deepEqual(totals, [2446500, 660500], 'same totals as the sheet');
  assert.deepEqual(errors, []);
  await context.close();
});

test('sheet view: type an amount in a day row, edit it, clear it', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1800, height: 1000 });
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#sheet-grid');
  const day = await page.evaluate(() => document.querySelector('#sheet-grid tbody tr[data-date]').dataset.date);
  // The first row is today.
  assert.equal(day, await page.evaluate(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)));
  const key = (f) => `[data-sh="${day}|out|0|${f}"]`;
  const find = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === 'sheet bread'));
  await page.fill(key('note'), 'sheet bread');
  await page.fill(key('amount'), '10+5');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'sheet bread'));
  assert.equal((await find()).amount, 1500);
  assert.equal((await find()).date, day);
  // Today is the first row and keeps an empty row on top for the next record;
  // the one just saved is right under it. Edit the redrawn cell, not the old one.
  const saved = (f) => `[data-sh="${day}|out|1|${f}"]`;
  await page.waitForSelector(`${saved('amount')}[value="15"]:not([data-id=""])`);
  assert.equal(await page.inputValue(key('amount')), '');
  await page.fill(saved('amount'), '20');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === 'sheet bread')?.amount === 2000);
  await page.waitForSelector(`${saved('amount')}[value="20"]`);
  await page.fill(saved('amount'), '');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => !JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'sheet bread'));
  assert.match(await page.textContent('#sheet-grid'), /Spending: note & category/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log: one bar on top, "To check" filters to the records that need a look, Today comes back', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const acc = st.settings.accounts.find((a) => !a.archived).id;
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const base = { date: d, type: 'expense', amount: 1000, currency: st.settings.currency || 'MDL', account: acc, createdAt: Date.now(), updatedAt: Date.now() };
    st.tx.push({ ...base, id: 'chk-1', category: 'food', note: 'Made-up phone payment', review: true });
    st.tx.push({ ...base, id: 'chk-2', category: 'food', note: 'Made-up lunch' });
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
  });
  await page.reload();
  await page.waitForSelector('#app header.top');
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('[data-testid="log-bar"]');
  await page.click('[data-testid="log-check"]');
  await page.waitForSelector('#tx-table tr[data-id="chk-1"], .list [data-id="chk-1"]');
  assert.equal(await page.$('[data-id="chk-2"]'), null);
  await page.click('[data-testid="log-check"]');
  await page.keyboard.press('ArrowLeft');
  await page.click('[data-testid="log-today"]');
  await page.waitForFunction(() => /Today is/.test(document.querySelector('header.top .sub')?.textContent || ''));
  assert.match(await page.textContent('[data-testid="log-bar"]'), new RegExp(new Date().toLocaleString('en', { month: 'long' })));
  assert.deepEqual(errors, []);
  await context.close();
});

test('theme gallery persists choices and respects motion preferences', async () => {
  for (const width of [1440, 390]) {
    const { page, errors, context } = await openPage(browser, server.url, { width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(`${server.url}#settings`);
    // The moving background is an Extra (off for new installs): turn it on there.
    // On a phone a section is its own page: go back to the list before opening another one.
    const list = async () => { if (await page.isVisible('[data-testid="set-back"]')) await page.click('[data-testid="set-back"]'); };
    const extras = async () => { await list(); await page.click('[data-act="set-tab"][data-sec="extras"]'); await page.waitForSelector('[data-set="themeMotion"]'); };
    const general = async () => { await list(); await page.click('[data-act="set-tab"][data-sec="look"]'); await page.waitForSelector('.style-picker'); };
    await extras();
    await page.locator('[data-set="themeMotion"]').check();
    await general();
    for (const theme of ['forest', 'ocean', 'paper', 'dark', 'light', 'system']) {
      await page.locator(`.style-choice:has(input[value="${theme}"])`).click();
      await page.reload();
      await general();
      assert.equal(await page.locator('[data-set="theme"]:checked').inputValue(), theme);
      assert.equal(await page.locator('#theme-atmosphere .atmosphere-particle').count(), 12);
      // Measured once the section's slide-in animation has settled.
      await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth, null, { timeout: 3000 }).catch(() => {});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.locator('.style-choice:has(input[value="forest"])').click();
    await page.locator('input[value="forest"]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('[data-set="theme"]:checked').inputValue(), 'paper', 'radio gallery supports arrow keys');
    await extras();
    await page.locator('[data-set="themeMotion"]').uncheck();
    await page.reload();
    await general();
    assert.equal(await page.locator('#theme-atmosphere').count(), 0);
    await extras();
    assert.equal(await page.locator('[data-set="themeMotion"]').isChecked(), false);
    await page.locator('[data-set="themeMotion"]').check();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !document.getElementById('theme-atmosphere'));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForSelector('#theme-atmosphere');
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('AI coach: off until turned on; asks, proposes a change that waits for Accept; questions about records', async () => {
  const { page, errors, context } = await openPage(browser, server.url);
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  // Two made-up records the same day, same amount: the coach asks if both are real.
  for (const n of [1, 2]) {
    await page.keyboard.press('n');
    await page.waitForSelector('#tx-amount');
    await page.fill('#tx-amount', '777');
    await page.fill('#tx-note', 'e2e made-up shop');
    await page.click('.sheet button[type=submit]');
    // The second one looks like the first: the sheet asks before adding it.
    if (n === 2) { await page.waitForSelector('[data-testid="dupe-warn"]'); await page.click('[data-testid="dupe-keep"]'); }
    await page.waitForFunction(() => !document.querySelector('#tx-amount'));
  }
  // Date them 3 days back (the coach waits 2 days before asking), and forget the "Keep both"
  // (as if the second one came from another device), so the coach still has a pair to ask about.
  await page.evaluate(() => {
    const k = 'finance-helper.state';
    const s = JSON.parse(globalThis.__fhStore.getItem(k));
    const d = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
    for (const t of s.tx) if (t.note === 'e2e made-up shop') { t.date = d; delete t.notDupe; }
    globalThis.__fhStore.setItem(k, JSON.stringify(s));
  });
  await page.reload();
  await page.waitForSelector('#app header.top');
  assert.equal(await page.isVisible('[data-testid="nav-coach"]'), true, 'always in the sidebar');
  // A fake desktop key store and AI: the first answer looks something up, the second proposes a fix.
  await page.evaluate(() => {
    let n = 0;
    globalThis.__aiCalls = [];
    window.desktop = { ai: {
      status: async () => ({ claude: true, openai: !!globalThis.__gptKey, gemini: false, openrouter: true, other: !!globalThis.__other, otherHost: globalThis.__other ? new URL(globalThis.__other).host : '' }),
      setKey: async (provider, key) => { globalThis.__gptKey = key; return { claude: true, openai: true, openrouter: true }; },
      forget: async () => { globalThis.__gptKey = ''; return { claude: true, openai: false, openrouter: true }; },
      setOther: async (url, key) => { globalThis.__other = url; globalThis.__otherKey = key; return { claude: true, openrouter: true, other: true, otherHost: new URL(url).host }; },
      call: async (provider, model, body) => {
        if (body.input === 'Reply with OK.') return globalThis.__gptKey === 'sk-made-up-good-key-1' ? { status: 200, json: { status: 'completed', output: [] } } : { status: 401, json: { error: { message: 'Incorrect API key provided' } } };
        globalThis.__aiCalls.push({ provider, model, body });
        if (provider === 'openai') return { status: 200, json: { status: 'completed', model, usage: { input_tokens: 9000, output_tokens: 120 }, output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'GPT here: keep going.' }] }] } };
        if (provider === 'other') return { status: 200, json: { usage: { prompt_tokens: 500000, completion_tokens: 0 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Other service here.' } }] } };
        if (provider === 'openrouter') return { status: 200, json: { model, usage: { prompt_tokens: 9000, completion_tokens: 120, cost: 0.0042 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'OpenRouter here: keep going.' } }] } };
        const id = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.note === 'e2e made-up shop').id;
        n++;
        if (n === 1) return { status: 200, json: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'find_records', input: { text: 'shop' } }] } };
        if (n === 2) return { status: 200, json: { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Your shop note is vague.' }, { type: 'tool_use', id: 'u2', name: 'propose_edit_record', input: { id, note: 'e2e groceries', reason: 'clearer' } },
          { type: 'tool_use', id: 'u3', name: 'show_card', input: { kind: 'records', text: 'shop' } },
          { type: 'tool_use', id: 'u4', name: 'propose_remember', input: { note: 'e2e: the shop is groceries', reason: 'they said so' } },
          { type: 'tool_use', id: 'u5', name: 'suggest_replies', input: { replies: ['Yes, groceries', 'Show me more'] } }] } };
        return { status: 200, json: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tap **Accept** to fix it.' }] } };
      },
    } };
  });
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.click('[data-sec="coach"]');
  await page.waitForSelector('[data-testid="coach-setup"]');
  // Reviews need "Help around the app": while that is off the switch says so instead of looking on.
  assert.ok(await page.isDisabled('[data-testid="coach-auto"]'));
  assert.match(await page.textContent('[data-testid="coach-auto-needs"]'), /Paused/);
  await page.check('[data-testid="coach-on"]');
  await page.waitForSelector('[data-testid="coach-auto"]:enabled');
  assert.ok(await page.isChecked('[data-testid="coach-auto"]'));
  await page.waitForSelector('[data-testid="nav-coach"]:not([hidden])');
  await page.click('[data-testid="nav-coach"]');
  await page.waitForSelector('[data-testid="coach-chat"]');
  assert.match(await page.textContent('[data-testid="coach-questions"]'), /logged twice/);
  // The coach's savings rate is the sidebar's, and its sheet redraws the switches.
  const rates = await page.evaluate(() => [
    [...document.querySelectorAll('.coach-pulse-t')].find((x) => /Savings rate/.test(x.textContent)).querySelector('b').textContent,
    [...document.querySelectorAll('.sc-stat-label')].find((x) => /Savings rate/.test(x.textContent)).nextElementSibling.textContent]);
  assert.equal(rates[0], rates[1]);
  await page.click('[data-testid="coach-settings"]');
  await page.uncheck('.sheet [data-testid="coach-on"]');
  await page.waitForSelector('.sheet [data-testid="coach-auto-needs"]');
  await page.check('.sheet [data-testid="coach-on"]');
  await page.waitForSelector('.sheet [data-testid="coach-auto"]:enabled');
  await page.click('.sheet [data-close]');
  // Tables: a column of numbers goes right, a mixed "Value" column stays left.
  const md = await page.evaluate(async () => (await import('./js/screens/coach.js')).mdLite('| Field | Value |\n|---|---|\n| Name | Shop |\n| Amount | 120 MDL |\n\n| What | Sum |\n|---|---|\n| Food | 90 MDL |\n| Rent | – |'));
  assert.match(md, /<td>120 MDL<\/td>/);
  assert.match(md, /<th class="num">Sum<\/th>[\s\S]*<td class="num">90 MDL<\/td>/);
  await page.fill('[data-testid="coach-input"]', 'Check my records');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid="coach-proposal"]');
  assert.match(await page.textContent('[data-testid="coach-chat"]'), /Tap Accept to fix it/);
  // Under the answer: time, tokens, cost and the model.
  assert.match(await page.textContent('[data-testid="coach-used"]'), /tokens[\s\S]*\$[\s\S]*Opus 5\.6/);
  // A card drawn from the records, reply buttons, and the steps it took.
  assert.match(await page.textContent('[data-testid="coach-card"]'), /e2e made-up shop/);
  assert.deepEqual(await page.$$eval('.coach-reply', (els) => els.map((e) => e.textContent)), ['Yes, groceries', 'Show me more']);
  assert.match(await page.textContent('.coach-did summary'), /Searching your records/);
  // Pick Auto in the model sheet: a small change goes to the fastest model.
  await page.click('[data-testid="coach-model-btn"]');
  await page.click('[data-testid="coach-model-auto"]');
  await page.waitForFunction(() => /Auto/.test(document.querySelector('[data-testid="coach-model-btn"]').textContent));
  const calls = await page.evaluate(() => globalThis.__aiCalls);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].model, 'claude-opus-5-6');
  assert.ok(calls[0].body.tools.some((t) => t.name === 'propose_edit_record'));
  const notes = () => page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.map((t) => t.note));
  assert.ok(!(await notes()).includes('e2e groceries'), 'nothing changes before Accept');
  // Two fixes come as one bundle: untick "Remember this", then one Accept does the rest.
  await page.click('.coach-p:has-text("Remember this") .coach-tick');
  assert.match(await page.textContent('[data-testid="coach-accept-all"]'), /Accept 1/);
  await page.click('[data-testid="coach-accept-all"]');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e groceries'));
  assert.equal(await page.locator('[data-testid="coach-proposal"]').count(), 0, 'the unticked one is turned down');
  // Undo puts it back.
  await page.click('#toast button');
  await page.waitForFunction(() => !JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.some((t) => t.note === 'e2e groceries'));
  // The duplicate question: "both real" stops it being asked, and is remembered (synced settings) for the next questions.
  if (!(await page.isVisible('[data-act="coach-answer"][data-a="notdupe"]'))) await page.click('[data-testid="coach-qs-btn"]');
  await page.click('[data-act="coach-answer"][data-a="notdupe"]');
  await page.waitForFunction(() => !/logged twice/.test(document.querySelector('[data-testid="coach-questions"]')?.textContent || ''));
  await page.waitForFunction(() => (JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).settings.coachNotes || []).some((x) => /usually both real/.test(x.text)));
  // OpenRouter tab: type any company/model; the cost under the answer is OpenRouter's own.
  await page.click('[data-testid="coach-model-btn"]');
  await page.click('.sheet [data-act="coach-prov"][data-prov="openrouter"]');
  await page.waitForSelector('[data-testid="coach-model-openai/gpt-6-luna"]');
  await page.fill('[data-testid="coach-custom-model"]', 'mistralai/mistral-large');
  await page.click('[data-testid="coach-pick-custom"]');
  await page.waitForFunction(() => /OpenRouter · mistralai\/mistral-large/.test(document.querySelector('[data-testid="coach-model-btn"]').textContent));
  await page.fill('[data-testid="coach-input"]', 'How am I doing?');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /OpenRouter here/.test(document.querySelector('[data-testid="coach-chat"]').textContent));
  assert.match((await page.evaluate(() => globalThis.__aiCalls.at(-1).body.messages[0].content)), /usually both real/, 'memory goes with every question');
  const used = await page.$$eval('[data-testid="coach-used"]', (els) => els.at(-1).textContent);
  assert.match(used, /\$0\.004[\s\S]*mistralai\/mistral-large/);
  const orCall = (await page.evaluate(() => globalThis.__aiCalls)).at(-1);
  assert.equal(orCall.provider, 'openrouter');
  assert.equal(orCall.body.messages[0].role, 'system');
  // GPT: its own key in Settings → AI coach → Your AIs. A wrong key says so, a good one works, then use it.
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.click('[data-sec="coach"]');
  await page.click('[data-testid="ai-row-openai"] .ai-row-h');
  assert.match(await page.textContent('[data-testid="ai-row-openai"]'), /No key/);
  await page.fill('[data-testid="ai-key-openai"]', 'sk-made-up-wrong-key-1');
  await page.click('[data-testid="ai-save-openai"]');
  await page.waitForFunction(() => /Ready/.test(document.querySelector('[data-testid="ai-row-openai"]').textContent));
  await page.click('[data-testid="ai-test-openai"]');
  await page.waitForFunction(() => /Incorrect API key/.test(document.querySelector('[data-testid="ai-said-openai"]')?.textContent || ''));
  await page.fill('[data-testid="ai-key-openai"]', 'sk-made-up-good-key-1');
  await page.click('[data-testid="ai-save-openai"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="ai-said-openai"]'));
  await page.click('[data-testid="ai-test-openai"]');
  await page.waitForFunction(() => /It works/.test(document.querySelector('[data-testid="ai-said-openai"]')?.textContent || ''));
  await page.click('[data-testid="ai-use-openai"]');
  await page.waitForFunction(() => /In use/.test(document.querySelector('[data-testid="ai-row-openai"]').textContent));
  assert.ok(!(await page.evaluate(() => globalThis.__fhStore.getItem('finance-helper.state'))).includes('sk-made-up'), 'a key is never in the data');
  await page.click('[data-testid="nav-coach"]');
  await page.fill('[data-testid="coach-input"]', 'How am I doing?');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /GPT here/.test(document.querySelector('[data-testid="coach-chat"]').textContent));
  const gptCall = (await page.evaluate(() => globalThis.__aiCalls)).at(-1);
  assert.equal(gptCall.provider, 'openai');
  assert.equal(gptCall.body.store, false);
  // Other: save the address (and key) on this computer, type the model and your prices.
  await page.click('[data-testid="coach-model-btn"]');
  await page.click('.sheet [data-testid="coach-tab-other"]');
  await page.fill('[data-testid="coach-other-url"]', 'https://api.example-ai.test/v1');
  await page.fill('[data-testid="coach-other-key"]', 'sk-made-up-key-123');
  await page.click('[data-testid="coach-save-other"]');
  await page.waitForFunction(() => /api\.example-ai\.test/.test(document.querySelector('.sheet')?.textContent || ''));
  await page.fill('[data-testid="coach-custom-model"]', 'Made-Up/Model-7B');
  await page.fill('[data-testid="coach-price-in"]', '2');
  await page.fill('[data-testid="coach-price-out"]', '8');
  await page.click('[data-testid="coach-pick-custom"]');
  await page.waitForFunction(() => /Other · Made-Up\/Model-7B/.test(document.querySelector('[data-testid="coach-model-btn"]').textContent));
  await page.fill('[data-testid="coach-input"]', 'Hello');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Other service here/.test(document.querySelector('[data-testid="coach-chat"]').textContent));
  assert.match(await page.$$eval('[data-testid="coach-used"]', (els) => els.at(-1).textContent), /≈\$1\.00[\s\S]*Made-Up\/Model-7B/);
  // Several chats: a new one starts empty, the old one stays in the list and opens again.
  await page.click('[data-testid="coach-new"]');
  await page.waitForSelector('.coach-welcome');
  assert.ok(await page.$$eval('.coach-item-b[data-act="coach-open-chat"]', (els) => els.length) >= 1);
  await page.click('.coach-item-b[data-act="coach-open-chat"]:has-text("Other service")');
  await page.waitForFunction(() => /Other service here/.test(document.querySelector('[data-testid="coach-chat"]').textContent));
  const otherCall = (await page.evaluate(() => globalThis.__aiCalls)).at(-1);
  assert.equal(otherCall.provider, 'other');
  assert.equal(otherCall.model, 'Made-Up/Model-7B');
  assert.deepEqual(Object.keys(otherCall.body).sort(), ['messages', 'model', 'tools']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log Table polish: FX move pill, subcategory pill, note autocomplete, bulk sum, fast in-place edit, and live transfer spread', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1500, height: 920 });
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    st.settings.accounts.push({ id: 'usd', name: 'USD Card', kind: 'card', currency: 'USD', opening: 500000 });
    st.settings.subcats = st.settings.subcats || [];
    if (!st.settings.subcats.some((x) => x.id === 's-cafes')) {
      st.settings.subcats.push({ id: 's-cafes', parent: 'food', name: 'Cafés & coffee', emoji: '☕' });
    }
    st.rates = {
      usd: { MDL: 17.80, EUR: 0.92 },
      sources: { mdl: { name: 'National Bank of Moldova', date: d } },
      history: { [d]: { MDL: 17.80, EUR: 0.92 } },
    };
    const now = Date.now();
    st.tx.push(
      { id: 'tp-exp', type: 'expense', date: d, category: 'food', sub: 's-cafes', account: 'wallet', currency: 'MDL', rate: 1, amount: 6500, base: 6500, note: 'Morning latte', createdAt: now, updatedAt: now },
      { id: 'tp-inc', type: 'income', date: d, category: 'salary', account: 'wallet', currency: 'MDL', rate: 1, amount: 20000, base: 20000, note: 'Bonus', createdAt: now + 1, updatedAt: now + 1 },
      { id: 'tp-fx', type: 'transfer', date: d, from: 'usd', to: 'wallet', currency: 'USD', rate: 17.8, amount: 100000, toAmount: 1770000, base: 1780000, note: '', createdAt: now + 2, updatedAt: now + 2 },
    );
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
    globalThis.localStorage.setItem('finance-helper.logview', 'table');
  });
  await page.reload();
  await page.waitForSelector('#app header.top');
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#tx-table');

  // Cross-currency Move pill, subcategory pill, and note autocomplete datalist
  assert.match(await page.textContent('[data-testid="fx-move-pill"]'), /→ 17\s700 MDL · 17,7.*vs BNM/);
  assert.match(await page.textContent('[data-testid="tbl-sub-pill"]'), /› Cafés & coffee/);
  const noteOpts = await page.$$eval('#table-note-list option', (els) => els.map((o) => o.value));
  assert.ok(noteOpts.includes('Morning latte'));

  // Enhanced bulk bar sum shows Net when both expense & income are selected
  await page.click('#tx-table tr[data-id="tp-exp"] input.sel');
  await page.click('#tx-table tr[data-id="tp-inc"] input.sel');
  await page.waitForSelector('[data-testid="bulk-sum"]');
  assert.match(await page.textContent('[data-testid="bulk-sum"]'), /Net \+135/);

  // Fast in-place note edit updates state WITHOUT rebuilding #tx-table
  await page.evaluate(() => { window.__tblRef = document.querySelector('#tx-table'); });
  const noteInput = page.locator('#tx-table tr[data-id="tp-inc"] input[data-col="note"]');
  await noteInput.fill('Quarterly bonus');
  await noteInput.dispatchEvent('change');
  await page.waitForFunction(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'tp-inc')?.note === 'Quarterly bonus');
  const sameTable = await page.evaluate(() => document.querySelector('#tx-table') === window.__tblRef);
  assert.equal(sameTable, true, 'safe inline note edit patched in place without rebuilding #tx-table');

  // Transfer sheet live FX spread vs BNM
  await page.click('[data-act="add"]');
  await page.waitForSelector('#tx-form');
  await page.click('#tx-form button[data-type="transfer"]');
  await page.selectOption('#tx-from', 'usd');
  await page.selectOption('#tx-to', 'wallet');
  await page.fill('#tx-amount', '1000');
  await page.fill('#tx-to-amount', '17500');
  await page.waitForSelector('[data-testid="tx-fx-spread"]');
  assert.match(await page.textContent('[data-testid="tx-fx-spread"]'), /Your rate: 1 USD = 17,5 MDL.*BNM: 17,8.*below BNM/);

  assert.deepEqual(errors, []);
  await context.close();
});

test('Settings → Data & backups: Test backup file verifies plain and encrypted backups without modifying state', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(`${server.url}#settings`);
  await page.waitForSelector('#app header.top');
  await page.click('[data-act="set-tab"][data-sec="data"]');
  await page.waitForSelector('[data-testid="test-backup"]');

  const beforeCount = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.length);
  const sampleBackup = JSON.stringify({
    app: 'finance-helper',
    exportedAt: '2026-12-20T09:00:00.000Z',
    version: 3,
    settings: { currency: 'MDL', accounts: [{ id: 'wallet', name: 'Wallet', currency: 'MDL', opening: 0 }], categories: [{ id: 'food', name: 'Food', type: 'expense' }], jars: [] },
    tx: [
      { id: 'bk-1', type: 'expense', date: '2026-12-01', category: 'food', account: 'wallet', currency: 'MDL', amount: 12000, base: 12000, note: 'Sample' },
      { id: 'bk-2', type: 'expense', date: '2026-12-19', category: 'food', account: 'wallet', currency: 'MDL', amount: 8000, base: 8000, note: 'Sample 2' },
    ],
  });

  // 1) Plain backup check
  await page.setInputFiles('#file-test-backup', {
    name: 'sample-plain.json',
    mimeType: 'application/json',
    buffer: Buffer.from(sampleBackup),
  });
  await page.waitForSelector('[data-testid="backup-test-result"]');
  assert.match(await page.textContent('[data-testid="backup-test-result"]'), /Plain JSON/);
  assert.match(await page.textContent('[data-testid="backup-test-result"]'), /2026-12-01 → 2026-12-19/);
  await page.click('.sheet [data-close]');

  // 2) Encrypted backup check (wrong password rejected, right password passes)
  const key = await keyFromPassword('backup-pass-2026', { iter: 100000 });
  const locked = JSON.stringify(await lockWithKey(sampleBackup, key));
  await page.setInputFiles('#file-test-backup', {
    name: 'sample-locked.json',
    mimeType: 'application/json',
    buffer: Buffer.from(locked),
  });
  await page.waitForSelector('[data-testid="tb-pin"]');
  await page.fill('[data-testid="tb-pin"]', 'wrong-pass');
  await page.click('[data-testid="tb-go"]');
  await page.waitForFunction(() => /Wrong password/i.test(document.querySelector('[data-testid="tb-msg"]')?.textContent || ''));

  await page.fill('[data-testid="tb-pin"]', 'backup-pass-2026');
  await page.click('[data-testid="tb-go"]');
  await page.waitForSelector('[data-testid="backup-test-result"]');
  assert.match(await page.textContent('[data-testid="backup-test-result"]'), /Encrypted \(password\/PIN verified\)/);

  const afterCount = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.length);
  assert.equal(afterCount, beforeCount, 'testing backups never modifies current app state');
  assert.deepEqual(errors, []);
  await context.close();
});

test('v1.215 UI & workflow: Accounts hero alignment, Table row actions/subcat/badges, Account ledger running balance, bulk Checked, and Reports FX card', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1500, height: 920 });
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');
  await page.evaluate(() => {
    const st = JSON.parse(globalThis.__fhStore.getItem('finance-helper.state'));
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    st.settings.accounts.push({ id: 'usd', name: 'USD Card', kind: 'card', currency: 'USD', start: 200000 });
    st.settings.accounts.find((a) => a.id === 'wallet').start = 100000;
    st.settings.subcats = st.settings.subcats || [];
    if (!st.settings.subcats.some((x) => x.id === 's-cafes')) st.settings.subcats.push({ id: 's-cafes', parent: 'food', name: 'Cafés & coffee', emoji: '☕' });
    if (!st.settings.subcats.some((x) => x.id === 's-groceries')) st.settings.subcats.push({ id: 's-groceries', parent: 'food', name: 'Groceries', emoji: '🛒' });
    st.rates = { usd: { MDL: 17.80, EUR: 0.92 }, sources: { mdl: { name: 'National Bank of Moldova', date: d } }, history: { [d]: { MDL: 17.80, EUR: 0.92 } } };
    const now = Date.now();
    st.tx.push(
      { id: 'v5-exp', type: 'expense', date: d, category: 'food', account: 'wallet', currency: 'MDL', rate: 1, amount: 15000, base: 15000, note: 'Linella', review: true, receipts: ['rc-1'], createdAt: now, updatedAt: now },
      { id: 'v5-ref', type: 'income', refund: true, date: d, category: 'food', account: 'wallet', currency: 'MDL', rate: 1, amount: 3000, base: 3000, note: 'Return', createdAt: now + 1, updatedAt: now + 1 },
      { id: 'v5-fx', type: 'transfer', date: d, from: 'usd', to: 'wallet', currency: 'USD', rate: 17.8, amount: 10000, toAmount: 176000, base: 178000, note: '', createdAt: now + 2, updatedAt: now + 2 },
    );
    globalThis.__fhStore.setItem('finance-helper.state', JSON.stringify(st));
    globalThis.localStorage.setItem('finance-helper.logview', 'table');
  });
  await page.reload();
  await page.waitForSelector('#app header.top');

  // 1) Accounts hero has .ah-main and .ah-split side by side (no dead-space grid push)
  await page.goto(`${server.url}#accounts`);
  await page.waitForSelector('[data-testid="acc-hero"]');
  const heroBox = await page.evaluate(() => {
    const m = document.querySelector('.acc-hero .ah-main')?.getBoundingClientRect();
    const s = document.querySelector('.acc-hero .ah-split')?.getBoundingClientRect();
    return { mLeft: m?.left, sLeft: s?.left, dy: Math.abs((m?.top || 0) - (s?.top || 0)) };
  });
  assert.ok(heroBox.sLeft > heroBox.mLeft + 100, 'Accounts hero split sits to the right of All my money');
  assert.ok(heroBox.dy < 40, 'Accounts hero columns align vertically without dead space');

  // 2) Log Table badges, clickable +sub picker, hover Duplicate, Bulk ✓ Checked, and Account ledger running balance
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#tx-table');
  assert.ok(await page.$('[data-testid="tbl-receipt-btn"]'), 'receipt pill shown');
  assert.ok(await page.$('[data-testid="tbl-refund-pill"]'), 'refund pill shown');

  // Click +sub to assign Groceries inline
  await page.click('#tx-table tr[data-id="v5-exp"] [data-testid="tbl-sub-add"]');
  await page.waitForSelector('[data-testid="sub-pop-grid"]');
  await page.click('[data-pick-sub="s-groceries"]');
  await page.waitForSelector('#tx-table tr[data-id="v5-exp"] [data-testid="tbl-sub-pill"]');
  assert.match(await page.textContent('#tx-table tr[data-id="v5-exp"] [data-testid="tbl-sub-pill"]'), /Groceries/);

  // Bulk ✓ Checked clears review flag on selected row
  await page.click('#tx-table tr[data-id="v5-exp"] input.sel');
  await page.waitForSelector('[data-testid="bulk-check"]');
  await page.click('[data-testid="bulk-check"]');
  await page.waitForFunction(() => !JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.find((t) => t.id === 'v5-exp')?.review);

  // Duplicate row via ⧉ button
  const countBeforeDup = await page.evaluate(() => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.length);
  await page.click('#tx-table tr[data-id="v5-exp"] [data-testid="row-dup"]');
  await page.waitForFunction((n) => JSON.parse(globalThis.__fhStore.getItem('finance-helper.state')).tx.length === n + 1, countBeforeDup);

  // Open Filters -> click Wallet account ledger -> Running Balance column appears
  await page.click('details.log-filters > summary, [data-testid="log-filters"] summary, summary:has-text("Filters")');
  await page.waitForSelector('[data-testid="filter-acc-wallet"]');
  await page.click('[data-testid="filter-acc-wallet"]');
  await page.waitForSelector('[data-testid="row-bal"]');
  assert.ok(await page.$('[data-testid="clear-acc-filter"]'), 'active account clear chip shown');

  // 3) Reports shows Currency exchanges card
  await page.goto(`${server.url}#reports`);
  await page.waitForSelector('[data-testid="rep-fx-exchanges"]');
  assert.match(await page.textContent('[data-testid="rep-fx-exchanges"]'), /USD → MDL/);
  assert.match(await page.textContent('[data-testid="rep-fx-exchanges"]'), /spread/);

  assert.deepEqual(errors, []);
  await context.close();
});

test('Appearance drawer & 6 signature themes switch live and persist across reload', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(server.url);
  await page.waitForSelector('[data-testid="theme-drawer-btn"]');
  await page.click('[data-testid="theme-drawer-btn"]');
  await page.waitForSelector('[data-testid="theme-drawer-grid"]');

  for (const [id, mode] of [['obsidian', 'dark'], ['aurora', 'dark'], ['velvet', 'dark'], ['linear', 'dark'], ['emerald', 'dark'], ['porcelain', 'light']]) {
    await page.click(`[data-td-theme="${id}"]`);
    const ds = await page.evaluate(() => ({ design: document.documentElement.dataset.design, theme: document.documentElement.dataset.theme }));
    assert.equal(ds.design, id);
    assert.equal(ds.theme, mode);
  }

  await page.click('[data-td-theme="aurora"]');
  await page.click('[data-td-glass="rich"]');
  await page.click('.sheet [data-close]');
  await page.reload();
  await page.waitForSelector('#app header.top');
  const after = await page.evaluate(() => ({
    design: document.documentElement.dataset.design,
    theme: document.documentElement.dataset.theme,
    glass: document.documentElement.dataset.glass,
  }));
  assert.deepEqual(after, { design: 'aurora', theme: 'dark', glass: 'rich' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('v1.217 Plan & Future studio: monthly ledger, account readiness, agenda filters, 20Y projection, plan end dates & Future Planner yearly schedule', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(server.url);
  await page.waitForSelector('#app header.top');

  // Seed realistic made-up history + recurring bills (including one short account)
  await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    const { todayISO, addMonths, addDays, monthKey } = await import('./js/dates.js');
    const today = todayISO();
    const cur = monthKey(today);
    const card = ctx.state.settings.accounts.find((a) => a.id === 'card');
    if (card) card.start = 1800000;
    ctx.state.settings.accounts.push({ id: 'billcard', name: 'Bills Card', kind: 'card', currency: 'MDL', start: 100000, color: '#6aa7ff' });
    for (const k of [1, 2, 3]) {
      const m = addMonths(cur, -k);
      ctx.state.tx.push(
        { id: `pf-in-${k}`, type: 'income', amount: 3000000, currency: 'MDL', rate: 1, base: 3000000, date: `${m}-01`, category: 'work', account: 'card', note: 'Salary', createdAt: 1, updatedAt: 1 },
        { id: `pf-ex-${k}`, type: 'expense', amount: 1500000, currency: 'MDL', rate: 1, base: 1500000, date: `${m}-10`, category: 'food', account: 'card', note: 'Groceries', createdAt: 1, updatedAt: 1 },
      );
    }
    ctx.state.recurring.push(
      { id: 'pf-rec-in', type: 'income', amount: 3000000, currency: 'MDL', account: 'card', category: 'work', note: 'Salary', every: 'month', start: addDays(today, 12), updatedAt: Date.now() },
      { id: 'pf-rec-rent', type: 'expense', amount: 800000, currency: 'MDL', account: 'billcard', category: 'home', note: 'Rent', every: 'month', start: addDays(today, 5), updatedAt: Date.now() },
    );
    ctx.commit();
  });

  // 1) Plan (#plan): monthly cashflow breakdown ledger, account readiness short alert, bill concentration, agenda filters
  await page.goto(`${server.url}#plan`);
  await page.waitForSelector('[data-testid="plan-ledger"]');
  await page.waitForSelector('[data-testid="plan-readiness"]');
  assert.match(await page.textContent('[data-testid="plan-readiness"]'), /Bills Card[\s\S]*Short/);
  await page.waitForSelector('[data-testid="plan-weeks"]');
  await page.click('[data-testid="ag-filter-bills"]');
  assert.equal(await page.getAttribute('[data-testid="ag-filter-bills"]', 'aria-pressed'), 'true');
  // Click a month row in the ledger to zoom forecast
  await page.click('[data-testid="plan-ledger"] .pl-row');
  await page.waitForSelector('[data-testid="plan-zoom"]');

  // 2) Future (#future): jump bar, KPI strip, 5Y & 20Y spans, inflation + Today's money toggle, projection table
  await page.goto(`${server.url}#future`);
  await page.waitForSelector('[data-testid="ty-jump"]');
  await page.waitForSelector('[data-testid="fu-kpis"]');
  await page.waitForSelector('[data-testid="fu-ledger"]');
  await page.click('[data-testid="fu-span-5"]');
  await page.click('[data-testid="fu-rate-8"]');
  await page.click('[data-testid="fu-infl-5"]');
  await page.waitForSelector('[data-testid="fu-real"]');
  await page.click('[data-testid="fu-real"]');
  await page.click('[data-testid="fu-invshare-80"]');
  assert.match(await page.textContent('[data-testid="fu-kpis"]'), /today's money/i);
  assert.equal(await page.locator('[data-testid="fu-ledger"] tbody tr').count(), 5);

  // 3) Your plans: create a plan, add a step with end month, verify side-by-side matrix
  await page.click('[data-testid="sp-ready-car"]');
  await page.waitForSelector('[data-testid="sp-matrix"]');
  await page.click('[data-testid="sp-span-5"]');
  assert.equal(await page.getAttribute('[data-testid="sp-span-5"]', 'aria-pressed'), 'true');
  assert.match(await page.textContent('[data-testid="sp-matrix"]'), /Side-by-side plan breakdown/);

  // 4) Future planner: jump via jump bar, add tight goal, click auto-fit, toggle Today's money, verify yearly schedule & presets
  await page.click('[data-act="ty-jump"][data-target="big-planner"]');
  await page.waitForSelector('[data-testid="life-planner"]');
  await page.waitForSelector('[data-testid="lp-presets"]');
  await page.waitForSelector('[data-testid="lp-yearly"]');
  await page.click('[data-lp-act="preset"][data-preset="balanced"]');
  await page.fill('[data-lp="name"]', 'Big Studio Goal');
  await page.fill('[data-lp="amount"]', '1200000');
  const soon = new Date();
  soon.setDate(1);
  soon.setMonth(soon.getMonth() + 6);
  await page.fill('[data-lp="month"]', `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}`);
  await page.click('[data-testid="lp-add"]');
  await page.waitForSelector('[data-testid="lp-fit-btn"]');
  await page.click('[data-testid="lp-fit-btn"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="lp-row"] .lp-status')?.classList.contains('ok'));
  await page.click('[data-testid="lp-mode-real"]');
  assert.equal(await page.getAttribute('[data-testid="lp-mode-real"]', 'aria-pressed'), 'true');

  assert.deepEqual(errors, []);
  await context.close();
});


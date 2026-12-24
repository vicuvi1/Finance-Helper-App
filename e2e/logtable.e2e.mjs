// Log → Table upgrades: the calmer row, details beside the table and what follows.
// Run: node --test e2e/logtable.e2e.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, launch, openPage } from './helpers.mjs';

let server;
let browser;
before(async () => { server = await serve(); browser = await launch(); });
after(async () => { await browser?.close(); server?.close(); });

/** Opens the Table with two made-up records typed into the new row. */
async function tableWith(size = { width: 1440, height: 900 }) {
  const o = await openPage(browser, server.url, size);
  const { page } = o;
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.click('[data-view="table"]');
  await page.waitForSelector('#tx-table');
  for (const [amount, note] of [['35', 'e2e coffee'], ['60', 'e2e taxi']]) {
    await page.fill('#tx-table tr[data-draft] [data-col="amount"]', amount);
    await page.fill('#tx-table tr[data-draft] [data-col="note"]', note);
    await page.press('#tx-table tr[data-draft] [data-col="note"]', 'Enter');
    await page.waitForFunction((n) => [...document.querySelectorAll('#tx-table tr[data-id] [data-col="note"]')].some((x) => x.value === n), note);
  }
  return o;
}

test('Log table: a calmer row and details beside the table', async () => {
  const { page, errors, context } = await tableWith();
  assert.ok(await page.$('#tx-table.by-day'), 'sorted by date: the calm look is on');
  const row = (note) => page.locator('#tx-table tr[data-id]', { has: page.locator(`[data-col="note"][value="${note}"]`) });
  assert.equal(await row('e2e coffee').locator('.dow-tag').isVisible(), false, 'no weekday pill on each row');
  assert.equal((await row('e2e coffee').locator('[data-col="type"] option:checked').textContent()).trim(), 'Spent');

  await row('e2e coffee').hover();
  await row('e2e coffee').locator('[data-testid="row-side"]').click();
  await page.waitForSelector('#tx-side');
  assert.match(await page.textContent('#tx-side'), /e2e coffee/);
  assert.equal(await row('e2e coffee').locator('td.c-type').evaluate((td) => td.offsetWidth), 0, 'Type steps aside while the panel is open');
  const fits = await page.$eval('.grid-wrap', (w) => w.scrollWidth <= w.clientWidth + 1);
  assert.ok(fits, 'the table fits next to the panel, no sideways scrolling');

  // The panel follows the row you move to, and shows an edit made in the table.
  await row('e2e taxi').locator('[data-col="note"]').click();
  await page.waitForFunction(() => /e2e taxi/.test(document.querySelector('#tx-side .txs-note')?.textContent || ''));
  await row('e2e taxi').locator('[data-col="note"]').fill('e2e taxi home');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => /e2e taxi home|e2e coffee/.test(document.querySelector('#tx-side .txs-note')?.textContent || ''));

  await page.click('[data-act="txs-close"]');
  assert.equal(await page.$('#tx-side'), null);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: on a narrow window the details button opens the full record', async () => {
  const { page, errors, context } = await tableWith({ width: 1100, height: 800 });
  const row = page.locator('#tx-table tr[data-id]').first();
  await row.hover();
  await row.locator('[data-testid="row-side"]').click();
  await page.waitForSelector('.sheet #tx-amount');
  assert.equal(await page.$('#tx-side'), null);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: F shows only the table, F or Esc brings the menu back', async () => {
  const { page, errors, context } = await tableWith();
  const menuWidth = () => page.$eval('.tabbar', (n) => n.offsetWidth);
  assert.ok(await menuWidth() > 0);
  await page.locator('h1').first().click(); // not in a box: keys are shortcuts
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.body.classList.contains('log-full'));
  assert.equal(await menuWidth(), 0, 'the menu is gone');
  assert.equal(await page.locator('#app > header.top').isVisible(), false);
  assert.match(await page.textContent('[data-testid="log-full"]'), /Exit full screen/);
  await page.click('[data-testid="log-full"]');
  assert.ok(await menuWidth() > 0, 'back to normal');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: a row gets its full dropdowns when you reach it', async () => {
  const { page, errors, context } = await tableWith();
  const sel = page.locator('#tx-table tr[data-id]').first().locator('select[data-col="category"]');
  await page.waitForFunction(() => !document.querySelector('#tx-table tr[data-id] select[data-lazy]'));
  assert.ok(await sel.locator('option').count() > 3, 'every category can be picked');
  const other = await sel.locator('option').nth(2).getAttribute('value');
  await sel.selectOption(other);
  await page.waitForFunction((v) => document.querySelector('#tx-table tr[data-id] select[data-col="category"]')?.value === v, other);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: one smart line fills the new row and Enter saves it', async () => {
  const { page, errors, context } = await tableWith();
  const note = page.locator('#tx-table tr[data-draft] [data-col="note"]');
  await note.click();
  await note.pressSequentially('45 e2e bagel yesterday');
  await page.waitForSelector('[data-testid="smart-hint"]');
  assert.equal(await page.inputValue('#tx-table tr[data-draft] [data-col="amount"]'), '45');
  assert.match(await page.textContent('[data-testid="smart-hint"]'), /e2e bagel/);
  await page.keyboard.press('Enter');
  const row = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e bagel"]') });
  await row.waitFor();
  const today = await page.inputValue('#tx-table tr[data-draft] [data-col="date"]');
  assert.ok((await row.getAttribute('data-date')) < today, 'it went on yesterday');
  assert.equal(await note.inputValue(), '', 'the line is empty again');

  // A note without a number stays a note; Esc takes the filled boxes back.
  await note.pressSequentially('12 e2e tea');
  await page.waitForSelector('[data-testid="smart-hint"]');
  await page.keyboard.press('Escape');
  assert.equal(await page.$('[data-testid="smart-hint"]'), null);
  assert.equal(await page.inputValue('#tx-table tr[data-draft] [data-col="amount"]'), '');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: it finishes your sentence from what you logged before', async () => {
  const { page, errors, context } = await tableWith();
  // Log "e2e coffee" a second time, so it is a usual one.
  await page.fill('#tx-table tr[data-draft] [data-col="amount"]', '35');
  await page.fill('#tx-table tr[data-draft] [data-col="note"]', 'e2e coffee');
  await page.press('#tx-table tr[data-draft] [data-col="note"]', 'Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('#tx-table tr[data-id] [data-col="note"]')].filter((x) => x.value === 'e2e coffee').length === 2);
  const note = page.locator('#tx-table tr[data-draft] [data-col="note"]');
  await note.click();
  await note.pressSequentially('e2e c');
  await page.waitForSelector('[data-testid="smart-hint"]');
  assert.match(await page.textContent('[data-testid="smart-hint"]'), /e2e coffee[\s\S]*Tab/);
  await page.keyboard.press('Tab');
  assert.equal(await note.inputValue(), 'e2e coffee');
  assert.equal(await page.inputValue('#tx-table tr[data-draft] [data-col="amount"]'), '35');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('#tx-table tr[data-id] [data-col="note"]')].filter((x) => x.value === 'e2e coffee').length === 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: the account you pay a shop with fills itself', async () => {
  const { page, errors, context } = await tableWith();
  const draft = (col) => page.locator(`#tx-table tr[data-draft] [data-col="${col}"]`);
  const accounts = await draft('account').locator('option').evaluateAll((os) => os.map((o) => o.value));
  const start = await draft('account').inputValue();
  const other = accounts.find((a) => a !== start);
  // Twice "e2e kiosk" from the other account: a habit.
  for (let i = 0; i < 2; i++) {
    await draft('account').selectOption(other);
    await draft('amount').fill('20');
    await draft('note').fill('e2e kiosk');
    await draft('note').press('Enter');
    await page.waitForFunction((n) => [...document.querySelectorAll('#tx-table tr[data-id] [data-col="note"]')].filter((x) => x.value === 'e2e kiosk').length === n, i + 1);
  }
  await draft('account').selectOption(start);
  await draft('note').fill('e2e taxi'); await draft('note').blur(); // a row of its own: the picked account stays
  assert.equal(await draft('account').inputValue(), start);
  await draft('note').fill(''); await draft('amount').fill('60'); await draft('note').fill('e2e taxi'); await draft('note').press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('#tx-table tr[data-id] [data-col="note"]')].filter((x) => x.value === 'e2e taxi').length === 2);
  // A fresh row: typing the shop brings its account.
  await draft('note').fill('e2e kiosk');
  await draft('note').blur();
  assert.equal(await draft('account').inputValue(), other);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: "Likely now" offers what you log on this weekday, one tap logs it', async () => {
  const { page, errors, context } = await tableWith();
  const draft = (col) => page.locator(`#tx-table tr[data-draft] [data-col="${col}"]`);
  const today = await draft('date').inputValue();
  const back = (n) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
  for (const n of [7, 14]) {
    await draft('date').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, back(n));
    await draft('amount').fill('6');
    await draft('note').fill('e2e tram');
    await draft('note').press('Enter');
    await page.waitForTimeout(150);
  }
  await page.reload();
  await page.waitForSelector('#tx-table');
  const chip = page.locator('[data-testid="likely-row"] .likely-chip', { hasText: 'e2e tram' });
  await chip.waitFor();
  await chip.click();
  await page.waitForSelector(`#tx-table tr[data-id][data-date="${today}"] [data-col="note"][value="e2e tram"]`);
  assert.equal(await page.locator('.likely-chip', { hasText: 'e2e tram' }).count(), 0, 'logged today: not offered again');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: a date being typed is saved once, when you leave the box', async () => {
  const { page, errors, context } = await tableWith();
  const id = await page.locator('#tx-table tr[data-id]').first().getAttribute('data-id');
  const date = page.locator(`#tx-table tr[data-id="${id}"] [data-col="date"]`);
  const saved = () => page.evaluate(async (id) => {
    const { ctx } = await import('./js/ctx.js');
    return ctx.state.tx.find((t) => t.id === id)?.date;
  }, id);
  const was = await saved();
  await date.focus();
  // The browser reports the half-typed date ("1" of "12") as a change: it must not be saved yet.
  await page.keyboard.press('1');
  const half = await date.inputValue();
  assert.notEqual(half, was, 'the box shows the half-typed date');
  assert.equal(await saved(), was, 'but nothing is saved while you type');
  const typed = half;
  await date.blur();
  await page.waitForFunction(async ([id, d]) => (await import('./js/ctx.js')).ctx.state.tx.find((t) => t.id === id)?.date === d, [id, typed]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: a whole day in one line, added together and undone together', async () => {
  const { page, errors, context } = await tableWith();
  const rows = () => page.locator('#tx-table tr[data-id]').count();
  const n = await rows();
  const note = page.locator('#tx-table tr[data-draft] [data-col="note"]');
  await note.click();
  await note.pressSequentially('e2e tea 12, e2e bun 8, 30 e2e soup');
  await page.waitForFunction(() => /3 records/.test(document.querySelector('[data-testid="smart-hint"]')?.textContent || ''));
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => document.querySelectorAll('#tx-table tr[data-id]').length === n + 3, n);
  for (const w of ['e2e tea', 'e2e bun', 'e2e soup']) assert.equal(await page.locator(`#tx-table tr[data-id] [data-col="note"][value="${w}"]`).count(), 1);
  await page.locator('h1').first().click();
  await page.keyboard.press('Control+z');
  await page.waitForFunction((n) => document.querySelectorAll('#tx-table tr[data-id]').length === n, n);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: another currency typed in the amount box is converted and the original kept', async () => {
  const { page, errors, context } = await tableWith();
  await page.evaluate(async () => { const { ctx } = await import('./js/ctx.js'); ctx.state.rates = { ...(ctx.state.rates || {}), usd: { USD: 1, MDL: 17.5, EUR: 0.9 } }; });
  const id = await page.locator('#tx-table tr[data-id]').first().getAttribute('data-id');
  const amount = page.locator(`#tx-table tr[data-id="${id}"] [data-col="amount"]`);
  await amount.fill('20 usd');
  await amount.press('Tab');
  const rec = async () => page.evaluate(async (id) => { const { ctx } = await import('./js/ctx.js'); const t = ctx.state.tx.find((x) => x.id === id); return { amount: t.amount, currency: t.currency, orig: t.orig }; }, id);
  await page.waitForFunction(async (id) => !!(await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id)?.orig, id);
  const r = await rec();
  assert.equal(r.amount, 35000, '20 USD at 17.5');
  assert.equal(r.currency, 'MDL');
  assert.deepEqual({ amount: r.orig.amount, currency: r.orig.currency }, { amount: 2000, currency: 'USD' });

  // The new row takes it too.
  await page.fill('#tx-table tr[data-draft] [data-col="amount"]', '10€');
  await page.fill('#tx-table tr[data-draft] [data-col="note"]', 'e2e euro snack');
  await page.press('#tx-table tr[data-draft] [data-col="note"]', 'Enter');
  await page.waitForFunction(async () => (await import('./js/ctx.js')).ctx.state.tx.some((x) => x.note === 'e2e euro snack' && x.orig?.currency === 'EUR' && x.currency === 'MDL' && x.amount > 15000));
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: your own shortcut logs a whole record from one word', async () => {
  const { page, errors, context } = await tableWith();
  const row = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e coffee"]') });
  await row.hover();
  await row.locator('[data-testid="row-side"]').click();
  await page.click('[data-testid="txs-shortcut"]');
  await page.fill('[data-testid="sc-key"]', 'k');
  await page.click('[data-testid="sc-save"]');
  await page.click('[data-act="txs-close"]');
  const note = page.locator('#tx-table tr[data-draft] [data-col="note"]');
  await note.click();
  await note.pressSequentially('k');
  await page.waitForFunction(() => /e2e coffee[\s\S]*Enter/.test(document.querySelector('[data-testid="smart-hint"]')?.textContent || ''));
  await page.keyboard.press('Enter');
  await page.waitForFunction(async () => (await import('./js/ctx.js')).ctx.state.tx.filter((t) => t.note === 'e2e coffee' && t.amount === 3500).length === 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: category search with the mouse, number keys, and a day typed in words', async () => {
  const { page, errors, context } = await tableWith();
  const row = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e taxi"]') });
  const id = await row.getAttribute('data-id');
  const rec = () => page.evaluate(async (id) => { const t = (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id); return { category: t.category, date: t.date }; }, id);
  const cat = page.locator(`#tx-table tr[data-id="${id}"] select[data-col="category"]`);
  const was = (await rec()).category;

  // A click opens the small search, not the long list; two letters and Enter pick.
  await cat.click();
  await page.waitForSelector('[data-testid="gx-pop"]');
  await page.keyboard.type('tr');
  await page.keyboard.press('Enter');
  await page.waitForFunction(async ([id, was]) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).category !== was, [id, was]);
  const picked = (await rec()).category;
  assert.match(await cat.locator('option:checked').textContent(), /tr/i);

  // The cell is still the active one: 1 sets your most used category at once.
  const top = await page.evaluate(async () => (await import('./js/logsmart.js')).topCategories((await import('./js/ctx.js')).ctx.state, 'expense', { today: '2999-01-01', days: 999999 })[0]);
  await page.keyboard.press('1');
  await page.waitForFunction(async ([id, top]) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).category === top, [id, top]);
  assert.ok(top && picked);

  // The date cell: move there with the arrow keys and type a day.
  const today = (await rec()).date;
  const cols = await page.locator(`#tx-table tr[data-id="${id}"] td`).evaluateAll((tds) => tds.filter((td) => td.querySelector('[data-col]') && td.offsetWidth).map((td) => td.querySelector('[data-col]').dataset.col));
  for (let i = cols.indexOf('category'); i > cols.indexOf('date'); i--) await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('yesterday');
  await page.waitForSelector('[data-testid="gx-day"]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(async ([id, today]) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).date < today, [id, today]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: a bill due this month shows in grey and one tap logs it', async () => {
  const { page, errors, context } = await tableWith();
  await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    const s = ctx.state;
    const today = document.querySelector('#tx-table tr[data-draft] [data-col="date"]').value;
    s.recurring = [...(s.recurring || []), { id: 'e2e-net', type: 'expense', amount: 25000, currency: s.settings.currency, account: s.settings.accounts[0].id, category: s.settings.categories.find((c) => c.type === 'expense').id, note: 'e2e internet', every: 'month', start: today, updatedAt: Date.now() }];
    ctx.commit();
  });
  const ghost = page.locator('[data-testid="ghost-row"]', { hasText: 'e2e internet' });
  await ghost.waitFor();
  assert.match(await ghost.textContent(), /due today/);
  await ghost.locator('[data-testid="ghost-log"]').click();
  await page.waitForSelector('#tx-table tr[data-id] [data-col="note"][value="e2e internet"]');
  assert.equal(await page.locator('[data-testid="ghost-row"]').count(), 0, 'logged: the grey row is gone');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: a quiet mark on a row far above usual; "It\'s right" clears it', async () => {
  const { page, errors, context } = await tableWith();
  const draft = (col) => page.locator(`#tx-table tr[data-draft] [data-col="${col}"]`);
  for (const a of ['20', '21', '22', '900']) {
    await draft('amount').fill(a); await draft('note').fill('e2e pharmacy'); await draft('note').press('Enter');
    await page.waitForFunction((a) => [...document.querySelectorAll('#tx-table tr[data-id]')].length >= 1 && document.querySelector('#tx-table tr[data-draft] [data-col="note"]').value === '', a);
  }
  await page.evaluate(async () => { const { ctx } = await import('./js/ctx.js'); for (const t of ctx.state.tx) if (t.note === 'e2e pharmacy') t.notDupe = true; ctx.commit(); });
  const marks = page.locator('[data-testid="row-warn"]');
  await marks.first().waitFor();
  assert.equal(await marks.count(), 1, 'only the 900 one is marked');
  await marks.first().click();
  assert.match(await page.textContent('[data-testid="rw-pop"]'), /usually pay about/);
  await page.click('[data-testid="rw-ok"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="row-warn"]'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: changing one category offers the same for the others with that note', async () => {
  const { page, errors, context } = await tableWith();
  const draft = (col) => page.locator(`#tx-table tr[data-draft] [data-col="${col}"]`);
  for (let i = 0; i < 2; i++) {
    await draft('amount').fill('35'); await draft('note').fill('e2e coffee'); await draft('note').press('Enter');
    await page.waitForFunction((n) => [...document.querySelectorAll('#tx-table tr[data-id] [data-col="note"]')].filter((x) => x.value === 'e2e coffee').length === n, i + 2);
  }
  const cats = () => page.evaluate(async () => (await import('./js/ctx.js')).ctx.state.tx.filter((t) => t.note === 'e2e coffee').map((t) => t.category));
  const was = (await cats())[0];
  const sel = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e coffee"]') }).first().locator('select[data-col="category"]');
  await sel.focus();
  const other = await sel.locator('option').evaluateAll((os, was) => os.map((o) => o.value).find((v) => v && v !== was), was);
  await sel.selectOption(other);
  const btn = page.locator('#toast button', { hasText: 'Change all 2' });
  await btn.waitFor();
  await btn.click();
  await page.waitForFunction(async (c) => (await import('./js/ctx.js')).ctx.state.tx.filter((t) => t.note === 'e2e coffee').every((t) => t.category === c), other);
  assert.ok((await page.evaluate(async () => (await import('./js/ctx.js')).ctx.state.settings.rules || [])).some((r) => r.match === 'e2e coffee' && r.category === other), 'the next ones go there too');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log: find and replace shows what would change, then changes it', async () => {
  const { page, errors, context } = await tableWith();
  await page.click('[data-testid="log-more"] summary');
  await page.click('[data-testid="find-replace"]');
  await page.fill('[data-testid="fr-find"]', 'e2e');
  await page.fill('[data-testid="fr-to"]', 'made-up');
  await page.waitForFunction(() => /Replace in 2 records/.test(document.querySelector('[data-testid="fr-go"]')?.textContent || ''));
  assert.match(await page.textContent('[data-testid="fr-out"]'), /made-up coffee/);
  assert.equal(await page.locator('#tx-table [data-col="note"][value="e2e coffee"]').count(), 1, 'nothing changed yet');
  await page.click('[data-testid="fr-go"]');
  await page.waitForSelector('#tx-table [data-col="note"][value="made-up coffee"]');
  await page.waitForSelector('#tx-table [data-col="note"][value="made-up taxi"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: split a record in place', async () => {
  const { page, errors, context } = await tableWith();
  const row = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e taxi"]') });
  const id = await row.getAttribute('data-id');
  await row.hover();
  await row.locator('[data-testid="row-split"]').click();
  const ed = page.locator('[data-testid="split-edit"]');
  await ed.waitFor();
  await ed.locator('[data-sp="amt"][data-i="0"]').fill('45');
  await ed.locator('[data-sp="amt"][data-i="0"]').press('Tab');
  assert.equal(await ed.locator('[data-sp="amt"][data-i="1"]').inputValue(), '15', 'the last line takes what is left');
  assert.match(await page.textContent('[data-testid="split-left"]'), /Adds up/);
  await page.click('[data-testid="split-save"]');
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((t) => t.id === id)?.splits?.length === 2, id);
  const t = await page.evaluate(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id), id);
  assert.deepEqual(t.splits.map((l) => l.amount), [4500, 1500]);
  assert.equal(t.amount, 6000);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: two ticked rows (out of one account, into another) become one move', async () => {
  const { page, errors, context } = await tableWith();
  const draft = (col) => page.locator(`#tx-table tr[data-draft] [data-col="${col}"]`);
  const accounts = await draft('account').locator('option').evaluateAll((os) => os.map((o) => o.value));
  await draft('amount').fill('500'); await draft('note').fill('e2e out'); await draft('note').press('Enter');
  await page.waitForSelector('#tx-table [data-col="note"][value="e2e out"]');
  await draft('type').selectOption('income');
  await draft('account').selectOption(accounts[1]);
  await draft('amount').fill('500'); await draft('note').fill('e2e in'); await draft('note').press('Enter');
  await page.waitForSelector('#tx-table [data-col="note"][value="e2e in"]');
  for (const n of ['e2e out', 'e2e in']) await page.locator('#tx-table tr[data-id]', { has: page.locator(`[data-col="note"][value="${n}"]`) }).locator('input.sel').check();
  await page.click('[data-testid="bulk-join"]');
  await page.waitForFunction(async () => { const tx = (await import('./js/ctx.js')).ctx.state.tx; return tx.some((t) => t.type === 'transfer' && t.amount === 50000) && !tx.some((t) => t.note === 'e2e out' || t.note === 'e2e in'); });
  const mv = await page.evaluate(async () => (await import('./js/ctx.js')).ctx.state.tx.find((t) => t.type === 'transfer'));
  assert.equal(mv.to, accounts[1]);
  assert.match(mv.note, /e2e out · e2e in/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: pull the corner of a cell down to copy it to the rows below', async () => {
  const { page, errors, context } = await tableWith();
  const rows = page.locator('#tx-table tr[data-id]');
  const first = rows.nth(0);
  const second = rows.nth(1);
  const top = await first.locator('[data-col="note"]').inputValue();
  // Make the note cell the active one (Esc leaves its box), then drag the corner square onto the next row.
  await first.locator('[data-col="note"]').click();
  await page.keyboard.press('Escape');
  // The square is redrawn whenever the table is: read its place once it has settled.
  await page.waitForSelector('[data-testid="gx-fill"]');
  await page.waitForTimeout(250);
  const hb = await page.evaluate(() => { const r = document.querySelector('[data-testid="gx-fill"]').getBoundingClientRect(); return { x: r.x, y: r.y }; });
  const sb = await second.boundingBox();
  await page.mouse.move(hb.x + 4, hb.y + 4);
  await page.mouse.down();
  await page.mouse.move(hb.x + 4, sb.y + sb.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction((v) => [...document.querySelectorAll('#tx-table tr[data-id] [data-col="note"]')].filter((x) => x.value === v).length === 2, top);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: match with the bank shows what is still to find and remembers ticked rows', async () => {
  const { page, errors, context } = await tableWith();
  await page.click('[data-testid="log-more"] summary');
  await page.click('[data-testid="bank-match"]');
  await page.waitForSelector('[data-testid="bank-bar"]');
  const acc = await page.evaluate(async () => (await import('./js/ctx.js')).ctx.state.tx[0].account);
  await page.selectOption('#bm-acc', acc);
  await page.waitForSelector('[data-testid="bank-tick"]');
  const app = await page.evaluate(async (acc) => { const M = await import('./js/model.js'); const { ctx } = await import('./js/ctx.js'); return M.accountBalances(ctx.state)[acc]; }, acc);
  // The bank shows 60 less: a payment is missing here.
  await page.fill('[data-testid="bm-bank"]', String((app - 6000) / 100));
  await page.press('[data-testid="bm-bank"]', 'Enter');
  await page.waitForFunction(() => /60/.test(document.querySelector('[data-testid="bm-diff"]')?.textContent || ''));
  assert.match(await page.textContent('[data-testid="bank-bar"]'), /a payment is missing here/);
  const ticks = page.locator('[data-testid="bank-tick"]');
  const n = await ticks.count();
  assert.ok(n >= 1);
  await ticks.first().click();
  await page.waitForFunction(async () => (await import('./js/ctx.js')).ctx.state.tx.filter((t) => t.bankOk).length === 1);
  // Log the missing payment: the difference is gone.
  await page.selectOption('#tx-table tr[data-draft] [data-col="account"]', acc);
  await page.fill('#tx-table tr[data-draft] [data-col="amount"]', '60');
  await page.fill('#tx-table tr[data-draft] [data-col="note"]', 'e2e missing fee');
  await page.press('#tx-table tr[data-draft] [data-col="note"]', 'Enter');
  await page.waitForFunction(() => /balances match/.test(document.querySelector('[data-testid="bm-diff"]')?.textContent || ''));
  await page.click('[data-testid="bm-done"]');
  assert.equal(await page.$('[data-testid="bank-bar"]'), null);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: star a row and see all stars with one tap', async () => {
  const { page, errors, context } = await tableWith();
  const row = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e taxi"]') });
  await row.hover();
  await row.locator('[data-testid="row-star"]').click();
  await page.waitForFunction(async () => (await import('./js/ctx.js')).ctx.state.tx.filter((t) => t.star).length === 1);
  await page.click('[data-act="filter"][data-filter="star"]');
  await page.waitForFunction(() => document.querySelectorAll('#tx-table tr[data-id]').length === 1);
  assert.equal(await page.inputValue('#tx-table tr[data-id] [data-col="note"]'), 'e2e taxi');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: a closed month asks before a change', async () => {
  const { page, errors, context } = await tableWith();
  const id = await page.locator('#tx-table tr[data-id]').first().getAttribute('data-id');
  const month = await page.evaluate(async (id) => {
    const { ctx } = await import('./js/ctx.js');
    const t = ctx.state.tx.find((x) => x.id === id);
    ctx.state.settings.closedMonths = { ...(ctx.state.settings.closedMonths || {}), [t.date.slice(0, 7)]: Date.now() };
    ctx.commit();
    return t.date.slice(0, 7);
  }, id);
  assert.ok(month);
  const note = page.locator(`#tx-table tr[data-id="${id}"] [data-col="note"]`);
  const was = await note.inputValue();
  await note.fill('e2e changed in a closed month');
  await note.press('Tab');
  const btn = page.locator('#toast button', { hasText: 'Change it anyway' });
  await btn.waitFor();
  assert.equal(await page.evaluate(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).note, id), was, 'nothing changed yet');
  await btn.click();
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).note === 'e2e changed in a closed month', id);
  // Asked once: the next change in that month goes through.
  const again = page.locator(`#tx-table tr[data-id="${id}"] [data-col="note"]`);
  await again.fill('e2e second change');
  await again.press('Tab');
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).note === 'e2e second change', id);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: the history of one record, and taking one change back', async () => {
  const { page, errors, context } = await tableWith();
  const row = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e taxi"]') });
  const id = await row.getAttribute('data-id');
  const note = page.locator(`#tx-table tr[data-id="${id}"] [data-col="note"]`);
  await note.fill('e2e taxi to the airport');
  await note.press('Tab');
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).note === 'e2e taxi to the airport', id);
  await page.locator(`#tx-table tr[data-id="${id}"]`).hover();
  await page.locator(`#tx-table tr[data-id="${id}"] [data-testid="row-side"]`).click();
  const back = page.locator('[data-testid="txs-history"] [data-testid="txs-back"]').first();
  await back.waitFor({ timeout: 15000 });
  assert.match(await page.textContent('[data-testid="txs-history"]'), /e2e taxi to the airport/);
  await back.click();
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).note === 'e2e taxi', id);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: filter from the column title', async () => {
  const { page, errors, context } = await tableWith();
  // Give the two records different categories.
  const cats = await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    const ex = ctx.state.settings.categories.filter((c) => c.type === 'expense');
    ctx.state.tx.find((t) => t.note === 'e2e coffee').category = ex[0].id;
    ctx.state.tx.find((t) => t.note === 'e2e taxi').category = ex[1].id;
    ctx.commit();
    return [ex[0].id, ex[1].id];
  });
  await page.click('[data-testid="col-filter-category"]');
  await page.waitForSelector('[data-testid="cf-pop"]');
  await page.check(`[data-testid="cf-pop"] input[data-cf-v="${cats[1]}"]`);
  await page.waitForFunction(() => document.querySelectorAll('#tx-table tr[data-id]').length === 1);
  assert.equal(await page.inputValue('#tx-table tr[data-id] [data-col="note"]'), 'e2e taxi');
  assert.ok(await page.$('[data-testid="col-filter-category"].on'), 'the column shows it is filtered');
  await page.click('[data-testid="cf-pop"] [data-cf="close"]');
  await page.click('[data-testid="col-filter-clear"]');
  await page.waitForFunction(() => document.querySelectorAll('#tx-table tr[data-id]').length === 2);
  // Amount: at least 50.
  await page.click('[data-testid="col-filter-amount"]');
  await page.fill('#cf-min', '50');
  await page.press('#cf-min', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('#tx-table tr[data-id]').length === 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: group by shop folds the rows under each note with its total', async () => {
  const { page, errors, context } = await tableWith();
  await page.fill('#tx-table tr[data-draft] [data-col="amount"]', '40');
  await page.fill('#tx-table tr[data-draft] [data-col="note"]', 'e2e coffee');
  await page.press('#tx-table tr[data-draft] [data-col="note"]', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('#tx-table tr[data-id]').length === 3);
  await page.selectOption('[data-testid="log-group"]', 'note');
  await page.waitForSelector('[data-testid="group-row"]');
  assert.equal(await page.locator('[data-testid="group-row"]').count(), 2);
  assert.equal(await page.locator('#tx-table tr[data-id]').count(), 0, 'folded');
  const coffee = page.locator('[data-testid="group-row"]', { hasText: 'e2e coffee' });
  assert.match((await coffee.textContent()).replace(/\s+/g, ' '), /e2e coffee\s*2/);
  assert.doesNotMatch(await coffee.textContent(), /NaN/);
  assert.match(await coffee.locator('.gr-total').textContent(), /^−/, 'spending shows as a minus total');
  await coffee.locator('button').click();
  await page.waitForFunction(() => document.querySelectorAll('#tx-table tr[data-id]').length === 2);
  await page.selectOption('[data-testid="log-group"]', '');
  await page.waitForFunction(() => !document.querySelector('[data-testid="group-row"]') && document.querySelectorAll('#tx-table tr[data-id]').length === 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: the month as a strip of bars; a bar jumps to its day', async () => {
  const { page, errors, context } = await tableWith();
  const bars = page.locator('[data-testid="month-strip"] .ms-bar');
  await bars.first().waitFor();
  const today = await page.inputValue('#tx-table tr[data-draft] [data-col="date"]');
  assert.equal(await bars.count(), Number(today.slice(8)), 'one bar a day, up to today');
  const last = bars.last();
  assert.match(await last.getAttribute('title'), /95/, 'today: 35 + 60');
  await last.click();
  await page.waitForSelector(`#tx-table tr.day-row.ms-flash[data-day="${today}"]`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: selecting several cells shows their sum and average', async () => {
  const { page, errors, context } = await tableWith();
  const first = page.locator('#tx-table tr[data-id]').nth(0);
  await first.locator('[data-col="note"]').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+ArrowDown');
  const sum = page.locator('[data-testid="gx-sum"]');
  await sum.waitFor();
  assert.match(await sum.textContent(), /2 selected/);
  const text = (await page.locator('[data-testid="gx-sum"]').textContent()).replace(/\s/g, '');
  assert.ok(/95/.test(text) || /••/.test(text), `35 + 60 = 95: ${text}`);
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.$('[data-testid="gx-sum"]'), null, 'one cell: no sum');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table: thin bars behind the amounts and a colour rule of your own', async () => {
  const { page, errors, context } = await tableWith();
  const taxi = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e taxi"]') });
  const coffee = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e coffee"]') });
  assert.match(await taxi.locator('td.c-amt').getAttribute('style'), /--w:100%/, 'the biggest payment is the full bar');
  assert.match(await coffee.locator('td.c-amt').getAttribute('style'), /--w:58%/, '35 of 60');
  await page.click('[data-testid="log-more"] summary');
  await page.click('[data-testid="row-rules"]');
  await page.fill('[data-testid="rr-text"]', '50');
  await page.selectOption('[data-testid="rr-look"]', 'bold');
  await page.click('[data-testid="rr-add"]');
  await page.waitForFunction(() => /Amount over/.test(document.querySelector('[data-testid="rr-list"]')?.textContent || ''));
  await page.keyboard.press('Escape');
  await page.waitForSelector('#tx-table tr.rr-bold');
  assert.equal(await page.locator('#tx-table tr.rr-bold').count(), 1);
  assert.equal(await page.locator('#tx-table tr.rr-bold [data-col="note"]').inputValue(), 'e2e taxi');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table on a phone: two lines a record, a tap opens it, a swipe left deletes it', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 390, height: 800 });
  await page.goto(`${server.url}#log`);
  await page.waitForSelector('#app header.top');
  await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    const M = await import('./js/model.js');
    const s = ctx.state;
    const today = (await import('./js/dates.js')).todayISO();
    const base = { type: 'expense', currency: s.settings.currency, rate: 1, date: today, account: s.settings.accounts[0].id, category: s.settings.categories.find((c) => c.type === 'expense').id };
    s.tx.push({ ...base, id: M.uid(), amount: 3500, base: 3500, note: 'e2e coffee', createdAt: 1, updatedAt: 1 }, { ...base, id: M.uid(), amount: 6000, base: 6000, note: 'e2e taxi', createdAt: 2, updatedAt: 2 });
    s.settings.logView = 'table';
    try { localStorage.setItem('finance-helper.logview', 'table'); } catch {}
    ctx.commit();
  });
  await page.click('[data-testid="log-more"] > summary'); // on a phone the views are in ⋯
  await page.click('[data-view="table"]');
  const rows = page.locator('[data-testid="pt-row"]');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'no sideways scrolling');
  // A swipe left on the taxi deletes it.
  const taxi = page.locator('[data-testid="pt-row"]', { hasText: 'e2e taxi' });
  const b = await taxi.boundingBox();
  await page.mouse.move(b.x + b.width - 30, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 180, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="pt-row"]').length === 1);
  assert.equal(await page.$('.sheet #tx-amount'), null, 'the swipe did not open the record');
  // A tap opens the other one.
  await rows.first().click();
  await page.waitForSelector('.sheet #tx-amount');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Settings: the search finds a single setting and takes you to it', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(`${server.url}#settings`);
  await page.waitForSelector('#set-filter');
  await page.fill('#set-filter', 'text size');
  const hit = page.locator('[data-testid="set-hit"]', { hasText: 'Text size' });
  await hit.first().waitFor();
  await hit.first().click();
  await page.waitForSelector('.set-flash');
  assert.match(await page.textContent('.set-hero-title'), /Look/);
  assert.match(await page.textContent('.set-flash'), /Text size/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Settings: "What you changed" lists a changed setting and Reset puts it back', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(`${server.url}#settings`);
  await page.waitForSelector('#set-filter');
  await page.evaluate(async () => { const { ctx } = await import('./js/ctx.js'); ctx.state.settings.limit = { on: true, amount: 800000 }; ctx.commit(); });
  await page.click('[data-act="set-tab"][data-sec="general"]');
  const row = page.locator('[data-testid="changed-card"] li', { hasText: 'Spending limit' });
  await row.waitFor();
  await row.locator('[data-testid="setting-reset"]').click();
  await page.waitForFunction(async () => !(await import('./js/ctx.js')).ctx.state.settings.limit);
  assert.equal(await page.locator('[data-testid="changed-card"] li', { hasText: 'Spending limit' }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('AI coach: when the AI you use has no credit, the next one with a key answers and says so', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(`${server.url}#home`);
  await page.waitForSelector('#app header.top');
  await page.evaluate(async () => {
    globalThis.__asked = [];
    window.desktop = { ai: {
      status: async () => ({ claude: true, openai: false, gemini: false, openrouter: true, other: false }),
      call: async (provider, model) => {
        globalThis.__asked.push(provider);
        if (provider === 'claude') return { status: 400, json: { error: { message: 'Your credit balance is too low to access the API.' } } };
        return { status: 200, json: { model, usage: { prompt_tokens: 900, completion_tokens: 20, cost: 0.001 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Made-up answer from the second AI.' } }] } };
      },
    } };
    const { ctx } = await import('./js/ctx.js');
    ctx.state.meta.ai = { ...(ctx.state.meta.ai || {}), on: true, provider: 'claude', model: 'auto', stream: false };
    ctx.persist({ quiet: true });
    location.hash = '#coach';
  });
  await page.waitForSelector('#coach-input', { timeout: 15000 });
  await page.fill('#coach-input', 'How is my month going so far?');
  await page.press('#coach-input', 'Enter');
  await page.waitForFunction(() => /Made-up answer from the second AI/.test(document.getElementById('app').textContent), null, { timeout: 20000 });
  assert.match(await page.textContent('#app'), /Claude could not answer \(it has no credit left\), so OpenRouter answered\./);
  assert.deepEqual(await page.evaluate(() => [...new Set(globalThis.__asked)]), ['claude', 'openrouter']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('AI coach: /two asks two AIs and shows both answers and where they differ', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(`${server.url}#home`);
  await page.waitForSelector('#app header.top');
  await page.evaluate(async () => {
    window.desktop = { ai: {
      status: async () => ({ claude: true, openai: false, gemini: false, openrouter: true, other: false }),
      call: async (provider, model, body) => {
        if (provider === 'openrouter') return { status: 200, json: { model, usage: { prompt_tokens: 900, completion_tokens: 20, cost: 0.001 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Made-up second opinion: save first.' } }] } };
        const compare = JSON.stringify(body).includes('Two AIs answered the same question');
        return { status: 200, json: { stop_reason: 'end_turn', model, usage: { input_tokens: 900, output_tokens: 30 }, content: [{ type: 'text', text: compare ? 'They disagree on what comes first. Check: the loan rate.' : 'Made-up first opinion: pay the loan first.' }] } };
      },
    } };
    const { ctx } = await import('./js/ctx.js');
    ctx.state.meta.ai = { ...(ctx.state.meta.ai || {}), on: true, provider: 'claude', model: 'auto', stream: false };
    ctx.persist({ quiet: true });
    location.hash = '#coach';
  });
  await page.waitForSelector('#coach-input', { timeout: 15000 });
  await page.fill('#coach-input', '/two Pay the loan or save?');
  await page.press('#coach-input', 'Enter');
  await page.waitForSelector('[data-testid="coach-duo"]', { timeout: 20000 });
  const duo = await page.textContent('[data-testid="coach-duo"]');
  assert.match(duo, /Claude[\s\S]*pay the loan first/);
  assert.match(duo, /OpenRouter[\s\S]*save first/);
  await page.waitForFunction(() => /They disagree on what comes first/.test(document.getElementById('app').textContent));
  assert.deepEqual(errors, []);
  await context.close();
});

test('The 5-minute money meeting walks through five steps and is marked done for the week', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(`${server.url}#home`);
  await page.waitForSelector('#app header.top');
  await page.evaluate(async () => (await import('./js/ctx.js')).ctx.openMeeting());
  await page.waitForSelector('[data-testid="meeting"]');
  assert.match(await page.textContent('[data-testid="mt-kicker"]'), /1 of 5/);
  for (let k = 2; k <= 5; k++) {
    await page.click('[data-testid="mt-next"]');
    await page.waitForFunction((k) => document.querySelector('[data-testid="mt-kicker"]')?.textContent.startsWith(`${k} of 5`), k);
  }
  assert.match(await page.textContent('[data-testid="mt-next"]'), /Finish/);
  await page.click('[data-testid="mt-next"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="meeting"]'));
  assert.match(await page.evaluate(async () => (await import('./js/ctx.js')).ctx.state.meta.meetingWeek), /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('What was on the receipt: items kept with a record, and their prices over time', async () => {
  const { page, errors, context } = await tableWith();
  const row = page.locator('#tx-table tr[data-id]', { has: page.locator('[data-col="note"][value="e2e taxi"]') });
  const id = await row.getAttribute('data-id');
  await row.hover();
  await row.locator('[data-testid="row-side"]').click();
  await page.click('[data-testid="row-items"]');
  await page.fill('[data-testid="it-text"]', 'e2e milk 22.50\n2 x e2e bread 12\nno price here');
  await page.waitForFunction(() => /2 items/.test(document.querySelector('[data-testid="it-sum"]')?.textContent || ''));
  assert.match(await page.textContent('[data-testid="it-sum"]'), /No price in: no price here/);
  await page.click('[data-testid="it-save"]');
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((t) => t.id === id)?.items?.length === 2, id);
  assert.match(await page.textContent('[data-testid="txs-items"]'), /e2e milk[\s\S]*e2e bread/);
  await page.click('[data-act="txs-close"]');
  await page.click('[data-testid="log-more"] summary');
  await page.click('[data-testid="item-prices"]');
  const bread = page.locator('[data-testid="ip-list"] .ip-row', { hasText: 'e2e bread' });
  await bread.waitFor();
  assert.match((await bread.textContent()).replace(/\s+/g, ' '), /e2e bread\s*1×\s*6/, '12 for two is 6 each');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Log table fixes: a USD account converts the amount, a "loan" note stays a note, one typed digit is saved, hidden amounts edit the real number', async () => {
  const { page, errors, context } = await tableWith();
  const rec = (note) => page.evaluate(async (note) => { const t = (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.note === note); return t && { id: t.id, amount: t.amount, currency: t.currency, orig: t.orig, loan: !!t.loan, account: t.account }; }, note);
  // A dollar account, and a rate.
  await page.evaluate(async () => {
    const { ctx } = await import('./js/ctx.js');
    ctx.state.rates = { ...(ctx.state.rates || {}), usd: { USD: 1, MDL: 17.5, EUR: 0.9 } };
    ctx.state.settings.accounts.push({ id: 'e2e-usd', name: 'e2e dollars', kind: 'card', currency: 'USD', start: 0, holdings: [] });
    ctx.commit();
  });
  const coffee = await rec('e2e coffee');
  const acc = page.locator(`#tx-table tr[data-id="${coffee.id}"] select[data-col="account"]`);
  await acc.focus();
  await acc.selectOption('e2e-usd');
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).account === 'e2e-usd', coffee.id);
  const moved = await rec('e2e coffee');
  assert.equal(moved.currency, 'USD');
  assert.equal(moved.amount, 200, '35 MDL at 17.5 is 2 USD, not 35 USD');
  assert.deepEqual({ amount: moved.orig.amount, currency: moved.orig.currency }, { amount: 3500, currency: 'MDL' });

  // A note that starts with "loan" stays a note.
  const taxi = await rec('e2e taxi');
  const note = page.locator(`#tx-table tr[data-id="${taxi.id}"] [data-col="note"]`);
  await note.fill('loan payment e2e');
  await note.press('Tab');
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).note === 'loan payment e2e', taxi.id);
  assert.equal((await rec('loan payment e2e')).loan, false);

  // One digit typed over a selected amount cell is saved.
  const amt = page.locator(`#tx-table tr[data-id="${taxi.id}"] [data-col="amount"]`);
  await amt.click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('7');
  await page.keyboard.press('Enter');
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).amount === 700, taxi.id);

  // Amounts hidden: stepping into the box shows the real number; adding a digit edits it.
  await page.locator('h1').first().click();
  await page.keyboard.press('h');
  await page.waitForFunction((id) => /•/.test(document.querySelector(`#tx-table tr[data-id="${id}"] [data-col="amount"]`)?.value || ''), taxi.id);
  const hidden = page.locator(`#tx-table tr[data-id="${taxi.id}"] [data-col="amount"]`);
  await hidden.focus();
  assert.equal(await hidden.inputValue(), '7');
  await page.keyboard.press('End');
  await page.keyboard.type('5');
  await page.keyboard.press('Tab');
  await page.waitForFunction(async (id) => (await import('./js/ctx.js')).ctx.state.tx.find((x) => x.id === id).amount === 7500, taxi.id);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Settings redesign: Categories & rules is four short pages with one line per category; on a phone Settings is a list that opens each section', async () => {
  const { page, errors, context } = await openPage(browser, server.url, { width: 1440, height: 900 });
  await page.goto(`${server.url}#settings`);
  await page.waitForSelector('#set-filter');
  assert.equal(await page.locator('.set-group').count(), 5);
  await page.click('[data-act="set-tab"][data-sec="categories"]');
  await page.waitForSelector('[data-testid="cat-tabs"]');
  assert.equal(await page.locator('[data-testid="cat-tabs"] button').count(), 4);
  // One line per category; opening one shows its fields, and the line follows a rename.
  const first = page.locator('[data-testid="cat-list"] .cat-item').first();
  assert.equal(await first.locator('[data-field="name"]').isVisible(), false);
  await first.locator('summary').click();
  await first.locator('[data-field="name"]').fill('Groceries e2e');
  await first.locator('[data-field="name"]').press('Tab');
  await page.waitForFunction(() => document.querySelector('.cat-item summary .cat-i-name')?.textContent === 'Groceries e2e');
  assert.equal(await page.evaluate(async () => (await import('./js/ctx.js')).ctx.state.settings.categories.find((c) => c.type === 'expense').name), 'Groceries e2e');
  // The other pages, and a setting found by search on one of them.
  await page.click('[data-act="cat-tab"][data-tab="rules"]');
  await page.waitForSelector('#rules-card');
  await page.click('[data-act="cat-tab"][data-tab="sources"]');
  assert.equal(await page.locator('[data-testid="cat-list"]').count(), 0);
  // An old link to a merged section opens its new home.
  await page.evaluate(async () => { const { ctx } = await import('./js/ctx.js'); ctx.ui.settingsTab = 'buddy'; ctx.render(); });
  assert.match(await page.textContent('.set-hero-title'), /Extras/);
  await context.close();

  const phone = await openPage(browser, server.url, { width: 390, height: 844 });
  await phone.page.goto(`${server.url}#settings`);
  await phone.page.waitForSelector('.set-layout.set-is-list');
  assert.equal(await phone.page.isVisible('.set-body'), false, 'the phone starts with the list');
  await phone.page.click('[data-act="set-tab"][data-sec="look"]');
  await phone.page.waitForSelector('.set-layout.set-is-page .style-picker');
  assert.equal(await phone.page.isVisible('.set-nav'), false);
  assert.equal(await phone.page.locator('.set-grid h2', { hasText: /^Look$/ }).count(), 0, 'the title is said once');
  await phone.page.click('[data-testid="set-back"]');
  await phone.page.waitForSelector('.set-layout.set-is-list');
  // A link from elsewhere in the app opens the page itself.
  await phone.page.evaluate(() => { location.hash = '#home'; });
  await phone.page.waitForSelector('[data-testid="safe-card"], .safe-card, #app');
  await phone.page.evaluate(async () => { const { ctx } = await import('./js/ctx.js'); ctx.ui.settingsTab = 'saving'; location.hash = '#settings'; });
  await phone.page.waitForSelector('.set-layout.set-is-page');
  assert.match(await phone.page.textContent('.set-hero-title'), /Saving/);
  assert.deepEqual([...errors, ...phone.errors], []);
  await phone.context.close();
});

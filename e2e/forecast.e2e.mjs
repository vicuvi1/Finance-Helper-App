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
      await page.locator('.sheet .plot-tools button').first().click();
      await page.locator('.sheet.plot-wide').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.sheet:not(.plot-wide) .stress-table').waitFor();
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
      await graph.getByText('Compare from here').click();
      await graph.getByLabel('Next point').click();
      assert.equal(await points.nth(1).getAttribute('data-pin'), '');
      assert.match(await graph.locator('.line-diff').innerText(), /MDL/);
      const scrub = graph.getByLabel('Explore chart points');
      await scrub.press('End');
      assert.equal(await scrub.inputValue(),String(await points.count()-1));
      assert.ok(Number(await graph.locator('.line-selection').getAttribute('width')) > 0);
      await graph.locator('.line-low').click();
      assert.equal(await scrub.inputValue(),await graph.locator('.line-low').getAttribute('data-jump'));
      await graph.getByText('Clear comparison').click();
      assert.equal(await graph.locator('.line-selection').count(),0);
      assert.equal(await graph.locator('[data-pin]').count(), 0);
      await graph.getByLabel('Close chart details').click();
      assert.equal(await output.count(), 0);
      await graph.getByText('Explore',{exact:true}).click();
      await graph.getByText('View table').click();
      assert.equal(await graph.locator('tbody tr').count(),await points.count());
      assert.match(await graph.innerText('tbody'),/MDL/);
      await graph.getByText('Hide table').click();
      await page.evaluate(async () => (await import('./js/privacy.js')).setHidden(true));
      await graph.getByText('View table').click();
      assert.equal(await graph.locator('[data-values]').count(),0);
      assert.match(await graph.innerText('tbody'),/••••/);
      assert.doesNotMatch(await graph.innerText('tbody'),/\d MDL/);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); server.close(); }
});

test('automatic purchase previews and full-screen report charts',async()=>{
  const server=await serve();
  const browser=await launch();
  try {
    for (const width of [1366,390]) {
      const {page,context,errors}=await openPage(browser,server.url,{width,height:900});
      page.setDefaultTimeout(6000);
      await page.goto(server.url+'#plan');
      await page.waitForSelector('.plan-chart');
      await page.evaluate(async()=>{
        const {ctx}=await import('./js/ctx.js');
        ctx.state.settings.accounts.find(a=>a.id==='card').start=100000;
        ctx.render();
      });
      await page.click('.fd-buy summary');
      await page.fill('[data-fc-price]','50+1');
      await page.click('[data-act=fc-compare]');
      const suggested=page.locator('[data-act=fc-suggest]').first();
      const date=await suggested.getAttribute('data-date');
      await suggested.click();
      assert.equal(await page.inputValue('[data-fc-date]'),date);
      assert.equal(await page.locator('[data-fc-slider]').getAttribute('max'),'365');
      await page.evaluate(async()=>{
        const {ctx}=await import('./js/ctx.js');
        if(ctx.state.tx.length) throw Error('Preview changed the ledger');
        const {todayISO,addMonths}=await import('./js/dates.js');
        ctx.state.settings.emergency={essential:['food']};
        for(let i=0;i<=6;i++) {
          for(const [category,v] of [['work',i<4?1800000:1400000],['food',-300000],['fun',i<4?-600000:-200000]]) {
            ctx.state.tx.push({id:i+category,type:v>0?'income':'expense',date:addMonths(todayISO().slice(0,7),-i)+'-01',
              currency:'MDL',category,account:'card',amount:Math.abs(v),base:Math.abs(v)});
          }
        }
        location.hash='reports';
      });
      assert.match(await page.innerText('.lifestyle'),/Possible lifestyle inflation/);
      await page.click('[data-act=report-view][data-view=charts]');
      for (const mode of ['jars','detailed','flow']) {
        await page.click(`[data-act=rep-sankey-mode][data-mode=${mode}]`);
        const flow = page.getByLabel('Trace money flow');
        await flow.selectOption('0');
        assert.match(await page.innerText('.flow-reader output'),/MDL/);
        assert.ok(await page.locator('.rep-sankey-wrap .highlight').count());
        if (mode !== 'flow') {
          await flow.selectOption({index:await flow.locator('option').count()-1});
          assert.equal(await page.locator('.sankey-ribbon.highlight').count(),1);
        }
        await flow.selectOption('');
        assert.equal(await page.locator('.rep-sankey-wrap .highlight').count(),0);
      }
      assert.ok(await page.locator('.money-flow').evaluate(svg => {
        const box = svg.getBoundingClientRect();
        return [...svg.querySelectorAll('.mf-name,.mf-amt')].every(el => {
          const r = el.getBoundingClientRect();
          return r.left >= box.left - 1 && r.right <= box.right + 1;
        });
      }), 'flow labels stay within the drawing');
      for(const graph of ['.waterfall','.money-flow','.heat-year','.trend-cards']) {
        const card=page.locator('.card').filter({has:page.locator(graph)}).first();
        await card.locator('.plot-tools button').first().click();
        const wide=page.locator('.plot-wide');
        assert.equal(Math.round((await wide.boundingBox()).width),width);
        assert.equal(await page.locator('.tabbar').isVisible(),false);
        if (graph==='.waterfall') assert.ok(await wide.locator('.wf-col').evaluateAll(cols=>
          cols.every(col=>col.querySelector('.wf-k').getBoundingClientRect().top>=col.querySelector('.wf-plot').getBoundingClientRect().bottom)));
        await page.keyboard.press('Escape');
        assert.equal(await wide.count(),0);
      }
      assert.deepEqual(errors,[]);
      await context.close();
    }
  } finally { await browser.close(); server.close(); }
});

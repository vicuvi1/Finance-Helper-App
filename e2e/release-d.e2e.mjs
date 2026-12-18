import test from 'node:test';
import assert from 'node:assert/strict';
import {serve,launch,openPage} from './helpers.mjs';

test('pay calendar, recovery links, scenario comparisons and forecast review',async()=>{
  const server=await serve(),browser=await launch();
  try {
    for (const width of [1366,390]) {
      const {page,context,errors}=await openPage(browser,server.url,{width,height:900});
      page.setDefaultTimeout(6000);
      await page.goto(server.url);
      await page.waitForSelector('#app .card');
      await page.evaluate(async()=>{
        const {ctx}=await import('./js/ctx.js');
        const {todayISO,addDays,addMonths}=await import('./js/dates.js');
        const today=todayISO();
        ctx.state.settings.accounts.find(a=>a.id==='card').start=50000;
        ctx.state.settings.moneyFloor=10000;
        ctx.state.recurring=[['expense',2,60001],['income',5,150000],['expense',12,20000],['income',21,80000]].map(([type,offset,amount],i)=>({
          id:'r'+i,note:type==='expense'?'Rent':'Pay',start:addDays(today,offset),amount,currency:'MDL',account:'card',type,every:'once',category:type==='expense'?'home':'work'
        }));
        ctx.state.settings.forecastLog=[-3,-2,-1].map((i)=>{
          const month=addMonths(today.slice(0,7),i);
          return {month,from:month+(i===-2?'-15':'-01'),income:100000,spent:30000,end:50000+i*15000,at:1};
        });
        location.hash='plan';
      });
      const ledger=()=>page.evaluate(async()=>JSON.stringify((await import('./js/ctx.js')).ctx.state.tx));
      const before=await ledger();
      await page.getByTestId('plan-cycles-btn').click();
      await page.locator('[data-act=pc-month]').last().click();
      const grid=page.locator('.pc-grid');
      const day=grid.locator('button').first();
      const i=await day.getAttribute('data-n');
      assert.ok(Number(i)>0);
      assert.ok(await grid.evaluate(g=>g.scrollWidth<=g.clientWidth+1));
      await day.press('Enter');
      const slider=page.locator('[data-fc-slider]');
      assert.equal(await slider.inputValue(),i);
      await page.locator('.pc-warnings summary').click();
      await page.locator('.pc-warning').first().getByText(/Recovery/).click();
      assert.equal(await slider.inputValue(),'5');
      await page.getByTestId('plan-fc-more').locator('summary').first().click();
      await page.locator('[data-act=pc-delay][data-days="7"]').click();
      await page.getByTestId('plan-whatif-less').click();
      assert.equal(await page.locator('.pc-case').count(),3);
      await page.locator('.pc-case').last().locator('button').first().click();
      assert.equal(await slider.inputValue(),await page.locator('.pc-case').last().locator('button').first().getAttribute('data-n'));
      await page.getByTestId('plan-forecast').locator('.plot-tools button').first().click();
      await page.locator('.plot-wide .pc-scenarios').waitFor();
      await page.keyboard.press('Escape');
      await page.getByTestId('plan-accuracy').click();
      await page.locator('.pc-month summary').first().click();
      assert.equal(await page.locator('.pc-month[open] tbody tr').count(),3);
      assert.ok(await page.locator('.pc-month[open] .pc-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'review fits without horizontal scrolling');
      assert.match(await page.locator('.pc-review').innerText(),/Partial/);
      assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
      assert.equal(await ledger(),before);
      assert.deepEqual(errors,[]);
      await context.close();
    }
  } finally {await browser.close();server.close();}
});

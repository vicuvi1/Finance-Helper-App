import test from 'node:test';
import assert from 'node:assert/strict';
import {serve,launch,openPage} from './helpers.mjs';

test('Home layout and daily figures on desktop and phone', async()=>{
  const server=await serve(),browser=await launch();
  try {
    for(const width of [1366,390]){
      const {page,context,errors}=await openPage(browser,server.url,{width,height:900});
      page.setDefaultTimeout(6000);
      await page.goto(server.url+'#home');
      await page.waitForSelector('#app .top');
      await page.evaluate(async()=>{
        const {ctx}=await import('./js/ctx.js');
        const {todayISO,addDays}=await import('./js/dates.js');
        const s=ctx.state;
        s.settings.accounts.find(a=>a.id==='card').start=2000000;
        s.settings.moneyFloor=300000;
        s.tx=[{id:'demo',account:'card',type:'expense',category:'food',currency:'MDL',amount:501,date:todayISO()}];
        s.recurring=[{id:'demo-pay',account:'card',type:'income',category:'work',currency:'MDL',amount:900000,start:addDays(todayISO(),9),every:'month'}];
        ctx.render();
      });
      if(width===1366){
        assert.ok((await page.locator('.safe-hero').boundingBox()).height<340,'wallet and allowance share one row');
      }
      assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
      await page.click('[data-act=brief-edit]');
      await page.check('.brief-edit input[value=total]');
      await page.click('[data-wide=total]');
      await page.click('[data-mode=compact]');
      await page.click('[data-apply]');
      await page.waitForSelector('.overview.compact .wide');
      await page.click('[data-act=brief-switch]');
      await page.click('[data-act=brief-days][data-n="7"]');
      assert.equal(await page.locator('.overview-chart .chart-point').count(),8);
      await page.click('[data-act=brief-switch]');
      await page.waitForSelector('.overview.compact .wide');
      await page.getByTestId('safe-how').first().click();
      await page.getByTestId('allowances').locator('summary').click();
      const figures = await page.locator('.allowances tbody').innerText();
      await page.keyboard.press('Escape');
      await page.evaluate(()=>location.hash='plan');
      await page.getByTestId('plan-answer-perDay').click();
      await page.getByTestId('allowances').locator('summary').click();
      assert.equal(await page.locator('.allowances tbody').innerText(),figures);
      assert.deepEqual(errors,[]);
      await context.close();
    }
  } finally { await browser.close(); server.close(); }
});

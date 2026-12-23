import test from 'node:test';
import assert from 'node:assert/strict';
import {serve,launch,openPage} from './helpers.mjs';

test('local coach traces spending and tests purchase follow-ups without sending or saving', async()=>{
  const server=await serve(), browser=await launch();
  try {
    for (const width of [1366,390]) {
      const {page,context,errors}=await openPage(browser,server.url,{width,height:900});
      page.setDefaultTimeout(7000);
      const requests=[];
      await page.goto(server.url);
      await page.waitForSelector('#app .card');
      await page.evaluate(async()=>{
        const {ctx}=await import('./js/ctx.js');
        const {todayISO,addMonths}=await import('./js/dates.js');
        for(const [i,v] of [30000,10000].entries()) ctx.state.tx.push({
          id:'test'+i,type:'expense',category:'food',currency:'MDL',amount:v,account:'card',
          date:addMonths(todayISO().slice(0,7),-i)+'-01'});
        ctx.state.settings.accounts.find(a=>a.id==='card').start=500000;
        location.hash='coach';
      });
      const card=page.getByTestId('coach-local');
      await card.waitFor();
      // The app stamps new records with the device (editedOn) in its own time: that isn't the coach changing them.
      const ledger=()=>page.evaluate(async()=>JSON.stringify((await import('./js/ctx.js')).ctx.state.tx.map(({editedOn,...t})=>t)));
      const before=await ledger();
      await context.setOffline(true);
      page.on('request',r=>{if(r.method()==='POST') requests.push(new URL(r.url()).pathname);});
      await card.getByText('How much today?').click();
      assert.match(await card.locator('[data-calculation]').innerText(),/Available today/);
      await card.getByText('What changed?').click();
      await card.locator('summary').first().click();
      assert.equal(await card.locator('.coach-rec').count(),2);
      await card.getByText('Can I buy it?').click();
      const price=card.locator('[data-price]');
      await price.fill('500+25');
      await price.press('Enter');
      const result=card.locator('[data-result]');
      assert.match(await result.innerText(),/525\sMDL/);
      await result.getByText('In 30 days').click();
      assert.match(await result.innerText(),/Pay 7 days late/);
      assert.match(await result.innerText(),/No income is forecast/);
      await result.getByText('Try 10% less').click();
      assert.equal(await price.inputValue(),'472.50');
      assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await price.fill('-1');
      assert.equal(await result.innerText(),'');
      await card.getByText('Check price').click();
      assert.match(await result.innerText(),/positive price/);
      assert.equal(await ledger(),before);
      assert.deepEqual(requests,[]);
      assert.deepEqual(errors,[]);
      await context.close();
    }
  } finally {await browser.close();server.close();}
});

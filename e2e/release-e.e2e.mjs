import {test} from 'node:test';
import assert from 'node:assert/strict';
import {serve,launch,openPage} from './helpers.mjs';

test('Reports explorer keeps filters, traces split lines and explains selections offline',async()=>{
  const server=await serve(), browser=await launch();
  try {
    for (const width of [1366,390]) {
      const {page,context,errors}=await openPage(browser,server.url,{width,height:900});
      page.setDefaultTimeout(6000);
      await page.goto(server.url);
      await page.waitForSelector('#app .card');
      const dates=await page.evaluate(async()=>{
        const {ctx}=await import('./js/ctx.js');
        const {todayISO,addMonths}=await import('./js/dates.js');
        const now=todayISO().slice(0,7),prev=addMonths(now,-1);
        const line=(id,date,amount,extra={})=>({id,date,amount,base:amount,currency:'MDL',account:'card',category:'food',type:'expense',...extra});
        ctx.state.tx=[
          line('old',prev+'-01',12000,{note:'MARKET <sample> #old'}),
          line('past',prev+'-01',7777,{note:'Past shop'}),
          line('bakeryOld',prev+'-01',3000,{note:'Bakery',category:'fun'}),
          line('bakeryA',now+'-01',1000,{note:'Bakery',category:'fun'}),
          line('bakeryB',now+'-01',2000,{note:'Bakery',category:'fun'}),
          line('a',now+'-01',20000,{note:'Market <sample>',splits:[{amount:14000,category:'food'},{amount:6000,category:'fun'}]}),
          line('b',now+'-01',500,{type:'income',refund:true,note:'Market <sample> #return'}),
          line('w',now+'-01',55000,{account:'wallet',note:'Wallet only'}),
        ];
        for (let i=2;i<=Math.min(24,Number(todayISO().slice(8)));i+=2) {
          ctx.state.tx.push(line('t'+i,now+'-'+String(i).padStart(2,'0'),(i*931)%15000,{category:i%4===0?'food':'fun',note:'Example '+i}));
        }
        location.hash='reports';
        return {now,prev};
      });
      await page.click('[data-act=report-view][data-view=explore]');
      const panel=page.getByTestId('explorer');
      const ledger=()=>page.evaluate(async()=>JSON.stringify((await import('./js/ctx.js')).ctx.state.tx));
      const before=await ledger();
      await page.click('.report-options summary');
      await page.selectOption('#rep-acc','card');
      assert.doesNotMatch(await panel.innerText(),/Wallet only/);
      await panel.locator('[data-id=food]').first().click();
      await panel.locator('[data-mode=weekday]').click();
      await panel.locator('[data-mode=period]').click();
      assert.ok((await panel.locator('.ex-match').innerText()).includes(dates.prev));
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await context.setOffline(true);
      const posts=[];
      page.on('request',r=>{if(r.method()==='POST') posts.push(new URL(r.url()).pathname);});
      await panel.locator('[data-act=rx-explain]').click();
      assert.match(await panel.locator('.ex-story').innerText(),/matched days/);
      await panel.locator('[data-act=rx-peak]').click();
      await panel.locator('.ex-plot button[aria-pressed=true]').press('Home');
      assert.equal(await panel.locator('.ex-plot button[aria-pressed=true]').getAttribute('data-date'),dates.now+'-01');
      if (await panel.locator('.ex-plot button').count()>1) {
        await panel.getByLabel('Next bar').click();
        await panel.getByLabel('Previous bar').click();
      }
      assert.equal(await panel.locator('.ex-entry').count(),2);
      assert.match(await panel.locator('.ex-story').innerText(),/135\sMDL/);
      assert.equal(await panel.locator('sample').count(),0);
      await panel.locator('.ex-entry[data-id=a]').click();
      await page.waitForSelector('.sheet [data-testid=tx-repeat]');
      await page.keyboard.press('Escape');
      await panel.locator('.plot-tools button').first().click();
      await page.waitForSelector('.plot-wide .ex-plot');
      await panel.locator('[data-by=weekday]').click();
      await page.waitForSelector('.plot-wide .ex-plot');
      await page.keyboard.press('Escape');
      assert.equal(await page.inputValue('#rep-acc'),'card');
      await panel.getByRole('button',{name:'Shops & notes'}).click();
      const changes=panel.locator('.ex-changes');
      await changes.locator('[data-act=rx-change]').filter({hasText:'Bakery'}).click();
      assert.match(await changes.innerText(),/Purchases went from 1 to 2/);
      assert.match(await changes.innerText(),/purchase count accounts for \+30\sMDL/);
      assert.match(await changes.innerText(),/receipt size accounts for [−-]30\sMDL/);
      const past=changes.locator('[data-act=rx-change]').filter({hasText:'Past shop'});
      assert.match(await past.innerText(),/[−-]77[,.]77\sMDL/);
      await past.click();
      assert.match(await changes.innerText(),/No purchases recorded in the current period/);
      assert.match(await changes.innerText(),/No records/);
      assert.equal(await changes.locator('.ex-entry[data-id=past]').count(),1);
      const market=changes.locator('[data-act=rx-change]').filter({hasText:'Market <sample>'});
      assert.match(await market.innerText(),/75\sMDL/);
      await market.press('Enter');
      assert.match(await changes.innerText(),/Change in purchases\s+\+80\sMDL/);
      assert.match(await changes.innerText(),/Change in refunds\s+\+5\sMDL/);
      const why=changes.locator('.ex-why');
      assert.match(await why.innerText(),/1 purchase in each period/);
      assert.match(await why.innerText(),/120\sMDL to 200\sMDL/);
      assert.match(await why.innerText(),/Higher refunds reduced net spending by 5\sMDL/);
      await page.evaluate(async()=>{(await import('./js/privacy.js')).setHidden(true);});
      assert.equal(await panel.locator('.ex-why,.ex-changes').count(),0);
      await page.evaluate(async()=>{(await import('./js/privacy.js')).setHidden(false);});
      assert.equal(await changes.locator('.ex-entry').count(),4);
      assert.ok(await changes.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await changes.locator('.ex-entry[data-id=old]').click();
      await page.waitForSelector('.sheet [data-testid=tx-repeat]');
      await page.keyboard.press('Escape');
      await panel.locator('[data-act=rx-group]').filter({hasText:'Market <sample>'}).click();
      assert.equal(await changes.count(),0);
      assert.match(await panel.locator('h3').innerText(),/2 records/);
      assert.equal(await panel.locator('.ex-entry').count(),3);
      assert.match(await panel.locator('.ex-story').innerText(),/75\sMDL/);
      assert.equal(await panel.locator('sample').count(),0);
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await panel.locator('.ex-plot button').first().click();
      await panel.locator('.ex-entry[data-id=a]').first().click();
      await page.waitForSelector('.sheet [data-testid=tx-repeat]');
      await page.keyboard.press('Escape');
      assert.deepEqual(posts,[]);
      assert.equal(await ledger(),before);
      await page.evaluate(async()=>{(await import('./js/privacy.js')).setHidden(true);});
      assert.equal(await panel.locator('.ex-plot,.ex-story,.ex-entry').count(),0);
      assert.match(await panel.innerText(),/••••/);
      assert.doesNotMatch(await panel.innerHTML(),/market/i);
      assert.equal(await panel.locator('.ex-why').count(),0);
      assert.deepEqual(errors,[]);
      await context.close();
    }
  } finally {await browser.close();server.close();}
});

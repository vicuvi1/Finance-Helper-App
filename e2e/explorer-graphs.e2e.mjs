import {test} from 'node:test';
import assert from 'node:assert/strict';
import {serve,launch,openPage} from './helpers.mjs';

test('Explore links the graph, history, flows, heatmap, coach and receipts offline',async()=>{
  const server=await serve(),browser=await launch();
  try{
    for(const width of [1366,390]){
      const {page,context,errors}=await openPage(browser,server.url,{width,height:850});
      page.setDefaultTimeout(6500);
      await page.goto(server.url);
      await page.waitForSelector('#app .card');
      await page.evaluate(async()=>{
        const {ctx}=await import('./js/ctx.js');
        const {addMonths,todayISO}=await import('./js/dates.js');
        const s=ctx.state, m=todayISO().slice(0,7);
        const tx=[];
        for(let i=1;i<=13;i++)for(let j=1;j<=22;j++){
          const date=addMonths(m,-i)+'-'+String(j).padStart(2,'0');
          tx.push({id:date,date,type:'expense',category:j%2?'food':'fun',amount:(j%7+1)*1000+i,currency:'MDL',note:j%2?'Market':'Cinema',account:'card'});
        }
        tx.push({...tx[0],id:'t',type:'transfer',from:'card',to:'wallet',amount:100000});
        tx.push({...tx[1],id:'r',type:'income',refund:true,amount:9000});
        s.tx=tx;
        s.settings.categories.find(c=>c.id==='food').budget=300000;
        location.hash='reports';
      });
      await page.click('[data-view=explore]');
      await page.click('[data-act=rep-step][data-step="-1"]');
      const panel=page.getByTestId('explorer'),plot=panel.locator('.ex-plot');
      const tap=act=>panel.locator('[data-act=gx-'+act+']').first().click();
      const bars=plot.locator('button');
      await context.setOffline(true);
      assert.ok((await plot.boundingBox()).y<760);
      assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
      await panel.locator('[data-act=rx-group][data-id=food]').click();
      const compare=panel.locator('details').filter({has:page.locator('summary',{hasText:'Compare spending'})}).first();
      await compare.locator('summary').first().click();
      assert.match(await compare.innerText(),/Monthly category budget/);
      assert.doesNotMatch(await compare.innerText(),/Missing history/);
      await panel.locator('[data-act=rx-group]').first().click();
      await panel.getByText('Money flow',{exact:false}).first().click();
      assert.match(await panel.locator('.gx-box').filter({hasText:'Money flow'}).first().innerText(),/First \d+ days/);
      await panel.locator('.gx-box details summary').last().click();
      assert.equal(await panel.locator('[data-id=t]').count(),1);
      await plot.scrollIntoViewIfNeeded();
      const center=async i=>{const b=await bars.nth(i).boundingBox();return [b.x+b.width/2,b.y+b.height/2];};
      await page.mouse.move(...await center(0));
      await page.mouse.down();
      await page.mouse.move(...await center(6),{steps:8});
      await page.mouse.up();
      assert.equal(await bars.count(),7);
      await tap('pin');
      await tap('shape');
      assert.equal(await plot.locator('.gx-line').count(),1);
      await bars.first().click();
      assert.match(await panel.locator('.gx-pin').innerText(),/Pinned/);
      assert.equal(await panel.locator('.ex-trend > .ex-entry').count(),1);
      await tap('reset');
      assert.ok(await bars.count()>=28);
      await tap('select');
      await bars.nth(2).click();
      await bars.nth(5).click();
      assert.equal(await bars.count(),4);
      await tap('reset');
      await panel.locator('.gx-box summary').first().click();
      await panel.locator('.gx-calendar button').first().click();
      await panel.locator('.gx-calendar button').nth(2).click();
      assert.equal(await panel.locator('.ex-trend > .ex-entry').count(),2);
      await panel.locator('[data-act=rx-explain]').click();
      assert.match(await panel.locator('.ex-story').first().innerText(),/2 selected days/);
      await tap('clear');
      await tap('zoom');
      assert.ok(await bars.count()<=16);
      await bars.first().dblclick();
      assert.ok(await bars.count()>=28);
      assert.deepEqual(errors,[]);
      await context.close();
    }
  }finally{await browser.close();server.close();}
});

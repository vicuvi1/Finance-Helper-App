import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultState} from '../js/model.js';
import {phoneHomeData} from '../js/phonehome.js';

test('phone bills use the changed date and amount, including across leap day',()=>{
  const s=defaultState();
  s.recurring=[
    {id:'p',account:'card',type:'income',amount:300000,start:'2028-03-02',every:'month',currency:'MDL'},
    {id:'b',account:'card',type:'expense',amount:10000,start:'2028-03-05',every:'once',currency:'MDL',
      overrides:{'2028-03-05':{date:'2028-02-29',amount:7031}}}];
  const [bill]=phoneHomeData(s,'2028-02-27').today.bills;
  assert.equal(bill?.on,'2028-02-29');
  assert.equal(bill.amount,7031);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { spendingChanges } from '../js/decisions.js';

test('completed months cross years, net refunds and exclude transfers',()=>{
  const s=defaultState();
  s.settings.emergency={essential:['food']};
  s.tx=[['2027-12','expense',100],['2028-01','expense',201],['2028-01','income',1,true],['2028-01','transfer',500],['2028-02','expense',500]].map(([m,type,amount,refund])=>({date:m+'-01',type,amount,refund,category:'food'}));
  const c=spendingChanges(s,'2028-02-29');
  assert.equal(c.essential,200);
  assert.equal(c.rises[0].delta,100);
  assert.equal(c.small,201);
  assert.equal(c.netChange,-100);
});

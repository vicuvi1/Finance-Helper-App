import test from 'node:test';
import assert from 'node:assert/strict';
import { forecastSpan } from '../js/planmath.js';
test('inclusive reverse selection keeps internal moves apart and reconciles to the bani',()=>{
  const t={start:100,other:10,points:[{date:'2028-02-29',value:0,total:110},{date:'2028-03-01',value:-1,total:109}],
    events:[{date:'2028-02-29',amount:-100,all:0},{date:'2028-03-01',amount:11,all:11}]};
  assert.deepEqual(forecastSpan(t,1,0),{incoming:11,out:12,moves:-100,net:-101});
  assert.equal(forecastSpan(t,0,1,true).net,-1);
});

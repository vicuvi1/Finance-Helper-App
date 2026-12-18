import test from 'node:test';
import assert from 'node:assert/strict';
import { spendingGroups } from '../js/repdata.js';
import { defaultState, report } from '../js/model.js';

const expense=(id,date,amount,extra={})=>({id,date,amount,account:'card',currency:'MDL',category:'food',type:'expense',...extra});
const sample=()=>[
  expense('a','2028-02-29',301,{currency:'USD',base:601,splits:[{amount:100,category:'food'},{amount:201,category:'fun'}]}),
  expense('r','2028-02-29',250,{type:'income',refund:true}),
  expense('x','2028-02-28',500,{reconcile:true}),
  expense('z','2028-02-27',100,{type:'transfer'}),
  expense('l','2028-02-27',100,{loan:'id'}),
  expense('n','2028-02-27',100,{notSpending:true}),
  expense('b','2028-02-28',99,{account:'wallet'})
];
test('explorer reconciles split foreign purchases, refunds and excluded records with Reports',()=>{
  const s=defaultState(); s.tx=sample();
  const r=report(s,'2028-02-01','2028-02-29');
  for(const by of ['category','account','weekday']) {
    const result=spendingGroups(r.list,by);
    assert.deepEqual([result.purchases,result.refunds,result.net,result.count],[700,250,r.expense,3]);
    assert.equal(result.groups.reduce((sum,g)=>sum+g.net,0),450);
  }
  const result=spendingGroups(r.list.filter(t=>t.account==='card'),'category');
  assert.equal(result.groups.find(g=>g.id==='food').net,-50);
  assert.equal(result.groups.find(g=>g.id==='fun').net,401);
  assert.equal(spendingGroups([],'account').net,0);
});

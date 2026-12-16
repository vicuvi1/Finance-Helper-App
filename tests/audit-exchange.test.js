import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultState,accountBalances} from '../js/model.js';
import {checkProposal,applyProposal} from '../js/ai.js';
import {editProposal} from '../js/coachedit.js';
const day='2024-02-29';

test('exchange edits preserve both balances down to cents',()=>{
  const s=defaultState();
  s.settings.accounts=[{id:'a',name:'Dollar',currency:'USD',start:1000},{id:'b',name:'Euro',currency:'EUR',start:-901}];
  const opts={rateOf:()=>18};
  const p=checkProposal(s,'propose_move_money',{from:'Dollar',to:'Euro',amount:10,received:9,date:day,reason:'test'},opts);
  const r=editProposal(s,p,'received',901,checkProposal,opts);
  applyProposal(s,r.entry.proposal,1);
  assert.deepEqual(accountBalances(s),{a:0,b:0});
});

test('an exchange cannot be dated February 29 in a common year',()=>{
  const s=defaultState();
  s.settings.accounts=[{id:'a',name:'Cash',currency:'MDL'},{id:'b',name:'Euro',currency:'EUR'}];
  assert.equal(checkProposal(s,'propose_move_money',{from:'Cash',to:'Euro',amount:200,received:10,date:'2025-02-29',reason:'test'}).ok,false);
});

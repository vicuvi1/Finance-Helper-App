import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { runReadTool, checkProposal } from '../js/ai.js';

const today = '2028-02-27';
function example() {
  const s = defaultState();
  s.settings.moneyFloor = 10000;
  s.settings.accounts.find(a => a.id === 'card').start = 20000;
  s.recurring = [
    { id: 'p', note: 'Pay', start: '2028-02-29', type: 'income', amount: 30000 },
    { id: 'b', note: 'Rent', start: '2028-03-01', type: 'expense', amount: 10000 },
  ].map(r => ({ ...r, currency: 'MDL', account: 'card', every: 'once' }));
  return s;
}

test('purchase timing checks bills beyond payday and delays only income', () => {
  const s = example();
  const before = JSON.stringify(s);
  const result = runReadTool(s, 'purchase_timing', { price: 300 }, today);
  assert.equal(result.earliest, '2028-02-29');
  assert.equal(result.if_income_a_week_late, '2028-03-07');
  assert.equal(result.low_after_purchase, '100');
  assert.equal(runReadTool(s, 'purchase_timing', { price: 301 }, today).earliest, null);
  assert.equal(JSON.stringify(s), before);
});

test('spending explanation is in main units, including the exact divisor and deductions', () => {
  const s = example();
  const r = runReadTool(s, 'explain_spending', {}, today);
  assert.equal(r.pool, '200');
  assert.equal(r.days, 2);
  assert.equal(r.left_today, '100');
  const day = runReadTool(s, 'timeline_at', { date: '2028-03-01' }, today);
  assert.equal(day.opening, '500');
  assert.equal(day.spending_money, '400');
});

test('the coach reports missing history honestly and compares recorded months', () => {
  const s = example();
  assert.deepEqual(runReadTool(s, 'forecast_review', {}, today).months, []);
  s.settings.forecastLog = [{ month: '2028-01', from: '2028-01-01', income: 200000, spent: 100000, end: 100000 }];
  const r = runReadTool(s, 'forecast_review', {}, today);
  assert.equal(r.months[0].difference.income, '-2000');
});

test('exchange warnings keep both legs positive and flag likely repeats and overdrafts', () => {
  const s = example();
  s.settings.accounts.push({ id: 'eur', currency: 'EUR', name: 'Euro' });
  const input = { from: 'Card', to: 'Euro', date: today, amount: 300, received: 50, reason: 'test' };
  const move = x => checkProposal(s, 'propose_move_money', x, { rateOf: () => 20 });
  const first = move(input);
  assert.match(first.lines.join(' '), /negative/i);
  assert.match(first.lines.join(' '), /rate differs/i);
  s.tx.push({ ...first.proposal.tx, id: 'prior' });
  assert.match(move(input).lines.join(' '), /already/i);
  assert.equal(move({ ...input, received: -1 }).ok, false);
  assert.equal(move({ ...input, amount: 0.01, received: undefined }).ok, false);
});

test('a proposed expense flags the duplicate without writing it', () => {
  const s = example();
  const add = () => checkProposal(s, 'propose_add_record', { account: 'Card', date: today, type: 'expense', category: 'Food', amount: 220, note: 'Test shop' });
  s.tx.push({ ...add().proposal.tx, id: 'old' });
  assert.match(add().lines.join(' '), /already/i);
  assert.equal(s.tx.length, 1);
});

test('an estimated arrival stays editable and is recalculated until explicitly confirmed', async () => {
  const { editProposal, editFields } = await import('../js/coachedit.js');
  const s = example();
  s.settings.accounts.push({ id: 'eur', currency: 'EUR', name: 'Euro' });
  const input = { from: 'Card', to: 'Euro', date: today, amount: 100 };
  const opts = { rateOf: () => 20 };
  const proposal = checkProposal(s, 'propose_move_money', input, opts).proposal;
  assert.equal(editFields(s, { proposal, input }).find(f => f.key === 'received')?.value, 500);
  const next = editProposal(s, { proposal }, 'amount', 20000, checkProposal, opts).entry.proposal;
  assert.equal(next.estimated, true);
  assert.equal(next.tx.toAmount, 1000);
  assert.equal(checkProposal(s, 'propose_move_money', input).ok, false, 'no fabricated 1:1 rate');
});

test('daily briefing puts account gaps before spending advice and marks fallback paydays',()=>{
  const s=example();
  s.recurring=[{...s.recurring[1],start:'2028-02-29',amount:20001}];
  const before=JSON.stringify(s);
  const r=runReadTool(s,'daily_brief',{},today);
  assert.equal(r.priority,'bill');
  assert.equal(r.bill.gap,'0.01');
  assert.equal(r.payday_basis,'fallback');
  assert.equal(r.available_today,'0');
  assert.equal(JSON.stringify(s),before);
  const fresh=defaultState();
  assert.equal(runReadTool(fresh,'daily_brief',{},today).priority,'setup');
  assert.equal(runReadTool(example(),'daily_brief',{},today).payday_basis,'scheduled');
});

test('spending evidence compares matching days and traces net changes to split lines and refunds',()=>{
  const s=defaultState();
  const row=(id,date,amount,extra={})=>({id,date,type:'expense',category:'food',amount,currency:'MDL',account:'card',...extra});
  s.tx=[row('old','2028-02-29',300),row('split','2028-03-28',501,{note:'private note',splits:[{amount:401,category:'food'},{amount:100,category:'fun'}]}),
    row('refund','2028-03-29',51,{type:'income',refund:true}),row('late','2028-03-30',200),row('adj','2028-03-29',55,{reconcile:true})];
  const r=runReadTool(s,'spending_evidence',{},'2028-03-31');
  assert.deepEqual([r.days,r.current,r.previous,r.change],[29,'4.50','3','1.50']);
  const food=r.categories.find(x=>x.id==='food');
  assert.equal(food.change,'0.50');
  assert.deepEqual(food.records.map(x=>x.amount),['4.01','-0.51','3']);
  assert.doesNotMatch(JSON.stringify(r),/private note/);
  assert.equal(runReadTool(defaultState(),'spending_evidence',{},today).change,null);
});

test('purchase follow-ups compare the requested day with late pay and report exact headroom',()=>{
  const s=example();
  const before=JSON.stringify(s);
  const ask=(date,price=300)=>runReadTool(s,'purchase_timing',{price,date},today);
  const early=ask('2028-02-29');
  assert.equal(early.selected.normal.low,'100');
  assert.equal(early.selected.late.low,'-200');
  assert.equal(early.selected.late.low_date,'2028-03-01');
  assert.equal(early.selected.max_price_both,'0');
  const later=ask('2028-03-07');
  assert.equal(later.selected.max_price_both,'300');
  assert.equal(later.selected.gap,'0');
  assert.equal(ask('2028-03-07',300.01).selected.gap,'0.01');
  for(const date of ['2028-02-26','2028-02-30','2029-02-20']) assert.ok(ask(date).error);
  assert.equal(JSON.stringify(s),before);
});

test('connected coach reads local briefing, category evidence and a dated follow-up without writing',async()=>{
  const {runTurn}=await import('../js/ai.js');
  const s=example(), before=JSON.stringify(s);
  const calls=['daily_brief','spending_evidence','purchase_timing'].map((name,i)=>({
    type:'tool_use',id:'t'+i,name,input:i===2?{date:'2028-03-07',price:300}:{}
  }));
  const sent=[];
  const res=await runTurn({state:s,today,provider:'claude',model:'claude-opus-5-6',text:'Check the date again',
    send:async body=>{
      sent.push(JSON.stringify(body.messages));
      return sent.length===1?{stop_reason:'tool_use',content:calls}:
        {stop_reason:'end_turn',content:[{type:'text',text:'I checked your forecast.'}]};
    }});
  assert.match(sent[1],/payday_basis/);
  assert.match(sent[1],/max_price_both/);
  assert.match(sent[1],/Negative amounts are refunds/);
  assert.equal(res.proposals.length,0);
  assert.equal(JSON.stringify(s),before);
});

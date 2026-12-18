// Run with node scripts/benchmark-forecast.mjs. No saved data or browser storage.
import assert from 'node:assert/strict';
import { defaultState, txInMonth, monthSummary } from '../js/model.js';
import { lineChart } from '../js/charts.js';
import { timeline } from '../js/timeline.js';
import { formatMoney } from '../js/money.js';
import { addDays } from '../js/dates.js';

const state = defaultState();
const today = '2028-03-01';
state.tx = Array.from({length:100000}, (_,i)=>({
  id:'test-'+i, date:addDays(today,-1-i%1000), account:'card', currency:'MDL',
  type:i%31===0?'income':'expense', category:i%31===0?'work':'food', amount:i%31===0?35000:901,
}));
console.time('Filter 100k');
const rows=txInMonth(state,'2028-02');
console.timeEnd('Filter 100k');
assert.equal(rows.length,2900);
assert.equal(monthSummary(state,'2028-02').net,rows.reduce((n,t)=>n+(t.type==='income'?1:-1)*t.amount,0));
console.time('Forecast from 100k');
const t=timeline(state,today,{days:365});
console.timeEnd('Forecast from 100k');
console.time('Render 366 chart points');
const svg=lineChart(t.points.map(p=>({...p,label:p.date})),v=>formatMoney(v));
console.timeEnd('Render 366 chart points');
assert.equal((svg.match(/class="chart-point"/g)||[]).length,366);

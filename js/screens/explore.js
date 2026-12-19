import {ctx,esc} from '../ctx.js';
import {addDays,daysBetween,monthKey,dowIndex,monthLabel} from '../dates.js';
import {account,category,B} from '../model.js';
import {benchmarks,payDates,payComparison,patternDays,sliceTotals,zoomDates} from '../explore.js';
import {spendingGroups,spendingTrend} from '../repdata.js';
import {countsAsIncome} from '../catshare.js';
import {allProgress} from '../budgets.js';
import {formatMoney} from '../money.js';

const money=n=>ctx.money(n);
const delta=n=>ctx.money(n,{sign:true});
const button=(act,label,extra='')=>`<button type="button" class="chip" data-act="gx-${act}" ${extra}>${label}</button>`;
const row=(label,value)=>`<div class="gx-row"><span>${esc(label)}</span><b>${value}</b></div>`;
const diff=(n,b)=>n==null||b==null?'Missing history':delta(n-b)+(b>0?' ('+Math.round((n-b)/b*100)+'%)':'');
const label=x=>x.from===x.to?x.from:x.from+' → '+x.to;

export function clearRange(rs) {
  Object.assign(rs,{window:null,picks:[],bucket:null,anchor:null,pinned:null,lineLimit:10});
}

export function selection(rs,selected,from,to) {
  const lines=selected.groups.flatMap(g=>g.lines);
  if(rs.window && (rs.window.from<from || rs.window.to>to)) clearRange(rs);
  const visible=rs.window || {from,to};
  const rows=spendingTrend(selected,visible.from,visible.to);
  const active=rows.find(x=>x.from===rs.bucket);
  const picks=rs.picks || [];
  const focus=picks.length?{from:picks[0],to:picks.at(-1),dates:picks}:active || rs.window;
  const subset=focus?lines.filter(t=>focus.dates?focus.dates.includes(t.date):t.date>=focus.from && t.date<=focus.to):lines;
  const totals=focus?spendingGroups(subset):selected;
  const title=picks.length?picks.length+' selected days':focus?label(focus):'All dates';
  return {lines,visible,rows,active,focus,subset,totals,title};
}

// A second strip shares the same dates and cursor as the net chart.
export function strips(rows) {
  const values=rows.map(x=>spendingGroups(x.lines));
  const max=values.reduce((n,v)=>Math.max(n,v.purchases,v.refunds),1);
  return `<div class="gx-strips" aria-hidden="true">${values.map(v=>`<i data-read="${esc('Bought '+money(v.purchases)+' · Refunded '+money(v.refunds))}"><i style="height:${100*v.purchases/max}%"></i><i style="height:${100*v.refunds/max}%"></i></i>`).join('')}</div>
    <div class="gx-read small muted"><span>Purchases</span><span>Refunds</span></div>`;
}

export function graphTools(rs,sel) {
  const pinned=rs.pinned;
  const pinTotal=pinned && (pinned.dates?sliceTotals(sel.lines,pinned.dates):spendingGroups(sel.lines.filter(t=>t.date>=pinned.from&&t.date<=pinned.to)));
  return `<div class="gx-tools">
    ${button('shape',rs.line?'Bars':'Line',`aria-label="Switch to ${rs.line?'bars':'line'}"`)}
    ${button('zoom','＋','aria-label="Zoom in"')}${button('reset','Reset')}
    ${button('pin',pinned?'Clear pin':'Pin range')}
    ${button('select',rs.anchor?'Pick end':'Select range',`aria-pressed="${!!rs.anchor}"`)}
    </div>${pinned?`<div class="gx-pin">Pinned · ${esc(pinned.title)} · ${pinTotal.count?money(pinTotal.net):'No records'} · Change ${diff(sel.totals.count?sel.totals.net:null,pinTotal.count?pinTotal.net:null)}</div>`:''}`;
}

export function lineOverlay(rows,low,span) {
  const points=rows.map((x,i)=>[(i+.5)*1000/rows.length,195-190*(x.net-low)/span]);
  return `<svg class="gx-line" aria-hidden="true" viewBox="0 0 1000 200" preserveAspectRatio="none"><polyline points="${points.map(p=>p.join(',')).join(' ')}" fill="none" stroke="var(--gold)" stroke-width="3" vector-effect="non-scaling-stroke"/>${points.map(([x,y])=>`<circle cx="${x}" cy="${y}" r="4" fill="var(--gold)"/>`).join('')}</svg>`;
}

function history(lines,end,pay,group,by,filtered,monthly){
  const parts=[];
  if(monthly) for(const mode of ['year',3,6,12,'best']) {
    const b=benchmarks(lines,end,mode);
    const name=mode==='year'?'Last year':mode==='best'?'Lowest recorded month'+(b.source?' · '+monthLabel(b.source,true):''):mode+'-month average';
    parts.push(row(name+' · days 1–'+b.days,b.baseline==null?'Missing history':money(b.baseline)+' · '+diff(b.current,b.baseline)));
  }
  const cycle=payComparison(lines,pay,end);
  parts.push(cycle?row('Pay cycles · '+cycle.before+' vs '+cycle.start+' · '+cycle.days+' days',diff(cycle.current,cycle.baseline)):row('Pay cycles','Two scheduled paydays needed'));
  if(monthly && !filtered && by==='category' && group){
    const limit=category(ctx.state,group.id)?.budget;
    const net=spendingGroups(lines.filter(t=>monthKey(t.date)===monthKey(end)&&t.date<=end)).net;
    parts.push(row('Monthly category budget',limit>0?money(limit)+' · '+money(limit-net)+' left':'No budget set'));
  }
  return `<details class="gx-box"><summary>Compare spending · ${esc(monthLabel(monthKey(end),true))}</summary>
    <p class="small muted">Change from the baseline to this period through ${end}. Missing months stay blank. ${monthly?'Lowest uses up to 12 prior months with records.':'Select Month for monthly comparisons.'}</p>${parts.join('')}</details>`;
}

function shopLabel(g){return g.label || 'No note';}
function paths(lines,by){
  const groups=spendingGroups(lines,by).groups;
  const max=groups.reduce((n,g)=>Math.max(n,Math.abs(g.net)),1);
  return groups.map(g=>{
    const name=by==='shop'?shopLabel(g):category(ctx.state,g.id)?.name || 'Uncategorized';
    return `<div class="gx-path" style="--portion:${100*Math.abs(g.net)/max}%"><span>${esc(name)} · ${g.count}</span><b>${money(g.net)}</b></div>`;
  }).join('');
}

export function emptyFlows(records){
  return records.some(t=>countsAsIncome(t)||t.type==='transfer')?flows([],records,null):'';
}

function flows(lines,records,comparison,dates){
  const transfers=records.filter(t=>t.type==='transfer');
  const income=new Map();
  for(const t of records.filter(countsAsIncome)) income.set(t.account,(income.get(t.account)||0)+B(t));
  const accounts=spendingGroups(lines,'account').groups;
  const accountName=id=>account(ctx.state,id)?.name || 'Unknown account';
  const live=new Set(ctx.state.tx.map(t=>t.id));
  const matched=period=>new Map(spendingGroups(period.groups.flatMap(g=>g.lines),'account').groups.map(g=>[g.id,g.net]));
  const old=comparison?matched(comparison.previous):null;
  const now=comparison?matched(comparison.current):null;
  const currencies=t=>formatMoney(t.amount,t.currency || account(ctx.state,t.from)?.currency || ctx.state.settings.currency)+' → '+
    formatMoney(t.toAmount??t.amount,account(ctx.state,t.to)?.currency || t.currency || ctx.state.settings.currency);
  const routes=new Map();
  for(const t of transfers){
    const key=JSON.stringify([t.from,t.to]);
    if(!routes.has(key)) routes.set(key,[]);
    routes.get(key).push(t);
  }
  return `<details class="gx-box"><summary>Money flow · accounts → categories → shops</summary>
    <p class="small muted">Open an account to see where spending went. Income and transfers use the report filters and dates across all spending groups.</p>
    ${old?`<p>First ${dates.days} days from ${dates.priorFrom} → ${dates.from}</p>
      ${[...new Set([...now.keys(),...old.keys()])].map(id=>row(accountName(id),
        !old.has(id)?'Current only · '+money(now.get(id)):!now.has(id)?'Previous only · '+money(old.get(id)):
        money(old.get(id))+' → '+money(now.get(id))+' · '+diff(now.get(id),old.get(id)))).join('')}
      <h4>Full selection</h4>`:''}
    ${[...income].map(([id,n])=>row("Report income → "+accountName(id),money(n))).join("")}
    ${accounts.map(g=>`<details><summary>${esc(accountName(g.id))} → ${money(g.net)}</summary>
      ${spendingGroups(g.lines).groups.map(c=>`<details><summary>${esc(category(ctx.state,c.id)?.name || 'Uncategorized')} · ${money(c.net)}</summary>${paths(c.lines,'shop')}</details>`).join('')}</details>`).join('')||'No spending recorded.'}
    <h4>Transfers · excluded from spending</h4>
    <p class="small muted">Report transfers on these dates, independent of spending group.</p>
    ${[...routes.values()].map(list=>`<details><summary>${esc(accountName(list[0].from))} → ${esc(accountName(list[0].to))} · ${list.length}</summary>
      ${list.map(t=>`<button class="ex-entry" data-act="rx-record" data-id="${esc(t.id)}" ${live.has(t.id)?'':'disabled'}>${t.date} · ${esc(currencies(t))}</button>`).join('')}</details>`).join('')||'No transfers.'}
  </details>`;
}

function calendar(rs,sel,pay,today) {
  const {from,to}=sel.visible;
  if(daysBetween(from,to)>93) return '<p class="small muted">Zoom to 94 days or fewer for the daily heatmap.</p>';
  const days=patternDays(sel.lines,from,to,pay);
  const peak=Math.max(1,...days.map(d=>Math.abs(d.net)));
  const elapsed=days.filter(d=>d.date<=today);
  const average=list=>list.length?money(Math.round(list.reduce((sum,d)=>sum+d.net,0)/list.length)):'—';
  const after=elapsed.filter(d=>pay.some(date=>daysBetween(date,d.date)>=0&&daysBetween(date,d.date)<3));
  const active=elapsed.filter(d=>d.net>0);
  const typical=active.length?active.reduce((n,d)=>n+d.net,0)/active.length:0;
  const hits=new Map();
  for(const shop of spendingGroups(sel.lines.filter(t=>t.type==='expense'&&t.date>=from&&t.date<=to),'shop').groups){
    const count=new Set(shop.lines.map(t=>t.date)).size;
    if(shop.id && count>=3)hits.set(shop.label,count);
  }
  return `<details class="gx-box" ${rs.picks?.length?'open':''}><summary>Daily patterns · select several dates</summary>
    <p class="small muted">Daily net including empty days through today. Gold marks spending, green marks refunds. A star marks scheduled pay. ! means over twice the average positive day (at least five days).</p>
    ${row('Weekday / weekend',average(elapsed.filter(d=>!d.weekend))+' / '+average(elapsed.filter(d=>d.weekend)))}
    ${after.length?row('Payday and next two days / other days',average(after)+' / '+average(elapsed.filter(d=>!after.includes(d)))):''}
    <div class="gx-calendar">${['Mo','Tu','We','Th','Fr','Sa','Su'].map(d=>'<small>'+d+'</small>').join('')}
      ${days.map((d,i)=>{
        const title=d.date+' · '+(d.recorded?money(d.net):'No records')+(d.pay?' · Payday':'');
        const spike=active.length>=5 && d.net>2*typical;
        return `<button type="button" data-act="gx-day" data-date="${d.date}" aria-label="${esc(title)}" title="${esc(title)}" aria-pressed="${!!rs.picks?.includes(d.date)}" style="${!i?'grid-column:'+(dowIndex(d.date)+1)+';':''}--tone:var(${d.net<0?'--income':'--gold'});--strength:${Math.round(42*Math.abs(d.net)/peak)}%">${d.date.endsWith('-01')||!i?'<small>'+esc(monthLabel(monthKey(d.date),true).split(' ')[0])+'</small>':''}${Number(d.date.slice(8))}${d.pay?'★':''}${spike?'!':''}</button>`;
      }).join('')}
    </div>
    ${rs.picks?.length?row(sel.title,money(sel.totals.net))+button('clear','Clear dates'):''}
    ${[...hits].slice(0,5).map(([name,n])=>row(name,n+' purchase days')).join('')}
  </details>`;
}

export function insights(rs,sel,{all,records,by,group,today,filtered,r0,comparison,dates}){
  const end=r0.to<today?r0.to:today;
  const focused=sel.focus;
  const window=focused || sel.visible;
  const inScope=t=>window.dates?window.dates.includes(t.date):t.date>=window.from && t.date<=window.to;
  const pay=payDates(ctx.state,addDays(end,-120)<sel.visible.from?addDays(end,-120):addDays(sel.visible.from,-2),end);
  const historical=group?spendingGroups(all,by).groups.find(g=>g.id===group.id)?.lines || []:all;
  const monthly=rs.preset==='month'&&!r0.searched;
  const budgets=monthly && !filtered && !focused && by==='category' && group?allProgress(ctx.state,end)
    .filter(x=>x.budget.period==='month' && x.budget.cats?.includes(group.id) && !x.budget.tags?.length):[];
  return `<div class="gx-insights">
    ${calendar(rs,sel,pay,today)}
    <details class="gx-box"><summary>${by==='shop'?'Categories':'Top shops'} · ${sel.title}</summary>${paths(sel.subset,by==='shop'?'category':'shop') || 'No records on these dates.'}</details>
    ${flows(sel.subset,records.filter(inScope),focused || comparison?.delta==null?null:comparison,dates)}
    ${!focused && !r0.searched && end>=r0.from?history(historical,end,pay,group,by,filtered,monthly):''}
    ${budgets.map(x=>row('Whole budget · '+x.budget.name,money(x.spent)+' / '+money(x.available))).join('')}
  </div>`;
}

function bars(plot){return [...plot.querySelectorAll('button')];}
function hit(plot,x){
  const all=bars(plot), box=plot.getBoundingClientRect();
  return all[Math.min(all.length-1,Math.max(0,Math.floor((x-box.left)*all.length/box.width)))];
}
function cursor(plot,button) {
  const strip=plot.parentElement.querySelector('.gx-strips');
  const index=bars(plot).indexOf(button);
  const point=strip.children[index];
  for(const el of plot.parentElement.querySelectorAll('.gx-hover')) el.classList.remove('gx-hover');
  if(point){point.classList.add('gx-hover');button.classList.add('gx-hover');}
  const read=plot.parentElement.querySelector('.gx-read');
  if(point)read.textContent=button.dataset.date+' · '+point.dataset.read;
  else read.innerHTML='<span>Purchases</span><span>Refunds</span>';
}

export function action(rs,act,el){
  const host=el.closest('.ex-panel'), plot=host?.querySelector('.ex-plot');
  if(!plot) return false;
  const {from,to}=plot.dataset;
  const selected=bars(plot).find(b=>b.dataset.date===rs.bucket);
  const pick=el.dataset.date;
  const oldY=plot.getBoundingClientRect().top;
  if(act==='gx-shape') rs.line=!rs.line;
  else if(act==='gx-pin') {
    rs.pinned=rs.pinned?null:rs.picks?.length?{dates:rs.picks.slice(),title:rs.picks.join(', ')}:
      selected?{from:selected.dataset.date,to:selected.dataset.end,title:label({from:selected.dataset.date,to:selected.dataset.end})}:
        {from,to,title:label({from,to})};
  } else if(act==='gx-select') rs.anchor=rs.anchor?null:'start';
  else if(act==='gx-day') {
    const dates=new Set(rs.picks);
    if(dates.has(pick))dates.delete(pick);else dates.add(pick);
    rs.picks=[...dates].sort();rs.bucket=null;rs.anchor=null;
  } else if(act==='gx-clear') rs.picks=[];
  else if(act==='rx-bucket' && rs.anchor && pick){
    if(rs.anchor==='start') rs.anchor={from:pick,to:el.dataset.end};
    else {
      rs.window={from:pick<rs.anchor.from?pick:rs.anchor.from,to:el.dataset.end>rs.anchor.to?el.dataset.end:rs.anchor.to};
      rs.anchor=null;rs.bucket=null;rs.picks=[];
    }
  } else if(act==='gx-zoom' || act==='gx-reset'){
    rs.window=act==='gx-reset'?null:zoomDates(from,to,pick||rs.bucket||addDays(from,Math.floor(daysBetween(from,to)/2)));
    rs.bucket=null;rs.picks=[];rs.anchor=null;
  } else return false;
  rs.lineLimit=10;
  ctx.render();
  const next=document.querySelector('.ex-panel');
  if(!next) return true;
  const btn=act==='gx-day'||act==='rx-bucket'?next.querySelector(`[data-act="${act}"][data-date="${pick}"]`):next.querySelector(`[data-act="${act}"]`);
  if(act!=='gx-day') (next.classList.contains('plot-wide')?next:window).scrollBy({top:next.querySelector('.ex-plot').getBoundingClientRect().top-oldY,behavior:'instant'});
  btn?.focus({preventScroll:true});
  return true;
}

// Delegate once because changing a selection rebuilds the report.
export function bindExplorer(rs) {
  if(typeof document==='undefined')return;
  let drag=null,lastTap=null;
  document.addEventListener('pointerdown',e=>{
    const plot=e.target.closest?.('.ex-plot');
    if(!plot || e.button!==0)return;
    drag={plot,x:e.clientX,id:e.pointerId,first:hit(plot,e.clientX)};
  });
  document.addEventListener('pointermove',e=>{
    const plot=e.target.closest?.('.ex-plot');
    if(!plot)return;
    const b=hit(plot,e.clientX);
    cursor(plot,b);
    if(drag?.plot===plot && drag.id===e.pointerId && Math.abs(drag.x-e.clientX)>6){
      const [a,z]=[drag.first.dataset.date,b.dataset.date].sort();
      for(const node of bars(plot)) node.classList.toggle('gx-brush',node.dataset.date>=a && node.dataset.date<=z);
    }
  });
  document.addEventListener('pointerout',e=>{
    const plot=e.target.closest?.('.ex-plot');
    if(plot && !plot.contains(e.relatedTarget))cursor(plot,null);
  });
  document.addEventListener('pointercancel',()=>{drag?.plot.querySelectorAll('.gx-brush').forEach(x=>x.classList.remove('gx-brush'));drag=null;});
  document.addEventListener('pointerup',e=>{
    const d=drag;drag=null;
    if(!d || e.pointerId!==d.id || !d.plot.isConnected)return;
    d.plot.querySelectorAll('.gx-brush').forEach(x=>x.classList.remove('gx-brush'));
    const last=hit(d.plot,e.clientX);
    if(last!==d.first && Math.abs(d.x-e.clientX)>6){
      lastTap=null;
      rs.anchor={from:d.first.dataset.date,to:d.first.dataset.end};
      action(rs,'rx-bucket',last);
    } else if (!rs.anchor && lastTap && e.timeStamp-lastTap.time<350 && Math.abs(e.clientX-lastTap.x)<6 && Math.abs(e.clientY-lastTap.y)<6) {
      lastTap=null;
      action(rs,'gx-reset',last);
    } else {
      lastTap=rs.anchor?null:{time:e.timeStamp,x:e.clientX,y:e.clientY};
    }
  });
  document.addEventListener('wheel',e=>{
    const plot=e.target.closest?.('.ex-plot');
    if(!plot || !e.shiftKey)return;
    e.preventDefault();
    action(rs,(e.deltaY||e.deltaX)<0?'gx-zoom':'gx-reset',hit(plot,e.clientX));
  },{passive:false});
  document.addEventListener('focusin',e=>{if(e.target.matches?.('.ex-plot button'))cursor(e.target.parentElement,e.target);});
}

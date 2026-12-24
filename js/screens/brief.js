import { ctx, esc } from '../ctx.js';
import { totalBalance } from '../model.js';
import { dailyComparison, floorAmount } from '../planmath.js';
import { safeToSpend, shortDay } from '../safespend.js';
import { runway } from '../outlook.js';
import { inboxItems } from '../inbox.js';
import { monthProgress } from '../decisions.js';
import { timeline } from '../timeline.js';
import { lineChart } from '../charts.js';
import { isMoneyHidden } from '../money.js';

const labels = {total:'All money',income:'Income',expense:'Spent',month:'Monthly net',today:'Available today',bills:'Upcoming payments',buffer:'Without new income',next:'Next step',chart:'Cash forecast'};
export const reportNames={overview:'Overview',explore:'Spending explorer',charts:'Charts',details:'Details',all:'All reports'};
const modes = ['compact','comfortable','detailed'];
const device = () => matchMedia('(max-width:600px)').matches ? 'phone' : 'desktop';
function layout() {
  const phone = device()==='phone';
  const saved = ctx.state.meta?.overviews?.[device()] || {};
  const slot = saved.slot===1 ? 1 : 0;
  const config = saved[slot] || {};
  const defaults = slot ? ['month','buffer','chart'] : ctx.state.meta?.brief ?? (phone ? [] : ['total','income','expense','month']);
  const keys = Array.isArray(config.keys) ? config.keys : defaults;
  return {slot, keys:[...new Set(keys)].filter(k=>Object.hasOwn(labels,k)), wide:config.wide || [], height:config.height || 210,
    mode:modes.includes(config.mode)?config.mode:'comfortable'};
}

/** Your pinned reports, the other layout, Customize. On a phone they wait at the end of Home (app.js). */
export function briefControls(phone=false) {
  const {state}=ctx;
  if(!state.tx.length) return '';
  const {slot}=layout();
  const pins=Object.keys(reportNames).filter(k=>state.meta?.reportPins?.includes(k));
  const inner=`${pins.map(k=>`<button class="chip" data-act="brief-report" data-view="${k}">★ ${reportNames[k]}</button>`).join('')}<button class="card-link" data-act="brief-switch" title="Switch layout">${slot?'Daily':'Planning'} view ↗</button>
    <button class="card-link" data-act="brief-edit">Customize overview</button>`;
  return phone?inner:`<div class="overview-controls">${inner}</div>`;
}

export function brief(today,phone=false) {
  const {state,money} = ctx;
  if (!state.tx.length) return '';
  const {slot,keys,wide,mode,height}=layout();
  const controls=phone?'':briefControls();
  if (!keys.length) return controls;
  const s=safeToSpend(state,today);
  const m=monthProgress(state,today);
  const balance=totalBalance(state);
  const r=keys.includes('buffer')?runway(state,today):null;
  const count=keys.includes('next')?inboxItems(state,today).length:0;
  const info = {
    income:[money(m.income),'Received this month','reports'],
    expense:[money(m.expense),'After refunds this month','reports'],
    total:[money(balance.total),balance.missing.length?'Missing rates · partial total':'Across accounts','accounts'],
    today:[money(s.pool<=0?0:Math.max(0,s.leftToday)),'After spending and limits','plan'],
    month:[money(m.net),m.change==null?'No prior comparison':money(m.change,{sign:true})+' vs last month · days 1–'+m.days,'reports'],
    bills:[money(s.billsTotal),'Before '+shortDay(s.payday),'plan'],
    buffer:[r?.months == null ? 'No estimate' : r.months+(r.more ? '+' : '')+' months','At projected spending','journey'],
    next:s.short ? ['Cover '+money(s.short),'Gap before payday','plan'] :
      count ? [count+' to review','Check incoming records','tocheck'] : ['Review plans','Check the lowest balance','plan']
  };
  const tile=k=>{
    if(k==='chart'){
      const days=[7,30,90].includes(ctx.ui.briefDays)?ctx.ui.briefDays:30;
      const floor=floorAmount(state,today);
      const t=timeline(state,today,{days,keep:floor});
      const pts=t.points.map(p=>({value:p.value,date:p.date,label:shortDay(p.date)}));
      return `<section class="card overview-chart"><h2>Cash forecast</h2>
        <div class="chips">${[7,30,90].map(n=>`<button class="chip" data-act="brief-days" data-n="${n}" aria-pressed="${n===days}">${n}D</button>`).join('')}</div>
        ${lineChart(pts,money,{label:'Home spending money',height,yAxis:true,floor:floor>0?{value:floor,label:'Floor'}:null})}
        <a class="card-link" href="#plan">Low of ${money(t.low.value)} on ${shortDay(t.low.date)} · Open Plan ›</a></section>`;
    }
    const [value,note,page]=info[k];
    return `<a class="overview-tile${wide.includes(k)?' wide':''}" data-k="${k}" href="#${page}"><span>${labels[k]} <i aria-hidden="true">↗</i></span><strong>${esc(value)}</strong>
      <small>${esc(note)}</small>${mode==='detailed' && k==='bills'?s.bills.slice(0,3).map(b=>`<small>${esc(b.label)} · ${money(b.amount)}</small>`).join(''):''}</a>`;
  };
  const due=s.bills.slice().sort((a,b)=>a.date.localeCompare(b.date));
  const rail=due.length && !keys.includes('bills') && !isMoneyHidden()?`<a class="due-rail" href="#plan"><b>Due before ${shortDay(s.payday)}<br>${money(s.billsTotal)}</b>
    ${due.slice(0,3).map(b=>`<span><small>${b.date<today?'Overdue · ':''}${shortDay(b.date)}</small>${esc(b.label)} · ${money(b.amount)}</span>`).join('')}
    <small>${due.length>3?'+'+(due.length-3):'Plan'} ↗</small></a>`:'';
  return `<div class="overview ${mode}" data-testid="overview">${keys.map(tile).join('')}</div>${rail}${controls}`;
}

function saveLayout(slot,config) {
  const all=((ctx.state.meta ||= {}).overviews ||= {});
  const entry=(all[device()] ||= {});
  entry.slot=slot;
  if(config) entry[slot]=config;
  ctx.persist({quiet:true});
  ctx.render();
}
export function briefAction(act,el) {
  if(act==='brief-report') {ctx.ui.reportView=el.dataset.view;location.hash='reports';}
  else if(act==='brief-switch') saveLayout(1-layout().slot);
  else if(act==='brief-days') {ctx.ui.briefDays=Number(el.dataset.n);ctx.render();}
  else if(act==='brief-edit') editBrief();
  else return false;
  return true;
}

function editBrief() {
  const cfg=layout();
  const keys=[...new Set([...cfg.keys,...Object.keys(labels)])];
  const active=new Set(cfg.keys),wide=new Set(cfg.wide);
  let mode=cfg.mode,height=cfg.height,drag=null;
  ctx.openSheet('',sheet=>{
    function draw(){
      sheet.innerHTML=`<h2>${cfg.slot?'Planning':'Daily'} view</h2><p class="muted small">Saved on this ${device()}. Drag rows or use the arrows. Clear all to hide.</p>
        <div class="chips">${modes.map(m=>`<button class="chip" data-mode="${m}" aria-pressed="${mode===m}">${m}</button>`).join('')}</div>
        ${keys.map((k,i)=>`<div draggable="true" class="brief-edit" data-row="${i}">
          <label><input type="checkbox" value="${k}" ${active.has(k)?'checked':''}> ${labels[k]}</label>
          ${k==='chart'?`<select aria-label="Forecast height" data-height>${[150,210,320].map((h,i)=>`<option value="${h}" ${height===h?'selected':''}>${['Short','Regular','Tall'][i]}</option>`).join('')}</select>`:`<button class="chip" data-wide="${k}" aria-label="Wide ${labels[k]}" aria-pressed="${wide.has(k)}">Wide</button>`}
          <button class="chip" data-up="${i}" aria-label="Move ${labels[k]} up" ${i?'':'disabled'}>↑</button>
          <button class="chip" data-down="${i}" aria-label="Move ${labels[k]} down" ${i===keys.length-1?'disabled':''}>↓</button></div>`).join('')}
        <div class="btns"><button class="btn" data-close>Cancel</button><button class="btn primary" data-apply>Save overview</button></div>`;
    }
    function move(a,b){
      if(a==null || b<0 || b>=keys.length) return;
      keys.splice(b,0,keys.splice(a,1)[0]);
      draw();
      sheet.querySelector(`[data-row="${b}"] input`).focus();
    }
    draw();
    sheet.ondragstart=e=>{const row=e.target.closest('[data-row]');if(row){drag=Number(row.dataset.row);e.dataTransfer.setData('text/plain',String(drag));}};
    sheet.ondragover=e=>{if(drag!=null)e.preventDefault();};
    sheet.ondragend=()=>{drag=null;};
    sheet.ondrop=e=>{e.preventDefault();const row=e.target.closest('[data-row]');if(row)move(drag,Number(row.dataset.row));drag=null;};
    sheet.onchange=e=>{if(e.target.matches('[data-height]'))height=Number(e.target.value);else if(e.target.checked)active.add(e.target.value);else active.delete(e.target.value);};
    sheet.onclick=e=>{
      const d=e.target.dataset;
      if(d.up!=null) move(+d.up,+d.up-1);
      if(d.down!=null) move(+d.down,+d.down+1);
      if(d.wide){if(wide.has(d.wide))wide.delete(d.wide);else wide.add(d.wide);draw();}
      if(d.mode){mode=d.mode;draw();}
      if(d.apply!=null){
        ctx.closeSheet();
        saveLayout(cfg.slot,{keys:keys.filter(k=>active.has(k)),mode,height,wide:[...wide]});
      }
    };
  });
}

export function allowanceTable(today,cycle) {
  const {safe:s,available,cycle:c,floor} = dailyComparison(ctx.state,today,cycle);
  const m = ctx.money;
  const row = (label,a,b) => `<tr><th scope="row">${label}</th><td>${a}</td><td>${b}</td></tr>`;
  return `<details class="allowances" data-testid="allowances"><summary>Compare Home and Plan</summary>
    <table><thead><tr><th>Daily figures</th><th>Home</th><th>Plan</th></tr></thead><tbody>
    ${row('Days',s.days,c.days)}
    ${row('Starting cash',m(s.liquid+s.spentToday),m(c.start))}
    ${row('Income ahead','—',m(c.income))}
    ${row('Payments',m(s.billsTotal+s.planned),m(c.bills))}
    ${row('Savings',m(s.savingsLeft),m(c.saved))}
    ${row('Cash floor','—',m(floor))}
    ${row('Per day',m(s.perDay),m(c.perDay))}
    </tbody></table>
    <p>Home leaves <b>${m(available)}</b> today after ${m(s.spentToday)} spent${s.byLimit?' and the monthly limit':''}. It reserves outstanding monthly savings and purchases until ${s.payday}.</p>
    <p>Plan averages cash through ${c.to} after scheduled savings and the floor. Both daily shares round down to whole lei.</p></details>`;
}

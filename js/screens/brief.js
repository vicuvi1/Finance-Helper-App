import { ctx, esc } from '../ctx.js';
import { monthSummary } from '../model.js';
import { dailyComparison } from '../planmath.js';
import { safeToSpend } from '../safespend.js';
import { runway } from '../outlook.js';
import { inboxItems } from '../inbox.js';

const labels = { today:'Available today', month:'Monthly net', bills:'Upcoming payments', buffer:'Without new income', next:'Next step' };
const order = () => [...new Set([...(ctx.state.meta?.brief || []), ...Object.keys(labels)])].filter(k => Object.hasOwn(labels,k));
export function brief(today) {
  const { state, money } = ctx;
  if (!state.tx.length) return '';
  const edit = '<button class="card-link" data-act="brief-edit">Customize overview</button>';
  const keys = state.meta?.brief;
  if (!keys?.length) return edit;
  const s = safeToSpend(state,today);
  const m = monthSummary(state,today.slice(0,7));
  const r = runway(state,today);
  const count = inboxItems(state,today).length;
  const info = {
    today:[money(s.pool<=0?0:Math.max(0,s.leftToday)),'After bills and savings','plan'],
    month:[money(m.net),money(m.income)+' in · '+money(m.expense)+' out','reports'],
    bills:[money(s.billsTotal),'Before '+s.payday,'plan'],
    buffer:[r?.months == null ? 'No burn estimate' : r.months+(r.more ? '+' : '')+' months','All funds at projected spending','journey'],
    next:s.short ? ['Cover '+money(s.short),'Projected gap before payday','plan'] :
      count ? [count+' to review','Check incoming records','tocheck'] : ['Review plans','Check the lowest balance','plan']
  };
  return `<section class="card"><h2>My overview</h2><div class="brief-grid">${order().filter(k=>keys.includes(k)).map(k=>{
    const [value,note,page] = info[k];
    return `<a href="#${page}">${labels[k]}<strong>${esc(value)}</strong>${esc(note)} ›</a>`;
  }).join('')}</div>${edit}</section>`;
}
export function editBrief() {
  const keys = order();
  const active = new Set(ctx.state.meta?.brief ?? keys);
  ctx.openSheet('', sheet => {
    function draw() {
      sheet.innerHTML = `<h2>My overview</h2><p>Pin these to Home on this device. Clear all to hide.</p>${keys.map((k,i)=>`
        <div class="brief-edit"><label><input type="checkbox" value="${k}" ${active.has(k)?'checked':''}> ${labels[k]}</label>
        <button class="chip" data-up="${i}" aria-label="Move ${labels[k]} up" ${i?'':'disabled'}>↑</button></div>`).join('')}
        <button class="btn primary" data-apply>Save overview</button>`;
    }
    draw();
    sheet.onchange = e => e.target.checked ? active.add(e.target.value) : active.delete(e.target.value);
    sheet.onclick = e => {
      if (e.target.hasAttribute('data-up')) {
        const i = Number(e.target.dataset.up);
        [keys[i-1],keys[i]] = [keys[i],keys[i-1]];
        draw();
      } else if (e.target.hasAttribute('data-apply')) {
        (ctx.state.meta ||= {}).brief = keys.filter(k=>active.has(k));
        ctx.closeSheet();
        ctx.commit({quiet:true});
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

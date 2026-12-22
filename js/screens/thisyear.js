// Plan → This year (#future), top to bottom:
//   the 12-month line and plans side by side (js/screens/future.js view()),
//   Your plans: saved plans made of dated steps (js/screens/plans.js, numbers js/plans.js),
//   Year so far and Your long view (js/screens/yearlife.js, numbers js/yearplan.js),
//   Life events and "Can I afford it?" (js/screens/lifeevents.js),
//   Big plans (planned big expenses, the future planner, debts: js/screens/plannedui.js,
//   lifeplan.js, debtsui.js), the planned buys (the wishlist, js/screens/wishlist.js),
//   then the investing starter (future.js investView()).
// Old links: #wishlist lands on the planned buys, Plan's "Big plans" tabs here.

import { ctx, esc } from '../ctx.js';
import * as Future from './future.js';
import * as YearLife from './yearlife.js';
import * as LifeEvents from './lifeevents.js';
import * as Plans from './plans.js';
import * as Wishlist from './wishlist.js';
import * as Planned from './plannedui.js';
import * as Life from './lifeplan.js';
import * as Debts from './debtsui.js';

// The small tabs of "Big plans". ctx.ui.planTab used these ids when they lived on Plan.
export const BIG_TABS = [['planned', 'Planned expenses'], ['life', 'Future planner'], ['debts', 'Debts']];
export const isBigTab = (id) => BIG_TABS.some(([t]) => t === id);

// Future's own title is replaced by Plan's, so both tabs read as one page.
const withoutHeader = (html) => html.replace(/^\s*<header class="top">[\s\S]*?<\/header>/, '');

function bigPlansHTML() {
  const { state } = ctx;
  const tab = isBigTab(ctx.ui.bigTab) ? ctx.ui.bigTab : 'planned';
  const body = tab === 'life' ? Life.tab() : tab === 'debts' ? Debts.tab() : Planned.tab();
  const tabs = BIG_TABS.filter(([id]) => id !== 'debts' || Debts.hasDebts(state) || tab === 'debts');
  return `<section class="ty-big" id="big-plans" data-testid="big-plans">
    <div class="ty-h"><h2>Big plans</h2>
      <div class="seg plan-subtabs" role="group" aria-label="Big plans">${tabs.map(([id, name]) => `<button type="button" data-act="ty-tab" data-tab="${id}" aria-pressed="${tab === id}" data-testid="plan-tab-${id}">${esc(name)}</button>`).join('')}</div></div>
    ${body}
  </section>`;
}

const JUMP_ITEMS = [
  ['fu-top', 'Projection'],
  ['saved-plans', 'Your plans'],
  ['year-so-far', 'Year so far'],
  ['long-view', 'Long view'],
  ['life-events', 'Life events'],
  ['big-planner', 'Future planner'],
  ['big-plans', 'Planned & Debts'],
  ['planned-buys', 'Wishlist'],
];

export function view() {
  Planned.init();
  Debts.init();
  Life.init();
  return `<header class="top"><div><h1>Plan</h1><div class="sub">This year: where your money is heading, the year so far, the long view, the big things ahead and what you want to buy · trying ideas changes no record</div></div></header>
    <nav class="ty-jump" aria-label="Jump to section" data-testid="ty-jump">${JUMP_ITEMS.map(([id, label]) => `<button type="button" class="chip" data-act="ty-jump" data-target="${id}">${esc(label)}</button>`).join('')}</nav>
    ${withoutHeader(Future.view())}
    ${Plans.sectionHTML()}
    ${Plans.realityHTML()}
    ${YearLife.yearHTML()}
    ${YearLife.longHTML()}
    <div id="life-events">${LifeEvents.sectionHTML()}${LifeEvents.affordHTML()}</div>
    ${bigPlansHTML()}
    ${Wishlist.plannedBuysHTML()}
    ${Future.investView()}`;
}

export function onClick(act, el) {
  if (act === 'ty-jump') {
    const id = el.dataset.target;
    if (id === 'big-planner') {
      ctx.ui.bigTab = 'life';
      ctx.render();
      setTimeout(() => document.getElementById('big-plans')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
      return true;
    }
    const target = id === 'fu-top' ? document.querySelector('[data-testid="future"]') : document.getElementById(id);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  }
  // "plan-tab" is what the Big plans links used on Plan (e.g. "Add a debt here").
  if ((act === 'ty-tab' || act === 'plan-tab') && isBigTab(el.dataset.tab)) {
    ctx.ui.bigTab = el.dataset.tab;
    ctx.render();
    return true;
  }
  return Plans.onClick(act, el) || Future.onClick(act, el) || Wishlist.onClick(act, el);
}

export function onChange(el) {
  return Future.onChange(el) || Wishlist.onChange(el);
}

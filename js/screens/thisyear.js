// Plan → This year (#future): where your money goes over the next 12 months
// (js/screens/future.js, used as it is), then the big things ahead (planned big
// expenses, the future planner, debts: js/screens/plannedui.js, lifeplan.js,
// debtsui.js) and the planned buys (the wishlist, js/screens/wishlist.js).
// Old links: #wishlist lands on the planned buys, Plan's "Big plans" tabs here.

import { ctx, esc } from '../ctx.js';
import * as Future from './future.js';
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

export function view() {
  Planned.init();
  Debts.init();
  Life.init();
  return `<header class="top"><div><h1>Plan</h1><div class="sub">This year: where your money is heading, the big things ahead and what you want to buy · trying ideas changes no record</div></div></header>
    ${withoutHeader(Future.view())}
    ${bigPlansHTML()}
    ${Wishlist.plannedBuysHTML()}`;
}

export function onClick(act, el) {
  // "plan-tab" is what the Big plans links used on Plan (e.g. "Add a debt here").
  if ((act === 'ty-tab' || act === 'plan-tab') && isBigTab(el.dataset.tab)) {
    ctx.ui.bigTab = el.dataset.tab;
    ctx.render();
    return true;
  }
  return Future.onClick(act, el) || Wishlist.onClick(act, el);
}

export function onChange(el) {
  return Future.onChange(el) || Wishlist.onChange(el);
}

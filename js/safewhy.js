// "How is Safe to spend worked out?": the result of safeToSpend() (js/safespend.js)
// as lines that add up, for the Home sheet. Pure, no AI, no DOM. Amounts are bani.
//
// pool    = spending accounts + spent today − bills before payday − savings not moved − planned
// per day = pool ÷ days until payday, whole lei rounded down (or your limit's share, if smaller)
// left    = per day − spent today

const whole = (c) => Math.floor(c / 100) * 100;

export function safeSteps(sf) {
  if (!sf) return null;
  const accounts = (sf.parts || []).map((p) => ({ label: p.name, amount: p.amount, foreign: p.currency }));
  const add = [];
  add.push({ id: 'accounts', label: 'Spending money now', amount: sf.liquid, list: accounts });
  if (sf.spentToday) add.push({ id: 'today', label: 'Spent today (counted against today, not the days ahead)', amount: sf.spentToday });
  if (sf.billsTotal) add.push({ id: 'bills', label: `Bills before ${sf.payday}`, amount: -sf.billsTotal, list: (sf.bills || []).map((b) => ({ label: b.label, date: b.date, amount: -b.amount })) });
  if (sf.savingsLeft) add.push({ id: 'save', label: "This month's savings not moved yet", amount: -sf.savingsLeft });
  if (sf.planned) add.push({ id: 'planned', label: 'Put aside for planned expenses', amount: -sf.planned });
  const pool = add.reduce((a, x) => a + x.amount, 0);
  const share = pool > 0 ? whole(pool / sf.days) : 0;
  const out = {
    add,
    pool, // equals sf.pool
    days: sf.days,
    payday: sf.payday,
    paydayFrom: sf.paydayFrom,
    moneyShare: share, // equals sf.moneyPerDay
    limitShare: sf.limit ? sf.limit.perDay : null,
    byLimit: !!sf.byLimit,
    perDay: sf.perDay,
    spentToday: sf.spentToday,
    left: sf.leftToday,
  };
  out.words = wordsFor(out);
  return out;
}

// One plain sentence for the top of the sheet.
function wordsFor(s) {
  if (s.pool <= 0) return `After bills${s.add.some((x) => x.id === 'save') ? ' and savings' : ''} nothing is left until ${s.payday}, so there is no daily share.`;
  if (s.byLimit) return `Your money would allow more, but your monthly limit leaves a smaller share for today.`;
  return `What's left after bills${s.add.some((x) => x.id === 'save') ? ' and savings' : ''}, shared over the ${s.days} day${s.days === 1 ? '' : 's'} until ${s.payday}.`;
}

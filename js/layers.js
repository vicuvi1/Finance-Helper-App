// Your money by what it's for: every open account has a role (spending,
// safety, goal, invest, business), and the roles add up to layers. Pure (no
// page, no clock) and tested: tests/layers.test.js.
//
// A role is the owner's pick (`account.role`, synced with the account) or,
// when not set, a guess from what the app already knows:
//   crypto accounts → invest, business accounts → business,
//   the Pay-yourself buffer → safety, an account a goal follows → goal
//   (the emergency-fund goal → safety), the emergency fund's accounts and
//   savings accounts → safety, everything else → spending.
// Roles don't change which accounts Safe to spend counts (settings.spendFrom
// and forecast.js spendingIds stay its source); the sheet only shows them.
//
// "Free to plan with" = all your money
//   − business money (the work's) − invested money (not for plans this year)
//   − what spending needs until the next income (bills, planned expenses put
//     aside, everyday spending at your usual pace)
//   − the safety target (what the safety layer holds up to it, plus what it is
//     still short of it)
//   − what goals have set aside (goal accounts, reserved money, money added by hand)
// never below zero. `parts` lists each step so the screen can say why.

import * as M from './model.js';
import { emergencyFund } from './emergency.js';
import { spendingIds, dailySpend } from './forecast.js';
import { safeToSpend } from './safespend.js';

export const ROLES = [
  { id: 'spending', name: 'Spending', hint: 'what you live from day to day' },
  { id: 'safety', name: 'Safety', hint: 'emergency money, kept for bad days' },
  { id: 'goal', name: 'Goals', hint: 'saved for something you want' },
  { id: 'invest', name: 'Invest', hint: 'investments and crypto' },
  { id: 'business', name: 'Business', hint: 'work money' },
];
const ROLE_IDS = new Set(ROLES.map((r) => r.id));
export const LAYER_OF = { spending: 'spending', safety: 'safety', goal: 'goals', invest: 'invest', business: 'business' };
export const LAYERS = [
  { id: 'spending', name: 'Spending' },
  { id: 'safety', name: 'Safety' },
  { id: 'goals', name: 'Goals' },
  { id: 'invest', name: 'Invest' },
  { id: 'business', name: 'Business' },
];
export const SAFETY_MONTHS = 6;

const isSaving = (a) => !!a.savings || a.kind === 'savings';
const isEmergencyGoal = (g) => !!g && (g.emergency || g.id === 'g-ef' || /emergency/i.test(g.name || ''));
const activeGoals = (state) => (state.goals || []).filter((g) => !g.doneAt && !g.archived);

/** A valid role the owner picked, else null. */
export const ownRole = (a) => (ROLE_IDS.has(a?.role) ? a.role : null);

/** The guessed role of one account, with a reason in plain words. */
export function guessRole(state, a) {
  if (a.kind === 'crypto') return { role: 'invest', why: 'Crypto' };
  if (a.kind === 'business') return { role: 'business', why: 'A business account' };
  const pay = state.settings.pay;
  if (pay?.on && pay.buffer === a.id) return { role: 'safety', why: 'Your Pay-yourself buffer' };
  const goal = activeGoals(state).find((g) => g.account === a.id);
  if (goal) return isEmergencyGoal(goal) ? { role: 'safety', why: `Your goal "${goal.name}" follows it` } : { role: 'goal', why: `Your goal "${goal.name}" follows it` };
  const chosen = Array.isArray(state.settings.emergency?.accounts) ? state.settings.emergency.accounts : [];
  if (chosen.includes(a.id)) return { role: 'safety', why: 'Part of your emergency fund' };
  if (isSaving(a)) return { role: 'safety', why: 'A savings account' };
  return { role: 'spending', why: 'Cards and cash you use' };
}

/** The role an account has now: the owner's pick, else the guess. */
export function roleOf(state, a) {
  return ownRole(a) || guessRole(state, a).role;
}

/** One row per open account for the "What is each account for?" sheet. */
export function roleRows(state, today) {
  const spend = spendingIds(state, today);
  const vals = M.accountValues(state).filter((v) => !v.account.archived);
  return M.orderedAccounts(state).filter((a) => !a.archived).map((a) => {
    const v = vals.find((x) => x.account.id === a.id);
    const g = guessRole(state, a);
    return { id: a.id, name: a.name, currency: a.currency, own: v?.own ?? 0, inBase: v?.inBase ?? null, role: ownRole(a) || g.role, picked: !!ownRole(a), guess: g.role, why: g.why, safeToSpend: spend.has(a.id) };
  });
}

/**
 * Save roles from the sheet. `picks` = { accountId: role | 'auto' }. Only
 * changed accounts are touched (so they sync). 'auto' clears the pick.
 * Returns the number of accounts changed.
 */
export function setRoles(state, picks, now = Date.now()) {
  let n = 0;
  for (const a of state.settings.accounts) {
    if (!(a.id in picks)) continue;
    const want = ROLE_IDS.has(picks[a.id]) ? picks[a.id] : null;
    if ((ownRole(a) || null) === want) continue;
    if (want) a.role = want; else if ('role' in a) a.role = null;
    M.touch(a, now);
    n++;
  }
  return n;
}

/**
 * @returns {{ total, layers: [{id, name, amount, accounts: [{id, name, amount, picked}]}],
 *   safetyTarget, safetyMonths, monthly, goalsSetAside, needed, payday, free, parts: [{id, label, amount}], missing: string[] }}
 */
export function moneyLayers(state, today) {
  const { total, missing } = M.totalBalance(state);
  const by = new Map(LAYERS.map((l) => [l.id, { ...l, amount: 0, accounts: [] }]));
  for (const v of M.accountValues(state)) {
    const a = v.account;
    if (a.archived) continue;
    const l = by.get(LAYER_OF[roleOf(state, a)]);
    l.accounts.push({ id: a.id, name: a.name, amount: v.inBase, picked: !!ownRole(a) });
    if (v.inBase != null) l.amount += v.inBase;
  }
  const layers = [...by.values()];
  const amt = (id) => by.get(id).amount;

  // Safety: 6 months of what you spend in a month (the emergency fund's
  // essentials when you marked some, else all spending, last 3 months).
  let monthly = emergencyFund(state, today).monthly;
  if (!(monthly > 0)) monthly = Math.round(M.emergencyTarget(state, today, 1)) || 0;
  const safetyTarget = monthly > 0 ? Math.ceil((monthly * SAFETY_MONTHS) / 100000) * 100000 : 0;
  const safety = Math.max(0, amt('safety'));
  const safetyMonths = monthly > 0 ? safety / monthly : null;
  const safetyKept = Math.min(safety, safetyTarget);
  const safetyShort = Math.max(0, safetyTarget - safety);

  // Spending until the next income: bills due before it, planned expenses put
  // aside, and everyday spending at your usual pace. Safe to spend's own
  // figures (read only), so both screens agree on payday and bills.
  const sf = safeToSpend(state, today);
  const daily = dailySpend(state, today);
  const everyday = Math.max(0, daily) * sf.days;
  const needed = sf.billsTotal + sf.planned + everyday;

  // Goals: accounts with the goal role, money reserved for goals, and money
  // added by hand (capped at each goal's target). The emergency-fund goal is
  // the safety layer, not counted twice.
  const reserved = M.goalAllocationSummary(state).reserved || 0;
  const manual = activeGoals(state).filter((g) => g.account === 'manual' && !isEmergencyGoal(g))
    .reduce((s, g) => s + Math.max(0, g.target > 0 ? Math.min(g.saved || 0, g.target) : g.saved || 0), 0);
  const goalsSetAside = Math.max(0, amt('goals')) + reserved + manual;

  const parts = [{ id: 'total', label: 'All your money', amount: total }];
  const less = (id, label, v, extra = {}) => { if (v > 0) parts.push({ id, label, amount: -v, ...extra }); };
  less('business', 'Business money (the work\'s, not yours)', Math.max(0, amt('business')));
  less('invest', 'Invested (not for this year\'s plans)', Math.max(0, amt('invest')));
  less('bills', 'Bills before your next income', sf.billsTotal);
  less('planned', 'Put aside for planned expenses', sf.planned);
  less('everyday', 'Everyday spending until your next income', everyday, { perDay: daily, days: sf.days });
  less('safety', 'Kept for safety', safetyKept);
  less('safetyShort', 'Still to build up for safety', safetyShort);
  less('goals', 'Set aside for goals', goalsSetAside);
  const rest = parts.reduce((s, p) => s + p.amount, 0);
  const free = Math.max(0, rest);

  return {
    total, layers, monthly, safetyTarget, safetyMonths, safetyShort, goalsSetAside,
    needed, payday: sf.payday, days: sf.days, free, parts,
    missing: missing.map((v) => v.account.name),
  };
}

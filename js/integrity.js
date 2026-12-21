// The data check: links between your records that point at nothing, ids used twice, records
// marked deleted that are still here, and anything the app couldn't read. Pure and tested
// (tests/integrity.test.js); shown in Settings → Data & health (js/screens/datacheck.js).
// Each problem that has a safe fix offers it; a fix is a normal edit (Undo, sync). Problems
// with numbers inside a record (a missing account, another currency…) are the data doctor's
// (js/doctor.js, To check → Numbers to fix), not repeated here.
//
// dataCheck(state) → [{ id, title, text, count, fix (button label) | null, ids (up to 50) }]
// fixData(state, id, now) → how many items it changed.

import { touch } from './model.js';

const isObj = (x) => x && typeof x === 'object';
const cats = (state) => new Map((state.settings?.categories || []).filter(isObj).map((c) => [c.id, c]));
const nonTransfer = (t) => t.type !== 'transfer';

// The "Other" category of a record's type (else the first of that type).
function otherFor(state, type) {
  const list = (state.settings?.categories || []).filter(isObj);
  const want = type === 'income' ? 'other-in' : 'other';
  return list.find((c) => c.id === want) || list.find((c) => (c.type || 'expense') === type) || null;
}

const FINDERS = {
  missingCategory: (s) => { const c = cats(s); return s.tx.filter((t) => nonTransfer(t) && t.category && !c.has(t.category)); },
  missingPerson: (s) => { const p = new Set((s.people || []).map((x) => x.id)); return s.tx.filter((t) => t.person && !p.has(t.person)); },
  missingSub: (s) => {
    const subs = new Map((s.settings?.subcats || []).filter(isObj).map((x) => [x.id, x]));
    return s.tx.filter((t) => t.sub && (!subs.has(t.sub) || subs.get(t.sub).parent !== t.category));
  },
  missingTo: (s) => { const a = new Set((s.settings?.accounts || []).map((x) => x.id)); return s.tx.filter((t) => t.type === 'transfer' && t.to && !a.has(t.to)); },
  twice: (s) => {
    const seen = new Map();
    for (const t of s.tx) seen.set(t.id, (seen.get(t.id) || 0) + 1);
    return s.tx.filter((t) => seen.get(t.id) > 1);
  },
  deletedLive: (s) => s.tx.filter((t) => s.deleted && Object.prototype.hasOwnProperty.call(s.deleted, t.id) && Number(s.deleted[t.id]) >= (Number(t.updatedAt) || 0)),
  orphanMoney: (s) => { const g = new Set((s.goals || []).map((x) => x.id)); return (s.goalAllocations || []).filter((a) => !g.has(a.goalId)); },
  orphanRepeating: (s) => {
    const a = new Set((s.settings?.accounts || []).map((x) => x.id));
    const c = cats(s);
    return (s.recurring || []).filter((r) => (r.account && !a.has(r.account)) || (r.type !== 'transfer' && r.category && !c.has(r.category)));
  },
};

const ABOUT = {
  missingCategory: { title: 'Records in a category that no longer exists', text: 'They count in no category in Reports and budgets.', fix: 'Move them to "Other"' },
  missingPerson: { title: 'Records linked to a person who was removed', text: 'They show under no one in People.', fix: 'Unlink the person' },
  missingSub: { title: 'Records in a subcategory that no longer exists', text: 'Or one that belongs to another category.', fix: 'Clear the subcategory' },
  missingTo: { title: 'Moves to an account that no longer exists', text: 'The money leaves one account and arrives nowhere. Open them in the Log and pick the account.', fix: null },
  twice: { title: 'Records that appear twice', text: 'The same record is stored twice, so it counts twice.', fix: 'Keep one of each' },
  deletedLive: { title: 'Records marked deleted that are still here', text: 'Another device may delete them on its next sync.', fix: 'Keep them' },
  orphanMoney: { title: 'Money set aside for a goal that was removed', text: 'It still counts as set aside.', fix: 'Remove it' },
  orphanRepeating: { title: 'Repeating payments with a missing account or category', text: 'Open them in Plan → Bills & subscriptions and pick one.', fix: null },
};

export const CHECKS = Object.keys(FINDERS);

export function dataCheck(state) {
  if (!state || state._sealed || !Array.isArray(state.tx)) return [];
  const out = [];
  for (const id of CHECKS) {
    const found = FINDERS[id](state);
    if (!found.length) continue;
    const count = id === 'twice' ? found.length - new Set(found.map((t) => t.id)).size : found.length;
    out.push({ id, ...ABOUT[id], count, ids: [...new Set(found.map((x) => x.id))].slice(0, 50) });
  }
  const q = Array.isArray(state.meta?.quarantine) ? state.meta.quarantine.length : 0;
  if (q) out.push({ id: 'quarantine', title: 'Items the app could not read', text: 'They were left out when your data loaded (a damaged or very old record), and kept aside on this device. Download them to look at them, then clear them.', count: q, fix: null, ids: [] });
  return out;
}

export function fixData(state, id, now = Date.now()) {
  let n = 0;
  if (id === 'missingCategory') {
    for (const t of FINDERS.missingCategory(state)) {
      const o = otherFor(state, t.type);
      if (!o) continue;
      t.category = o.id;
      delete t.sub;
      touch(t, now); n++;
    }
  } else if (id === 'missingPerson') {
    for (const t of FINDERS.missingPerson(state)) { delete t.person; touch(t, now); n++; }
  } else if (id === 'missingSub') {
    for (const t of FINDERS.missingSub(state)) { delete t.sub; touch(t, now); n++; }
  } else if (id === 'twice') {
    // Of each id the newest stays; nothing is marked deleted (the id lives on).
    const dup = new Set(FINDERS.twice(state).map((t) => t.id));
    const best = new Map();
    for (const t of state.tx) { if (!dup.has(t.id)) continue; const b = best.get(t.id); if (!b || (t.updatedAt || 0) > (b.updatedAt || 0)) best.set(t.id, t); }
    const before = state.tx.length;
    state.tx = state.tx.filter((t) => !dup.has(t.id) || best.get(t.id) === t);
    n = before - state.tx.length;
    for (const t of best.values()) touch(t, now);
  } else if (id === 'deletedLive') {
    for (const t of FINDERS.deletedLive(state)) { delete state.deleted[t.id]; touch(t, now); n++; }
  } else if (id === 'orphanMoney') {
    const gone = new Set(FINDERS.orphanMoney(state).map((a) => a.id));
    state.goalAllocations = (state.goalAllocations || []).filter((a) => !gone.has(a.id));
    for (const g of gone) state.deleted[g] = now;
    n = gone.size;
  }
  return n;
}

/** The items kept aside (meta.quarantine) as a file to look at: JSON text, or '' when none. */
export function quarantineFile(state) {
  const q = Array.isArray(state?.meta?.quarantine) ? state.meta.quarantine : [];
  return q.length ? JSON.stringify({ app: 'finance-helper', kind: 'unreadable-items', exportedAt: new Date().toISOString(), items: q }, null, 1) : '';
}

// Guided setup checklist across the entire app (pure, tested: tests/setupguide.test.js).
// Reads existing state & settings — never duplicates or stores extra flags.

import { activeAccounts } from './model.js';
import { payRules } from './payplan.js';
import { floorAmount } from './planmath.js';

/**
 * Evaluates 6 high-value setup milestones across the app so new users or
 * partially configured installs can finish setup in one guided flow.
 */
export function setupChecklist(state, today = '', { cloudSignedIn = false, botLinked = false, coachOn = false } = {}) {
  if (!state || state._sealed) {
    return { steps: [], done: 0, total: 0, pct: 0, next: null, allDone: false };
  }
  const s = state.settings || {};
  const accs = activeAccounts(state);
  const hasBalance = accs.some((a) => Number(a.start) > 0) || (state.tx || []).length > 0;
  const spendReady = (Array.isArray(s.spendFrom) && s.spendFrom.length > 0) || !!s.planSetup?.spend;
  const floorReady = floorAmount(state) > 0 || !!s.planFloor;
  const hasPayOrBills = payRules(state).length > 0 || (state.recurring || []).some((r) => !r.paused);
  const hasSaving = !!s.pay?.on || (state.goals || []).some((g) => !g.archived && !g.doneAt) || !!s.planSetup?.savings;
  const hasSync = !!(cloudSignedIn || state.meta?.lastSync || state.meta?.lastBackup);
  const hasCapture = !!(botLinked || coachOn || s.botHeads?.on || state.meta?.ai?.on);

  const steps = [
    {
      id: 'accounts',
      icon: '💳',
      title: 'Add your accounts & balances',
      why: 'Tell Finance Helper what cards, bank accounts and cash you hold so totals and net worth match reality.',
      done: hasBalance,
      action: 'Open Accounts',
      go: { tab: 'accounts' },
    },
    {
      id: 'spend',
      icon: '🛡️',
      title: 'Pick spending money & safety floor',
      why: 'Choose which accounts Safe to spend counts and the minimum cushion you never want to cross.',
      done: spendReady && floorReady,
      action: 'Configure on Plan',
      go: { tab: 'plan' },
    },
    {
      id: 'pay',
      icon: '📅',
      title: 'Enter paydays & repeating bills',
      why: 'Powers the 90-day cash forecast, shortfall warnings and exact daily spending room.',
      done: hasPayOrBills,
      action: 'Set pay & bills',
      go: { tab: 'plan' },
    },
    {
      id: 'saving',
      icon: '🐷',
      title: 'Set up jars, Pay yourself, or a goal',
      why: 'Turns every income into automatic savings progress without manual math.',
      done: hasSaving,
      action: 'Open Saving settings',
      go: { tab: 'settings', sec: 'saving' },
    },
    {
      id: 'sync',
      icon: '☁️',
      title: 'Turn on Cloud sync or backups',
      why: 'Keeps Desktop, Web, Android, receipts and coach chats in sync and safely backed up.',
      done: hasSync,
      action: 'Set up sync & backups',
      go: { tab: 'settings', sec: 'data' },
    },
    {
      id: 'capture',
      icon: '⚡',
      title: 'Connect fast capture (Bot, Phone, or AI)',
      why: 'Log expenses in seconds from Telegram, phone notifications, voice, or the AI coach.',
      done: hasCapture,
      action: 'Open Connections',
      go: { tab: 'settings', sec: 'connect' },
    },
  ];

  const done = steps.filter((x) => x.done).length;
  const total = steps.length;
  const pct = total ? Math.round((done / total) * 100) : 100;
  const next = steps.find((x) => !x.done) || null;
  return { steps, done, total, pct, next, allDone: done === total };
}

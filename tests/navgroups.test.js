// Phase 2 navigation consolidation tests (js/navgroups.js). Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../js/model.js';
import { groupSettings, filterSettings, splitSubTabs, healthHub } from '../js/navgroups.js';

const MOCK_SECTIONS = [
  { id: 'health', label: 'Data & health', sub: 'Space left' },
  { id: 'general', label: 'General', sub: 'Currency, keys' },
  { id: 'look', label: 'Look', sub: 'Theme' },
  { id: 'spending', label: 'Spending', sub: 'Spending money' },
  { id: 'saving', label: 'Saving', sub: 'Jars' },
  { id: 'extras', label: 'Extras', sub: 'Wallpapers' },
  { id: 'categories', label: 'Categories & rules', sub: 'Auto-rules' },
  { id: 'data', label: 'Data & backups', sub: 'Sync' },
  { id: 'connect', label: 'Telegram & Binance', sub: 'Bot' },
  { id: 'coach', label: 'AI coach', sub: 'Claude' },
  { id: 'security', label: 'Security', sub: 'PIN' },
  { id: 'about', label: 'About & updates', sub: 'Version' },
];

test('groupSettings organizes all 12 sections into 5 clean groups without losing any', () => {
  const groups = groupSettings(MOCK_SECTIONS);
  assert.equal(groups.length, 5);
  const all = groups.flatMap((g) => g.items.map((x) => x.id));
  assert.equal(all.length, 12);
  assert.deepEqual([...all].sort(), MOCK_SECTIONS.map((s) => s.id).sort());
});

test('filterSettings matches labels, descriptions and hidden keywords', () => {
  assert.equal(filterSettings(MOCK_SECTIONS, '').length, 12);
  assert.deepEqual(filterSettings(MOCK_SECTIONS, 'telegram').map((s) => s.id), ['connect']);
  assert.deepEqual(filterSettings(MOCK_SECTIONS, 'fingerprint').map((s) => s.id), ['security']);
  assert.deepEqual(filterSettings(MOCK_SECTIONS, 'samurai').map((s) => s.id), ['look']);
  assert.deepEqual(filterSettings(MOCK_SECTIONS, 'robot').map((s) => s.id), ['extras'], 'Bit lives in Extras now');
  assert.deepEqual(filterSettings(MOCK_SECTIONS, 'freelance').map((s) => s.id), ['categories'], 'income sources live with the categories');
});

test('splitSubTabs trims 7 Reports subtabs into 4 primary + 3 in More and tracks active overflow tab', () => {
  const reportTabs = [
    { tab: 'reports', label: 'Reports' },
    { tab: 'review', label: 'Year in review' },
    { tab: 'longview', label: 'You over time' },
    { tab: 'taxes', label: 'Taxes' },
    { tab: 'tags', label: 'Tags' },
    { tab: 'receipts', label: 'Receipts' },
    { tab: 'notebook', label: 'Notebook' },
  ];
  const a = splitSubTabs(reportTabs, 'reports');
  assert.equal(a.primary.length, 4);
  assert.equal(a.more.length, 3);
  assert.equal(a.activeInMore, null);

  const b = splitSubTabs(reportTabs, 'receipts');
  assert.equal(b.activeInMore?.tab, 'receipts');

  // Short sub-tab groups stay untouched.
  const short = splitSubTabs([{ tab: 'plan', label: 'Next 90 days' }, { tab: 'future', label: 'This year' }], 'plan');
  assert.equal(short.primary.length, 2);
  assert.equal(short.more.length, 0);
});

test('healthHub returns unified statuses for To check, Reality check, and Control center', () => {
  const s = defaultState();
  const h = healthHub(s, '2026-12-18');
  assert.equal(h.items.length, 3);
  assert.deepEqual(h.items.map((x) => x.tab), ['tocheck', 'reality', 'control']);
  assert.equal(healthHub({ _sealed: true }, '2026-12-18'), null);
});

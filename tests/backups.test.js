import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPrune, backupName, dateOf, serverPrune, recordCount, shrank, restorePreview } from '../js/backups.js';

test('keeps 30 days and one per month for two years', () => {
  const names = [];
  for (let i = 0; i < 900; i++) {
    const d = new Date(Date.UTC(2026, 9, 9) - i * 864e5).toISOString().slice(0, 10);
    names.push(backupName(d));
  }
  const gone = new Set(toPrune(names, '2026-10-09'));
  const kept = names.filter((n) => !gone.has(n));
  assert.ok(kept.includes(backupName('2026-10-09')));
  assert.ok(kept.includes(backupName('2026-09-10'))); // 29 days ago
  assert.ok(!kept.includes(backupName('2026-09-05'))); // 34 days, not first of month
  assert.ok(kept.includes(backupName('2026-09-01'))); // first of its month
  assert.ok(kept.includes(backupName('2025-01-01')));
  assert.ok(!kept.includes(backupName('2024-05-01'))); // older than 24 months
  assert.equal(dateOf('finance-helper-2026-03-01.json'), '2026-03-01');
  assert.ok(kept.length < 60);
});

test('server backups: 30 days, then the first of each week for 13 weeks and of each month for 2 years', () => {
  const now = Date.UTC(2026, 11, 20, 9);
  const list = [];
  for (let i = 0; i < 800; i++) list.push({ id: `d${i}`, at: now - i * 864e5, kind: 'daily' });
  const gone = new Set(serverPrune(list, now));
  const kept = list.filter((b) => !gone.has(b.id));
  assert.ok(kept.some((b) => b.id === 'd0') && kept.some((b) => b.id === 'd29'));
  // From 30 days to 13 weeks: one a week (a Monday), plus the first of each month.
  const mid = kept.filter((b) => { const age = (now - b.at) / 864e5; return age >= 30 && age < 91; });
  assert.ok(mid.length >= 8 && mid.length <= 12, `mid ${mid.length}`);
  // Older: about one a month, none past 2 years.
  const old = kept.filter((b) => (now - b.at) / 864e5 >= 91);
  assert.ok(old.length >= 19 && old.length <= 22, `old ${old.length}`);
  assert.ok(old.every((b) => new Date(b.at).getUTCDate() === 1 || (now - b.at) / 864e5 > 760));
  assert.ok(kept.length < 75);
});

test('server backups: before-restore copies 90 days, protected copies 2 years', () => {
  const now = Date.UTC(2026, 11, 20, 9);
  const day = (n) => now - n * 864e5;
  const list = [
    { id: 'fresh', at: day(2), kind: 'daily' },
    { id: 'restore60', at: day(60) + 3600_000, kind: 'before-restore' },
    { id: 'restore100', at: day(100) + 3600_000, kind: 'before-restore' },
    { id: 'guard400', at: day(400) + 7200_000, kind: 'daily', keep: 1 },
    { id: 'plain400', at: day(400) + 3600_000 * 5, kind: 'daily' },
    { id: 'guard800', at: day(800), kind: 'daily', keep: 1 },
  ];
  const gone = serverPrune(list, now);
  assert.ok(!gone.includes('fresh'));
  assert.ok(!gone.includes('restore60'));
  assert.ok(!gone.includes('guard400'));
  assert.ok(gone.includes('guard800'));
  assert.deepEqual(serverPrune([], now), []);
});

test('record counts include archived years; the shrink guard ignores a normal day of deleting', () => {
  assert.equal(recordCount({ tx: [1, 2, 3], settings: { archive: { years: { 2024: [1, 2], 2025: [1] } } } }), 6);
  assert.equal(recordCount(null), 0);
  assert.equal(shrank(500, 495), false);
  assert.equal(shrank(500, 449), true); // 51 gone: over 10%
  assert.equal(shrank(100, 85), false); // 15 gone: under 20 records
  assert.equal(shrank(100, 80), true);
  assert.equal(shrank(undefined, 10), false);
});

test('restore preview: what goes, what comes back, what goes back to how it was', () => {
  const t = (id, updatedAt, date = '2026-11-01') => ({ id, updatedAt, date });
  const now = { tx: [t('a', 1), t('b', 5), t('new1', 9, '2026-12-19'), t('new2', 9, '2026-12-20')], settings: { archive: { years: { 2024: [t('old', 1, '2024-03-01')] } } } };
  const backup = { tx: [t('a', 1), t('b', 2), t('gone', 3, '2026-11-30')], settings: { archive: { years: { 2024: [t('old', 1, '2024-03-01')] } } } };
  assert.deepEqual(restorePreview(now, backup), { now: 5, then: 4, gone: 2, back: 1, changed: 1, newest: '2026-11-30', same: false });
  assert.equal(restorePreview(backup, backup).same, true);
});

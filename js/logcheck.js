// Log → "To check": records that need a look. Pure and tested (tests/logcheck.test.js).
//   review    recorded by itself (phone, bank) and not checked yet (js/tocheck.js)
//   noaccount, currency, fxtransfer, selftransfer, onetoone, future
//             the data doctor's findings: numbers that can't be right (js/doctor.js)
//   nocat     its category no longer exists
//   blank     "Other" with no note: nobody will know later what it was
// (A missing subcategory isn't here: filing one level deeper is optional, Reports offers it.)

import { recordIssues } from './doctor.js';

const OTHER = new Set(['other', 'other-in']);

/** Why a record needs a look ('review' | a data doctor kind | 'nocat' | 'blank'), or null. `today` adds far-future dates. */
export function checkReason(state, t, today = null) {
  if (!t) return null;
  if (t.type === 'transfer') return recordIssues(state, t, today)[0] || null;
  if (t.review === true) return 'review';
  const doc = recordIssues(state, t, today)[0];
  if (doc) return doc;
  if (!state.settings.categories.some((c) => c.id === t.category)) return 'nocat';
  if (OTHER.has(t.category) && !String(t.note || '').trim()) return 'blank';
  return null;
}

/** The records of a list that need a look. */
export const toCheckIn = (state, list, today = null) => list.filter((t) => checkReason(state, t, today));

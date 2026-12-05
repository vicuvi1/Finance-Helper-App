// Log → "To check": records that need a look. Pure and tested (tests/logcheck.test.js).
//   review    recorded by itself (phone, bank) and not checked yet (js/tocheck.js)
//   nocat     its category no longer exists
//   blank     "Other" with no note: nobody will know later what it was
// (A missing subcategory isn't here: filing one level deeper is optional, Reports offers it.)

const OTHER = new Set(['other', 'other-in']);

/** Why a record needs a look ('review' | 'nocat' | 'blank'), or null. */
export function checkReason(state, t) {
  if (!t || t.type === 'transfer') return null;
  if (t.review === true) return 'review';
  if (!state.settings.categories.some((c) => c.id === t.category)) return 'nocat';
  if (OTHER.has(t.category) && !String(t.note || '').trim()) return 'blank';
  return null;
}

/** The records of a list that need a look. */
export const toCheckIn = (state, list) => list.filter((t) => checkReason(state, t));

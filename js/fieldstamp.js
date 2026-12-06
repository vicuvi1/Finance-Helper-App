// Sync that never loses an edit (pure, tested: tests/fieldstamp.test.js).
// Records (tx, recurring) keep a per-field time map `_f = { field: time }`, stamped after every
// save made on this device for each field whose value changed (the page calls stampRecords with
// the records as they were at the last save or sync, like js/settingstamp.js for settings).
// When both copies of a record carry `_f`, sync merges field by field (mergeFields): your note
// typed on the phone and the category changed on the PC both stay. Without `_f` on both sides
// sync does what it always did: the copy with the newer updatedAt wins.
//
// Older app versions keep `_f` as one more field (they spread records when they edit them) and
// ignore it; a field they change without stamping loses only to a newer stamped change of that
// same field, never to an older one (ties go to the copy with the newer updatedAt).

export const STAMPED = ['tx', 'recurring'];
const SKIP = new Set(['_f', 'updatedAt', 'editedOn']);

const key = (v) => (v === undefined ? '\u0000' : JSON.stringify(v));

/** The records as they are now, to compare with at the next save (null while locked). */
export function recordsBase(state) {
  if (!state || state._sealed) return null;
  const out = {};
  for (const k of STAMPED) out[k] = new Map((Array.isArray(state[k]) ? state[k] : []).filter((x) => x && typeof x.id === 'string').map((x) => [x.id, JSON.stringify(x)]));
  return out;
}

/**
 * After a change made on this device: stamps each changed field of each record that existed at
 * `base` and returns the new base. A field's time is the record's new updatedAt when the edit
 * touched it, else `now`. With no base (start, after a sync) nothing is stamped.
 */
export function stampRecords(state, base, now = Date.now()) {
  if (!state || state._sealed) return null;
  if (!base) return recordsBase(state);
  for (const k of STAMPED) {
    const was = base[k];
    if (!was || !Array.isArray(state[k])) continue;
    for (const rec of state[k]) {
      if (!rec || typeof rec.id !== 'string') continue;
      const before = was.get(rec.id);
      if (before === undefined || before === JSON.stringify(rec)) continue;
      let old;
      try { old = JSON.parse(before); } catch { continue; }
      const at = (Number(rec.updatedAt) || 0) > (Number(old.updatedAt) || 0) ? Number(rec.updatedAt) : now;
      const f = { ...(old._f && typeof old._f === 'object' ? old._f : {}), ...(rec._f && typeof rec._f === 'object' ? rec._f : {}) };
      let changed = false;
      for (const field of new Set([...Object.keys(old), ...Object.keys(rec)])) {
        if (SKIP.has(field) || key(old[field]) === key(rec[field])) continue;
        f[field] = Math.max(at, Number(f[field]) || 0);
        changed = true;
      }
      if (changed) rec._f = f;
    }
  }
  return recordsBase(state);
}

/** Both copies can be merged field by field: they both carry a time map. */
export const fieldMergeable = (a, b) => !!a && !!b && !!a._f && typeof a._f === 'object' && !!b._f && typeof b._f === 'object';

/**
 * Two copies of one record, field by field: per field the later stamp wins; equal stamps go to
 * the copy with the newer updatedAt, then to the larger value (so both devices end up equal).
 * The result's `_f` holds the later stamp of each field and updatedAt the later of the two.
 */
export function mergeFields(a, b) {
  const fa = a._f || {};
  const fb = b._f || {};
  const ta = Number(a.updatedAt) || 0;
  const tb = Number(b.updatedAt) || 0;
  const out = {};
  for (const field of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (field === '_f' || field === 'updatedAt') continue;
    const ka = key(a[field]);
    const kb = key(b[field]);
    let mine;
    if (ka === kb) mine = true;
    else {
      const x = Number(fa[field]) || 0;
      const y = Number(fb[field]) || 0;
      mine = x !== y ? x > y : ta !== tb ? ta > tb : ka > kb;
    }
    const v = mine ? a[field] : b[field];
    if (v !== undefined) out[field] = v;
  }
  const f = {};
  for (const field of new Set([...Object.keys(fa), ...Object.keys(fb)])) f[field] = Math.max(Number(fa[field]) || 0, Number(fb[field]) || 0);
  out._f = f;
  out.updatedAt = Math.max(ta, tb);
  return out;
}

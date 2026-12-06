'use strict';

const { FieldValue } = require('firebase-admin/firestore');

/**
 * The Palaestra's change log (planning/the-palaestra-design.md §10, D1, D3;
 * P-201 / #958). Every write the Palaestra makes leaves one entry in
 * `palaestra_audit`: who did it (`actor`, a uid, or `mcp:<uid>` where the
 * connector will say so), what (`action`, such as `player.merge`), to what
 * (`target`: `{ type, id }`), what it was and what it became (`before`,
 * `after`) and when. `leagueId` is the league the change belongs to, null
 * outside one; the rules show a league's entries to its admins and all of
 * them to app admins (P-102).
 *
 * An entry is written in the same batch or transaction as the change it
 * records, so the log never says something happened that didn't:
 *
 *   addAudit(batch, db, { actor, action, target, before, after, leagueId });
 *
 * No emails are stored anywhere in the Palaestra (D1), the log included.
 */

const AUDIT = 'palaestra_audit';

// A value as Firestore keeps it plainly: timestamps as milliseconds, undefined
// left out, objects and arrays copied. What the log holds is a record, never a
// live document.
function plain(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : plain(v)));
  const out = {};
  for (const key of Object.keys(value)) {
    const v = plain(value[key]);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

// The entry for a change, as written. `target` is `{ type, id }`; `before` is
// null for something new, `after` null for something gone.
function auditEntry({ actor, action, target, before = null, after = null, leagueId = null }) {
  if (typeof actor !== 'string' || !actor) throw new Error('An audit entry needs its actor.');
  if (typeof action !== 'string' || !action) throw new Error('An audit entry needs its action.');
  if (!target || typeof target.type !== 'string' || typeof target.id !== 'string') {
    throw new Error('An audit entry needs its target, as { type, id }.');
  }
  return {
    actor,
    action,
    leagueId: leagueId || null,
    target: { type: target.type, id: target.id },
    before: before === null ? null : plain(before),
    after: after === null ? null : plain(after),
    at: FieldValue.serverTimestamp(),
  };
}

// Adds an entry to a batch or a transaction (anything with `set(ref, data)`).
// Returns the entry's reference.
function addAudit(writer, db, entry) {
  const ref = db.collection(AUDIT).doc();
  writer.set(ref, auditEntry(entry));
  return ref;
}

module.exports = { AUDIT, plain, auditEntry, addAudit };

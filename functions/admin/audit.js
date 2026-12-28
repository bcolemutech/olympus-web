'use strict';

const logger = require('firebase-functions/logger');
const { FieldValue } = require('firebase-admin/firestore');

// The Pantheon's change log (S-407; planning/security.md §2 S-400): one entry in
// `admin_audit` for every change an admin makes to someone's access or factors.
//
//   { actor: { uid, email }, action, target: { uid, email },
//     before, after, failed, at }
//
// The entry is written first, then the change is made: Auth and Firestore share
// no transaction, and an entry for a change that then failed (`failed: true`)
// is better than a change nobody recorded. If the entry can't be written the
// change isn't made. Emails are kept so an entry still reads after its account
// is gone; only admins read them (firestore.rules).

const ADMIN_AUDIT = 'admin_audit';

const actorOf = (request) => ({
  uid: request.auth.uid,
  email: (request.auth.token && request.auth.token.email) || null,
});
const targetOf = (user) => ({ uid: user.uid, email: user.email || null });

function createAdminAudit(db) {
  return {
    /** Records the change, then makes it (`change`, async); returns its result. */
    async record(request, action, user, { before = null, after = null }, change) {
      const ref = db.collection(ADMIN_AUDIT).doc();
      await ref.set({
        actor: actorOf(request),
        action,
        target: targetOf(user),
        before,
        after,
        failed: false,
        at: FieldValue.serverTimestamp(),
      });
      try {
        return await change();
      } catch (err) {
        await ref.update({ failed: true }).catch((updateErr) => {
          logger.error('admin audit: could not mark an entry failed', {
            entry: ref.id,
            error: updateErr.message,
          });
        });
        throw err;
      }
    },
  };
}

module.exports = { ADMIN_AUDIT, createAdminAudit };

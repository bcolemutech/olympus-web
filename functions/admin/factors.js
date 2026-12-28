'use strict';

const { PASSKEYS } = require('../passkeys/service');

// How a user signs in, for the Pantheon (S-407): password, Google, their
// authenticator app and their passkeys.

// Firestore takes at most 30 values in one `in`.
const IN_LIMIT = 30;
const iso = (ms) => (typeof ms === 'number' ? new Date(ms).toISOString() : null);

async function passkeyDocs(db, uids) {
  const chunks = [];
  for (let i = 0; i < uids.length; i += IN_LIMIT) chunks.push(uids.slice(i, i + IN_LIMIT));
  const snaps = await Promise.all(
    chunks.map((chunk) => db.collection(PASSKEYS).where('uid', 'in', chunk).get())
  );
  return snaps
    .flatMap((snap) => snap.docs)
    .sort((a, b) => a.data().createdAtMs - b.data().createdAtMs);
}

/** Each user's factors, by uid. `users` are Auth user records. */
async function factorsOf(db, users) {
  const docs = await passkeyDocs(
    db,
    users.map((u) => u.uid)
  );
  const factors = {};
  for (const user of users) {
    const providers = (user.providerData || []).map((p) => p.providerId);
    factors[user.uid] = {
      password: providers.includes('password'),
      google: providers.includes('google.com'),
      authenticators: ((user.multiFactor && user.multiFactor.enrolledFactors) || []).map((f) => ({
        name: f.displayName || null,
        addedAt: f.enrollmentTime ? new Date(f.enrollmentTime).toISOString() : null,
      })),
      passkeys: docs
        .filter((d) => d.data().uid === user.uid)
        .map((d) => ({
          name: d.data().name,
          addedAt: iso(d.data().createdAtMs),
          lastUsedAt: iso(d.data().lastUsedAtMs),
        })),
    };
  }
  return factors;
}

/** Removes a user's authenticator and every passkey. Their password stays. */
async function clearFactors(db, auth, uid) {
  await auth.updateUser(uid, { multiFactor: { enrolledFactors: null } });
  const batch = db.batch();
  for (const d of await passkeyDocs(db, [uid])) batch.delete(d.ref);
  await batch.commit();
}

module.exports = { factorsOf, clearFactors };

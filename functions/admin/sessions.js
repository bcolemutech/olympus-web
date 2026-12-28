'use strict';

const logger = require('firebase-functions/logger');
const { HttpsError } = require('firebase-functions/v2/https');

// Taking access away at once (S-407). An ID token is good for an hour whatever
// happens to its user, so ending someone's sessions is two things: `endSessions`
// stops theirs being renewed, and `liveCallable` refuses the token they still
// hold on their next call. Firestore's rules can't see a revoked session: what
// they allow lasts until the token runs out, within the hour.

const ENDED = new Set(['auth/id-token-revoked', 'auth/user-disabled', 'auth/user-not-found']);

function bearerFrom(request) {
  const headers = (request.rawRequest && request.rawRequest.headers) || {};
  const match = /^Bearer\s+(.+)$/i.exec(headers.authorization || '');
  return match ? match[1].trim() : null;
}

/** Refuses a signed-in caller whose session has been ended or account disabled. */
async function requireLiveSession(request, auth) {
  // `auth` is only ever set from this header, so a real caller always has one.
  const token = request.auth && bearerFrom(request);
  if (!token) return;
  try {
    await auth.verifyIdToken(token, true);
  } catch (err) {
    if (ENDED.has(err.code)) {
      throw new HttpsError('unauthenticated', 'Your access has changed. Sign in again.', {
        reason: 'session-ended',
      });
    }
    logger.error('could not check a session', { uid: request.auth.uid, error: err.message });
    throw new HttpsError('unavailable', 'Could not check your sign-in. Try again.');
  }
}

/** `onCall`, with every signed-in call checked by requireLiveSession first. */
function liveCallable(onCall, getAuth) {
  return (...args) => {
    const handler = args.pop();
    return onCall(...args, async (request, response) => {
      await requireLiveSession(request, getAuth());
      return handler(request, response);
    });
  };
}

/**
 * Ends a user's sessions everywhere, and their connected assistants: all of
 * them, or those of `appIds`.
 */
async function endSessions(uid, { auth, connections, appIds = null }) {
  await auth.revokeRefreshTokens(uid);
  await connections.revokeAll(uid, { appIds });
}

module.exports = { requireLiveSession, liveCallable, endSessions };

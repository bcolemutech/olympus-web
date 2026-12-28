'use strict';

const { HttpsError } = require('firebase-functions/v2/https');

// Strong sign-in for admins (S-406; planning/security.md LG3). A session is
// strong when it began with a passkey or used a second step: the token says so
// for as long as the session lasts. `passkey` is put there by passkeySignInFinish
// (functions/passkeys/), never by a stored claim. firestore.rules has the same
// test as strongSession(), and the pages as public/js/strong-session.js.
//
// Only what an admin role allows asks for it. Signing in, the Account page and
// everything else stay open, so an admin can always add what is missing.

function isStrongSession(token) {
  if (!token) return false;
  return token.passkey === true || !!(token.firebase && token.firebase.sign_in_second_factor);
}

const strongSessionRequired = () =>
  new HttpsError(
    'failed-precondition',
    'Admin tools need a stronger sign-in. Sign in with a passkey or your authenticator app; ' +
      'you can add one on your Account page (/account/).',
    { reason: 'strong-session' }
  );

module.exports = { isStrongSession, strongSessionRequired };

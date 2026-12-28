'use strict';

const { GoogleAuth } = require('google-auth-library');
const { PRIMARY_ORIGIN } = require('./mcp/config');

// What the Admin SDK has no call for, through the Identity Toolkit REST API
// with the function's own credentials (or the Auth emulator's): the email an
// invitation sends, whether an account has a password, and taking it away.

// Reused across calls to avoid per-call overhead.
const googleAuth = new GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/cloud-platform'],
});

async function identityToolkit(path, body) {
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const base = emulator
    ? `http://${emulator}/identitytoolkit.googleapis.com`
    : 'https://identitytoolkit.googleapis.com';
  const accessToken = emulator ? 'owner' : await googleAuth.getAccessToken();
  if (!accessToken) {
    throw new Error('Failed to obtain access token from Application Default Credentials.');
  }
  const response = await fetch(`${base}/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const json = await response.json();
  if (!response.ok) {
    const reason = (json.error && json.error.message) || JSON.stringify(json);
    throw Object.assign(new Error(`Identity Toolkit API error (${response.status}): ${reason}`), {
      reason,
    });
  }
  return json;
}

/**
 * Emails a new account its invitation. Throws if it can't. Shared by
 * inviteUser, the Palaestra's palaestraInvitePlayer and its connector's
 * invite_player.
 *
 * The email is a sign-in link that opens /account/action, which offers a
 * passkey or a password (S-405). A password-reset link can't: Google has locked
 * this project's email templates, so it opens Firebase's own page, which knows
 * only passwords. That one is still sent until the owner allows sign-in links
 * (docs/reference/security-owner-steps.md).
 */
async function sendInviteEmail(email) {
  try {
    await identityToolkit('accounts:sendOobCode', {
      requestType: 'EMAIL_SIGNIN',
      email,
      continueUrl: `${PRIMARY_ORIGIN}/account/action/`,
      canHandleCodeInApp: true,
      returnOobLink: false,
    });
  } catch (err) {
    if (!/^(OPERATION_NOT_ALLOWED|UNAUTHORIZED_DOMAIN)/.test(err.reason || '')) throw err;
    console.warn('Sign-in links are not turned on; inviting with a password link:', err.reason);
    await identityToolkit('accounts:sendOobCode', {
      requestType: 'PASSWORD_RESET',
      email,
      continueUrl: process.env.APP_URL || 'https://olympus-dfa00.web.app',
      returnOobLink: false,
    });
  }
}

const accounts = (method) =>
  `projects/${process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT}/accounts:${method}`;

async function lookUp(uid) {
  const { users } = await identityToolkit(accounts('lookup'), { localId: [uid] });
  if (!users || !users[0]) throw new Error('No such account.');
  return users[0];
}

/**
 * The ways into an account besides passkeys. An account that has used a sign-in
 * link lists the `password` provider without having a password, so the hash is
 * what tells (Google sends "REDACTED" for one we may not read).
 */
async function waysIn(uid) {
  const user = await lookUp(uid);
  return {
    password: !!user.passwordHash,
    google: (user.providerUserInfo || []).some((p) => p.providerId === 'google.com'),
  };
}

/**
 * Takes the password off an account. Not by unlinking the `password` provider:
 * that takes the email address with it, and with it "Forgot your password?".
 */
async function removePassword(uid) {
  await identityToolkit(accounts('update'), { localId: uid, deleteAttribute: ['PASSWORD'] });
  const user = await lookUp(uid);
  if (user.passwordHash) throw new Error('The password was removed, but is still reported.');
  if (!user.email) throw new Error('The password was removed, and the email address with it.');
}

module.exports = { sendInviteEmail, waysIn, removePassword };

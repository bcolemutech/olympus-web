'use strict';

const { GoogleAuth } = require('google-auth-library');

// Reused across invitations to avoid per-call overhead.
const googleAuth = new GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/cloud-platform'],
});

/**
 * Sends Firebase's password-setup email to a new account, through the Identity
 * Toolkit REST API with the function's own credentials. Throws if it can't.
 * Shared by inviteUser, the Palaestra's palaestraInvitePlayer and its connector's
 * invite_player.
 */
async function sendPasswordSetupEmail(email) {
  const continueUrl = process.env.APP_URL || 'https://olympus-dfa00.web.app';
  const accessToken = await googleAuth.getAccessToken();
  if (!accessToken) {
    throw new Error('Failed to obtain access token from Application Default Credentials.');
  }

  const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requestType: 'PASSWORD_RESET',
      email,
      continueUrl,
      returnOobLink: false,
    }),
  });

  if (!response.ok) {
    const body = await response.json();
    throw new Error(
      `Identity Toolkit API error (${response.status}): ${body.error?.message || JSON.stringify(body)}`
    );
  }
}

module.exports = { sendPasswordSetupEmail };

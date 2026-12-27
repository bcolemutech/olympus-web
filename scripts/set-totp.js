#!/usr/bin/env node

/**
 * Show or turn on authenticator apps (TOTP) as a second step in Identity
 * Platform (S-403), with one 30-second window accepted either side for clock
 * drift. Needs the Identity Platform upgrade (owner step,
 * docs/reference/security-owner-steps.md).
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT='<json>' node scripts/set-totp.js          # shows
 *   FIREBASE_SERVICE_ACCOUNT='<json>' APPLY=yes node scripts/set-totp.js # sets
 *
 * Exit codes: 0 success, 1 missing credentials, 3 API error.
 */

import { createRequire } from 'module';
import { initializeApp, cert } from 'firebase-admin/app';

const { applyTotp, matchesTotp, buildTotpConfig } = createRequire(import.meta.url)('./totp.cjs');

const saKeyJson = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!saKeyJson) {
  console.error('Error: FIREBASE_SERVICE_ACCOUNT environment variable is not set.');
  process.exit(1);
}

let serviceAccount;
try {
  serviceAccount = JSON.parse(saKeyJson);
} catch {
  console.error('Error: FIREBASE_SERVICE_ACCOUNT is not valid JSON.');
  process.exit(1);
}

const apply = process.env.APPLY === 'yes';

try {
  const credential = cert(serviceAccount);
  initializeApp({ credential });
  const { access_token: token } = await credential.getAccessToken();
  const { before, after, changed } = await applyTotp({
    project: serviceAccount.project_id,
    token,
    apply,
  });
  console.log('Wanted:', JSON.stringify(buildTotpConfig().mfa));
  console.log('Before:', JSON.stringify(before.mfa || null));
  if (!apply) {
    console.log(
      matchesTotp(before)
        ? 'Authenticator apps are already on.'
        : 'Dry run: nothing changed. Run again with APPLY=yes to set it.'
    );
  } else {
    console.log('After: ', JSON.stringify(after.mfa || null));
    console.log(changed ? 'Authenticator apps turned on.' : 'Authenticator apps were already on.');
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(3);
}

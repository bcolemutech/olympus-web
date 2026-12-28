#!/usr/bin/env node

/**
 * Show or allow sign-in links by email in Identity Platform (S-405), which the
 * invitations use (docs/reference/security-owner-steps.md).
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT='<json>' node scripts/set-email-link.js          # shows
 *   FIREBASE_SERVICE_ACCOUNT='<json>' APPLY=yes node scripts/set-email-link.js # sets
 *
 * Exit codes: 0 success, 1 missing credentials, 3 API error.
 */

import { createRequire } from 'module';
import { initializeApp, cert } from 'firebase-admin/app';

const { applyEmailLink, matchesEmailLink, buildEmailLinkConfig } = createRequire(import.meta.url)(
  './email-link.cjs'
);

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
// Only this part: `signIn` also holds the key that passwords are hashed with.
const emailPart = (config) => (config.signIn && config.signIn.email) || null;

try {
  const credential = cert(serviceAccount);
  initializeApp({ credential });
  const { access_token: token } = await credential.getAccessToken();
  const { before, after, changed } = await applyEmailLink({
    project: serviceAccount.project_id,
    token,
    apply,
  });
  console.log('Wanted:', JSON.stringify(buildEmailLinkConfig().signIn.email));
  console.log('Before:', JSON.stringify(emailPart(before)));
  if (!apply) {
    console.log(
      matchesEmailLink(before)
        ? 'Sign-in links are already allowed.'
        : 'Dry run: nothing changed. Run again with APPLY=yes to set it.'
    );
  } else {
    console.log('After: ', JSON.stringify(emailPart(after)));
    console.log(changed ? 'Sign-in links allowed.' : 'Sign-in links were already allowed.');
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(3);
}

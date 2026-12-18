#!/usr/bin/env node

/**
 * Show or set Olympus's password policy in Identity Platform (S-402): at least
 * 12 characters, at most 4096, no composition rules, enforced, a short password
 * changed at its next sign-in. Needs the Identity Platform upgrade (owner step,
 * docs/reference/security-owner-steps.md).
 *
 * Usage:
 *   FIREBASE_SERVICE_ACCOUNT='<json>' node scripts/set-password-policy.js          # shows
 *   FIREBASE_SERVICE_ACCOUNT='<json>' APPLY=yes node scripts/set-password-policy.js # sets
 *
 * Exit codes: 0 success, 1 missing credentials, 3 API error.
 */

import { createRequire } from 'module';
import { initializeApp, cert } from 'firebase-admin/app';

const { applyPolicy, matchesPolicy, POLICY } = createRequire(import.meta.url)(
  './password-policy.cjs'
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

try {
  const credential = cert(serviceAccount);
  initializeApp({ credential });
  const { access_token: token } = await credential.getAccessToken();
  const { before, after, changed } = await applyPolicy({
    project: serviceAccount.project_id,
    token,
    apply,
  });
  console.log('Wanted:', JSON.stringify(POLICY));
  console.log('Before:', JSON.stringify(before.passwordPolicyConfig || null));
  if (!apply) {
    console.log(
      matchesPolicy(before)
        ? 'The project already has this policy.'
        : 'Dry run: nothing changed. Run again with APPLY=yes to set it.'
    );
  } else {
    console.log('After: ', JSON.stringify(after.passwordPolicyConfig || null));
    console.log(changed ? 'Password policy set.' : 'Password policy was already set.');
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(3);
}

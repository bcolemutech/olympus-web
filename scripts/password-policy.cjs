'use strict';

/**
 * Olympus's password policy for Identity Platform (S-402, LG2), and the calls
 * that set it. Used by scripts/set-password-policy.js and tested by
 * tests/password-policy.test.js.
 *
 * The policy: at least 12 characters, at most 4096, no rules on character
 * types (NIST SP 800-63B: length counts, composition rules don't), enforced,
 * and `forceUpgradeOnSignin` so a password that falls short is changed at its
 * next sign-in. Leaked passwords are refused by the pages (public/js/password.js):
 * Identity Platform has no breach list.
 */

const POLICY = {
  minPasswordLength: 12,
  maxPasswordLength: 4096,
  forceUpgradeOnSignin: true,
};

const BASE = 'https://identitytoolkit.googleapis.com';
const UPDATE_MASK = 'passwordPolicyConfig';

// The `passwordPolicyConfig` the project should have.
function buildPolicyConfig(policy = POLICY) {
  return {
    passwordPolicyEnforcementState: 'ENFORCE',
    forceUpgradeOnSignin: policy.forceUpgradeOnSignin,
    passwordPolicyVersions: [
      {
        customStrengthOptions: {
          minPasswordLength: policy.minPasswordLength,
          maxPasswordLength: policy.maxPasswordLength,
          containsLowercaseCharacter: false,
          containsUppercaseCharacter: false,
          containsNumericCharacter: false,
          containsNonAlphanumericCharacter: false,
        },
      },
    ],
  };
}

// Whether a project's config already has the policy above.
function matchesPolicy(config, policy = POLICY) {
  const current = config && config.passwordPolicyConfig;
  if (!current || current.passwordPolicyEnforcementState !== 'ENFORCE') return false;
  if (Boolean(current.forceUpgradeOnSignin) !== policy.forceUpgradeOnSignin) return false;
  const versions = current.passwordPolicyVersions || [];
  const latest = versions[versions.length - 1];
  const options = (latest && latest.customStrengthOptions) || {};
  return (
    options.minPasswordLength === policy.minPasswordLength &&
    options.maxPasswordLength === policy.maxPasswordLength &&
    !options.containsLowercaseCharacter &&
    !options.containsUppercaseCharacter &&
    !options.containsNumericCharacter &&
    !options.containsNonAlphanumericCharacter
  );
}

async function call(fetchImpl, method, url, token, body) {
  const res = await fetchImpl(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (json.error && json.error.message) || JSON.stringify(json);
    throw new Error(`Identity Toolkit ${method} failed (${res.status}): ${message}`);
  }
  return json;
}

/**
 * Read the project's config, and with `apply` set the policy, then read it
 * back and check it took. Returns { before, after, changed }.
 *   project  Firebase project ID      token  an access token for it
 *   base     API origin (a stub, in tests)
 */
async function applyPolicy({ project, token, apply = false, base = BASE, fetchImpl = fetch }) {
  const url = `${base}/admin/v2/projects/${project}/config`;
  const before = await call(fetchImpl, 'GET', url, token);
  if (!apply) return { before, after: before, changed: false };

  await call(fetchImpl, 'PATCH', `${url}?updateMask=${UPDATE_MASK}`, token, {
    passwordPolicyConfig: buildPolicyConfig(),
  });
  const after = await call(fetchImpl, 'GET', url, token);
  if (!matchesPolicy(after)) {
    throw new Error('The policy was sent, but the project does not report it back as set.');
  }
  return { before, after, changed: !matchesPolicy(before) };
}

module.exports = { POLICY, UPDATE_MASK, buildPolicyConfig, matchesPolicy, applyPolicy };

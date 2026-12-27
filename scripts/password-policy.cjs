'use strict';

const { applyConfig } = require('./identity-config.cjs');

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

// Read the project's config, and with `apply` set the policy and check it took
// (identity-config.cjs has the options). Returns { before, after, changed }.
const applyPolicy = (options) =>
  applyConfig({
    ...options,
    updateMask: UPDATE_MASK,
    body: { passwordPolicyConfig: buildPolicyConfig() },
    matches: (config) => matchesPolicy(config),
  });

module.exports = { POLICY, UPDATE_MASK, buildPolicyConfig, matchesPolicy, applyPolicy };

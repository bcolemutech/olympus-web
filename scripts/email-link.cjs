'use strict';

const { applyConfig } = require('./identity-config.cjs');

/**
 * Allow sign-in links by email in Identity Platform (S-405): an invitation's
 * link then opens /account/action, which offers a passkey or a password. Used
 * by scripts/set-email-link.js and tested by tests/email-link-config.test.js.
 *
 * `passwordRequired` off is what the console calls "Email link (passwordless
 * sign-in)". Email and password go on working beside it.
 */

const UPDATE_MASK = 'signIn.email.passwordRequired';

const buildEmailLinkConfig = () => ({ signIn: { email: { passwordRequired: false } } });

// Google leaves a false field out of its answer.
function matchesEmailLink(config) {
  const email = (config && config.signIn && config.signIn.email) || {};
  return email.enabled === true && !email.passwordRequired;
}

const applyEmailLink = (options) =>
  applyConfig({
    ...options,
    updateMask: UPDATE_MASK,
    body: buildEmailLinkConfig(),
    matches: matchesEmailLink,
  });

module.exports = { UPDATE_MASK, buildEmailLinkConfig, matchesEmailLink, applyEmailLink };

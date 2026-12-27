'use strict';

const { applyConfig } = require('./identity-config.cjs');

/**
 * Turn on authenticator apps (TOTP) as a second step in Identity Platform
 * (S-403). Used by scripts/set-totp.js and tested by tests/totp-config.test.js.
 *
 * One 30-second window either side of now is accepted, for a phone whose clock
 * has drifted (Google's default is five). Only `mfa.providerConfigs` is set, so
 * SMS stays as it is: off.
 */

const ADJACENT_INTERVALS = 1;
const UPDATE_MASK = 'mfa.providerConfigs';

const buildTotpConfig = () => ({
  mfa: {
    providerConfigs: [
      { state: 'ENABLED', totpProviderConfig: { adjacentIntervals: ADJACENT_INTERVALS } },
    ],
  },
});

// Whether a project's config already accepts authenticator apps as above.
function matchesTotp(config) {
  const providers = (config && config.mfa && config.mfa.providerConfigs) || [];
  return providers.some(
    (p) =>
      p.state === 'ENABLED' &&
      !!p.totpProviderConfig &&
      p.totpProviderConfig.adjacentIntervals === ADJACENT_INTERVALS
  );
}

const applyTotp = (options) =>
  applyConfig({
    ...options,
    updateMask: UPDATE_MASK,
    body: buildTotpConfig(),
    matches: matchesTotp,
  });

module.exports = { UPDATE_MASK, buildTotpConfig, matchesTotp, applyTotp };

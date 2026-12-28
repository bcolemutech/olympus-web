'use strict';

/**
 * TOTP in front of the Auth emulator (S-403), which has none: a page's calls to
 * the Identity Toolkit are routed here. Those about a second step are answered
 * as Identity Platform answers them; the rest go to the emulator, with an
 * account's authenticator added to what comes back. So the pages run the real
 * SDK against real accounts, and only Google's side of TOTP is a stand-in.
 *
 *   const totp = standInTotp();
 *   await totp.route(page);
 *   totp.enrol(localId)            → the secret, already set up
 *   totp.factorOf(localId)         → { secret, displayName, ... } or undefined
 *   totpCode(secret, atMs)         → the 6 digits an app would show
 */

const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const newSecret = () =>
  [...crypto.randomBytes(32)].map((b) => ALPHABET[b % ALPHABET.length]).join('');

// RFC 6238: SHA-1, 6 digits, 30 seconds.
function totpCode(secret, at = Date.now()) {
  const bits = [...secret].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const mac = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = mac[19] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(6, '0');
}

// One window either side, as the project is set (scripts/totp.cjs).
const accepts = (secret, code) =>
  [-30000, 0, 30000].some((drift) => totpCode(secret, Date.now() + drift) === code);

const claims = (idToken) =>
  JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));

// Google's token for a session that used its second step. The emulator's tokens
// are unsigned, so this one is as good to it.
function withSecondFactor(idToken) {
  const [head, , signature] = idToken.split('.');
  const body = claims(idToken);
  body.firebase = { ...body.firebase, sign_in_second_factor: 'totp' };
  return [head, Buffer.from(JSON.stringify(body)).toString('base64url'), signature].join('.');
}

function standInTotp() {
  const factors = new Map(); // localId → its authenticator
  const setups = new Map(); // sessionInfo → a secret not yet confirmed
  const pending = new Map(); // mfaPendingCredential → the sign-in waiting for a code
  const refreshTokens = new Map(); // localId → the latest refresh token
  const calls = [];
  const options = { on: true, endSessionOnRemove: false };

  const factorInfo = (f) => ({
    mfaEnrollmentId: f.id,
    displayName: f.displayName,
    enrolledAt: f.enrolledAt,
    totpInfo: {},
  });

  function enrol(localId, { secret = newSecret(), displayName = 'My phone' } = {}) {
    const id = crypto.randomUUID();
    factors.set(localId, { id, secret, displayName, enrolledAt: new Date().toISOString() });
    return secret;
  }

  // What Identity Platform answers about second steps: [status, body].
  const refuse = (message) => [400, { error: { code: 400, message } }];
  const own = {
    'mfaEnrollment:start': ({ idToken }) => {
      if (!options.on) return refuse('OPERATION_NOT_ALLOWED : TOTP based MFA not enabled.');
      const who = claims(idToken);
      if (!who.email_verified) return refuse('UNVERIFIED_EMAIL');
      const sessionInfo = crypto.randomUUID();
      const secret = newSecret();
      setups.set(sessionInfo, { localId: who.user_id, secret });
      return [
        200,
        {
          totpSessionInfo: {
            sharedSecretKey: secret,
            verificationCodeLength: 6,
            hashingAlgorithm: 'SHA1',
            periodSec: 30,
            sessionInfo,
            finalizeEnrollmentTime: new Date(Date.now() + 300000).toISOString(),
          },
        },
      ];
    },
    'mfaEnrollment:finalize': ({ idToken, displayName, totpVerificationInfo }) => {
      const setup = setups.get(totpVerificationInfo.sessionInfo);
      if (!setup) return refuse('INVALID_SESSION_INFO');
      if (!accepts(setup.secret, totpVerificationInfo.verificationCode))
        return refuse('INVALID_CODE');
      enrol(setup.localId, { secret: setup.secret, displayName });
      return [200, { idToken, refreshToken: refreshTokens.get(setup.localId), totpAuthInfo: {} }];
    },
    'mfaEnrollment:withdraw': ({ idToken, mfaEnrollmentId }) => {
      const localId = claims(idToken).user_id;
      const factor = factors.get(localId);
      if (!factor || factor.id !== mfaEnrollmentId) return refuse('MFA_ENROLLMENT_NOT_FOUND');
      factors.delete(localId);
      if (options.endSessionOnRemove) return refuse('TOKEN_EXPIRED');
      return [200, { idToken, refreshToken: refreshTokens.get(localId) }];
    },
    'mfaSignIn:finalize': ({ mfaPendingCredential, mfaEnrollmentId, totpVerificationInfo }) => {
      const waiting = pending.get(mfaPendingCredential);
      if (!waiting) return refuse('INVALID_MFA_PENDING_CREDENTIAL');
      const factor = factors.get(waiting.localId);
      if (!factor || factor.id !== mfaEnrollmentId) return refuse('MFA_ENROLLMENT_NOT_FOUND');
      if (!accepts(factor.secret, totpVerificationInfo.verificationCode))
        return refuse('INVALID_CODE');
      pending.delete(mfaPendingCredential);
      return [
        200,
        { idToken: withSecondFactor(waiting.idToken), refreshToken: waiting.refreshToken },
      ];
    },
  };

  // An emulator's answer, as it would be for an account with an authenticator.
  function withFactor(call, json) {
    if (call === 'lookup')
      for (const user of json.users || []) {
        const factor = factors.get(user.localId);
        if (factor) user.mfaInfo = [factorInfo(factor)];
      }
    if (/^signInWith/.test(call) && json.idToken) {
      const { localId, idToken, refreshToken } = json;
      refreshTokens.set(localId, refreshToken);
      const factor = factors.get(localId);
      if (factor) {
        const mfaPendingCredential = crypto.randomUUID();
        pending.set(mfaPendingCredential, { localId, idToken, refreshToken });
        delete json.idToken;
        delete json.refreshToken;
        return { ...json, mfaPendingCredential, mfaInfo: [factorInfo(factor)] };
      }
    }
    return json;
  }

  async function route(page) {
    await page.route(/identitytoolkit\.googleapis\.com\/v\d\/accounts[:/]/, async (r) => {
      const request = r.request();
      const headers = { 'access-control-allow-origin': '*' };
      const call = new URL(request.url()).pathname.split(/accounts[:/]/)[1];
      if (request.method() !== 'POST') return r.continue();
      if (own[call]) {
        calls.push(call);
        const [status, body] = own[call](request.postDataJSON());
        return r.fulfill({ status, headers, json: body });
      }
      const response = await r.fetch();
      if (!response.ok()) return r.fulfill({ response });
      return r.fulfill({
        status: 200,
        headers,
        json: withFactor(call, await response.json()),
      });
    });
  }

  return { route, enrol, factorOf: (localId) => factors.get(localId), calls, options, pending };
}

module.exports = { standInTotp, totpCode };

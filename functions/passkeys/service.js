'use strict';

const crypto = require('crypto');
const logger = require('firebase-functions/logger');
const { HttpsError } = require('firebase-functions/v2/https');
const { PRIMARY_ORIGIN, isEmulator } = require('../mcp/config');

// Passkeys (S-404; planning/security.md §0 LG4): WebAuthn verified here, then a
// Firebase custom token. A sign-in with one is whole on its own (the device
// asked for a face, a fingerprint or its PIN), and its ID token says
// `passkey: true` beside the user's claims, for as long as the session lasts.
//
//   auth_challenges/{sha256 of the challenge}   one use, 5 minutes, then a TTL
//   auth_challenges/lock_{sha256 of the uid}    held while a way in is taken away
//   auth_passkeys/{sha256 of the credential ID} one per passkey
//
// An account may go without a password (S-405, LG5), but never without a way in:
// its password goes only while it has a passkey, and its last passkey only while
// it has a password or Google.
//
// Both are for the server only. A refusal carries `details.reason`, which
// public/js/passkeys.js turns into words.

const CHALLENGES = 'auth_challenges';
const PASSKEYS = 'auth_passkeys';

const CHALLENGE_MS = 5 * 60 * 1000;
// Adding or removing a passkey needs a sign-in this recent, as Firebase asks
// for its own sensitive changes.
const RECENT_SIGN_IN_MS = 5 * 60 * 1000;
// Longer than a call can run (60 seconds), so a lock outlives its holder.
const LOCK_MS = 2 * 60 * 1000;
const MAX_PASSKEYS = 20;
const MAX_NAME = 40;
// A response is a few KB; anything far bigger isn't one.
const MAX_RESPONSE = 32 * 1024;
// EdDSA, ES256, RS256: what phones, laptops and security keys make.
const ALGORITHMS = [-8, -7, -257];

// Signed out, anyone can call: each address has a budget. A page left open
// asks for a new challenge every few minutes, and a household shares an address.
const LIMITS = {
  passkey_begin_ip: { limit: 120, windowMs: 10 * 60 * 1000 },
  passkey_finish_ip: { limit: 30, windowMs: 10 * 60 * 1000 },
};

const CLAIMS = { passkey: true };

const sha256 = (data) => crypto.createHash('sha256').update(data);
const docId = (text) => sha256(text).digest('hex');
// What the passkey keeps as its account: the uid's hash, always 32 bytes.
const userHandle = (uid) => sha256(`olympus:${uid}`).digest();
const iso = (ms) => (typeof ms === 'number' ? new Date(ms).toISOString() : null);

function refuse(code, reason, message) {
  return new HttpsError(code, message, { reason });
}
const REFUSALS = {
  expired: () =>
    refuse('failed-precondition', 'expired', 'That took too long, or was used already. Try again.'),
  unknown: () => refuse('unauthenticated', 'unknown', 'Olympus does not know that passkey.'),
  refused: () => refuse('unauthenticated', 'refused', 'That passkey could not be checked.'),
  otherAccount: () =>
    refuse('permission-denied', 'otherAccount', 'That passkey belongs to another account.'),
  disabled: () => refuse('permission-denied', 'disabled', 'This account has been disabled.'),
  tooMany: () => refuse('resource-exhausted', 'tooMany', 'Too many attempts. Wait a little.'),
  recent: () => refuse('failed-precondition', 'recent', 'Sign in again first.'),
  busy: () =>
    refuse(
      'aborted',
      'busy',
      'Another change to this account is under way. Try again in a moment.'
    ),
  last: () =>
    refuse(
      'failed-precondition',
      'last',
      'This is your only way to sign in. Add a password or another passkey first.'
    ),
  noPasskey: () => refuse('failed-precondition', 'noPasskey', 'Add a passkey first.'),
  withPasskey: () =>
    refuse('failed-precondition', 'withPasskey', 'Sign in again with your passkey first.'),
  unavailable: () => refuse('unavailable', 'unavailable', 'Passkeys are not ready to use yet.'),
};

// Which site the passkeys belong to. Fixed in production, never read from the
// request; under the emulators, the localhost page that called.
function relyingParty(request) {
  if (isEmulator()) {
    const origin = String((request.rawRequest && request.rawRequest.headers.origin) || '');
    return { id: 'localhost', origin: /^http:\/\/localhost(:\d+)?$/.test(origin) ? origin : '' };
  }
  return { id: new URL(PRIMARY_ORIGIN).hostname, origin: PRIMARY_ORIGIN };
}

// The caller's address: the last hop, which Google's front end adds. Earlier
// ones come from the caller, who could make up a new one each time.
function callerAddress(request) {
  const raw = request.rawRequest || {};
  const hops = String((raw.headers && raw.headers['x-forwarded-for']) || '').split(',');
  return hops[hops.length - 1].trim() || raw.ip || 'unknown';
}

function requireSignedIn(request) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }
  return request.auth.uid;
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.replace(/\p{C}+/gu, ' ').trim() : '';
  if (!name || name.length > MAX_NAME) {
    throw new HttpsError('invalid-argument', `A name has 1 to ${MAX_NAME} characters.`);
  }
  return name;
}

// The browser's answer: enough of its shape to read the challenge it signed.
// Everything in it is checked by the library after this.
function readResponse(data) {
  const response = data && data.response;
  const inner = response && response.response;
  if (
    !inner ||
    typeof response.id !== 'string' ||
    typeof inner.clientDataJSON !== 'string' ||
    JSON.stringify(response).length > MAX_RESPONSE
  ) {
    throw new HttpsError('invalid-argument', 'A passkey response is required.');
  }
  let challenge;
  try {
    challenge = JSON.parse(Buffer.from(inner.clientDataJSON, 'base64url').toString()).challenge;
  } catch {
    challenge = null;
  }
  if (typeof challenge !== 'string' || !challenge) {
    throw new HttpsError('invalid-argument', 'A passkey response is required.');
  }
  return { response, challenge };
}

function createPasskeyService({
  db,
  auth,
  accounts,
  rateLimiter,
  site = relyingParty,
  now = () => Date.now(),
}) {
  const { Timestamp } = require('firebase-admin/firestore');
  // Loaded on first use: only these callables need it.
  const webauthn = () => require('@simplewebauthn/server');
  const challenges = db.collection(CHALLENGES);
  const passkeys = db.collection(PASSKEYS);

  async function limit(bucket, request) {
    const { allowed } = await rateLimiter.consume(bucket, callerAddress(request));
    if (!allowed) throw REFUSALS.tooMany();
  }

  function requireRecentSignIn(request) {
    const uid = requireSignedIn(request);
    const signedInAt = Number(request.auth.token && request.auth.token.auth_time) * 1000;
    if (!(now() - signedInAt <= RECENT_SIGN_IN_MS)) throw REFUSALS.recent();
    return uid;
  }

  async function keepChallenge(kind, uid, challenge) {
    const expiresAtMs = now() + CHALLENGE_MS;
    await challenges.doc(docId(challenge)).set({
      kind,
      uid,
      expiresAtMs,
      expireAt: Timestamp.fromMillis(expiresAtMs),
    });
  }

  // Use a challenge up, whatever comes of it: read and deleted together, so
  // two answers to one challenge can't both pass.
  async function takeChallenge(kind, uid, challenge) {
    const ref = challenges.doc(docId(challenge));
    const kept = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) tx.delete(ref);
      return snap.data();
    });
    if (!kept || kept.kind !== kind || kept.uid !== uid || kept.expiresAtMs <= now()) {
      throw REFUSALS.expired();
    }
  }

  async function ofUser(uid) {
    const snap = await passkeys.where('uid', '==', uid).get();
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  }

  // One change at a time to the ways into an account: taking the password and
  // the last passkey away at once would each see the other still there.
  async function holding(uid, work) {
    const ref = challenges.doc(`lock_${docId(uid)}`);
    const holder = crypto.randomUUID();
    await db.runTransaction(async (tx) => {
      const held = (await tx.get(ref)).data();
      if (held && held.expiresAtMs > now()) throw REFUSALS.busy();
      const expiresAtMs = now() + LOCK_MS;
      tx.set(ref, {
        kind: 'lock',
        uid,
        holder,
        expiresAtMs,
        expireAt: Timestamp.fromMillis(expiresAtMs),
      });
    });
    try {
      return await work();
    } finally {
      await db
        .runTransaction(async (tx) => {
          const held = (await tx.get(ref)).data();
          if (held && held.holder === holder) tx.delete(ref);
        })
        // It runs out by itself; how the work went is what matters.
        .catch((err) => logger.warn('passkeys: a lock was not let go', { error: err.message }));
    }
  }

  async function ownPasskey(uid, id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
      throw new HttpsError('invalid-argument', 'A valid passkey id is required.');
    }
    const ref = passkeys.doc(id);
    const snap = await ref.get();
    // Someone else's is told the same as a missing one.
    if (!snap.exists || snap.data().uid !== uid) {
      throw new HttpsError('not-found', 'Passkey not found.');
    }
    return ref;
  }

  const descriptor = (p) => ({ id: p.credentialId, transports: p.transports });

  return {
    async registerBegin(request) {
      const uid = requireRecentSignIn(request);
      const [user, existing] = await Promise.all([auth.getUser(uid), ofUser(uid)]);
      if (existing.length >= MAX_PASSKEYS) {
        throw refuse(
          'failed-precondition',
          'full',
          `An account has at most ${MAX_PASSKEYS} passkeys. Remove one first.`
        );
      }
      const options = await webauthn().generateRegistrationOptions({
        rpName: 'Olympus',
        rpID: site(request).id,
        userName: user.email || uid,
        userDisplayName: user.displayName || user.email || uid,
        userID: new Uint8Array(userHandle(uid)),
        timeout: CHALLENGE_MS,
        attestationType: 'none',
        excludeCredentials: existing.map(descriptor),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
        supportedAlgorithmIDs: ALGORITHMS,
      });
      await keepChallenge('register', uid, options.challenge);
      return { options };
    },

    async registerFinish(request) {
      const uid = requireRecentSignIn(request);
      const name = cleanName(request.data && request.data.name);
      const { response, challenge } = readResponse(request.data);
      await takeChallenge('register', uid, challenge);
      const { id: rpID, origin } = site(request);
      let info;
      try {
        const result = await webauthn().verifyRegistrationResponse({
          response,
          expectedChallenge: challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          supportedAlgorithmIDs: ALGORITHMS,
        });
        if (!result.verified) throw new Error('not verified');
        info = result.registrationInfo;
      } catch (err) {
        logger.warn('passkey registration refused', { uid, error: err.message });
        throw REFUSALS.refused();
      }
      // Olympus asks for a passkey without asking who you are first, so one the
      // device won't list (an old security key) could never be used.
      const props = response.clientExtensionResults && response.clientExtensionResults.credProps;
      if (props && props.rk === false) {
        throw refuse(
          'failed-precondition',
          'notKept',
          'That device cannot keep a passkey. Use a phone, a computer or a newer security key.'
        );
      }
      const { credential } = info;
      const createdAtMs = now();
      const ref = passkeys.doc(docId(credential.id));
      try {
        await ref.create({
          uid,
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString('base64url'),
          counter: credential.counter,
          transports: credential.transports || [],
          backedUp: info.credentialBackedUp,
          name,
          createdAtMs,
          lastUsedAtMs: null,
        });
      } catch (err) {
        // 6 is ALREADY_EXISTS: one passkey is one account's, once.
        if (err.code !== 6) throw err;
        throw refuse('already-exists', 'exists', 'That passkey is already set up.');
      }
      logger.info('passkey added', { uid, passkey: ref.id });
      return { id: ref.id, name, createdAt: iso(createdAtMs), lastUsedAt: null };
    },

    // Signed out, any passkey of ours will do. Signed in (confirming it's you
    // on the Account page), only the caller's own.
    async signInBegin(request) {
      await limit('passkey_begin_ip', request);
      const uid = (request.auth && request.auth.uid) || null;
      const options = await webauthn().generateAuthenticationOptions({
        rpID: site(request).id,
        timeout: CHALLENGE_MS,
        userVerification: 'required',
        allowCredentials: uid ? (await ofUser(uid)).map(descriptor) : [],
      });
      await keepChallenge('sign-in', uid, options.challenge);
      return { options };
    },

    async signInFinish(request) {
      await limit('passkey_finish_ip', request);
      const uid = (request.auth && request.auth.uid) || null;
      const { response, challenge } = readResponse(request.data);
      await takeChallenge('sign-in', uid, challenge);

      const ref = passkeys.doc(docId(response.id));
      const passkey = (await ref.get()).data();
      if (!passkey) throw REFUSALS.unknown();
      const { id: rpID, origin } = site(request);

      let info;
      try {
        const handle = response.response.userHandle;
        if (handle && handle !== userHandle(passkey.uid).toString('base64url')) {
          throw new Error('the user handle is another account’s');
        }
        const result = await webauthn().verifyAuthenticationResponse({
          response,
          expectedChallenge: challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            id: passkey.credentialId,
            publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')),
            counter: passkey.counter,
            transports: passkey.transports,
          },
        });
        if (!result.verified) throw new Error('not verified');
        info = result.authenticationInfo;
      } catch (err) {
        logger.warn('passkey sign-in refused', { passkey: ref.id, error: err.message });
        throw REFUSALS.refused();
      }
      if (uid && passkey.uid !== uid) throw REFUSALS.otherAccount();

      let user;
      try {
        user = await auth.getUser(passkey.uid);
      } catch (err) {
        if (err.code !== 'auth/user-not-found') throw err;
        throw REFUSALS.unknown();
      }
      if (user.disabled) throw REFUSALS.disabled();

      // The counter is checked again as it is written: it may have moved, or
      // the passkey been removed, since it was read.
      await db.runTransaction(async (tx) => {
        const current = (await tx.get(ref)).data();
        if (!current) throw REFUSALS.unknown();
        const counted = info.newCounter > 0 || current.counter > 0;
        if (counted && info.newCounter <= current.counter) throw REFUSALS.refused();
        tx.update(ref, {
          counter: info.newCounter,
          backedUp: info.credentialBackedUp,
          lastUsedAtMs: now(),
        });
      });

      try {
        return { token: await auth.createCustomToken(passkey.uid, CLAIMS) };
      } catch (err) {
        logger.error(
          'passkey sign-in: could not sign a custom token. The functions’ service account needs ' +
            'Service Account Token Creator on itself (docs/reference/security-owner-steps.md).',
          { error: err.message }
        );
        throw REFUSALS.unavailable();
      }
    },

    async list(request) {
      const uid = requireSignedIn(request);
      const [mine, ways] = await Promise.all([
        ofUser(uid),
        // The passkeys are still worth showing without this.
        accounts.waysIn(uid).catch((err) => {
          logger.error('passkeys: could not read how an account signs in', { error: err.message });
          return { password: null };
        }),
      ]);
      return {
        hasPassword: ways.password,
        passkeys: mine.map((p) => ({
          id: p.id,
          name: p.name,
          createdAt: iso(p.createdAtMs),
          lastUsedAt: iso(p.lastUsedAtMs),
        })),
      };
    },

    async rename(request) {
      const uid = requireSignedIn(request);
      const name = cleanName(request.data && request.data.name);
      const ref = await ownPasskey(uid, request.data.id);
      await ref.update({ name });
      return { id: ref.id, name };
    },

    async remove(request) {
      const uid = requireRecentSignIn(request);
      const ref = await ownPasskey(uid, request.data && request.data.id);
      await holding(uid, async () => {
        const others = (await ofUser(uid)).filter((p) => p.id !== ref.id);
        if (!others.length) {
          const ways = await accounts.waysIn(uid);
          if (!ways.password && !ways.google) throw REFUSALS.last();
        }
        await ref.delete();
      });
      logger.info('passkey removed', { uid, passkey: ref.id });
      return { removed: true, id: ref.id };
    },

    // Only from a session a passkey began: that shows one works, on a device
    // they have, before the password goes.
    async removePassword(request) {
      const uid = requireRecentSignIn(request);
      if (request.auth.token.passkey !== true) throw REFUSALS.withPasskey();
      await holding(uid, async () => {
        if (!(await ofUser(uid)).length) throw REFUSALS.noPasskey();
        await accounts.removePassword(uid);
      });
      logger.info('password removed', { uid });
      return { removed: true };
    },
  };
}

module.exports = { createPasskeyService, relyingParty, LIMITS, CHALLENGES, PASSKEYS };

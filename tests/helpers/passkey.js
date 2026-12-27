'use strict';

/**
 * A passkey in software (S-404): makes the answers a phone or a security key
 * would, as the browser hands them to our functions, so a test can also make
 * wrong ones.
 *
 *   const key = softwarePasskey();
 *   key.register(options, { origin, rpId })     the answer to registration
 *   key.signIn(options, { origin, counter })    the answer to a sign-in
 */

const crypto = require('crypto');

const sha256 = (data) => crypto.createHash('sha256').update(data).digest();
const b64 = (data) => Buffer.from(data).toString('base64url');

// The little of CBOR an authenticator writes: integers, bytes, text and maps.
function cbor(value) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  };
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') return Buffer.concat([head(3, value.length), Buffer.from(value)]);
  const entries = [...value];
  return Buffer.concat([
    head(5, entries.length),
    ...entries.flatMap(([k, v]) => [cbor(k), cbor(v)]),
  ]);
}

function softwarePasskey({ origin = 'https://bcoletech.com', rpId = 'bcoletech.com' } = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credentialId = crypto.randomBytes(32);
  const id = b64(credentialId);
  let handle = null;
  let count = 0;

  const clientData = (type, challenge, from) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: from, crossOrigin: false }));

  // Flags: 1 someone was there, 4 the device knew them, 64 a new key follows.
  function authData({ rp, verified, counter, key }) {
    const tail = Buffer.alloc(5);
    tail[0] = 1 | (verified ? 4 : 0) | (key ? 64 : 0);
    tail.writeUInt32BE(counter, 1);
    return Buffer.concat([sha256(rp), tail, ...(key ? [key] : [])]);
  }

  return {
    id,
    register(options, { from = origin, rp = rpId, verified = true, kept = true } = {}) {
      handle = options.user.id;
      const jwk = publicKey.export({ format: 'jwk' });
      const cose = cbor(
        new Map([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x, 'base64url')],
          [-3, Buffer.from(jwk.y, 'base64url')],
        ])
      );
      const length = Buffer.from([0, credentialId.length]);
      const key = Buffer.concat([Buffer.alloc(16), length, credentialId, cose]);
      const attestationObject = cbor(
        new Map([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authData({ rp, verified, counter: 0, key })],
        ])
      );
      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: b64(clientData('webauthn.create', options.challenge, from)),
          attestationObject: b64(attestationObject),
          transports: ['internal'],
        },
        clientExtensionResults: { credProps: { rk: kept } },
      };
    },
    signIn(
      options,
      {
        from = origin,
        rp = rpId,
        verified = true,
        counter = (count += 1),
        userHandle = handle,
      } = {}
    ) {
      const data = authData({ rp, verified, counter });
      const client = clientData('webauthn.get', options.challenge, from);
      const signature = crypto.sign('sha256', Buffer.concat([data, sha256(client)]), privateKey);
      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: b64(client),
          authenticatorData: b64(data),
          signature: b64(signature),
          userHandle,
        },
        clientExtensionResults: {},
      };
    },
  };
}

module.exports = { softwarePasskey };

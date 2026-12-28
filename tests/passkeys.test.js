'use strict';

/**
 * Passkeys on the server (S-404 / #1057; functions/passkeys/service.js), with
 * a software passkey (helpers/passkey.js) and the Firestore emulator. Auth and
 * the clock are stood in for.
 *   - register and sign in; the custom token carries `passkey: true`;
 *   - refused: a challenge used twice, an expired one, one made for something
 *     or someone else, a wrong origin or RP ID, no user verification, a
 *     counter that goes back, an unknown passkey, another user's handle, a
 *     disabled or deleted account;
 *   - adding and removing need a recent sign-in; a list shows only your own;
 *   - without a password (S-405 / #1058): it goes only after a passkey sign-in,
 *     and never the last way in, even when two go at once;
 *   - signed-out calls have a budget by address;
 *   - `passkey` is a claim Firebase signs (it refuses `amr`).
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test "cd tests && npx jest passkeys.test"
 */

const PROJECT = 'demo-passkeys';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

const { initializeApp, deleteApp } = require('../functions/node_modules/firebase-admin/lib/app');
const { getFirestore } = require('../functions/node_modules/firebase-admin/lib/firestore');
const {
  createPasskeyService,
  relyingParty,
  LIMITS,
  CHALLENGES,
  PASSKEYS,
} = require('../functions/passkeys/service');
const { createInMemoryRateLimiter } = require('../functions/mcp/rate-limit');
const { softwarePasskey } = require('./helpers/passkey');

const app = initializeApp({ projectId: PROJECT }, PROJECT);
const db = getFirestore(app);
afterAll(() => deleteApp(app));
// The functions' own log lines.
for (const level of ['info', 'warn', 'error']) jest.spyOn(console, level).mockImplementation();

const MINUTE = 60 * 1000;
let clock;
let users;
let service;
let signFails;

const auth = {
  async getUser(uid) {
    if (!users[uid]) throw Object.assign(new Error('none'), { code: 'auth/user-not-found' });
    return { uid, ...users[uid] };
  },
  async createCustomToken(uid, claims) {
    if (signFails) throw new Error('Permission iam.serviceAccounts.signBlob denied');
    return JSON.stringify({ uid, claims });
  },
};

// How an account signs in besides passkeys (functions/identity.js).
const accounts = {
  async waysIn(uid) {
    if (users[uid].lookupFails) throw new Error('down');
    return { password: !!users[uid].password, google: !!users[uid].google };
  },
  async removePassword(uid) {
    await users[uid].slowly;
    if (users[uid].removalFails) throw new Error('down');
    users[uid].password = false;
  },
};

beforeEach(async () => {
  for (const name of [CHALLENGES, PASSKEYS]) await db.recursiveDelete(db.collection(name));
  clock = Date.UTC(2027, 0, 1);
  signFails = false;
  users = {
    ada: { email: 'ada@example.test', password: true },
    ben: { email: 'ben@example.test', password: true },
  };
  service = createPasskeyService({
    db,
    auth,
    accounts,
    now: () => clock,
    rateLimiter: createInMemoryRateLimiter({ limits: LIMITS, now: () => clock }),
  });
});

const request = (uid, data, { signedInAgo = 0, address = '203.0.113.5', passkey } = {}) => ({
  auth: uid && { uid, token: { auth_time: Math.floor((clock - signedInAgo) / 1000), passkey } },
  data,
  rawRequest: { headers: { 'x-forwarded-for': address } },
});

async function add(uid, key, { name = 'Mac', answer } = {}) {
  const { options } = await service.registerBegin(request(uid));
  return service.registerFinish(request(uid, { name, response: key.register(options, answer) }));
}

async function signIn(key, answer, uid = null) {
  const { options } = await service.signInBegin(request(uid));
  const { token } = await service.signInFinish(
    request(uid, { response: key.signIn(options, answer) })
  );
  return JSON.parse(token);
}

const refusal = async (promise) => {
  const error = await promise.then(
    () => null,
    (e) => e
  );
  expect(error).not.toBeNull();
  return (error.details && error.details.reason) || error.code || error.message;
};
const stored = async (name) => (await db.collection(name).get()).docs.map((d) => d.data());

describe('registering and signing in', () => {
  test('a passkey is kept for its user, and signs them in', async () => {
    const key = softwarePasskey();
    const added = await add('ada', key);
    expect(added).toMatchObject({ name: 'Mac', lastUsedAt: null });
    const [kept] = await stored(PASSKEYS);
    expect(kept).toMatchObject({ uid: 'ada', credentialId: key.id, transports: ['internal'] });

    clock += MINUTE;
    expect(await signIn(key)).toEqual({ uid: 'ada', claims: { passkey: true } });
    const { passkeys } = await service.list(request('ada'));
    expect(passkeys).toEqual([
      {
        id: added.id,
        name: 'Mac',
        createdAt: '2027-01-01T00:00:00.000Z',
        lastUsedAt: '2027-01-01T00:01:00.000Z',
      },
    ]);
    expect(await stored(CHALLENGES)).toEqual([]);
  });

  test('the browser is asked for verification, and told which passkeys are there', async () => {
    const key = softwarePasskey();
    await add('ada', key);
    const { options } = await service.registerBegin(request('ada'));
    expect(options).toMatchObject({
      rp: { id: 'bcoletech.com', name: 'Olympus' },
      user: { name: 'ada@example.test' },
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      excludeCredentials: [{ id: key.id }],
    });
    // Signed out, nothing says who has a passkey; signed in, your own are named.
    const out = (await service.signInBegin(request(null))).options;
    expect(out).toMatchObject({ rpId: 'bcoletech.com', userVerification: 'required' });
    expect(out.allowCredentials || []).toEqual([]);
    const mine = (await service.signInBegin(request('ada'))).options;
    expect(mine.allowCredentials).toMatchObject([{ id: key.id }]);
  });

  test('a passkey whose counter stays at 0, as synced ones do, keeps working', async () => {
    const key = softwarePasskey();
    await add('ada', key);
    await signIn(key, { counter: 0 });
    expect((await signIn(key, { counter: 0 })).uid).toBe('ada');
  });

  test('Firebase signs the claim, and refuses the reserved `amr`', async () => {
    const {
      FirebaseTokenGenerator,
    } = require('../functions/node_modules/firebase-admin/lib/auth/token-generator');
    const signer = {
      algorithm: 'none',
      sign: async () => Buffer.from(''),
      getAccountId: async () => 'functions@example.test',
    };
    const generator = new FirebaseTokenGenerator(signer);
    const token = await generator.createCustomToken('ada', { passkey: true });
    const body = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    expect(body.claims).toEqual({ passkey: true });
    expect(() => generator.createCustomToken('ada', { amr: 'passkey' })).toThrow(/reserved/);
  });
});

describe('refused at sign-in', () => {
  let key;
  beforeEach(async () => {
    key = softwarePasskey();
    await add('ada', key);
  });

  test('an answer sent twice', async () => {
    const { options } = await service.signInBegin(request(null));
    const response = key.signIn(options);
    await service.signInFinish(request(null, { response }));
    expect(await refusal(service.signInFinish(request(null, { response })))).toBe('expired');
  });

  test('two answers to one challenge at once: only one passes', async () => {
    const { options } = await service.signInBegin(request(null));
    const answers = [key.signIn(options), key.signIn(options)];
    const results = await Promise.allSettled(
      answers.map((response) => service.signInFinish(request(null, { response })))
    );
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  test('a challenge is used up by a wrong answer too', async () => {
    const { options } = await service.signInBegin(request(null));
    const send = (answer) =>
      service.signInFinish(request(null, { response: key.signIn(options, answer) }));
    expect(await refusal(send({ from: 'https://evil.example' }))).toBe('refused');
    expect(await refusal(send())).toBe('expired');
  });

  test('a challenge 5 minutes old, and one never given', async () => {
    const { options } = await service.signInBegin(request(null));
    clock += 5 * MINUTE;
    const send = (o) => service.signInFinish(request(null, { response: key.signIn(o) }));
    expect(await refusal(send(options))).toBe('expired');
    expect(await refusal(send({ challenge: 'bWFkZS11cA' }))).toBe('expired');
  });

  test('a challenge given for adding a passkey, or to another session', async () => {
    const adding = (await service.registerBegin(request('ada'))).options;
    expect(
      await refusal(service.signInFinish(request('ada', { response: key.signIn(adding) })))
    ).toBe('expired');
    const bens = (await service.signInBegin(request('ben'))).options;
    expect(await refusal(service.signInFinish(request(null, { response: key.signIn(bens) })))).toBe(
      'expired'
    );
  });

  test.each([
    ['another origin', { from: 'https://bcoletech.com.evil.example' }],
    ['a subdomain', { from: 'https://www.bcoletech.com' }],
    ['another RP ID', { rp: 'evil.example' }],
    ['no user verification', { verified: false }],
    ['another account’s handle', { userHandle: 'c29tZW9uZSBlbHNl' }],
  ])('%s', async (_, answer) => {
    expect(await refusal(signIn(key, answer))).toBe('refused');
  });

  test('a signature by another key', async () => {
    const other = softwarePasskey();
    const { options } = await service.signInBegin(request(null));
    const response = { ...other.signIn(options), id: key.id, rawId: key.id };
    delete response.response.userHandle;
    expect(await refusal(service.signInFinish(request(null, { response })))).toBe('refused');
  });

  test('a counter that goes back or stands still, as a copied key’s would', async () => {
    await signIn(key, { counter: 7 });
    expect(await refusal(signIn(key, { counter: 6 }))).toBe('refused');
    expect(await refusal(signIn(key, { counter: 7 }))).toBe('refused');
    expect((await signIn(key, { counter: 8 })).uid).toBe('ada');
  });

  test('a passkey nobody has, or that was removed', async () => {
    expect(await refusal(signIn(softwarePasskey()))).toBe('unknown');
    const [{ id }] = (await service.list(request('ada'))).passkeys;
    await service.remove(request('ada', { id }));
    expect(await refusal(signIn(key))).toBe('unknown');
  });

  test('a disabled or deleted account', async () => {
    users.ada.disabled = true;
    expect(await refusal(signIn(key))).toBe('disabled');
    delete users.ada;
    expect(await refusal(signIn(key))).toBe('unknown');
  });

  test('someone else’s passkey, when confirming who is signed in', async () => {
    expect((await signIn(key, {}, 'ada')).uid).toBe('ada');
    expect(await refusal(signIn(key, {}, 'ben'))).toBe('otherAccount');
  });

  test('says so when the functions may not sign tokens yet (the owner’s step)', async () => {
    signFails = true;
    expect(await refusal(signIn(key))).toBe('unavailable');
  });

  test('what is not a passkey’s answer', async () => {
    for (const data of [undefined, {}, { response: { id: 'x' } }]) {
      expect(await refusal(service.signInFinish(request(null, data)))).toBe('invalid-argument');
    }
    const response = { id: 'x', response: { clientDataJSON: 'bm90IGpzb24' } };
    expect(await refusal(service.signInFinish(request(null, { response })))).toBe(
      'invalid-argument'
    );
  });
});

describe('adding, renaming and removing', () => {
  test('adding and removing need a sign-in from the last 5 minutes', async () => {
    const { id } = await add('ada', softwarePasskey());
    const late = { signedInAgo: 6 * MINUTE };
    expect(await refusal(service.registerBegin(request('ada', {}, late)))).toBe('recent');
    expect(await refusal(service.registerFinish(request('ada', {}, late)))).toBe('recent');
    expect(await refusal(service.remove(request('ada', { id }, late)))).toBe('recent');
    expect(await refusal(service.registerBegin({ auth: { uid: 'ada', token: {} } }))).toBe(
      'recent'
    );
    for (const call of ['registerBegin', 'registerFinish', 'list', 'rename', 'remove']) {
      expect(await refusal(service[call](request(null, { id })))).toBe('unauthenticated');
    }
  });

  test.each([
    ['another origin', { from: 'https://evil.example' }, 'refused'],
    ['another RP ID', { rp: 'evil.example' }, 'refused'],
    ['no user verification', { verified: false }, 'refused'],
    ['a key that can’t keep a passkey', { kept: false }, 'notKept'],
  ])('refused: %s', async (_, answer, reason) => {
    expect(await refusal(add('ada', softwarePasskey(), { answer }))).toBe(reason);
    expect(await stored(PASSKEYS)).toEqual([]);
  });

  test('refused: a challenge used twice, expired, or another person’s', async () => {
    const begin = async (uid) => (await service.registerBegin(request(uid))).options;
    const finish = (uid, options, key = softwarePasskey()) =>
      service.registerFinish(request(uid, { name: 'Mac', response: key.register(options) }));
    const used = await begin('ada');
    await finish('ada', used);
    expect(await refusal(finish('ada', used))).toBe('expired');
    expect(await refusal(finish('ben', await begin('ada')))).toBe('expired');
    const old = await begin('ada');
    clock += 5 * MINUTE;
    expect(await refusal(finish('ada', old))).toBe('expired');
  });

  test('a passkey can’t be taken over by a second account', async () => {
    const key = softwarePasskey();
    await add('ada', key);
    expect(await refusal(add('ben', key))).toBe('exists');
    expect((await signIn(key, { userHandle: null })).uid).toBe('ada');
  });

  test('at most 20 for an account', async () => {
    for (let i = 0; i < 20; i += 1) await add('ada', softwarePasskey());
    expect(await refusal(service.registerBegin(request('ada')))).toBe('full');
  });

  test('renamed and removed by its owner only', async () => {
    const { id } = await add('ada', softwarePasskey());
    expect(await refusal(service.rename(request('ben', { id, name: 'Mine' })))).toBe('not-found');
    expect(await refusal(service.remove(request('ben', { id })))).toBe('not-found');
    expect(await refusal(service.remove(request('ada', { id: '../x' })))).toBe('invalid-argument');
    expect((await service.list(request('ben'))).passkeys).toEqual([]);

    for (const name of ['', '  ', 'x'.repeat(41), 7]) {
      expect(await refusal(service.rename(request('ada', { id, name })))).toBe('invalid-argument');
    }
    await service.rename(request('ada', { id, name: ' Work\u0000Mac ' }));
    expect((await service.list(request('ada'))).passkeys[0].name).toBe('Work Mac');
    await service.remove(request('ada', { id }));
    expect(await stored(PASSKEYS)).toEqual([]);
  });
});

describe('without a password (S-405)', () => {
  const removePassword = (uid, options = {}) =>
    service.removePassword(request(uid, null, { passkey: true, ...options }));
  const remove = (uid, id) => service.remove(request(uid, { id }));
  const hasPassword = async (uid) => (await service.list(request(uid))).hasPassword;

  test('it goes after a passkey sign-in, and only then', async () => {
    expect(await refusal(removePassword('ada'))).toBe('noPasskey');
    await add('ada', softwarePasskey());
    expect(await refusal(removePassword('ada', { passkey: undefined }))).toBe('withPasskey');
    expect(await refusal(removePassword('ada', { signedInAgo: 6 * MINUTE }))).toBe('recent');
    expect(await refusal(service.removePassword(request(null)))).toBe('unauthenticated');
    expect(await hasPassword('ada')).toBe(true);
    expect(await removePassword('ada')).toEqual({ removed: true });
    expect(await hasPassword('ada')).toBe(false);
    expect(await hasPassword('ben')).toBe(true);
    expect(await stored(CHALLENGES)).toEqual([]);
  });

  test('someone else’s passkey is not enough', async () => {
    await add('ben', softwarePasskey());
    expect(await refusal(removePassword('ada'))).toBe('noPasskey');
    expect(users.ada.password).toBe(true);
  });

  test('the last passkey stays, until there is another way in', async () => {
    const first = await add('ada', softwarePasskey());
    const second = await add('ada', softwarePasskey(), { name: 'Phone' });
    await removePassword('ada');
    await remove('ada', first.id);
    expect(await refusal(remove('ada', second.id))).toBe('last');
    expect(await stored(PASSKEYS)).toHaveLength(1);

    const third = await add('ada', softwarePasskey());
    await remove('ada', second.id);
    expect(await refusal(remove('ada', third.id))).toBe('last');
    users.ada.password = true;
    await remove('ada', third.id);
    expect(await stored(PASSKEYS)).toEqual([]);
  });

  test('Google is another way in', async () => {
    const { id } = await add('ada', softwarePasskey());
    await removePassword('ada');
    users.ada.google = true;
    expect(await remove('ada', id)).toEqual({ removed: true, id });
  });

  test('two passkeys taken away at once: one stays', async () => {
    const a = await add('ada', softwarePasskey());
    const b = await add('ada', softwarePasskey());
    await removePassword('ada');
    const results = await Promise.allSettled([remove('ada', a.id), remove('ada', b.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await stored(PASSKEYS)).toHaveLength(1);
  });

  test('while the password is going, the last passkey can’t; another account’s can', async () => {
    const { id } = await add('ada', softwarePasskey());
    const other = await add('ben', softwarePasskey());
    let go;
    users.ada.slowly = new Promise((resolve) => (go = resolve));
    const going = removePassword('ada');
    while (!(await stored(CHALLENGES)).length) await new Promise((r) => setTimeout(r, 5));
    expect(await refusal(remove('ada', id))).toBe('busy');
    await remove('ben', other.id);
    go();
    await going;
    expect(await refusal(remove('ada', id))).toBe('last');
  });

  test('a failure lets go; a lock left by a crash runs out', async () => {
    const { id } = await add('ada', softwarePasskey());
    users.ada.removalFails = true;
    expect(await refusal(removePassword('ada'))).toBe('down');
    expect(await stored(CHALLENGES)).toEqual([]);

    users.ada.removalFails = false;
    users.ada.slowly = new Promise(() => {});
    removePassword('ada');
    while (!(await stored(CHALLENGES)).length) await new Promise((r) => setTimeout(r, 5));
    expect(await refusal(remove('ada', id))).toBe('busy');
    clock += 2 * MINUTE;
    await remove('ada', id);
  });

  test('when the other ways can’t be read, the list still shows and the last passkey stays', async () => {
    const { id } = await add('ada', softwarePasskey());
    users.ada.lookupFails = true;
    expect(await service.list(request('ada'))).toMatchObject({
      hasPassword: null,
      passkeys: [{ id }],
    });
    expect(await refusal(remove('ada', id))).toBe('down');
    expect(await stored(PASSKEYS)).toHaveLength(1);
  });
});

describe('limits and settings', () => {
  test('one address runs out; made-up earlier hops don’t help, and others go on', async () => {
    const { limit } = LIMITS.passkey_begin_ip;
    for (let i = 0; i < limit; i += 1) {
      await service.signInBegin(request(null, {}, { address: `10.0.0.${i % 250}, 203.0.113.9` }));
    }
    const from = (address) => service.signInBegin(request(null, {}, { address }));
    expect(await refusal(from('198.51.100.1, 203.0.113.9'))).toBe('tooMany');
    await from('203.0.113.10');
  });

  test('the site is fixed in production, whatever the request says', () => {
    const rawRequest = { headers: { origin: 'https://evil.example', host: 'evil.example' } };
    expect(relyingParty({ rawRequest })).toEqual({
      id: 'bcoletech.com',
      origin: 'https://bcoletech.com',
    });
  });

  test('challenges have an expiry policy', async () => {
    const { fieldOverrides } = require('../firestore.indexes.json');
    expect(fieldOverrides).toContainEqual({
      collectionGroup: CHALLENGES,
      fieldPath: 'expireAt',
      ttl: true,
      indexes: [],
    });
    await service.signInBegin(request(null));
    const [challenge] = await stored(CHALLENGES);
    expect(challenge.expireAt.toMillis()).toBe(clock + 5 * MINUTE);
  });
});

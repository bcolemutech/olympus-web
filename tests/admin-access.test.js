'use strict';

/**
 * The Pantheon's callables (S-407 / #1060; functions/index.js, functions/admin/)
 * against the Auth and Firestore emulators:
 *   - every change writes one `admin_audit` entry: who, whom, what, when; a
 *     refused call writes none, and one that fails is marked;
 *   - taking access away ends the user's sessions: their next call is refused,
 *     with a token that has not run out, and so are the assistants connected to
 *     what was taken; giving access ends nothing;
 *   - `resetUserFactors` clears the second factor and every passkey, ends their
 *     sessions, keeps the password and sends the email;
 *   - `listUsers` says how each user signs in.
 *
 * Run: firebase emulators:exec --only auth,firestore --project demo-olympus-rules-test "cd tests && npx jest admin-access"
 */

const PROJECT = 'demo-olympus-rules-test';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const mockSent = [];
let mockSendFails = false;
jest.mock('../functions/password-setup', () => ({
  sendPasswordSetupEmail: async (email) => {
    if (mockSendFails) throw new Error('no email today');
    mockSent.push(email);
  },
}));

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const express = require('../functions/node_modules/express');
const functions = require('../functions/index');
const { getAuth } = require('../functions/node_modules/firebase-admin/lib/auth');
const { getFirestore } = require('../functions/node_modules/firebase-admin/lib/firestore');

for (const level of ['debug', 'info', 'warn', 'error']) {
  jest.spyOn(console, level).mockImplementation();
}
jest.setTimeout(30000);

const PASSWORD = 'a long enough pass phrase';
const db = getFirestore();
let n = 0;

async function makeUser(claims, more = {}) {
  n += 1;
  const email = `access${Date.now()}x${n}@example.test`;
  const { uid } = await getAuth().createUser({ email, password: PASSWORD, ...more });
  if (claims) await getAuth().setCustomUserClaims(uid, claims);
  return { uid, email };
}

// A session as a browser has it: its token, and what the callable is given.
async function signIn({ email }) {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
    }
  );
  const body = await res.json();
  if (!res.ok) throw new Error(body.error.message);
  return sessionOf(body.idToken);
}

// A callable's request, as the Functions SDK makes it from an ID token.
function sessionOf(idToken) {
  const token = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString());
  return {
    auth: { uid: token.user_id, token },
    rawRequest: { headers: { authorization: `Bearer ${idToken}` } },
  };
}

// The same user's session as a passkey begins it (functions/passkeys/service.js).
async function signInStrong(user) {
  const token = await getAuth().createCustomToken(user.uid, { passkey: true });
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, returnSecureToken: true }),
    }
  );
  return sessionOf((await res.json()).idToken);
}

const call = (name, data, session) =>
  functionsTest.wrap(functions[name])({ data, ...(session || {}) });
const refusal = (promise) =>
  promise.then(
    () => null,
    (err) => err
  );
const claimsOf = async (uid) => (await getAuth().getUser(uid)).customClaims;
const entriesFor = async (uid) =>
  (await db.collection('admin_audit').where('target.uid', '==', uid).get()).docs.map((d) =>
    d.data()
  );
// A session is ended by the second it began in, so let that second pass.
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100));

let grants = 0;
async function connect(uid, appId) {
  grants += 1;
  const grantId = `${Date.now().toString(16)}${grants}`.padStart(32, '0');
  await db
    .collection('mcp_oauth_grants')
    .doc(grantId)
    .set({ grantId, uid, appId, revoked: false, createdAtMs: Date.now() });
  return async () => (await db.collection('mcp_oauth_grants').doc(grantId).get()).data().revoked;
}

async function givePasskey(uid, name, day = 1) {
  const ref = db.collection('auth_passkeys').doc();
  await ref.set({ uid, name, createdAtMs: Date.UTC(2026, 11, day), lastUsedAtMs: null });
  return ref;
}

const SECOND_FACTOR = {
  emailVerified: true,
  multiFactor: {
    // The emulator has no authenticator apps; Google keeps every kind alike.
    enrolledFactors: [
      {
        uid: 'factor-1',
        factorId: 'phone',
        phoneNumber: '+15555550100',
        displayName: 'Phone',
        enrollmentTime: 'Tue, 01 Dec 2026 00:00:00 GMT',
      },
    ],
  },
};

(AUTH_HOST ? describe : describe.skip)('the Pantheon’s callables', () => {
  let admin;
  let adminUser;

  beforeAll(async () => {
    adminUser = await makeUser({ admin: true, apps: ['admin'] });
    admin = await signInStrong(adminUser);
  });
  beforeEach(() => {
    mockSent.length = 0;
    mockSendFails = false;
  });
  afterAll(() => functionsTest.cleanup());

  // Each: the call, and the entry it leaves.
  const CHANGES = [
    [
      'setAdminRole',
      (u) => ({ email: u.email }),
      { action: 'admin.grant', before: { admin: false }, after: { admin: true } },
    ],
    [
      'removeAdminRole',
      (u) => ({ email: u.email }),
      { action: 'admin.remove', before: { admin: false }, after: { admin: false } },
    ],
    [
      'manageAccess',
      (u) => ({ email: u.email, action: 'set', apps: ['muse'] }),
      { action: 'access.set', before: { apps: ['symposium'] }, after: { apps: ['muse'] } },
    ],
    [
      'setUserAppRole',
      (u) => ({ uid: u.uid, appId: 'palaestra', role: 'admin' }),
      {
        action: 'role.set',
        before: { appId: 'palaestra', role: null },
        after: { appId: 'palaestra', role: 'admin' },
      },
    ],
    [
      'setUserDisabled',
      (u) => ({ email: u.email, disabled: true }),
      { action: 'user.disable', before: { disabled: false }, after: { disabled: true } },
    ],
    [
      'resetUserFactors',
      (u) => ({ uid: u.uid }),
      {
        action: 'factors.reset',
        before: { authenticators: 0, passkeys: [] },
        after: { authenticators: 0, passkeys: [] },
      },
    ],
  ];

  describe('the audit log', () => {
    test.each(CHANGES)('%s writes one entry', async (name, data, expected) => {
      const user = await makeUser({ apps: ['symposium'] });
      await call(name, data(user), admin);
      const entries = await entriesFor(user.uid);
      expect(entries).toHaveLength(1);
      const { at, ...entry } = entries[0];
      expect(entry).toEqual({
        ...expected,
        actor: { uid: adminUser.uid, email: adminUser.email },
        target: { uid: user.uid, email: user.email },
        failed: false,
      });
      expect(Math.abs(at.toMillis() - Date.now())).toBeLessThan(20000);
    });

    test.each(CHANGES)('%s refuses anyone else, and records nothing', async (name, data) => {
      const user = await makeUser({ apps: ['symposium'] });
      const other = await signIn(await makeUser({ apps: ['admin', 'symposium'] }));
      expect(await refusal(call(name, data(user), other))).toMatchObject({
        code: 'permission-denied',
      });
      expect(await refusal(call(name, data(user), null))).toMatchObject({
        code: 'unauthenticated',
      });
      expect(await entriesFor(user.uid)).toEqual([]);
      expect(await claimsOf(user.uid)).toEqual({ apps: ['symposium'] });
      expect((await getAuth().getUser(user.uid)).disabled).toBe(false);
    });

    test('an invitation is recorded with the apps it gave', async () => {
      const email = `invited${Date.now()}@example.test`;
      const { uid } = await call('inviteUser', { email, initialApps: ['muse'] }, admin);
      expect(mockSent).toEqual([email]);
      expect(await claimsOf(uid)).toEqual({ apps: ['muse'] });
      expect(await entriesFor(uid)).toMatchObject([
        { action: 'user.invite', after: { apps: ['muse'] }, failed: false },
      ]);
    });

    test('a change that fails is marked so', async () => {
      mockSendFails = true;
      const email = `unsent${Date.now()}@example.test`;
      expect(await refusal(call('inviteUser', { email }, admin))).toMatchObject({
        code: 'internal',
      });
      const entries = await db.collection('admin_audit').where('target.email', '==', email).get();
      expect(entries.docs.map((d) => d.data().failed)).toEqual([true]);
      await expect(getAuth().getUserByEmail(email)).rejects.toMatchObject({
        code: 'auth/user-not-found',
      });
    });
  });

  describe('a strong session (S-406)', () => {
    const WEAK = { code: 'failed-precondition', details: { reason: 'strong-session' } };
    const EVERY = [
      ...CHANGES.map(([name, data]) => [name, data]),
      ['listUsers', () => ({})],
      ['inviteUser', () => ({ email: `weak${Date.now()}@example.test` })],
    ];

    test.each(EVERY)('%s refuses an admin with only a password', async (name, data) => {
      const user = await makeUser({ apps: ['symposium'] });
      const err = await refusal(call(name, data(user), await signIn(adminUser)));
      expect(err).toMatchObject(WEAK);
      expect(err.message).toMatch(/Account page/);
      expect(await entriesFor(user.uid)).toEqual([]);
      expect(await claimsOf(user.uid)).toEqual({ apps: ['symposium'] });
    });

    test('a second step is as good as a passkey; either way it takes an admin', async () => {
      const session = await signIn(adminUser);
      session.auth.token.firebase.sign_in_second_factor = 'totp';
      expect((await call('listUsers', {}, session)).users.length).toBeGreaterThan(0);
      const other = await signInStrong(await makeUser({ apps: ['admin'] }));
      expect(await refusal(call('listUsers', {}, other))).toMatchObject({
        code: 'permission-denied',
      });
    });

    test('an admin with only a password keeps everything that is not an admin’s', async () => {
      const session = await signIn(adminUser);
      expect(await refusal(call('mcpListConnections', {}, session))).toBeNull();
      expect(await refusal(call('passkeyList', {}, session))).toBeNull();
      // The way out is open: a passkey can be added.
      session.rawRequest.headers.origin = 'http://localhost:5000';
      expect(await refusal(call('passkeyRegisterBegin', {}, session))).toBeNull();
    });

    // Through the deployed function, since it is what reads the session.
    describe('an assistant for the Palaestra’s admins', () => {
      const REDIRECT = 'https://client.example.test/back';
      let server;
      let post;
      beforeAll(async () => {
        const app = express();
        app.use(express.json(), functions.mcpServer);
        server = app.listen(0, '127.0.0.1');
        await new Promise((resolve) => server.once('listening', resolve));
        post = async (path, body) => {
          const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          return { status: res.status, body: await res.json() };
        };
      });
      afterAll(() => new Promise((resolve) => server.close(resolve)));

      test('is approved in a strong session, and in no other', async () => {
        const client = await post('/register', { client_name: 'T', redirect_uris: [REDIRECT] });
        const approve = (session, app) =>
          post('/authorize', {
            client_id: client.body.client_id,
            redirect_uri: REDIRECT,
            scope: `mcp:${app}`,
            code_challenge: 'x'.repeat(43),
            code_challenge_method: 'S256',
            idToken: session.rawRequest.headers.authorization.slice('Bearer '.length),
          });
        const chief = await makeUser({
          apps: ['palaestra', 'muse'],
          roles: { palaestra: 'admin' },
        });
        const weak = await signIn(chief);
        expect(await approve(weak, 'palaestra')).toMatchObject({
          status: 403,
          body: { error: 'insufficient_user_authentication' },
        });
        // Their other apps' assistants ask for nothing more than before.
        expect((await approve(weak, 'muse')).status).toBe(200);
        expect((await approve(await signInStrong(chief), 'palaestra')).status).toBe(200);
      });
    });
  });

  describe('taking access away', () => {
    // A user with everything there is to take, signed in, with two assistants.
    async function signedIn() {
      const user = await makeUser({
        admin: true,
        apps: ['muse', 'palaestra'],
        roles: { palaestra: 'admin' },
      });
      const session = await signIn(user);
      const muse = await connect(user.uid, 'muse');
      const palaestra = await connect(user.uid, 'palaestra');
      await call('mcpListConnections', {}, session);
      await nextSecond();
      return { user, session, muse, palaestra };
    }
    const nextCall = (session) => refusal(call('mcpListConnections', {}, session));
    const ENDED = { code: 'unauthenticated', details: { reason: 'session-ended' } };

    test('removing an app refuses their next call, and that app’s assistant', async () => {
      const { user, session, muse, palaestra } = await signedIn();
      await call('manageAccess', { email: user.email, action: 'revoke', apps: ['muse'] }, admin);
      expect(await nextCall(session)).toMatchObject(ENDED);
      expect([await muse(), await palaestra()]).toEqual([true, false]);
      // They can sign in again at once, to what they still have.
      expect(await nextCall(await signIn(user))).toBeNull();
    });

    test('removing a role does, and the assistant that asked for it', async () => {
      const { user, session, muse, palaestra } = await signedIn();
      await call('setUserAppRole', { uid: user.uid, appId: 'palaestra', role: null }, admin);
      expect(await nextCall(session)).toMatchObject(ENDED);
      expect([await muse(), await palaestra()]).toEqual([false, true]);
    });

    test('removing admin does: an admin’s old token can’t change anyone', async () => {
      const { user, session } = await signedIn();
      await call('removeAdminRole', { email: user.email }, admin);
      expect(await refusal(call('setAdminRole', { email: user.email }, session))).toMatchObject(
        ENDED
      );
      expect((await claimsOf(user.uid)).admin).toBeUndefined();
    });

    test('disabling does, with every assistant', async () => {
      const { user, session, muse, palaestra } = await signedIn();
      await call('setUserDisabled', { email: user.email, disabled: true }, admin);
      expect(await nextCall(session)).toMatchObject(ENDED);
      expect([await muse(), await palaestra()]).toEqual([true, true]);
    });

    test('giving something ends nothing', async () => {
      const { user, session, muse } = await signedIn();
      const { email, uid } = user;
      const apps = ['muse', 'palaestra', 'loom'];
      await call('manageAccess', { email, action: 'set', apps }, admin);
      await call('setUserAppRole', { uid, appId: 'palaestra', role: 'admin' }, admin);
      await call('setAdminRole', { email }, admin);
      await call('setUserDisabled', { email, disabled: false }, admin);
      expect(await nextCall(session)).toBeNull();
      expect(await muse()).toBe(false);
    });

    test('a session that can’t be checked is refused, not let through', async () => {
      const session = await signIn(await makeUser());
      session.rawRequest = { headers: { authorization: 'Bearer not-a-token' } };
      expect(await nextCall(session)).toMatchObject({ code: 'unavailable' });
    });
  });

  describe('resetUserFactors', () => {
    test('clears the second factor and every passkey, and ends their sessions', async () => {
      const user = await makeUser({ apps: ['muse'] });
      const session = await signIn(user);
      await getAuth().updateUser(user.uid, SECOND_FACTOR);
      const keys = [
        await givePasskey(user.uid, 'iPhone', 1),
        await givePasskey(user.uid, 'Mac', 2),
      ];
      const others = await givePasskey(adminUser.uid, 'Admin’s own');
      await nextSecond();

      const result = await call('resetUserFactors', { uid: user.uid }, admin);
      expect(result).toEqual({
        factors: { password: true, google: false, authenticators: [], passkeys: [] },
        emailSent: true,
      });
      expect((await getAuth().getUser(user.uid)).multiFactor).toBeUndefined();
      for (const key of keys) expect((await key.get()).exists).toBe(false);
      expect((await others.get()).exists).toBe(true);
      await others.delete();
      expect(await refusal(call('passkeyList', {}, session))).toMatchObject({
        code: 'unauthenticated',
      });
      expect(mockSent).toEqual([user.email]);
      expect(await entriesFor(user.uid)).toMatchObject([
        { before: { authenticators: 1, passkeys: ['iPhone', 'Mac'] }, failed: false },
      ]);

      // Not locked out: the same password signs in, with no second step, to
      // the same access.
      const again = await signIn(user);
      expect(again.auth.token.apps).toEqual(['muse']);
      expect(await call('passkeyList', {}, again)).toEqual({ passkeys: [] });
    });

    test('stands when the email can’t be sent, and says so', async () => {
      const user = await makeUser();
      const key = await givePasskey(user.uid, 'iPhone');
      mockSendFails = true;
      const result = await call('resetUserFactors', { uid: user.uid }, admin);
      expect(result.emailSent).toBe(false);
      expect((await key.get()).exists).toBe(false);
    });

    test('is refused for yourself, no one, and an account with no email', async () => {
      const key = await givePasskey(adminUser.uid, 'Admin’s own');
      for (const uid of [adminUser.uid, ` ${adminUser.uid} `]) {
        expect(await refusal(call('resetUserFactors', { uid }, admin))).toMatchObject({
          code: 'failed-precondition',
        });
      }
      expect((await key.get()).exists).toBe(true);
      await key.delete();
      expect(await refusal(call('resetUserFactors', { uid: 'nobody' }, admin))).toMatchObject({
        code: 'not-found',
      });
      expect(await refusal(call('resetUserFactors', {}, admin))).toMatchObject({
        code: 'invalid-argument',
      });
      const { uid } = await getAuth().createUser({});
      expect(await refusal(call('resetUserFactors', { uid }, admin))).toMatchObject({
        code: 'failed-precondition',
      });
    });
  });

  test('listUsers says how each user signs in', async () => {
    const user = await makeUser({ apps: ['muse'] });
    await getAuth().updateUser(user.uid, SECOND_FACTOR);
    const key = await givePasskey(user.uid, 'iPhone');
    const { users } = await call('listUsers', { emailPrefix: user.email }, admin);
    expect(users).toHaveLength(1);
    expect(users[0].factors).toEqual({
      password: true,
      google: false,
      authenticators: [{ name: 'Phone', addedAt: '2026-12-01T00:00:00.000Z' }],
      passkeys: [{ name: 'iPhone', addedAt: '2026-12-01T00:00:00.000Z', lastUsedAt: null }],
    });
    await key.delete();
  });
});

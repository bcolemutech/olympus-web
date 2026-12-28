'use strict';

/**
 * The roles claim (P-101 / #956, planning/the-palaestra-design.md PL6, §9):
 * the setUserAppRole callable, with firebase-admin's Auth stood in for by an
 * in-memory user store, and the roles lists the function and The Pantheon
 * keep.
 *
 * Run: cd tests && npx jest app-roles --verbose
 */

const PROJECT = 'demo-app-roles';
process.env.GCLOUD_PROJECT = PROJECT;
// The callables record each change (S-407; admin-access.test.js has its tests).
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

// An in-memory Auth: getUser and setCustomUserClaims over a map of users.
const mockUsers = new Map();
jest.mock('../functions/node_modules/firebase-admin/lib/auth/index.js', () => ({
  getAuth: () => ({
    getUser: async (uid) => {
      if (!mockUsers.has(uid)) {
        const err = new Error('no user');
        err.code = 'auth/user-not-found';
        throw err;
      }
      return { uid, customClaims: mockUsers.get(uid) };
    },
    getUserByEmail: async (email) => {
      for (const [uid, claims] of mockUsers) {
        if (claims.__email === email) {
          return { uid, customClaims: mockStrip(claims) };
        }
      }
      const err = new Error('no user');
      err.code = 'auth/user-not-found';
      throw err;
    },
    setCustomUserClaims: async (uid, claims) => {
      const email = (mockUsers.get(uid) || {}).__email;
      mockUsers.set(uid, { ...claims, __email: email });
    },
    revokeRefreshTokens: async () => {},
  }),
}));
function mockStrip(claims) {
  const { __email, ...rest } = claims; // eslint-disable-line no-unused-vars
  return rest;
}

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const fs = require('fs');
const path = require('path');
const {
  setUserAppRole,
  manageAccess,
  removeAdminRole,
  setAdminRole,
} = require('../functions/index');
const { APP_ROLES } = require('../functions/app-roles');

const ADMIN = { uid: 'admin-001', token: { admin: true, apps: ['admin'], passkey: true } };
const PLAYER = { uid: 'player-001', token: { apps: ['palaestra'] } };

const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });
const claimsOf = (uid) => mockStrip(mockUsers.get(uid));

beforeEach(() => {
  mockUsers.clear();
  mockUsers.set('target-001', { apps: ['palaestra', 'symposium'], __email: 't@example.com' });
});

afterAll(() => functionsTest.cleanup());

describe('setUserAppRole', () => {
  test('an admin sets palaestra: admin and keeps the other claims', async () => {
    mockUsers.set('target-001', {
      apps: ['palaestra', 'symposium'],
      admin: true,
      __email: 't@example.com',
    });
    const result = await call(
      setUserAppRole,
      { uid: 'target-001', appId: 'palaestra', role: 'admin' },
      ADMIN
    );
    expect(result).toEqual({ roles: { palaestra: 'admin' } });
    expect(claimsOf('target-001')).toEqual({
      apps: ['palaestra', 'symposium'],
      admin: true,
      roles: { palaestra: 'admin' },
    });
  });

  test('an admin removes the role with null, and the empty roles map goes', async () => {
    mockUsers.set('target-001', {
      apps: ['palaestra'],
      roles: { palaestra: 'admin' },
      __email: 't@example.com',
    });
    const result = await call(
      setUserAppRole,
      { uid: 'target-001', appId: 'palaestra', role: null },
      ADMIN
    );
    expect(result).toEqual({ roles: {} });
    expect(claimsOf('target-001')).toEqual({ apps: ['palaestra'] });
  });

  test('removing one app’s role keeps the roles of others', async () => {
    mockUsers.set('target-001', {
      apps: ['palaestra'],
      roles: { palaestra: 'admin', other: 'editor' },
      __email: 't@example.com',
    });
    await call(setUserAppRole, { uid: 'target-001', appId: 'palaestra', role: null }, ADMIN);
    expect(claimsOf('target-001').roles).toEqual({ other: 'editor' });
  });

  test('a non-admin is refused, and a signed-out caller too', async () => {
    const data = { uid: 'target-001', appId: 'palaestra', role: 'admin' };
    await expect(call(setUserAppRole, data, PLAYER)).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(call(setUserAppRole, data, null)).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    expect(claimsOf('target-001').roles).toBeUndefined();
  });

  test('an unknown app or role is refused', async () => {
    const bad = [
      { uid: 'target-001', appId: 'symposium', role: 'admin' },
      { uid: 'target-001', appId: 'toString', role: 'admin' },
      { uid: 'target-001', appId: 'palaestra', role: 'owner' },
      { uid: 'target-001', appId: 'palaestra', role: 7 },
      { uid: 'target-001', appId: 'palaestra' },
      { uid: 'target-001', role: 'admin' },
      { appId: 'palaestra', role: 'admin' },
    ];
    for (const data of bad) {
      await expect(call(setUserAppRole, data, ADMIN)).rejects.toMatchObject({
        code: 'invalid-argument',
      });
    }
    expect(claimsOf('target-001').roles).toBeUndefined();
  });

  test('an unknown user is not found', async () => {
    await expect(
      call(setUserAppRole, { uid: 'nobody', appId: 'palaestra', role: 'admin' }, ADMIN)
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  test('manageAccess, setAdminRole and removeAdminRole afterwards keep roles', async () => {
    await call(setUserAppRole, { uid: 'target-001', appId: 'palaestra', role: 'admin' }, ADMIN);
    const roles = { palaestra: 'admin' };

    await call(manageAccess, { email: 't@example.com', action: 'grant', apps: ['loom'] }, ADMIN);
    expect(claimsOf('target-001')).toEqual({
      apps: ['palaestra', 'symposium', 'loom'],
      roles,
    });

    await call(manageAccess, { email: 't@example.com', action: 'set', apps: ['symposium'] }, ADMIN);
    expect(claimsOf('target-001').roles).toEqual(roles);

    await call(setAdminRole, { email: 't@example.com' }, ADMIN);
    expect(claimsOf('target-001')).toMatchObject({ admin: true, roles });

    await call(removeAdminRole, { email: 't@example.com' }, ADMIN);
    expect(claimsOf('target-001').roles).toEqual(roles);
    expect(claimsOf('target-001').admin).toBeUndefined();
  });
});

describe('the roles lists', () => {
  test('palaestra allows admin, and The Pantheon’s copy matches the function’s', () => {
    expect(APP_ROLES.palaestra).toEqual(['admin']);
    const source = fs.readFileSync(
      path.join(__dirname, '../public/apps/admin/js/state.js'),
      'utf8'
    );
    const window = {};
    new Function('window', source)(window);
    expect(window.Pantheon.APP_ROLES).toEqual(APP_ROLES);
  });
});

'use strict';

/**
 * The hasRole(appId, role) helper in firestore.rules (P-101 / #956): true only
 * for a token whose `roles` claim holds that role for that app. The
 * Palaestra's collections use it paired with hasApp (P-102); this tests the
 * helper on its own, so the real rules file is read and a probe collection that
 * allows reads by hasRole is added to it; the helper under test is the file's
 * own.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest roles-rules --verbose"
 */

const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc } = require('firebase/firestore');
const { readFileSync } = require('fs');
const { resolve } = require('path');

const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'demo-olympus-rules-test';

const RULES = readFileSync(resolve(__dirname, '../firestore.rules'), 'utf8');
const DEFAULT_DENY = '    // ── Default deny';
const PROBE = `    match /roles_probe/{id} {
      allow read: if hasRole('palaestra', 'admin');
      allow write: if hasRole('palaestra', 'admin') && hasApp('palaestra');
    }

`;

let testEnv;

beforeAll(async () => {
  expect(RULES).toContain(DEFAULT_DENY);
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: RULES.replace(DEFAULT_DENY, PROBE + DEFAULT_DENY),
      host,
      port: parseInt(port, 10),
    },
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'roles_probe', 'one'), { n: 1 });
  });
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

const readAs = (claims) => {
  const context =
    claims === null ? testEnv.unauthenticatedContext() : testEnv.authenticatedContext('u1', claims);
  return getDoc(doc(context.firestore(), 'roles_probe', 'one'));
};

describe("hasRole('palaestra', 'admin')", () => {
  test('is true for a token with that role', async () => {
    await assertSucceeds(readAs({ apps: ['palaestra'], roles: { palaestra: 'admin' } }));
  });

  test('does not need the app claim to read the role (hasApp is separate)', async () => {
    await assertSucceeds(readAs({ roles: { palaestra: 'admin' } }));
  });

  test('is false with no roles claim, an empty one, or none at all', async () => {
    await assertFails(readAs({ apps: ['palaestra'] }));
    await assertFails(readAs({ apps: ['palaestra'], roles: {} }));
    await assertFails(readAs(null));
  });

  test('is false for another role, another app, or a platform admin', async () => {
    await assertFails(readAs({ roles: { palaestra: 'player' } }));
    await assertFails(readAs({ roles: { symposium: 'admin' } }));
    await assertFails(readAs({ admin: true, apps: ['palaestra'] }));
  });

  test('is false when roles is not a map', async () => {
    await assertFails(readAs({ roles: ['palaestra'] }));
    await assertFails(readAs({ roles: 'admin' }));
  });

  test('works together with hasApp for writes', async () => {
    const write = (claims) =>
      setDoc(doc(testEnv.authenticatedContext('u1', claims).firestore(), 'roles_probe', 'two'), {
        n: 2,
      });
    await assertSucceeds(write({ apps: ['palaestra'], roles: { palaestra: 'admin' } }));
    await assertFails(write({ roles: { palaestra: 'admin' } }));
  });
});

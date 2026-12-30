'use strict';

/**
 * The Pantheon's role control (P-101 / #956, planning/the-palaestra-design.md
 * PL6) in headless Chrome, on the real page and scripts with Firebase stubbed:
 * a user's detail row shows a role select for each app that has roles and that
 * the user has, and changing it calls setUserAppRole.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest pantheon-roles-page --verbose
 */

const { serveFixtures } = require('./helpers/fixture-server');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch {
  chromium = null;
}

jest.setTimeout(120000);

let browser = null;
let server = null;
let origin = '';

beforeAll(async () => {
  if (!chromium) return;
  try {
    browser = await chromium.launch();
  } catch {
    browser = null;
    return;
  }
  ({ server, origin } = await serveFixtures());
});

afterAll(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

const USERS = [
  {
    uid: 'u-player',
    email: 'player@example.com',
    emailVerified: true,
    disabled: false,
    customClaims: { apps: ['palaestra', 'symposium'] },
  },
  {
    uid: 'u-admin',
    email: 'chief@example.com',
    emailVerified: true,
    disabled: false,
    customClaims: { apps: ['palaestra'], roles: { palaestra: 'admin' } },
  },
  {
    uid: 'u-other',
    email: 'other@example.com',
    emailVerified: true,
    disabled: false,
    customClaims: { apps: ['symposium'] },
  },
];

// Firebase, stubbed: a signed-in Olympus admin, a list of users, and callables
// that record what they are sent. setUserAppRole answers with the roles map it
// would give back; a role of "refuse" makes it fail.
function stub({ users }) {
  const calls = [];
  window.__calls = calls;
  const user = {
    uid: 'olympus-admin',
    displayName: 'Admin',
    email: 'admin@example.com',
    getIdTokenResult: () => Promise.resolve({ claims: { admin: true, passkey: true } }),
  };
  window.firebase = {
    auth: () => ({ onAuthStateChanged: (cb) => cb(user), signOut: () => Promise.resolve() }),
    firestore: () => ({}),
    analytics: () => ({ logEvent() {} }),
    functions: () => ({
      httpsCallable: (name) => (data) => {
        calls.push({ name, data });
        if (name === 'listUsers') {
          return Promise.resolve({ data: { users, nextPageToken: null } });
        }
        if (name === 'setUserAppRole') {
          if (window.__refuse) return Promise.reject(new Error('Only admins can do that.'));
          return Promise.resolve({
            data: { roles: data.role === null ? {} : { [data.appId]: data.role } },
          });
        }
        if (name === 'manageAccess') {
          return Promise.resolve({ data: { apps: data.apps } });
        }
        return Promise.resolve({ data: {} });
      },
    }),
  };
}

const APPS = [
  { id: 'symposium', name: 'The Symposium', order: 1 },
  { id: 'palaestra', name: 'The Palaestra', order: 2 },
];

async function openPantheon() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  // js-yaml comes from a CDN (with an integrity hash, so it can't be swapped
  // for a stub); the init script gives the page the registry it would parse.
  await page.route('https://unpkg.com/**', (route) => route.abort());
  await page.addInitScript((apps) => {
    window.jsyaml = { load: () => ({ apps }) };
  }, APPS);
  await page.addInitScript(stub, { users: USERS });
  await page.goto(`${origin}/apps/admin/index.html`);
  await page.waitForSelector('.user-row');
  return { context, page, errors };
}

const openRow = async (page, email) => {
  const row = page.locator('.user-row', { hasText: email });
  await row.locator('.expand-btn').click();
  return page.locator('.user-detail-row').first();
};
const calls = (page, name) =>
  page.evaluate((n) => window.__calls.filter((c) => c.name === n).map((c) => c.data), name);

const run = (name, fn) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const { context, page, errors } = await openPantheon();
    try {
      await fn(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

describe('The Pantheon’s role control', () => {
  run('shows for a user with the palaestra app, with their current role', async (page) => {
    const detail = await openRow(page, 'player@example.com');
    await detail.locator('.role-select').waitFor();
    await expect(detail.locator('.detail-roles-section').isVisible()).resolves.toBe(true);
    await expect(detail.locator('.role-option').innerText()).resolves.toMatch(/The Palaestra/);
    await expect(detail.locator('.role-select').inputValue()).resolves.toBe('');
    await expect(detail.locator('.role-select option').allInnerTexts()).resolves.toEqual([
      'No role',
      'admin',
    ]);
  });

  run('shows a held role selected', async (page) => {
    const detail = await openRow(page, 'chief@example.com');
    await detail.locator('.role-select').waitFor();
    await expect(detail.locator('.role-select').inputValue()).resolves.toBe('admin');
  });

  run('is not shown for a user without the palaestra app', async (page) => {
    const detail = await openRow(page, 'other@example.com');
    await expect(detail.locator('.detail-roles-section').isHidden()).resolves.toBe(true);
    await expect(detail.locator('.role-select').count()).resolves.toBe(0);
  });

  run('calls setUserAppRole when a role is set, and again to remove it', async (page) => {
    const detail = await openRow(page, 'player@example.com');
    await detail.locator('.role-select').waitFor();

    await detail.locator('.role-select').selectOption('admin');
    await detail.locator('.roles-success:not(.hidden)').waitFor();
    expect(await calls(page, 'setUserAppRole')).toEqual([
      { uid: 'u-player', appId: 'palaestra', role: 'admin' },
    ]);
    await expect(detail.locator('.claims-json').innerText()).resolves.toMatch(
      /"palaestra": "admin"/
    );

    await detail.locator('.role-select').selectOption('');
    await page.waitForFunction(
      () => window.__calls.filter((c) => c.name === 'setUserAppRole').length === 2
    );
    expect((await calls(page, 'setUserAppRole'))[1]).toEqual({
      uid: 'u-player',
      appId: 'palaestra',
      role: null,
    });
    await expect(detail.locator('.claims-json').innerText()).resolves.not.toMatch(/roles/);
  });

  run('puts the select back and says why when the function refuses', async (page) => {
    await page.evaluate(() => {
      window.__refuse = true;
    });
    const detail = await openRow(page, 'player@example.com');
    await detail.locator('.role-select').waitFor();
    await detail.locator('.role-select').selectOption('admin');
    await detail.locator('.roles-error:not(.hidden)').waitFor();
    await expect(detail.locator('.roles-error').innerText()).resolves.toMatch(/Only admins/);
    await expect(detail.locator('.role-select').inputValue()).resolves.toBe('');
  });

  run('appears once the palaestra app is granted, and goes when it is taken away', async (page) => {
    const detail = await openRow(page, 'other@example.com');
    await expect(detail.locator('.role-select').count()).resolves.toBe(0);
    await detail.locator('.access-app-checkbox[value="palaestra"]').waitFor();
    await detail.locator('.access-app-checkbox[value="palaestra"]').check();
    await detail.locator('.access-save-btn').click();
    await detail.locator('.access-confirm-btn').click();
    await detail.locator('.role-select').waitFor();
    await expect(detail.locator('.detail-roles-section').isVisible()).resolves.toBe(true);

    await detail.locator('.access-app-checkbox[value="palaestra"]').uncheck();
    await detail.locator('.access-save-btn').click();
    await detail.locator('.access-confirm-btn').click();
    await detail.locator('.detail-roles-section.hidden').waitFor({ state: 'attached' });
    await expect(detail.locator('.role-select').count()).resolves.toBe(0);
  });
});

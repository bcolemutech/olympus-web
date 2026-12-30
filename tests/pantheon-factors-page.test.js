'use strict';

/**
 * The Pantheon's ways to sign in, reset and Audit tab, and the shared header's
 * check of the session (S-407 / #1060), in headless Chrome on the real page and
 * scripts with Firebase stubbed.
 *
 * It needs Playwright and its Chromium; where the browser is missing the
 * suite is skipped, with a note.
 *
 * Run: cd tests && npx jest pantheon-factors-page --verbose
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

const NONE = { password: false, google: false, authenticators: [], passkeys: [] };
const makeUser = (uid, factors) => ({
  uid,
  email: `${uid}@example.test`,
  emailVerified: true,
  disabled: false,
  customClaims: { apps: ['muse'] },
  factors: { ...NONE, ...factors },
});
const PASSKEY = { name: 'iPhone', addedAt: '2026-12-01T12:00:00.000Z', lastUsedAt: null };
const USERS = [
  makeUser('full', {
    password: true,
    google: true,
    authenticators: [{ name: 'Pixel', addedAt: '2026-11-02T12:00:00.000Z' }],
    // A name is the user's own words: it must stay words.
    passkeys: [
      PASSKEY,
      {
        name: '<img src=x onerror=alert(1)>',
        addedAt: '2026-12-02T12:00:00.000Z',
        lastUsedAt: '2026-12-20T12:00:00.000Z',
      },
    ],
  }),
  makeUser('plain', { password: true }),
  makeUser('olympus-admin', { password: true, passkeys: [PASSKEY] }),
];

const person = (uid) => ({ uid, email: `${uid}@example.test` });
const ENTRIES = [
  {
    action: 'factors.reset',
    before: { authenticators: 1, passkeys: ['iPhone', 'Mac'] },
    after: { authenticators: 0, passkeys: [] },
  },
  {
    action: 'access.set',
    before: { apps: ['muse', 'loom'] },
    after: { apps: ['loom', 'palaestra'] },
  },
  { action: 'role.set', before: {}, after: { appId: 'palaestra', role: null }, failed: true },
  ...Array.from({ length: 50 }, () => ({ action: 'user.disable', before: {}, after: {} })),
].map((entry) => ({ ...entry, actor: person('chief'), target: person('full') }));

// Firebase, stubbed: a signed-in admin, the users, the log in pages, and
// callables that record what they are sent.
function stub({ users, entries }) {
  window.__calls = [];
  window.__refreshes = 0;
  let onChange = () => {};
  const user = {
    uid: 'olympus-admin',
    email: 'olympus-admin@example.test',
    getIdTokenResult: () => Promise.resolve({ claims: { admin: true, passkey: true } }),
    // As the SDK does: a session that was ended signs itself out.
    getIdToken: () => {
      window.__refreshes += 1;
      if (window.__offline) return Promise.reject(new Error('offline'));
      if (!window.__ended) return Promise.resolve('token');
      setTimeout(() => onChange(null), 0);
      return Promise.reject(new Error('expired'));
    },
  };
  const page = (from, size) => ({
    startAfter: (doc) => page(doc.index + 1, size),
    limit: (limit) => page(from, limit),
    get: async () => {
      if (window.__denied) throw new Error('Missing or insufficient permissions.');
      return {
        docs: entries.slice(from, from + size).map((entry, i) => ({
          index: from + i,
          data: () => ({ ...entry, at: { toDate: () => new Date('2026-12-28T10:00:00Z') } }),
        })),
      };
    },
  });
  window.firebase = {
    auth: () => ({
      currentUser: user,
      onAuthStateChanged: (cb) => {
        onChange = cb;
        cb(user);
      },
      signOut: () => Promise.resolve(),
    }),
    firestore: () => ({ collection: () => ({ orderBy: () => page(0, entries.length) }) }),
    analytics: () => ({ logEvent() {} }),
    functions: () => ({
      httpsCallable: (name) => async (data) => {
        window.__calls.push({ name, data });
        if (name === 'listUsers') return { data: { users, nextPageToken: null } };
        if (name === 'resetUserFactors') {
          if (window.__refuse) throw new Error('Try again.');
          const { factors } = users.find((u) => u.uid === data.uid);
          return {
            data: {
              factors: { ...factors, authenticators: [], passkeys: [] },
              emailSent: !window.__unsent,
            },
          };
        }
        return { data: {} };
      },
    }),
  };
}

async function openPantheon() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/__/firebase/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' })
  );
  await page.route('https://unpkg.com/**', (route) => route.abort());
  await page.addInitScript(() => {
    window.jsyaml = { load: () => ({ apps: [{ id: 'muse', name: 'The Muse' }] }) };
  });
  await page.addInitScript(stub, { users: USERS, entries: ENTRIES });
  await page.goto(`${origin}/apps/admin/index.html`);
  await page.waitForSelector('.user-row');
  return { context, page, errors };
}

const openRow = async (page, uid) => {
  await page.locator(`.user-row[data-uid="${uid}"] .expand-btn`).click();
  return page.locator('.user-detail-row').first();
};
const resets = (page) =>
  page.evaluate(() =>
    window.__calls.filter((c) => c.name === 'resetUserFactors').map((c) => c.data)
  );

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

describe('ways to sign in', () => {
  run('lists the password, Google, the authenticator and each passkey', async (page) => {
    const detail = await openRow(page, 'full');
    const lines = await detail.locator('.factor').allInnerTexts();
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe('Password');
    expect(lines[1]).toBe('Google');
    expect(lines[2]).toMatch(/^Authenticator app: Pixel.*added .*2026/s);
    expect(lines[3]).toMatch(/^Passkey: iPhone.*added .*2026, not used yet/s);
    expect(lines[4]).toMatch(/^Passkey: <img src=x onerror=alert\(1\)>.*last used .*2026/s);
    expect(await detail.locator('.detail-factors img').count()).toBe(0);
  });

  run('offers no reset where there is nothing to reset, or for yourself', async (page) => {
    const plain = await openRow(page, 'plain');
    expect(await plain.locator('.factors-reset-btn').count()).toBe(0);
    await page.locator('.user-row[data-uid="plain"] .expand-btn').click();
    const own = await openRow(page, 'olympus-admin');
    expect(await own.locator('.factors-reset-btn').count()).toBe(0);
    expect(await own.locator('.detail-factors a').getAttribute('href')).toBe('/account/');
  });

  run('resets only once confirmed, and shows what is left', async (page) => {
    const detail = await openRow(page, 'full');
    await detail.locator('.factors-reset-btn').click();
    expect(await detail.locator('.factors-confirm').innerText()).toMatch(/full@example\.test/);
    await detail.locator('.factors-cancel-btn').click();
    expect(await detail.locator('.factors-confirm').isVisible()).toBe(false);
    expect(await resets(page)).toEqual([]);

    await detail.locator('.factors-reset-btn').click();
    await detail.locator('.factors-confirm-btn').click();
    await detail.locator('.factors-success').waitFor();
    expect(await resets(page)).toEqual([{ uid: 'full' }]);
    expect(await detail.locator('.factor').allInnerTexts()).toEqual(['Password', 'Google']);
    expect(await detail.locator('.factors-success').innerText()).toMatch(/on its way/);
    expect(await detail.locator('.factors-reset-btn').count()).toBe(0);
  });

  run('says when the reset failed, or its email did', async (page) => {
    const detail = await openRow(page, 'full');
    await page.evaluate(() => (window.__refuse = true));
    await detail.locator('.factors-reset-btn').click();
    await detail.locator('.factors-confirm-btn').click();
    await detail.locator('.factors-error:not(.hidden)').waitFor();
    expect(await detail.locator('.factor').count()).toBe(5);

    await page.evaluate(() => {
      window.__refuse = false;
      window.__unsent = true;
    });
    await detail.locator('.factors-confirm-btn').click();
    await detail.locator('.factors-success').waitFor();
    expect(await detail.locator('.factors-success').innerText()).toMatch(/could not be sent/);
  });
});

describe('the Audit tab', () => {
  run('says who did what to whom, and loads more', async (page) => {
    await page.locator('#tab-audit').click();
    await page.locator('.audit-entry').first().waitFor();
    const rows = await page.locator('.audit-entry').allInnerTexts();
    expect(rows).toHaveLength(50);
    expect(rows[0]).toMatch(/full@example\.test/);
    expect(rows[0]).toMatch(/authenticator removed, passkeys removed: iPhone, Mac/);
    expect(rows[0]).toMatch(/by chief@example\.test/);
    expect(rows[1]).toMatch(/gave palaestra; took away muse/);
    expect(rows[2]).toMatch(/took away the palaestra role[^]*did not finish/i);
    expect(rows[3]).not.toMatch(/did not finish/i);

    await page.locator('#audit-load-more').click();
    await page.waitForFunction(() => document.querySelectorAll('.audit-entry').length === 53);
    await page.waitForSelector('#audit-load-more', { state: 'hidden' });
  });

  run('says when the log can’t be read', async (page) => {
    await page.evaluate(() => (window.__denied = true));
    await page.locator('#tab-audit').click();
    await page.locator('#audit-error:not(.hidden)').waitFor();
    expect(await page.locator('#audit-error').innerText()).toMatch(/insufficient permissions/);
  });
});

describe('the header’s check of the session', () => {
  // Coming back to the tab, a while after the last check.
  const comeBack = (page, minutes) =>
    page.evaluate((ms) => {
      const now = Date.now() + ms;
      Date.now = () => now;
      document.dispatchEvent(new Event('visibilitychange'));
    }, minutes * 60000);

  run('sends someone whose session was ended to the gate', async (page) => {
    expect(await page.evaluate(() => window.__refreshes)).toBe(1);
    await page.evaluate(() => (window.__ended = true));
    await comeBack(page, 0);
    expect(await page.evaluate(() => window.__refreshes)).toBe(1);
    await comeBack(page, 2);
    await page.waitForURL(`${origin}/`);
  });

  run('leaves someone who is offline where they are', async (page) => {
    await page.evaluate(() => (window.__offline = true));
    await comeBack(page, 2);
    expect(await page.evaluate(() => window.__refreshes)).toBe(2);
    await page.waitForTimeout(200);
    expect(new URL(page.url()).pathname).toBe('/apps/admin/index.html');
  });
});

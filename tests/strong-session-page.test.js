'use strict';

/**
 * Strong sign-in for admins (S-406 / #1059), as the pages show it, in headless
 * Chrome on the real pages with Firebase stubbed:
 *   - the Grand Hall sends an admin signed in with only a password to the
 *     Account page, once for each sign-in, and never where that can't be
 *     remembered; anyone with no passkey or authenticator is asked to add one,
 *     and "Not now" is good for a week;
 *   - the Pantheon sends them there each time;
 *   - the consent page of an admin's connector offers to sign in again.
 *
 * Run: cd tests && npx jest strong-session-page
 */

const { serveFixtures } = require('./helpers/fixture-server');
const { renderConsentPage } = require('../functions/mcp/oauth/consent-page');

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

const DAY = 24 * 60 * 60 * 1000;

// Firebase's compat SDK: someone signed in, whose claims and passkeys the test
// can change between loads (kept in sessionStorage, which outlives a load).
function stub(start) {
  if (!sessionStorage.getItem('who')) sessionStorage.setItem('who', JSON.stringify(start));
  const who = JSON.parse(sessionStorage.getItem('who'));
  if (who.blocked) {
    Storage.prototype.setItem = () => {
      throw new Error('blocked');
    };
  }
  if (who.now) Date.now = () => who.now;
  window.__calls = [];
  const user = {
    uid: 'ann',
    email: 'ann@example.test',
    metadata: {},
    getIdTokenResult: async () => ({ claims: who.claims }),
    getIdToken: async () => 'token',
  };
  window.firebase = {
    app: () => ({ auth() {} }),
    auth: () => ({ currentUser: user, onAuthStateChanged: (cb) => setTimeout(() => cb(user), 0) }),
    functions: () => ({
      httpsCallable: (name) => async () => {
        window.__calls.push(name);
        if (who.fail) throw new Error('offline');
        return { data: { passkeys: who.passkeys || [] } };
      },
    }),
    analytics: () => ({ logEvent() {} }),
  };
  window.jsyaml = { load: () => ({ apps: [] }) };
}

async function open(who) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const js = { contentType: 'text/javascript', body: '' };
  await page.route('**/__/firebase/**', (route) => route.fulfill(js));
  await page.route('https://unpkg.com/**', (route) => route.fulfill(js));
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.fulfill(js));
  await page.route('**/js/sign-in.js', (route) => route.fulfill(js));
  await page.route(`${origin}/account/`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Your account</title>' })
  );
  await page.addInitScript(stub, who);
  const go = (path) => page.goto(`${origin}${path}`);
  // Who is signed in on the next load.
  const become = (change) =>
    page.evaluate((c) => {
      const now = JSON.parse(sessionStorage.getItem('who'));
      sessionStorage.setItem('who', JSON.stringify({ ...now, ...c }));
    }, change);
  return { context, page, errors, go, become };
}

const run = (name, who, fn) =>
  test(name, async () => {
    if (!browser) {
      console.warn(`Skipped "${name}": Playwright's Chromium isn't installed here.`);
      return;
    }
    const ctx = await open(who);
    try {
      await fn(ctx);
      expect(ctx.errors).toEqual([]);
    } finally {
      await ctx.context.close();
    }
  });

const HALL = '/index.html';
const ADMIN = { admin: true, apps: ['admin'], auth_time: 100 };
const APP_ADMIN = { apps: ['palaestra'], roles: { palaestra: 'admin' }, auth_time: 100 };
const PLAIN = { apps: ['muse'], auth_time: 100 };

describe('the Grand Hall', () => {
  const atAccount = (page) => page.waitForURL(`${origin}/account/`);
  const prompt = (page) => page.waitForSelector('#strong-prompt:not(.hidden)');
  // The Hall is done: its check has run to the end and shown nothing.
  const quiet = async (page) => {
    await page.waitForSelector('#auth-view:not(.hidden)');
    await page.waitForTimeout(300);
    expect(new URL(page.url()).pathname).toBe(HALL);
    expect(await page.isVisible('#strong-prompt')).toBe(false);
  };

  for (const [who, claims] of [
    ['an admin', ADMIN],
    ['an app’s admin', APP_ADMIN],
  ]) {
    run(
      `${who} signed in with only a password goes to the Account page, once for each sign-in`,
      { claims },
      async ({ page, go, become }) => {
        await go(HALL);
        await atAccount(page);
        // Back in the Hall they are left alone, with the prompt.
        await go(HALL);
        await prompt(page);
        expect(await page.textContent('#strong-prompt-text')).toMatch(/admin tools/);
        await become({ claims: { ...claims, auth_time: 200 } });
        await go(HALL);
        await atAccount(page);
      }
    );
  }

  run(
    'an admin can always get back to it, with storage blocked too',
    { claims: ADMIN, blocked: true },
    async ({ page, go }) => {
      await go(HALL);
      await prompt(page);
      expect(new URL(page.url()).pathname).toBe(HALL);
      await page.click('#strong-later');
      expect(await page.isVisible('#strong-prompt')).toBe(false);
    }
  );

  for (const [how, extra] of [
    ['a passkey', { passkey: true }],
    ['a second step', { firebase: { sign_in_second_factor: 'totp' } }],
  ]) {
    run(
      `an admin signed in with ${how} is not stopped`,
      { claims: { ...ADMIN, ...extra } },
      async ({ page, go }) => {
        await go(HALL);
        await quiet(page);
        expect(await page.evaluate(() => window.__calls)).not.toContain('passkeyList');
      }
    );
  }

  run(
    'anyone else with neither is asked, and "Not now" is good for a week',
    { claims: PLAIN, now: 1000 * DAY },
    async ({ page, go, become }) => {
      await go(HALL);
      await prompt(page);
      expect(await page.textContent('#strong-prompt-text')).not.toMatch(/admin/);
      expect(await page.getAttribute('#strong-prompt a', 'href')).toBe('/account/');
      await page.click('#strong-later');
      expect(await page.isVisible('#strong-prompt')).toBe(false);
      await become({ now: 1006 * DAY });
      await go(HALL);
      await quiet(page);
      await become({ now: 1008 * DAY });
      await go(HALL);
      await prompt(page);
    }
  );

  run(
    'someone with a passkey who used their password is not asked',
    { claims: PLAIN, passkeys: [{ id: 'k1' }] },
    async ({ page, go }) => {
      await go(HALL);
      await quiet(page);
    }
  );

  run('nor anyone whose passkeys can’t be read', { claims: PLAIN, fail: true }, async (ctx) => {
    await ctx.go(HALL);
    await quiet(ctx.page);
  });
});

run(
  'the Pantheon sends an admin with only a password to the Account page, each time',
  { claims: ADMIN },
  async ({ page, go }) => {
    for (let i = 0; i < 2; i++) {
      await go('/apps/admin/index.html');
      await page.waitForURL(`${origin}/account/`);
    }
  }
);

run('the consent page offers to sign in again', { claims: ADMIN }, async ({ page, go }) => {
  await page.route(`${origin}/authorize`, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 403,
          json: {
            error: page.refuseAs,
            error_description: 'It needs a stronger sign-in.',
          },
        })
      : route.fulfill({
          contentType: 'text/html',
          body: renderConsentPage({
            appId: 'palaestra',
            appName: 'Palaestra',
            clientName: 'Claude',
            redirectHost: 'client.example.test',
            oauthParams: { redirect_uri: 'https://client.example.test/back' },
          }),
        })
  );
  await page.route('**/js/sign-in.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `let tell;
        window.OlympusSignIn = {
          onAuthStateChanged(cb) { tell = cb; cb({ email: 'ann@example.test' }); },
          attach() {},
          getIdToken: async () => 'token',
          signOut: async () => tell(null),
        };`,
    })
  );
  await go('/authorize');
  await page.waitForSelector('#approve:not(.hidden)');

  // Any other refusal has nothing to offer.
  page.refuseAs = 'access_denied';
  await page.click('#approve-btn');
  await page.waitForSelector('#error:not(.hidden)');
  expect(await page.isVisible('#stronger')).toBe(false);

  page.refuseAs = 'insufficient_user_authentication';
  await page.click('#approve-btn');
  await page.waitForSelector('#stronger:not(.hidden)');
  expect(await page.textContent('#error')).toBe('It needs a stronger sign-in.');
  const link = page.locator('#stronger a');
  expect(await link.getAttribute('href')).toBe('/account/');
  expect(await link.getAttribute('target')).toBe('_blank'); // the request stays open
  await page.click('#again-btn');
  await page.waitForSelector('#signin:not(.hidden)');
  expect(await page.isVisible('#approve')).toBe(false);
  expect(await page.isVisible('#stronger')).toBe(false);
});

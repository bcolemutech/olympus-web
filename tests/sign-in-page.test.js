'use strict';

/**
 * The one sign-in (S-401 / #1054), in headless Chrome on the real pages, with
 * the Auth emulator behind them: the Grand Hall's gate (public/index.html) and
 * the MCP consent page (functions/mcp/oauth/consent-page.js), both bound by
 * public/js/sign-in.js on the vendored modular SDK. Only the compat SDK and
 * the analytics file are stubbed.
 *   - sign in by password and by Google (the emulator's popup) on both pages;
 *   - a wrong password and an unknown address say the same thing;
 *   - "Forgot password" sends a reset (seen in the emulator), with the same
 *     reply for an address that has no account;
 *   - the consent page still posts the user's ID token with the OAuth
 *     parameters when approved.
 * Also checks that the vendored SDK files are what their manifest says.
 *
 * Run: firebase emulators:exec --only auth,firestore,storage --project demo-olympus-rules-test "cd tests && npx jest sign-in-page"
 */

const crypto = require('crypto');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { serveFixtures } = require('./helpers/fixture-server');
const { renderConsentPage } = require('../functions/mcp/oauth/consent-page');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch {
  chromium = null;
}

jest.setTimeout(120000);

const PROJECT = 'demo-olympus-rules-test';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';
const [AUTH_ADDR, AUTH_PORT] = AUTH_HOST.split(':');

describe('vendored Firebase SDK (S-401)', () => {
  const dir = path.join(__dirname, '../public/vendor/firebase');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

  for (const [name, entry] of Object.entries(manifest.files)) {
    test(`${name} is the recorded file, and upstream's but for the one change noted`, () => {
      const text = fs.readFileSync(path.join(dir, name), 'utf8');
      expect(sha(text)).toBe(entry.sha256);
      const upstream = entry.replace ? text.split(entry.with).join(entry.replace) : text;
      expect(sha(upstream)).toBe(entry.upstreamSha256);
    });
  }

  test('nothing else is in the folder', () => {
    const files = fs.readdirSync(dir).sort();
    expect(files).toEqual([...Object.keys(manifest.files), 'manifest.json'].sort());
  });
});

(AUTH_HOST ? describe : describe.skip)('sign-in on the Grand Hall and the consent page', () => {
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

  let n = 0;
  const PASSWORD = 'a long enough pass phrase';

  async function makeUser() {
    n += 1;
    const email = `person${Date.now()}x${n}@example.test`;
    const res = await fetch(
      `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: false }),
      }
    );
    expect(res.ok).toBe(true);
    return email;
  }

  async function resetCodes() {
    const res = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/oobCodes`);
    return (await res.json()).oobCodes || [];
  }

  // A page of Chrome with Firebase's hosted files stubbed: the config, the
  // Hosting emulator's init.js, the compat SDK (the Grand Hall only reads who
  // is signed in with it), and analytics. The modular SDK is the real vendored one.
  async function open(url, extra) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/__/firebase/init.json', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          apiKey: 'fake-api-key',
          authDomain: `${PROJECT}.firebaseapp.com`,
          projectId: PROJECT,
        }),
      })
    );
    await page.route((url) => url.pathname === '/__/firebase/init.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `var firebaseEmulators = { auth: { host: '${AUTH_ADDR}', port: ${AUTH_PORT} } };`,
      })
    );
    await page.route('**/__/firebase/12.9.0/*', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: route.request().url().endsWith('firebase-app-compat.js')
          ? `window.firebase = {
               app: () => ({ auth() {} }),
               auth: () => ({
                 currentUser: null,
                 onAuthStateChanged: (cb) => setTimeout(() => cb(null), 0),
                 signOut: async () => {},
               }),
             };`
          : '',
      })
    );
    await page.route('**/js/analytics.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `window.__events = [];
               window.OlympusAnalytics = { init() {}, logEvent(n, p) { window.__events.push([n, p]); } };`,
      })
    );
    if (extra) await extra(page);
    await page.goto(url);
    return { context, page, errors };
  }

  // ── The Grand Hall ───────────────────────────────────────────────────────
  describe('the Grand Hall', () => {
    const openGate = async () => {
      const ctx = await open(`${origin}/index.html`);
      await ctx.page.waitForFunction(() => window.OlympusSignIn);
      await ctx.page.click('#open-login');
      return ctx;
    };
    const signedInEmail = (page) =>
      page.evaluate(async () => {
        const user = await window.OlympusSignIn.currentUser();
        return user && { email: user.email, providers: user.providerData.map((p) => p.providerId) };
      });

    test('signs in with a password, and stays signed in after the page reloads', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page, errors } = await openGate();
      await page.fill('#email', email);
      await page.fill('#password', PASSWORD);
      const reloaded = page.waitForEvent('load');
      await page.click('#submit-btn');
      await reloaded;
      await page.waitForFunction(() => window.OlympusSignIn);
      expect((await signedInEmail(page)).email).toBe(email);
      expect(errors).toEqual([]);
      await context.close();
    });

    test('signs in with Google (the emulator popup)', async () => {
      if (!browser) return;
      const { context, page } = await openGate();
      const popup = page.waitForEvent('popup');
      await page.click('#google-btn');
      await googlePopup(await popup);
      await page.waitForEvent('load');
      await page.waitForFunction(() => window.OlympusSignIn);
      const who = await signedInEmail(page);
      expect(who.providers).toContain('google.com');
      await context.close();
    });

    test('a wrong password and an unknown address say the same thing', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openGate();
      const shown = async (address, password) => {
        await page.fill('#email', address);
        await page.fill('#password', password);
        await page.click('#submit-btn');
        await page.waitForFunction(
          () => !document.getElementById('error-message').classList.contains('hidden')
        );
        const text = await page.textContent('#error-message');
        await page.waitForFunction(() => !document.getElementById('submit-btn').disabled);
        await page.evaluate(() =>
          document.getElementById('error-message').classList.add('hidden')
        );
        return text;
      };
      const wrong = await shown(email, 'not the password at all');
      const unknown = await shown('nobody' + email, PASSWORD);
      expect(wrong).toBe(unknown);
      expect(wrong).toMatch(/gates remain sealed/);
      expect(await page.evaluate(() => window.__events.map((e) => e[0]))).toEqual([
        'login_error',
        'login_error',
      ]);
      await context.close();
    });

    test('a password the policy refuses at sign-in is sent to "Forgot password"', async () => {
      if (!browser) return;
      const { context, page } = await openGate();
      // What Identity Platform answers once the policy is enforced with forceUpgradeOnSignin.
      await page.route('**/accounts:signInWithPassword*', (route) =>
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({
            error: {
              code: 400,
              message:
                'PASSWORD_DOES_NOT_MEET_REQUIREMENTS : Missing password requirements: [Password must contain at least 12 characters]',
            },
          }),
        })
      );
      await page.fill('#email', 'short@example.test');
      await page.fill('#password', 'short');
      await page.click('#submit-btn');
      await page.waitForFunction(
        () => !document.getElementById('error-message').classList.contains('hidden')
      );
      expect(await page.textContent('#error-message')).toMatch(/Forgot your password/);
      await context.close();
    });

    test('"Forgot password" sends a reset, and answers the same for an unknown address', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openGate();
      const answer = async (address) => {
        await page.fill('#email', address);
        await page.click('#forgot-btn');
        await page.waitForFunction(
          () => !document.getElementById('notice-message').classList.contains('hidden')
        );
        const text = await page.textContent('#notice-message');
        await page.evaluate(() =>
          document.getElementById('notice-message').classList.add('hidden')
        );
        return text;
      };
      const known = await answer(email);
      const unknown = await answer('nobody' + email);
      expect(known).toBe(unknown);
      const codes = await resetCodes();
      expect(codes.filter((c) => c.requestType === 'PASSWORD_RESET').map((c) => c.email)).toEqual([
        email,
      ]);
      await context.close();
    });

    test('"Forgot password" with no address asks for one and sends nothing', async () => {
      if (!browser) return;
      const before = (await resetCodes()).length;
      const { context, page } = await openGate();
      await page.click('#forgot-btn');
      await page.waitForFunction(
        () => !document.getElementById('error-message').classList.contains('hidden')
      );
      expect((await resetCodes()).length).toBe(before);
      await context.close();
    });
  });

  // ── The consent page ─────────────────────────────────────────────────────
  describe('the MCP consent page', () => {
    const REDIRECT = 'https://example.test/callback';
    const PARAMS = {
      client_id: 'client-1',
      redirect_uri: REDIRECT,
      state: 'abc',
      code_challenge: 'x'.repeat(43),
      code_challenge_method: 'S256',
      resource: 'https://example.test/mcp/muse',
      scope: 'muse',
    };

    // The consent page comes from a real server, as it does from Hosting:
    // Chrome will not let a page that a test's route made up call the
    // emulator on this machine.
    let consent = null;
    let consentOrigin = '';
    let posts = [];
    beforeAll(async () => {
      if (!browser) return;
      consent = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        if (url.pathname === '/authorize' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => (body += chunk));
          req.on('end', () => {
            posts.push(JSON.parse(body));
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ redirect: `${REDIRECT}?code=granted&state=abc` }));
          });
        } else if (url.pathname === '/authorize') {
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(
            renderConsentPage({
              appId: 'muse',
              appName: 'The Muse',
              clientName: 'Claude',
              redirectHost: 'example.test',
              oauthParams: PARAMS,
            })
          );
        } else {
          const file = path.join(__dirname, '../public', decodeURIComponent(url.pathname));
          if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, { 'content-type': 'text/javascript' });
          res.end(fs.readFileSync(file));
        }
      });
      await new Promise((resolve) => consent.listen(0, '127.0.0.1', resolve));
      consentOrigin = `http://127.0.0.1:${consent.address().port}`;
    });
    afterAll(async () => {
      if (consent) await new Promise((resolve) => consent.close(resolve));
    });

    const openConsent = async () => {
      posts = [];
      const ctx = await open(`${consentOrigin}/authorize?app=muse`, async (page) => {
        await page.route(`${REDIRECT}*`, (route) =>
          route.fulfill({ contentType: 'text/html', body: '<p>back at the client</p>' })
        );
      });
      await ctx.page.waitForFunction(() => window.OlympusSignIn);
      return ctx;
    };

    test('signs in with a password and approves, posting the ID token and the OAuth parameters', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page, errors } = await openConsent();
      await page.fill('#email', email);
      await page.fill('#password', PASSWORD);
      await page.click('#signin-btn');
      await page.waitForSelector('#approve:not(.hidden)');
      expect(await page.textContent('#who-email')).toBe(email);
      await page.click('#approve-btn');
      await page.waitForURL(`${REDIRECT}?code=granted&state=abc`);
      expect(posts).toHaveLength(1);
      const payload = JSON.parse(
        Buffer.from(posts[0].idToken.split('.')[1], 'base64url').toString('utf8')
      );
      expect(payload.email).toBe(email);
      expect(posts[0]).toMatchObject(PARAMS);
      expect(errors).toEqual([]);
      await context.close();
    });

    test('signs in with Google (the emulator popup)', async () => {
      if (!browser) return;
      const { context, page } = await openConsent();
      const popup = page.waitForEvent('popup');
      await page.click('#google-btn');
      await googlePopup(await popup);
      await page.waitForSelector('#approve:not(.hidden)');
      expect(await page.textContent('#who-email')).toMatch(/@/);
      await context.close();
    });

    test('a wrong password and an unknown address say the same thing; the form stays usable', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openConsent();
      const shown = async (address, password) => {
        await page.fill('#email', address);
        await page.fill('#password', password);
        await page.click('#signin-btn');
        await page.waitForSelector('#error:not(.hidden)');
        const text = await page.textContent('#error');
        await page.waitForFunction(() => !document.getElementById('signin-btn').disabled);
        await page.evaluate(() => document.getElementById('error').classList.add('hidden'));
        return text;
      };
      const wrong = await shown(email, 'not the password at all');
      const unknown = await shown('nobody' + email, PASSWORD);
      expect(wrong).toBe(unknown);
      expect(wrong).toMatch(/do not match/);
      await context.close();
    });

    test('"Forgot password" sends a reset, and answers the same for an unknown address', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openConsent();
      const answer = async (address) => {
        await page.fill('#email', address);
        await page.click('#forgot-btn');
        await page.waitForSelector('#notice:not(.hidden)');
        const text = await page.textContent('#notice');
        await page.evaluate(() => document.getElementById('notice').classList.add('hidden'));
        return text;
      };
      const known = await answer(email);
      const unknown = await answer('nobody' + email);
      expect(known).toBe(unknown);
      const codes = await resetCodes();
      expect(
        codes.filter((c) => c.requestType === 'PASSWORD_RESET' && c.email === email)
      ).toHaveLength(1);
      expect(codes.some((c) => c.email === 'nobody' + email)).toBe(false);
      await context.close();
    });
  });
});

// The Auth emulator's stand-in for Google's window: add an account, have its
// details made up, sign in with it.
async function googlePopup(popup) {
  await popup.waitForLoadState();
  await popup.click('#add-account-button');
  await popup.click('#autogen-button');
  await popup.click('#sign-in');
}

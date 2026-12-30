'use strict';

/**
 * Passkeys from end to end (S-404 / #1057), in headless Chrome with its virtual
 * authenticator, on the real pages and the real callables (functions/index.js,
 * over HTTP as the browser calls them), with the Auth and Firestore emulators.
 * On `localhost`: a passkey needs a site with a name.
 *   - add a passkey on the Account page, sign out, and sign in with it on the
 *     Grand Hall and on the consent page; the ID token has `passkey: true` and
 *     the user's own claims, and keeps them when it is renewed;
 *   - the browser's autofill signs in without the button;
 *   - closing the window is not an error, and the button works again after;
 *   - renamed and removed (confirmed with the passkey itself); a removed one is
 *     refused at the gate in plain words;
 *   - on another site (127.0.0.1) no passkey button shows.
 *
 * Run: firebase emulators:exec --only auth,firestore --project demo-olympus-rules-test "cd tests && npx jest passkeys-page"
 */

const PROJECT = 'demo-olympus-rules-test';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;
// What the Functions emulator sets: the site is then the localhost page.
process.env.FUNCTIONS_EMULATOR = 'true';

const http = require('http');
const path = require('path');
const express = require('../functions/node_modules/express');
const functions = require('../functions/index');
const { getAuth } = require('../functions/node_modules/firebase-admin/lib/auth');
const { getFirestore } = require('../functions/node_modules/firebase-admin/lib/firestore');
const { renderConsentPage } = require('../functions/mcp/oauth/consent-page');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch {
  chromium = null;
}

jest.setTimeout(120000);
for (const level of ['debug', 'info', 'warn']) jest.spyOn(console, level).mockImplementation();

const PASSWORD = 'a long enough pass phrase';
const CALLABLES = Object.keys(functions).filter((name) => name.startsWith('passkey'));

// The compat SDK, as far as the Grand Hall's landing page needs it.
const COMPAT = `window.firebase = {
  app: () => ({ auth() {} }),
  auth: () => ({
    currentUser: null,
    onAuthStateChanged: (cb) => setTimeout(() => cb(null), 0),
    signOut: async () => {},
  }),
};`;

function site() {
  const app = express();
  const [host, port] = AUTH_HOST.split(':');
  const js = (text) => (req, res) => res.type('text/javascript').send(text);
  app.get('/__/firebase/init.json', (req, res) =>
    res.json({ apiKey: 'fake', authDomain: `${PROJECT}.firebaseapp.com`, projectId: PROJECT })
  );
  app.get('/__/firebase/init.js', (req, res) => {
    const emulators = {
      auth: { host, port: Number(port) },
      functions: { host: 'localhost', port: req.socket.localPort },
    };
    js(`var firebaseEmulators = ${JSON.stringify(emulators)};`)(req, res);
  });
  app.get('/__/firebase/12.9.0/firebase-app-compat.js', js(COMPAT));
  app.get('/__/firebase/12.9.0/:file', js(''));
  app.get('/js/analytics.js', js(''));
  app.get('/authorize', (req, res) =>
    res.send(
      renderConsentPage({
        appId: 'muse',
        appName: 'The Muse',
        clientName: 'Claude',
        redirectHost: 'client.example.test',
        oauthParams: { redirect_uri: 'https://client.example.test/back', state: 'abc' },
      })
    )
  );
  for (const name of CALLABLES) {
    app.all(`/${PROJECT}/us-central1/${name}`, express.json(), functions[name]);
  }
  app.use(express.static(path.join(__dirname, '../public')));
  return app;
}

(AUTH_HOST ? describe : describe.skip)('passkeys, from the Account page to a sign-in', () => {
  let browser = null;
  let server = null;
  let origin = '';
  let n = 0;

  beforeAll(async () => {
    if (!chromium) return;
    try {
      browser = await chromium.launch();
    } catch {
      browser = null;
      return;
    }
    server = http.createServer(site());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://localhost:${server.address().port}`;
  });

  afterAll(async () => {
    if (browser) await browser.close();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  async function makeUser() {
    n += 1;
    const email = `keys${Date.now()}x${n}@example.test`;
    const { uid } = await getAuth().createUser({ email, password: PASSWORD, emailVerified: true });
    await getAuth().setCustomUserClaims(uid, { apps: ['muse'], roles: { palaestra: 'admin' } });
    return { uid, email };
  }

  // Chrome with a phone's worth of authenticator: it keeps passkeys and knows
  // its owner. It would answer the waiting autofill by itself, so a test of the
  // button goes without (`autofill: false`), as in a browser that has none.
  async function openBrowser({ autofill = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 900, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    if (!autofill) {
      await page.addInitScript(() => {
        window.PublicKeyCredential.isConditionalMediationAvailable = async () => false;
      });
    }
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    // Whether the person answers the browser's window.
    const answers = (enabled) =>
      cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled });
    // Whether the device knows the person: if not, the browser gives up, as when
    // its window is closed.
    const knows = (isUserVerified) =>
      cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified });
    return { context, page, errors, answers, knows };
  }

  // Signed in by password, on the Account page, its passkeys read.
  async function openAccount(page, email) {
    await page.goto(`${origin}/account/action/index.html`);
    await page.waitForFunction(() => window.OlympusSignIn);
    await page.evaluate(
      async ([address, password]) => {
        const { signInWithEmailAndPassword } = await import('/vendor/firebase/firebase-auth.js');
        await signInWithEmailAndPassword(await window.OlympusSignIn.ready, address, password);
      },
      [email, PASSWORD]
    );
    await page.goto(`${origin}/account/index.html`);
    await page.waitForSelector('#passkeys-here:not(.hidden)');
  }

  async function addPasskey(page) {
    const before = await page.locator('#passkeys-list li').count();
    await page.click('#passkey-add');
    await page.fill('#confirm-password-again', PASSWORD);
    await page.click('#confirm-btn');
    await page.waitForFunction(
      (count) => document.querySelectorAll('#passkeys-list li').length === count + 1,
      before
    );
    await page.waitForSelector('#notice:not(.hidden)');
  }

  const signOut = async (page) => {
    await page.click('#signout-btn');
    await page.waitForURL(`${origin}/`);
    await page.waitForFunction(() => window.OlympusSignIn);
  };

  const tokenOf = (page, renew = false) =>
    page.evaluate(async (force) => {
      const token = await window.OlympusSignIn.getIdToken(force);
      return token && JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    }, renew);

  const names = (page) =>
    page.$$eval('#passkeys-list .passkey-about', (rows) => rows.map((r) => r.firstChild.data));

  test('added on the Account page, it signs in on the Grand Hall and the consent page', async () => {
    if (!browser) return;
    const { uid, email } = await makeUser();
    const { context, page, errors } = await openBrowser();
    await openAccount(page, email);
    expect(await page.locator('#passkeys-list li').count()).toBe(0);
    await addPasskey(page);
    expect(await names(page)).toEqual(['Linux PC']);
    expect(await page.textContent('#passkeys-list')).toMatch(/not used yet/);
    expect(await page.textContent('#how-list')).toMatch(/Passkeys/);

    await signOut(page);
    expect(await tokenOf(page)).toBeNull();
    await page.click('#open-login');
    await page.waitForSelector('#passkey-btn:not(.hidden)');
    const reloaded = page.waitForEvent('load');
    await page.click('#passkey-btn');
    await reloaded;
    await page.waitForFunction(() => window.OlympusSignIn);
    const mine = {
      user_id: uid,
      email,
      passkey: true,
      apps: ['muse'],
      roles: { palaestra: 'admin' },
    };
    expect(await tokenOf(page)).toMatchObject(mine);
    // Renewed an hour later, it still says how the session began.
    expect(await tokenOf(page, true)).toMatchObject(mine);

    await page.goto(`${origin}/account/index.html`);
    await page.waitForSelector('#passkeys-list li');
    expect(await page.textContent('#passkeys-list')).toMatch(/last used/);
    await signOut(page);

    await page.goto(`${origin}/authorize`);
    await page.waitForSelector('#passkey-btn:not(.hidden)');
    expect(await page.isVisible('#approve')).toBe(false);
    await page.click('#passkey-btn');
    await page.waitForSelector('#approve:not(.hidden)');
    expect(await page.textContent('#who-email')).toBe(email);
    expect(await tokenOf(page)).toMatchObject(mine);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('an app admin with only a password is told, and a new passkey opens their tools (S-406)', async () => {
    if (!browser) return;
    const { email } = await makeUser();
    const { context, page, errors, answers } = await openBrowser();
    await openAccount(page, email);
    await page.waitForSelector('#strong-card:not(.hidden)');
    expect(await page.isVisible('#strong-btn')).toBe(false);
    await addPasskey(page);
    await page.waitForSelector('#strong-btn:not(.hidden)');

    // Not answered: nothing is lost, and it can be tried again.
    await answers(false);
    await page.click('#strong-btn');
    await page.waitForFunction(() => document.getElementById('strong-btn').disabled);
    await answers(true);
    await page.waitForSelector('#strong-card', { state: 'hidden' });
    expect(await page.textContent('#notice')).toMatch(/admin tools are open/);
    expect(await tokenOf(page)).toMatchObject({ email, passkey: true });
    await page.reload();
    await page.waitForSelector('#passkeys-list li');
    expect(await page.isVisible('#strong-card')).toBe(false);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a passkey picked from the browser’s autofill signs in', async () => {
    if (!browser) return;
    const { email } = await makeUser();
    const { context, page } = await openBrowser({ autofill: true });
    await openAccount(page, email);
    await addPasskey(page);
    await page.evaluate(() => window.OlympusSignIn.signOut());
    // Nothing is pressed: the authenticator answers the waiting request.
    await page.goto(`${origin}/authorize`);
    await page.waitForSelector('#approve:not(.hidden)');
    expect(await page.getAttribute('#email', 'autocomplete')).toBe('username webauthn');
    expect(await tokenOf(page)).toMatchObject({ email, passkey: true });
    await context.close();
  });

  test('renamed, then removed with the passkey itself; removed, it is refused at the gate', async () => {
    if (!browser) return;
    const { uid, email } = await makeUser();
    const { context, page, errors, answers } = await openBrowser();
    await openAccount(page, email);
    await addPasskey(page);

    await page.click('[aria-label="Rename Linux PC"]');
    await page.fill('#passkeys-list input', 'Desk');
    await page.click('#passkeys-list [type="submit"]');
    await page.waitForSelector('[aria-label="Remove Desk"]');
    expect(await names(page)).toEqual(['Desk']);

    // Not answered, then given up: the passkey stays.
    await answers(false);
    await page.click('[aria-label="Remove Desk"]');
    await page.click('#confirm-passkey');
    await page.click('#confirm-cancel');
    expect(await names(page)).toEqual(['Desk']);

    await answers(true);
    await page.waitForSelector('[aria-label="Remove Desk"]:enabled');
    await page.click('[aria-label="Remove Desk"]');
    await page.waitForSelector('#confirm-passkey:enabled');
    await page.click('#confirm-passkey');
    await page.waitForFunction(() => !document.querySelector('#passkeys-list li'));
    expect(await page.textContent('#notice')).toMatch(/can no longer sign in/);
    const left = await getFirestore().collection('auth_passkeys').where('uid', '==', uid).get();
    expect(left.size).toBe(0);
    // The session is now the passkey's; the rest of the page goes on with it.
    await page.fill('#current-password', PASSWORD);
    await page.fill('#new-password', 'another good pass phrase');
    await page.fill('#confirm-password', 'another good pass phrase');
    await page.route('https://api.pwnedpasswords.com/**', (route) =>
      route.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: '' })
    );
    await page.click('#password-btn');
    await page.waitForFunction(() =>
      /is changed/.test(document.querySelector('#notice').textContent)
    );

    await signOut(page);
    await page.click('#open-login');
    await page.click('#passkey-btn');
    await page.waitForSelector('#error-message:not(.hidden)');
    expect(await page.textContent('#error-message')).toMatch(/does not know that passkey/);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('closing the browser’s window is not an error, and the button works again', async () => {
    if (!browser) return;
    const { email } = await makeUser();
    const { context, page, knows } = await openBrowser();
    await openAccount(page, email);
    await addPasskey(page);
    await signOut(page);
    await page.goto(`${origin}/authorize`);
    await page.waitForSelector('#passkey-btn:not(.hidden)');
    await knows(false);
    await page.click('#passkey-btn');
    await page.waitForSelector('#passkey-btn:enabled');
    expect(await page.isVisible('#error')).toBe(false);
    expect(await tokenOf(page)).toBeNull();
    await knows(true);
    await page.click('#passkey-btn');
    await page.waitForSelector('#approve:not(.hidden)');
    await context.close();
  });

  test('off its own site there is no passkey button, and the Account page says where', async () => {
    if (!browser) return;
    const { page, context } = await openBrowser();
    const elsewhere = origin.replace('localhost', '127.0.0.1');
    await page.goto(`${elsewhere}/index.html`);
    await page.waitForFunction(() => window.OlympusSignIn);
    await page.click('#open-login');
    await page.waitForSelector('#google-btn:enabled');
    expect(await page.isVisible('#passkey-btn')).toBe(false);
    expect(await page.getAttribute('#email', 'autocomplete')).toBe('email');
    await context.close();
  });
});

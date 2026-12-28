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
 *   - on another site (127.0.0.1) no passkey button shows;
 *   - without a password (S-405 / #1058): once removed, it no longer signs in
 *     and the passkey does; the last passkey can't be removed; a password is
 *     added again; the address stays, so "Forgot your password?" still works;
 *   - an invitation (the real inviteUser, its email's link followed) sets up a
 *     passkey only, or a password only, once, for its own address.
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

  // ── Without a password (S-405) ─────────────────────────

  const canSignIn = async (email, password) => {
    const res = await fetch(
      `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      }
    );
    return res.ok;
  };
  const noBreaches = (page) =>
    page.route('https://api.pwnedpasswords.com/**', (route) =>
      route.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: '' })
    );
  const says = (page, box, words) =>
    page.waitForFunction(
      ([id, text]) => {
        const el = document.getElementById(id);
        return !el.classList.contains('hidden') && el.textContent.includes(text);
      },
      [box, words]
    );
  async function withPasskey(page) {
    await page.waitForSelector('#confirm-dialog[open]');
    await page.click('#confirm-passkey:enabled');
    await page.waitForSelector('#confirm-dialog:not([open])', { state: 'attached' });
  }

  test('the password is removed; the passkey signs in, stays while it is the only way, and a password is added again', async () => {
    if (!browser) return;
    const { uid, email } = await makeUser();
    const { context, page, errors, answers } = await openBrowser();
    await noBreaches(page);
    await openAccount(page, email);
    expect(await page.isVisible('#password-remove')).toBe(false);
    await addPasskey(page);
    await page.waitForSelector('#password-remove');

    // Given up: nothing changes. Only a passkey is offered.
    await answers(false);
    await page.click('#password-remove');
    await page.waitForSelector('#confirm-dialog[open]');
    expect(await page.isVisible('#confirm-form')).toBe(false);
    expect(await page.isVisible('#confirm-google')).toBe(false);
    await page.click('#confirm-cancel');
    expect(await canSignIn(email, PASSWORD)).toBe(true);

    await answers(true);
    await page.click('#password-remove:enabled');
    await withPasskey(page);
    await says(page, 'notice', 'Your password is removed');
    expect(await canSignIn(email, PASSWORD)).toBe(false);
    expect((await getAuth().getUser(uid)).email).toBe(email);
    expect(await page.isVisible('#password-card')).toBe(false);
    expect(await page.textContent('#no-password-why')).toMatch(/sign in with your passkey/);
    expect(await page.textContent('#how-list')).not.toMatch(/password/);
    // Drawing the list again must not bring the password back.
    await page.click('[aria-label="Rename Linux PC"]');
    expect(await page.isVisible('#password-card')).toBe(false);
    await page.click('#passkeys-list .btn-small:has-text("Cancel")');

    // The authenticator app's changes can't be confirmed: it says why.
    await page.click('#totp-start');
    await says(page, 'confirm-error', 'Add a password first');
    await page.click('#confirm-cancel');

    await page.click('[aria-label="Remove Linux PC"]');
    await withPasskey(page);
    await says(page, 'error', 'your only way to sign in');
    expect(await names(page)).toEqual(['Linux PC']);

    await signOut(page);
    await page.click('#open-login');
    await page.fill('#email', email);
    await page.fill('#password', PASSWORD);
    await page.press('#password', 'Enter');
    await says(page, 'error-message', 'credentials displease');
    const reloaded = page.waitForEvent('load');
    await page.click('#passkey-btn');
    await reloaded;
    await page.waitForFunction(() => window.OlympusSignIn);
    expect(await tokenOf(page)).toMatchObject({ user_id: uid, email, passkey: true });

    await page.goto(`${origin}/account/index.html`);
    await page.waitForSelector('#passkeys-list li');
    expect(await page.isVisible('#password-card')).toBe(false);
    await page.click('#password-add');
    await page.fill('#add-password', 'too short');
    await page.fill('#add-password-again', 'too short');
    await page.click('#add-btn');
    await page.waitForSelector('#error:not(.hidden)');
    const next = 'another good pass phrase';
    await page.fill('#add-password', next);
    await page.fill('#add-password-again', next);
    await page.click('#add-btn');
    await withPasskey(page);
    await says(page, 'notice', 'Your password is added');
    expect(await canSignIn(email, next)).toBe(true);
    expect(await page.isVisible('#password-card')).toBe(true);
    expect(await page.isVisible('#no-password-card')).toBe(false);

    // With a password again, the last passkey can go.
    await page.click('[aria-label="Remove Linux PC"]');
    await page.fill('#confirm-password-again', next);
    await page.click('#confirm-btn');
    await page.waitForFunction(() => !document.querySelector('#passkeys-list li'));
    expect(await page.isVisible('#password-remove')).toBe(false);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('without a password, a forgotten-password email still gives one back', async () => {
    if (!browser) return;
    const { uid, email } = await makeUser();
    const { context, page } = await openBrowser();
    await noBreaches(page);
    await openAccount(page, email);
    await addPasskey(page);
    await page.click('#password-remove');
    await withPasskey(page);
    await says(page, 'notice', 'Your password is removed');
    await signOut(page);
    const link = await getAuth().generatePasswordResetLink(email);
    await page.goto(`${origin}/account/action/${new URL(link).search}`);
    await page.fill('#new-password', 'a phrase set by email');
    await page.fill('#confirm-password', 'a phrase set by email');
    await page.click('#reset-btn');
    await says(page, 'notice', 'You can sign in with it now');
    expect(await canSignIn(email, 'a phrase set by email')).toBe(true);
    expect((await getAuth().getUser(uid)).email).toBe(email);
    await context.close();
  });

  // Invited by an admin; returns the link in the email, which goes through
  // Firebase's own page to ours, here on this test's address.
  async function invite() {
    n += 1;
    const email = `invited${Date.now()}x${n}@example.test`;
    const { uid } = await functions.inviteUser.run({
      auth: { uid: 'admin', token: { admin: true } },
      data: { email, initialApps: ['muse'] },
    });
    const res = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/oobCodes`);
    const sent = (await res.json()).oobCodes.filter((c) => c.email === email);
    expect(sent.map((c) => c.requestType)).toEqual(['EMAIL_SIGNIN']);
    const link = new URL(sent[0].oobLink);
    expect(link.searchParams.get('continueUrl')).toBe('https://bcoletech.com/account/action/');
    link.searchParams.set('continueUrl', `${origin}/account/action/`);
    return { uid, email, link: link.href };
  }

  async function follow(page, link, email) {
    await page.goto(link);
    await page.waitForSelector('#invited-card:not(.hidden)');
    await page.fill('#invited-email', email);
    await page.click('#invited-btn');
  }

  test('an invited person sets up a passkey, and nothing else', async () => {
    if (!browser) return;
    const { uid, email, link } = await invite();
    const { context, page, errors, knows } = await openBrowser();
    await follow(page, link, 'someone.else@example.test');
    await says(page, 'error', 'a different address');
    await page.fill('#invited-email', email);
    await page.click('#invited-btn');
    await page.waitForSelector('#choose-card:not(.hidden)');
    expect(page.url()).toBe(`${origin}/account/action/`);

    // Closing the browser's window leaves the choice open.
    await knows(false);
    await page.click('#choose-passkey');
    await page.waitForSelector('#choose-passkey:enabled');
    expect(await page.isVisible('#error')).toBe(false);
    await knows(true);
    await page.click('#choose-passkey');
    await says(page, 'notice', 'You are signed in');
    expect(await tokenOf(page)).toMatchObject({ user_id: uid, email, apps: ['muse'] });

    // The account has no password, though Firebase lists a sign-in by email.
    await page.goto(`${origin}/account/index.html`);
    await page.waitForSelector('#passkeys-list li');
    await page.waitForSelector('#no-password-card:not(.hidden)');
    expect(await page.isVisible('#password-card')).toBe(false);
    await page.click('[aria-label="Remove Linux PC"]');
    await withPasskey(page);
    await says(page, 'error', 'your only way to sign in');

    await signOut(page);
    await page.click('#open-login');
    const reloaded = page.waitForEvent('load');
    await page.click('#passkey-btn');
    await reloaded;
    await page.waitForFunction(() => window.OlympusSignIn);
    expect(await tokenOf(page)).toMatchObject({ user_id: uid, passkey: true, apps: ['muse'] });

    // The link worked once.
    await follow(page, link, email);
    await page.waitForFunction(() => /run out/.test(document.querySelector('#title').textContent));
    expect(errors).toEqual([]);
    await context.close();
  });

  test('an invited person may set a password instead, and has to where passkeys don’t work', async () => {
    if (!browser) return;
    for (const elsewhere of [false, true]) {
      const { email, link } = await invite();
      const { context, page } = await openBrowser();
      await noBreaches(page);
      // The link sits inside the address, encoded.
      await follow(page, elsewhere ? link.replace('localhost', '127.0.0.1') : link, email);
      if (!elsewhere) await page.click('#choose-password');
      await page.waitForSelector('#reset-card:not(.hidden)');
      expect(await page.isVisible('#choose-card')).toBe(false);
      await page.fill('#new-password', PASSWORD);
      await page.fill('#confirm-password', PASSWORD);
      await page.click('#reset-btn');
      await says(page, 'notice', 'You are signed in');
      expect(await canSignIn(email, PASSWORD)).toBe(true);
      await context.close();
    }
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

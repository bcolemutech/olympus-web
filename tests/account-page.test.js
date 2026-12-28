'use strict';

/**
 * The Account page and the email action page (S-402 / #1055), in headless
 * Chrome on the real pages, with the Auth emulator behind them (the same way
 * as tests/sign-in-page.test.js). The breach list is a stand-in that knows
 * one password.
 *   - the page shows how you sign in; a Google-only account has no password to change;
 *   - a password is changed after entering the old one, and is refused without it;
 *   - 11 characters, a mismatch and a breached password are refused, and change nothing;
 *   - a reset through /account/action sets a password, once;
 *   - the Grand Hall and every app's header link to the page;
 *   - an authenticator app (S-403 / #1056) is set up from the key and a code
 *     from a test TOTP generator, asked for before a password change, and
 *     removed, each after signing in again (helpers/totp-identity.js stands in
 *     for Google's side: the emulator has no TOTP).
 *
 * Run: firebase emulators:exec --only auth,firestore,storage --project demo-olympus-rules-test "cd tests && npx jest account-page"
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { serveFixtures } = require('./helpers/fixture-server');
const { standInTotp, totpCode } = require('./helpers/totp-identity');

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
const LEAKED = 'password1234';
const OLD = 'the old pass phrase';
const NEW = 'a brand new pass phrase';

const sha1 = (text) => crypto.createHash('sha1').update(text).digest('hex').toUpperCase();

describe('links to the Account page', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');

  test('the Grand Hall and the shared app header link to /account/', () => {
    expect(read('index.html')).toMatch(/id="account-link" href="\/account\/"/);
    expect(read('js/components/app-header.js')).toMatch(/accountLink\.href = '\/account\/'/);
  });
});

(AUTH_HOST ? describe : describe.skip)('the Account page and the action page', () => {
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
  const identity = (call, body) =>
    fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/${call}?key=fake`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  async function makeUser(password = OLD) {
    n += 1;
    const email = `acct${Date.now()}x${n}@example.test`;
    expect((await identity('accounts:signUp', { email, password })).ok).toBe(true);
    return email;
  }

  const canSignIn = async (email, password) =>
    (await identity('accounts:signInWithPassword', { email, password, returnSecureToken: true }))
      .ok;

  async function resetCodeFor(email) {
    await identity('accounts:sendOobCode', { requestType: 'PASSWORD_RESET', email });
    const res = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/oobCodes`);
    const codes = (await res.json()).oobCodes.filter(
      (c) => c.email === email && c.requestType === 'PASSWORD_RESET'
    );
    return codes[codes.length - 1].oobCode;
  }

  // Chrome with the config and the breach list stubbed; the SDK and pages are the real ones.
  async function open(url, extra) {
    const context = await browser.newContext({ viewport: { width: 900, height: 900 } });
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
    await page.route((u) => u.pathname === '/__/firebase/init.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `var firebaseEmulators = { auth: { host: '${AUTH_ADDR}', port: ${AUTH_PORT} } };`,
      })
    );
    const asked = [];
    await page.route('https://api.pwnedpasswords.com/range/*', (route) => {
      const prefix = route.request().url().split('/').pop();
      asked.push(prefix);
      const hash = sha1(LEAKED);
      const lines = ['0018A45C4D1DEF81644B54AB7F969B88D65:1'];
      if (hash.startsWith(prefix)) lines.push(`${hash.slice(5)}:9001`);
      return route.fulfill({
        contentType: 'text/plain',
        headers: { 'access-control-allow-origin': '*' },
        body: lines.join('\r\n'),
      });
    });
    if (extra) await extra(page);
    await page.goto(url);
    return { context, page, errors, asked };
  }

  // Signed in the way the Grand Hall's gate does it, on a page of the same origin.
  async function openSignedIn(email, password = OLD, target = '/account/index.html') {
    const ctx = await open(`${origin}/account/action/index.html`);
    await ctx.page.waitForFunction(() => window.OlympusSignIn);
    await ctx.page.evaluate(
      async ({ email, password }) => {
        const { signInWithEmailAndPassword } = await import('/vendor/firebase/firebase-auth.js');
        await signInWithEmailAndPassword(await window.OlympusSignIn.ready, email, password);
      },
      { email, password }
    );
    await ctx.page.goto(origin + target);
    await ctx.page.waitForSelector('#account:not(.hidden)');
    return ctx;
  }

  async function submitChange(page, current, next, again = next) {
    await page.fill('#current-password', current);
    await page.fill('#new-password', next);
    await page.fill('#confirm-password', again);
    await page.click('#password-btn');
  }

  const errorText = async (page) => {
    await page.waitForSelector('#error:not(.hidden)');
    return page.textContent('#error');
  };

  describe('the Account page', () => {
    test('shows who is signed in and how', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page, errors } = await openSignedIn(email);
      expect(await page.textContent('#acct-email')).toBe(email);
      expect(await page.textContent('#how-list')).toContain('Email and password');
      expect(await page.isVisible('#password-card')).toBe(true);
      expect(errors).toEqual([]);
      await context.close();
    });

    test('someone signed out is sent to the Grand Hall', async () => {
      if (!browser) return;
      const { context, page } = await open(`${origin}/account/index.html`);
      await page.waitForURL(`${origin}/`);
      await context.close();
    });

    test('a Google-only account has no password to change', async () => {
      if (!browser) return;
      const ctx = await open(`${origin}/account/action/index.html`);
      const { page, context } = ctx;
      await page.waitForFunction(() => window.OlympusSignIn);
      const email = `google${Date.now()}@example.test`;
      await page.evaluate(async (email) => {
        const { signInWithCredential, GoogleAuthProvider } = await import(
          '/vendor/firebase/firebase-auth.js'
        );
        const idToken = JSON.stringify({ sub: 'g-' + email, email, email_verified: true });
        await signInWithCredential(
          await window.OlympusSignIn.ready,
          GoogleAuthProvider.credential(idToken)
        );
      }, email);
      await page.goto(`${origin}/account/index.html`);
      await page.waitForSelector('#account:not(.hidden)');
      expect(await page.textContent('#how-list')).toContain('Google');
      expect(await page.isVisible('#password-card')).toBe(false);
      expect(await page.isVisible('#no-password-card')).toBe(true);
      await context.close();
    });

    test('changes the password after the old one is entered', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page, errors } = await openSignedIn(email);
      await submitChange(page, OLD, NEW);
      await page.waitForSelector('#notice:not(.hidden)');
      expect(await page.textContent('#notice')).toMatch(/changed/);
      expect(await canSignIn(email, NEW)).toBe(true);
      expect(await canSignIn(email, OLD)).toBe(false);
      expect(await page.inputValue('#new-password')).toBe('');
      expect(errors).toEqual([]);
      await context.close();
    });

    test('refuses a wrong current password, and changes nothing', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openSignedIn(email);
      await submitChange(page, 'not the password at all', NEW);
      expect(await errorText(page)).toMatch(/current password is not right/);
      expect(await canSignIn(email, OLD)).toBe(true);
      expect(await canSignIn(email, NEW)).toBe(false);
      await context.close();
    });

    test('refuses a change with no current password', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openSignedIn(email);
      await submitChange(page, '', NEW);
      expect(await errorText(page)).toMatch(/Enter your current password/);
      expect(await canSignIn(email, NEW)).toBe(false);
      await context.close();
    });

    test('refuses 11 characters, and accepts 12', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openSignedIn(email);
      await submitChange(page, OLD, 'a'.repeat(11));
      expect(await errorText(page)).toMatch(/at least 12/);
      expect(await canSignIn(email, OLD)).toBe(true);
      await page.reload();
      await page.waitForSelector('#account:not(.hidden)');
      await submitChange(page, OLD, 'twelve words');
      await page.waitForSelector('#notice:not(.hidden)');
      expect(await canSignIn(email, 'twelve words')).toBe(true);
      await context.close();
    });

    test('refuses a password that is in the breach list, asking it by 5 characters of its hash', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page, asked } = await openSignedIn(email);
      await submitChange(page, OLD, LEAKED);
      expect(await errorText(page)).toMatch(/data breach/);
      expect(await canSignIn(email, OLD)).toBe(true);
      expect(await canSignIn(email, LEAKED)).toBe(false);
      expect(asked).toEqual([sha1(LEAKED).slice(0, 5)]);
      await context.close();
    });

    test('refuses new passwords that differ, and one the same as the old', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openSignedIn(email);
      await submitChange(page, OLD, NEW, NEW + 'x');
      expect(await errorText(page)).toMatch(/not the same/);
      await submitChange(page, OLD, OLD);
      expect(await errorText(page)).toMatch(/different from the current/);
      await context.close();
    });

    test('the meter follows what is typed', async () => {
      if (!browser) return;
      const email = await makeUser();
      const { context, page } = await openSignedIn(email);
      const label = async (text) => {
        await page.fill('#new-password', text);
        return page.textContent('#new-meter-label');
      };
      expect(await label('short')).toBe('Too short');
      expect(await label('twelve words')).toBe('Okay');
      expect(await label('a rather longer pass phrase')).toBe('Strong');
      await context.close();
    });
  });

  describe('the authenticator app', () => {
    const admin = async (body) => {
      const res = await fetch(
        `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
          body: JSON.stringify(body),
        }
      );
      expect(res.ok).toBe(true);
    };

    // An account with a password, its address confirmed unless said otherwise,
    // signed in on the Account page; `enrolled`: with an authenticator already.
    async function start({ confirmed = true, enrolled = false } = {}) {
      const email = await makeUser();
      const { localId } = await (
        await identity('accounts:signInWithPassword', { email, password: OLD })
      ).json();
      if (confirmed) await admin({ localId, emailVerified: true });
      const totp = standInTotp();
      const ctx = await open(`${origin}/account/action/index.html`, totp.route);
      const { page } = ctx;
      await page.waitForFunction(() => window.OlympusSignIn);
      await page.evaluate(
        async ({ email, password }) => {
          const { signInWithEmailAndPassword } = await import('/vendor/firebase/firebase-auth.js');
          await signInWithEmailAndPassword(await window.OlympusSignIn.ready, email, password);
        },
        { email, password: OLD }
      );
      const secret = enrolled ? totp.enrol(localId) : null;
      await page.goto(`${origin}/account/index.html`);
      await page.waitForSelector('#account:not(.hidden)');
      return { ...ctx, email, localId, totp, secret };
    }

    async function signInAgain(page, password = OLD) {
      await page.waitForSelector('#confirm-dialog[open]');
      await page.fill('#confirm-password-again', password);
      await page.click('#confirm-btn');
    }
    async function giveCode(page, code) {
      await page.waitForSelector('#confirm-code-form:not(.hidden) [type="submit"]:enabled');
      await page.fill('#confirm-code', code);
      await page.click('#confirm-code-form [type="submit"]');
    }
    const notice = async (page) => {
      await page.waitForSelector('#notice:not(.hidden)');
      return page.textContent('#notice');
    };
    // A code the generator does not show now, nor in the windows either side.
    const wrongCode = (secret) => {
      const near = [-60000, -30000, 0, 30000, 60000].map((d) => totpCode(secret, Date.now() + d));
      return ['000000', '111111', '222222', '333333', '444444', '555555'].find(
        (c) => !near.includes(c)
      );
    };

    test('the test generator agrees with RFC 6238', () => {
      const rfc = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
      expect(totpCode(rfc, 59000)).toBe('287082');
      expect(totpCode(rfc, 1111111109000)).toBe('081804');
      expect(totpCode(rfc, 20000000000000)).toBe('353130');
    });

    test('is set up from the key shown and a first code; a wrong code is refused', async () => {
      if (!browser) return;
      const { context, page, errors, email, localId, totp } = await start();
      await page.click('#totp-start');
      await signInAgain(page);
      await page.waitForSelector('#totp-setup:not(.hidden)');
      expect(await page.locator('#totp-qr svg path').count()).toBe(1);
      const secret = (await page.textContent('#totp-key')).replace(/\s/g, '');
      const uri = new URL(await page.getAttribute('#totp-link', 'href'));
      expect(uri.protocol).toBe('otpauth:');
      expect(decodeURIComponent(uri.pathname)).toContain(`Olympus:${email}`);
      expect(uri.searchParams.get('secret')).toBe(secret);
      expect(uri.searchParams.get('issuer')).toBe('Olympus');

      await page.fill('#totp-code', '12345');
      await page.click('#totp-form [type="submit"]');
      expect(await errorText(page)).toMatch(/6 digits/);
      await page.fill('#totp-code', wrongCode(secret));
      await page.click('#totp-form [type="submit"]');
      await page.waitForFunction(() =>
        /not right/.test(document.getElementById('error').textContent)
      );
      expect(totp.factorOf(localId)).toBeUndefined();

      await page.fill('#totp-code', totpCode(secret));
      await page.fill('#totp-name', 'My phone');
      await page.click('#totp-form [type="submit"]');
      expect(await notice(page)).toMatch(/set up/);
      expect(totp.factorOf(localId)).toMatchObject({ secret, displayName: 'My phone' });
      expect(await page.textContent('#how-list')).toContain('My phone');
      expect(await page.isVisible('#totp-on')).toBe(true);
      // The key is not left in the page.
      expect(await page.textContent('#totp-setup')).not.toContain(secret.slice(0, 4));
      expect(errors).toEqual([]);

      await page.reload();
      await page.waitForSelector('#totp-on:not(.hidden)');
      expect(await page.textContent('#totp-name-shown')).toBe('My phone');
      await context.close();
    });

    test('an admin is told what it opens, and opens it with a code (S-406)', async () => {
      if (!browser) return;
      const { context, page, errors, localId, totp } = await start();
      expect(await page.isVisible('#strong-card')).toBe(false); // not an admin
      await admin({ localId, customAttributes: JSON.stringify({ admin: true }) });
      await page.evaluate(() => window.OlympusSignIn.getIdToken(true));
      await page.reload();
      await page.waitForSelector('#strong-card:not(.hidden)');
      expect(await page.textContent('#strong-how')).toMatch(/Add a passkey or an authenticator/);
      expect(await page.isVisible('#strong-btn')).toBe(false);

      await page.click('#totp-start');
      await signInAgain(page);
      await page.waitForSelector('#totp-setup:not(.hidden)');
      const key = (await page.textContent('#totp-key')).replace(/\s/g, '');
      await page.fill('#totp-code', totpCode(key));
      await page.click('#totp-form [type="submit"]');
      // Set up, it still has to be used.
      await page.waitForSelector('#strong-btn:not(.hidden)');
      expect(await page.textContent('#strong-how')).toMatch(/Sign in again with its code/);
      await page.click('#strong-btn');
      await signInAgain(page);
      await giveCode(page, totpCode(totp.factorOf(localId).secret));
      await page.waitForSelector('#strong-card', { state: 'hidden' });
      expect(await notice(page)).toMatch(/admin tools are open/);
      expect(errors).toEqual([]);
      await context.close();
    });

    test('is not set up without signing in again', async () => {
      if (!browser) return;
      const { context, page, totp } = await start();
      await page.click('#totp-start');
      await signInAgain(page, 'not the password at all');
      await page.waitForSelector('#confirm-error:not(.hidden)');
      expect(await page.textContent('#confirm-error')).toMatch(/not right/);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#confirm-dialog', { state: 'hidden' });
      await page.waitForSelector('#totp-start:enabled');
      expect(await page.isVisible('#totp-setup')).toBe(false);
      expect(totp.calls).toEqual([]);
      await context.close();
    });

    test('asks for the address to be confirmed first', async () => {
      if (!browser) return;
      const { context, page, email, localId, totp } = await start({ confirmed: false });
      await page.click('#totp-start');
      await page.waitForSelector('#totp-verify:not(.hidden)');
      await page.click('#totp-verify-send');
      expect(await notice(page)).toContain(email);
      await page.click('#totp-verify-done');
      expect(await errorText(page)).toMatch(/not confirmed yet/);
      expect(totp.calls).toEqual([]);
      await admin({ localId, emailVerified: true });
      await page.click('#totp-verify-done');
      await signInAgain(page);
      await page.waitForSelector('#totp-setup:not(.hidden)');
      await context.close();
    });

    test('says so while the project has not turned it on', async () => {
      if (!browser) return;
      const { context, page, totp } = await start();
      totp.options.on = false;
      await page.click('#totp-start');
      await signInAgain(page);
      expect(await errorText(page)).toMatch(/not turned on/);
      await context.close();
    });

    test('is removed after the password and a code; a wrong code removes nothing', async () => {
      if (!browser) return;
      const { context, page, errors, localId, totp, secret } = await start({ enrolled: true });
      await page.click('#totp-remove');
      await signInAgain(page);
      await giveCode(page, wrongCode(secret));
      await page.waitForSelector('#confirm-error:not(.hidden)');
      expect(await page.textContent('#confirm-error')).toMatch(/not right/);
      expect(totp.factorOf(localId)).toBeDefined();
      await giveCode(page, totpCode(secret));
      expect(await notice(page)).toMatch(/removed/);
      expect(totp.factorOf(localId)).toBeUndefined();
      expect(await page.isVisible('#totp-off')).toBe(true);
      expect(await page.textContent('#how-list')).not.toContain('My phone');
      expect(errors).toEqual([]);
      await context.close();
    });

    test('giving up at the code removes nothing, and it can be tried again', async () => {
      if (!browser) return;
      const { context, page, localId, totp, secret } = await start({ enrolled: true });
      await page.click('#totp-remove');
      await signInAgain(page);
      await page.waitForSelector('#confirm-code-form:not(.hidden)');
      await page.click('#confirm-cancel');
      await page.waitForSelector('#totp-remove:enabled');
      expect(totp.factorOf(localId)).toBeDefined();
      await page.click('#totp-remove');
      await signInAgain(page);
      await giveCode(page, totpCode(secret));
      expect(await notice(page)).toMatch(/removed/);
      await context.close();
    });

    test('says it is removed when Google ends the session with it', async () => {
      if (!browser) return;
      const { context, page, totp, secret } = await start({ enrolled: true });
      totp.options.endSessionOnRemove = true;
      await page.click('#totp-remove');
      await signInAgain(page);
      await giveCode(page, totpCode(secret));
      expect(await notice(page)).toMatch(/removed\. Sign in again/);
      expect(await page.isVisible('#totp-remove')).toBe(false);
      await context.close();
    });

    test('its code is asked for before a password change', async () => {
      if (!browser) return;
      const { context, page, email, secret } = await start({ enrolled: true });
      await submitChange(page, OLD, NEW);
      await page.waitForSelector('#confirm-code-form:not(.hidden)');
      expect(await page.isVisible('#confirm-first')).toBe(false);
      await page.click('#confirm-cancel');
      await page.waitForSelector('#password-btn:enabled');
      expect(await canSignIn(email, NEW)).toBe(false);
      await submitChange(page, OLD, NEW);
      await giveCode(page, totpCode(secret));
      expect(await notice(page)).toMatch(/changed/);
      expect(await canSignIn(email, NEW)).toBe(true);
      await context.close();
    });
  });

  describe('the action page', () => {
    const resetUrl = (code) =>
      `${origin}/account/action/index.html?mode=resetPassword&oobCode=${code}&apiKey=fake-api-key`;

    test('a reset link sets a password, once', async () => {
      if (!browser) return;
      const email = await makeUser();
      const code = await resetCodeFor(email);
      const { context, page, errors } = await open(resetUrl(code));
      await page.waitForSelector('#reset-card:not(.hidden)');
      expect(await page.textContent('#lead')).toContain(email);
      await page.fill('#new-password', NEW);
      await page.fill('#confirm-password', NEW);
      await page.click('#reset-btn');
      await page.waitForSelector('#notice:not(.hidden)');
      expect(await page.textContent('#title')).toBe('Your password is set');
      expect(await canSignIn(email, NEW)).toBe(true);
      expect(await canSignIn(email, OLD)).toBe(false);

      const again = await open(resetUrl(code));
      await again.page.waitForFunction(
        () => document.getElementById('title').textContent === 'This link has run out'
      );
      expect(await again.page.isVisible('#reset-card')).toBe(false);
      expect(errors).toEqual([]);
      await context.close();
      await again.context.close();
    });

    test('holds a reset to the same rules: 11 characters and a breached password are refused', async () => {
      if (!browser) return;
      const email = await makeUser();
      const code = await resetCodeFor(email);
      const { context, page } = await open(resetUrl(code));
      await page.waitForSelector('#reset-card:not(.hidden)');
      for (const [bad, message] of [
        ['a'.repeat(11), /at least 12/],
        [LEAKED, /data breach/],
      ]) {
        await page.fill('#new-password', bad);
        await page.fill('#confirm-password', bad);
        await page.click('#reset-btn');
        await page.waitForSelector('#error:not(.hidden)');
        expect(await page.textContent('#error')).toMatch(message);
        await page.evaluate(() => document.getElementById('error').classList.add('hidden'));
      }
      expect(await canSignIn(email, OLD)).toBe(true);
      await context.close();
    });

    test('a link that is not one of ours says so', async () => {
      if (!browser) return;
      const { context, page } = await open(
        `${origin}/account/action/index.html?mode=resetPassword&oobCode=nonsense`
      );
      await page.waitForFunction(
        () => document.getElementById('title').textContent === 'This link has run out'
      );
      await context.close();
    });
  });
});

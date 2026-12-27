// The authenticator app on the Account page (S-403): set one up from a QR code
// and a first code, and remove it. Both ask who you are first. Signing in with
// it is in /js/sign-in.js.

import {
  multiFactor,
  sendEmailVerification,
  TotpMultiFactorGenerator,
} from '/vendor/firebase/firebase-auth.js';
import { qrcode } from '/vendor/qrcode-generator/qrcode.js';
import { confirmIdentity } from './confirm.js';

const $ = (id) => document.getElementById(id);

const ISSUER = 'Olympus';
const DEFAULT_NAME = 'Authenticator app';
const PANELS = ['totp-off', 'totp-verify', 'totp-setup', 'totp-on'];

function failure(error) {
  const { DEFAULT_MESSAGES } = window.OlympusSignIn;
  switch (error && error.code) {
    case 'auth/invalid-verification-code':
      return DEFAULT_MESSAGES.codeWrong;
    case 'auth/totp-challenge-timeout':
    case 'auth/invalid-verification-id':
    case 'auth/code-expired':
      return 'That took too long, so this code is no longer good. Set it up again.';
    case 'auth/operation-not-allowed':
      return 'Authenticator apps are not turned on for Olympus yet.';
    case 'auth/unverified-email':
      return 'Confirm your email address first.';
    case 'auth/too-many-requests':
      return DEFAULT_MESSAGES.tooMany;
    case 'auth/network-request-failed':
      return DEFAULT_MESSAGES.network;
    default:
      return 'That did not work. Try again.';
  }
}

export const authenticatorOf = (user) =>
  multiFactor(user).enrolledFactors.find((f) => f.factorId === TotpMultiFactorGenerator.FACTOR_ID);

// A QR code as an SVG: black on white with the quiet margin of 4 a scanner needs.
function drawQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  const make = (tag, attributes) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    return el;
  };
  const size = n + 8;
  const svg = make('svg', {
    viewBox: `0 0 ${size} ${size}`,
    role: 'img',
    'aria-label': 'QR code for your authenticator app',
    'shape-rendering': 'crispEdges',
  });
  svg.append(make('rect', { width: size, height: size, fill: '#fff' }), make('path', { d }));
  return svg;
}

// `me()` is who is signed in now; `show(box, text)` is the page's message;
// `changed()` is called when a factor is added or removed; `signedOut(text)`
// when removing one ended the session.
export function attachAuthenticator(me, { show, changed, signedOut }) {
  let secret = null;

  function panel(id) {
    for (const p of PANELS) $(p).classList.toggle('hidden', p !== id);
  }

  function render() {
    secret = null;
    $('totp-qr').textContent = '';
    $('totp-key').textContent = '';
    $('totp-link').removeAttribute('href');
    $('totp-form').reset();
    const factor = authenticatorOf(me());
    if (factor) {
      $('totp-name-shown').textContent = factor.displayName || DEFAULT_NAME;
      const since = new Date(factor.enrollmentTime);
      $('totp-since').textContent = isNaN(since) ? '' : `, added ${since.toLocaleDateString()}`;
    }
    panel(factor ? 'totp-on' : 'totp-off');
  }

  // One step at a time, with its button held and its failure told.
  function onStep(target, type, work) {
    target.addEventListener(type, async (event) => {
      event.preventDefault();
      const button = event.submitter || event.currentTarget;
      show(null);
      button.disabled = true;
      try {
        await work();
      } catch (error) {
        console.error('Authenticator:', error);
        show('error', failure(error));
      } finally {
        button.disabled = false;
      }
    });
  }

  async function begin() {
    const user = me();
    // Firebase adds a second step only to an account whose address is confirmed.
    if (!user.emailVerified) {
      panel('totp-verify');
      return;
    }
    if (!(await confirmIdentity(user, 'Before adding an authenticator app, sign in again.')))
      return;
    secret = await TotpMultiFactorGenerator.generateSecret(await multiFactor(user).getSession());
    // The SDK puts the account in the address as it is; a "+" or "&" would break it.
    const uri = secret.generateQrCodeUrl(encodeURIComponent(user.email || user.uid), ISSUER);
    $('totp-qr').replaceChildren(drawQr(uri));
    $('totp-key').textContent = secret.secretKey.replace(/(.{4})(?=.)/g, '$1 ');
    $('totp-link').href = uri;
    panel('totp-setup');
    $('totp-code').focus();
  }

  onStep($('totp-start'), 'click', begin);

  onStep($('totp-verify-send'), 'click', async () => {
    const user = me();
    await sendEmailVerification(user);
    show('notice', `A link is on its way to ${user.email}. Follow it, then come back here.`);
  });

  onStep($('totp-verify-done'), 'click', async () => {
    const user = me();
    await user.reload();
    if (!user.emailVerified) {
      show('error', 'Your address is not confirmed yet. Follow the link in the email first.');
      return;
    }
    // The token still says "not confirmed" until it is renewed.
    await user.getIdToken(true);
    render();
    await begin();
  });

  onStep($('totp-form'), 'submit', async () => {
    const code = window.OlympusSignIn.readCode($('totp-code').value);
    if (!code) {
      show('error', window.OlympusSignIn.DEFAULT_MESSAGES.codeFormat);
      return;
    }
    await multiFactor(me()).enroll(
      TotpMultiFactorGenerator.assertionForEnrollment(secret, code),
      $('totp-name').value.trim() || DEFAULT_NAME
    );
    render();
    changed();
    show(
      'notice',
      'Your authenticator app is set up. Olympus will ask for a code when you sign in.'
    );
  });

  $('totp-cancel').addEventListener('click', () => {
    show(null);
    render();
  });

  onStep($('totp-remove'), 'click', async () => {
    const user = me();
    if (!(await confirmIdentity(user, 'Before removing your authenticator app, sign in again.')))
      return;
    try {
      await multiFactor(user).unenroll(authenticatorOf(user));
    } catch (error) {
      // Google may end the session as it removes the factor: it is removed all the same.
      if (!error || error.code !== 'auth/user-token-expired') throw error;
      signedOut('Your authenticator app is removed. Sign in again to go on.');
      return;
    }
    render();
    changed();
    show('notice', 'Your authenticator app is removed. Olympus will no longer ask for a code.');
  });

  render();
}

// The one sign-in for Olympus (S-401): the Grand Hall's gate and the MCP
// consent page both bind their forms to this module. It runs on the modular
// Firebase SDK, vendored in /vendor/firebase/ (what TOTP and passkeys need:
// the compat SDK has neither). The apps keep the compat SDK; both read the
// same persisted sign-in, so a page that signs in here reloads, and the compat
// SDK starts signed in.
//
//   <script type="module" src="/js/sign-in.js"></script>
//   const { ready, attach } = window.OlympusSignIn;
//
// `attach` takes a page's own markup and makes it work; each page keeps its
// look and its words (`messages`). An account with an authenticator app is
// asked for its 6-digit code (S-403) in the page's `secondStep` markup.
// Passkeys (S-404) fill `OlympusSignIn.hooks`.

import { initializeApp, getApps } from '/vendor/firebase/firebase-app.js';
import {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  getMultiFactorResolver,
  TotpMultiFactorGenerator,
  onAuthStateChanged,
  signOut,
} from '/vendor/firebase/firebase-auth.js';

// What a page says, unless it brings its own words.
const DEFAULT_MESSAGES = {
  missing: 'Enter your email address and password.',
  missingEmail: 'Enter your email address first.',
  // Wrong password, no such account and a bad address all read the same, so
  // the form never says which addresses have an account.
  badCredentials: 'That email address and password do not match.',
  invalidEmail: 'That does not look like an email address.',
  disabled: 'This account has been disabled.',
  tooMany: 'Too many attempts. Wait a little before trying again.',
  network: 'Could not reach the sign-in service. Check your connection.',
  popupBlocked: 'The browser blocked the Google window. Allow pop-ups and try again.',
  differentCredential: 'This email address signs in another way. Use the method you used before.',
  // The password policy (S-402) refuses a short password at sign-in: the way
  // forward is a new one.
  passwordUpgrade:
    'Olympus now asks for at least 12 characters, and this password is shorter. Use "Forgot your password?" to choose a new one.',
  secondStepUnavailable: 'This account needs a second step that this page cannot do.',
  codeFormat: 'Enter the 6 digits your authenticator app shows.',
  codeWrong: 'That code is not right. Codes change every 30 seconds: try the one showing now.',
  codeExpired: 'That took too long. Sign in again.',
  unknown: 'Sign-in failed. Try again.',
  // The same reply whether or not the address has an account.
  resetSent: 'If that address has an account, a reset link is on its way.',
};

// A firebase error code → a key of the messages above.
const CODE_KEYS = {
  'auth/wrong-password': 'badCredentials',
  'auth/invalid-credential': 'badCredentials',
  'auth/invalid-login-credentials': 'badCredentials',
  'auth/user-not-found': 'badCredentials',
  'auth/invalid-email': 'invalidEmail',
  'auth/missing-email': 'missingEmail',
  'auth/user-disabled': 'disabled',
  'auth/too-many-requests': 'tooMany',
  'auth/network-request-failed': 'network',
  'auth/popup-blocked': 'popupBlocked',
  'auth/account-exists-with-different-credential': 'differentCredential',
  'auth/password-does-not-meet-requirements': 'passwordUpgrade',
  'auth/multi-factor-auth-required': 'secondStepUnavailable',
  'auth/invalid-verification-code': 'codeWrong',
  'auth/totp-challenge-timeout': 'codeExpired',
  'auth/invalid-multi-factor-session': 'codeExpired',
};

const CANCELLED = 'olympus/second-step-cancelled';

// Closing the Google window, or going back from the code, is not an error to show.
const QUIET_CODES = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', CANCELLED];

function messageKey(code) {
  return CODE_KEYS[code] || 'unknown';
}

const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);

// Where the Auth emulator is, if one is wanted: on this machine only, from the
// Hosting emulator's init.js (the compat pages load it) or `?authEmulator=host:port`.
function emulatorHost() {
  if (!isLocal) return null;
  const query = new URLSearchParams(window.location.search).get('authEmulator');
  if (query) return query;
  const found = window.firebaseEmulators && window.firebaseEmulators.auth;
  return found ? `${found.host}:${found.port}` : null;
}

let authPromise = null;

function getOlympusAuth() {
  if (authPromise) return authPromise;
  authPromise = (async () => {
    const res = await fetch('/__/firebase/init.json');
    if (!res.ok) throw new Error('Firebase config unavailable: ' + res.status);
    const config = await res.json();
    const app = getApps().length ? getApps()[0] : initializeApp(config);
    const auth = getAuth(app);
    const host = emulatorHost();
    if (host) connectAuthEmulator(auth, 'http://' + host, { disableWarnings: true });
    return auth;
  })();
  return authPromise;
}

// S-404 sets `passkey(auth)`, a whole sign-in on its own.
const hooks = { passkey: null };

// Whether Firebase accepted the password or Google and wants a second step.
const needsSecondStep = (error) => !!error && error.code === 'auth/multi-factor-auth-required';

// Finish a sign-in (or a signing in again) that asked for a second step.
// `askCode({ wrong })` resolves with 6 digits, or null to give up; it is asked
// again after a wrong code. Returns the signed-in credential.
async function finishSecondStep(error, auth, askCode) {
  const resolver = getMultiFactorResolver(auth, error);
  const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!hint) throw error;
  let wrong = false;
  for (;;) {
    const code = await askCode({ wrong });
    if (code === null) throw Object.assign(new Error('Cancelled'), { code: CANCELLED });
    try {
      return await resolver.resolveSignIn(
        TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code)
      );
    } catch (err) {
      if (!err || err.code !== 'auth/invalid-verification-code') throw err;
      wrong = true;
    }
  }
}

// The digits of a code as typed or pasted ("123 456"), or null if it isn't one.
function readCode(text) {
  const digits = String(text).replace(/\s/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

// Ask for a code once, in a page's own markup:
//   { form, input, cancelButton, show(on) }
// `say(key)` tells a message by its key; `clear()` takes it away.
function askInForm(step, { say, clear }) {
  return ({ wrong }) =>
    new Promise((resolve) => {
      const listeners = new AbortController();
      const submit = step.form.querySelector('[type="submit"]');
      const finish = (code) => {
        listeners.abort();
        submit.disabled = true;
        resolve(code);
      };
      submit.disabled = false;
      step.input.value = '';
      step.show(true);
      step.input.focus();
      if (wrong) say('codeWrong');
      step.form.addEventListener(
        'submit',
        (event) => {
          event.preventDefault();
          clear();
          const code = readCode(step.input.value);
          if (code) finish(code);
          else say('codeFormat');
        },
        { signal: listeners.signal }
      );
      step.cancelButton.addEventListener(
        'click',
        () => {
          clear();
          finish(null);
        },
        { signal: listeners.signal }
      );
    });
}

// Make a page's own markup the sign-in.
//
//   form, emailInput, passwordInput   the password form (submit = sign in)
//   googleButton, forgotButton        optional buttons
//   secondStep                        optional: { form, input, cancelButton, show(on) }, the
//                                     form for an authenticator app's code; `show` swaps it
//                                     with the password form
//   ui                                { error(text), notice(text), clear(), busy(on, method) }
//   messages                          this page's words, over the defaults
//   onSignedIn({ method })            called once signed in
//   onError({ method, code })         called on a failure, for logging
function attach(options) {
  const { form, emailInput, passwordInput, googleButton, forgotButton, secondStep, ui } = options;
  const words = Object.assign({}, DEFAULT_MESSAGES, options.messages);
  const signedIn = options.onSignedIn || (() => {});
  const failed = options.onError || (() => {});

  const say = (key) => words[key] || words.unknown;

  function fail(method, error) {
    const code = (error && error.code) || 'unknown';
    failed({ method, code });
    if (QUIET_CODES.includes(code)) return;
    ui.error(say(messageKey(code)));
  }

  const askCode =
    secondStep && askInForm(secondStep, { say: (key) => ui.error(say(key)), clear: ui.clear });

  // Run one way of signing in, with the page busy and its errors told.
  async function run(method, signIn) {
    ui.clear();
    ui.busy(true, method);
    try {
      const auth = await getOlympusAuth();
      try {
        await signIn(auth);
      } catch (error) {
        if (!needsSecondStep(error) || !secondStep) throw error;
        await finishSecondStep(error, auth, askCode);
      }
      signedIn({ method });
    } catch (error) {
      if (secondStep) secondStep.show(false);
      fail(method, error);
      ui.busy(false, method);
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const email = emailInput.value.trim();
    // Not trimmed: leading and trailing spaces may be part of the password.
    const password = passwordInput.value;
    if (!email || !password) {
      ui.clear();
      ui.error(say('missing'));
      return;
    }
    run('email', (auth) => signInWithEmailAndPassword(auth, email, password));
  });

  if (googleButton) {
    googleButton.addEventListener('click', () => {
      run('google', (auth) => signInWithPopup(auth, new GoogleAuthProvider()));
    });
  }

  if (forgotButton) {
    forgotButton.addEventListener('click', async () => {
      ui.clear();
      const email = emailInput.value.trim();
      if (!email) {
        ui.error(say('missingEmail'));
        return;
      }
      try {
        const auth = await getOlympusAuth();
        await sendPasswordResetEmail(auth, email);
      } catch (error) {
        const code = (error && error.code) || '';
        // No account for the address is told the same as success.
        if (code !== 'auth/user-not-found') {
          failed({ method: 'reset', code: code || 'unknown' });
          ui.error(say(messageKey(code)));
          return;
        }
      }
      ui.notice(say('resetSent'));
    });
  }
}

const ready = getOlympusAuth();
// A page that never signs in here should not see an unhandled rejection.
ready.catch((error) => console.error('Sign-in unavailable:', error));

window.OlympusSignIn = {
  ready,
  attach,
  hooks,
  messageKey,
  needsSecondStep,
  finishSecondStep,
  askInForm,
  readCode,
  CANCELLED,
  DEFAULT_MESSAGES,
  // Who is signed in now (null when no one), once the persisted state is read.
  async currentUser() {
    const auth = await ready;
    await auth.authStateReady();
    return auth.currentUser;
  },
  async onAuthStateChanged(callback) {
    return onAuthStateChanged(await ready, callback);
  },
  async getIdToken(forceRefresh) {
    const auth = await ready;
    await auth.authStateReady();
    return auth.currentUser ? auth.currentUser.getIdToken(!!forceRefresh) : null;
  },
  async signOut() {
    return signOut(await ready);
  },
};

window.dispatchEvent(new Event('olympus-sign-in-ready'));

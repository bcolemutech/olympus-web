// "Confirm it's you" on the Account page (S-403): sign in again, in a dialog,
// before a change someone at an unlocked computer must not make. It asks for
// the password or Google, and for the authenticator's code when the account
// has one; or, where the page allows it, for a passkey (S-404).

import {
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
} from '/vendor/firebase/firebase-auth.js';
import { signInWithPasskey, stopAsking } from '/js/passkeys.js';

const $ = (id) => document.getElementById(id);

const QUIET_CODES = [
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'passkey/cancelled',
];

function words(error) {
  switch (error && error.code) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'That password is not right.';
    case 'auth/user-mismatch':
      return 'That is a different Google account. Choose the one you signed in with.';
    default: {
      const { DEFAULT_MESSAGES, messageKey } = window.OlympusSignIn;
      return DEFAULT_MESSAGES[messageKey(error && error.code)];
    }
  }
}

function say(text) {
  $('confirm-error').textContent = text || '';
  $('confirm-error').classList.toggle('hidden', !text);
}

const askCode = (wrong) =>
  window.OlympusSignIn.askInForm(
    {
      form: $('confirm-code-form'),
      input: $('confirm-code'),
      cancelButton: $('confirm-cancel'),
      show(on) {
        $('confirm-code-form').classList.toggle('hidden', !on);
        $('confirm-first').classList.toggle('hidden', on);
      },
    },
    { say: (key) => say(window.OlympusSignIn.DEFAULT_MESSAGES[key]), clear: () => say('') }
  )(wrong);

// Open the dialog and run `steps(finish)`; resolves with what `finish` is
// given, or false when the dialog is closed first.
function inDialog(why, steps) {
  const dialog = $('confirm-dialog');
  return new Promise((resolve) => {
    const listeners = new AbortController();
    let result = false;
    const finish = (value) => {
      result = value;
      dialog.close();
    };
    dialog.addEventListener(
      'close',
      () => {
        listeners.abort();
        stopAsking();
        $('confirm-form').reset();
        $('confirm-code-form').reset();
        resolve(result);
      },
      { signal: listeners.signal }
    );
    say('');
    $('confirm-why').textContent = why;
    $('confirm-code-form').classList.add('hidden');
    $('confirm-first').classList.remove('hidden');
    dialog.showModal();
    $('confirm-cancel').addEventListener('click', () => dialog.close(), {
      signal: listeners.signal,
    });
    dialog.addEventListener('cancel', () => $('confirm-cancel').click(), {
      signal: listeners.signal,
    });
    steps(finish, listeners.signal);
  });
}

// Whether the account has a password. Firebase's own list can't say: an account
// that has used a sign-in link is on it as `password` without one. The Account
// page tells what the server says, when it knows (S-405).
let known = null;
export const setHasPassword = (value) => {
  known = value;
};
export const hasProvider = (user, id) => user.providerData.some((p) => p.providerId === id);
export const hasPassword = (user) => known ?? hasProvider(user, 'password');

const NO_WAY =
  'This needs your password or Google, and your account has neither. Add a password first.';

// Sign in again. Resolves true once it is them, false if they give up.
//
// `passkey` offers a passkey too. It is not for the authenticator app: Firebase
// adds a second step only to a session that began with a password or Google.
// `passkeyOnly` offers nothing else: for taking the password away, which first
// has to show that a passkey works. `noWay` is said to someone who has none of
// the ways this asks for.
export function confirmIdentity(
  user,
  why,
  { passkeyOnly = false, passkey = passkeyOnly, noWay = NO_WAY } = {}
) {
  const password = !passkeyOnly && hasPassword(user);
  const google = !passkeyOnly && hasProvider(user, 'google.com');
  return inDialog(why, (finish, signal) => {
    const { OlympusSignIn } = window;
    $('confirm-form').classList.toggle('hidden', !password);
    $('confirm-google').classList.toggle('hidden', !google);
    $('confirm-passkey').classList.toggle('hidden', !passkey);
    if (!password && !google && !passkey) say(noWay);

    async function attempt(signInAgain) {
      const buttons = [$('confirm-btn'), $('confirm-google'), $('confirm-passkey')];
      say('');
      for (const b of buttons) b.disabled = true;
      try {
        try {
          await signInAgain();
        } catch (error) {
          if (!OlympusSignIn.needsSecondStep(error)) throw error;
          await OlympusSignIn.finishSecondStep(error, await OlympusSignIn.ready, askCode);
        }
        if (!signal.aborted) finish(true);
      } catch (error) {
        if (signal.aborted) return;
        $('confirm-code-form').classList.add('hidden');
        $('confirm-first').classList.remove('hidden');
        if (!QUIET_CODES.includes(error && error.code)) say(words(error));
      } finally {
        for (const b of buttons) b.disabled = false;
      }
    }

    $('confirm-form').addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const password = $('confirm-password-again').value;
        if (!password) {
          say('Enter your password.');
          return;
        }
        attempt(() =>
          reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password))
        );
      },
      { signal }
    );
    $('confirm-google').addEventListener(
      'click',
      () => attempt(() => reauthenticateWithPopup(user, new GoogleAuthProvider())),
      { signal }
    );
    // The server takes only a passkey of the account signed in.
    $('confirm-passkey').addEventListener(
      'click',
      () => attempt(async () => signInWithPasskey(await OlympusSignIn.ready)),
      { signal }
    );
  });
}

// Only the code, for a page that has just checked the password itself: `error`
// is what Firebase answered. Resolves true, or false if they give up; other
// failures are thrown.
export async function confirmCode(error, why) {
  const { OlympusSignIn } = window;
  let failure = null;
  const done = await inDialog(why, async (finish, signal) => {
    try {
      await OlympusSignIn.finishSecondStep(error, await OlympusSignIn.ready, askCode);
      if (!signal.aborted) finish(true);
    } catch (err) {
      if (signal.aborted) return;
      failure = err;
      finish(false);
    }
  });
  if (failure && failure.code !== OlympusSignIn.CANCELLED) throw failure;
  return done;
}

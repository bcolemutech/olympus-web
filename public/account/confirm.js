// "Confirm it's you" on the Account page (S-403): sign in again, in a dialog,
// before a change someone at an unlocked computer must not make. It asks for
// the password or Google, and for the authenticator's code when the account
// has one.

import {
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
} from '/vendor/firebase/firebase-auth.js';

const $ = (id) => document.getElementById(id);

const QUIET_CODES = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request'];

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

// Sign in again. Resolves true once it is them, false if they give up.
export function confirmIdentity(user, why) {
  const has = (id) => user.providerData.some((p) => p.providerId === id);
  return inDialog(why, (finish, signal) => {
    const { OlympusSignIn } = window;
    $('confirm-form').classList.toggle('hidden', !has('password'));
    $('confirm-google').classList.toggle('hidden', !has('google.com'));

    async function attempt(signInAgain) {
      const buttons = [$('confirm-btn'), $('confirm-google')];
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

// The Account page (S-402): who you are, how you sign in, and a new password.
// The authenticator app (S-403) is in ./authenticator.js, passkeys (S-404) in
// ./passkeys.js, doing without a password (S-405) in ./password-card.js.
// It signs in through the shared module (/js/sign-in.js), on the vendored
// modular SDK, and checks a new password with /js/password.js.

import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from '/vendor/firebase/firebase-auth.js';
import { attachAuthenticator, authenticatorOf } from './authenticator.js';
import { attachPasskeys } from './passkeys.js';
import { attachPasswordCards } from './password-card.js';
import { confirmCode, hasPassword, setHasPassword } from './confirm.js';

const $ = (id) => document.getElementById(id);

const PASSWORD = ['Email and password', 'Your email address and a password'];
const PROVIDERS = {
  'google.com': ['Google', 'Your Google account'],
};

function show(box, text) {
  $('error').classList.add('hidden');
  $('notice').classList.add('hidden');
  if (!box) return;
  $(box).textContent = text;
  $(box).classList.remove('hidden');
  // The message is under the last card, which may be off the screen.
  $(box).scrollIntoView({ block: 'nearest' });
}

// What went wrong, in words for the person at the form.
function failure(error) {
  switch (error && error.code) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Your current password is not right.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a little before trying again.';
    case 'auth/network-request-failed':
      return 'Could not reach the sign-in service. Check your connection.';
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      return window.OlympusPassword.WORDS.short;
    case 'auth/requires-recent-login':
      return 'For your safety, enter your current password again.';
    default:
      return 'The password could not be changed. Try again.';
  }
}

function listHowYouSignIn(user, passkeys) {
  const items = [];
  if (hasPassword(user)) items.push(PASSWORD);
  for (const info of user.providerData) {
    if (info.providerId === 'password') continue;
    const [name, about] = PROVIDERS[info.providerId] || [info.providerId, ''];
    items.push([name, about]);
  }
  if (passkeys.length) items.push(['Passkeys', passkeys.join(', ')]);
  const factor = authenticatorOf(user);
  if (factor)
    items.push([factor.displayName || 'Authenticator app', 'A code, as a second step every time']);
  const list = $('how-list');
  list.textContent = '';
  for (const [name, about] of items) {
    const li = document.createElement('li');
    li.textContent = name;
    if (about) {
      const sub = document.createElement('span');
      sub.className = 'acct-sub';
      sub.textContent = about;
      li.appendChild(sub);
    }
    list.appendChild(li);
  }
}

async function main() {
  const { OlympusSignIn, OlympusPassword } = window;
  const user = await OlympusSignIn.currentUser();
  if (!user) {
    window.location.href = '/';
    return;
  }
  // Confirming with a passkey starts a new session, with a new user object: ask
  // for the one of now rather than keep this one.
  const auth = await OlympusSignIn.ready;
  const me = () => auth.currentUser;
  let passkeys = [];

  $('acct-email').textContent = user.email || user.uid;

  function signedOut(text) {
    show('notice', text);
    for (const card of document.querySelectorAll('.acct-card')) card.classList.add('hidden');
    $('signout-btn').textContent = 'Sign in';
  }
  const renderPasswordCards = attachPasswordCards(me, {
    show,
    changed(has) {
      setHasPassword(has);
      render();
    },
    signedOut,
  });
  function render() {
    listHowYouSignIn(me(), passkeys);
    renderPasswordCards(passkeys.length);
  }
  render();
  attachPasskeys(me, {
    show,
    changed(names, has) {
      passkeys = names;
      setHasPassword(has);
      render();
    },
  });
  attachAuthenticator(me, { show, changed: render, signedOut });
  $('account').classList.remove('hidden');

  OlympusPassword.attachMeter($('new-password'), $('new-meter'), $('new-meter-label'));

  $('signout-btn').addEventListener('click', async () => {
    await OlympusSignIn.signOut();
    window.location.href = '/';
  });

  $('password-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    show(null);
    const current = $('current-password').value;
    const next = $('new-password').value;
    const again = $('confirm-password').value;
    if (!current) {
      show('error', 'Enter your current password.');
      return;
    }
    if (next !== again) {
      show('error', 'The two new passwords are not the same.');
      return;
    }
    if (next === current) {
      show('error', 'Choose a password different from the current one.');
      return;
    }
    $('password-btn').disabled = true;
    try {
      const verdict = await OlympusPassword.validate(next);
      if (!verdict.ok) {
        show('error', verdict.message);
        return;
      }
      // Signing in again proves it is you at the keyboard, and it is what
      // Firebase asks for before it changes a password.
      const user = me();
      try {
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current));
      } catch (error) {
        if (!OlympusSignIn.needsSecondStep(error)) throw error;
        if (!(await confirmCode(error, 'Your authenticator app’s code, to change your password.')))
          return;
      }
      await updatePassword(user, next);
      $('password-form').reset();
      $('new-meter').setAttribute('data-score', '0');
      $('new-meter').style.setProperty('--fill', '0%');
      $('new-meter-label').textContent = '';
      show(
        'notice',
        verdict.checked
          ? 'Your password is changed.'
          : 'Your password is changed. The list of leaked passwords could not be reached, so it was not checked against it.'
      );
    } catch (error) {
      show('error', failure(error));
    } finally {
      $('password-btn').disabled = false;
    }
  });
}

main().catch((error) => {
  console.error('Account page failed:', error);
  show('error', 'The account page could not load. Try again.');
  $('account').classList.remove('hidden');
});

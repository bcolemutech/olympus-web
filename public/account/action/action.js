// Our own page for the links in Firebase's emails: an invitation, which sets up
// a passkey or a password (S-405), and a forgotten password (S-402), with the
// same length and breach checks as the Account page.
//
// An invitation's link reaches this page through Firebase's own, which passes a
// sign-in link on to the address it was sent with (functions/identity.js). The
// other links open Firebase's page: Google has locked this project's email
// templates (docs/reference/security-owner-steps.md).

import {
  verifyPasswordResetCode,
  confirmPasswordReset,
  applyActionCode,
  signInWithEmailLink,
  updatePassword,
} from '/vendor/firebase/firebase-auth.js';
import { passkeysHere, addPasskey, listPasskeys } from '/js/passkeys.js';

const $ = (id) => document.getElementById(id);
const CARDS = ['invited-card', 'choose-card', 'reset-card'];

function say(box, text) {
  $('error').classList.add('hidden');
  $('notice').classList.add('hidden');
  if (!box) return;
  $(box).textContent = text;
  $(box).classList.remove('hidden');
}

// The page as one step: its title, a line under it, and one card or none.
function step(title, lead, card) {
  say(null);
  $('title').textContent = title;
  $('lead').textContent = lead;
  for (const id of CARDS) $(id).classList.toggle('hidden', id !== card);
}

function finished(title, lead, notice) {
  step(title, lead);
  if (notice) say('notice', notice);
  $('enter-link').classList.remove('hidden');
}

const link = window.location.href;
const params = new URLSearchParams(window.location.search);
const mode = params.get('mode');
const code = params.get('oobCode');

// An expired or used link: say so, and where to get a new one.
const deadLink = () =>
  finished(
    'This link has run out',
    'Links in these emails work once, for a short while. Go to the Grand Hall and choose "Forgot your password?" for a new one.'
  );

const ranOut = (error) => /expired|invalid-action-code/.test((error && error.code) || '');

// Ask for a new password, held to the policy and the breach list, and hand it
// to `set`.
function askPassword(title, lead, set, done) {
  step(title, lead, 'reset-card');
  window.OlympusPassword.attachMeter($('new-password'), $('new-meter'), $('new-meter-label'));

  $('reset-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const next = $('new-password').value;
    if (next !== $('confirm-password').value) {
      say('error', 'The two passwords are not the same.');
      return;
    }
    $('reset-btn').disabled = true;
    try {
      const verdict = await window.OlympusPassword.validate(next);
      if (!verdict.ok) {
        say('error', verdict.message);
        return;
      }
      await set(next);
      finished('Your password is set', '', done);
    } catch (error) {
      if (ranOut(error) || (error && error.code === 'auth/requires-recent-login')) deadLink();
      else if (error && /weak-password|does-not-meet/.test(error.code || ''))
        say('error', window.OlympusPassword.WORDS.short);
      else say('error', 'The password could not be set. Try again.');
    } finally {
      $('reset-btn').disabled = false;
    }
  });
}

async function resetPassword(auth) {
  let email;
  try {
    email = await verifyPasswordResetCode(auth, code);
  } catch {
    deadLink();
    return;
  }
  askPassword(
    'Choose a password',
    'For ' + email,
    (next) => confirmPasswordReset(auth, code, next),
    'You can sign in with it now.'
  );
}

async function verifyEmail(auth) {
  try {
    await applyActionCode(auth, code);
    finished('Email address confirmed', 'Thank you.');
  } catch {
    deadLink();
  }
}

// ── An invitation (S-405) ────────────────────────────────

function invitedFailure(error) {
  const { DEFAULT_MESSAGES, messageKey, needsSecondStep } = window.OlympusSignIn;
  if (needsSecondStep(error))
    return 'This account is set up already. Sign in at the Grand Hall instead.';
  if (error && error.code === 'auth/invalid-email')
    return 'This invitation was sent to a different address. Enter the one the email came to.';
  if (error && error.code === 'auth/operation-not-allowed')
    return 'Invitation links are not turned on for Olympus yet. Ask whoever invited you.';
  return DEFAULT_MESSAGES[messageKey(error && error.code)];
}

// The link signs in only together with the address it was sent to. Asked for,
// never read from the link: a link someone else passes on must not sign you in
// as them without a word.
function acceptInvitation(auth) {
  step(
    'Welcome to Olympus',
    'To begin, enter the address your invitation came to.',
    'invited-card'
  );
  $('invited-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = $('invited-email').value.trim();
    if (!email) {
      say('error', 'Enter your email address.');
      return;
    }
    say(null);
    $('invited-btn').disabled = true;
    try {
      await signInWithEmailLink(auth, email, link);
      // Used up: a reload must not offer it again.
      window.history.replaceState(null, '', window.location.pathname);
      chooseHow(auth);
    } catch (error) {
      if (ranOut(error)) deadLink();
      else say('error', invitedFailure(error));
    } finally {
      $('invited-btn').disabled = false;
    }
  });
}

function passkeyFailure(error) {
  switch (error && error.code) {
    case 'passkey/exists':
      return 'This device already has a passkey for your account.';
    case 'passkey/notKept':
    case 'passkey/full':
      return error.message;
    default:
      return 'The passkey could not be set up. Try again, or set a password.';
  }
}

function chooseHow(auth) {
  const { email } = auth.currentUser;
  const password = () =>
    askPassword(
      'Choose a password',
      'For ' + email,
      (next) => updatePassword(auth.currentUser, next),
      'You are signed in. Next time, use your email address and this password.'
    );
  if (!passkeysHere()) {
    password();
    return;
  }
  step('How would you like to sign in?', 'For ' + email, 'choose-card');
  $('choose-password').addEventListener('click', password);
  $('choose-passkey').addEventListener('click', async () => {
    const buttons = [$('choose-passkey'), $('choose-password')];
    say(null);
    for (const b of buttons) b.disabled = true;
    try {
      const { passkeys } = await listPasskeys(auth);
      await addPasskey(
        auth,
        passkeys.map((p) => p.name)
      );
      finished(
        'Your passkey is set up',
        '',
        'You are signed in. Next time, choose “Use a passkey”.'
      );
    } catch (error) {
      if (error.code === 'passkey/cancelled') return;
      console.error('Invitation:', error);
      if (error.code === 'passkey/recent') deadLink();
      else say('error', passkeyFailure(error));
    } finally {
      for (const b of buttons) b.disabled = false;
    }
  });
}

async function main() {
  const auth = await window.OlympusSignIn.ready;
  if (!code) finished('Nothing to do here', 'This page opens from the links in Olympus emails.');
  else if (mode === 'resetPassword') await resetPassword(auth);
  else if (mode === 'verifyEmail') await verifyEmail(auth);
  else if (mode === 'signIn') acceptInvitation(auth);
  else finished('Nothing to do here', 'This page does not handle that kind of link.');
}

main().catch((error) => {
  console.error('Action page failed:', error);
  say('error', 'This page could not load. Try the link again.');
});

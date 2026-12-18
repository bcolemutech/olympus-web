// Our own page for the links in Firebase's emails (S-402): setting a first
// password for an invitation and resetting a forgotten one, with the same
// length and breach checks as the Account page. The email template's action
// address points here (owner step in docs/reference/security-owner-steps.md).

import {
  verifyPasswordResetCode,
  confirmPasswordReset,
  applyActionCode,
} from '/vendor/firebase/firebase-auth.js';

const $ = (id) => document.getElementById(id);

function say(box, text) {
  $('error').classList.add('hidden');
  $('notice').classList.add('hidden');
  $(box).textContent = text;
  $(box).classList.remove('hidden');
}

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode');
const code = params.get('oobCode');

// An expired or used link: say so, and where to get a new one.
function deadLink() {
  $('title').textContent = 'This link has run out';
  $('lead').textContent =
    'Links in these emails work once, for a short while. Go to the Grand Hall and choose "Forgot your password?" for a new one.';
  $('reset-card').classList.add('hidden');
  $('enter-link').classList.remove('hidden');
}

async function resetPassword(auth) {
  let email;
  try {
    email = await verifyPasswordResetCode(auth, code);
  } catch {
    deadLink();
    return;
  }
  $('title').textContent = 'Choose a password';
  $('lead').textContent = 'For ' + email;
  $('reset-card').classList.remove('hidden');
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
      await confirmPasswordReset(auth, code, next);
      $('reset-card').classList.add('hidden');
      $('title').textContent = 'Your password is set';
      $('lead').textContent = '';
      say('notice', 'You can sign in with it now.');
      $('enter-link').classList.remove('hidden');
    } catch (error) {
      if (error && /expired|invalid-action-code/.test(error.code || '')) deadLink();
      else if (error && /weak-password|does-not-meet/.test(error.code || ''))
        say('error', window.OlympusPassword.WORDS.short);
      else say('error', 'The password could not be set. Try again.');
    } finally {
      $('reset-btn').disabled = false;
    }
  });
}

async function verifyEmail(auth) {
  try {
    await applyActionCode(auth, code);
    $('title').textContent = 'Email address confirmed';
    $('lead').textContent = 'Thank you.';
    $('enter-link').classList.remove('hidden');
  } catch {
    deadLink();
  }
}

async function main() {
  const auth = await window.OlympusSignIn.ready;
  if (!code) {
    $('title').textContent = 'Nothing to do here';
    $('lead').textContent = 'This page opens from the links in Olympus emails.';
    $('enter-link').classList.remove('hidden');
  } else if (mode === 'resetPassword') {
    await resetPassword(auth);
  } else if (mode === 'verifyEmail') {
    await verifyEmail(auth);
  } else {
    $('title').textContent = 'Nothing to do here';
    $('lead').textContent = 'This page does not handle that kind of link.';
    $('enter-link').classList.remove('hidden');
  }
}

main().catch((error) => {
  console.error('Action page failed:', error);
  say('error', 'This page could not load. Try the link again.');
});

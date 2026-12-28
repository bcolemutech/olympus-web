// Doing without a password on the Account page (S-405): take it away once there
// is a passkey, and add one again. Changing one is in ./account.js.

import { updatePassword } from '/vendor/firebase/firebase-auth.js';
import { passkeysHere, removePassword } from '/js/passkeys.js';
import { confirmIdentity, hasPassword, hasProvider } from './confirm.js';

const $ = (id) => document.getElementById(id);

const WITHOUT = {
  passkey:
    'You have no password: you sign in with your passkey. If you ever lose it, “Forgot your password?” where you sign in emails you a link to set a password.',
  google: 'You sign in with Google, so there is no password here to change.',
  neither: 'You have no password.',
};

function failure(error) {
  const { DEFAULT_MESSAGES, messageKey } = window.OlympusSignIn;
  switch (error && error.code) {
    case 'passkey/recent':
    case 'auth/requires-recent-login':
      return 'That took too long. Try again, and sign in when asked.';
    // The server's words say what to do.
    case 'passkey/noPasskey':
    case 'passkey/withPasskey':
    case 'passkey/busy':
      return error.message;
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      return window.OlympusPassword.WORDS.short;
    case 'auth/too-many-requests':
    case 'auth/network-request-failed':
      return DEFAULT_MESSAGES[messageKey(error.code)];
    default:
      return 'That did not work. Try again.';
  }
}

// `me()` is who is signed in now; `show(box, text)` is the page's message;
// `changed(has)` is told when a password was added or removed; `signedOut(text)`
// when that ended the session. Returns `render(count)`, given how many passkeys
// there are.
export function attachPasswordCards(me, { show, changed, signedOut }) {
  let passkeys = 0;

  async function step(button, work) {
    show(null);
    button.disabled = true;
    try {
      await work();
    } catch (error) {
      console.error('Password:', error);
      show('error', failure(error));
    } finally {
      button.disabled = false;
    }
  }

  function adding(on) {
    $('add-form').classList.toggle('hidden', !on);
    $('password-add').classList.toggle('hidden', on);
    $('add-form').reset();
    // The meter follows what is typed, and nothing is.
    $('add-password').dispatchEvent(new Event('input'));
  }

  function render(count) {
    passkeys = count;
    const user = me();
    const has = hasPassword(user);
    $('password-card').classList.toggle('hidden', !has);
    $('no-password-card').classList.toggle('hidden', has);
    // It is confirmed with a passkey, so only where passkeys work.
    $('password-remove-part').classList.toggle('hidden', !(has && count && passkeysHere()));
    if (has) adding(false);
    const google = hasProvider(user, 'google.com') && 'google';
    $('no-password-why').textContent = WITHOUT[(count && 'passkey') || google || 'neither'];
  }

  window.OlympusPassword.attachMeter($('add-password'), $('add-meter'), $('add-meter-label'));

  const remove = $('password-remove');
  remove.addEventListener('click', () =>
    step(remove, async () => {
      const why =
        'Use your passkey, to show that it works. After this, your password no longer signs you in.';
      if (!(await confirmIdentity(me(), why, { passkeyOnly: true }))) return;
      await removePassword(await window.OlympusSignIn.ready);
      const done = 'Your password is removed. From now on, sign in with your passkey.';
      try {
        await me().reload();
      } catch (error) {
        // Google may end the session with it: it is removed all the same.
        if (!error || error.code !== 'auth/user-token-expired') throw error;
        signedOut(done);
        return;
      }
      $('password-form').reset();
      changed(false);
      show('notice', done);
    })
  );

  $('password-add').addEventListener('click', () => {
    show(null);
    adding(true);
    $('add-password').focus();
  });
  $('add-cancel').addEventListener('click', () => {
    show(null);
    adding(false);
  });

  $('add-form').addEventListener('submit', (event) => {
    event.preventDefault();
    step($('add-btn'), async () => {
      const next = $('add-password').value;
      if (next !== $('add-password-again').value) {
        show('error', 'The two passwords are not the same.');
        return;
      }
      const verdict = await window.OlympusPassword.validate(next);
      if (!verdict.ok) {
        show('error', verdict.message);
        return;
      }
      const sure = await confirmIdentity(me(), 'Before adding a password, sign in again.', {
        passkey: passkeys > 0 && passkeysHere(),
        noWay: passkeys
          ? 'Your passkey works at bcoletech.com only. Add the password there.'
          : 'This account has no way to sign in again yet. Leave Olympus and choose “Forgot your password?” to set a password.',
      });
      if (!sure) return;
      await updatePassword(me(), next);
      changed(true);
      show(
        'notice',
        verdict.checked
          ? 'Your password is added. You can sign in with it now.'
          : 'Your password is added. The list of leaked passwords could not be reached, so it was not checked against it.'
      );
    });
  });

  return render;
}

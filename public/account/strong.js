// The Account page's word to an admin whose session is not strong (S-406):
// what it holds back, and the shortest way out with what the account has. It
// hides itself once the session is strong.

import { passkeysHere, signInWithPasskey } from '/js/passkeys.js';
import { authenticatorOf } from './authenticator.js';
import { confirmIdentity } from './confirm.js';

const $ = (id) => document.getElementById(id);

const WORDS = {
  passkey: 'You have a passkey. Use it now, and they open.',
  code: 'You have an authenticator app. Sign in again with its code, and they open.',
  none: 'Add a passkey or an authenticator app below, then use it here.',
};

// `me()` is who is signed in now; `show(box, text)` is the page's message.
// Returns `update(passkeys)`, to call with the passkeys' names whenever a way
// to sign in has changed.
export function attachStrong(me, { show }) {
  const button = $('strong-btn');
  let way = 'none';
  let turn = 0;

  async function update(passkeys) {
    turn += 1;
    const mine = turn;
    const { claims } = await me().getIdTokenResult();
    if (mine !== turn) return;
    if (passkeys.length && passkeysHere()) way = 'passkey';
    else way = authenticatorOf(me()) ? 'code' : 'none';
    $('strong-how').textContent = WORDS[way];
    button.textContent = way === 'passkey' ? 'Use a passkey' : 'Sign in again';
    button.classList.toggle('hidden', way === 'none');
    $('strong-card').classList.toggle('hidden', !window.OlympusStrong.needsStrong(claims));
  }

  button.addEventListener('click', async () => {
    const { OlympusSignIn, OlympusStrong } = window;
    show(null);
    button.disabled = true;
    try {
      if (way === 'passkey') await signInWithPasskey(await OlympusSignIn.ready);
      else if (!(await confirmIdentity(me(), 'To open your admin tools, sign in again.'))) return;
      const { claims } = await me().getIdTokenResult();
      if (OlympusStrong.needsStrong(claims)) {
        show('error', 'That did not do it. Leave Olympus, then sign in again.');
        return;
      }
      $('strong-card').classList.add('hidden');
      show('notice', 'Your admin tools are open.');
    } catch (error) {
      if (error && error.code === 'passkey/cancelled') return;
      console.error('Strong sign-in:', error);
      const { DEFAULT_MESSAGES, messageKey } = OlympusSignIn;
      show('error', DEFAULT_MESSAGES[messageKey(error && error.code)]);
    } finally {
      button.disabled = false;
    }
  });

  return { update };
}

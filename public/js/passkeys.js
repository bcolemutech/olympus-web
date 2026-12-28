// Passkeys in the browser (S-404): signing in with one, and the Account page's
// list. The checking is all on the server (functions/passkeys/service.js); this
// asks the browser for the passkey and passes its answer on.
//
// Failures are errors with a `code` of `passkey/<reason>`. The person closing
// the browser's window is `passkey/cancelled`.

import {
  getFunctions,
  connectFunctionsEmulator,
  httpsCallable,
} from '/vendor/firebase/firebase-functions.js';
import { signInWithCustomToken } from '/vendor/firebase/firebase-auth.js';
import '/vendor/simplewebauthn-browser/index.umd.min.js';
import { emulatorHost, isLocal } from './emulator.js';

const webauthn = window.SimpleWebAuthnBrowser;

// A passkey belongs to one site. Preview channels and *.web.app are others.
const SITE = 'bcoletech.com';

const problem = (reason, cause) =>
  Object.assign(new Error((cause && cause.message) || reason), { code: `passkey/${reason}` });

// Whether passkeys can be used on this page, in this browser.
export function passkeysHere() {
  const { hostname } = window.location;
  const site = hostname === SITE || (hostname === 'localhost' && !!emulatorHost('functions'));
  return site && webauthn.browserSupportsWebAuthn();
}

// Whether the passkey functions can be called from this page: anywhere, but on
// this machine only with their emulator.
export const passkeyCallsHere = () => !isLocal || !!emulatorHost('functions');

export const autofillHere = async () =>
  passkeysHere() && (await webauthn.browserSupportsWebAuthnAutofill());

let functions = null;

async function call(auth, name, data) {
  if (!functions) {
    functions = getFunctions(auth.app, 'us-central1');
    const host = emulatorHost('functions');
    if (host) {
      const [address, port] = host.split(':');
      connectFunctionsEmulator(functions, address, Number(port));
    }
  }
  try {
    return (await httpsCallable(functions, name)(data)).data;
  } catch (error) {
    throw problem((error.details && error.details.reason) || 'failed', error);
  }
}

// Run one of the browser's own passkey windows.
async function ask(work) {
  try {
    return await work();
  } catch (error) {
    if (error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') throw problem('exists', error);
    // Closed, timed out, or given up for another request.
    if (['NotAllowedError', 'AbortError'].includes(error.name)) throw problem('cancelled', error);
    throw problem('failed', error);
  }
}

// Which ask is the current one: one still fetching its challenge when another
// starts must not go on to close the other's window.
let current = 0;

// Ask for a passkey. With `autofill` it waits, unseen, until the person picks
// one from the email field's suggestions. Asking again gives up the last ask.
export async function askPasskey(auth, { autofill = false } = {}) {
  current += 1;
  const mine = current;
  const { options } = await call(auth, 'passkeySignInBegin');
  if (mine !== current) throw problem('cancelled');
  return ask(() =>
    webauthn.startAuthentication({ optionsJSON: options, useBrowserAutofill: autofill })
  );
}

export function stopAsking() {
  current += 1;
  webauthn.WebAuthnAbortService.cancelCeremony();
}

// Turn the browser's answer into a sign-in.
export async function redeemPasskey(auth, response) {
  const { token } = await call(auth, 'passkeySignInFinish', { response });
  return signInWithCustomToken(auth, token);
}

export const signInWithPasskey = async (auth) => redeemPasskey(auth, await askPasskey(auth));

// ── The Account page ─────────────────────────────────────

// A first name for a passkey: the device it is on, as far as the browser says.
export function deviceName(attachment, { userAgent: agent, maxTouchPoints } = window.navigator) {
  if (attachment === 'cross-platform') return 'Phone or security key';
  if (/iPhone/.test(agent)) return 'iPhone';
  // An iPad says it is a Mac; no Mac has a touch screen.
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(agent)) return /Mobile/.test(agent) ? 'Android phone' : 'Android tablet';
  if (/Macintosh/.test(agent)) return 'Mac';
  if (/Windows/.test(agent)) return 'Windows PC';
  if (/CrOS/.test(agent)) return 'Chromebook';
  if (/Linux/.test(agent)) return 'Linux PC';
  return 'Passkey';
}

// "Mac", then "Mac 2".
export function unusedName(name, taken) {
  let next = name;
  for (let i = 2; taken.includes(next); i += 1) next = `${name} ${i}`;
  return next;
}

export async function addPasskey(auth, taken) {
  const { options } = await call(auth, 'passkeyRegisterBegin');
  const response = await ask(() => webauthn.startRegistration({ optionsJSON: options }));
  const name = unusedName(deviceName(response.authenticatorAttachment), taken);
  return call(auth, 'passkeyRegisterFinish', { response, name });
}

// { passkeys, hasPassword }; hasPassword is null when the server can't tell.
export const listPasskeys = (auth) => call(auth, 'passkeyList');
export const renamePasskey = (auth, id, name) => call(auth, 'passkeyRename', { id, name });
export const removePasskey = (auth, id) => call(auth, 'passkeyRemove', { id });
export const removePassword = (auth) => call(auth, 'passkeyRemovePassword');

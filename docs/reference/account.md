# The Account page, passwords, the authenticator app and the email action page

Added by S-402 (#1055); the authenticator app by S-403 (#1056); passkeys by S-404 (#1057); accounts without a password by S-405 (#1058). Design: [`planning/security.md`](../../planning/security.md) §0 (LG2), §2 S-400.

## The password policy (LG2)

- At least 12 characters, at most 4096. No rules on upper case, numbers or symbols (NIST SP 800-63B: length counts, composition rules don't).
- Enforced by Identity Platform (`scripts/password-policy.cjs`, run by `scripts/set-password-policy.js` or the Set Password Policy workflow: "show", then "set"), with `forceUpgradeOnSignin`: a password that falls short is refused at sign-in, and the gate sends that person to "Forgot your password?" (`passwordUpgrade` in `public/js/sign-in.js`).
- A password that has leaked is refused by the pages, not by Google: `public/js/password.js` asks Have I Been Pwned's range API (`https://api.pwnedpasswords.com/range/<first 5 characters of the SHA-1>`), so only 5 characters of the hash leave the browser, with `Add-Padding: true`. If that list can't be reached, a password of the right length is accepted and the page says it was not checked.
- The strength meter is by length (Okay from 12, Good from 16, Strong from 20; a password of fewer than 6 different characters counts one step less).

## The Account page: `/account/`

`public/account/index.html`, `account.js` (a module on the vendored modular SDK), `account.css`. Linked from the Grand Hall's header and from every app's header (`public/js/components/app-header.js`).

- Signed-out visitors go to `/`.
- Shows the email and how the person signs in: password, Google, the authenticator app and passkeys.
- Change password (for accounts with a password): the current password is entered and checked again (`reauthenticateWithCredential`), then the new one twice, against the policy and the breach list, then `updatePassword`. A wrong current password, a mismatch, the same password, 11 characters or a leaked password changes nothing. An account without a password is offered to add one (below). An account with an authenticator is asked for its code too.

## The authenticator app (S-403)

A second step after the password or Google: a 6-digit code (TOTP) from any authenticator app, one per account. Firebase keeps the secret and checks the codes; Olympus stores nothing. No SMS.

- **Turned on for the project** by `scripts/totp.cjs`, run by `scripts/set-totp.js` or the Set Authenticator Apps workflow ("show", then "set"): one 30-second window accepted either side. It sets `mfa.providerConfigs` only. `scripts/identity-config.cjs` is the read, set and read back it shares with the password policy.
- **Setting one up** (`public/account/authenticator.js`): sign in again, then a QR code (drawn as SVG in the page by the vendored `public/vendor/qrcode-generator/`), a link that opens the app on the same phone, the key as text, a name, and a first code to confirm it. Firebase needs the email address confirmed first; an account whose address isn't is offered the email. The key leaves the page once it is confirmed or given up.
- **Signing in with it** (`public/js/sign-in.js`): a page gives `attach` a `secondStep` (`form`, `input`, `cancelButton`, `show(on)`), and an account with an authenticator is asked there for its code, on the Grand Hall's gate and the MCP consent page. A wrong code is asked for again; "Start again" or a sign-in that has run out goes back to the password form.
- **Removing it** needs signing in again, code included. Google may end the session as it removes the factor: the page says it is removed and to sign in again.
- **Signing in again** is `public/account/confirm.js`, a dialog that asks for the password or Google, then the code (`confirmIdentity`), or only the code (`confirmCode`, for the password form).
- **A lost phone** needs an admin: by command until S-407 puts it in the Pantheon ([`security-owner-steps.md`](security-owner-steps.md)).

## Passkeys (S-404)

A whole sign-in on its own: the device unlocks the passkey with a face, a fingerprint or its PIN, our functions check it (WebAuthn, `@simplewebauthn/server`), and Firebase signs the person in with a custom token. No password and no authenticator code: Firebase's second step does not cover custom tokens.

- **The session's token** has `passkey: true` beside the user's own claims (`apps`, `admin`, `roles`), for as long as the session lasts. `amr` is a name Firebase reserves.
- **Where they work:** `https://bcoletech.com` only. A passkey belongs to one site, so the button and the card's controls are hidden on `*.web.app`, preview channels and browsers without WebAuthn (`passkeysHere` in `public/js/passkeys.js`). Under the emulators the site is `localhost` (not `127.0.0.1`).
- **On the server:** `functions/passkeys/service.js` ([callables](cloud-functions.md), [collections](firestore.md)). User verification is required. A challenge is used once, within 5 minutes, and is used up by a wrong answer too. An answer is refused for another origin or RP ID, a counter that goes back, an unknown passkey or a disabled account. A device that can't keep a passkey (an old security key) is refused when it is added, since signing in never asks who you are first.
- **Adding, renaming, removing** (`public/account/passkeys.js`): at most 20 for an account, named by device ("iPhone", "Mac 2"). Adding and removing ask who you are first and need a sign-in from the last 5 minutes, checked by the server. Removing one here stops it signing in; the device keeps its copy until it is deleted there. It does not end sessions already open.
- **Signing in** (`public/js/sign-in.js`): a page gives `attach` a `passkeyButton`, hidden in its markup. Where the browser can, passkeys also show among the email field's suggestions (conditional mediation): a request waits while the page is open and is renewed every 4 minutes.
- **Confirming it's you** with a passkey (`confirmIdentity(user, why, { passkey: true })`) is offered for passkey changes. The authenticator app's changes still ask for the password or Google: Firebase adds a second step only to a session that began that way. The server takes only a passkey of the account signed in. It starts a new session, so the page reads `auth.currentUser` each time rather than keep a user object.
- The browser side is `public/vendor/simplewebauthn-browser/`, and the callables go through `public/vendor/firebase/firebase-functions.js`.

## Without a password (S-405, LG5)

`public/account/password-card.js` on the page; `functions/passkeys/service.js` and `functions/identity.js` on the server.

- **Remove password** shows under "Change your password" once there is a passkey, where passkeys work. It is confirmed with a passkey and nothing else, which shows that one works before the password goes; the server asks for a passkey session (`passkey: true`) from the last 5 minutes (`passkeyRemovePassword`). It does not end sessions already open.
- **The email address stays.** The server deletes the `PASSWORD` attribute. Unlinking Firebase's `password` provider would take the address off the account too, and "Forgot your password?" with it.
- **Add a password** is there for any account that has none, after signing in again, under the same length and breach checks.
- **Never the last way in.** The last passkey of an account with no password and no Google can't be removed: add a password or another passkey first. Removing a password and removing a passkey take turns by a lock on the account (`auth_challenges/lock_…`), so two at once can't each count on the other.
- **Getting back in** without the passkey: "Forgot your password?" emails a link that sets a password; an account with an authenticator app is still asked for its code when it signs in with it.
- **The authenticator app** still needs a password or Google to be added or removed; the page says to add a password first.
- **Whether there is a password** comes from the server (`hasPassword` in `passkeyList`). Firebase's list of providers can't say: an account that has used a sign-in link is on it as `password` without one.

## Invitations (S-405)

`sendInviteEmail` in `functions/identity.js`, used by `inviteUser` and the Palaestra's invite. The email is Firebase's sign-in link, not its password reset: Firebase's own page hands a sign-in link on to the address it was sent with, `https://bcoletech.com/account/action/`, so it reaches our page although the email templates are locked. Sign-in links have to be allowed in the project (`scripts/email-link.cjs`, run by `scripts/set-email-link.js` or the Set Email Sign-in Links workflow, "show", then "set"); until then an invitation is the password-reset email, as before.

## The email action page: `/account/action`

`public/account/action/index.html`, `action.js`. Handles the links in Firebase's emails:

- `mode=resetPassword`: shows the address, takes a new password under the same checks, sets it (`confirmPasswordReset`).
- `mode=signIn` (an invitation, S-405): asks for the address the invitation came to, signs in with the link (`signInWithEmailLink`), then offers "Set up a passkey" or "Set a password"; only a password where passkeys don't work. The address is never read from the link, as Firebase advises: a link passed on by someone else must not sign you in as them without a word. An account that already has a second step is sent to the gate.
- `mode=verifyEmail`: confirms the address.
- A link that has been used or has expired says so and points back to the gate.

Only invitations come here so far: Google has locked this project's email templates, so the other links open Firebase's own page ([`security-owner-steps.md`](security-owner-steps.md)). That page holds a new password to the policy's length, but has no list of leaked passwords. If the lock is lifted, this page has to handle `revertSecondFactorAddition` and the email-change links before the action address is changed: one address serves every template.

## Tests

- `tests/password-policy.test.js`: the page's checks and the script against a stand-in Identity Toolkit.
- `tests/totp-config.test.js`: turning on authenticator apps, against a stand-in Identity Toolkit.
- `tests/email-link-config.test.js`: allowing sign-in links, against a stand-in Identity Toolkit.
- `tests/account-page.test.js`: the page and the action page in headless Chrome against the Auth emulator; `tests/sign-in-page.test.js`: the sign-in pages.
- `tests/passkeys.test.js`: the passkey functions with a software passkey (`tests/helpers/passkey.js`) and every refusal; `tests/passkeys-page.test.js`: adding one, and signing in with it on both pages, in headless Chrome with its virtual authenticator, through the real callables; removing the password, adding one again, and an invitation from `inviteUser` to a passkey or a password (S-405).
- The emulator has no TOTP. `tests/helpers/totp-identity.js` answers for Google's side of it in front of the emulator, with an RFC 6238 generator, so the pages still run the real SDK.

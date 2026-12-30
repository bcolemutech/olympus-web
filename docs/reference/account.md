# The Account page, passwords, the authenticator app and the email action page

Added by S-402 (#1055); the authenticator app by S-403 (#1056); passkeys by S-404 (#1057); strong sign-in for admins by S-406 (#1059). Design: [`planning/security.md`](../../planning/security.md) §0 (LG2), §2 S-400.

## The password policy (LG2)

- At least 12 characters, at most 4096. No rules on upper case, numbers or symbols (NIST SP 800-63B: length counts, composition rules don't).
- Enforced by Identity Platform (`scripts/password-policy.cjs`, run by `scripts/set-password-policy.js` or the Set Password Policy workflow: "show", then "set"), with `forceUpgradeOnSignin`: a password that falls short is refused at sign-in, and the gate sends that person to "Forgot your password?" (`passwordUpgrade` in `public/js/sign-in.js`).
- A password that has leaked is refused by the pages, not by Google: `public/js/password.js` asks Have I Been Pwned's range API (`https://api.pwnedpasswords.com/range/<first 5 characters of the SHA-1>`), so only 5 characters of the hash leave the browser, with `Add-Padding: true`. If that list can't be reached, a password of the right length is accepted and the page says it was not checked.
- The strength meter is by length (Okay from 12, Good from 16, Strong from 20; a password of fewer than 6 different characters counts one step less).

## The Account page: `/account/`

`public/account/index.html`, `account.js` (a module on the vendored modular SDK), `account.css`. Linked from the Grand Hall's header and from every app's header (`public/js/components/app-header.js`).

- Signed-out visitors go to `/`.
- Shows the email and how the person signs in: password, Google, the authenticator app and passkeys.
- Change password (for accounts with a password): the current password is entered and checked again (`reauthenticateWithCredential`), then the new one twice, against the policy and the breach list, then `updatePassword`. A wrong current password, a mismatch, the same password, 11 characters or a leaked password changes nothing. An account that signs in only with Google has no password to change. An account with an authenticator is asked for its code too.

## The authenticator app (S-403)

A second step after the password or Google: a 6-digit code (TOTP) from any authenticator app, one per account. Firebase keeps the secret and checks the codes; Olympus stores nothing. No SMS.

- **Turned on for the project** by `scripts/totp.cjs`, run by `scripts/set-totp.js` or the Set Authenticator Apps workflow ("show", then "set"): one 30-second window accepted either side. It sets `mfa.providerConfigs` only. `scripts/identity-config.cjs` is the read, set and read back it shares with the password policy.
- **Setting one up** (`public/account/authenticator.js`): sign in again, then a QR code (drawn as SVG in the page by the vendored `public/vendor/qrcode-generator/`), a link that opens the app on the same phone, the key as text, a name, and a first code to confirm it. Firebase needs the email address confirmed first; an account whose address isn't is offered the email. The key leaves the page once it is confirmed or given up.
- **Signing in with it** (`public/js/sign-in.js`): a page gives `attach` a `secondStep` (`form`, `input`, `cancelButton`, `show(on)`), and an account with an authenticator is asked there for its code, on the Grand Hall's gate and the MCP consent page. A wrong code is asked for again; "Start again" or a sign-in that has run out goes back to the password form.
- **Removing it** needs signing in again, code included. Google may end the session as it removes the factor: the page says it is removed and to sign in again.
- **Signing in again** is `public/account/confirm.js`, a dialog that asks for the password or Google, then the code (`confirmIdentity`), or only the code (`confirmCode`, for the password form).
- **A lost phone** needs an admin, who resets it in the Pantheon ([below](#a-locked-out-user-s-407)); the owner can also do it by command ([`security-owner-steps.md`](security-owner-steps.md)).

## Passkeys (S-404)

A whole sign-in on its own: the device unlocks the passkey with a face, a fingerprint or its PIN, our functions check it (WebAuthn, `@simplewebauthn/server`), and Firebase signs the person in with a custom token. No password and no authenticator code: Firebase's second step does not cover custom tokens.

- **The session's token** has `passkey: true` beside the user's own claims (`apps`, `admin`, `roles`), for as long as the session lasts. `amr` is a name Firebase reserves.
- **Where they work:** `https://bcoletech.com` only. A passkey belongs to one site, so the button and the card's controls are hidden on `*.web.app`, preview channels and browsers without WebAuthn (`passkeysHere` in `public/js/passkeys.js`). Under the emulators the site is `localhost` (not `127.0.0.1`).
- **On the server:** `functions/passkeys/service.js` ([callables](cloud-functions.md), [collections](firestore.md)). User verification is required. A challenge is used once, within 5 minutes, and is used up by a wrong answer too. An answer is refused for another origin or RP ID, a counter that goes back, an unknown passkey or a disabled account. A device that can't keep a passkey (an old security key) is refused when it is added, since signing in never asks who you are first.
- **Adding, renaming, removing** (`public/account/passkeys.js`): at most 20 for an account, named by device ("iPhone", "Mac 2"). Adding and removing ask who you are first and need a sign-in from the last 5 minutes, checked by the server. Removing one here stops it signing in; the device keeps its copy until it is deleted there. It does not end sessions already open.
- **Signing in** (`public/js/sign-in.js`): a page gives `attach` a `passkeyButton`, hidden in its markup. Where the browser can, passkeys also show among the email field's suggestions (conditional mediation): a request waits while the page is open and is renewed every 4 minutes.
- **Confirming it's you** with a passkey (`confirmIdentity(user, why, { passkey: true })`) is offered for passkey changes. The authenticator app's changes still ask for the password or Google: Firebase adds a second step only to a session that began that way. The server takes only a passkey of the account signed in. It starts a new session, so the page reads `auth.currentUser` each time rather than keep a user object.
- The browser side is `public/vendor/simplewebauthn-browser/`, and the callables go through `public/vendor/firebase/firebase-functions.js`.

## Strong sign-in for admins (S-406)

What an admin role allows needs a **strong session**: one that began with a passkey (`passkey: true` on the token) or used a second step (`firebase.sign_in_second_factor`). Both stay on the token for as long as the session lasts. The test is written three times and must agree: `isStrongSession` in `functions/admin/strong.js`, `strongSession()` in `firestore.rules`, and `OlympusStrong.isStrong` in `public/js/strong-session.js`.

It never stops anyone signing in, using the Account page, or using the apps as anyone else does, so an admin can always add what is missing. Adding a passkey or an authenticator does not make the session strong: it has to be used.

- **Held back:** every admin callable (`requireAdmin` in `functions/index.js`), the Palaestra's app-admin role (below), reading `admin_audit` and the admin's reads of `apps`, and approving an assistant that `requires` a role (the Palaestra's). Refused with `failed-precondition`, `details.reason: 'strong-session'`, and words that name this page.
- **The Palaestra** (`functions/palaestra/access.js`): in a weak session its app admin is a player, or a league's admin, like any other. `serve` says why when they are refused something the role would allow.
- **This page** (`public/account/strong.js`): a card at the top for an admin in a weak session. With a passkey, **Use a passkey**; with an authenticator, **Sign in again**; with neither, it says to add one below. The card goes once the session is strong; nobody has to leave and come back.
- **The Grand Hall** sends an admin in a weak session here once for each sign-in (kept in `localStorage` by the token's `auth_time`; where that is blocked it sends nobody, so the Hall can always be reached). Anyone with neither is shown a prompt to add one; **Not now** hides it for a week. It asks `passkeyList` first, so someone who has a passkey and used their password is not asked.
- **The Pantheon** sends an admin in a weak session here each time. The Palaestra's page says so on its home and shows what a player sees.
- **The consent page** answers `insufficient_user_authentication` and offers to sign in again, or to open this page in a new tab.
- **An assistant already connected** keeps working: refreshing a token has no session to look at. End it under "Manage connections" to have it ask again.
- **Off `bcoletech.com`** (`*.web.app`, previews) passkeys don't work, so admin tools there need an authenticator app.

## A locked-out user (S-407)

In the Pantheon, a user's row shows their ways to sign in: password, Google, the authenticator app, and each passkey with when it was added and last used. **Reset for a locked-out user** (`resetUserFactors`, LG6) removes the authenticator and every passkey, signs them out everywhere, and emails them a link to set a password. Their password and Google sign-in are kept, so they can sign in at once and add a factor again here. An admin can't reset their own from there: an admin who can't sign in needs another admin, or the owner's command.

## When access is taken away (S-407)

Removing an app, removing or changing a role, removing admin, disabling a user and resetting factors all end the user's sessions (`functions/admin/sessions.js`):

- **Callables** refuse the old session on its next call (`unauthenticated`, `details.reason: 'session-ended'`): `onCall` in `functions/index.js` is wrapped to check each signed-in caller with `verifyIdToken(token, true)`, one Auth read a call. If the check itself fails the call is refused as `unavailable`.
- **Connected assistants** to an app taken away lose their connection at once; disabling a user ends all of them.
- **Pages** renew their token on opening, on coming back to the tab, and every 5 minutes (`checkSession` in `public/js/components/app-header.js`). If the session was ended the SDK signs out and the app's guard goes to `/`. Offline changes nothing.
- **Firestore and Storage rules** can't see that a session was ended. A token already issued can still read and write what it allowed until it runs out, within an hour.

Giving access ends nothing, and shows when the page is next opened or checked.

## The email action page: `/account/action`

`public/account/action/index.html`, `action.js`. Handles the links in Firebase's emails:

- `mode=resetPassword`: shows the address, takes a new password under the same checks, sets it (`confirmPasswordReset`). Used by "Forgot your password?" and by the password-setup email an invitation sends (`functions/password-setup.js`).
- `mode=verifyEmail`: confirms the address.
- A link that has been used or has expired says so and points back to the gate.

Firebase does not send people here yet: Google has locked this project's email templates, so the links open Firebase's own page ([`security-owner-steps.md`](security-owner-steps.md)). That page holds a new password to the policy's length, but has no list of leaked passwords. If the lock is lifted, this page has to handle `revertSecondFactorAddition` and the email-change links before the action address is changed: one address serves every template.

## Tests

- `tests/password-policy.test.js`: the page's checks and the script against a stand-in Identity Toolkit.
- `tests/totp-config.test.js`: turning on authenticator apps, against a stand-in Identity Toolkit.
- `tests/account-page.test.js`: the page and the action page in headless Chrome against the Auth emulator; `tests/sign-in-page.test.js`: the sign-in pages.
- `tests/passkeys.test.js`: the passkey functions with a software passkey (`tests/helpers/passkey.js`) and every refusal; `tests/passkeys-page.test.js`: adding one, and signing in with it on both pages, in headless Chrome with its virtual authenticator, through the real callables.
- `tests/admin-access.test.js`: the admin callables, the reset, ended sessions and the audit, against the Auth and Firestore emulators; `tests/pantheon-factors-page.test.js`: the Pantheon's side of them and the header's check, in headless Chrome.
- `tests/strong-session-page.test.js`: the Grand Hall, the Pantheon and the consent page in a weak session, in headless Chrome; `tests/palaestra-access.test.js`: the Palaestra's caller; the refusals themselves are in `admin-access`, `palaestra-mcp`, `palaestra-rules` and `firestore-rules`.
- The emulator has no TOTP. `tests/helpers/totp-identity.js` answers for Google's side of it in front of the emulator, with an RFC 6238 generator, so the pages still run the real SDK.

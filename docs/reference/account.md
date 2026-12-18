# The Account page, passwords and the email action page

Added by S-402 (#1055). Design: [`planning/security.md`](../../planning/security.md) §0 (LG2), §2 S-400.

## The password policy (LG2)

- At least 12 characters, at most 4096. No rules on upper case, numbers or symbols (NIST SP 800-63B: length counts, composition rules don't).
- Enforced by Identity Platform (`scripts/password-policy.cjs`, run by `scripts/set-password-policy.js` or the Set Password Policy workflow: "show", then "set"), with `forceUpgradeOnSignin`: a password that falls short is refused at sign-in, and the gate sends that person to "Forgot your password?" (`passwordUpgrade` in `public/js/sign-in.js`).
- A password that has leaked is refused by the pages, not by Google: `public/js/password.js` asks Have I Been Pwned's range API (`https://api.pwnedpasswords.com/range/<first 5 characters of the SHA-1>`), so only 5 characters of the hash leave the browser, with `Add-Padding: true`. If that list can't be reached, a password of the right length is accepted and the page says it was not checked.
- The strength meter is by length (Okay from 12, Good from 16, Strong from 20; a password of fewer than 6 different characters counts one step less).

## The Account page: `/account/`

`public/account/index.html`, `account.js` (a module on the vendored modular SDK), `account.css`. Linked from the Grand Hall's header and from every app's header (`public/js/components/app-header.js`).

- Signed-out visitors go to `/`.
- Shows the email and how the person signs in: password, Google and, once S-403 and S-404 add them, authenticator and passkeys.
- Change password (for accounts with a password): the current password is entered and checked again (`reauthenticateWithCredential`), then the new one twice, against the policy and the breach list, then `updatePassword`. A wrong current password, a mismatch, the same password, 11 characters or a leaked password changes nothing. An account that signs in only with Google has no password to change.

## The email action page: `/account/action`

`public/account/action/index.html`, `action.js`. Handles the links in Firebase's emails:

- `mode=resetPassword`: shows the address, takes a new password under the same checks, sets it (`confirmPasswordReset`). Used by "Forgot your password?" and by the password-setup email an invitation sends (`functions/password-setup.js`).
- `mode=verifyEmail`: confirms the address.
- A link that has been used or has expired says so and points back to the gate.

Firebase sends people here only once the email template's action address is changed to `https://bcoletech.com/account/action` (owner step: [`security-owner-steps.md`](security-owner-steps.md)); until then its own page handles them.

## Tests

- `tests/password-policy.test.js`: the page's checks and the script against a stand-in Identity Toolkit.
- `tests/account-page.test.js`: the page and the action page in headless Chrome against the Auth emulator.

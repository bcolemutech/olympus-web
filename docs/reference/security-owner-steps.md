# Security: steps only the owner can do

Settings that live in the Google Cloud and Firebase consoles, not in the repository. Each story that needs one lists it here. Project: `olympus-dfa00`. Do them in the order shown; every one can be undone.

## S-401: sign-in

### 1. Turn on email enumeration protection

With it on, the sign-in and password-reset calls answer the same for an address that has an account and one that doesn't, so nobody can use the form to find out who has an account. The sign-in module (`public/js/sign-in.js`) already says the same thing either way; this is the server side of it.

- Firebase console → Authentication → Settings → User actions → **Email enumeration protection** → on.
- Or by command (needs the Identity Toolkit API, already on):

```bash
curl -X PATCH \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "X-Goog-User-Project: olympus-dfa00" \
  -H "Content-Type: application/json" \
  "https://identitytoolkit.googleapis.com/admin/v2/projects/olympus-dfa00/config?updateMask=emailPrivacyConfig" \
  -d '{"emailPrivacyConfig":{"enableImprovedEmailPrivacy":true}}'
```

It changes what a few calls return (for example, "user not found" is no longer told), so check a sign-in with a wrong password and "Forgot password" on https://olympus-dfa00.web.app afterwards.

### 2. Restrict the browser API key

The key in `/__/firebase/init.json` is public by design, so what it may do is the only limit on it.

- Google Cloud console → APIs & Services → Credentials → the **Browser key** (the one Firebase made).
- **Application restrictions:** HTTP referrers: `https://olympus-dfa00.web.app/*`, `https://olympus-dfa00.firebaseapp.com/*`, `https://bcoletech.com/*`, and any custom domain Hosting serves.
- **API restrictions:** only the APIs the site calls from the browser: at least Identity Toolkit API and Token Service API (sign-in), Cloud Firestore API and Cloud Storage for Firebase API, plus Firebase Installations, Remote Config and Analytics, which the Grand Hall's SDK loads. After saving, open the Grand Hall, the Muse and the Palaestra once and look in the browser console for `API_KEY_*` or 403 errors; add what is missing.
- Preview channels are `https://olympus-dfa00--*.web.app`: Google's referrer rules take a `*` only at the start of a host, so previews cannot be listed; sign-in on a preview channel needs the key's restriction lifted for the test, or a test on the live site.

### 3. Trim the authorized domains

- Firebase console → Authentication → Settings → **Authorized domains**.
- Keep `olympus-dfa00.web.app`, `olympus-dfa00.firebaseapp.com`, `bcoletech.com` and `localhost` (the emulator and local runs). Remove the rest; preview channels sign in on the live site.

## S-402: passwords and the Account page

Do these after S-402 is deployed.

### 1. Upgrade to Identity Platform

Needed for the password policy now, and for TOTP (S-403). Free up to 50,000 monthly users.

- Firebase console → Authentication → **Upgrade** (it asks to confirm billing, as for any Google Cloud product). Email, password and Google sign-in carry over.

### 2. Set the password policy

- GitHub → Actions → **Set Password Policy** → Run workflow with **show**, to see what the project has now, then again with **set**. It sets at least 12 characters, at most 4096, no character-type rules, enforced, and a short password changed at its next sign-in. Details: [`account.md`](account.md).
- Existing short passwords keep working until their owner's next sign-in; then the gate sends them to "Forgot your password?".

### 3. The email links: leave them

The links in Firebase's emails cannot be pointed at our page (`/account/action`): Google refuses it for this project, in the console and through the API (`EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`), and the subject and wording with it. Only Firebase Support can lift that. Decided 2026-12-27 to leave the links as they are; Firebase's own page handles them.

What can be changed, for a more professional email:

- Firebase console → Project settings → General → **Public-facing name** → `Olympus`.
- Authentication → Templates → Password reset → edit: **Sender name** `Olympus`, **From** an address at `bcoletech.com`. Leave the subject and message as they are.

## S-403: authenticator apps

Do these after S-403 is deployed. They need the Identity Platform upgrade (S-402, step 1).

### 1. Turn on authenticator apps

- GitHub → Actions → **Set Authenticator Apps** → Run workflow with **show**, to see what the project has now, then again with **set**. Until then, setting one up on the Account page says it is not turned on yet.

### 2. Try it

- On https://bcoletech.com/account/ set one up with Google Authenticator, leave Olympus, and sign in again with the code. Keep a second browser signed in until that has worked.
- Then remove it, or keep it.

### If someone loses their phone

Until the Pantheon can do it (S-407), take the authenticator off by command, in [Cloud Shell](https://shell.cloud.google.com). The user's UID is in Firebase console → Authentication → Users. Be sure it is them who asks: this takes away their second step.

```bash
curl -X POST \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "X-Goog-User-Project: olympus-dfa00" \
  -H "Content-Type: application/json" \
  "https://identitytoolkit.googleapis.com/v1/projects/olympus-dfa00/accounts:update" \
  -d '{"localId":"THEIR_UID","mfa":{}}'
```

This works for the owner's own account too: it needs the Google Cloud login, not Olympus.

## S-404: passkeys

Do these after S-404 is deployed. Until step 1 is done a passkey can be added but not used: signing in says "Passkeys are not ready to use yet".

### 1. Let the functions sign their own sign-in tokens

A passkey sign-in ends with a token signed by the functions' service account, which needs the **Service Account Token Creator** role on itself. In [Cloud Shell](https://shell.cloud.google.com):

```bash
gcloud config set project olympus-dfa00
gcloud services enable iamcredentials.googleapis.com
SA=$(gcloud functions describe passkeySignInFinish --gen2 --region=us-central1 \
  --format='value(serviceConfig.serviceAccountEmail)')
echo "$SA"
gcloud iam service-accounts add-iam-policy-binding "$SA" \
  --member="serviceAccount:$SA" \
  --role=roles/iam.serviceAccountTokenCreator
```

It can take a few minutes to take effect. The role is on that one account, not the project. To undo it, run the last command with `remove-iam-policy-binding`.

### 2. Try it

- On https://bcoletech.com/account/ choose **Add a passkey**, leave Olympus, and sign in with **Use a passkey**. Then click in the email field: the passkey should be among the suggestions.
- Try it on a phone too: a passkey saved in iCloud Keychain or Google Password Manager is on your other devices already.
- Passkeys do not work on https://olympus-dfa00.web.app: they belong to `bcoletech.com`.

### If someone loses a device

Any other way in still works: they sign in and remove that passkey on the Account page. If they can't, until the Pantheon can do it (S-407), delete their passkeys in Firebase console → Firestore → `auth_passkeys`, filtered by `uid`.

## S-405: invitations and accounts without a password

Do these after S-405 is deployed. Until step 1 is done, an invitation is the password email it was before; removing a password works without it.

### 1. Allow sign-in links

An invitation's link then opens our page, which offers a passkey or a password.

- GitHub → Actions → **Set Email Sign-in Links** → Run workflow with **show**, to see what the project has now, then again with **set**. It is the same setting as Firebase console → Authentication → Sign-in method → Email/Password → **Email link (passwordless sign-in)**, and is turned off there.
- `bcoletech.com` has to stay among the authorized domains (S-401, step 3).
- What it allows: like a password reset, anyone may ask Firebase to email a sign-in link to an address, and only who reads that mailbox can use it. An account with an authenticator app is still asked for its code. An account made that way has no apps.

### 2. Try it

- In the Pantheon, invite an address of yours that has no account. The email is Firebase's "Sign in to Olympus"; its link should open `bcoletech.com/account/action/`. Set up a passkey, and see that the Account page says there is no password.
- On that account, choose **Add a password**, then **Remove password**. Check in Firebase console → Authentication → Users that its email address is still there. Do this before removing the password of your own account.

## For the stories that follow

- **S-203/S-204 (CSP):** the vendored Auth SDK loads Google's script `https://apis.google.com/js/api.js` for the Google pop-up, the sign-in frame from the project's `firebaseapp.com` domain, and, with App Check (S-301), reCAPTCHA from `https://www.google.com/recaptcha/`; the password pages (S-402) call `https://api.pwnedpasswords.com/` (`connect-src`). The policy has to allow them.
- **S-406 (strong sign-in):** a passkey session's token has `passkey: true`. It is not `amr`, which Firebase reserves.
- **S-301 (App Check):** the passkey callables are called while signed out, so they need it most.

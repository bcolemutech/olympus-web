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

Reset them in the Pantheon: open their row, **Reset for a locked-out user** (S-407). It removes their passkeys too, and emails them a link to set a password.

If you are the only admin and it is your own phone, take the authenticator off by command, in [Cloud Shell](https://shell.cloud.google.com). The user's UID is in Firebase console → Authentication → Users. Be sure it is them who asks: this takes away their second step.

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

Any other way in still works: they sign in and remove that passkey on the Account page. If they can't, reset them in the Pantheon (S-407), as above.

## S-407: the Pantheon's reset and audit

Nothing to turn on. Once it is deployed, open a user in the Pantheon to see how they sign in, and the **Audit** tab for the log, which starts empty. Changes made by command or in the Firebase console are not in it.

## S-406: strong sign-in for admins

Do step 1 **before** S-406 is merged. Nothing here can stop you signing in: without it, only the admin tools stay shut until you add one.

### 1. Have your own way in

- On https://bcoletech.com/account/ add a passkey, an authenticator app, or best both, leave Olympus, and sign in with it. The authenticator is asked for at every password or Google sign-in, so it also stops anyone who has your password.
- Ask anyone else with an admin role to do the same.

### 2. After it is deployed

- Sign in with the passkey, or with the code, and open the Pantheon. Signed in with only a password or Google, you are sent to the Account page, which opens the tools once you use one.
- On https://olympus-dfa00.web.app and preview channels, passkeys don't work: the admin tools there need the authenticator app.
- Assistants already connected to the Palaestra stay connected.

### If you lose them all

You can still sign in with your password (after taking a lost authenticator off by the command under S-403) and add new ones on the Account page.

## For the stories that follow

- **S-203/S-204 (CSP):** the vendored Auth SDK loads Google's script `https://apis.google.com/js/api.js` for the Google pop-up, the sign-in frame from the project's `firebaseapp.com` domain, and, with App Check (S-301), reCAPTCHA from `https://www.google.com/recaptcha/`; the password pages (S-402) call `https://api.pwnedpasswords.com/` (`connect-src`). The policy has to allow them.
- **S-301 (App Check):** the passkey callables are called while signed out, so they need it most.

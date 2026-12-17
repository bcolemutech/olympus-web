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

## For the stories that follow

- **S-203/S-204 (CSP):** the vendored Auth SDK loads Google's script `https://apis.google.com/js/api.js` for the Google pop-up, the sign-in frame from the project's `firebaseapp.com` domain, and, with App Check (S-301), reCAPTCHA from `https://www.google.com/recaptcha/`. The policy has to allow them.
- **S-403/S-404** need the Identity Platform upgrade (in the console: Authentication → "Upgrade"; free up to 50,000 monthly users).

'use strict';

const { escapeHtml } = require('./respond');

// The consent screen served by GET /authorize. It signs in with the Grand
// Hall's own module (/js/sign-in.js, S-401: the modular SDK vendored under
// /vendor/firebase/, same origin through Hosting), so there is no parallel
// login system (design §4, §6). After the user
// signs in and approves, the page POSTs their Firebase ID token plus the
// original OAuth parameters back to /authorize; the server verifies the token,
// confirms app entitlement, and issues the authorization code.
//
// `oauthParams` are echoed back on approval and re-validated server-side on
// POST (the page is never trusted). They carry attacker-controllable values
// (state, resource), so they are emitted inside a <script type="application/
// json"> block and read with JSON.parse — never interpolated into executable
// JS. Only display strings (appName, clientName, redirectHost) go into HTML
// text, where HTML-escaping is the correct transform.
//
// clientName is self-asserted at Dynamic Client Registration, so it is not
// proof of who the client is. redirectHost — where the authorization code will
// be sent — is shown alongside it so the user can spot a client posing as a
// name it does not own.
function jsonForScriptBlock(value) {
  // Prevent the JSON text from terminating the <script> element or being
  // reinterpreted as JS: escape '<', '>', '&', and the JS line separators
  // U+2028/U+2029.
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (c) =>
      ({
        '<': '\\u003c',
        '>': '\\u003e',
        '&': '\\u0026',
        '\u2028': '\\u2028',
        '\u2029': '\\u2029',
      })[c]
  );
}

function renderConsentPage({ appId, appName, clientName, redirectHost, oauthParams }) {
  const safeAppName = escapeHtml(appName || appId);
  const safeClientName = escapeHtml(clientName || 'an MCP client');
  const destLine = redirectHost
    ? `<p class="dest">After you approve, you'll return to <b>${escapeHtml(redirectHost)}</b></p>`
    : '';
  const paramsJson = jsonForScriptBlock(oauthParams);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Connect ${safeAppName} — Olympus</title>
<script defer src="/__/firebase/init.js?useEmulator=true"></script>
<script type="module" src="/js/sign-in.js"></script>
<style>
  *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0e1a;color:#e0e0e0;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;
    min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1rem}
  .card{width:100%;max-width:420px;background:#111827;border:1px solid rgba(255,183,77,.2);
    border-radius:16px;padding:2.25rem 2rem;text-align:center}
  .icon{font-size:2.25rem;margin-bottom:.5rem}
  h1{font-size:1.4rem;letter-spacing:.06em;text-transform:uppercase;margin-bottom:.35rem;
    background:linear-gradient(135deg,#ffd54f,#ffb74d,#ff8a65);-webkit-background-clip:text;
    background-clip:text;-webkit-text-fill-color:transparent}
  .sub{font-size:.9rem;color:#90a4ae;font-style:italic;margin-bottom:1.5rem}
  .dest{font-size:.82rem;color:#6b7280;margin:-1rem 0 1.5rem}
  .dest b{color:#e0e0e0}
  .grant{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);
    border-radius:10px;padding:1rem;margin-bottom:1.5rem;font-size:.9rem;line-height:1.6;text-align:left}
  .grant b{color:#ffd54f}
  .form-group{margin-bottom:.85rem;text-align:left}
  label{display:block;font-size:.72rem;color:#9ca3af;text-transform:uppercase;
    letter-spacing:.08em;margin-bottom:.35rem}
  input{width:100%;padding:.7rem .9rem;font-size:.95rem;color:#e0e0e0;
    background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:8px;outline:none}
  input:focus{border-color:rgba(255,183,77,.5)}
  button{font-family:inherit;cursor:pointer;border:none;border-radius:8px}
  .btn-primary{width:100%;padding:.8rem;margin-top:.5rem;font-size:.95rem;font-weight:600;
    letter-spacing:.06em;text-transform:uppercase;color:#0a0e1a;
    background:linear-gradient(135deg,#ffd54f,#ffb74d,#ff8a65)}
  .btn-primary:disabled{opacity:.6;cursor:not-allowed}
  .btn-google{width:100%;padding:.7rem;margin-top:.75rem;font-size:.9rem;color:#e0e0e0;
    background:transparent;border:1px solid rgba(255,255,255,.15)}
  .btn-link{display:block;margin:.9rem auto 0;padding:0;font-size:.82rem;color:#90a4ae;
    background:none;text-decoration:underline}
  .notice{margin-top:1rem;padding:.7rem .9rem;font-size:.85rem;color:#a7f3d0;
    background:rgba(16,185,129,.1);border:1px solid rgba(16,185,129,.2);border-radius:8px;font-style:italic}
  .row{display:flex;gap:.75rem;margin-top:.5rem}
  .row button{flex:1;padding:.8rem;font-size:.9rem;font-weight:600;text-transform:uppercase;letter-spacing:.05em}
  .btn-deny{background:transparent;border:1px solid rgba(255,255,255,.15);color:#90a4ae}
  .who{font-size:.82rem;color:#6b7280;margin-bottom:1rem}
  .who b{color:#e0e0e0}
  .error{margin-top:1rem;padding:.7rem .9rem;font-size:.85rem;color:#fca5a5;
    background:rgba(220,38,38,.1);border:1px solid rgba(220,38,38,.2);border-radius:8px;font-style:italic}
  .hidden{display:none!important}
</style>
</head>
<body>
<div class="card">
  <div class="icon">&#128273;</div>
  <h1>Connect ${safeAppName}</h1>
  <p class="sub">${safeClientName} wants to connect to Olympus</p>
  ${destLine}

  <div class="grant">
    This will let the connected client access <b>${safeAppName}</b> in Olympus on your
    behalf, using your granted permissions. You can revoke access at any time.
  </div>

  <!-- Sign-in (shown when logged out) -->
  <div id="signin">
    <form id="login-form" novalidate>
      <div class="form-group">
        <label for="email">Email</label>
        <input id="email" type="email" autocomplete="email" placeholder="your@email.com" required />
      </div>
      <div class="form-group">
        <label for="password">Password</label>
        <input id="password" type="password" autocomplete="current-password" placeholder="Password" required />
      </div>
      <button class="btn-primary" id="signin-btn" type="submit">Sign in</button>
    </form>
    <button class="btn-google hidden" id="passkey-btn" type="button">Use a passkey</button>
    <button class="btn-google" id="google-btn" type="button">Continue with Google</button>
    <button class="btn-link" id="forgot-btn" type="button">Forgot your password?</button>
  </div>

  <!-- The second step, for accounts with an authenticator app (S-403) -->
  <form id="code-form" class="hidden" novalidate>
    <div class="form-group">
      <label for="code">Code from your authenticator app</label>
      <input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="6 digits" maxlength="7" required />
    </div>
    <button class="btn-primary" type="submit">Continue</button>
    <button class="btn-link" id="code-cancel" type="button">Start again</button>
  </form>

  <!-- Approval (shown when logged in) -->
  <div id="approve" class="hidden">
    <p class="who">Signed in as <b id="who-email"></b></p>
    <div class="row">
      <button class="btn-deny" id="deny-btn" type="button">Deny</button>
      <button class="btn-primary" id="approve-btn" type="button" style="margin-top:0">Approve</button>
    </div>
  </div>

  <div class="error hidden" id="error" role="alert"></div>
  <!-- An admin's connector, in a session without a passkey or a second step (S-406) -->
  <div class="hidden" id="stronger">
    <button class="btn-google" id="again-btn" type="button">Sign in again</button>
    <a class="btn-link" href="/account/" target="_blank" rel="noopener">Add one on your Account page</a>
  </div>
  <div class="notice hidden" id="notice" role="status"></div>
</div>

<script type="application/json" id="oauth-params">${paramsJson}</script>
<script>
  var OAUTH = JSON.parse(document.getElementById('oauth-params').textContent);
  var REDIRECT_URI = OAUTH.redirect_uri;

  document.addEventListener('DOMContentLoaded', function () {
    var signin = document.getElementById('signin');
    var approve = document.getElementById('approve');
    var whoEmail = document.getElementById('who-email');
    var errorBox = document.getElementById('error');
    var noticeBox = document.getElementById('notice');
    var signinBtn = document.getElementById('signin-btn');
    var codeForm = document.getElementById('code-form');

    var stronger = document.getElementById('stronger');

    function showError(msg) {
      noticeBox.classList.add('hidden');
      errorBox.textContent = msg;
      errorBox.classList.remove('hidden');
    }

    // Signed in: the shared sign-in reads who is here, and shows the approval.
    var sign = window.OlympusSignIn;
    sign.onAuthStateChanged(function (user) {
      if (user) {
        signin.classList.add('hidden');
        codeForm.classList.add('hidden');
        approve.classList.remove('hidden');
        whoEmail.textContent = user.email || user.uid;
      } else {
        approve.classList.add('hidden');
        signin.classList.remove('hidden');
      }
    });

    sign.attach({
      form: document.getElementById('login-form'),
      emailInput: document.getElementById('email'),
      passwordInput: document.getElementById('password'),
      googleButton: document.getElementById('google-btn'),
      forgotButton: document.getElementById('forgot-btn'),
      passkeyButton: document.getElementById('passkey-btn'),
      secondStep: {
        form: codeForm,
        input: document.getElementById('code'),
        cancelButton: document.getElementById('code-cancel'),
        show: function (on) {
          codeForm.classList.toggle('hidden', !on);
          signin.classList.toggle('hidden', on);
        },
      },
      ui: {
        error: showError,
        notice: function (text) {
          errorBox.classList.add('hidden');
          noticeBox.textContent = text;
          noticeBox.classList.remove('hidden');
        },
        clear: function () {
          errorBox.classList.add('hidden');
          noticeBox.classList.add('hidden');
        },
        busy: function (on) {
          signinBtn.disabled = on;
        },
      },
      // The page's own state observer above shows the approval: no reload.
      onSignedIn: function () { signinBtn.disabled = false; },
    });

    // Out, and the form above comes back: this time with a passkey or a code.
    document.getElementById('again-btn').addEventListener('click', function () {
      stronger.classList.add('hidden');
      errorBox.classList.add('hidden');
      sign.signOut().catch(function (err) { showError(err.message || 'Could not sign out.'); });
    });

    document.getElementById('deny-btn').addEventListener('click', function () {
      var url = new URL(REDIRECT_URI);
      url.searchParams.set('error', 'access_denied');
      if (OAUTH.state) url.searchParams.set('state', OAUTH.state);
      window.location.href = url.toString();
    });

    document.getElementById('approve-btn').addEventListener('click', function () {
      errorBox.classList.add('hidden');
      var btn = document.getElementById('approve-btn');
      btn.disabled = true;
      // Force a refresh: a cached ID token predates any app claim granted since
      // sign-in, and the server's entitlement check would wrongly refuse it.
      sign.getIdToken(true).then(function (idToken) {
        if (!idToken) throw new Error('Your session expired. Please sign in again.');
        var body = Object.assign({ idToken: idToken }, OAUTH);
        return fetch(window.location.pathname, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      }).then(function (res) {
        return res.json().then(function (data) { return { ok: res.ok, data: data }; });
      }).then(function (r) {
        if (r.ok && r.data.redirect) {
          window.location.href = r.data.redirect;
        } else {
          showError((r.data && (r.data.error_description || r.data.error)) || 'Authorization failed.');
          stronger.classList.toggle(
            'hidden',
            !(r.data && r.data.error === 'insufficient_user_authentication')
          );
          btn.disabled = false;
        }
      }).catch(function (err) {
        showError(err.message || 'Authorization failed.');
        btn.disabled = false;
      });
    });
  });
</script>
</body>
</html>`;
}

module.exports = { renderConsentPage };

// Strong sign-in for admins (S-406), as the pages see it: whether this session
// began with a passkey or used a second step, and the Grand Hall's nudge to
// add one. The server and the rules decide (functions/admin/strong.js has the
// same test); a page only shows the way.
//
//   OlympusStrong.isStrong(claims)       this session has what admin tools need
//   OlympusStrong.needsStrong(claims)    an admin of something, without it
//   OlympusStrong.inTheHall(user, ui)    after sign-in: an admin is sent to the
//                                        Account page, once; others are asked,
//                                        and "Not now" is good for a week

(function () {
  'use strict';

  const ACCOUNT = '/account/';
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

  const isStrong = (claims) =>
    claims.passkey === true || !!(claims.firebase && claims.firebase.sign_in_second_factor);

  const isAdmin = (claims) =>
    claims.admin === true || Object.values(claims.roles || {}).includes('admin');

  const needsStrong = (claims) => isAdmin(claims) && !isStrong(claims);

  function read(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  // Whether it was kept: storage can be blocked.
  function keep(key, value) {
    try {
      localStorage.setItem(key, value);
      return localStorage.getItem(key) === value;
    } catch {
      return false;
    }
  }

  // `ui.show(isAdmin, later)` and `ui.hide()` are the Hall's prompt; `ui.listPasskeys()`
  // resolves with the user's passkeys; `ui.go(url)` leaves the page.
  // `show` is also given the "Not now" to call.
  async function inTheHall(user, ui) {
    ui.hide();
    const { claims } = await user.getIdTokenResult();
    if (isStrong(claims)) return;

    // Once for each sign-in, and only when that can be remembered: the Hall
    // must never be a page an admin can't get back to.
    const sentKey = `olympus.strong.sent.${user.uid}`;
    const signIn = String(claims.auth_time);
    if (isAdmin(claims) && read(sentKey) !== signIn && keep(sentKey, signIn)) {
      ui.go(ACCOUNT);
      return;
    }

    const laterKey = `olympus.strong.later.${user.uid}`;
    const later = () => {
      keep(laterKey, String(Date.now()));
      ui.hide();
    };
    if (Date.now() - Number(read(laterKey)) < WEEK_MS) return;
    // An authenticator is asked for at every sign-in, so a session without one
    // has none; a passkey may be there and not have been used.
    if ((await ui.listPasskeys()).length) {
      later();
      return;
    }
    ui.show(isAdmin(claims), later);
  }

  window.OlympusStrong = { ACCOUNT, isStrong, isAdmin, needsStrong, inTheHall };
})();

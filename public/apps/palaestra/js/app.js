(function () {
  'use strict';

  // The Palaestra's start (planning/the-palaestra-design.md §9; P-102 / #957).
  // Three kinds of user: an app admin (`roles.palaestra` is 'admin'), a league
  // admin (named in a league's `admins`, known once leagues load) and a
  // player (`apps` has 'palaestra'). The `palaestra` claim opens the app; a
  // user without it is sent back to the Grand Hall. The rules enforce all of
  // it; the page only shapes what it shows.

  var Palaestra = window.Palaestra;
  var state = Palaestra.state;

  // The user's claims, from their token; and kept on the phone, so a reload
  // with no connection (or none that answers) and a token too old to refresh
  // still opens the page
  // (P-304). They only shape what is shown: the rules decide what is read,
  // and every write is a callable's, which checks the token afresh.
  // `strong` is whether the session may use the app admin's role (S-406): in
  // another its holder has what a player, or a league's admin, has.
  var CLAIMS_KEY = 'palaestra.claims.';
  function claimsOf(user) {
    return user.getIdTokenResult().then(
      function (token) {
        var claims = {
          apps: token.claims.apps || [],
          roles: token.claims.roles || {},
          strong: window.OlympusStrong.isStrong(token.claims),
        };
        try {
          window.localStorage.setItem(CLAIMS_KEY + user.uid, JSON.stringify(claims));
        } catch {
          // Storage blocked: nothing kept.
        }
        return claims;
      },
      function (err) {
        var kept = null;
        try {
          kept = JSON.parse(window.localStorage.getItem(CLAIMS_KEY + user.uid) || 'null');
        } catch {
          kept = null;
        }
        if (kept) return kept;
        throw err;
      }
    );
  }

  Palaestra.app = {
    init: function (user) {
      state.db = firebase.firestore();
      // Reads keep working with no connection: what was loaded stays (P-304,
      // MA7), in every tab at once. It must come before the first read; where
      // it can't be had (a private window, another tab without it), the page
      // reads from the network as before.
      if (typeof state.db.enablePersistence === 'function') {
        try {
          state.db.enablePersistence({ synchronizeTabs: true }).catch(function () {});
        } catch {
          // Already started: memory only.
        }
      }
      state.functions = firebase.functions();
      state.uid = user.uid;

      return claimsOf(user).then(function (claims) {
        var apps = Array.isArray(claims.apps) ? claims.apps : [];
        if (apps.indexOf('palaestra') === -1) {
          window.location.href = '/';
          return;
        }
        var roles = claims.roles && typeof claims.roles === 'object' ? claims.roles : {};
        var holdsRole = roles.palaestra === 'admin';
        state.roles.appAdmin = holdsRole && claims.strong === true;
        Palaestra.show(Palaestra.$('pal-weak-admin'), holdsRole && !state.roles.appAdmin);

        // The scorer's calls left on the phone, from before a reload, go now.
        Palaestra.outbox.start(user.uid);
        Palaestra.$('app-loading').classList.add('hidden');
        Palaestra.$('app-main').classList.remove('hidden');
        window.addEventListener('hashchange', Palaestra.route);
        ['pal-players-back', 'pal-leagues-back', 'pal-audit-back'].forEach(function (id) {
          Palaestra.$(id).addEventListener('click', function () {
            window.location.hash = '';
          });
        });
        document.querySelectorAll('[data-entry]').forEach(function (entry) {
          entry.addEventListener('click', function () {
            window.location.hash = '#' + entry.dataset.entry;
          });
        });
        return Palaestra.route();
      });
    },
  };
})();

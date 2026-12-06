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

  Palaestra.app = {
    init: function (user) {
      state.db = firebase.firestore();
      state.functions = firebase.functions();
      state.uid = user.uid;

      return user.getIdTokenResult().then(function (token) {
        var claims = token.claims || {};
        var apps = Array.isArray(claims.apps) ? claims.apps : [];
        if (apps.indexOf('palaestra') === -1) {
          window.location.href = '/';
          return;
        }
        var roles = claims.roles && typeof claims.roles === 'object' ? claims.roles : {};
        state.roles.appAdmin = roles.palaestra === 'admin';

        Palaestra.$('app-loading').classList.add('hidden');
        Palaestra.$('app-main').classList.remove('hidden');
        window.addEventListener('hashchange', Palaestra.route);
        ['pal-players-back', 'pal-leagues-back'].forEach(function (id) {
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

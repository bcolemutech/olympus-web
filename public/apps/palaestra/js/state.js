(function () {
  'use strict';

  // The Palaestra (planning/the-palaestra-design.md; P-102 / #957): handicapped
  // pool leagues. The page reads Firestore and nothing else writes to it: every
  // write is a callable's (§9), so the rules allow reads only.

  var Palaestra = (window.Palaestra = window.Palaestra || {});

  Palaestra.state = {
    db: null,
    functions: null, // the callables (§11)
    uid: null,
    // What the user may do (§9). `appAdmin` is the `palaestra` role of admin in
    // the token; a league admin is one named in a league's `admins`, which
    // each league in `leagues` says (`admin`), so it is known once they load.
    roles: { appAdmin: false },
    leagues: [], // the leagues the user is in or runs, by name
  };

  // The collections the page reads (§10).
  Palaestra.COLLECTIONS = {
    players: 'palaestra_players',
    leagues: 'palaestra_leagues',
    matches: 'palaestra_matches',
    tournaments: 'palaestra_tournaments',
    audit: 'palaestra_audit',
  };

  // ── Helpers ─────────────────────────────────────
  Palaestra.$ = function (id) {
    return document.getElementById(id);
  };

  Palaestra.el = function (tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };

  Palaestra.say = function (node, text) {
    node.textContent = text || '';
    node.classList.toggle('hidden', !text);
  };

  Palaestra.show = function (node, visible) {
    node.classList.toggle('hidden', !visible);
  };

  // The screens, by their address in the page: '' is home, '#players' the
  // Players screen (an app admin's). The address makes the browser's back
  // button work. A screen the user may not open is the home screen.
  Palaestra.route = function () {
    var wanted =
      window.location.hash === '#players' && Palaestra.state.roles.appAdmin ? 'players' : 'home';
    Palaestra.show(Palaestra.$('pal-home'), wanted === 'home');
    Palaestra.show(Palaestra.$('pal-players'), wanted === 'players');
    return wanted === 'players' ? Palaestra.players.show() : Palaestra.home.show();
  };
})();

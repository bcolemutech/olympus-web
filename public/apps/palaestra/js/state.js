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

  // A labelled field: the label, the input and an optional hint it points at.
  Palaestra.field = function (id, labelText, input, hint) {
    var wrap = Palaestra.el('div', 'pal-field');
    var label = Palaestra.el('label', 'pal-label', labelText);
    label.htmlFor = id;
    input.id = id;
    wrap.appendChild(label);
    wrap.appendChild(input);
    if (hint) {
      var note = Palaestra.el('p', 'pal-hint', hint);
      note.id = id + '-hint';
      input.setAttribute('aria-describedby', note.id);
      wrap.appendChild(note);
    }
    return wrap;
  };

  // An input of a type, with a value and attributes (limits first: a range
  // input clamps its value to the limits it has when the value is set).
  Palaestra.input = function (type, value, extra) {
    var input = Palaestra.el('input', 'pal-input');
    input.type = type;
    Object.keys(extra || {}).forEach(function (key) {
      input.setAttribute(key, extra[key]);
    });
    input.value = value === undefined || value === null ? '' : value;
    return input;
  };

  // Whether the browser says there is no connection (P-304). Only the live
  // scorer's racks and Finish wait for one (outbox.js); the rest say they need it.
  Palaestra.offline = function () {
    return !!(window.navigator && window.navigator.onLine === false);
  };

  // Runs a callable by name.
  Palaestra.call = function (name, data) {
    return Palaestra.state.functions.httpsCallable(name)(data);
  };

  // The screens, by their address in the page: '' is home, '#players' the
  // Players screen and '#leagues' the Leagues screen (an app admin's), and
  // '#audit' the Audit screen (P-403), '#league/<id>' a league's page, on its tab: '#league/<id>/players', and
  // on the Matches tab a match or the setup: '#league/<id>/matches/<matchId>'
  // or '.../matches/new' (P-205), the setup with an opponent chosen:
  // '.../matches/new/<playerId>', on the Tournaments tab '.../tournaments',
  // '.../tournaments/new', '.../tournaments/<id>' and '.../tournaments/<id>/<nodeId>'
  // (P-504), and on the Players tab a player's profile:
  // '#league/<id>/players/<playerId>' (P-206). The address makes the browser's back button
  // work. A screen the user may not open is the home screen; the rules decide
  // what a league lets them read.
  var LEAGUE_ID = /^[A-Za-z0-9_-]{1,128}$/;
  Palaestra.where = function () {
    var parts = window.location.hash.replace(/^#/, '').split('/');
    var admin = Palaestra.state.roles.appAdmin;
    if (parts[0] === 'players' && admin) return { screen: 'players' };
    if (parts[0] === 'leagues' && admin) return { screen: 'leagues' };
    if (parts[0] === 'audit' && admin) return { screen: 'audit' };
    if (parts[0] === 'league' && LEAGUE_ID.test(parts[1] || '')) {
      var deep = parts[2] === 'matches' || parts[2] === 'players' || parts[2] === 'tournaments';
      var sub = deep && LEAGUE_ID.test(parts[3] || '') ? parts[3] : '';
      var extra =
        ((parts[2] === 'matches' && sub === 'new') ||
          (parts[2] === 'tournaments' && sub && sub !== 'new')) &&
        LEAGUE_ID.test(parts[4] || '')
          ? parts[4]
          : '';
      return {
        screen: 'league',
        id: parts[1],
        tab: parts[2] || 'standings',
        sub: sub,
        extra: extra,
      };
    }
    return { screen: 'home' };
  };

  var SCREENS = {
    home: ['pal-home', 'home'],
    players: ['pal-players', 'players'],
    leagues: ['pal-leagues-page', 'leagues'],
    audit: ['pal-audit', 'audit'],
    league: ['pal-league', 'league'],
  };

  Palaestra.route = function () {
    var where = Palaestra.where();
    Object.keys(SCREENS).forEach(function (name) {
      Palaestra.show(Palaestra.$(SCREENS[name][0]), name === where.screen);
    });
    if (where.screen !== 'league' && Palaestra.league) Palaestra.league.forget();
    var module = Palaestra[SCREENS[where.screen][1]];
    return where.screen === 'league'
      ? module.show(where.id, where.tab, where.sub, where.extra)
      : module.show();
  };
})();

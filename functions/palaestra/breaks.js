/* global module, window, require */
(function () {
  'use strict';

  // Who breaks (planning/the-palaestra-design.md §6.1, §0 MA2, MA3, D2;
  // P-301 / #1014). A match keeps who breaks its first rack (`firstBreak`,
  // picked on the setup screen) and the league's break format as it was at
  // the start (`breakFormat`); who breaks every rack after that is worked out
  // here, never recorded unless the table did something else:
  //
  //   alternate  the players take turns: whoever didn't break the last rack
  //   winner     whoever won the last rack breaks
  //
  // A rack's recorded breaker (`brokeId`, from the stat sheet in P-302) wins
  // over the worked-out one, and the next rack follows from who really broke.
  // A match with no `firstBreak` (one started before P-301, or by the
  // connector without it) has no breakers: the functions return null.
  //
  // This file is the same, byte for byte, in functions/palaestra/breaks.js
  // and public/apps/palaestra/js/breaks.js (a test fails if the copies
  // differ), since functions/ deploys on its own: the scorer shows who
  // breaks by the very code the server checks a rack with.

  var config =
    typeof module === 'object' && module.exports && typeof require === 'function'
      ? require('./config')
      : window.Palaestra.config;

  var FORMATS = config.LEAGUE_LIMITS.breakFormats;

  // A break format a match can keep: the given one if it is known, otherwise
  // the default.
  function formatOf(value) {
    return FORMATS.indexOf(value) >= 0 ? value : config.DEFAULT_LEAGUE_SETTINGS.breakFormat;
  }

  function ids(match) {
    var list = match && match.playerIds;
    return Array.isArray(list) && list.length === 2 && list[0] !== list[1] ? list : null;
  }

  // Works through `games` ([{ winnerId, brokeId? }, ...], in rack order):
  // `{ broke: [who broke each of them], next: who breaks the rack after }`,
  // or null where the match doesn't say who broke first.
  function run(match, games) {
    var players = ids(match);
    if (!players || !match || players.indexOf(match.firstBreak) < 0) return null;
    var format = formatOf(match.breakFormat);
    var list = Array.isArray(games) ? games : [];
    var broke = [];
    var current = match.firstBreak;
    for (var i = 0; i < list.length; i++) {
      var game = list[i] || {};
      if (players.indexOf(game.brokeId) >= 0) current = game.brokeId;
      broke.push(current);
      var other = players[0] === current ? players[1] : players[0];
      current = format === 'winner' && players.indexOf(game.winnerId) >= 0 ? game.winnerId : other;
    }
    return { broke: broke, next: current };
  }

  // Who broke each of the games so far, in order.
  function breakers(match, games) {
    var r = run(match, games);
    return r ? r.broke : null;
  }

  // Who breaks the rack after these games ([] for the first rack).
  function next(match, games) {
    var r = run(match, games);
    return r ? r.next : null;
  }

  var api = Object.freeze({
    FORMATS: FORMATS,
    formatOf: formatOf,
    breakers: breakers,
    next: next,
  });

  if (typeof window !== 'undefined') {
    window.Palaestra = window.Palaestra || {};
    window.Palaestra.breaks = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();

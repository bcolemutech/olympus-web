/* global module, window, require */
(function () {
  'use strict';

  // Cycles (planning/the-palaestra-design.md §7.1, §7.2, §0 CY1, CY6, D7, D8;
  // P-401 / #1028). A league plays in cycles: in cycle n every pairing is
  // meant to be played n times. A pairing's `played` counts the cycles it is
  // settled for, by a match or a waiver, and what it still owes is
  //
  //   owed = currentCycle − played
  //
  //   2 or more  overdue: it owes a past cycle
  //   1          due: it owes this cycle
  //   0          ahead: settled for this cycle, and may be played one ahead
  //              (done instead at the league's cycle limit: nothing plays
  //              past it, CY6)
  //   below 0    done: played one ahead already, until the league catches up
  //
  // A player's `behind` is how many of their pairings are overdue. Only the
  // pairings between two of the league's current players count, here and in
  // the advance (CY1): a player who has left takes theirs out of the sums.
  //
  // The league moves on to the next cycle while at least `advanceThreshold`
  // of those pairings are settled for the cycle it is in, never past
  // `cycleLimit` (D8); one result can move it on more than once, since
  // pairings can be played ahead. The server advances by `advanceTo` inside
  // the writes that settle a pairing; the page shows the same sums.
  //
  // This file is the same, byte for byte, in functions/palaestra/cycles.js
  // and public/apps/palaestra/js/cycles.js (a test fails if the copies
  // differ), since functions/ deploys on its own (D2).

  var config =
    typeof module === 'object' && module.exports && typeof require === 'function'
      ? require('./config')
      : window.Palaestra.config;

  var STATES = ['overdue', 'due', 'ahead', 'done'];

  function settingsOf(league) {
    var given = (league && league.settings) || {};
    var out = {};
    Object.keys(config.DEFAULT_LEAGUE_SETTINGS).forEach(function (key) {
      out[key] = given[key] === undefined ? config.DEFAULT_LEAGUE_SETTINGS[key] : given[key];
    });
    return out;
  }

  // The cycle a league is in: 1 for a league that doesn't say.
  function cycleOf(league) {
    var c = league && league.currentCycle;
    return typeof c === 'number' && c >= 1 && c % 1 === 0 ? c : 1;
  }

  // The last cycle, or null for a league with no end.
  function limitOf(league) {
    var limit = settingsOf(league).cycleLimit;
    return typeof limit === 'number' && limit >= 1 ? limit : null;
  }

  function playedOf(pairing) {
    var n = pairing && pairing.played;
    return typeof n === 'number' && n > 0 ? n : 0;
  }

  // What a pairing still owes in the league's cycle (may be below 0).
  function owed(pairing, league) {
    return cycleOf(league) - playedOf(pairing);
  }

  // A pairing's state: 'overdue', 'due', 'ahead' or 'done'.
  function state(pairing, league) {
    var o = owed(pairing, league);
    if (o >= 2) return 'overdue';
    if (o === 1) return 'due';
    if (o === 0) {
      var limit = limitOf(league);
      return limit !== null && playedOf(pairing) >= limit ? 'done' : 'ahead';
    }
    return 'done';
  }

  // Whether a match may be started on the pairing now.
  function playable(pairing, league) {
    return state(pairing, league) !== 'done';
  }

  // Whether a pairing is between two of the league's current players.
  function current(pairing, league) {
    var ids = (league && league.playerIds) || [];
    return !!pairing && ids.indexOf(pairing.a) !== -1 && ids.indexOf(pairing.b) !== -1;
  }

  // Each current player's behind count: `{ [playerId]: n }`, 0 for everyone
  // with nothing overdue.
  function behind(league, pairings) {
    var out = {};
    ((league && league.playerIds) || []).forEach(function (id) {
      out[id] = 0;
    });
    (pairings || []).forEach(function (p) {
      if (!current(p, league) || state(p, league) !== 'overdue') return;
      out[p.a] += 1;
      out[p.b] += 1;
    });
    return out;
  }

  // How many pairings must be settled for the cycle to move on, of `total`.
  function needed(total, threshold) {
    // Without the float's dust: 0.75 of 4 is 3, not 3.0000000000000004.
    return Math.ceil(Math.round(threshold * total * 1e9) / 1e9);
  }

  // Settled current pairings for cycle `c`, and how many there are.
  function counts(league, pairings, c) {
    var total = 0;
    var settled = 0;
    (pairings || []).forEach(function (p) {
      if (!current(p, league)) return;
      total += 1;
      if (playedOf(p) >= c) settled += 1;
    });
    return { total: total, settled: settled };
  }

  // The cycle the league should be in, from the one it is in (never lower):
  // on while the threshold is met for the cycle it is in, up to the limit.
  // An archived league stays where it is.
  function advanceTo(league, pairings) {
    var c = cycleOf(league);
    if (league && league.status === 'archived') return c;
    var limit = limitOf(league);
    var threshold = settingsOf(league).advanceThreshold;
    for (;;) {
      if (limit !== null && c >= limit) return c;
      var n = counts(league, pairings, c);
      if (n.total === 0 || n.settled < needed(n.total, threshold)) return c;
      c += 1;
    }
  }

  // Where the league stands in its cycle, for the page and the connector:
  // the cycle, how many current pairings are settled for it, of how many,
  // as a share, how many it takes to move on, the limit, and whether every
  // cycle is played (at the limit, with every pairing settled for it).
  function progress(league, pairings) {
    var c = cycleOf(league);
    var limit = limitOf(league);
    var n = counts(league, pairings, c);
    var threshold = settingsOf(league).advanceThreshold;
    return {
      cycle: c,
      settled: n.settled,
      total: n.total,
      share: n.total ? n.settled / n.total : 0,
      threshold: threshold,
      needed: needed(n.total, threshold),
      limit: limit,
      complete: limit !== null && c >= limit && n.total > 0 && n.settled === n.total,
    };
  }

  // Why a pairing can't be played, in words, or '' if it can. `names` are
  // the two players' names, in the pairing's order (a, then b).
  function refusal(pairing, league, names) {
    if (playable(pairing, league)) return '';
    var who = (names && names.length === 2 ? names : [pairing.a, pairing.b]).join(' and ');
    var limit = limitOf(league);
    if (limit !== null && playedOf(pairing) >= limit) {
      return (
        who + ' have played all ' + limit + (limit === 1 ? ' cycle' : ' cycles') + ' of the league.'
      );
    }
    return (
      who +
      ' have played a cycle ahead already: they can play again once the league reaches cycle ' +
      playedOf(pairing) +
      '.'
    );
  }

  var api = {
    STATES: STATES,
    cycleOf: cycleOf,
    limitOf: limitOf,
    owed: owed,
    state: state,
    playable: playable,
    current: current,
    behind: behind,
    advanceTo: advanceTo,
    progress: progress,
    refusal: refusal,
  };

  if (typeof window !== 'undefined') {
    window.Palaestra = window.Palaestra || {};
    window.Palaestra.cycles = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();

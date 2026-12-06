/* global module, window, require */
(function () {
  'use strict';

  // The Palaestra's races (planning/the-palaestra-design.md §5; RA4, RA5, RA7,
  // D2; P-204 / #961): the games each player must win, `strong:weak`, from the
  // two players' ratings under a league's settings. The base race comes from
  // the pair's average rating, so weaker pairs play shorter races (500 vs 500
  // plays 5:5, 300 vs 300 plays 3:3); the gap then sets each player's target
  // so the weaker player's odds are as close to 50% as they can be without
  // going over. This file is the same, byte for byte, in
  // functions/palaestra/race.js (a test fails if the copies differ), since
  // functions/ deploys on its own: the settings screen's preview is worked out
  // by the very code the server locks a match's race with.

  var config =
    typeof module === 'object' && module.exports && typeof require === 'function'
      ? require('./config')
      : window.Palaestra.config;

  // Rating points that make 2:1 odds in a single game (§4.1).
  var SCALE = 100;

  // Under this, the weaker player's odds earn a warning (§5.1 step 6).
  var WARN_BELOW = 0.35;

  // The search's reach: a race's total length is within this many games of
  // twice the base (§5.1 step 4).
  var LENGTH_SLACK = 3;

  // The most a round bonus may add (a tournament's final adds 2 by default).
  var ROUND_BONUS_MAX = 5;

  // Two odds this close are equal, so the tie-break decides, the same on
  // every machine.
  var EPSILON = 1e-12;

  // The pairs of §5.2, for the settings screen's preview table.
  var PREVIEW_PAIRS = [
    [500, 500],
    [300, 300],
    [380, 330],
    [500, 400],
    [600, 400],
    [700, 450],
    [650, 300],
  ];

  function isRating(value) {
    return typeof value === 'number' && isFinite(value);
  }

  // The settings a race is worked out under: the league's over the defaults.
  function settingsOf(settings) {
    var d = config.DEFAULT_LEAGUE_SETTINGS;
    var s = settings || {};
    return {
      raceScale: isRating(s.raceScale) ? s.raceScale : d.raceScale,
      raceMin: isRating(s.raceMin) ? s.raceMin : d.raceMin,
      raceMax: isRating(s.raceMax) ? s.raceMax : d.raceMax,
    };
  }

  // The base race for two ratings (§5.1 step 1), before any round bonus:
  // clamp(round(avg / 100 × raceScale), raceMin, raceMax).
  function baseRace(ratingA, ratingB, settings) {
    var s = settingsOf(settings);
    var avg = (ratingA + ratingB) / 2;
    var base = Math.round((avg / SCALE) * s.raceScale);
    return Math.min(s.raceMax, Math.max(s.raceMin, base));
  }

  // The chance the stronger player wins one game (§5.1 step 2, §4.1).
  function gameOdds(strong, weak) {
    return 1 / (1 + Math.pow(2, -(strong - weak) / SCALE));
  }

  // The chance the stronger player, winning a game with chance p, gets to h
  // games before the weaker gets to l (§5.1 step 3):
  // Σ_{k=0}^{l-1} C(h-1+k, k) · p^h · (1-p)^k.
  function matchOdds(h, l, p) {
    var total = 0;
    var ways = 1; // C(h-1+k, k), built up one k at a time
    var ph = Math.pow(p, h);
    for (var k = 0; k < l; k++) {
      if (k > 0) ways = (ways * (h - 1 + k)) / k;
      total += ways * ph * Math.pow(1 - p, k);
    }
    return total;
  }

  // The race for two ratings, A's and B's (§5.1): `{ targets: [a, b], base,
  // roundBonus, ratings: [a, b], p, oddsWeaker, weaker, warning }`. `base` is
  // the clamped base race and `roundBonus` what a tournament round adds to it;
  // the search runs on their sum. `p` is the stronger player's chance in one
  // game and `oddsWeaker` the weaker player's chance in the match; `weaker` is
  // 0 or 1 (null for equal ratings, when both have even odds). `warning` is
  // true when the weaker player's odds are still under 35%.
  //
  // The candidates give the stronger player h ≥ length and the weaker
  // 2 ≤ l ≤ length, with h + l within 3 of twice the length; the one whose
  // weaker player's odds are closest to 50% without going over wins, and a tie
  // goes to the total closest to twice the length, then the shorter race.
  function race(ratingA, ratingB, options) {
    if (!isRating(ratingA) || !isRating(ratingB)) {
      throw new TypeError('A race needs two ratings.');
    }
    var opts = options || {};
    var bonus = opts.roundBonus === undefined || opts.roundBonus === null ? 0 : opts.roundBonus;
    if (!(typeof bonus === 'number' && bonus % 1 === 0 && bonus >= 0 && bonus <= ROUND_BONUS_MAX)) {
      throw new RangeError('A round bonus is a whole number from 0 to ' + ROUND_BONUS_MAX + '.');
    }
    var base = baseRace(ratingA, ratingB, opts.settings);
    var length = base + bonus;
    var aStronger = ratingA >= ratingB;
    var strong = aStronger ? ratingA : ratingB;
    var weak = aStronger ? ratingB : ratingA;
    var p = gameOdds(strong, weak);

    var best = null;
    var lMin = Math.min(2, length);
    for (var h = length; h <= 2 * length + LENGTH_SLACK - lMin; h++) {
      for (var l = lMin; l <= length; l++) {
        var off = Math.abs(h + l - 2 * length);
        if (off > LENGTH_SLACK) continue;
        var odds = 1 - matchOdds(h, l, p);
        if (odds > 0.5 + EPSILON) continue;
        var better =
          !best ||
          odds > best.odds + EPSILON ||
          (Math.abs(odds - best.odds) <= EPSILON &&
            (off < best.off || (off === best.off && h + l < best.h + best.l)));
        if (better) best = { h: h, l: l, odds: odds, off: off };
      }
    }

    var oddsWeaker = Math.min(0.5, best.odds);
    return {
      targets: aStronger ? [best.h, best.l] : [best.l, best.h],
      base: base,
      roundBonus: bonus,
      ratings: [ratingA, ratingB],
      p: p,
      oddsWeaker: oddsWeaker,
      weaker: ratingA === ratingB ? null : aStronger ? 1 : 0,
      warning: oddsWeaker < WARN_BELOW,
    };
  }

  // A race as a match keeps it (§10): each player's target under their id,
  // with the base, the round bonus, the ratings used by id, p and the weaker
  // player's odds.
  function forMatch(idA, idB, result) {
    var out = {};
    out[idA] = result.targets[0];
    out[idB] = result.targets[1];
    out.base = result.base;
    out.roundBonus = result.roundBonus;
    out.ratings = {};
    out.ratings[idA] = result.ratings[0];
    out.ratings[idB] = result.ratings[1];
    out.p = result.p;
    out.oddsWeaker = result.oddsWeaker;
    return out;
  }

  // A race in words, stronger first: "7:4".
  function label(result) {
    var t = result.targets;
    return result.weaker === 0 ? t[1] + ':' + t[0] : t[0] + ':' + t[1];
  }

  // Odds as a percentage to one place: "44.1%".
  function percent(odds) {
    return (Math.round(odds * 1000) / 10).toFixed(1) + '%';
  }

  var api = Object.freeze({
    SCALE: SCALE,
    WARN_BELOW: WARN_BELOW,
    LENGTH_SLACK: LENGTH_SLACK,
    ROUND_BONUS_MAX: ROUND_BONUS_MAX,
    PREVIEW_PAIRS: Object.freeze(
      PREVIEW_PAIRS.map(function (pair) {
        return Object.freeze(pair);
      })
    ),
    baseRace: baseRace,
    gameOdds: gameOdds,
    matchOdds: matchOdds,
    race: race,
    forMatch: forMatch,
    label: label,
    percent: percent,
  });

  if (typeof window !== 'undefined') {
    window.Palaestra = window.Palaestra || {};
    window.Palaestra.race = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();

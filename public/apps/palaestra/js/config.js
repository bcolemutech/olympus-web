/* global module, window */
(function () {
  'use strict';

  // The Palaestra's static config (planning/the-palaestra-design.md §4.3, §10;
  // P-102 / #957): the tiers, the rating engine's constants and the defaults
  // for a new league. This file is the same, byte for byte, in
  // functions/palaestra/config.js (a test fails if the copies differ), since
  // functions/ deploys on its own: the page shows what the server works out
  // from the very same numbers (D2). Changing a constant that the ratings
  // depend on (HALF_LIFE_DAYS, PRIOR_SIGMA, BR_WEIGHT) is a recompute.

  // The default starter rating of a new player (RA10): Tier 4, Pike.
  var DEFAULT_SEED = 400;

  // The lowest and highest seed an admin may give a player (P-201): the
  // seed slider's ends. Wider than the tiers, which run on without a floor or
  // a ceiling (§4.3).
  var SEED_MIN = 100;
  var SEED_MAX = 900;

  // Games before a player is established; until then the rating shown blends
  // the seed with the fit (RA6, §4.2).
  var PROVISIONAL_GAMES = 30;

  // A game's weight halves every this many days (RA9, §4.1).
  var HALF_LIFE_DAYS = 365;

  // The spread of the weak prior around a player's seed (§4.1).
  var PRIOR_SIGMA = 150;

  // A break-and-run weighs this many games for the runner's win and the
  // opponent's loss, where games are scored one by one (RA8).
  var BR_WEIGHT = 1.5;

  // The nine tiers, weakest first (RA3, §4.3). `min` is the lowest rating in
  // the tier, on the Fargo scale; the next tier's `min` is where it ends.
  var TIERS = [
    { tier: 1, name: 'Minnow', min: -Infinity, tagline: 'Just got in the water' },
    { tier: 2, name: 'Guppy', min: 300, tagline: 'Finding the pocket' },
    { tier: 3, name: 'Perch', min: 350, tagline: 'Making the easy ones' },
    { tier: 4, name: 'Pike', min: 400, tagline: 'Starting to bite' },
    { tier: 5, name: 'Barracuda', min: 450, tagline: 'Runs out the easy racks' },
    { tier: 6, name: 'Marlin', min: 500, tagline: 'Plays position on purpose' },
    { tier: 7, name: 'Hammerhead', min: 550, tagline: 'Dangerous from anywhere' },
    { tier: 8, name: 'Great White', min: 600, tagline: "Don't leave them a shot" },
    { tier: 9, name: 'Megalodon', min: 650, tagline: 'Ancient, apex, unbeatable' },
  ];

  // What a new league starts with (§5, §7, §10): the race two even players
  // play, the shorter race when both are at or below a rating, and the fewest
  // and most games any player races to (RA11: a Fargo race grid's 4/4, 3/3 at
  // or below 449, and 2 to 6); who breaks after the first rack, the share of pairings that moves the
  // cycle on, how many cycles behind is overdue, and the cycle limit (null
  // for an open-ended league).
  var DEFAULT_LEAGUE_SETTINGS = {
    raceBase: 4,
    raceShort: 3,
    raceShortAtOrBelow: 449,
    raceMin: 2,
    raceMax: 6,
    breakFormat: 'alternate',
    advanceThreshold: 0.75,
    overdueThreshold: 2,
    cycleLimit: null,
  };

  // The race bonus a tournament round adds to the base race (§8.1, TO3): none
  // in the early rounds, one in the semifinals, two in the final.
  var DEFAULT_ROUND_BONUSES = { early: 0, semifinals: 1, finals: 2 };

  // What a league's settings may be (P-202): the ends of each number, and the
  // formats of break after the first rack (§6.1). A league has at most
  // `maxPlayers`, which keeps its pairings, one for every two of them, to a few
  // thousand. The settings screen's inputs and the server's checks read these.
  // What the live scorer may mark on a rack (P-302; §6.2): a break-and-run
  // and the money ball on the break are the rack's winner's, who broke it; a
  // scratch on the money ball is its loser's. A break-and-run weighs
  // BR_WEIGHT in the fit (RA8).
  var GAME_FLAGS = ['breakAndRun', 'breakIn', 'moneyScratch'];

  var LEAGUE_LIMITS = {
    raceBase: { min: 2, max: 15 },
    raceShort: { min: 2, max: 15 },
    raceShortAtOrBelow: { min: SEED_MIN, max: SEED_MAX },
    raceMin: { min: 2, max: 15 },
    raceMax: { min: 2, max: 15 },
    advanceThreshold: { min: 0.5, max: 1 },
    overdueThreshold: { min: 1, max: 10 },
    cycleLimit: { min: 1, max: 100 },
    maxPlayers: 64,
    maxAdmins: 20,
    breakFormats: ['alternate', 'winner'],
  };

  // The tier a rating falls in: the strongest tier whose `min` it reaches, so
  // 299 is Tier 1 and 300 Tier 2, 649 Tier 8 and 650 Tier 9. A rating can be
  // fractional (the shown rating blends the seed and the fit); anything that
  // isn't a number has no tier.
  function tierFor(rating) {
    if (typeof rating !== 'number' || Number.isNaN(rating)) return null;
    var found = TIERS[0];
    for (var i = 1; i < TIERS.length; i++) {
      if (rating >= TIERS[i].min) found = TIERS[i];
    }
    return found;
  }

  function freeze(value) {
    if (value && typeof value === 'object') {
      Object.keys(value).forEach(function (key) {
        freeze(value[key]);
      });
      Object.freeze(value);
    }
    return value;
  }

  var api = freeze({
    DEFAULT_SEED: DEFAULT_SEED,
    SEED_MIN: SEED_MIN,
    SEED_MAX: SEED_MAX,
    PROVISIONAL_GAMES: PROVISIONAL_GAMES,
    HALF_LIFE_DAYS: HALF_LIFE_DAYS,
    PRIOR_SIGMA: PRIOR_SIGMA,
    BR_WEIGHT: BR_WEIGHT,
    TIERS: TIERS,
    DEFAULT_LEAGUE_SETTINGS: DEFAULT_LEAGUE_SETTINGS,
    DEFAULT_ROUND_BONUSES: DEFAULT_ROUND_BONUSES,
    LEAGUE_LIMITS: LEAGUE_LIMITS,
    GAME_FLAGS: GAME_FLAGS,
    tierFor: tierFor,
  });

  if (typeof window !== 'undefined') {
    window.Palaestra = window.Palaestra || {};
    window.Palaestra.config = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})();

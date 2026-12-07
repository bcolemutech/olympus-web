'use strict';

/**
 * The Palaestra's static config (planning/the-palaestra-design.md §4.3, §10,
 * D2; P-102 / #957): the tiers and where they begin and end, the constants
 * the rating engine depends on, a league's defaults, and the page's and the
 * server's copies being the same bytes.
 *
 * Run: cd tests && npx jest palaestra-config --verbose
 */

const fs = require('fs');
const path = require('path');

const config = require('../functions/palaestra/config');

describe('the page’s and the server’s copies', () => {
  test('config.js is identical, byte for byte', () => {
    const served = fs.readFileSync(
      path.join(__dirname, '../public/apps/palaestra/js/config.js'),
      'utf8'
    );
    const server = fs.readFileSync(
      path.join(__dirname, '../functions/palaestra/config.js'),
      'utf8'
    );
    expect(server).toBe(served);
  });

  test('the page’s copy reads in a browser the same as on the server', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../public/apps/palaestra/js/config.js'),
      'utf8'
    );
    const window = {};
    new Function('window', source)(window);
    expect(window.Palaestra.config.tierFor(450).name).toBe('Barracuda');
    expect(window.Palaestra.config.DEFAULT_SEED).toBe(config.DEFAULT_SEED);
  });
});

describe('the constants', () => {
  test('are the design’s (RA6, RA8, RA9, RA10, §4.1)', () => {
    expect(config.DEFAULT_SEED).toBe(400);
    expect(config.PROVISIONAL_GAMES).toBe(30);
    // The seed slider's ends (P-201): the default sits inside them, and so does every tier boundary.
    expect(config.SEED_MIN).toBe(100);
    expect(config.SEED_MAX).toBe(900);
    expect(config.DEFAULT_SEED).toBeGreaterThan(config.SEED_MIN);
    expect(config.DEFAULT_SEED).toBeLessThan(config.SEED_MAX);
    expect(config.HALF_LIFE_DAYS).toBe(365);
    expect(config.PRIOR_SIGMA).toBe(150);
    expect(config.BR_WEIGHT).toBe(1.5);
  });

  test('a league starts with the design’s defaults (§5.1, §7, RA11)', () => {
    expect(config.DEFAULT_LEAGUE_SETTINGS).toEqual({
      raceBase: 4,
      raceShort: 3,
      raceShortAtOrBelow: 449,
      raceMin: 2,
      raceMax: 6,
      breakFormat: 'alternate',
      advanceThreshold: 0.75,
      overdueThreshold: 2,
      cycleLimit: null,
    });
  });

  test('a league’s settings have limits, and the defaults are inside them (P-202)', () => {
    const L = config.LEAGUE_LIMITS;
    const d = config.DEFAULT_LEAGUE_SETTINGS;
    expect(L.raceBase).toEqual({ min: 2, max: 15 });
    expect(L.raceShort).toEqual({ min: 2, max: 15 });
    expect(L.raceShortAtOrBelow).toEqual({ min: config.SEED_MIN, max: config.SEED_MAX });
    expect(L.raceMin).toEqual({ min: 2, max: 15 });
    expect(L.raceMax).toEqual({ min: 2, max: 15 });
    expect(L.advanceThreshold).toEqual({ min: 0.5, max: 1 });
    expect(L.overdueThreshold).toEqual({ min: 1, max: 10 });
    expect(L.cycleLimit).toEqual({ min: 1, max: 100 });
    expect(L.maxPlayers).toBe(64);
    expect(L.maxAdmins).toBe(20);
    expect(L.breakFormats).toEqual(['alternate', 'winner']);
    const numbers = ['raceBase', 'raceShort', 'raceShortAtOrBelow', 'raceMin', 'raceMax'];
    for (const key of [...numbers, 'advanceThreshold', 'overdueThreshold']) {
      expect(d[key]).toBeGreaterThanOrEqual(L[key].min);
      expect(d[key]).toBeLessThanOrEqual(L[key].max);
    }
    expect(L.breakFormats).toContain(d.breakFormat);
    // In order: the shortest, the shorter race, the race, the longest.
    expect(d.raceMin <= d.raceShort && d.raceShort <= d.raceBase).toBe(true);
    expect(d.raceBase <= d.raceMax).toBe(true);
    expect(Object.isFrozen(L)).toBe(true);
    expect(Object.isFrozen(L.breakFormats)).toBe(true);
  });

  test('the round bonuses are none early, one in the semifinals, two in the final (§8.1)', () => {
    expect(config.DEFAULT_ROUND_BONUSES).toEqual({ early: 0, semifinals: 1, finals: 2 });
  });

  test('can’t be changed by a caller', () => {
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.TIERS)).toBe(true);
    expect(Object.isFrozen(config.TIERS[0])).toBe(true);
    expect(Object.isFrozen(config.DEFAULT_LEAGUE_SETTINGS)).toBe(true);
    expect(Object.isFrozen(config.DEFAULT_ROUND_BONUSES)).toBe(true);
  });
});

describe('the tiers (§4.3)', () => {
  test('are the nine, with their names and taglines', () => {
    expect(config.TIERS.map((t) => [t.tier, t.name, t.tagline])).toEqual([
      [1, 'Minnow', 'Just got in the water'],
      [2, 'Guppy', 'Finding the pocket'],
      [3, 'Perch', 'Making the easy ones'],
      [4, 'Pike', 'Starting to bite'],
      [5, 'Barracuda', 'Runs out the easy racks'],
      [6, 'Marlin', 'Plays position on purpose'],
      [7, 'Hammerhead', 'Dangerous from anywhere'],
      [8, 'Great White', "Don't leave them a shot"],
      [9, 'Megalodon', 'Ancient, apex, unbeatable'],
    ]);
  });

  test('begin at 300, 350, … 650, each 50 above the last', () => {
    expect(config.TIERS.slice(1).map((t) => t.min)).toEqual([
      300, 350, 400, 450, 500, 550, 600, 650,
    ]);
  });

  test('the default seed is Tier 4, Pike (RA10)', () => {
    expect(config.tierFor(config.DEFAULT_SEED)).toMatchObject({ tier: 4, name: 'Pike' });
  });
});

describe('tierFor', () => {
  test.each([
    [299, 1, 'Minnow'],
    [300, 2, 'Guppy'],
    [349, 2, 'Guppy'],
    [350, 3, 'Perch'],
    [399, 3, 'Perch'],
    [400, 4, 'Pike'],
    [449, 4, 'Pike'],
    [450, 5, 'Barracuda'],
    [499, 5, 'Barracuda'],
    [500, 6, 'Marlin'],
    [549, 6, 'Marlin'],
    [550, 7, 'Hammerhead'],
    [599, 7, 'Hammerhead'],
    [600, 8, 'Great White'],
    [649, 8, 'Great White'],
    [650, 9, 'Megalodon'],
  ])('%d is Tier %d, %s', (rating, tier, name) => {
    expect(config.tierFor(rating)).toMatchObject({ tier, name });
  });

  test('puts a fractional rating in the tier below the next boundary', () => {
    expect(config.tierFor(299.99).tier).toBe(1);
    expect(config.tierFor(649.5).tier).toBe(8);
    expect(config.tierFor(649.5).name).toBe('Great White');
  });

  test('has no floor or ceiling: below the scale is a Minnow, above it a Megalodon', () => {
    expect(config.tierFor(0).tier).toBe(1);
    expect(config.tierFor(-50).tier).toBe(1);
    expect(config.tierFor(-Infinity).tier).toBe(1);
    expect(config.tierFor(900).tier).toBe(9);
    expect(config.tierFor(Infinity).tier).toBe(9);
  });

  test('gives nothing for what is not a rating', () => {
    expect(config.tierFor(NaN)).toBeNull();
    expect(config.tierFor(undefined)).toBeNull();
    expect(config.tierFor(null)).toBeNull();
    expect(config.tierFor('450')).toBeNull();
  });
});

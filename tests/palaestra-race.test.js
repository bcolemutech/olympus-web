'use strict';

/**
 * The Palaestra's races (planning/the-palaestra-design.md §5; RA4, RA5, D2;
 * P-204 / #961): race.js, pure, in both its copies (the server's, required,
 * and the page's, read as a browser would after config.js). Every row of §5.2
 * with its odds, the 35% warning, clamping at the shortest and longest race, a
 * round bonus lengthening the race, a different race scale, the odds' sums,
 * the tie-break and the shape a match keeps.
 *
 * Run: cd tests && npx jest palaestra-race --verbose
 */

const fs = require('fs');
const path = require('path');

const SERVED = path.join(__dirname, '../public/apps/palaestra/js');
const SERVER = path.join(__dirname, '../functions/palaestra');

// The page's copy, loaded as the page loads it: config.js, then race.js, on a window.
function pageCopy() {
  const window = {};
  for (const file of ['config.js', 'race.js']) {
    new Function('window', fs.readFileSync(path.join(SERVED, file), 'utf8'))(window);
  }
  return window.Palaestra.race;
}

test('race.js is identical, byte for byte, in the page and on the server', () => {
  expect(fs.readFileSync(path.join(SERVER, 'race.js'), 'utf8')).toBe(
    fs.readFileSync(path.join(SERVED, 'race.js'), 'utf8')
  );
});

describe.each([
  ['the server’s copy', () => require('../functions/palaestra/race')],
  ['the page’s copy', pageCopy],
])('%s', (_name, load) => {
  const races = load();
  const { race, baseRace, matchOdds, gameOdds, label, percent, forMatch } = races;

  // §5.2, default settings: [stronger, weaker, base, race, weaker player's odds, warning]
  const PLAN = [
    [500, 500, 5, '5:5', 0.5, false],
    [300, 300, 3, '3:3', 0.5, false],
    [380, 330, 4, '4:3', 0.485, false],
    [500, 400, 5, '7:4', 0.441, false],
    [600, 400, 5, '7:2', 0.497, false],
    [700, 450, 6, '9:2', 0.457, false],
    [650, 300, 5, '11:2', 0.254, true],
  ];

  test.each(PLAN)('%i vs %i: base %i, %s, the weaker at %f', (a, b, base, text, odds, warn) => {
    const r = race(a, b);
    expect(r.base).toBe(base);
    expect(r.roundBonus).toBe(0);
    expect(label(r)).toBe(text);
    expect(r.oddsWeaker).toBeCloseTo(odds, 3);
    expect(percent(r.oddsWeaker)).toBe(`${(odds * 100).toFixed(1)}%`);
    expect(r.oddsWeaker).toBeLessThanOrEqual(0.5);
    expect(r.warning).toBe(warn);
    expect(r.ratings).toEqual([a, b]);
    expect(r.p).toBeCloseTo(gameOdds(a, b), 12);
    // The stronger player is A here, so A's target comes first.
    expect(r.targets.join(':')).toBe(text);
    expect(r.weaker).toBe(a === b ? null : 1);
  });

  test('the plan is the settings screen’s preview pairs', () => {
    expect(races.PREVIEW_PAIRS.map((p) => [...p])).toEqual(PLAN.map(([a, b]) => [a, b]));
  });

  test('which side is stronger only swaps the targets', () => {
    const r = race(400, 500);
    expect(r.targets).toEqual([4, 7]);
    expect(r.weaker).toBe(0);
    expect(label(r)).toBe('7:4');
    expect(r.oddsWeaker).toBeCloseTo(race(500, 400).oddsWeaker, 12);
  });

  test('the base race comes from the average, rounded, and its targets sum near twice it', () => {
    expect(baseRace(500, 400)).toBe(5); // 450 rounds up
    expect(baseRace(440, 440)).toBe(4);
    expect(baseRace(460, 440)).toBe(5);
    for (const [a, b] of races.PREVIEW_PAIRS) {
      const r = race(a, b);
      expect(r.targets[0]).toBeGreaterThanOrEqual(r.base);
      expect(r.targets[1]).toBeGreaterThanOrEqual(2);
      expect(Math.abs(r.targets[0] + r.targets[1] - 2 * r.base)).toBeLessThanOrEqual(3);
    }
  });

  test('clamped at the shortest race', () => {
    expect(baseRace(150, 150)).toBe(2);
    expect(race(150, 150).targets).toEqual([2, 2]);
    expect(race(300, 300, { settings: { raceMin: 4 } }).targets).toEqual([4, 4]);
    expect(race(300, 300, { settings: { raceMin: 4 } }).base).toBe(4);
  });

  test('clamped at the longest race', () => {
    expect(baseRace(950, 950)).toBe(9);
    expect(race(950, 950).targets).toEqual([9, 9]);
    const capped = race(700, 700, { settings: { raceMax: 6 } });
    expect(capped.base).toBe(6);
    expect(capped.targets).toEqual([6, 6]);
  });

  test('a round bonus lengthens the race, and the base stays as it was', () => {
    const r = race(500, 500, { roundBonus: 2 });
    expect(r.base).toBe(5);
    expect(r.roundBonus).toBe(2);
    expect(r.targets).toEqual([7, 7]);
    // With a gap, the race is searched around the longer length.
    const gap = race(500, 400, { roundBonus: 1 });
    expect(gap.base).toBe(5);
    expect(gap.targets[0]).toBeGreaterThanOrEqual(6);
    expect(gap.targets[0] + gap.targets[1]).toBeGreaterThan(7 + 4);
    expect(gap.oddsWeaker).toBeLessThanOrEqual(0.5);
    // A bonus goes past the longest race.
    expect(race(950, 950, { roundBonus: 2 }).targets).toEqual([11, 11]);
    // It is a whole number from 0 to 5.
    expect(() => race(500, 500, { roundBonus: -1 })).toThrow(RangeError);
    expect(() => race(500, 500, { roundBonus: 1.5 })).toThrow(RangeError);
    expect(() => race(500, 500, { roundBonus: races.ROUND_BONUS_MAX + 1 })).toThrow(RangeError);
    expect(race(500, 500, { roundBonus: null }).roundBonus).toBe(0);
  });

  test('a different race scale', () => {
    // 500 vs 500 at 1.4 is round(7.0) = 7; 300 vs 300 at 0.5 is round(1.5) = 2.
    expect(race(500, 500, { settings: { raceScale: 1.4 } }).targets).toEqual([7, 7]);
    expect(race(300, 300, { settings: { raceScale: 0.5 } }).targets).toEqual([2, 2]);
    const longer = race(500, 400, { settings: { raceScale: 1.5 } });
    expect(longer.base).toBe(7); // round(6.75)
    expect(longer.targets[0] + longer.targets[1]).toBeGreaterThan(11);
    // Settings not given are the defaults.
    expect(race(500, 400, { settings: {} })).toEqual(race(500, 400));
  });

  test('match odds: the sum of §5.1 step 3', () => {
    expect(matchOdds(5, 5, 0.5)).toBeCloseTo(0.5, 12);
    expect(matchOdds(1, 1, 0.7)).toBeCloseTo(0.7, 12);
    // 2:1: the stronger must win the first two games, before the weaker wins one.
    expect(matchOdds(2, 1, 0.6)).toBeCloseTo(0.36, 12);
    // 2:2 is the best of 3: p² + 2p²(1−p).
    expect(matchOdds(2, 2, 0.6)).toBeCloseTo(0.36 + 2 * 0.36 * 0.4, 12);
  });

  test('the weaker player’s odds are the best not over 50% among the candidates', () => {
    const r = race(500, 400);
    const p = r.p;
    let best = 0;
    for (let h = 5; h <= 11; h++) {
      for (let l = 2; l <= 5; l++) {
        if (Math.abs(h + l - 10) > 3) continue;
        const w = 1 - matchOdds(h, l, p);
        if (w <= 0.5 && w > best) best = w;
      }
    }
    expect(r.oddsWeaker).toBeCloseTo(best, 12);
  });

  test('equal ratings play the base race, even', () => {
    const r = race(420.5, 420.5);
    expect(r.targets).toEqual([4, 4]);
    expect(r.weaker).toBeNull();
    expect(r.oddsWeaker).toBe(0.5);
    expect(r.warning).toBe(false);
  });

  test('a race needs two ratings', () => {
    expect(() => race(500)).toThrow(TypeError);
    expect(() => race('500', 400)).toThrow(TypeError);
    expect(() => race(NaN, 400)).toThrow(TypeError);
  });

  test('a match keeps the race by player id (§10)', () => {
    expect(forMatch('ann', 'bob', race(400, 500))).toEqual({
      ann: 4,
      bob: 7,
      base: 5,
      roundBonus: 0,
      ratings: { ann: 400, bob: 500 },
      p: gameOdds(500, 400),
      oddsWeaker: race(400, 500).oddsWeaker,
    });
  });

  test('is frozen', () => {
    expect(Object.isFrozen(races)).toBe(true);
    expect(Object.isFrozen(races.PREVIEW_PAIRS[0])).toBe(true);
  });
});

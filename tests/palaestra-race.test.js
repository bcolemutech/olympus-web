'use strict';

/**
 * The Palaestra's races (planning/the-palaestra-design.md §5; RA11, D2;
 * P-204 / #961): race.js, pure, in both its copies (the server's, required,
 * and the page's, read as a browser would after config.js). Every row of §5.2
 * with its odds, the 35% warning, the shorter race for two players at or below
 * 449, every target between the shortest and longest race (2 to 6), a round
 * bonus lengthening the race, other settings, the odds' sums, the best
 * candidate by brute force and the shape a match keeps.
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
  const { race, baseRace, isShort, matchOdds, gameOdds, label, percent, forMatch } = races;

  // §5.2, default settings: [stronger, weaker, base, race, weaker player's odds, warning]
  const PLAN = [
    [500, 500, 4, '4:4', 0.5, false],
    [520, 480, 4, '5:4', 0.479, false],
    [560, 480, 4, '6:4', 0.428, false],
    [600, 500, 4, '5:3', 0.429, false],
    [650, 500, 4, '5:2', 0.492, false],
    [650, 300, 4, '6:2', 0.105, true],
    [440, 410, 3, '3:3', 0.404, false],
    [440, 380, 3, '4:3', 0.45, false],
    [440, 300, 3, '4:2', 0.419, false],
    [300, 300, 3, '3:3', 0.5, false],
  ];

  test.each(PLAN)('%i vs %i: base %i, %s, the weaker at %f', (a, b, base, text, odds, warn) => {
    const r = race(a, b);
    expect(r.base).toBe(base);
    expect(r.short).toBe(base === 3);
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
    const r = race(500, 600);
    expect(r.targets).toEqual([3, 5]);
    expect(r.weaker).toBe(0);
    expect(label(r)).toBe('5:3');
    expect(r.oddsWeaker).toBeCloseTo(race(600, 500).oddsWeaker, 12);
  });

  test('the shorter race is for two players both at or below 449, as shown', () => {
    expect(isShort(449, 300)).toBe(true);
    expect(isShort(449.4, 449.4)).toBe(true); // shown as 449
    expect(isShort(449.5, 300)).toBe(false); // shown as 450
    expect(isShort(450, 300)).toBe(false);
    expect(baseRace(449, 449)).toBe(3);
    expect(baseRace(450, 449)).toBe(4);
    expect(baseRace(800, 800)).toBe(4);
    expect(baseRace(100, 100)).toBe(3);
    // Its rating, and the races themselves, are league settings.
    expect(baseRace(500, 480, { raceShortAtOrBelow: 500 })).toBe(3);
    expect(baseRace(440, 400, { raceShortAtOrBelow: 400 })).toBe(4);
    expect(baseRace(300, 300, { raceShort: 2 })).toBe(2);
    expect(baseRace(500, 500, { raceBase: 5 })).toBe(5);
    // Setting the shorter race to the race turns it off.
    expect(race(300, 300, { settings: { raceShort: 4 } }).targets).toEqual([4, 4]);
  });

  test('no player races to fewer than 2 or more than 6', () => {
    for (let strong = 100; strong <= 900; strong += 10) {
      for (let weak = 100; weak <= strong; weak += 10) {
        const r = race(strong, weak);
        for (const t of r.targets) {
          expect(t).toBeGreaterThanOrEqual(2);
          expect(t).toBeLessThanOrEqual(6);
        }
        expect(r.targets[0]).toBeGreaterThanOrEqual(r.base);
        expect(r.targets[1]).toBeLessThanOrEqual(r.base);
        expect(r.oddsWeaker).toBeLessThanOrEqual(0.5);
        expect(r.warning).toBe(r.oddsWeaker < 0.35);
      }
    }
    // The biggest gaps all play the longest race against the shortest.
    expect(label(race(900, 100))).toBe('6:2');
    expect(race(900, 100).warning).toBe(true);
  });

  test('the shortest and longest race are league settings', () => {
    expect(label(race(650, 300, { settings: { raceMin: 3 } }))).toBe('6:3');
    expect(label(race(650, 300, { settings: { raceMax: 9 } }))).toBe('9:2');
    const capped = race(560, 480, { settings: { raceMax: 4 } });
    expect(label(capped)).toBe('4:3');
    // A base outside them is kept inside.
    expect(race(500, 500, { settings: { raceBase: 8 } }).targets).toEqual([6, 6]);
    expect(race(300, 300, { settings: { raceMin: 4, raceBase: 4 } }).targets).toEqual([4, 4]);
  });

  test('a round bonus lengthens the race and the longest race, and the base stays as it was', () => {
    const r = race(500, 500, { roundBonus: 2 });
    expect(r.base).toBe(4);
    expect(r.roundBonus).toBe(2);
    expect(r.targets).toEqual([6, 6]);
    // With a gap, the race is searched around the longer length, up to 6 + 2.
    const gap = race(650, 300, { roundBonus: 2 });
    expect(gap.base).toBe(4);
    expect(label(gap)).toBe('8:2');
    const semi = race(600, 500, { roundBonus: 1 });
    expect(semi.targets[0]).toBeGreaterThanOrEqual(5);
    expect(semi.targets[0]).toBeLessThanOrEqual(7);
    expect(semi.targets[0] + semi.targets[1]).toBeGreaterThan(5 + 3);
    expect(semi.oddsWeaker).toBeLessThanOrEqual(0.5);
    // It is a whole number from 0 to 5.
    expect(() => race(500, 500, { roundBonus: -1 })).toThrow(RangeError);
    expect(() => race(500, 500, { roundBonus: 1.5 })).toThrow(RangeError);
    expect(() => race(500, 500, { roundBonus: races.ROUND_BONUS_MAX + 1 })).toThrow(RangeError);
    expect(race(500, 500, { roundBonus: null }).roundBonus).toBe(0);
  });

  test('settings not given are the defaults', () => {
    expect(race(500, 400, { settings: {} })).toEqual(race(500, 400));
    expect(race(500, 400, { settings: { raceScale: 3 } })).toEqual(race(500, 400));
  });

  test('match odds: the sum of §5.1 step 2', () => {
    expect(matchOdds(5, 5, 0.5)).toBeCloseTo(0.5, 12);
    expect(matchOdds(1, 1, 0.7)).toBeCloseTo(0.7, 12);
    // 2:1: the stronger must win the first two games, before the weaker wins one.
    expect(matchOdds(2, 1, 0.6)).toBeCloseTo(0.36, 12);
    // 2:2 is the best of 3: p² + 2p²(1−p).
    expect(matchOdds(2, 2, 0.6)).toBeCloseTo(0.36 + 2 * 0.36 * 0.4, 12);
  });

  test('the weaker player’s odds are the best not over 50% among the candidates', () => {
    for (const [a, b] of [
      [560, 480],
      [600, 500],
      [440, 380],
    ]) {
      const r = race(a, b);
      let best = 0;
      for (let h = r.base; h <= 6; h++) {
        for (let l = 2; l <= r.base; l++) {
          const w = 1 - matchOdds(h, l, r.p);
          if (w <= 0.5 && w > best) best = w;
        }
      }
      expect(r.oddsWeaker).toBeCloseTo(best, 12);
    }
  });

  test('equal ratings play the base race, even', () => {
    const r = race(520.5, 520.5);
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
    expect(forMatch('ann', 'bob', race(500, 600))).toEqual({
      ann: 3,
      bob: 5,
      base: 4,
      roundBonus: 0,
      ratings: { ann: 500, bob: 600 },
      p: gameOdds(600, 500),
      oddsWeaker: race(500, 600).oddsWeaker,
    });
  });

  test('is frozen', () => {
    expect(Object.isFrozen(races)).toBe(true);
    expect(Object.isFrozen(races.PREVIEW_PAIRS[0])).toBe(true);
  });
});

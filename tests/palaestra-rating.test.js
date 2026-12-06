'use strict';

/**
 * The Palaestra's rating engine (planning/the-palaestra-design.md §4; RA2, RA6,
 * RA8, RA9, RA10, LG7; P-203 / #960): functions/palaestra/rating.js, pure.
 * Bradley–Terry on the base-2 scale with a prior on each seed, fitted over
 * every final match: equal records end equal, 2:1 over many games is about 100
 * apart, a player with no wins stays finite, a year-old game weighs half, a
 * break-and-run weighs 1.5 games, voids and forfeits change nothing, the
 * seed's blend at 0, 15 and 30 games, and a small league's values checked by
 * hand.
 *
 * Run: cd tests && npx jest palaestra-rating --verbose
 */

const rating = require('../functions/palaestra/rating');
const config = require('../functions/palaestra/config');

const { fit, gameOdds, decay, shown, gamesOf } = rating;
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 6);

// A final match, a played `ageDays` ago, scored sa to sb.
const match = (a, b, sa, sb, over = {}) => ({
  status: 'final',
  playerIds: [a, b],
  score: { [a]: sa, [b]: sb },
  finalAt: NOW - (over.ageDays || 0) * DAY,
  ...over,
});
const seeds = (map) =>
  Object.fromEntries(Object.entries(map).map(([id, seedRating]) => [id, { seedRating }]));
const run = (players, matches, over = {}) =>
  fit({ players: seeds(players), matches, now: NOW, ...over });
const gap = (r, a, b) => r.ratings[a].fitRating - r.ratings[b].fitRating;

describe('the model (§4.1)', () => {
  test('a 100-point gap is 2:1 odds in a game, an even match is even', () => {
    expect(gameOdds(600, 500)).toBeCloseTo(2 / 3, 10);
    expect(gameOdds(500, 600)).toBeCloseTo(1 / 3, 10);
    expect(gameOdds(450, 450)).toBe(0.5);
    expect(gameOdds(700, 500)).toBeCloseTo(4 / 5, 10);
  });

  test('a game halves its weight every 365 days', () => {
    expect(config.HALF_LIFE_DAYS).toBe(365);
    expect(decay(0)).toBe(1);
    expect(decay(-3)).toBe(1); // a clock a little ahead never weighs a game more
    expect(decay(365)).toBeCloseTo(0.5, 12);
    expect(decay(730)).toBeCloseTo(0.25, 12);
  });
});

describe('fitting', () => {
  test('nobody who has played no one moves off their seed', () => {
    const r = run({ a: 520, b: 380 }, []);
    expect(r.ratings.a).toMatchObject({
      fitRating: 520,
      displayRating: 520,
      games: 0,
      gamesWon: 0,
    });
    expect(r.ratings.b.fitRating).toBe(380);
    expect(r.converged).toBe(true);
  });

  test('two players with equal records end equal', () => {
    const r = run({ a: 450, b: 450 }, [match('a', 'b', 5, 3), match('a', 'b', 3, 5)]);
    expect(r.ratings.a.fitRating).toBe(r.ratings.b.fitRating);
    expect(r.ratings.a.fitRating).toBe(450);
  });

  test('a 2:1 game record over many games puts them about 100 apart', () => {
    const matches = Array.from({ length: 100 }, () => match('a', 'b', 4, 2));
    const r = run({ a: 500, b: 500 }, matches);
    expect(gap(r, 'a', 'b')).toBeGreaterThan(95);
    expect(gap(r, 'a', 'b')).toBeLessThan(101);
    // The prior pulls a little toward the seeds, never past them.
    expect(gap(r, 'a', 'b')).toBeCloseTo(99.66, 1);
  });

  test('a player with no wins is finite, and near their seed when the games are few', () => {
    const r = run({ a: 400, b: 400 }, [match('a', 'b', 3, 0)]);
    const b = r.ratings.b;
    expect(Number.isFinite(b.fitRating)).toBe(true);
    expect(b.fitRating).toBeLessThan(400);
    expect(b.fitRating).toBeGreaterThan(300);
    // Shown, the seed still weighs 27/30 after 3 games.
    expect(b.displayRating).toBeGreaterThan(390);
    // Even 50 games without a win stays finite.
    const swept = run(
      { a: 400, b: 400 },
      Array.from({ length: 10 }, () => match('a', 'b', 5, 0))
    );
    expect(Number.isFinite(swept.ratings.b.fitRating)).toBe(true);
    expect(swept.ratings.b.fitRating).toBeLessThan(b.fitRating);
  });

  test('a year-old game weighs half', () => {
    const old = run({ a: 450, b: 450 }, [match('a', 'b', 4, 0, { ageDays: 365 })]);
    const fresh = run({ a: 450, b: 450 }, [match('a', 'b', 2, 0)]);
    expect(old.ratings.a.fitRating).toBeCloseTo(fresh.ratings.a.fitRating, 1);
    expect(old.ratings.b.fitRating).toBeCloseTo(fresh.ratings.b.fitRating, 1);
    // Its games still count in full for robustness (§4.2).
    expect(old.ratings.a.games).toBe(4);
    // With no finalAt, the start time is the match's age; with neither, now.
    const started = run({ a: 450, b: 450 }, [
      { ...match('a', 'b', 4, 0), finalAt: null, startedAt: NOW - 365 * DAY },
    ]);
    expect(started.ratings.a.fitRating).toBeCloseTo(old.ratings.a.fitRating, 6);
  });

  test('a match’s time may be a Firestore timestamp or a Date', () => {
    const at = NOW - 365 * DAY;
    const ts = run({ a: 450, b: 450 }, [
      match('a', 'b', 4, 0, { finalAt: { toMillis: () => at } }),
    ]);
    const date = run({ a: 450, b: 450 }, [match('a', 'b', 4, 0, { finalAt: new Date(at) })]);
    const ms = run({ a: 450, b: 450 }, [match('a', 'b', 4, 0, { ageDays: 365 })]);
    expect(ts.ratings).toEqual(ms.ratings);
    expect(date.ratings).toEqual(ms.ratings);
  });

  test('a break-and-run moves the fit as 1.5 games (RA8)', () => {
    expect(config.BR_WEIGHT).toBe(1.5);
    // Recorded game by game: a wins 2 (one a break-and-run), b wins 1.
    const games = [
      { winnerId: 'a', breakerId: 'a', flags: [rating.BREAK_AND_RUN] },
      { winnerId: 'b', breakerId: 'b', flags: [] },
      { winnerId: 'a', breakerId: 'a', flags: ['breakIn'] }, // other stats never weigh
    ];
    const recorded = run({ a: 450, b: 450 }, [
      match('a', 'b', 2, 1, { games, score: { a: 2, b: 1 } }),
    ]);
    // So a's wins weigh 1.5 + 1 = 2.5 to b's 1: the same as one 5–2 match a
    // year old, at half weight.
    const weighed = run({ a: 450, b: 450 }, [match('a', 'b', 5, 2, { ageDays: 365 })]);
    expect(recorded.ratings.a.fitRating).toBeCloseTo(weighed.ratings.a.fitRating, 2);
    expect(recorded.ratings.b.fitRating).toBeCloseTo(weighed.ratings.b.fitRating, 2);
    // Games are still counted as games.
    expect(recorded.ratings.a).toMatchObject({ games: 3, gamesWon: 2 });
    expect(recorded.ratings.b).toMatchObject({ games: 3, gamesWon: 1 });
    // A quick result counts every game as 1, whatever happened at the table.
    const quick = run({ a: 450, b: 450 }, [match('a', 'b', 2, 1)]);
    expect(quick.ratings.a.fitRating).toBeLessThan(recorded.ratings.a.fitRating);
  });

  test('void and forfeit matches, and ones not yet final, change nothing (LG7)', () => {
    const base = [match('a', 'b', 5, 3)];
    const counted = run({ a: 450, b: 450 }, base);
    for (const status of ['void', 'forfeit', 'live', 'setup']) {
      const r = run({ a: 450, b: 450 }, [...base, match('a', 'b', 0, 9, { status })]);
      expect(r.ratings).toEqual(counted.ratings);
      expect(r.matches).toBe(1);
    }
    // Nor does a match that names fewer than two players, or one twice.
    const odd = run({ a: 450, b: 450 }, [
      ...base,
      { status: 'final', playerIds: ['a'], score: { a: 5 } },
      { status: 'final', playerIds: ['a', 'a'], score: { a: 5 } },
      { status: 'final', score: { a: 5 } },
    ]);
    expect(odd.ratings).toEqual(counted.ratings);
  });

  test('a player met in a match but unknown is fitted on the default seed and not returned', () => {
    const r = run({ a: 450 }, [match('a', 'ghost', 5, 0)]);
    expect(Object.keys(r.ratings)).toEqual(['a']);
    expect(r.ratings.a.fitRating).toBeGreaterThan(450);
    const known = run({ a: 450, ghost: config.DEFAULT_SEED }, [match('a', 'ghost', 5, 0)]);
    expect(r.ratings.a).toEqual(known.ratings.a);
  });

  test('a player with no seed is fitted on the default', () => {
    const r = fit({ players: { a: {} }, matches: [], now: NOW });
    expect(r.ratings.a.fitRating).toBe(config.DEFAULT_SEED);
  });

  test('refuses to run without a time to count ages to', () => {
    expect(() => fit({ players: {}, matches: [] })).toThrow('fit needs `now`.');
  });

  test('the same games give the same fit, in any order', () => {
    const matches = [match('a', 'b', 5, 3), match('b', 'c', 4, 2), match('c', 'a', 3, 3)];
    const one = run({ a: 500, b: 450, c: 400 }, matches);
    const two = run({ c: 400, b: 450, a: 500 }, [...matches].reverse());
    expect(two.ratings).toEqual(one.ratings);
  });
});

describe('a small league, checked by hand', () => {
  // One game, two seeds of 400: a wins. By symmetry a = 400 + d/2 and b =
  // 400 − d/2, and at the best fit a's gradient is zero:
  //   (ln 2 / 100) · (1 − p) = (d/2) / 150²,  p = 1 / (1 + 2^(−d/100)).
  // d = 102.68 gives p = 0.6707: left 0.006931 × 0.3293 = 0.002282, right
  // 51.34 / 22500 = 0.002282. So a = 451.34 and b = 348.66.
  test('one game between two 400s: 451.34 and 348.66', () => {
    const r = run({ a: 400, b: 400 }, [match('a', 'b', 1, 0)]);
    expect(r.ratings.a.fitRating).toBe(451.34);
    expect(r.ratings.b.fitRating).toBe(348.66);
    const p = gameOdds(451.34, 348.66);
    expect((Math.LN2 / 100) * (1 - p)).toBeCloseTo(51.34 / 150 ** 2, 6);
  });

  // Four players, six matches, all played today. The values were found by a
  // separate solver (full Newton on the whole Hessian, in Python), not this
  // one, and each is checked here by its gradient being zero.
  const SEEDS = { A: 500, B: 450, C: 400, D: 350 };
  const MATCHES = [
    match('A', 'B', 5, 3),
    match('A', 'C', 5, 2),
    match('B', 'C', 4, 3),
    match('C', 'D', 3, 1),
    match('B', 'D', 4, 0),
    match('A', 'D', 5, 1),
  ];
  const r = run(SEEDS, MATCHES);

  test('the fit', () => {
    expect(r.converged).toBe(true);
    expect(r.matches).toBe(6);
    expect(r.ratings.A.fitRating).toBeCloseTo(535.1, 1);
    expect(r.ratings.B.fitRating).toBeCloseTo(481.75, 1);
    expect(r.ratings.C.fitRating).toBeCloseTo(418.58, 1);
    expect(r.ratings.D.fitRating).toBeCloseTo(264.57, 1);
  });

  test('each player’s gradient is zero there', () => {
    const R = Object.fromEntries(Object.keys(SEEDS).map((id) => [id, r.ratings[id].fitRating]));
    for (const id of Object.keys(SEEDS)) {
      let g = -(R[id] - SEEDS[id]) / 150 ** 2;
      for (const m of MATCHES) {
        const [a, b] = m.playerIds;
        if (id !== a && id !== b) continue;
        const other = id === a ? b : a;
        const p = gameOdds(R[id], R[other]);
        g += (Math.LN2 / 100) * (m.score[id] - (m.score[id] + m.score[other]) * p);
      }
      expect(Math.abs(g)).toBeLessThan(1e-5);
    }
  });

  test('games, wins, the blend and the tiers', () => {
    expect(r.ratings.A).toMatchObject({ games: 21, gamesWon: 15, provisional: true });
    expect(r.ratings.D).toMatchObject({ games: 14, gamesWon: 2 });
    // A: 21 games, so the seed weighs 9/30: 0.3 × 500 + 0.7 × 535.1 = 524.57.
    expect(r.ratings.A.displayRating).toBeCloseTo(524.57, 2);
    expect(r.ratings.A.tier).toBe(6); // Marlin
    // D: 14 games, seed 16/30: 350·16/30 + 264.57·14/30 = 310.13 (Guppy).
    expect(r.ratings.D.displayRating).toBeCloseTo(310.13, 2);
    expect(r.ratings.D.tier).toBe(2);
  });
});

describe('the rating shown (§4.2, RA6)', () => {
  test('is the seed at 0 games, half and half at 15, the fit from 30', () => {
    expect(shown(400, 500, 0)).toEqual({ displayRating: 400, tier: 4, provisional: true });
    expect(shown(400, 500, 15)).toEqual({ displayRating: 450, tier: 5, provisional: true });
    expect(shown(400, 500, 29).provisional).toBe(true);
    expect(shown(400, 500, 30)).toEqual({ displayRating: 500, tier: 6, provisional: false });
    expect(shown(400, 500, 120).displayRating).toBe(500);
  });

  test('a fitted player is shown so', () => {
    const many = Array.from({ length: 10 }, () => match('a', 'b', 2, 1));
    const r = run({ a: 400, b: 400 }, many);
    const a = r.ratings.a;
    expect(a.games).toBe(30);
    expect(a.provisional).toBe(false);
    expect(a.displayRating).toBe(a.fitRating);
  });
});

describe('gamesOf', () => {
  test('a recorded game whose winner isn’t in the match is skipped', () => {
    const rows = gamesOf(
      match('a', 'b', 1, 0, {
        games: [
          { winnerId: 'a', flags: [] },
          { winnerId: 'z', flags: [] },
        ],
      })
    );
    expect(rows).toEqual([{ winner: 'a', loser: 'b', weight: 1, games: 1 }]);
  });

  test('a score that isn’t a whole number of games counts nothing', () => {
    expect(gamesOf(match('a', 'b', 2.5, -1))).toEqual([]);
  });
});

'use strict';

/**
 * A league's standings (planning/the-palaestra-design.md §7.4; LG6, LG9,
 * LG11; P-206 / #963): the tally and ranking checked by hand on a small
 * league (a hill loss; a tie broken by points, then by game win %; ranks
 * shared), and, against the Firestore emulator, the table rebuilt by the
 * recompute after a result, an edit and a void, a removed player left off,
 * and each player's matches played and won counted.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-standings --verbose"
 */

const PROJECT = 'demo-palaestra-standings';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const config = require('../functions/palaestra/config');
const standings = require('../functions/palaestra/standings');
const { createRecomputeService } = require('../functions/palaestra/recompute');
const { getFirestore, Timestamp } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

const db = getFirestore();
const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });
const APP_ADMIN = { uid: 'boss', token: { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true } };

// A final match: `race` and `score` as [first, second].
const DAY = 86400000;
const T0 = Date.UTC(2026, 10, 1);
let made = 0;
function match(a, b, race, score, over = {}) {
  made++;
  const winnerId = score[0] === race[0] ? a : b;
  return {
    leagueId: 'tue',
    tournamentId: null,
    round: null,
    playerIds: [a, b],
    status: 'final',
    gameType: 8,
    race: { [a]: race[0], [b]: race[1], base: 4, roundBonus: 0 },
    score: { [a]: score[0], [b]: score[1] },
    winnerId,
    startedAt: Timestamp.fromMillis(T0 + made * DAY),
    finalAt: Timestamp.fromMillis(T0 + made * DAY + 3600000),
    ...over,
  };
}

// The small league, worked by hand:
//   m1 Ann beats Bob 4–4 on races 4:5: Bob one short of 5, a hill loss (1 point)
//   m2 Cy beats Dee 3–0 on 3:3
//   m3 Bob beats Cy 4–1 on 4:4
//   m4 Dee beats Ann 3–2 on 3:5: Ann two short, no hill
// Each has one win. Points: Bob 3 (2 + the hill), Ann, Cy and Dee 2: Bob first
// by points. Then game win %: Cy 4/8 = 50%, Ann 6/13 = 46.2%, Dee 3/8 = 37.5%.
const LEAGUE = {
  m1: match('ann', 'bob', [4, 5], [4, 4]),
  m2: match('cy', 'dee', [3, 3], [3, 0]),
  m3: match('bob', 'cy', [4, 4], [4, 1]),
  m4: match('dee', 'ann', [3, 5], [3, 2]),
};
const OTHERS = {
  // Not counted: a tournament's, a live one, a void one and another league's.
  t1: match('dee', 'bob', [3, 5], [3, 0], { tournamentId: 'cup', round: 1 }),
  l1: match('dee', 'cy', [3, 3], [0, 0], { status: 'live', winnerId: null }),
  v1: match('dee', 'cy', [3, 3], [3, 0], { status: 'void' }),
  o1: match('dee', 'cy', [3, 3], [3, 0], { leagueId: 'thu' }),
};
const IDS = ['ann', 'bob', 'cy', 'dee'];
const NAMES = { ann: 'Ann Lee', bob: 'Bob Marsh', cy: 'Cy Young', dee: 'Dee Wu' };

describe('the tally and the ranking, by hand', () => {
  const all = Object.values({ ...LEAGUE, ...OTHERS });
  const players = Object.fromEntries(IDS.map((id) => [id, { name: NAMES[id] }]));

  test('points, wins and losses, games and hill losses, from the league’s final matches only', () => {
    expect(standings.tally('tue', IDS, all)).toEqual({
      ann: {
        points: 2,
        mw: 1,
        ml: 1,
        gw: 6,
        gl: 7,
        hillLosses: 0,
        forfeitsFor: 0,
        forfeitsAgainst: 0,
      },
      bob: {
        points: 3,
        mw: 1,
        ml: 1,
        gw: 8,
        gl: 5,
        hillLosses: 1,
        forfeitsFor: 0,
        forfeitsAgainst: 0,
      },
      cy: {
        points: 2,
        mw: 1,
        ml: 1,
        gw: 4,
        gl: 4,
        hillLosses: 0,
        forfeitsFor: 0,
        forfeitsAgainst: 0,
      },
      dee: {
        points: 2,
        mw: 1,
        ml: 1,
        gw: 3,
        gl: 5,
        hillLosses: 0,
        forfeitsFor: 0,
        forfeitsAgainst: 0,
      },
    });
  });

  test('ranked by match wins, then points, then game win %', () => {
    const table = standings.build('tue', IDS, all, players);
    expect(table.map((r) => [r.rank, r.id])).toEqual([
      [1, 'bob'], // one win each: Bob ahead on points (3)
      [2, 'cy'], // then by game win %: 4/8 = 50%
      [3, 'ann'], // 6/13 = 46.2%
      [4, 'dee'], // 3/8 = 37.5%
    ]);
    // More wins beat more points: a second win for Dee, 3–0 over Ann on 3:5
    // with Ann at 4, a hill loss for Ann.
    const more = [...all, match('dee', 'ann', [3, 5], [3, 4])];
    const next = standings.build('tue', IDS, more, players);
    expect(next.map((r) => [r.rank, r.id, r.mw, r.points])).toEqual([
      [1, 'dee', 2, 4], // two wins, whatever the others' points
      [2, 'bob', 1, 3], // Bob and Ann level on wins and points: Bob 8/13 = 61.5%…
      [3, 'ann', 1, 3], // …over Ann 10/20 = 50%
      [4, 'cy', 1, 2],
    ]);
    expect(standings.winPct(next[2])).toBeCloseTo(0.5);
  });

  test('players level on all three share a rank, listed by name; nobody played is level', () => {
    const level = [match('ann', 'bob', [3, 3], [3, 1]), match('cy', 'dee', [3, 3], [3, 1])];
    const table = standings.build('tue', IDS, level, players);
    expect(table.map((r) => [r.rank, r.id])).toEqual([
      [1, 'ann'],
      [1, 'cy'],
      [3, 'bob'],
      [3, 'dee'],
    ]);
    expect(standings.build('tue', IDS, [], players).map((r) => r.rank)).toEqual([1, 1, 1, 1]);
  });

  test('a match whose winner isn’t named counts for the one at their target', () => {
    const m = match('ann', 'bob', [4, 4], [2, 4], { winnerId: undefined });
    expect(standings.tally('tue', ['ann', 'bob'], [m]).bob).toMatchObject({ mw: 1, points: 2 });
  });
});

// ── Against the emulator ────────────────────────────────

const player = (name, rating, over = {}) => ({
  name,
  nickname: null,
  uid: null,
  seedRating: rating,
  fitRating: rating,
  displayRating: rating,
  tier: config.tierFor(rating).tier,
  provisional: true,
  games: 0,
  gamesWon: 0,
  leagueIds: ['tue'],
  stats: { matches: 0, matchesWon: 0, breakAndRuns: 0, breakIns: 0, moneyScratches: 0 },
  ...over,
});

const COLLECTIONS = [
  'palaestra_players',
  'palaestra_leagues',
  'palaestra_matches',
  'palaestra_audit',
  'palaestra_meta',
];
const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const table = async () => {
  const snap = await db.collection('palaestra_leagues/tue/standings').get();
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((x, y) => x.rank - y.rank || x.name.localeCompare(y.name));
};
const brief = (rows) => rows.map((r) => [r.rank, r.id, r.mw, r.ml, r.points, r.gw, r.gl]);

// The recompute, as P-203's trigger runs it for a write of a match.
async function trigger(matchId, before) {
  const after = await get('palaestra_matches', matchId);
  return createRecomputeService({ db }).onMatchWritten(before || null, after || null, matchId);
}

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  const docs = [
    ['palaestra_players', 'ann', player('Ann Lee', 500)],
    ['palaestra_players', 'bob', player('Bob Marsh', 520)],
    ['palaestra_players', 'cy', player('Cy Young', 480)],
    ['palaestra_players', 'dee', player('Dee Wu', 460, { leagueIds: ['tue', 'thu'] })],
    [
      'palaestra_leagues',
      'tue',
      {
        name: 'Tuesday',
        status: 'active',
        admins: ['lea'],
        playerIds: IDS,
        memberUids: [],
        settings: { ...config.DEFAULT_LEAGUE_SETTINGS },
        currentCycle: 1,
      },
    ],
    [
      'palaestra_leagues',
      'thu',
      {
        name: 'Thursday',
        status: 'active',
        admins: ['lea'],
        playerIds: ['dee'],
        memberUids: [],
        settings: { ...config.DEFAULT_LEAGUE_SETTINGS },
        currentCycle: 1,
      },
    ],
  ];
  for (const [collection, id, data] of docs) await db.collection(collection).doc(id).set(data);
  const all = { ...LEAGUE, ...OTHERS };
  for (const id of Object.keys(all)) {
    await db.collection('palaestra_matches').doc(id).set(all[id]);
  }
});

afterAll(() => functionsTest.cleanup());

describe('forfeits in the tally (CY3, LG7; P-402 / #1029)', () => {
  // A forfeit: no score, who forfeited in `forfeit.byIds`.
  const forfeited = (a, b, byIds, over = {}) => ({
    leagueId: 'tue',
    tournamentId: null,
    round: null,
    playerIds: [a, b],
    status: 'forfeit',
    gameType: null,
    race: null,
    score: null,
    winnerId: byIds.length === 1 ? (byIds[0] === a ? b : a) : null,
    forfeit: { byIds, kind: 'explicit', cycle: 1 },
    ...over,
  });
  const zero = { points: 0, mw: 0, ml: 0, gw: 0, gl: 0, hillLosses: 0 };

  test('a forfeit is a match won (2 points) and a match lost (0), with no games', () => {
    const rows = standings.tally('tue', IDS, [forfeited('ann', 'bob', ['ann'])]);
    expect(rows.bob).toEqual({ ...zero, mw: 1, points: 2, forfeitsFor: 1, forfeitsAgainst: 0 });
    expect(rows.ann).toEqual({ ...zero, ml: 1, forfeitsFor: 0, forfeitsAgainst: 1 });
    expect(rows.cy).toEqual({ ...zero, forfeitsFor: 0, forfeitsAgainst: 0 });
  });

  test('a double forfeit is a loss for both, and a win for nobody', () => {
    const rows = standings.tally('tue', IDS, [forfeited('cy', 'dee', ['cy', 'dee'])]);
    for (const id of ['cy', 'dee']) {
      expect(rows[id]).toEqual({ ...zero, ml: 1, forfeitsFor: 0, forfeitsAgainst: 1 });
    }
  });

  test('it leaves game W–L, hill losses and game win % as they were', () => {
    const rows = standings.tally('tue', IDS, [
      ...Object.values(LEAGUE),
      forfeited('ann', 'bob', ['bob']),
    ]);
    const plain = standings.tally('tue', IDS, Object.values(LEAGUE));
    for (const id of IDS) {
      expect({ gw: rows[id].gw, gl: rows[id].gl, hillLosses: rows[id].hillLosses }).toEqual({
        gw: plain[id].gw,
        gl: plain[id].gl,
        hillLosses: plain[id].hillLosses,
      });
    }
    expect(rows.ann).toMatchObject({ mw: plain.ann.mw + 1, points: plain.ann.points + 2 });
    expect(rows.bob).toMatchObject({ ml: plain.bob.ml + 1, points: plain.bob.points });
  });

  test('a tournament’s, a void and another league’s forfeit count for nothing', () => {
    const rows = standings.tally('tue', IDS, [
      forfeited('ann', 'bob', ['ann'], { tournamentId: 'cup', round: 1 }),
      forfeited('ann', 'bob', ['ann'], { status: 'void' }),
      forfeited('ann', 'bob', ['ann'], { leagueId: 'thu' }),
    ]);
    for (const id of IDS) expect(rows[id]).toEqual({ ...zero, forfeitsFor: 0, forfeitsAgainst: 0 });
  });

  test('a player who forfeits more is ranked below one who wins by it', () => {
    const table = standings.build(
      'tue',
      IDS,
      [forfeited('ann', 'bob', ['ann']), forfeited('cy', 'dee', ['cy', 'dee'])],
      {}
    );
    expect(table.map((r) => [r.id, r.rank])).toEqual([
      ['bob', 1],
      ['ann', 2],
      ['cy', 2],
      ['dee', 2],
    ]);
  });
});

describe('the table in Firestore', () => {
  test('a result rebuilds every league’s table, with ranks, ratings and tiers', async () => {
    await trigger('m4', { status: 'live' });
    const rows = await table();
    expect(brief(rows)).toEqual([
      [1, 'bob', 1, 1, 3, 8, 5],
      [2, 'cy', 1, 1, 2, 4, 4],
      [3, 'ann', 1, 1, 2, 6, 7],
      [4, 'dee', 1, 1, 2, 3, 5],
    ]);
    const bob = rows[0];
    const fitted = await get('palaestra_players', 'bob');
    expect(bob).toMatchObject({
      hillLosses: 1,
      name: 'Bob Marsh',
      displayRating: fitted.displayRating,
      tier: fitted.tier,
      provisional: true,
      games: fitted.games,
      forfeitsFor: 0,
      forfeitsAgainst: 0,
      behind: 0,
    });
    // Thursday's table has Dee with Thursday's win (over Cy, who isn't in
    // it) and none of Tuesday's results.
    const thu = (await db.collection('palaestra_leagues/thu/standings').doc('dee').get()).data();
    expect(thu).toMatchObject({ rank: 1, mw: 1, ml: 0, points: 2, gw: 3, gl: 0 });
    // Each player's matches, played and won, from every final match (the
    // tournament's and Thursday's too).
    expect((await get('palaestra_players', 'dee')).stats).toMatchObject({
      matches: 4,
      matchesWon: 3,
      breakAndRuns: 0,
    });
    expect((await get('palaestra_players', 'ann')).stats).toMatchObject({
      matches: 2,
      matchesWon: 1,
    });
  });

  test('an edit changes them: Ann’s m4 loss made a hill loss', async () => {
    await trigger('m4', { status: 'live' });
    await call(
      functions.palaestraEditMatch,
      { matchId: 'm4', score: { dee: 3, ann: 4 } },
      APP_ADMIN
    );
    await trigger('m4', LEAGUE.m4);
    expect(brief(await table())).toEqual([
      [1, 'bob', 1, 1, 3, 8, 5],
      [2, 'ann', 1, 1, 3, 8, 7], // 3 points now, level with Bob; 53.3% to his 61.5%
      [3, 'cy', 1, 1, 2, 4, 4],
      [4, 'dee', 1, 1, 2, 3, 7],
    ]);
    expect((await table())[1].hillLosses).toBe(1);
  });

  test('a void changes them: Bob’s win over Cy taken away', async () => {
    await trigger('m4', { status: 'live' });
    await call(functions.palaestraVoidMatch, { matchId: 'm3', reason: 'Wrong race' }, APP_ADMIN);
    await trigger('m3', LEAGUE.m3);
    expect(brief(await table())).toEqual([
      [1, 'cy', 1, 0, 2, 3, 0], // a win each for three: Cy on 100% of games
      [2, 'ann', 1, 1, 2, 6, 7],
      [3, 'dee', 1, 1, 2, 3, 5],
      [4, 'bob', 0, 1, 1, 4, 4], // no wins, the hill loss's point
    ]);
  });

  test('a removed player is left off, and the others close up', async () => {
    await trigger('m4', { status: 'live' });
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['bob'] },
      APP_ADMIN
    );
    const rows = await table();
    expect(rows.map((r) => r.id)).toEqual(['cy', 'ann', 'dee']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    // Ann's win over Bob stays in her row.
    expect(rows.find((r) => r.id === 'ann')).toMatchObject({ mw: 1, ml: 1, gw: 6, gl: 7 });
  });
});

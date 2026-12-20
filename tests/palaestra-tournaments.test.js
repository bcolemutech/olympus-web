'use strict';

/**
 * Running a tournament (planning/the-palaestra-design.md §8; TO3–TO6,
 * TO9–TO11, D14–D16, D18; P-502 / #1081): the tournament service and the
 * match service's bracket matches against the Firestore emulator, on a clock
 * the tests move.
 *
 * Set up by a league's admin and refused for a player; entrants held to the
 * league and locked at Start; the draw from the kept seed; a bracket match's
 * race with its round's bonus; a match not ready refused; each node's
 * readyAt, by a result or a walkover; one live match per player across the
 * league and its tournaments, and two league matches still allowed; a result
 * sending its players on and settling a walkover after it; the tournament done
 * with its places; and a tournament match that moves the ratings and leaves
 * the pairings, the cycle and the standings as they were.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-tournaments --verbose"
 */

const PROJECT = 'demo-palaestra-tournaments';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const config = require('../functions/palaestra/config');
const races = require('../functions/palaestra/race');
const bracket = require('../functions/palaestra/bracket');
const { createTournamentService } = require('../functions/palaestra/tournaments');
const { createMatchService } = require('../functions/palaestra/matches');
const { createRecomputeService } = require('../functions/palaestra/recompute');
const { getFirestore, Timestamp } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

jest.setTimeout(30000);

const db = getFirestore();
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 1, 19, 0, 0);
let clock = T0;
const now = () => Timestamp.fromMillis(clock);
let seed = 12345;
const tournaments = createTournamentService({ db, now, drawSeed: () => seed });
const matches = createMatchService({ db, now });
const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });
const refused = (promise, code, message) =>
  expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });

const BOSS = { uid: 'boss', appAdmin: true };
const LEA = { uid: 'lea', appAdmin: false }; // runs 'tue'
const P1 = { uid: 'u-p1', appAdmin: false }; // plays as p1
const IDS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
const NAMES = [
  'Ann Lee',
  'Bob Marsh',
  'Cy Young',
  'Dee Holt',
  'Eli Fox',
  'Fay Ng',
  'Gus Hale',
  'Hal Ito',
];
const RATINGS = [500, 520, 480, 450, 600, 430, 410, 550];
const COLLECTIONS = [
  'palaestra_players',
  'palaestra_leagues',
  'palaestra_matches',
  'palaestra_tournaments',
  'palaestra_audit',
  'palaestra_meta',
];

const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const names = Object.fromEntries(IDS.map((id, i) => [id, NAMES[i]]));
const nodeOf = (t, id) => t.bracket.nodes.find((nd) => nd.id === id);
const auditsOf = async (action) =>
  (await db.collection('palaestra_audit').where('action', '==', action).get()).docs.map((d) =>
    d.data()
  );

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  clock = T0;
  seed = 12345;
  const batch = db.batch();
  IDS.forEach((id, i) =>
    batch.set(db.collection('palaestra_players').doc(id), {
      name: NAMES[i],
      nickname: null,
      uid: `u-${id}`,
      seedRating: RATINGS[i],
      fitRating: RATINGS[i],
      displayRating: RATINGS[i],
      tier: config.tierFor(RATINGS[i]).tier,
      provisional: true,
      games: 0,
      gamesWon: 0,
      leagueIds: ['tue'],
    })
  );
  batch.set(db.collection('palaestra_players').doc('zed'), {
    name: 'Zed Out',
    uid: null,
    seedRating: 400,
    fitRating: 400,
    displayRating: 400,
    leagueIds: [],
  });
  batch.set(db.collection('palaestra_leagues').doc('tue'), {
    name: 'Tuesday',
    status: 'active',
    admins: ['lea'],
    playerIds: IDS,
    memberUids: IDS.map((id) => `u-${id}`),
    settings: { ...config.DEFAULT_LEAGUE_SETTINGS },
    currentCycle: 1,
  });
  for (let i = 0; i < IDS.length; i++) {
    for (let j = i + 1; j < IDS.length; j++) {
      const [a, b] = [IDS[i], IDS[j]].sort();
      batch.set(db.collection('palaestra_leagues/tue/pairings').doc(`${a}_${b}`), {
        a,
        b,
        played: 0,
        waived: 0,
        lastMatchId: null,
        liveMatchId: null,
        lastPlayedAt: null,
      });
    }
  }
  await batch.commit();
});

afterAll(() => functionsTest.cleanup());

// A tournament of the first `n` players, started.
async function started(n, format = 'single', over = {}) {
  const made = await tournaments.create(LEA, {
    leagueId: 'tue',
    name: 'Spring Cup',
    format,
    gameType: 9,
    ...over,
  });
  const id = made.data.tournament.id;
  await tournaments.setEntrants(LEA, { tournamentId: id, entrantIds: IDS.slice(0, n) });
  await tournaments.start(LEA, { tournamentId: id });
  return { id, t: await get('palaestra_tournaments', id) };
}

// A bracket match started and won by its slot A (or B) player, at their race.
async function play(id, nodeId, side = 'A', caller = BOSS) {
  const startedMatch = await matches.start(caller, { tournamentId: id, nodeId });
  const m = startedMatch.data.match;
  const t = await get('palaestra_tournaments', id);
  const nd = nodeOf(t, nodeId);
  const winner = side === 'A' ? nd.slotA : nd.slotB;
  const loser = winner === nd.slotA ? nd.slotB : nd.slotA;
  const recorded = await matches.record(caller, {
    matchId: m.id,
    score: { [winner]: m.race[winner], [loser]: 0 },
  });
  return { match: m, winner, loser, recorded };
}

describe('setting a tournament up (D14, TO6)', () => {
  test('a league admin sets one up with every league player entered; a player can’t', async () => {
    const made = await tournaments.create(LEA, {
      leagueId: 'tue',
      name: '  Spring   Cup ',
      format: 'double',
      gameType: 9,
    });
    expect(made.message).toBe(
      'Set up Spring Cup in Tuesday: double elimination, 9-ball, with 8 entrants.'
    );
    const t = await get('palaestra_tournaments', made.data.tournament.id);
    expect(t).toMatchObject({
      leagueId: 'tue',
      name: 'Spring Cup',
      format: 'double',
      gameType: 9,
      status: 'setup',
      entrantIds: IDS,
      excludedIds: [],
      roundBonus: { early: 0, semifinals: 1, finals: 2 },
      waitDays: 7,
      bracket: null,
      createdBy: 'lea',
    });
    expect(await auditsOf('tournament.create')).toHaveLength(1);

    // Through the callable: a player is refused; the settings are checked.
    const as = (uid, extra = {}) => ({ uid, token: { apps: ['palaestra'], ...extra } });
    await refused(
      call(
        functions.palaestraCreateTournament,
        { leagueId: 'tue', name: 'Mine', format: 'single', gameType: 8 },
        as('u-p1')
      ),
      'permission-denied',
      'Only an admin of the league, or an app admin, may set up a tournament.'
    );
    const bad = (over) =>
      tournaments.create(BOSS, {
        leagueId: 'tue',
        name: 'X',
        format: 'single',
        gameType: 8,
        ...over,
      });
    await refused(bad({ format: 'swiss' }), 'invalid-argument');
    await refused(bad({ gameType: 7 }), 'invalid-argument', 'The game is 8, 9 or 10-ball.');
    await refused(
      bad({ roundBonus: { finals: 6 } }),
      'invalid-argument',
      'A round bonus is a whole number from 0 to 5.'
    );
    await refused(
      bad({ waitDays: 0 }),
      'invalid-argument',
      'Waiting days are a whole number from 1 to 90.'
    );
    const own = await bad({ roundBonus: { finals: 3 }, waitDays: 14 });
    expect(own.data.tournament).toMatchObject({
      roundBonus: { early: 0, semifinals: 1, finals: 3 },
      waitDays: 14,
    });
  });

  test('entrants are the league’s players, and the field locks at Start', async () => {
    const made = await tournaments.create(LEA, {
      leagueId: 'tue',
      name: 'Spring Cup',
      format: 'single',
      gameType: 8,
    });
    const id = made.data.tournament.id;
    await refused(
      tournaments.setEntrants(LEA, { tournamentId: id, entrantIds: ['p1', 'zed'] }),
      'failed-precondition',
      'Only Tuesday’s players can be entered: Zed Out isn’t one.'
    );
    await refused(
      tournaments.setEntrants(P1, { tournamentId: id, entrantIds: ['p1', 'p2'] }),
      'permission-denied'
    );
    const set = await tournaments.setEntrants(LEA, {
      tournamentId: id,
      entrantIds: ['p1', 'p2', 'p3'],
    });
    expect(set.message).toBe('Spring Cup has 3 entrants, 5 left out.');
    expect(await get('palaestra_tournaments', id)).toMatchObject({
      entrantIds: ['p1', 'p2', 'p3'],
      excludedIds: ['p4', 'p5', 'p6', 'p7', 'p8'],
    });
    await tournaments.start(LEA, { tournamentId: id });
    await refused(
      tournaments.setEntrants(LEA, { tournamentId: id, entrantIds: ['p1', 'p2'] }),
      'failed-precondition',
      'Spring Cup has started: its field is locked.'
    );
    await refused(
      tournaments.start(LEA, { tournamentId: id }),
      'failed-precondition',
      'Spring Cup has started already.'
    );
    // At least two to start.
    const lone = await tournaments.create(LEA, {
      leagueId: 'tue',
      name: 'Lone',
      format: 'single',
      gameType: 8,
    });
    await tournaments.setEntrants(LEA, {
      tournamentId: lone.data.tournament.id,
      entrantIds: ['p1'],
    });
    await refused(
      tournaments.start(LEA, { tournamentId: lone.data.tournament.id }),
      'failed-precondition',
      'A tournament needs at least 2 entrants to start.'
    );
  });

  test('Start draws the bracket from the seed it keeps, its byes walked over', async () => {
    seed = 777;
    const { id, t } = await started(5, 'double');
    expect(t).toMatchObject({ status: 'live', drawSeed: 777 });
    expect(t.startedAt.toMillis()).toBe(T0);
    const drawn = bracket.plan({
      format: 'double',
      entrantIds: IDS.slice(0, 5),
      seed: 777,
      roundBonus: t.roundBonus,
    });
    const strip = (plan) => plan.nodes.map(({ readyAt, ...nd }) => nd); // eslint-disable-line no-unused-vars
    expect(strip(t.bracket)).toEqual(strip(drawn));
    expect(t.bracket).toMatchObject({ size: 8, byes: 3, entrants: 5 });
    // Byes are walkovers already; the matches ready now were ready at the draw.
    const ready = bracket.ready(t.bracket);
    expect(ready.length).toBeGreaterThan(0);
    ready.forEach((nd) => expect(nd.readyAt).toBe(T0));
    t.bracket.nodes
      .filter((nd) => !ready.includes(nd))
      .forEach((nd) => expect(nd.readyAt).toBeUndefined());
    const [audit] = await auditsOf('tournament.start');
    expect(audit.after).toMatchObject({ drawSeed: 777, size: 8, byes: 3 });
    const [startAudit] = await auditsOf('tournament.start');
    expect(startAudit.target).toEqual({ type: 'tournament', id });
  });
});

describe('playing a bracket match (D15, TO3, TO9)', () => {
  test('its race carries the round’s bonus: +2 in a final', async () => {
    const { id } = await started(2, 'single');
    const res = await matches.start(P1, { tournamentId: id, nodeId: 'W1-1' });
    const m = res.data.match;
    const t = await get('palaestra_tournaments', id);
    const [a, b] = m.playerIds;
    const settings = { ...config.DEFAULT_LEAGUE_SETTINGS };
    const rating = (pid) => RATINGS[IDS.indexOf(pid)];
    const want = races.forMatch(
      a,
      b,
      races.race(rating(a), rating(b), { settings, roundBonus: 2 })
    );
    expect(m.race).toEqual(want);
    expect(m.race.roundBonus).toBe(2);
    expect(m).toMatchObject({
      leagueId: 'tue',
      tournamentId: id,
      round: 'W1-1',
      gameType: 9,
      status: 'live',
    });
    expect(nodeOf(t, 'W1-1').matchId).toBe(m.id);
    expect(res.message).toMatch(
      /^Started .* v .*, W1-1 of Spring Cup, 9-ball: .* \(the round adds 2\)\.$/
    );
    // No pairing holds it.
    const pairing = await get('palaestra_leagues/tue/pairings', [a, b].sort().join('_'));
    expect(pairing.liveMatchId).toBeNull();
    // A second start is refused while it is live; another game is refused.
    await refused(
      matches.start(BOSS, { tournamentId: id, nodeId: 'W1-1' }),
      'failed-precondition',
      `${names[a]} and ${names[b]} have their match going already. Record or void it first.`
    );
  });

  test('a match not ready, not there, or in a tournament not started is refused', async () => {
    const { id } = await started(4, 'single');
    await refused(
      matches.start(BOSS, { tournamentId: id, nodeId: 'W2-1' }),
      'failed-precondition',
      'Match W2-1 of Spring Cup doesn’t have both its players yet.'
    );
    await refused(
      matches.start(BOSS, { tournamentId: id, nodeId: 'W9-1' }),
      'not-found',
      'There is no match W9-1 in Spring Cup.'
    );
    await refused(
      matches.start(BOSS, { tournamentId: id, nodeId: 'nonsense' }),
      'invalid-argument'
    );
    await refused(
      matches.start(BOSS, { tournamentId: id, nodeId: 'W1-1', gameType: 8 }),
      'failed-precondition',
      'Spring Cup plays 9-ball.'
    );
    const t = await get('palaestra_tournaments', id);
    const nd = nodeOf(t, 'W1-1');
    const outsider = IDS.slice(0, 4).find((pid) => pid !== nd.slotA && pid !== nd.slotB);
    await refused(
      matches.start(
        { uid: `u-${outsider}`, appAdmin: false },
        { tournamentId: id, nodeId: 'W1-1' }
      ),
      'permission-denied'
    );
    const fresh = await tournaments.create(LEA, {
      leagueId: 'tue',
      name: 'Later Cup',
      format: 'single',
      gameType: 8,
    });
    await refused(
      matches.start(BOSS, { tournamentId: fresh.data.tournament.id, nodeId: 'W1-1' }),
      'failed-precondition',
      'Later Cup hasn’t started yet.'
    );
  });
});

describe('readyAt: when a match’s second player arrived (TO10)', () => {
  test('by a result, and by a walkover', async () => {
    // Five in double elimination: byes in W1-1, W1-2 and W1-3, so W2-1 is
    // ready at the draw (both by walkovers) and W1-4 is the one real match.
    const { id, t } = await started(5, 'double');
    expect(['W1-1', 'W1-2', 'W1-3'].map((nid) => nodeOf(t, nid).walkover)).toEqual([
      true,
      true,
      true,
    ]);
    expect(nodeOf(t, 'W2-1').readyAt).toBe(T0);
    expect(nodeOf(t, 'W1-4').readyAt).toBe(T0);

    // A day on, W2-1 is played: its loser drops to L2-2, which waits.
    clock = T0 + DAY;
    await play(id, 'W2-1');
    let now1 = await get('palaestra_tournaments', id);
    expect(nodeOf(now1, 'L2-2').slotB).not.toBeNull();
    expect(nodeOf(now1, 'L2-2').readyAt).toBeUndefined();

    // Two days on, W1-4: its winner reaches W2-2 by the result, and its loser
    // walks over L1-2 (a bye) into L2-2, which is ready by that walkover.
    clock = T0 + 2 * DAY;
    const { winner, loser } = await play(id, 'W1-4');
    now1 = await get('palaestra_tournaments', id);
    expect(nodeOf(now1, 'W2-2')).toMatchObject({ slotB: winner, readyAt: T0 + 2 * DAY });
    expect(nodeOf(now1, 'L1-2')).toMatchObject({ done: true, walkover: true, winnerId: loser });
    expect(nodeOf(now1, 'L2-2')).toMatchObject({ slotA: loser, readyAt: T0 + 2 * DAY });
    // The ready match keeps its first time when something else moves.
    clock = T0 + 3 * DAY;
    await play(id, 'W2-2');
    now1 = await get('palaestra_tournaments', id);
    expect(nodeOf(now1, 'L2-2').readyAt).toBe(T0 + 2 * DAY);
  });
});

describe('one live match per player (TO11)', () => {
  test('a tournament match waits for a live league match, and the other way round, each named', async () => {
    const { id, t } = await started(2, 'single');
    const [a, b] = [nodeOf(t, 'W1-1').slotA, nodeOf(t, 'W1-1').slotB];
    const other = IDS.find((pid) => pid !== a && pid !== b);
    // A league match for one of them is going.
    const league = await matches.start(BOSS, {
      leagueId: 'tue',
      playerIds: [a, other],
      gameType: 8,
    });
    await refused(
      matches.start(BOSS, { tournamentId: id, nodeId: 'W1-1' }),
      'failed-precondition',
      `${names[a]} has a match going in Tuesday: ${names[a]} v ${names[other]}. Record or void it first.`
    );
    await matches.void(BOSS, { matchId: league.data.match.id });

    // Now the tournament match is going: a league match for either waits.
    await matches.start(BOSS, { tournamentId: id, nodeId: 'W1-1' });
    await refused(
      matches.start(BOSS, { leagueId: 'tue', playerIds: [other, b], gameType: 8 }),
      'failed-precondition',
      `${names[b]} is playing a tournament match: ${names[b]} v ${names[a]}, W1-1 in Spring Cup. Record or void it first.`
    );
  });

  test('two league matches with different opponents still go at once', async () => {
    await matches.start(BOSS, { leagueId: 'tue', playerIds: ['p1', 'p2'], gameType: 8 });
    const second = await matches.start(BOSS, {
      leagueId: 'tue',
      playerIds: ['p1', 'p3'],
      gameType: 8,
    });
    expect(second.data.match.status).toBe('live');
  });
});

describe('results move the bracket on (D16, D18)', () => {
  test('a result sends the winner and loser on, and settles a walkover after it', async () => {
    // Three in double elimination: W1-1 has the bye; W1-2 is the real match.
    const { id, t } = await started(3, 'double');
    expect(nodeOf(t, 'W1-1').walkover).toBe(true);
    const { winner, loser, recorded } = await play(id, 'W1-2', 'B');
    expect(recorded.message).toMatch(new RegExp(`${names[winner]} goes on to W2-1\\.$`));
    expect(recorded.data.tournament).toMatchObject({ id, status: 'live' });
    const after = await get('palaestra_tournaments', id);
    expect(nodeOf(after, 'W1-2')).toMatchObject({ done: true, winnerId: winner, loserId: loser });
    expect(nodeOf(after, 'W2-1').slotB).toBe(winner);
    // The loser met a bye in losers' round 1, a walkover on to losers' round 2.
    expect(nodeOf(after, 'L1-1')).toMatchObject({ done: true, walkover: true, winnerId: loser });
    expect(nodeOf(after, 'L2-1').slotA).toBe(loser);
    const [advance] = await auditsOf('tournament.advance');
    expect(advance.after).toMatchObject({
      node: 'W1-2',
      winnerId: winner,
      loserId: loser,
      nextWin: { node: 'W2-1', slot: 'B' },
      nextLose: { node: 'L1-1', slot: 'B' },
      walkovers: ['L1-1'],
      ready: ['W2-1'],
      done: false,
    });
  });

  test('the last result makes the tournament done, with its champion and places', async () => {
    const { id } = await started(4, 'single');
    await play(id, 'W1-1');
    await play(id, 'W1-2', 'B');
    clock = T0 + DAY;
    const { winner, loser, recorded } = await play(id, 'W2-1');
    expect(recorded.message).toMatch(new RegExp(`${names[winner]} wins Spring Cup\\.$`));
    const t = await get('palaestra_tournaments', id);
    expect(t).toMatchObject({ status: 'done', winnerId: winner });
    expect(t.doneAt.toMillis()).toBe(T0 + DAY);
    expect(t.places.slice(0, 2)).toEqual([
      { playerId: winner, place: 1, through: 1 },
      { playerId: loser, place: 2, through: 2 },
    ]);
    expect(t.places.slice(2).map((p) => [p.place, p.through])).toEqual([
      [3, 4],
      [3, 4],
    ]);
    const done = (await auditsOf('tournament.advance')).find((e) => e.after.done);
    expect(done.after).toMatchObject({ node: 'W2-1', champion: winner });
  });

  test('a live bracket match voided frees its match; a decided one can’t be voided or change winner yet', async () => {
    const { id } = await started(4, 'single');
    const live = await matches.start(BOSS, { tournamentId: id, nodeId: 'W1-1' });
    await matches.void(BOSS, { matchId: live.data.match.id, reason: 'wrong table' });
    let t = await get('palaestra_tournaments', id);
    expect(nodeOf(t, 'W1-1')).toMatchObject({ matchId: null, done: false });
    const { match, winner, loser } = await play(id, 'W1-1');
    await refused(
      matches.void(BOSS, { matchId: match.id }),
      'failed-precondition',
      'This bracket match is decided: it can’t be voided yet.'
    );
    await refused(
      matches.edit(BOSS, { matchId: match.id, score: { [winner]: 0, [loser]: match.race[loser] } }),
      'failed-precondition',
      'The winner of a decided bracket match can’t be changed yet.'
    );
    t = await get('palaestra_tournaments', id);
    expect(nodeOf(t, 'W2-1').slotA).toBe(winner);
  });
});

describe('kept apart from the round-robin (TO4, TO9)', () => {
  test('a tournament match moves the ratings and leaves pairings, the cycle and the standings', async () => {
    const recompute = createRecomputeService({ db });
    await recompute.run(null);
    const before = Object.fromEntries(
      await Promise.all(
        IDS.map(async (pid) => [pid, (await get('palaestra_players', pid)).fitRating])
      )
    );
    const { id } = await started(2, 'single');
    const { winner, loser } = await play(id, 'W1-1');
    await recompute.run(null);
    const after = async (pid) => (await get('palaestra_players', pid)).fitRating;
    expect(await after(winner)).toBeGreaterThan(before[winner]);
    expect(await after(loser)).toBeLessThan(before[loser]);
    const pairing = await get('palaestra_leagues/tue/pairings', [winner, loser].sort().join('_'));
    expect(pairing).toMatchObject({ played: 0, lastMatchId: null, liveMatchId: null });
    expect((await get('palaestra_leagues', 'tue')).currentCycle).toBe(1);
    const rows = (await db.collection('palaestra_leagues/tue/standings').get()).docs.map((d) =>
      d.data()
    );
    rows.forEach((row) => expect(row).toMatchObject({ mw: 0, ml: 0, gw: 0, gl: 0 }));
  });
});

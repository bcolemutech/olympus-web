'use strict';

/**
 * Cycles in play (planning/the-palaestra-design.md §7.1, §7.2, §0 CY1, CY6,
 * D7, D8, D11; P-401 / #1028): the callables through functions/index.js
 * against the Firestore emulator. A match on a pairing already a cycle ahead
 * is refused; the league moves on with the result that reaches the threshold
 * and not before, logged; a void doesn't move it back; an admin moves it on
 * by hand, a player can't, and nobody past the limit; the cycle limit can't
 * be set below the cycle, and a lower threshold moves the league on; a
 * player added in cycle 3, new or coming back, starts due; and the standings'
 * behind counts after an advance and after a result.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-cycle-play --verbose"
 */

const PROJECT = 'demo-palaestra-cycle-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const config = require('../functions/palaestra/config');
const cycles = require('../functions/palaestra/cycles');
const { createRecomputeService } = require('../functions/palaestra/recompute');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

const db = getFirestore();
const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });
const start = (data, auth) => call(functions.palaestraStartMatch, data, auth);
const record = (data, auth) => call(functions.palaestraRecordResult, data, auth);
const voidMatch = (data, auth) => call(functions.palaestraVoidMatch, data, auth);
const advance = (data, auth) => call(functions.palaestraAdvanceCycle, data, auth);
const update = (data, auth) => call(functions.palaestraUpdateLeague, data, auth);
const setPlayers = (data, auth) => call(functions.palaestraSetLeaguePlayers, data, auth);
const refused = (promise, code, message) =>
  expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });

const APP_ADMIN = { uid: 'boss', token: { apps: ['palaestra'], roles: { palaestra: 'admin' } } };
const LEAGUE_ADMIN = { uid: 'lea', token: { apps: ['palaestra'] } }; // runs 'tue'
const ANN = { uid: 'u-ann', token: { apps: ['palaestra'] } }; // plays as 'ann'

const COLLECTIONS = [
  'palaestra_players',
  'palaestra_leagues',
  'palaestra_matches',
  'palaestra_audit',
  'palaestra_meta',
];
const IDS = ['ann', 'bob', 'cy', 'dee'];

const player = (name, displayRating, over = {}) => ({
  name,
  nickname: null,
  uid: null,
  seedRating: displayRating,
  fitRating: displayRating,
  displayRating,
  tier: config.tierFor(displayRating).tier,
  provisional: true,
  games: 0,
  gamesWon: 0,
  leagueIds: ['tue'],
  ...over,
});

const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const league = () => get('palaestra_leagues', 'tue');
const pairingOf = (a, b) => get('palaestra_leagues/tue/pairings', [a, b].sort().join('_'));
const auditsOf = async (action) =>
  (await db.collection('palaestra_audit').where('action', '==', action).get()).docs.map((d) =>
    d.data()
  );

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  const batch = db.batch();
  batch.set(
    db.collection('palaestra_players').doc('ann'),
    player('Ann Lee', 500, { uid: 'u-ann' })
  );
  batch.set(db.collection('palaestra_players').doc('bob'), player('Bob Marsh', 520));
  batch.set(db.collection('palaestra_players').doc('cy'), player('Cy Young', 480));
  batch.set(db.collection('palaestra_players').doc('dee'), player('Dee Holt', 450));
  batch.set(db.collection('palaestra_players').doc('eve'), player('Eve Ross', 470, { leagueIds: [] }));
  batch.set(db.collection('palaestra_leagues').doc('tue'), {
    name: 'Tuesday',
    status: 'active',
    admins: ['lea'],
    playerIds: IDS,
    memberUids: ['u-ann'],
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

// Starts and records a match, the first player winning to their race.
async function play(a, b, auth = APP_ADMIN) {
  const started = await start({ leagueId: 'tue', playerIds: [a, b], gameType: 8 }, auth);
  const match = started.data.match;
  const result = await record(
    { matchId: match.id, score: { [a]: match.race[a], [b]: 0 } },
    auth
  );
  return { id: match.id, result };
}

describe('due pairings', () => {
  test('a pairing may be played one cycle ahead, and no further', async () => {
    await play('ann', 'bob', ANN);
    await play('ann', 'bob', ANN); // one ahead
    expect((await pairingOf('ann', 'bob')).played).toBe(2);
    await refused(
      start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8 }, ANN),
      'failed-precondition',
      'Ann Lee and Bob Marsh have played a cycle ahead already: they can play again once the league reaches cycle 2.'
    );
  });

  test('nothing is played past the cycle limit', async () => {
    await db
      .collection('palaestra_leagues')
      .doc('tue')
      .update({ 'settings.cycleLimit': 1 });
    await play('ann', 'bob');
    await refused(
      start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8 }, APP_ADMIN),
      'failed-precondition',
      'Ann Lee and Bob Marsh have played all 1 cycle of the league.'
    );
  });
});

describe('advancing', () => {
  test('the league moves on with the result that reaches the threshold, and not before', async () => {
    // 6 pairings; 75% is 5 (4.5 rounded up).
    for (const [a, b] of [
      ['ann', 'bob'],
      ['ann', 'cy'],
      ['ann', 'dee'],
      ['bob', 'cy'],
    ]) {
      const { result } = await play(a, b);
      expect(result.data.cycle).toBeUndefined();
    }
    expect((await league()).currentCycle).toBe(1);
    const fifth = await play('bob', 'dee');
    expect(fifth.result.data.cycle).toBe(2);
    expect(fifth.result.message).toMatch(/Tuesday moves on to cycle 2\.$/);
    expect((await league()).currentCycle).toBe(2);
    const logged = await auditsOf('league.cycle');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      actor: 'boss',
      leagueId: 'tue',
      before: { currentCycle: 1 },
      after: { currentCycle: 2, by: 'threshold', settled: 5, total: 6 },
    });

    // A void doesn't move it back.
    await voidMatch({ matchId: fifth.id }, APP_ADMIN);
    expect((await pairingOf('bob', 'dee')).played).toBe(0);
    expect((await league()).currentCycle).toBe(2);
  });

  test('pairings played ahead can move it on more than one cycle at once', async () => {
    // Three pairings twice each (one ahead): 3 of 6 settled for cycles 1 and 2.
    for (const [a, b] of [
      ['ann', 'bob'],
      ['cy', 'dee'],
      ['ann', 'cy'],
    ]) {
      await play(a, b);
      await play(a, b);
    }
    expect((await league()).currentCycle).toBe(1);
    // Half is enough now: past cycle 1 and cycle 2 both.
    const r = await update({ leagueId: 'tue', settings: { advanceThreshold: 0.5 } }, APP_ADMIN);
    expect(r.message).toBe('Updated Tuesday. It moves on to cycle 3.');
    expect((await auditsOf('league.cycle')).map((e) => e.after.currentCycle).sort()).toEqual([
      2, 3,
    ]);
  });
});

describe('palaestraAdvanceCycle', () => {
  test('an admin moves the league on one cycle, logged; the standings follow', async () => {
    const r = await advance({ leagueId: 'tue' }, LEAGUE_ADMIN);
    expect(r.data.currentCycle).toBe(2);
    expect(r.message).toBe('Tuesday is in cycle 2 now, with 0 of 6 pairings played last cycle.');
    await advance({ leagueId: 'tue' }, APP_ADMIN);
    expect((await league()).currentCycle).toBe(3);
    const logged = await auditsOf('league.cycle');
    expect(logged.map((e) => e.after.by)).toEqual(['hand', 'hand']);
    // Cycle 3 with nothing played: every pairing owes two past cycles.
    const rows = await db.collection('palaestra_leagues/tue/standings').get();
    expect(rows.docs.map((d) => [d.id, d.data().behind]).sort()).toEqual([
      ['ann', 3],
      ['bob', 3],
      ['cy', 3],
      ['dee', 3],
    ]);
  });

  test('a player may not; nor anyone past the limit or in an archived league', async () => {
    await refused(advance({ leagueId: 'tue' }, ANN), 'permission-denied');
    await update({ leagueId: 'tue', settings: { cycleLimit: 2 } }, APP_ADMIN);
    await advance({ leagueId: 'tue' }, APP_ADMIN);
    await refused(
      advance({ leagueId: 'tue' }, APP_ADMIN),
      'failed-precondition',
      'Tuesday is in its last cycle (2). Raise the cycle limit to play on.'
    );
    await update({ leagueId: 'tue', status: 'archived' }, APP_ADMIN);
    await refused(advance({ leagueId: 'tue' }, APP_ADMIN), 'failed-precondition');
    expect((await league()).currentCycle).toBe(2);
  });
});

describe('settings', () => {
  test('the cycle limit can’t be set below the cycle the league is in', async () => {
    await advance({ leagueId: 'tue' }, APP_ADMIN);
    await advance({ leagueId: 'tue' }, APP_ADMIN);
    await refused(
      update({ leagueId: 'tue', settings: { cycleLimit: 2 } }, APP_ADMIN),
      'invalid-argument',
      'Tuesday is in cycle 3, so its cycle limit can’t be lower.'
    );
    await update({ leagueId: 'tue', settings: { cycleLimit: 3 } }, APP_ADMIN);
    expect((await league()).settings.cycleLimit).toBe(3);
  });

  test('a lower threshold moves the league on at once', async () => {
    await play('ann', 'bob');
    await play('cy', 'dee');
    await play('ann', 'cy');
    expect((await league()).currentCycle).toBe(1);
    const r = await update({ leagueId: 'tue', settings: { advanceThreshold: 0.5 } }, APP_ADMIN);
    expect(r.message).toBe('Updated Tuesday. It moves on to cycle 2.');
    expect((await league()).currentCycle).toBe(2);
  });
});

describe('late joiners (CY1)', () => {
  test('a player added in cycle 3 starts due on every pairing, their earlier cycles waived', async () => {
    await db.collection('palaestra_leagues').doc('tue').update({ currentCycle: 3 });
    const r = await setPlayers({ leagueId: 'tue', add: ['eve'] }, APP_ADMIN);
    expect(r.data).toMatchObject({ pairingsMade: 4, caughtUp: 8, currentCycle: 3 });
    const l = await league();
    for (const other of IDS) {
      const p = await pairingOf('eve', other);
      expect(p).toMatchObject({ played: 2, waived: 2 });
      expect(cycles.state(p, l)).toBe('due');
    }
  });

  test('a player removed and added back later starts due too', async () => {
    await setPlayers({ leagueId: 'tue', remove: ['dee'] }, APP_ADMIN);
    // Leaving in cycle 1 waives the cycle they were in (LG11).
    expect(await pairingOf('ann', 'dee')).toMatchObject({ played: 1, waived: 1 });
    await db.collection('palaestra_leagues').doc('tue').update({ currentCycle: 4 });
    await setPlayers({ leagueId: 'tue', add: ['dee'] }, APP_ADMIN);
    const l = await league();
    for (const other of ['ann', 'bob', 'cy']) {
      const p = await pairingOf('dee', other);
      expect(p).toMatchObject({ played: 3, waived: 3 });
      expect(cycles.state(p, l)).toBe('due');
    }
  });

  test('taking out an overdue player can move the rest on', async () => {
    // Every pairing played but dee's: 3 of 6, so cycle 1 holds.
    await play('ann', 'bob');
    await play('ann', 'cy');
    await play('bob', 'cy');
    expect((await league()).currentCycle).toBe(1);
    const r = await setPlayers({ leagueId: 'tue', remove: ['dee'] }, APP_ADMIN);
    expect(r.message).toMatch(/it moves on to cycle 2\.$/);
    expect((await league()).currentCycle).toBe(2);
  });
});

describe('behind in the standings (D11)', () => {
  test('the rebuild after a result counts each player’s overdue pairings', async () => {
    await advance({ leagueId: 'tue' }, APP_ADMIN);
    await advance({ leagueId: 'tue' }, APP_ADMIN); // cycle 3: everything overdue
    const { id } = await play('ann', 'bob');
    const again = await play('ann', 'bob'); // played 2: due, no longer overdue
    // P-203's trigger, run as Firestore would run it for the writes.
    const recompute = createRecomputeService({ db });
    for (const matchId of [id, again.id]) {
      await recompute.onMatchWritten(null, await get('palaestra_matches', matchId), matchId);
    }
    const row = async (pid) => (await get('palaestra_leagues/tue/standings', pid)).behind;
    expect(await row('ann')).toBe(2);
    expect(await row('bob')).toBe(2);
    expect(await row('cy')).toBe(3);
    expect(await row('dee')).toBe(3);
  });
});

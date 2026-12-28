'use strict';

/**
 * Forfeits and the maintenance sweep (planning/the-palaestra-design.md §7.2,
 * §7.3; LG7, LG10, CY2–CY5, D7, D10; P-402 / #1029): the callables through
 * functions/index.js against the Firestore emulator.
 *
 * A player forfeits themselves and is refused forfeiting their opponent; an
 * admin forfeits either or both; a live match conceded becomes the forfeit
 * with its racks; a forfeit counts its pairing, can move the league on, is
 * voided by the admins and gives the pairing its count back. The standings
 * count a forfeit as a match won and lost, with 2 and 0 points and no games,
 * and a double forfeit a loss for both; the ratings never see one. The
 * overdue report lists the pairings owing the threshold's past cycles with
 * LG10's suggestions, and the sweep settles every past cycle owed by a forfeit
 * each or a waiver each, refusing a row that has moved while applying the rest.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-forfeits --verbose"
 */

const PROJECT = 'demo-palaestra-forfeits';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const config = require('../functions/palaestra/config');
const { createRecomputeService, needsRecompute } = require('../functions/palaestra/recompute');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

const db = getFirestore();
const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });
const start = (data, auth) => call(functions.palaestraStartMatch, data, auth);
const record = (data, auth) => call(functions.palaestraRecordResult, data, auth);
const recordGame = (data, auth) => call(functions.palaestraRecordGame, data, auth);
const voidMatch = (data, auth) => call(functions.palaestraVoidMatch, data, auth);
const editMatch = (data, auth) => call(functions.palaestraEditMatch, data, auth);
const editGames = (data, auth) => call(functions.palaestraEditGames, data, auth);
const forfeit = (data, auth) => call(functions.palaestraForfeit, data, auth);
const report = (data, auth) => call(functions.palaestraOverdueReport, data, auth);
const sweep = (data, auth) => call(functions.palaestraApplySweep, data, auth);
const refused = (promise, code, message) =>
  expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });

const APP_ADMIN = { uid: 'boss', token: { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true } };
const LEAGUE_ADMIN = { uid: 'lea', token: { apps: ['palaestra'] } }; // runs 'tue'
const ANN = { uid: 'u-ann', token: { apps: ['palaestra'] } }; // plays as 'ann'
const BOB = { uid: 'u-bob', token: { apps: ['palaestra'] } }; // plays as 'bob'
const EVE = { uid: 'u-eve', token: { apps: ['palaestra'] } }; // in no league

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
const row = (id) => get('palaestra_leagues/tue/standings', id);
const auditsOf = async (action) =>
  (await db.collection('palaestra_audit').where('action', '==', action).get()).docs.map((d) =>
    d.data()
  );
const matchesWith = async (status) =>
  (await db.collection('palaestra_matches').where('status', '==', status).get()).docs.map((d) => ({
    id: d.id,
    ...d.data(),
  }));
const setPairing = (a, b, data) =>
  db.collection('palaestra_leagues/tue/pairings').doc([a, b].sort().join('_')).update(data);
const setLeague = (data) => db.collection('palaestra_leagues').doc('tue').update(data);

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  const batch = db.batch();
  batch.set(
    db.collection('palaestra_players').doc('ann'),
    player('Ann Lee', 500, { uid: 'u-ann' })
  );
  batch.set(
    db.collection('palaestra_players').doc('bob'),
    player('Bob Marsh', 520, { uid: 'u-bob' })
  );
  batch.set(db.collection('palaestra_players').doc('cy'), player('Cy Young', 480));
  batch.set(db.collection('palaestra_players').doc('dee'), player('Dee Holt', 450));
  batch.set(db.collection('palaestra_leagues').doc('tue'), {
    name: 'Tuesday',
    status: 'active',
    admins: ['lea'],
    playerIds: IDS,
    memberUids: ['u-ann', 'u-bob'],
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

const BY = (...ids) => ({ leagueId: 'tue', playerIds: ['ann', 'bob'], byIds: ids });

describe('an explicit forfeit (CY3, CY4, D10)', () => {
  test('a player forfeits themselves: a match, the pairing counted, the standings and the audit', async () => {
    const result = await forfeit(BY('ann'), ANN);
    expect(result.message).toBe(
      'Ann Lee forfeited: Bob Marsh is given the match, with no games counted.'
    );
    const match = (await matchesWith('forfeit'))[0];
    expect(match).toMatchObject({
      leagueId: 'tue',
      tournamentId: null,
      playerIds: ['ann', 'bob'],
      status: 'forfeit',
      score: null,
      winnerId: 'bob',
      forfeit: { byIds: ['ann'], kind: 'explicit', cycle: 1 },
      recordedBy: 'u-ann',
    });
    expect(result.data.match.id).toBe(match.id);
    expect(await pairingOf('ann', 'bob')).toMatchObject({ played: 1, liveMatchId: null });
    // A match won and lost, 2 points and 0, and no games (CY3).
    expect(await row('bob')).toMatchObject({
      mw: 1,
      ml: 0,
      points: 2,
      gw: 0,
      gl: 0,
      forfeitsFor: 1,
      forfeitsAgainst: 0,
    });
    expect(await row('ann')).toMatchObject({
      mw: 0,
      ml: 1,
      points: 0,
      gw: 0,
      gl: 0,
      forfeitsFor: 0,
      forfeitsAgainst: 1,
    });
    expect((await row('bob')).rank).toBe(1);
    const audits = await auditsOf('match.forfeit');
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'u-ann',
      leagueId: 'tue',
      target: { type: 'match', id: match.id },
      after: { status: 'forfeit', winnerId: 'bob', byIds: ['ann'], kind: 'explicit', cycle: 1 },
    });
  });

  test('a player can’t forfeit their opponent, or both, or a pairing that isn’t theirs', async () => {
    await refused(
      forfeit(BY('bob'), ANN),
      'permission-denied',
      'A player may only forfeit for themselves. An admin of the league, or an app admin, records the other player’s forfeit.'
    );
    await refused(forfeit(BY('ann', 'bob'), ANN), 'permission-denied');
    await refused(
      forfeit(BY('ann'), EVE),
      'permission-denied',
      'Only one of the two players, an admin of the league, or an app admin may forfeit this pairing.'
    );
    await refused(
      forfeit({ leagueId: 'tue', playerIds: ['cy', 'dee'], byIds: ['cy'] }, ANN),
      'permission-denied'
    );
    expect(await matchesWith('forfeit')).toHaveLength(0);
    expect((await pairingOf('ann', 'bob')).played).toBe(0);
  });

  test('an admin forfeits either player, or both', async () => {
    await forfeit(BY('bob'), LEAGUE_ADMIN);
    expect((await matchesWith('forfeit'))[0]).toMatchObject({
      winnerId: 'ann',
      forfeit: { byIds: ['bob'] },
    });
    // Both: a loss for each, no winner (CY3).
    await forfeit({ leagueId: 'tue', playerIds: ['cy', 'dee'], byIds: ['dee', 'cy'] }, APP_ADMIN);
    const double = (await matchesWith('forfeit')).find((m) => m.playerIds.includes('cy'));
    expect(double).toMatchObject({ winnerId: null, forfeit: { byIds: ['cy', 'dee'] } });
    for (const id of ['cy', 'dee']) {
      expect(await row(id)).toMatchObject({
        mw: 0,
        ml: 1,
        points: 0,
        forfeitsFor: 0,
        forfeitsAgainst: 1,
      });
    }
    expect(await row('ann')).toMatchObject({ mw: 1, points: 2, forfeitsFor: 1 });
  });

  test('a live match conceded becomes the forfeit, its racks kept and counted for nothing (CY5)', async () => {
    const started = await start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8 }, ANN);
    const id = started.data.match.id;
    await recordGame({ matchId: id, rack: 1, winnerId: 'ann' }, ANN);
    await recordGame({ matchId: id, rack: 2, winnerId: 'bob' }, ANN);
    const result = await forfeit(BY('ann'), ANN);
    expect(result.message).toContain('forfeited the live match');
    expect(result.data.match.id).toBe(id);
    expect(await matchesWith('live')).toHaveLength(0);
    const match = await get('palaestra_matches', id);
    expect(match).toMatchObject({
      status: 'forfeit',
      score: null,
      winnerId: 'bob',
      forfeit: { byIds: ['ann'], kind: 'explicit', cycle: 1 },
    });
    expect(match.games.map((g) => g.winnerId)).toEqual(['ann', 'bob']);
    expect(await pairingOf('ann', 'bob')).toMatchObject({ played: 1, liveMatchId: null });
    // The racks count for no game W–L.
    expect(await row('bob')).toMatchObject({ mw: 1, gw: 0, gl: 0 });
    expect(await row('ann')).toMatchObject({ ml: 1, gw: 0, gl: 0 });
    expect((await auditsOf('match.forfeit'))[0].after.conceded).toBe(true);
    // And nothing more can be scored or recorded on it.
    await refused(
      recordGame({ matchId: id, rack: 3, winnerId: 'ann' }, ANN),
      'failed-precondition',
      'This match was forfeited.'
    );
    await refused(record({ matchId: id, score: { ann: 3, bob: 0 } }, ANN), 'failed-precondition');
    await refused(
      editMatch({ matchId: id, score: { ann: 3, bob: 0 } }, APP_ADMIN),
      'failed-precondition'
    );
    await refused(
      editGames({ matchId: id, version: 2, games: [] }, APP_ADMIN),
      'failed-precondition',
      'This match was forfeited: its racks count for nothing and can’t be edited.'
    );
  });

  test('a pairing already played a cycle ahead can’t be forfeited, nor one in an archived league', async () => {
    await forfeit(BY('ann'), ANN);
    await forfeit(BY('ann'), ANN); // one ahead
    await refused(
      forfeit(BY('ann'), ANN),
      'failed-precondition',
      'Ann Lee and Bob Marsh have played a cycle ahead already: they can play again once the league reaches cycle 2.'
    );
    await setLeague({ status: 'archived' });
    await refused(
      forfeit({ leagueId: 'tue', playerIds: ['cy', 'dee'], byIds: ['cy'] }, APP_ADMIN),
      'failed-precondition',
      'Tuesday is archived: its pairings can’t be forfeited.'
    );
  });

  test('a request sent twice forfeits once', async () => {
    const requestId = 'req-0001-abcd';
    await forfeit({ ...BY('ann'), requestId }, ANN);
    const again = await forfeit({ ...BY('ann'), requestId }, ANN);
    expect(again.data.done).toBe(true);
    expect(await matchesWith('forfeit')).toHaveLength(1);
    expect((await pairingOf('ann', 'bob')).played).toBe(1);
    expect(await auditsOf('match.forfeit')).toHaveLength(1);
  });

  test('the league moves on with the forfeit that settles enough pairings (D8)', async () => {
    const pairs = [
      ['ann', 'bob'],
      ['ann', 'cy'],
      ['ann', 'dee'],
      ['bob', 'cy'],
    ];
    for (const [a, b] of pairs) {
      await forfeit({ leagueId: 'tue', playerIds: [a, b], byIds: [a] }, LEAGUE_ADMIN);
    }
    expect((await league()).currentCycle).toBe(1);
    const last = await forfeit(
      { leagueId: 'tue', playerIds: ['bob', 'dee'], byIds: ['dee'] },
      LEAGUE_ADMIN
    );
    expect((await league()).currentCycle).toBe(2); // 5 of 6 settled: 75% reached
    expect(last.message).toContain('Tuesday moves on to cycle 2.');
    expect(last.data.cycle).toBe(2);
    const moves = await auditsOf('league.cycle');
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({
      actor: 'lea',
      after: { currentCycle: 2, by: 'threshold', settled: 5, total: 6 },
    });
  });
});

describe('voiding a forfeit', () => {
  test('the admins void it; the pairing has its count back and the table its rows', async () => {
    const { data } = await forfeit(BY('ann'), ANN);
    const id = data.match.id;
    // Not the player who forfeited, nor the other one.
    await refused(voidMatch({ matchId: id }, ANN), 'permission-denied');
    await refused(voidMatch({ matchId: id }, BOB), 'permission-denied');
    const result = await voidMatch({ matchId: id, reason: 'Sent by mistake' }, LEAGUE_ADMIN);
    expect(result.message).toBe('Voided the forfeit between Ann Lee and Bob Marsh.');
    expect((await get('palaestra_matches', id)).status).toBe('void');
    expect(await pairingOf('ann', 'bob')).toMatchObject({ played: 0 });
    expect(await row('bob')).toMatchObject({ mw: 0, points: 0, forfeitsFor: 0 });
    expect(await row('ann')).toMatchObject({ ml: 0, forfeitsAgainst: 0 });
    await refused(voidMatch({ matchId: id }, LEAGUE_ADMIN), 'failed-precondition');
    expect(await auditsOf('match.void')).toHaveLength(1);
  });

  test('a voided conceded live match gives the pairing its count back too', async () => {
    const started = await start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8 }, ANN);
    await forfeit(BY('bob'), BOB);
    await voidMatch({ matchId: started.data.match.id }, APP_ADMIN);
    expect(await pairingOf('ann', 'bob')).toMatchObject({ played: 0, liveMatchId: null });
    // It can be played again.
    await start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8 }, ANN);
  });
});

describe('the ratings never see a forfeit (LG7)', () => {
  test('a forfeit, with racks or without, changes no rating or count', async () => {
    const recompute = createRecomputeService({ db });
    // One real result, then the fit.
    const started = await start(
      { leagueId: 'tue', playerIds: ['cy', 'dee'], gameType: 8 },
      APP_ADMIN
    );
    const real = started.data.match;
    await record({ matchId: real.id, score: { cy: real.race.cy, dee: 0 } }, APP_ADMIN);
    await recompute.run(null);
    const ratings = async () =>
      Object.fromEntries(
        await Promise.all(
          IDS.map(async (id) => {
            const p = await get('palaestra_players', id);
            return [id, [p.fitRating, p.displayRating, p.games, p.gamesWon, p.stats]];
          })
        )
      );
    const before = await ratings();

    // One forfeit with racks (a conceded live match) and one with none.
    const live = await start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8 }, ANN);
    for (let rack = 1; rack <= 3; rack++) {
      await recordGame({ matchId: live.data.match.id, rack, winnerId: 'bob' }, ANN);
    }
    const liveBefore = await get('palaestra_matches', live.data.match.id);
    await forfeit(BY('ann'), ANN);
    const liveAfter = await get('palaestra_matches', live.data.match.id);
    await forfeit({ leagueId: 'tue', playerIds: ['ann', 'cy'], byIds: ['cy'] }, APP_ADMIN);
    const plain = (await matchesWith('forfeit')).find((m) => m.playerIds.includes('cy'));

    // The trigger sees neither as a reason to refit...
    expect(needsRecompute(liveBefore, liveAfter)).toBe(false);
    expect(needsRecompute(null, plain)).toBe(false);
    // ...and a refit anyway counts neither.
    await recompute.run(null);
    expect(await ratings()).toEqual(before);
    // The standings do count them, through that same refit.
    expect(await row('bob')).toMatchObject({ mw: 1, forfeitsFor: 1, gw: 0 });
    expect(await row('ann')).toMatchObject({ mw: 1, ml: 1, forfeitsFor: 1, forfeitsAgainst: 1 });
    // The one real result is still there.
    expect(await row('cy')).toMatchObject({ mw: 1, ml: 1, gw: real.race.cy, gl: 0 });
    // And a refit after a void of the forfeit takes it off again.
    await voidMatch({ matchId: live.data.match.id }, APP_ADMIN);
    await recompute.run(null);
    expect(await row('bob')).toMatchObject({ mw: 0, forfeitsFor: 0 });
  });
});

// The league in cycle 4 with every pairing at a different count (played → past
// cycles owed, which is 3 − played):
//   ann–bob 0 → 3     ann–cy 1 → 2      ann–dee 2 → 1 (below the threshold)
//   bob–cy 3 → due    bob–dee 4 → ahead  cy–dee 0 → 3
// Overdue (owing 2 or more, so behind): ann 3 (bob, cy, dee), bob 1, cy 2, dee 2.
async function overdueLeague() {
  await setLeague({ currentCycle: 4 });
  const played = { ann_bob: 0, ann_cy: 1, ann_dee: 2, bob_cy: 3, bob_dee: 4, cy_dee: 0 };
  for (const [key, n] of Object.entries(played)) {
    const [a, b] = key.split('_');
    await setPairing(a, b, { played: n });
  }
}

describe('the overdue report (LG10, D7)', () => {
  test('lists the pairings owing the threshold, most owed first, with who is behind and the suggestion', async () => {
    await overdueLeague();
    const result = await report({ leagueId: 'tue' }, LEAGUE_ADMIN);
    expect(result.message).toBe('3 pairings owe 2 or more past cycles in Tuesday.');
    expect(result.data).toMatchObject({ currentCycle: 4, threshold: 2, name: 'Tuesday' });
    expect(
      result.data.rows.map((r) => [r.pairingId, r.owed, r.aBehind, r.bBehind, r.suggest])
    ).toEqual([
      // The player more behind forfeits (Ann, 3 against Bob's 1)...
      ['ann_bob', 3, 3, 1, 'forfeitA'],
      // ...equally behind (Cy and Dee, 2 each), waive...
      ['cy_dee', 3, 2, 2, 'waive'],
      // ...and Ann again, 3 against Cy's 2.
      ['ann_cy', 2, 3, 2, 'forfeitA'],
    ]);
    expect(result.data.rows[0]).toMatchObject({
      a: 'ann',
      b: 'bob',
      aName: 'Ann Lee',
      bName: 'Bob Marsh',
      played: 0,
    });
    // The player named second can be the one more behind: Dee, 3 against Cy's 2.
    await setPairing('ann', 'cy', { played: 3 });
    await setPairing('bob', 'cy', { played: 0 });
    await setPairing('bob', 'dee', { played: 0 });
    const again = await report({ leagueId: 'tue' }, APP_ADMIN);
    const cyDee = again.data.rows.find((r) => r.pairingId === 'cy_dee');
    expect(cyDee).toMatchObject({ aBehind: 2, bBehind: 3, suggest: 'forfeitB' });
  });

  test('uses the league’s threshold, leaves out a player who has left, and says when nothing is owed', async () => {
    await overdueLeague();
    await setLeague({ 'settings.overdueThreshold': 3 });
    const three = await report({ leagueId: 'tue' }, APP_ADMIN);
    expect(three.data.rows.map((r) => r.pairingId)).toEqual(['ann_bob', 'cy_dee']);
    await setLeague({ playerIds: ['ann', 'bob', 'cy'] }); // dee has left (LG11)
    const left = await report({ leagueId: 'tue' }, APP_ADMIN);
    expect(left.data.rows.map((r) => r.pairingId)).toEqual(['ann_bob']);
    await setLeague({ 'settings.overdueThreshold': 4 });
    const none = await report({ leagueId: 'tue' }, APP_ADMIN);
    expect(none.data.rows).toEqual([]);
    expect(none.message).toBe('Nothing in Tuesday owes 4 or more past cycles.');
  });

  test('is for the league’s admins and the app admins', async () => {
    await refused(report({ leagueId: 'tue' }, ANN), 'permission-denied');
    await refused(report({ leagueId: 'nope' }, APP_ADMIN), 'not-found');
    await report({ leagueId: 'tue' }, LEAGUE_ADMIN);
  });
});

describe('the sweep (CY2, D10)', () => {
  const rowsOf = (...rows) => ({ leagueId: 'tue', rows });

  test('a row three cycles behind writes three forfeits, each for its cycle, and leaves the pairing due', async () => {
    await overdueLeague();
    const result = await sweep(
      rowsOf({ pairingId: 'ann_bob', choice: 'forfeitA', owed: 3 }),
      LEAGUE_ADMIN
    );
    expect(result.message).toBe('Swept 1 pairing in Tuesday: 3 forfeits.');
    const forfeits = await matchesWith('forfeit');
    expect(forfeits).toHaveLength(3);
    expect(forfeits.map((m) => m.forfeit.cycle).sort()).toEqual([1, 2, 3]);
    for (const m of forfeits) {
      expect(m).toMatchObject({
        playerIds: ['ann', 'bob'],
        winnerId: 'bob',
        score: null,
        forfeit: { byIds: ['ann'], kind: 'sweep' },
        recordedBy: 'lea',
      });
    }
    // Played 3 of 4: due in the current cycle only.
    expect(await pairingOf('ann', 'bob')).toMatchObject({ played: 3, waived: 0 });
    // Three matches won and lost.
    expect(await row('bob')).toMatchObject({ mw: 3, points: 6, forfeitsFor: 3 });
    expect(await row('ann')).toMatchObject({ ml: 3, forfeitsAgainst: 3, behind: 2 });
    expect(await auditsOf('match.forfeit')).toHaveLength(3);
    const sweeps = await auditsOf('league.sweep');
    expect(sweeps).toHaveLength(1);
    expect(sweeps[0]).toMatchObject({
      actor: 'lea',
      leagueId: 'tue',
      after: { applied: 1, forfeits: 3, waivers: 0 },
    });
  });

  test('both forfeit, or the other side: each match says who', async () => {
    await overdueLeague();
    await sweep(
      rowsOf(
        { pairingId: 'ann_cy', choice: 'both', owed: 2 },
        { pairingId: 'cy_dee', choice: 'forfeitB', owed: 3 }
      ),
      APP_ADMIN
    );
    const forfeits = await matchesWith('forfeit');
    const double = forfeits.filter((m) => m.playerIds.includes('ann'));
    expect(double).toHaveLength(2);
    expect(double.every((m) => m.winnerId === null && m.forfeit.byIds.length === 2)).toBe(true);
    const dee = forfeits.filter((m) => m.playerIds.includes('dee'));
    expect(dee).toHaveLength(3);
    expect(dee.every((m) => m.winnerId === 'cy' && m.forfeit.byIds[0] === 'dee')).toBe(true);
    expect(await row('cy')).toMatchObject({ mw: 3, ml: 2, forfeitsFor: 3, forfeitsAgainst: 2 });
  });

  test('a waiver row settles each past cycle with no match and no points, audited each', async () => {
    await overdueLeague();
    const result = await sweep(
      rowsOf({ pairingId: 'cy_dee', choice: 'waive', owed: 3 }),
      APP_ADMIN
    );
    expect(result.message).toBe('Swept 1 pairing in Tuesday: 3 waivers.');
    expect(await matchesWith('forfeit')).toHaveLength(0);
    expect(await pairingOf('cy', 'dee')).toMatchObject({ played: 3, waived: 3 });
    const waivers = await auditsOf('pairing.waive');
    expect(waivers).toHaveLength(3);
    expect(waivers.map((w) => w.after.played).sort()).toEqual([1, 2, 3]);
    expect(waivers[0]).toMatchObject({
      leagueId: 'tue',
      target: { type: 'pairing', id: 'cy_dee' },
    });
    expect(await row('cy')).toMatchObject({ mw: 0, ml: 0, points: 0 });
  });

  test('a row that has moved is refused and the rest applied; leave leaves it', async () => {
    await overdueLeague();
    // Someone played ann_cy since the report: it owed 2 past cycles, now 1.
    await setPairing('ann', 'cy', { played: 2 });
    const result = await sweep(
      rowsOf(
        { pairingId: 'ann_cy', choice: 'forfeitA', owed: 2 },
        { pairingId: 'ann_bob', choice: 'leave', owed: 3 },
        { pairingId: 'cy_dee', choice: 'waive', owed: 3 }
      ),
      APP_ADMIN
    );
    expect(result.data).toMatchObject({ applied: 1, refused: 1, left: 1, waivers: 3, forfeits: 0 });
    const byPair = Object.fromEntries(result.data.rows.map((r) => [r.pairingId, r]));
    expect(byPair.ann_cy).toMatchObject({
      status: 'refused',
      reason: 'It owes 1 past cycle now, not 2: it has moved since the report.',
    });
    expect(byPair.ann_bob.status).toBe('left');
    expect(byPair.cy_dee.status).toBe('applied');
    expect(result.message).toBe(
      'Swept 1 pairing in Tuesday: 3 waivers. 1 pairing left as they were. 1 row was refused.'
    );
    expect(await pairingOf('ann', 'cy')).toMatchObject({ played: 2 });
    expect(await pairingOf('ann', 'bob')).toMatchObject({ played: 0 });
    expect(await matchesWith('forfeit')).toHaveLength(0);
    // The batch is logged with every row's outcome.
    const [logged] = await auditsOf('league.sweep');
    expect(logged.after).toMatchObject({ applied: 1, refused: 1, left: 1 });
    expect(logged.after.rows).toHaveLength(3);
    // Sent again, what was done is refused as moved, and nothing is written twice.
    const again = await sweep(rowsOf({ pairingId: 'cy_dee', choice: 'waive', owed: 3 }), APP_ADMIN);
    expect(again.data.refused).toBe(1);
    expect(again.message).toBe('Nothing was swept in Tuesday. 1 row was refused.');
    expect(await pairingOf('cy', 'dee')).toMatchObject({ played: 3, waived: 3 });
    expect(await auditsOf('league.sweep')).toHaveLength(1);
  });

  test('refuses a pairing with a live match, a player who left, and a pairing that isn’t there', async () => {
    await overdueLeague();
    const live = await db
      .collection('palaestra_matches')
      .add({ leagueId: 'tue', playerIds: ['ann', 'bob'], status: 'live' });
    await setPairing('ann', 'bob', { liveMatchId: live.id });
    await setLeague({ playerIds: ['ann', 'bob', 'cy'] }); // dee left
    const result = await sweep(
      rowsOf(
        { pairingId: 'ann_bob', choice: 'waive', owed: 3 },
        { pairingId: 'cy_dee', choice: 'waive', owed: 3 },
        { pairingId: 'zed_yan', choice: 'waive', owed: 3 }
      ),
      APP_ADMIN
    );
    const byPair = Object.fromEntries(result.data.rows.map((r) => [r.pairingId, r.reason]));
    expect(byPair.ann_bob).toBe(
      'Ann Lee and Bob Marsh have a match going. Record or void it first.'
    );
    expect(byPair.cy_dee).toBe('One of the two players has left the league.');
    expect(byPair.zed_yan).toBe('There is no such pairing in this league.');
    expect(result.data.applied).toBe(0);
  });

  test('is for admins, not for a league that is archived, and checks its rows', async () => {
    await overdueLeague();
    const row1 = { pairingId: 'ann_bob', choice: 'waive', owed: 3 };
    await refused(sweep(rowsOf(row1), ANN), 'permission-denied');
    await refused(sweep(rowsOf({ ...row1, choice: 'delete' }), APP_ADMIN), 'invalid-argument');
    await refused(sweep(rowsOf({ ...row1, owed: 0 }), APP_ADMIN), 'invalid-argument');
    await refused(sweep(rowsOf(row1, row1), APP_ADMIN), 'invalid-argument');
    await refused(sweep({ leagueId: 'tue', rows: 'all' }, APP_ADMIN), 'invalid-argument');
    await setLeague({ status: 'archived' });
    await refused(
      sweep(rowsOf(row1), APP_ADMIN),
      'failed-precondition',
      'Tuesday is archived. Make it active again to sweep it.'
    );
    expect((await pairingOf('ann', 'bob')).played).toBe(0);
  });

  test('a swept pairing is playable again in the current cycle, and a forfeit voided from a sweep gives one cycle back', async () => {
    await overdueLeague();
    await sweep(rowsOf({ pairingId: 'ann_bob', choice: 'forfeitB', owed: 3 }), APP_ADMIN);
    // Due in cycle 4: it can be played now.
    await start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8 }, ANN);
    await voidMatch({ matchId: (await matchesWith('live'))[0].id }, ANN);
    const [one] = await matchesWith('forfeit');
    await voidMatch({ matchId: one.id }, APP_ADMIN);
    expect(await pairingOf('ann', 'bob')).toMatchObject({ played: 2 });
  });
});

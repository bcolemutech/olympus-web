'use strict';

/**
 * The Palaestra's matches (planning/the-palaestra-design.md §5.3, §6.2, §6.3,
 * §11; RA7, LG3, LG4, D6; P-205 / #962): the start, record, edit and void
 * callables through functions/index.js against the Firestore emulator. Start
 * locks the race and keeps it after the ratings change; a score that doesn't
 * fit the race is refused (winner short, loser at their target, past a
 * target); who may start, record, edit and void (D6: a live match by its
 * players too, a final one by the admins only); one live match per
 * pairing; the pairing's count after a result and a void; every change
 * audited; and the recompute (P-203's trigger, run here as the trigger would
 * be) refitting after a result, an edit and a void.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-matches --verbose"
 */

const PROJECT = 'demo-palaestra-matches';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const config = require('../functions/palaestra/config');
const races = require('../functions/palaestra/race');
const { createRecomputeService } = require('../functions/palaestra/recompute');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

const db = getFirestore();
const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });
const start = (data, auth) => call(functions.palaestraStartMatch, data, auth);
const record = (data, auth) => call(functions.palaestraRecordResult, data, auth);
const edit = (data, auth) => call(functions.palaestraEditMatch, data, auth);
const voidMatch = (data, auth) => call(functions.palaestraVoidMatch, data, auth);
const refused = (promise, code, message) =>
  expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });

const APP_ADMIN = { uid: 'boss', token: { apps: ['palaestra'], roles: { palaestra: 'admin' } } };
const LEAGUE_ADMIN = { uid: 'lea', token: { apps: ['palaestra'] } }; // runs 'tue'
const ANN = { uid: 'u-ann', token: { apps: ['palaestra'] } }; // plays as 'ann'
const BOB = { uid: 'u-bob', token: { apps: ['palaestra'] } }; // plays as 'bob'
const CY = { uid: 'u-cy', token: { apps: ['palaestra'] } }; // plays as 'cy', not in these matches
const NO_APP = { uid: 'u-ann', token: { apps: ['muse'] } };

const COLLECTIONS = [
  'palaestra_players',
  'palaestra_leagues',
  'palaestra_matches',
  'palaestra_audit',
  'palaestra_meta',
];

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

const pairing = (a, b) => ({
  a,
  b,
  played: 0,
  waived: 0,
  lastMatchId: null,
  liveMatchId: null,
  lastPlayedAt: null,
  overdue: false,
});

const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const pair = async (id) => get('palaestra_leagues/tue/pairings', id);
const audits = async () =>
  (await db.collection('palaestra_audit').get()).docs
    .map((d) => d.data())
    .sort((x, y) => x.at.toMillis() - y.at.toMillis());

// P-203's trigger, run as Firestore would run it for a write of a match.
const ratings = () => createRecomputeService({ db });
async function trigger(matchId, before) {
  const after = await get('palaestra_matches', matchId);
  return ratings().onMatchWritten(before || null, after || null, matchId);
}

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  const docs = [
    ['palaestra_players', 'ann', player('Ann Lee', 500, { uid: 'u-ann' })],
    ['palaestra_players', 'bob', player('Bob Marsh', 600, { uid: 'u-bob' })],
    ['palaestra_players', 'cy', player('Cy Young', 440, { uid: 'u-cy' })],
    ['palaestra_players', 'out', player('Out Side', 450, { leagueIds: [] })],
    [
      'palaestra_leagues',
      'tue',
      {
        name: 'Tuesday',
        status: 'active',
        admins: ['lea'],
        playerIds: ['ann', 'bob', 'cy'],
        memberUids: ['u-ann', 'u-bob', 'u-cy'],
        settings: { ...config.DEFAULT_LEAGUE_SETTINGS },
        currentCycle: 1,
      },
    ],
    ['palaestra_leagues/tue/pairings', 'ann_bob', pairing('ann', 'bob')],
    ['palaestra_leagues/tue/pairings', 'ann_cy', pairing('ann', 'cy')],
    ['palaestra_leagues/tue/pairings', 'bob_cy', pairing('bob', 'cy')],
  ];
  for (const [collection, id, data] of docs) await db.collection(collection).doc(id).set(data);
});

afterAll(() => functionsTest.cleanup());

const startAnnBob = (auth = ANN, gameType = 8) =>
  start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType }, auth);

describe('palaestraStartMatch', () => {
  test('locks the race from the current ratings, live, on the pairing', async () => {
    const result = await startAnnBob();
    const id = result.data.match.id;
    expect(result.message).toBe('Started Ann Lee v Bob Marsh, 8-ball: Bob Marsh 5 : 3 Ann Lee.');
    const match = await get('palaestra_matches', id);
    const plan = races.race(500, 600, { settings: config.DEFAULT_LEAGUE_SETTINGS });
    expect(match).toMatchObject({
      leagueId: 'tue',
      tournamentId: null,
      round: null,
      playerIds: ['ann', 'bob'],
      status: 'live',
      gameType: 8,
      firstBreak: null,
      breakFormat: 'alternate',
      race: races.forMatch('ann', 'bob', plan),
      score: { ann: 0, bob: 0 },
      winnerId: null,
      startedBy: 'u-ann',
      recordedBy: null,
      finalAt: null,
    });
    expect(match.race).toMatchObject({ ann: 3, bob: 5, base: 4, roundBonus: 0 });
    expect(match.startedAt.toMillis()).toBeGreaterThan(0);
    expect(await pair('ann_bob')).toMatchObject({ liveMatchId: id, played: 0 });
    const [entry] = await audits();
    expect(entry).toMatchObject({
      actor: 'u-ann',
      action: 'match.start',
      leagueId: 'tue',
      target: { type: 'match', id },
      after: { playerIds: ['ann', 'bob'], gameType: 8 },
    });
  });

  test('keeps who breaks first and the league’s break format, nothing about a lag or a flip (P-301)', async () => {
    await db
      .collection('palaestra_leagues')
      .doc('tue')
      .update({ 'settings.breakFormat': 'winner' });
    const result = await start(
      { leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 9, firstBreak: 'bob' },
      ANN
    );
    expect(result.message).toBe(
      'Started Ann Lee v Bob Marsh, 9-ball: Bob Marsh 5 : 3 Ann Lee. Bob Marsh breaks.'
    );
    const id = result.data.match.id;
    const match = await get('palaestra_matches', id);
    expect(match).toMatchObject({ firstBreak: 'bob', breakFormat: 'winner' });
    expect(match).not.toHaveProperty('lag');
    expect(result.data.match).toMatchObject({ firstBreak: 'bob', breakFormat: 'winner' });
    const [entry] = await audits();
    expect(entry.after).toMatchObject({ firstBreak: 'bob', breakFormat: 'winner' });

    // The league changes its format afterwards; the match keeps the one it began with.
    await db
      .collection('palaestra_leagues')
      .doc('tue')
      .update({ 'settings.breakFormat': 'alternate' });
    expect((await get('palaestra_matches', id)).breakFormat).toBe('winner');
  });

  test('a league whose settings have no break format locks the default', async () => {
    await db.collection('palaestra_leagues').doc('tue').update({ settings: {} });
    const id = (await startAnnBob()).data.match.id;
    expect((await get('palaestra_matches', id)).breakFormat).toBe('alternate');
  });

  test('who breaks first is one of the two players, or not named', async () => {
    for (const firstBreak of ['cy', 'nobody', 7, '']) {
      await refused(
        start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8, firstBreak }, ANN),
        'invalid-argument',
        'Who breaks first is one of the two players.'
      );
    }
    const none = await start(
      { leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8, firstBreak: null },
      ANN
    );
    expect(none.message).not.toMatch(/breaks\.$/);
    expect((await get('palaestra_matches', none.data.match.id)).firstBreak).toBeNull();
    expect(await pair('ann_bob')).toMatchObject({ liveMatchId: none.data.match.id });
  });

  test('keeps the race locked after the ratings change, and after a recompute', async () => {
    const id = (await startAnnBob()).data.match.id;
    const locked = (await get('palaestra_matches', id)).race;
    await db.collection('palaestra_players').doc('bob').update({ displayRating: 800 });
    await db.collection('palaestra_players').doc('ann').update({ displayRating: 300 });
    await ratings().run(null);
    expect((await get('palaestra_matches', id)).race).toEqual(locked);
    // And it is the locked race the score is held to.
    await record({ matchId: id, score: { ann: 3, bob: 1 } }, ANN);
    expect(await get('palaestra_matches', id)).toMatchObject({ status: 'final', winnerId: 'ann' });
  });

  test('under the league’s settings', async () => {
    await db
      .collection('palaestra_leagues')
      .doc('tue')
      .update({ 'settings.raceBase': 5, 'settings.raceMax': 7 });
    const id = (await startAnnBob()).data.match.id;
    expect((await get('palaestra_matches', id)).race.base).toBe(5);
  });

  test('a player of the match, the league’s admin and an app admin may start one; others not', async () => {
    for (const who of [BOB, LEAGUE_ADMIN, APP_ADMIN]) {
      const id = (await startAnnBob(who)).data.match.id;
      await voidMatch({ matchId: id }, APP_ADMIN);
    }
    await refused(startAnnBob(CY), 'permission-denied');
    await refused(
      start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType: 8 }, undefined),
      'unauthenticated'
    );
    await refused(startAnnBob(NO_APP), 'permission-denied');
    expect(await pair('ann_bob')).toMatchObject({ liveMatchId: null });
  });

  test('a second live match on the pairing is refused, until the first is recorded', async () => {
    const id = (await startAnnBob()).data.match.id;
    await refused(
      startAnnBob(BOB, 9),
      'failed-precondition',
      'Ann Lee and Bob Marsh have a match going already. Record or void it first.'
    );
    // Another pairing may start meanwhile.
    await start({ leagueId: 'tue', playerIds: ['ann', 'cy'], gameType: 9 }, ANN);
    await record({ matchId: id, score: { ann: 3, bob: 4 } }, BOB);
    const next = await startAnnBob(BOB, 10);
    expect(await pair('ann_bob')).toMatchObject({ liveMatchId: next.data.match.id, played: 1 });
  });

  test('refuses players not in the league, the same player twice, a bad game and an archived league', async () => {
    await refused(
      start({ leagueId: 'tue', playerIds: ['ann', 'out'], gameType: 8 }, APP_ADMIN),
      'failed-precondition',
      'Out Side isn’t a player in Tuesday.'
    );
    await refused(
      start({ leagueId: 'tue', playerIds: ['ann', 'nobody'], gameType: 8 }, APP_ADMIN),
      'not-found'
    );
    await refused(
      start({ leagueId: 'tue', playerIds: ['ann', 'ann'], gameType: 8 }, APP_ADMIN),
      'invalid-argument'
    );
    await refused(
      start({ leagueId: 'tue', playerIds: ['ann'], gameType: 8 }, APP_ADMIN),
      'invalid-argument'
    );
    for (const gameType of [7, '8', null]) {
      await refused(
        start({ leagueId: 'tue', playerIds: ['ann', 'bob'], gameType }, APP_ADMIN),
        'invalid-argument'
      );
    }
    await refused(
      start({ leagueId: 'nope', playerIds: ['ann', 'bob'], gameType: 8 }, APP_ADMIN),
      'not-found'
    );
    await db.collection('palaestra_leagues').doc('tue').update({ status: 'archived' });
    await refused(startAnnBob(APP_ADMIN), 'failed-precondition');
    expect((await db.collection('palaestra_matches').get()).size).toBe(0);
    expect(await audits()).toEqual([]);
  });
});

describe('palaestraRecordResult', () => {
  test('makes the match final, held to the race, and counts it on the pairing', async () => {
    const id = (await startAnnBob()).data.match.id;
    const result = await record({ matchId: id, score: { ann: 2, bob: 5 } }, ANN);
    expect(result.message).toBe('Bob Marsh won 5–2 against Ann Lee.');
    const match = await get('palaestra_matches', id);
    expect(match).toMatchObject({
      status: 'final',
      score: { ann: 2, bob: 5 },
      winnerId: 'bob',
      recordedBy: 'u-ann',
    });
    expect(match.finalAt.toMillis()).toBeGreaterThan(0);
    const p = await pair('ann_bob');
    expect(p).toMatchObject({ played: 1, lastMatchId: id, liveMatchId: null });
    expect(p.lastPlayedAt.toMillis()).toBe(match.finalAt.toMillis());
    const entries = await audits();
    expect(entries[1]).toMatchObject({
      action: 'match.result',
      leagueId: 'tue',
      before: { status: 'live', score: { ann: 0, bob: 0 }, winnerId: null },
      after: { status: 'final', score: { ann: 2, bob: 5 }, winnerId: 'bob' },
    });
  });

  test('a score that doesn’t fit the race is refused, and nothing is written', async () => {
    const id = (await startAnnBob()).data.match.id; // Ann races to 3, Bob to 5
    const bad = [
      [{ ann: 2, bob: 4 }, 'Nobody has won yet: Ann Lee needs 3 and Bob Marsh 5.'], // winner short
      [
        { ann: 3, bob: 5 },
        'Only one player can reach their target: the match ends when the first does.',
      ], // loser at their target
      [{ ann: 4, bob: 2 }, 'Ann Lee races to 3, so can’t win 4.'], // past a target
      [{ ann: -1, bob: 5 }, 'Ann Lee’s games are a whole number, 0 or more.'],
      [{ ann: 1.5, bob: 5 }, 'Ann Lee’s games are a whole number, 0 or more.'],
      [{ ann: 3 }, 'Bob Marsh’s games are a whole number, 0 or more.'],
      [{ ann: 3, bob: 1, cy: 0 }, 'A score is for the match’s two players only.'],
      ['3-1', 'A score is a number of games for each of the two players.'],
    ];
    for (const [score, message] of bad) {
      await refused(record({ matchId: id, score }, ANN), 'invalid-argument', message);
    }
    expect(await get('palaestra_matches', id)).toMatchObject({ status: 'live' });
    expect(await pair('ann_bob')).toMatchObject({ played: 0, liveMatchId: id });
    expect(await audits()).toHaveLength(1);
  });

  test('a player not in the match is refused; its players and admins may record', async () => {
    const id = (await startAnnBob()).data.match.id;
    await refused(record({ matchId: id, score: { ann: 3, bob: 0 } }, CY), 'permission-denied');
    await record({ matchId: id, score: { ann: 3, bob: 0 } }, LEAGUE_ADMIN);
    expect(await get('palaestra_matches', id)).toMatchObject({ recordedBy: 'lea' });
  });

  test('a match is recorded once; a voided one not at all; a missing one is not found', async () => {
    const id = (await startAnnBob()).data.match.id;
    await record({ matchId: id, score: { ann: 3, bob: 0 } }, ANN);
    await refused(
      record({ matchId: id, score: { ann: 3, bob: 1 } }, ANN),
      'failed-precondition',
      'This match is recorded already. An admin can edit its score.'
    );
    const second = (await startAnnBob()).data.match.id;
    await voidMatch({ matchId: second }, APP_ADMIN);
    await refused(
      record({ matchId: second, score: { ann: 3, bob: 0 } }, ANN),
      'failed-precondition'
    );
    await refused(record({ matchId: 'nope', score: { ann: 3, bob: 0 } }, ANN), 'not-found');
    expect(await pair('ann_bob')).toMatchObject({ played: 1 });
  });

  test('the result runs the recompute: both players refitted, history written', async () => {
    const id = (await startAnnBob()).data.match.id;
    const before = await get('palaestra_matches', id);
    await record({ matchId: id, score: { ann: 3, bob: 0 } }, ANN);
    const summary = await trigger(id, before);
    expect(summary.changed.sort()).toEqual(['ann', 'bob']);
    const ann = await get('palaestra_players', 'ann');
    expect(ann.fitRating).toBeGreaterThan(500);
    expect(ann.games).toBe(3);
    expect(await get('palaestra_players/ann/history', id)).toMatchObject({ ratingBefore: 500 });
  });
});

describe('palaestraEditMatch', () => {
  async function finished(score = { ann: 3, bob: 2 }) {
    const id = (await startAnnBob()).data.match.id;
    const before = await get('palaestra_matches', id);
    await record({ matchId: id, score }, ANN);
    await trigger(id, before);
    return id;
  }

  test('an admin changes a final score, held to the race, audited, and the recompute refits', async () => {
    const id = await finished();
    const annBefore = (await get('palaestra_players', 'ann')).fitRating;
    const before = await get('palaestra_matches', id);
    const result = await edit({ matchId: id, score: { ann: 0, bob: 5 } }, LEAGUE_ADMIN);
    expect(result.message).toBe('The score is now Ann Lee 0–5 Bob Marsh.');
    const match = await get('palaestra_matches', id);
    expect(match).toMatchObject({
      status: 'final',
      score: { ann: 0, bob: 5 },
      winnerId: 'bob',
      editedBy: 'lea',
      recordedBy: 'u-ann',
    });
    expect(match.finalAt.toMillis()).toBe(before.finalAt.toMillis());
    expect(await pair('ann_bob')).toMatchObject({ played: 1, lastMatchId: id });
    const entry = (await audits()).find((e) => e.action === 'match.edit');
    expect(entry).toMatchObject({
      actor: 'lea',
      leagueId: 'tue',
      before: { score: { ann: 3, bob: 2 }, winnerId: 'ann' },
      after: { score: { ann: 0, bob: 5 }, winnerId: 'bob' },
    });
    const summary = await trigger(id, before);
    expect(summary.changed).toContain('ann');
    expect((await get('palaestra_players', 'ann')).fitRating).toBeLessThan(annBefore);
  });

  test('refuses a bad score, a live or voided match, and anyone but the admins', async () => {
    const id = await finished();
    await refused(edit({ matchId: id, score: { ann: 3, bob: 5 } }, APP_ADMIN), 'invalid-argument');
    await refused(edit({ matchId: id, score: { ann: 2, bob: 4 } }, APP_ADMIN), 'invalid-argument');
    for (const who of [ANN, BOB, CY]) {
      await refused(edit({ matchId: id, score: { ann: 0, bob: 5 } }, who), 'permission-denied');
    }
    const live = (await startAnnBob()).data.match.id;
    await refused(
      edit({ matchId: live, score: { ann: 3, bob: 0 } }, APP_ADMIN),
      'failed-precondition'
    );
    await voidMatch({ matchId: id }, APP_ADMIN);
    await refused(
      edit({ matchId: id, score: { ann: 0, bob: 5 } }, APP_ADMIN),
      'failed-precondition'
    );
    expect((await audits()).filter((e) => e.action === 'match.edit')).toEqual([]);
  });

  test('the same score says nothing changed and writes nothing', async () => {
    const id = await finished();
    const n = (await audits()).length;
    const result = await edit({ matchId: id, score: { ann: 3, bob: 2 } }, APP_ADMIN);
    expect(result.message).toBe('Nothing changed.');
    expect(await get('palaestra_matches', id)).not.toHaveProperty('editedBy');
    expect(await audits()).toHaveLength(n);
  });
});

describe('palaestraVoidMatch', () => {
  // A match won by `winner`, the loser on `games`, held to its locked race
  // (which moves as the ratings refit).
  async function play(winner, games, auth = ANN) {
    const id = (await startAnnBob(auth)).data.match.id;
    const before = await get('palaestra_matches', id);
    const loser = winner === 'ann' ? 'bob' : 'ann';
    const score = { [winner]: before.race[winner], [loser]: games };
    await record({ matchId: id, score }, auth);
    await trigger(id, before);
    return id;
  }

  test('voiding a final match gives the pairing’s count back, points it at the last other match, and is audited', async () => {
    const first = await play('ann', 1);
    const second = await play('bob', 0);
    expect(await pair('ann_bob')).toMatchObject({ played: 2, lastMatchId: second });
    const before = await get('palaestra_matches', second);
    const result = await voidMatch({ matchId: second, reason: ' Wrong  players ' }, LEAGUE_ADMIN);
    expect(result.message).toBe('Voided Ann Lee v Bob Marsh.');
    expect(await get('palaestra_matches', second)).toMatchObject({
      status: 'void',
      voidedBy: 'lea',
      voidReason: 'Wrong players',
      score: { ann: 0, bob: before.race.bob },
    });
    const p = await pair('ann_bob');
    const firstMatch = await get('palaestra_matches', first);
    expect(p).toMatchObject({ played: 1, lastMatchId: first, liveMatchId: null });
    expect(p.lastPlayedAt.toMillis()).toBe(firstMatch.finalAt.toMillis());
    const entry = (await audits()).find((e) => e.action === 'match.void');
    expect(entry).toMatchObject({
      actor: 'lea',
      leagueId: 'tue',
      target: { type: 'match', id: second },
      before: { status: 'final' },
      after: { status: 'void', reason: 'Wrong players' },
    });

    // The recompute takes the voided match out: its history goes, the ratings refit.
    expect(await get('palaestra_players/ann/history', second)).toBeTruthy();
    const summary = await trigger(second, before);
    expect(summary.matches).toBe(1);
    expect(await get('palaestra_players/ann/history', second)).toBeUndefined();
    expect((await get('palaestra_players', 'ann')).games).toBe(4); // 3–1 only

    // Voiding the only match left empties the pairing.
    await voidMatch({ matchId: first }, APP_ADMIN);
    expect(await pair('ann_bob')).toMatchObject({
      played: 0,
      lastMatchId: null,
      lastPlayedAt: null,
    });
  });

  test('voiding an older match leaves the pairing’s last match alone', async () => {
    const first = await play('ann', 1);
    const second = await play('bob', 0);
    await voidMatch({ matchId: first }, APP_ADMIN);
    expect(await pair('ann_bob')).toMatchObject({ played: 1, lastMatchId: second });
  });

  test('voiding a live match frees the pairing without counting anything', async () => {
    const id = (await startAnnBob()).data.match.id;
    await voidMatch({ matchId: id }, APP_ADMIN);
    expect(await get('palaestra_matches', id)).toMatchObject({ status: 'void', voidReason: null });
    expect(await pair('ann_bob')).toMatchObject({
      played: 0,
      liveMatchId: null,
      lastMatchId: null,
    });
    // A live match never counted, so nothing is refitted.
    expect(await trigger(id, { status: 'live' })).toBeNull();
    await startAnnBob();
  });

  test('a live match is voided by either of its players, not another member', async () => {
    const id = (await startAnnBob()).data.match.id;
    await refused(
      voidMatch({ matchId: id }, CY),
      'permission-denied',
      'Only one of the two players, an admin of the league, or an app admin may void this match.'
    );
    await refused(voidMatch({ matchId: id }, NO_APP), 'permission-denied');
    const result = await voidMatch({ matchId: id, reason: 'Wrong opponent' }, BOB);
    expect(result.message).toBe('Voided Ann Lee v Bob Marsh.');
    expect(await get('palaestra_matches', id)).toMatchObject({
      status: 'void',
      voidedBy: 'u-bob',
      voidReason: 'Wrong opponent',
    });
    expect(await pair('ann_bob')).toMatchObject({ played: 0, liveMatchId: null });
    const entry = (await audits()).find((e) => e.action === 'match.void');
    expect(entry).toMatchObject({ actor: 'u-bob', target: { type: 'match', id } });
    // And by the one who started it.
    const again = (await startAnnBob()).data.match.id;
    await voidMatch({ matchId: again }, ANN);
    expect(await get('palaestra_matches', again)).toMatchObject({ status: 'void' });
  });

  test('a final match is voided by the admins only, once', async () => {
    const id = await play('ann', 1);
    for (const who of [ANN, BOB, CY]) {
      await refused(
        voidMatch({ matchId: id }, who),
        'permission-denied',
        'Only an admin of the league, or an app admin, may void a recorded match.'
      );
    }
    await refused(
      voidMatch({ matchId: id, reason: 'x'.repeat(201) }, APP_ADMIN),
      'invalid-argument'
    );
    await voidMatch({ matchId: id }, APP_ADMIN);
    await refused(
      voidMatch({ matchId: id }, APP_ADMIN),
      'failed-precondition',
      'This match is voided already.'
    );
    expect((await audits()).filter((e) => e.action === 'match.void')).toHaveLength(1);
  });
});

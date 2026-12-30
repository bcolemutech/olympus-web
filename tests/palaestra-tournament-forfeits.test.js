'use strict';

/**
 * The ways out of a tournament and its fixes (planning/the-palaestra-design.md
 * §8.2; TO7, TO8, CY4, CY5, D17, D19; P-503 / #1082): the tournament service
 * and the match service's corrections against the Firestore emulator.
 *
 * A player forfeits their own match and not another's; a winners'-side
 * forfeit in double elimination drops the player to the losers' side; a
 * withdrawal walks over the player's matches on both sides as they come up,
 * and the tournament still finishes; a conceded live match keeps its racks and
 * leaves the ratings alone; a score edit keeping the winner is allowed after
 * the next match has started; a new winner before it starts moves the
 * players, and after it starts is refused, naming it; a void likewise, and a
 * void of the final takes back the `done`; a cancel by an admin keeps the
 * played matches; a delete in setup only.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-tournament-forfeits --verbose"
 */

const PROJECT = 'demo-palaestra-tournament-forfeits';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const config = require('../functions/palaestra/config');
const { createTournamentService } = require('../functions/palaestra/tournaments');
const { createMatchService } = require('../functions/palaestra/matches');
const { createRecomputeService } = require('../functions/palaestra/recompute');
const { getFirestore, Timestamp } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

jest.setTimeout(30000);

const db = getFirestore();
const T0 = Date.UTC(2026, 11, 1, 19, 0, 0);
let clock = T0;
const now = () => Timestamp.fromMillis(clock);
const tournaments = createTournamentService({ db, now, drawSeed: () => 4242 });
const matches = createMatchService({ db, now });
const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });
const refused = (promise, code, message) =>
  expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });

const BOSS = { uid: 'boss', appAdmin: true };
const LEA = { uid: 'lea', appAdmin: false }; // runs 'tue'
const as = (pid) => ({ uid: `u-${pid}`, appAdmin: false }); // a player, for themselves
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
const names = Object.fromEntries(IDS.map((id, i) => [id, NAMES[i]]));

const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const nodeOf = (t, id) => t.bracket.nodes.find((nd) => nd.id === id);
const tourney = (id) => get('palaestra_tournaments', id);
const auditsOf = async (action) =>
  (await db.collection('palaestra_audit').where('action', '==', action).get()).docs.map((d) =>
    d.data()
  );

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  clock = T0;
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
  batch.set(db.collection('palaestra_leagues').doc('tue'), {
    name: 'Tuesday',
    status: 'active',
    admins: ['lea'],
    playerIds: IDS,
    memberUids: IDS.map((id) => `u-${id}`),
    settings: { ...config.DEFAULT_LEAGUE_SETTINGS },
    currentCycle: 1,
  });
  await batch.commit();
});

afterAll(() => functionsTest.cleanup());

// A tournament of the first `n` players, started.
async function started(n, format = 'single') {
  const made = await tournaments.create(LEA, {
    leagueId: 'tue',
    name: 'Spring Cup',
    format,
    gameType: 9,
  });
  const id = made.data.tournament.id;
  await tournaments.setEntrants(LEA, { tournamentId: id, entrantIds: IDS.slice(0, n) });
  await tournaments.start(LEA, { tournamentId: id });
  return id;
}

// A bracket match started and won by `winner` (or its slot A player) at
// their race, the loser on `loserGames`.
async function play(id, nodeId, { winner, loserGames = 0 } = {}) {
  const res = await matches.start(BOSS, { tournamentId: id, nodeId });
  const m = res.data.match;
  const nd = nodeOf(await tourney(id), nodeId);
  const w = winner || nd.slotA;
  const l = w === nd.slotA ? nd.slotB : nd.slotA;
  const { message } = await matches.record(BOSS, {
    matchId: m.id,
    score: { [w]: m.race[w], [l]: loserGames },
  });
  return { match: m, winner: w, loser: l, message };
}

// Plays every ready match, slot A winning, until the tournament is over.
async function playOut(id) {
  for (let guard = 0; guard < 40; guard++) {
    const t = await tourney(id);
    if (t.status !== 'live') return t;
    const ready = t.bracket.nodes.find(
      (nd) =>
        !nd.done &&
        !nd.matchId &&
        [nd.slotA, nd.slotB].every(
          (s) => typeof s === 'string' && s !== '~bye' && !(t.withdrawnIds || []).includes(s)
        )
    );
    if (!ready) return t;
    await play(id, ready.id);
  }
  throw new Error('never finished');
}

describe('forfeiting one match (TO7, CY4)', () => {
  test('a player forfeits their own match and not another’s', async () => {
    const id = await started(4);
    const t = await tourney(id);
    const mine = t.bracket.nodes.find((nd) => nd.slotA === 'p1' || nd.slotB === 'p1');
    const other = t.bracket.nodes.find((nd) => nd.id !== mine.id && nd.round === 1);
    const opponent = mine.slotA === 'p1' ? mine.slotB : mine.slotA;
    await refused(
      tournaments.forfeit(as('p1'), { tournamentId: id, playerId: other.slotA }),
      'permission-denied',
      'A player may only forfeit for themselves. An admin of the league, or an app admin, records another player’s.'
    );
    const res = await tournaments.forfeit(as('p1'), { tournamentId: id, playerId: 'p1' });
    expect(res.message).toBe(
      `Ann Lee forfeited ${mine.id} of Spring Cup: ${names[opponent]} goes on to W2-1.`
    );
    const after = await tourney(id);
    expect(nodeOf(after, mine.id)).toMatchObject({
      done: true,
      walkover: false,
      winnerId: opponent,
      loserId: 'p1',
      matchId: res.data.match.id,
    });
    expect(await get('palaestra_matches', res.data.match.id)).toMatchObject({
      tournamentId: id,
      round: mine.id,
      status: 'forfeit',
      score: null,
      winnerId: opponent,
      forfeit: { byIds: ['p1'], kind: 'explicit', cycle: null },
    });
    const [audit] = await auditsOf('tournament.forfeit');
    expect(audit).toMatchObject({
      actor: 'u-p1',
      target: { type: 'tournament', id },
      after: { playerId: 'p1', node: mine.id, winnerId: opponent, conceded: false },
    });
    // An admin forfeits anyone; one already out can't.
    await tournaments.forfeit(LEA, { tournamentId: id, playerId: other.slotA });
    await refused(
      tournaments.forfeit(BOSS, { tournamentId: id, playerId: 'p1' }),
      'failed-precondition',
      'Ann Lee is out of Spring Cup already.'
    );
    // Through the callable, as the page sends it.
    await refused(
      call(
        functions.palaestraTournamentForfeit,
        { tournamentId: id, playerId: opponent },
        { uid: 'u-p8', token: { apps: ['palaestra'] } }
      ),
      'permission-denied'
    );
  });

  test('a winners’-side forfeit in double elimination drops the player to the losers’ side', async () => {
    const id = await started(4, 'double');
    const t = await tourney(id);
    const w11 = nodeOf(t, 'W1-1');
    const res = await tournaments.forfeit(BOSS, {
      tournamentId: id,
      playerId: w11.slotA,
      requestId: 'req-1',
    });
    expect(res.message).toBe(
      `${names[w11.slotA]} forfeited W1-1 of Spring Cup: ${names[w11.slotB]} goes on to W2-1. ${names[w11.slotA]} drops to L1-1.`
    );
    const after = await tourney(id);
    expect(nodeOf(after, 'L1-1').slotA).toBe(w11.slotA);
    expect(nodeOf(after, 'W2-1').slotA).toBe(w11.slotB);
    // Sent again (a lost answer): done, nothing more.
    const again = await tournaments.forfeit(BOSS, {
      tournamentId: id,
      playerId: w11.slotA,
      requestId: 'req-1',
    });
    expect(again).toMatchObject({ message: 'This forfeit is recorded already.' });
    expect((await auditsOf('tournament.forfeit')).length).toBe(1);
    // A match whose opponent isn't known yet can't be forfeited, only left.
    await refused(
      tournaments.forfeit(BOSS, { tournamentId: id, playerId: w11.slotB }),
      'failed-precondition',
      `W2-1 of Spring Cup doesn’t have ${names[w11.slotB]}’s opponent yet: withdraw to leave the tournament.`
    );
  });

  test('a forfeiter walked over on the losers’ side is said to drop to where they are (#1096)', async () => {
    const id = await started(3, 'double'); // W1-1 has the bye
    const w12 = nodeOf(await tourney(id), 'W1-2');
    const res = await tournaments.forfeit(BOSS, { tournamentId: id, playerId: w12.slotA });
    expect(res.message).toBe(
      `${names[w12.slotA]} forfeited W1-2 of Spring Cup: ${names[w12.slotB]} goes on to W2-1. ${names[w12.slotA]} drops to L2-1, with a walkover in L1-1.`
    );
    expect(nodeOf(await tourney(id), 'L2-1').slotA).toBe(w12.slotA);
  });

  test('a conceded live match keeps its racks, and the ratings don’t move', async () => {
    const id = await started(2);
    const recompute = createRecomputeService({ db });
    await recompute.run(null);
    const ratings = async () =>
      Object.fromEntries(
        await Promise.all(
          ['p1', 'p2'].map(async (pid) => [pid, (await get('palaestra_players', pid)).fitRating])
        )
      );
    const before = await ratings();
    const live = (await matches.start(BOSS, { tournamentId: id, nodeId: 'W1-1' })).data.match;
    await matches.recordGame(as('p1'), { matchId: live.id, rack: 1, winnerId: 'p1' });
    await matches.recordGame(as('p1'), { matchId: live.id, rack: 2, winnerId: 'p2' });
    const res = await tournaments.forfeit(as('p2'), { tournamentId: id, playerId: 'p2' });
    expect(res.message).toBe(
      'Bob Marsh forfeited W1-1 of Spring Cup, the live match: Ann Lee goes on. Ann Lee wins Spring Cup.'
    );
    const m = await get('palaestra_matches', live.id);
    expect(m).toMatchObject({ status: 'forfeit', winnerId: 'p1', score: null });
    expect(m.games.map((g) => g.winnerId)).toEqual(['p1', 'p2']);
    expect(await tourney(id)).toMatchObject({ status: 'done', winnerId: 'p1' });
    const [audit] = await auditsOf('tournament.forfeit');
    expect(audit.before).toEqual({ matchId: live.id, status: 'live' });
    expect(audit.after).toMatchObject({ conceded: true, done: true, champion: 'p1' });
    await recompute.run(null);
    expect(await ratings()).toEqual(before);
  });
});

describe('withdrawing (TO7)', () => {
  test('every match left is a walkover on both sides as it comes up, and the tournament finishes', async () => {
    const id = await started(4, 'double');
    // W1-1 played; its winner withdraws while waiting for W2-1's other player.
    const { winner: gone } = await play(id, 'W1-1');
    const res = await tournaments.forfeit(BOSS, {
      tournamentId: id,
      playerId: gone,
      withdraw: true,
    });
    expect(res.message).toBe(
      `${names[gone]} withdrew from Spring Cup: every match left is a walkover.`
    );
    let t = await tourney(id);
    expect(t.withdrawnIds).toEqual([gone]);
    expect(nodeOf(t, 'W2-1').done).toBe(false); // waiting for W1-2
    // W1-2 decides W2-1's other player: a walkover, and nobody drops for it.
    clock = T0 + 60000;
    const { winner: through, message } = await play(id, 'W1-2');
    // The message names the match they are really in (#1096).
    expect(message).toMatch(
      new RegExp(`${names[through]} goes on to GF, with a walkover in W2-1\\.$`)
    );
    t = await tourney(id);
    expect(nodeOf(t, 'W2-1')).toMatchObject({ done: true, walkover: true, winnerId: through });
    expect(nodeOf(t, 'L2-1').slotB).toBe('~bye');
    t = await playOut(id);
    expect(t.status).toBe('done');
    expect(t.places.find((p) => p.playerId === gone)).toBeTruthy();
    // Never in a match after withdrawing; a second withdrawal is done already.
    const theirs = (
      await db.collection('palaestra_matches').where('playerIds', 'array-contains', gone).get()
    ).docs;
    expect(theirs).toHaveLength(1);
    const again = await tournaments.forfeit(BOSS, {
      tournamentId: id,
      playerId: gone,
      withdraw: true,
    });
    expect(again.message).toBe(`${names[gone]} has withdrawn from Spring Cup already.`);
    const [audit] = await auditsOf('tournament.withdraw');
    expect(audit.after).toMatchObject({ playerId: gone, withdrawnIds: [gone], conceded: false });
  });

  test('a withdrawal with a ready match walks it over at once', async () => {
    const id = await started(4);
    const w11 = nodeOf(await tourney(id), 'W1-1');
    await tournaments.forfeit(as(w11.slotB), {
      tournamentId: id,
      playerId: w11.slotB,
      withdraw: true,
    });
    const t = await tourney(id);
    expect(nodeOf(t, 'W1-1')).toMatchObject({ done: true, walkover: true, winnerId: w11.slotA });
    expect(nodeOf(t, 'W1-1').matchId).toBeUndefined();
    const [audit] = await auditsOf('tournament.withdraw');
    expect(audit.after.walkovers).toEqual(['W1-1']);
  });
});

describe('the grand final’s reset is said (§8.2, #1096)', () => {
  // Three in double elimination, played up to the grand final.
  async function toFinal() {
    const id = await started(3, 'double');
    for (const nodeId of ['W1-2', 'W2-1', 'L2-1']) await play(id, nodeId);
    const gf = nodeOf(await tourney(id), 'GF');
    const again = ` The bracket resets: ${names[gf.slotA]} and ${names[gf.slotB]} play again in GF2.`;
    return { id, gf, again };
  }

  test('by a result, and not when the winners’ side wins', async () => {
    const { id, gf, again } = await toFinal();
    const lost = await play(id, 'GF', { winner: gf.slotB });
    expect(lost.message.endsWith(again)).toBe(true);
    const last = await play(id, 'GF2');
    expect(last.message).toMatch(/ race\. .+ wins Spring Cup\.$/);
    expect(last.message).not.toMatch(/resets/);
  });

  test('by a corrected score, which takes back the done', async () => {
    const { id, gf, again } = await toFinal();
    const { match, message } = await play(id, 'GF', { winner: gf.slotA });
    expect(message).toMatch(new RegExp(` ${names[gf.slotA]} wins Spring Cup\\.$`));
    const res = await matches.edit(BOSS, {
      matchId: match.id,
      score: { [gf.slotA]: 0, [gf.slotB]: match.race[gf.slotB] },
    });
    expect(res.message.endsWith(`${again} Spring Cup is under way again.`)).toBe(true);
  });

  test('by a forfeit', async () => {
    const { id, gf, again } = await toFinal();
    const res = await tournaments.forfeit(BOSS, { tournamentId: id, playerId: gf.slotA });
    expect(res.message).toBe(
      `${names[gf.slotA]} forfeited GF of Spring Cup: ${names[gf.slotB]} goes on.${again}`
    );
  });
});

describe('corrections stop where the bracket has moved on (TO8)', () => {
  test('a score edit keeping the winner is allowed after the next match started', async () => {
    const id = await started(4);
    const { match, winner, loser } = await play(id, 'W1-1');
    await play(id, 'W1-2');
    await matches.start(BOSS, { tournamentId: id, nodeId: 'W2-1' });
    const res = await matches.edit(BOSS, {
      matchId: match.id,
      score: { [winner]: match.race[winner], [loser]: 1 },
    });
    expect(res.message).toBe(
      `The score is now ${names[match.playerIds[0]]} ${res.data.match.score[match.playerIds[0]]}–${res.data.match.score[match.playerIds[1]]} ${names[match.playerIds[1]]}.`
    );
    expect(nodeOf(await tourney(id), 'W2-1').slotA).toBe(winner);
  });

  test('a new winner before the next match starts moves the players; after, refused naming it', async () => {
    const id = await started(4);
    const { match, winner, loser } = await play(id, 'W1-1');
    const flip = { [winner]: 0, [loser]: match.race[loser] };
    const res = await matches.edit(BOSS, { matchId: match.id, score: flip });
    expect(res.message).toMatch(new RegExp(`${names[loser]} goes on to W2-1\\.$`));
    let t = await tourney(id);
    expect(nodeOf(t, 'W1-1')).toMatchObject({ winnerId: loser, loserId: winner });
    expect(nodeOf(t, 'W2-1').slotA).toBe(loser);
    const [audit] = (await auditsOf('match.edit')).slice(-1);
    expect(audit.after.bracket).toMatchObject({ tournamentId: id, node: 'W1-1', done: false });

    // W1-2 played and W2-1 started: W1-1's winner can no longer change.
    const second = await play(id, 'W1-2');
    await matches.start(BOSS, { tournamentId: id, nodeId: 'W2-1' });
    const back = { [winner]: match.race[winner], [loser]: 0 };
    const stopped = `W2-1 of Spring Cup has started (${names[loser]} v ${names[second.winner]}): void it first.`;
    await refused(
      matches.edit(BOSS, { matchId: match.id, score: back }),
      'failed-precondition',
      stopped
    );
    // A void likewise.
    await refused(matches.void(BOSS, { matchId: match.id }), 'failed-precondition', stopped);
    t = await tourney(id);
    expect(nodeOf(t, 'W2-1').slotA).toBe(loser);
    expect((await get('palaestra_matches', match.id)).status).toBe('final');
  });

  test('a new winner by the games editor moves the players too', async () => {
    const id = await started(4);
    const live = (await matches.start(BOSS, { tournamentId: id, nodeId: 'W1-1' })).data.match;
    const [a, b] = live.playerIds;
    for (let rack = 1; rack <= live.race[a]; rack++) {
      await matches.recordGame(BOSS, { matchId: live.id, rack, winnerId: a });
    }
    await matches.record(BOSS, { matchId: live.id });
    const m = await get('palaestra_matches', live.id);
    const games = Array.from({ length: live.race[b] }, () => ({ winnerId: b }));
    const res = await matches.editGames(BOSS, {
      matchId: live.id,
      games,
      version: m.gamesVersion,
    });
    expect(res.message).toMatch(new RegExp(`${names[b]} won\\. ${names[b]} goes on to W2-1\\.$`));
    expect(nodeOf(await tourney(id), 'W2-1').slotA).toBe(b);
  });

  test('a void before the next match starts frees the match to be played again', async () => {
    const id = await started(4);
    const { match } = await play(id, 'W1-1');
    const res = await matches.void(BOSS, { matchId: match.id, reason: 'wrong players' });
    expect(res.message).toMatch(/ W1-1 of Spring Cup can be played again\.$/);
    const t = await tourney(id);
    expect(nodeOf(t, 'W1-1')).toMatchObject({ done: false, winnerId: null, matchId: null });
    expect(nodeOf(t, 'W2-1').slotA).toBeNull();
    // And it is played again.
    const again = await play(id, 'W1-1', { winner: nodeOf(t, 'W1-1').slotB });
    expect(nodeOf(await tourney(id), 'W2-1').slotA).toBe(again.winner);
  });

  test('voiding the final takes back the done; a forfeit by one who withdrew stands', async () => {
    const id = await started(2);
    const { match } = await play(id, 'W1-1');
    expect((await tourney(id)).status).toBe('done');
    const res = await matches.void(BOSS, { matchId: match.id });
    expect(res.message).toBe(
      `Voided ${names[match.playerIds[0]]} v ${names[match.playerIds[1]]}. W1-1 of Spring Cup can be played again. Spring Cup is under way again.`
    );
    expect(await tourney(id)).toMatchObject({
      status: 'live',
      winnerId: null,
      places: [],
      doneAt: null,
    });
    // p2 withdraws, conceding a live final: that forfeit stands.
    const live = (await matches.start(BOSS, { tournamentId: id, nodeId: 'W1-1' })).data.match;
    await tournaments.forfeit(BOSS, { tournamentId: id, playerId: 'p2', withdraw: true });
    await refused(
      matches.void(BOSS, { matchId: live.id }),
      'failed-precondition',
      'Bob Marsh withdrew from Spring Cup: the forfeit stands.'
    );
  });
});

describe('deleting and cancelling (D19)', () => {
  test('cancelled by an admin: live matches voided, played ones kept and in the ratings', async () => {
    const id = await started(4);
    const { match: played } = await play(id, 'W1-1');
    const live = (await matches.start(BOSS, { tournamentId: id, nodeId: 'W1-2' })).data.match;
    await refused(
      tournaments.cancel(as('p1'), { tournamentId: id }),
      'permission-denied',
      'Only an admin of the league, or an app admin, may cancel a tournament.'
    );
    const res = await tournaments.cancel(LEA, { tournamentId: id });
    expect(res.message).toBe(
      'Cancelled Spring Cup: its 1 decided match is kept, and 1 live match is voided.'
    );
    const t = await tourney(id);
    expect(t).toMatchObject({ status: 'cancelled', cancelledBy: 'lea' });
    expect(nodeOf(t, 'W1-2').matchId).toBeNull();
    expect(await get('palaestra_matches', live.id)).toMatchObject({
      status: 'void',
      voidReason: 'Spring Cup was cancelled.',
    });
    expect((await get('palaestra_matches', played.id)).status).toBe('final');
    await createRecomputeService({ db }).run(null);
    const counted = await get('palaestra_players', played.playerIds[0]);
    expect(counted.games).toBeGreaterThan(0);
    // Nothing more is played in it; a second cancel is refused.
    await refused(
      matches.start(BOSS, { tournamentId: id, nodeId: 'W1-2' }),
      'failed-precondition',
      'Spring Cup was cancelled.'
    );
    await refused(
      tournaments.forfeit(BOSS, { tournamentId: id, playerId: live.playerIds[0] }),
      'failed-precondition',
      'Spring Cup was cancelled.'
    );
    await refused(
      tournaments.cancel(BOSS, { tournamentId: id }),
      'failed-precondition',
      'Spring Cup is cancelled already.'
    );
    const [audit] = (await auditsOf('tournament.cancel')).slice(-1);
    expect(audit.after).toEqual({ status: 'cancelled', voided: [live.id], decided: 1 });
  });

  test('deleted in setup only; a finished one can’t be cancelled', async () => {
    const made = await tournaments.create(LEA, {
      leagueId: 'tue',
      name: 'Draft Cup',
      format: 'single',
      gameType: 8,
    });
    const res = await call(
      functions.palaestraCancelTournament,
      { tournamentId: made.data.tournament.id },
      { uid: 'lea', token: { apps: ['palaestra'] } }
    );
    expect(res.message).toBe('Deleted Draft Cup: it hadn’t started.');
    expect(await tourney(made.data.tournament.id)).toBeUndefined();
    const [audit] = await auditsOf('tournament.cancel');
    expect(audit).toMatchObject({ before: { status: 'setup' }, after: { deleted: true } });

    const id = await started(2);
    await play(id, 'W1-1');
    await refused(
      tournaments.cancel(BOSS, { tournamentId: id }),
      'failed-precondition',
      'Spring Cup is over: it can’t be cancelled.'
    );
  });
});

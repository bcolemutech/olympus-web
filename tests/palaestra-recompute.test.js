'use strict';

/**
 * The Palaestra's recompute (planning/the-palaestra-design.md §4.1, §11; P-203
 * / #960): the trigger on `palaestra_matches` and the `palaestraRecompute`
 * callable, through functions/index.js against the Firestore emulator. A final
 * match written refits both players and writes their history; a void takes
 * the history entry away; writes that change nothing rated are skipped; the
 * callable is for app admins; and recomputes that overlap end in one result,
 * the fit of everything.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-recompute --verbose"
 */

const PROJECT = 'demo-palaestra-recompute';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const { fit } = require('../functions/palaestra/rating');
const { createRecomputeService, needsRecompute } = require('../functions/palaestra/recompute');
const { getFirestore, Timestamp } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

const db = getFirestore();
const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });

const APP_ADMIN = { uid: 'boss', token: { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true } };
const PLAIN = { uid: 'pat', token: { apps: ['palaestra'] } };
const NO_APP = { uid: 'nia', token: { apps: ['muse'], roles: { palaestra: 'admin' } } };

const COLLECTIONS = [
  'palaestra_players',
  'palaestra_leagues',
  'palaestra_matches',
  'palaestra_audit',
  'palaestra_meta',
];

const player = (seed, over = {}) => ({
  name: `Seed ${seed}`,
  uid: null,
  seedRating: seed,
  fitRating: seed,
  displayRating: seed,
  tier: 4,
  provisional: true,
  games: 0,
  gamesWon: 0,
  leagueIds: ['tue'],
  ...over,
});
const finalMatch = (a, b, sa, sb, over = {}) => ({
  leagueId: 'tue',
  tournamentId: null,
  playerIds: [a, b],
  status: 'final',
  score: { [a]: sa, [b]: sb },
  winnerId: sa > sb ? a : b,
  finalAt: Timestamp.fromMillis(Date.now()),
  ...over,
});

const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const history = async (pid) =>
  Object.fromEntries(
    (await db.collection('palaestra_players').doc(pid).collection('history').get()).docs.map(
      (d) => [d.id, d.data()]
    )
  );
const refused = (promise, code) => expect(promise).rejects.toMatchObject({ code });

async function seed(docs) {
  for (const [collection, id, data] of docs) await db.collection(collection).doc(id).set(data);
}

// The trigger, run as Firestore would on a write of `palaestra_matches/{id}`.
// Its handler reads only `exists` and `data()` of each side, so plain objects
// stand in for the snapshots, and the handler is run as deployed (`run`): the
// test library's `wrap` can't encode the Admin SDK's timestamps.
async function written(id, before, after) {
  const snap = (data) => ({ exists: !!data, id, data: () => (data ? { ...data } : undefined) });
  return functions.palaestraOnMatchWrite.run({
    data: { before: snap(before), after: snap(after) },
    params: { matchId: id },
  });
}

// What every player should be: a fresh fit of every final match.
async function expected() {
  const players = {};
  (await db.collection('palaestra_players').get()).docs.forEach((d) => {
    players[d.id] = { seedRating: d.data().seedRating };
  });
  const matches = (await db.collection('palaestra_matches').get()).docs.map((d) => d.data());
  return fit({ players, matches, now: Date.now() }).ratings;
}

async function ratingsNow() {
  const out = {};
  (await db.collection('palaestra_players').get()).docs.forEach((d) => {
    const p = d.data();
    out[d.id] = {
      fitRating: p.fitRating,
      displayRating: p.displayRating,
      tier: p.tier,
      provisional: p.provisional,
      games: p.games,
      gamesWon: p.gamesWon,
    };
  });
  return out;
}

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  await seed([
    ['palaestra_players', 'ann', player(500)],
    ['palaestra_players', 'bob', player(400)],
    ['palaestra_players', 'cy', player(450)],
  ]);
});

afterAll(() => functionsTest.cleanup());

describe('the trigger', () => {
  test('a final match written refits both players and writes their history', async () => {
    const m = finalMatch('ann', 'bob', 5, 3);
    await seed([['palaestra_matches', 'm1', m]]);
    await written('m1', { ...m, status: 'live', score: null }, m);

    const want = await expected();
    const ann = await get('palaestra_players', 'ann');
    const bob = await get('palaestra_players', 'bob');
    expect(ann).toMatchObject(want.ann);
    expect(bob).toMatchObject(want.bob);
    expect(ann).toMatchObject({ games: 8, gamesWon: 5, provisional: true });
    // 100 points apart, Ann was expected to win 2 games in 3, about 5.3 of 8;
    // she won 5, a little under, so the gap closes. Those 8 games alone say
    // 100·log2(5/3) = 73.7; the prior on the seeds pulls it back toward 100.
    expect(ann.fitRating).toBeLessThan(500);
    expect(bob.fitRating).toBeGreaterThan(400);
    expect(ann.fitRating - bob.fitRating).toBeGreaterThan(100 * Math.log2(5 / 3));
    expect(ann.fitRating - bob.fitRating).toBeLessThan(100);
    expect(ann.updatedAt).toBeTruthy();

    // History: the rating shown before and after, at the match's time.
    expect((await history('ann')).m1).toMatchObject({
      ratingBefore: 500,
      ratingAfter: want.ann.displayRating,
    });
    expect((await history('ann')).m1.at.toMillis()).toBe(m.finalAt.toMillis());
    expect((await history('bob')).m1).toMatchObject({
      ratingBefore: 400,
      ratingAfter: want.bob.displayRating,
    });
    // Nobody else had a match: no history, rating as it was.
    expect(await history('cy')).toEqual({});
    expect((await get('palaestra_players', 'cy')).fitRating).toBe(450);
    // The lock is given back, and says how many were asked for and done.
    expect(await get('palaestra_meta', 'ratings')).toMatchObject({
      requested: 1,
      done: 1,
      pending: [],
    });
    expect((await get('palaestra_meta', 'ratings')).lease).toBeUndefined();
  });

  test('every final match counts, not only the one written', async () => {
    await seed([
      ['palaestra_matches', 'old', finalMatch('ann', 'cy', 4, 4)],
      ['palaestra_matches', 'new', finalMatch('bob', 'cy', 5, 1)],
    ]);
    await written('new', null, finalMatch('bob', 'cy', 5, 1));
    expect(await ratingsNow()).toEqual(await expected());
    expect((await get('palaestra_players', 'cy')).games).toBe(14);
    // Only the written match's players get a history entry.
    expect(Object.keys(await history('ann'))).toEqual([]);
    expect(Object.keys(await history('cy'))).toEqual(['new']);
  });

  test('a void takes the match out of the fit, and its history entries away', async () => {
    const m = finalMatch('ann', 'bob', 5, 0);
    await seed([['palaestra_matches', 'm1', m]]);
    await written('m1', null, m);
    expect(Object.keys(await history('ann'))).toEqual(['m1']);

    const voided = { ...m, status: 'void' };
    await seed([['palaestra_matches', 'm1', voided]]);
    await written('m1', m, voided);
    const ann = await get('palaestra_players', 'ann');
    expect(ann).toMatchObject({ fitRating: 500, displayRating: 500, games: 0, gamesWon: 0 });
    expect(await history('ann')).toEqual({});
    expect(await history('bob')).toEqual({});
  });

  test('an edited score refits, and a deleted match is taken out', async () => {
    const m = finalMatch('ann', 'bob', 5, 3);
    await seed([['palaestra_matches', 'm1', m]]);
    await written('m1', null, m);
    const first = await get('palaestra_players', 'ann');

    const edited = { ...m, score: { ann: 5, bob: 0 } };
    await seed([['palaestra_matches', 'm1', edited]]);
    await written('m1', m, edited);
    const second = await get('palaestra_players', 'ann');
    expect(second.fitRating).toBeGreaterThan(first.fitRating);
    // The entry is rewritten: before is the rating the edit found.
    expect((await history('ann')).m1).toMatchObject({
      ratingBefore: first.displayRating,
      ratingAfter: second.displayRating,
    });

    await db.collection('palaestra_matches').doc('m1').delete();
    await written('m1', edited, null);
    expect(await get('palaestra_players', 'ann')).toMatchObject({ fitRating: 500, games: 0 });
    expect(await history('ann')).toEqual({});
  });

  test('writes that change nothing rated do nothing', async () => {
    const m = finalMatch('ann', 'bob', 5, 3);
    // Starting a match, or a match going live: never final.
    await written('m1', null, { ...m, status: 'setup', score: null });
    await written('m1', { ...m, status: 'setup' }, { ...m, status: 'live', score: null });
    // A final match whose rated parts are the same (an edit of something else).
    await written('m1', m, { ...m, editedBy: 'boss' });
    expect(await get('palaestra_meta', 'ratings')).toBeUndefined();
    expect((await get('palaestra_players', 'ann')).fitRating).toBe(500);
  });

  test('which writes need a recompute', () => {
    const m = finalMatch('ann', 'bob', 5, 3);
    expect(needsRecompute(null, m)).toBe(true);
    expect(needsRecompute(m, null)).toBe(true);
    expect(needsRecompute(m, { ...m, status: 'void' })).toBe(true);
    expect(needsRecompute(m, { ...m, score: { ann: 5, bob: 4 } })).toBe(true);
    expect(needsRecompute(m, { ...m, playerIds: ['ann', 'cy'] })).toBe(true);
    expect(needsRecompute(m, { ...m, finalAt: Timestamp.fromMillis(1) })).toBe(true);
    expect(needsRecompute(m, { ...m, games: [{ winnerId: 'ann', flags: [] }] })).toBe(true);
    expect(needsRecompute(m, { ...m, recordedBy: 'x' })).toBe(false);
    expect(needsRecompute({ ...m, status: 'live' }, { ...m, status: 'void' })).toBe(false);
    expect(needsRecompute(null, null)).toBe(false);
  });
});

describe('the callable', () => {
  test('is refused for a signed-out caller, one without the app, and a non-admin', async () => {
    await refused(call(functions.palaestraRecompute, {}, undefined), 'unauthenticated');
    await refused(call(functions.palaestraRecompute, {}, NO_APP), 'permission-denied');
    await refused(call(functions.palaestraRecompute, {}, PLAIN), 'permission-denied');
    expect(await get('palaestra_meta', 'ratings')).toBeUndefined();
  });

  test('an app admin refits everyone, with an audit entry and no history', async () => {
    await seed([
      ['palaestra_matches', 'm1', finalMatch('ann', 'bob', 5, 3)],
      ['palaestra_matches', 'm2', finalMatch('bob', 'cy', 2, 5)],
      ['palaestra_matches', 'm3', finalMatch('ann', 'cy', 0, 5, { status: 'void' })],
    ]);
    const result = await call(functions.palaestraRecompute, {}, APP_ADMIN);
    expect(result).toMatchObject({
      success: true,
      message: 'Fitted 3 players from 2 matches; 3 ratings changed.',
      data: { players: 3, matches: 2, converged: true, running: false },
    });
    expect(await ratingsNow()).toEqual(await expected());
    expect(await history('ann')).toEqual({});
    const audit = (await db.collection('palaestra_audit').get()).docs.map((d) => d.data());
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actor: 'boss',
      action: 'ratings.recompute',
      leagueId: null,
      target: { type: 'ratings', id: 'all' },
      after: { players: 3, changed: 3, matches: 2, converged: true },
    });

    // Run again on the same games: nothing changes.
    const again = await call(functions.palaestraRecompute, {}, APP_ADMIN);
    expect(again.message).toBe('Fitted 3 players from 2 matches; 0 ratings changed.');
  });

  test('says so when a recompute is already running', async () => {
    await seed([
      [
        'palaestra_meta',
        'ratings',
        {
          requested: 4,
          done: 3,
          pending: [],
          lease: { holder: 'other', until: Date.now() + 60000 },
        },
      ],
    ]);
    const result = await call(functions.palaestraRecompute, {}, APP_ADMIN);
    expect(result).toMatchObject({ success: true, data: { running: true } });
    expect(result.message).toMatch(/already running/);
    // Its request is counted, for the holder to see.
    expect((await get('palaestra_meta', 'ratings')).requested).toBe(5);
  });
});

describe('writes close together', () => {
  test('a write during a recompute is fitted by the holder before it lets go', async () => {
    const m1 = finalMatch('ann', 'bob', 5, 3);
    const m2 = finalMatch('bob', 'cy', 5, 0);
    await seed([['palaestra_matches', 'm1', m1]]);
    const rounds = [];
    let second = null;
    const service = createRecomputeService({
      db,
      afterRound: async (summary) => {
        rounds.push(summary.matches);
        if (rounds.length === 1) {
          // m2 is made final while the first fit is being written: its own
          // trigger finds the lease held and leaves the work to the holder.
          await seed([['palaestra_matches', 'm2', m2]]);
          second = await service.onMatchWritten(null, m2, 'm2');
        }
      },
    });
    await service.onMatchWritten(null, m1, 'm1');

    expect(second).toBeNull();
    expect(rounds).toEqual([1, 2]); // the holder fitted again, with both
    expect(await ratingsNow()).toEqual(await expected());
    expect(Object.keys(await history('cy'))).toEqual(['m2']);
    expect(Object.keys(await history('bob')).sort()).toEqual(['m1', 'm2']);
    const meta = await get('palaestra_meta', 'ratings');
    expect(meta).toMatchObject({ requested: 2, done: 2, pending: [] });
    expect(meta.lease).toBeUndefined();
  });

  test('triggers fired at once end in one correct result', async () => {
    const ms = [
      ['m1', finalMatch('ann', 'bob', 5, 3)],
      ['m2', finalMatch('bob', 'cy', 4, 5)],
      ['m3', finalMatch('ann', 'cy', 5, 1)],
      ['m4', finalMatch('cy', 'bob', 5, 2)],
    ];
    await seed(ms.map(([id, m]) => ['palaestra_matches', id, m]));
    await Promise.all(ms.map(([id, m]) => written(id, null, m)));
    expect(await ratingsNow()).toEqual(await expected());
    const meta = await get('palaestra_meta', 'ratings');
    expect(meta.requested).toBe(4);
    expect(meta.done).toBe(4);
    expect(meta.lease).toBeUndefined();
    // Every match's players have their history, whichever run wrote it.
    expect(Object.keys(await history('ann')).sort()).toEqual(['m1', 'm3']);
    expect(Object.keys(await history('cy')).sort()).toEqual(['m2', 'm3', 'm4']);
  });

  test('a lease that has run out is taken over', async () => {
    await seed([
      ['palaestra_matches', 'm1', finalMatch('ann', 'bob', 5, 3)],
      [
        'palaestra_meta',
        'ratings',
        { requested: 7, done: 6, pending: [], lease: { holder: 'dead', until: Date.now() - 1 } },
      ],
    ]);
    await written('m1', null, finalMatch('ann', 'bob', 5, 3));
    expect(await ratingsNow()).toEqual(await expected());
    expect(await get('palaestra_meta', 'ratings')).toMatchObject({ requested: 8, done: 8 });
  });

  test('a lease still held leaves the work to its holder', async () => {
    await seed([
      ['palaestra_matches', 'm1', finalMatch('ann', 'bob', 5, 3)],
      [
        'palaestra_meta',
        'ratings',
        {
          requested: 1,
          done: 0,
          pending: [],
          lease: { holder: 'busy', until: Date.now() + 60000 },
        },
      ],
    ]);
    await written('m1', null, finalMatch('ann', 'bob', 5, 3));
    expect((await get('palaestra_players', 'ann')).fitRating).toBe(500);
    const meta = await get('palaestra_meta', 'ratings');
    expect(meta.requested).toBe(2);
    expect(meta.pending).toEqual([{ matchId: 'm1', playerIds: ['ann', 'bob'] }]);
  });
});

describe('the seed blend through the trigger (§4.2)', () => {
  test('a player past 30 games is shown their fit and is no longer provisional', async () => {
    const ms = Array.from({ length: 4 }, (_, i) => [`m${i}`, finalMatch('ann', 'bob', 5, 3)]);
    await seed(ms.map(([id, m]) => ['palaestra_matches', id, m]));
    await written('m0', null, ms[0][1]);
    const ann = await get('palaestra_players', 'ann');
    expect(ann.games).toBe(32);
    expect(ann.provisional).toBe(false);
    expect(ann.displayRating).toBe(ann.fitRating);
  });
});

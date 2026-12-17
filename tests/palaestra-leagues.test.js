'use strict';

/**
 * The Palaestra's leagues and pairings (planning/the-palaestra-design.md §7.1,
 * §9, §10, §11; PL2, LG11, D4; P-202 / #959): the create, update and
 * set-players callables, through functions/index.js against the Firestore
 * emulator, with firebase-admin's Auth stood in for. Who may call each, the
 * pairings a league keeps for its players (8 players make 28; a ninth adds 8;
 * one leaving waives their unplayed pairings and keeps the played ones),
 * `memberUids` following the accounts, the settings' ranges, and the audit
 * entry each call leaves.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-leagues --verbose"
 */

const PROJECT = 'demo-palaestra-leagues';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

// An in-memory Auth: the accounts by uid, each with its email and claims.
const mockUsers = new Map();
const mockNotFound = () => Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
jest.mock('../functions/node_modules/firebase-admin/lib/auth/index.js', () => ({
  getAuth: () => ({
    getUser: async (uid) => {
      if (!mockUsers.has(uid)) throw mockNotFound();
      const u = mockUsers.get(uid);
      return { uid, email: u.email, customClaims: u.claims };
    },
    getUserByEmail: async (email) => {
      for (const [uid, u] of mockUsers) {
        if (u.email === email) return { uid, email, customClaims: u.claims };
      }
      throw mockNotFound();
    },
  }),
}));

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const config = require('../functions/palaestra/config');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

const db = getFirestore();
const call = (fn, data, auth) => functionsTest.wrap(fn)({ data, auth });

const APP_ADMIN = { uid: 'boss', token: { apps: ['palaestra'], roles: { palaestra: 'admin' } } };
const LEAGUE_ADMIN = { uid: 'lea', token: { apps: ['palaestra'] } }; // runs league 'tue'
const PLAIN = { uid: 'pat', token: { apps: ['palaestra'] } };
const NO_APP = { uid: 'nia', token: { apps: ['muse'], roles: { palaestra: 'admin' } } };

const COLLECTIONS = [
  'palaestra_players',
  'palaestra_leagues',
  'palaestra_matches',
  'palaestra_tournaments',
  'palaestra_audit',
];

const player = (over = {}) => ({
  name: 'Pat',
  nickname: null,
  uid: null,
  seedRating: 400,
  fitRating: 400,
  displayRating: 400,
  tier: 4,
  provisional: true,
  games: 0,
  gamesWon: 0,
  stats: { matches: 0, matchesWon: 0, breakAndRuns: 0, breakIns: 0, moneyScratches: 0 },
  leagueIds: [],
  ...over,
});

const league = (over = {}) => ({
  name: 'Tuesday',
  status: 'active',
  admins: ['lea'],
  playerIds: [],
  memberUids: [],
  settings: { ...config.DEFAULT_LEAGUE_SETTINGS },
  currentCycle: 1,
  ...over,
});

const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const audits = async () => (await db.collection('palaestra_audit').get()).docs.map((d) => d.data());
const pairings = async (leagueId) =>
  (await db.collection('palaestra_leagues').doc(leagueId).collection('pairings').get()).docs;
const standings = async (leagueId) =>
  (await db.collection('palaestra_leagues').doc(leagueId).collection('standings').get()).docs;
const refused = (promise, code, message) =>
  expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });

async function seed(docs) {
  for (const [collection, id, data] of docs) await db.collection(collection).doc(id).set(data);
}

// n players, p01 to pNN, none in a league yet, the odd one with an account.
const manyPlayers = (n, over = () => ({})) =>
  Array.from({ length: n }, (_, i) => {
    const id = `p${String(i + 1).padStart(2, '0')}`;
    return ['palaestra_players', id, player({ name: `Player ${i + 1}`, ...over(id, i) })];
  });

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  mockUsers.clear();
  mockUsers.set('lea', { email: 'lea@example.com', claims: { apps: ['palaestra'] } });
  mockUsers.set('sam', { email: 'sam@example.com', claims: { apps: ['palaestra'] } });
  mockUsers.set('muse-only', { email: 'muse@example.com', claims: { apps: ['muse'] } });
});

afterAll(() => functionsTest.cleanup());

describe('who may call', () => {
  const calls = () => [
    [functions.palaestraCreateLeague, { name: 'X' }],
    [functions.palaestraUpdateLeague, { leagueId: 'tue', name: 'Y' }],
    [functions.palaestraSetLeaguePlayers, { leagueId: 'tue', add: ['p01'] }],
  ];

  test('a signed-out caller, or one without the palaestra app, is refused every callable', async () => {
    for (const [fn, data] of calls()) {
      await refused(call(fn, data, undefined), 'unauthenticated');
      await refused(call(fn, data, NO_APP), 'permission-denied');
    }
    expect(await audits()).toEqual([]);
  });

  test('a player who is no admin is refused each, and nothing is written', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(1)]);
    for (const [fn, data] of calls()) await refused(call(fn, data, PLAIN), 'permission-denied');
    expect(await audits()).toEqual([]);
    expect((await get('palaestra_leagues', 'tue')).name).toBe('Tuesday');
    expect((await get('palaestra_leagues', 'tue')).playerIds).toEqual([]);
  });

  test('a league admin may not make a league', async () => {
    await refused(
      call(functions.palaestraCreateLeague, { name: 'Mine' }, LEAGUE_ADMIN),
      'permission-denied',
      'Only a Palaestra admin may make a league.'
    );
    expect((await db.collection('palaestra_leagues').get()).size).toBe(0);
  });

  test('a league admin edits their league and its players, but not another', async () => {
    await seed([
      ['palaestra_leagues', 'tue', league()],
      ['palaestra_leagues', 'thu', league({ name: 'Thursday', admins: ['other'] })],
      ...manyPlayers(2),
    ]);
    const done = await call(
      functions.palaestraUpdateLeague,
      { leagueId: 'tue', name: 'Tuesday nights' },
      LEAGUE_ADMIN
    );
    expect(done.success).toBe(true);
    expect((await get('palaestra_leagues', 'tue')).name).toBe('Tuesday nights');
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p01', 'p02'] },
      LEAGUE_ADMIN
    );
    expect((await get('palaestra_leagues', 'tue')).playerIds.sort()).toEqual(['p01', 'p02']);

    await refused(
      call(functions.palaestraUpdateLeague, { leagueId: 'thu', name: 'Mine' }, LEAGUE_ADMIN),
      'permission-denied'
    );
    await refused(
      call(functions.palaestraSetLeaguePlayers, { leagueId: 'thu', remove: ['p01'] }, LEAGUE_ADMIN),
      'permission-denied'
    );
    expect((await get('palaestra_leagues', 'thu')).name).toBe('Thursday');
  });

  test('an app admin may do all of it', async () => {
    const made = await call(functions.palaestraCreateLeague, { name: 'Open' }, APP_ADMIN);
    expect(made.success).toBe(true);
    await seed(manyPlayers(1));
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: made.data.league.id, add: ['p01'] },
      APP_ADMIN
    );
    await call(
      functions.palaestraUpdateLeague,
      { leagueId: made.data.league.id, status: 'archived' },
      APP_ADMIN
    );
    expect((await get('palaestra_leagues', made.data.league.id)).status).toBe('archived');
  });
});

describe('palaestraCreateLeague', () => {
  test('makes an active league on the default settings, at cycle 1, with no players', async () => {
    const result = await call(
      functions.palaestraCreateLeague,
      { name: '  Tuesday   8-ball ' },
      APP_ADMIN
    );
    expect(result).toMatchObject({ success: true, message: 'Made the league Tuesday 8-ball.' });
    const doc = await get('palaestra_leagues', result.data.league.id);
    expect(doc).toMatchObject({
      name: 'Tuesday 8-ball',
      status: 'active',
      admins: [],
      playerIds: [],
      memberUids: [],
      currentCycle: 1,
      settings: config.DEFAULT_LEAGUE_SETTINGS,
    });
    expect(doc.createdAt).toBeTruthy();
    expect(result.data.league.settings).toEqual(config.DEFAULT_LEAGUE_SETTINGS);
  });

  test('takes settings over the defaults, and admins by user ID or email', async () => {
    const result = await call(
      functions.palaestraCreateLeague,
      {
        name: 'Fast',
        settings: { raceBase: 5, raceMax: 7, breakFormat: 'winner', cycleLimit: 5 },
        admins: ['lea', 'sam@example.com', 'lea'],
      },
      APP_ADMIN
    );
    const doc = await get('palaestra_leagues', result.data.league.id);
    expect(doc.settings).toEqual({
      ...config.DEFAULT_LEAGUE_SETTINGS,
      raceBase: 5,
      raceMax: 7,
      breakFormat: 'winner',
      cycleLimit: 5,
    });
    expect(doc.admins).toEqual(['lea', 'sam']);
  });

  test('refuses a missing or long name, bad settings and bad admins, writing nothing', async () => {
    const make = (data) => call(functions.palaestraCreateLeague, data, APP_ADMIN);
    await refused(make({}), 'invalid-argument', 'A league needs a name.');
    await refused(make({ name: '   ' }), 'invalid-argument', 'A league needs a name.');
    await refused(make({ name: 'x'.repeat(61) }), 'invalid-argument');
    await refused(make({ name: 'A', settings: 'fast' }), 'invalid-argument');
    await refused(make({ name: 'A', settings: { pointsScheme: 3 } }), 'invalid-argument');
    await refused(make({ name: 'A', admins: 'lea' }), 'invalid-argument');
    await refused(make({ name: 'A', admins: ['nobody'] }), 'not-found');
    await refused(make({ name: 'A', admins: ['muse-only'] }), 'failed-precondition');
    await refused(
      make({ name: 'A', admins: Array.from({ length: 21 }, (_, i) => `u${i}`) }),
      'invalid-argument'
    );
    expect((await db.collection('palaestra_leagues').get()).size).toBe(0);
    expect(await audits()).toEqual([]);
  });

  test('leaves an audit entry naming the league', async () => {
    const result = await call(
      functions.palaestraCreateLeague,
      { name: 'Tue', admins: ['lea'] },
      APP_ADMIN
    );
    const [entry, ...rest] = await audits();
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      actor: 'boss',
      action: 'league.create',
      leagueId: result.data.league.id,
      target: { type: 'league', id: result.data.league.id },
      before: null,
      after: { name: 'Tue', status: 'active', admins: ['lea'] },
    });
    expect(entry.at).toBeTruthy();
    // No emails are stored anywhere (D1).
    expect(JSON.stringify(entry)).not.toContain('@');
  });
});

describe('settings, out of range', () => {
  const bad = [
    ['raceScale', 1], // replaced by raceBase in P-204
    ['raceBase', 1],
    ['raceBase', 4.5],
    ['raceBase', 'big'],
    ['raceBase', NaN],
    ['raceShort', 1],
    ['raceShort', 16],
    ['raceShortAtOrBelow', 99],
    ['raceShortAtOrBelow', 901],
    ['raceShortAtOrBelow', 449.5],
    ['raceMin', 1],
    ['raceMin', 2.5],
    ['raceMin', 16],
    ['raceMax', 1],
    ['raceMax', 99],
    ['breakFormat', 'loser'],
    ['advanceThreshold', 0.3],
    ['advanceThreshold', 1.2],
    ['overdueThreshold', 0],
    ['overdueThreshold', 11],
    ['overdueThreshold', 1.5],
    ['cycleLimit', 0],
    ['cycleLimit', 101],
    ['cycleLimit', 2.5],
    ['cycleLimit', '3'],
  ];

  test.each(bad)('%s = %p is refused, creating and updating', async (key, value) => {
    await seed([['palaestra_leagues', 'tue', league()]]);
    await refused(
      call(functions.palaestraCreateLeague, { name: 'A', settings: { [key]: value } }, APP_ADMIN),
      'invalid-argument'
    );
    await refused(
      call(
        functions.palaestraUpdateLeague,
        { leagueId: 'tue', settings: { [key]: value } },
        APP_ADMIN
      ),
      'invalid-argument'
    );
    expect((await get('palaestra_leagues', 'tue')).settings).toEqual(
      config.DEFAULT_LEAGUE_SETTINGS
    );
    expect(await audits()).toEqual([]);
  });

  test('the shortest race may not be longer than the longest, including one against the other’s default', async () => {
    await seed([['palaestra_leagues', 'tue', league()]]);
    await refused(
      call(
        functions.palaestraUpdateLeague,
        { leagueId: 'tue', settings: { raceMin: 8, raceMax: 6 } },
        APP_ADMIN
      ),
      'invalid-argument',
      'The shortest race can’t be longer than the longest.'
    );
    // raceMax is 6 already: a raceMin of 7 alone is the same mistake.
    await refused(
      call(
        functions.palaestraUpdateLeague,
        { leagueId: 'tue', settings: { raceMin: 7 } },
        APP_ADMIN
      ),
      'invalid-argument'
    );
  });

  test('the races are in order: shortest, shorter race, race, longest', async () => {
    await seed([['palaestra_leagues', 'tue', league()]]);
    const update = (settings) =>
      call(functions.palaestraUpdateLeague, { leagueId: 'tue', settings }, APP_ADMIN);
    await refused(
      update({ raceShort: 5 }),
      'invalid-argument',
      'The shorter race can’t be longer than the race.'
    );
    await refused(update({ raceBase: 7 }), 'invalid-argument');
    await refused(update({ raceMin: 3, raceShort: 2 }), 'invalid-argument');
    await update({ raceMin: 3, raceShort: 3, raceBase: 3, raceMax: 3 });
    expect((await get('palaestra_leagues', 'tue')).settings).toMatchObject({
      raceMin: 3,
      raceShort: 3,
      raceBase: 3,
      raceMax: 3,
    });
    expect(await audits()).toHaveLength(1);
  });

  test('the ends of each range are allowed, and a cycle limit can be cleared', async () => {
    await seed([['palaestra_leagues', 'tue', league()]]);
    await call(
      functions.palaestraUpdateLeague,
      {
        leagueId: 'tue',
        settings: {
          raceShortAtOrBelow: 900,
          raceMin: 2,
          raceMax: 15,
          advanceThreshold: 0.5,
          overdueThreshold: 10,
          cycleLimit: 100,
        },
      },
      APP_ADMIN
    );
    expect((await get('palaestra_leagues', 'tue')).settings).toMatchObject({
      raceShortAtOrBelow: 900,
      raceMax: 15,
      advanceThreshold: 0.5,
      overdueThreshold: 10,
      cycleLimit: 100,
    });
    await call(
      functions.palaestraUpdateLeague,
      {
        leagueId: 'tue',
        settings: { cycleLimit: null, raceShortAtOrBelow: 100, advanceThreshold: 1 },
      },
      APP_ADMIN
    );
    expect((await get('palaestra_leagues', 'tue')).settings).toMatchObject({
      raceShortAtOrBelow: 100,
      advanceThreshold: 1,
      cycleLimit: null,
    });
  });
});

describe('palaestraUpdateLeague', () => {
  test('changes the name, status, settings and admins, leaving the rest, and logs before and after', async () => {
    await seed([['palaestra_leagues', 'tue', league({ playerIds: ['p01'], currentCycle: 3 })]]);
    const result = await call(
      functions.palaestraUpdateLeague,
      {
        leagueId: 'tue',
        name: 'Tuesday nights',
        status: 'archived',
        settings: { raceBase: 5, breakFormat: 'winner' },
        admins: ['sam'],
      },
      APP_ADMIN
    );
    expect(result).toMatchObject({ success: true, message: 'Updated Tuesday nights.' });
    const doc = await get('palaestra_leagues', 'tue');
    expect(doc).toMatchObject({
      name: 'Tuesday nights',
      status: 'archived',
      admins: ['sam'],
      playerIds: ['p01'],
      currentCycle: 3,
    });
    expect(doc.settings).toEqual({
      ...config.DEFAULT_LEAGUE_SETTINGS,
      raceBase: 5,
      breakFormat: 'winner',
    });
    const [entry] = await audits();
    expect(entry).toMatchObject({
      actor: 'boss',
      action: 'league.update',
      leagueId: 'tue',
      target: { type: 'league', id: 'tue' },
      before: { name: 'Tuesday', status: 'active', admins: ['lea'] },
      after: { name: 'Tuesday nights', status: 'archived', admins: ['sam'] },
    });
  });

  test('settings merge onto what the league has, older leagues missing a setting get its default, and one no longer used is dropped', async () => {
    await seed([
      [
        'palaestra_leagues',
        'old',
        league({ settings: { raceScale: 1.5, raceMin: 3, raceMax: 8 } }),
      ],
    ]);
    await call(
      functions.palaestraUpdateLeague,
      { leagueId: 'old', settings: { breakFormat: 'winner' } },
      APP_ADMIN
    );
    expect((await get('palaestra_leagues', 'old')).settings).toEqual({
      ...config.DEFAULT_LEAGUE_SETTINGS,
      raceMin: 3,
      raceMax: 8,
      breakFormat: 'winner',
    });
  });

  test('reports nothing changed, and writes nothing, when nothing does', async () => {
    await seed([['palaestra_leagues', 'tue', league()]]);
    const result = await call(
      functions.palaestraUpdateLeague,
      { leagueId: 'tue', name: 'Tuesday', status: 'active', admins: ['lea'] },
      APP_ADMIN
    );
    expect(result).toMatchObject({ success: true, message: 'Nothing changed.' });
    expect(await audits()).toEqual([]);
  });

  test('refuses an empty change, a bad status, a missing league and a bad id', async () => {
    await seed([['palaestra_leagues', 'tue', league()]]);
    const update = (data) => call(functions.palaestraUpdateLeague, data, APP_ADMIN);
    await refused(update({ leagueId: 'tue' }), 'invalid-argument');
    await refused(update({ leagueId: 'tue', status: 'closed' }), 'invalid-argument');
    await refused(update({ leagueId: 'tue', name: '' }), 'invalid-argument');
    await refused(update({ leagueId: 'nope', name: 'X' }), 'not-found');
    await refused(update({ name: 'X' }), 'invalid-argument');
    await refused(update({ leagueId: 'a/b', name: 'X' }), 'invalid-argument');
    expect(await audits()).toEqual([]);
  });

  test('admins must be accounts that have The Palaestra, and may be cleared', async () => {
    await seed([['palaestra_leagues', 'tue', league()]]);
    const update = (admins) =>
      call(functions.palaestraUpdateLeague, { leagueId: 'tue', admins }, APP_ADMIN);
    await refused(update(['ghost@example.com']), 'not-found');
    await refused(update(['muse-only']), 'failed-precondition');
    expect((await get('palaestra_leagues', 'tue')).admins).toEqual(['lea']);
    await update([]);
    expect((await get('palaestra_leagues', 'tue')).admins).toEqual([]);
  });

  test('a league admin who is dropped loses their power over it', async () => {
    await seed([['palaestra_leagues', 'tue', league()]]);
    await call(functions.palaestraUpdateLeague, { leagueId: 'tue', admins: ['sam'] }, LEAGUE_ADMIN);
    await refused(
      call(functions.palaestraUpdateLeague, { leagueId: 'tue', name: 'Again' }, LEAGUE_ADMIN),
      'permission-denied'
    );
  });
});

describe('palaestraSetLeaguePlayers: adding', () => {
  test('a league of 8 players has 28 pairings; a ninth adds 8', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(9)]);
    const ids = Array.from({ length: 8 }, (_, i) => `p0${i + 1}`);
    const first = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ids },
      APP_ADMIN
    );
    expect(first).toMatchObject({
      success: true,
      message: 'Tuesday: added 8 players.',
      data: { pairingsMade: 28, added: ids },
    });
    expect((await pairings('tue')).length).toBe(28);
    expect((await standings('tue')).length).toBe(8);

    const second = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p09'] },
      APP_ADMIN
    );
    expect(second.data.pairingsMade).toBe(8);
    expect((await pairings('tue')).length).toBe(36);
    expect((await get('palaestra_leagues', 'tue')).playerIds.sort()).toEqual([...ids, 'p09']);
  });

  test('each pairing is under its two ids, the smaller first, unplayed', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(3)]);
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p03', 'p01', 'p02'] },
      APP_ADMIN
    );
    const docs = await pairings('tue');
    expect(docs.map((d) => d.id).sort()).toEqual(['p01_p02', 'p01_p03', 'p02_p03']);
    for (const d of docs) {
      const [a, b] = d.id.split('_');
      expect(d.data()).toEqual({
        a,
        b,
        played: 0,
        waived: 0,
        lastMatchId: null,
        liveMatchId: null,
        lastPlayedAt: null,
      });
    }
  });

  test('each player lists the league, and a standings row carries their name, tier and rating', async () => {
    await seed([
      ['palaestra_leagues', 'tue', league()],
      ['palaestra_players', 'p1', player({ name: 'Ann', displayRating: 455.2, tier: 5 })],
      ['palaestra_players', 'p2', player({ name: 'Bob', leagueIds: ['thu'] })],
    ]);
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p1', 'p2'] },
      APP_ADMIN
    );
    expect((await get('palaestra_players', 'p1')).leagueIds).toEqual(['tue']);
    expect((await get('palaestra_players', 'p2')).leagueIds.sort()).toEqual(['thu', 'tue']);
    const row = (
      await db.collection('palaestra_leagues').doc('tue').collection('standings').doc('p1').get()
    ).data();
    expect(row).toEqual({
      points: 0,
      mw: 0,
      ml: 0,
      gw: 0,
      gl: 0,
      hillLosses: 0,
      forfeitsFor: 0,
      forfeitsAgainst: 0,
      behind: 0,
      name: 'Ann',
      tier: 5,
      displayRating: 455.2,
      // Ranked at once (P-206): nobody has played, so both share first.
      rank: 1,
      provisional: true,
      games: 0,
      updatedAt: expect.anything(),
    });
  });

  test('memberUids follows the linked players’ accounts', async () => {
    await seed([
      ['palaestra_leagues', 'tue', league()],
      ['palaestra_players', 'p1', player({ uid: 'ann-uid' })],
      ['palaestra_players', 'p2', player({ uid: null })],
      ['palaestra_players', 'p3', player({ uid: 'cy-uid' })],
    ]);
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p1', 'p2', 'p3'] },
      APP_ADMIN
    );
    expect((await get('palaestra_leagues', 'tue')).memberUids.sort()).toEqual([
      'ann-uid',
      'cy-uid',
    ]);
    await call(functions.palaestraSetLeaguePlayers, { leagueId: 'tue', remove: ['p1'] }, APP_ADMIN);
    expect((await get('palaestra_leagues', 'tue')).memberUids).toEqual(['cy-uid']);
    // Linking an account later keeps the league's uids in step (P-201).
    await call(functions.palaestraLinkPlayerAccount, { playerId: 'p2', uid: 'sam' }, APP_ADMIN);
    expect((await get('palaestra_leagues', 'tue')).memberUids.sort()).toEqual(['cy-uid', 'sam']);
  });

  test('a player already in is skipped and said so; a missing player refuses the whole call', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(3)]);
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p01', 'p02'] },
      APP_ADMIN
    );
    const again = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p01', 'p03'] },
      APP_ADMIN
    );
    expect(again.data).toMatchObject({
      added: ['p03'],
      skipped: { alreadyIn: ['p01'], notIn: [] },
    });
    expect((await pairings('tue')).length).toBe(3);

    const before = (await audits()).length;
    await refused(
      call(functions.palaestraSetLeaguePlayers, { leagueId: 'tue', add: ['ghost'] }, APP_ADMIN),
      'not-found'
    );
    expect((await audits()).length).toBe(before);
    expect((await get('palaestra_leagues', 'tue')).playerIds.sort()).toEqual(['p01', 'p02', 'p03']);
  });

  test('adding nobody new changes nothing and writes no log entry for it', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(2)]);
    await call(functions.palaestraSetLeaguePlayers, { leagueId: 'tue', add: ['p01'] }, APP_ADMIN);
    const before = (await audits()).length;
    const result = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p01'] },
      APP_ADMIN
    );
    expect(result.message).toBe('Tuesday: nothing to change.');
    expect((await audits()).length).toBe(before);
  });

  test('a call that adds and removes the same player, or neither, is refused', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(2)]);
    const set = (data) => call(functions.palaestraSetLeaguePlayers, data, APP_ADMIN);
    await refused(set({ leagueId: 'tue', add: ['p01'], remove: ['p01'] }), 'invalid-argument');
    await refused(set({ leagueId: 'tue' }), 'invalid-argument');
    await refused(set({ leagueId: 'tue', add: [] }), 'invalid-argument');
    await refused(set({ leagueId: 'tue', add: 'p01' }), 'invalid-argument');
    await refused(set({ leagueId: 'tue', add: [7] }), 'invalid-argument');
    await refused(set({ leagueId: 'nope', add: ['p01'] }), 'not-found');
  });

  test('a league has at most 64 players', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(65)]);
    const ids = Array.from({ length: 65 }, (_, i) => `p${String(i + 1).padStart(2, '0')}`);
    await refused(
      call(functions.palaestraSetLeaguePlayers, { leagueId: 'tue', add: ids }, APP_ADMIN),
      'invalid-argument',
      'A league has at most 64 players.'
    );
    expect((await pairings('tue')).length).toBe(0);
  });

  test('an archived league’s players can’t change until it is active again', async () => {
    await seed([['palaestra_leagues', 'tue', league({ status: 'archived' })], ...manyPlayers(2)]);
    await refused(
      call(functions.palaestraSetLeaguePlayers, { leagueId: 'tue', add: ['p01'] }, APP_ADMIN),
      'failed-precondition'
    );
    await call(functions.palaestraUpdateLeague, { leagueId: 'tue', status: 'active' }, APP_ADMIN);
    await call(functions.palaestraSetLeaguePlayers, { leagueId: 'tue', add: ['p01'] }, APP_ADMIN);
    expect((await get('palaestra_leagues', 'tue')).playerIds).toEqual(['p01']);
  });

  test('a league with a lot of pairings is written in full (more than one batch)', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(40)]);
    const ids = Array.from({ length: 40 }, (_, i) => `p${String(i + 1).padStart(2, '0')}`);
    const result = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ids },
      APP_ADMIN
    );
    expect(result.data.pairingsMade).toBe(780);
    expect((await pairings('tue')).length).toBe(780);
    expect((await standings('tue')).length).toBe(40);
  });

  test('leaves one audit entry with who was added and how many pairings', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(3)]);
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p01', 'p02', 'p03'] },
      LEAGUE_ADMIN
    );
    const [entry, ...rest] = await audits();
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      actor: 'lea',
      action: 'league.players',
      leagueId: 'tue',
      target: { type: 'league', id: 'tue' },
      before: { playerIds: [] },
      after: { added: ['p01', 'p02', 'p03'], removed: [], pairingsMade: 3, waived: 0 },
    });
  });
});

describe('palaestraSetLeaguePlayers: removing (LG11)', () => {
  // Four players, each pair met once but p01–p02 and p03–p04, which have not.
  async function fourPlayers() {
    await seed([
      ['palaestra_leagues', 'tue', league()],
      ...manyPlayers(4, (id) => ({ uid: `u-${id}` })),
    ]);
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p01', 'p02', 'p03', 'p04'] },
      APP_ADMIN
    );
    const col = db.collection('palaestra_leagues').doc('tue').collection('pairings');
    for (const id of ['p01_p03', 'p01_p04', 'p02_p03', 'p02_p04']) {
      await col.doc(id).update({ played: 1, lastMatchId: `m-${id}`, lastPlayedAt: new Date() });
    }
  }
  const pair = async (id) =>
    (
      await db.collection('palaestra_leagues').doc('tue').collection('pairings').doc(id).get()
    ).data();

  test('waives their unplayed pairings, keeps every played one, and keeps all the pairings', async () => {
    await fourPlayers();
    const result = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['p01'] },
      APP_ADMIN
    );
    expect(result).toMatchObject({
      success: true,
      message: 'Tuesday: removed 1 player, waiving 1 unplayed pairing.',
      data: { removed: ['p01'], waived: 1 },
    });
    expect((await pairings('tue')).length).toBe(6);
    // p01_p02 was unplayed: waived, counted as played with no match.
    expect(await pair('p01_p02')).toMatchObject({ played: 1, waived: 1, lastMatchId: null });
    // The ones p01 had played are as they were.
    expect(await pair('p01_p03')).toMatchObject({ played: 1, waived: 0, lastMatchId: 'm-p01_p03' });
    expect(await pair('p01_p04')).toMatchObject({ played: 1, waived: 0 });
    // Pairings that don't involve p01 are not touched.
    expect(await pair('p03_p04')).toMatchObject({ played: 0, waived: 0 });
  });

  test('takes them off the league, the standings and their own list, and out of memberUids', async () => {
    await fourPlayers();
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['p01'] },
      APP_ADMIN
    );
    const doc = await get('palaestra_leagues', 'tue');
    expect(doc.playerIds.sort()).toEqual(['p02', 'p03', 'p04']);
    expect(doc.memberUids.sort()).toEqual(['u-p02', 'u-p03', 'u-p04']);
    expect((await standings('tue')).map((d) => d.id).sort()).toEqual(['p02', 'p03', 'p04']);
    expect((await get('palaestra_players', 'p01')).leagueIds).toEqual([]);
    // Their played matches are untouched; none are stored here, but the
    // pairings that say they were played are (above).
  });

  test('adding them back carries on: nothing is made twice, and a waived pairing stays settled', async () => {
    await fourPlayers();
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['p01'] },
      APP_ADMIN
    );
    const back = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p01'] },
      APP_ADMIN
    );
    expect(back.data.pairingsMade).toBe(0);
    expect((await pairings('tue')).length).toBe(6);
    expect(await pair('p01_p02')).toMatchObject({ played: 1, waived: 1 });
    expect(await pair('p01_p03')).toMatchObject({ played: 1, lastMatchId: 'm-p01_p03' });
    expect((await get('palaestra_leagues', 'tue')).playerIds.sort()).toEqual([
      'p01',
      'p02',
      'p03',
      'p04',
    ]);
    expect((await get('palaestra_leagues', 'tue')).memberUids).toContain('u-p01');
    expect((await get('palaestra_players', 'p01')).leagueIds).toEqual(['tue']);
    expect((await standings('tue')).map((d) => d.id)).toContain('p01');
  });

  test('a returning player is paired with whoever joined while they were away', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(3)]);
    const set = (data) =>
      call(functions.palaestraSetLeaguePlayers, { leagueId: 'tue', ...data }, APP_ADMIN);
    await set({ add: ['p01', 'p02'] });
    await set({ remove: ['p01'] });
    await set({ add: ['p03'] }); // pairs with p02 only: p01 is away
    expect((await pairings('tue')).map((d) => d.id).sort()).toEqual(['p01_p02', 'p02_p03']);
    const back = await set({ add: ['p01'] });
    expect(back.data.pairingsMade).toBe(1); // p01_p03; p01_p02 is kept
    expect((await pairings('tue')).map((d) => d.id).sort()).toEqual([
      'p01_p02',
      'p01_p03',
      'p02_p03',
    ]);
  });

  test('leaving twice does not waive twice', async () => {
    await fourPlayers();
    // Every pairing settled but one would move the league on (P-401), and a
    // new cycle would leave the pairings unplayed again: stay in cycle 1.
    await db
      .collection('palaestra_leagues')
      .doc('tue')
      .update({ 'settings.advanceThreshold': 1 });
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['p01'] },
      APP_ADMIN
    );
    await call(functions.palaestraSetLeaguePlayers, { leagueId: 'tue', add: ['p01'] }, APP_ADMIN);
    const second = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['p01'] },
      APP_ADMIN
    );
    expect(second.data.waived).toBe(0);
    expect(await pair('p01_p02')).toMatchObject({ played: 1, waived: 1 });
  });

  test('two leaving together waive their pairing once', async () => {
    await fourPlayers();
    const result = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['p01', 'p02'] },
      APP_ADMIN
    );
    expect(result.data.waived).toBe(1);
    expect(await pair('p01_p02')).toMatchObject({ played: 1, waived: 1 });
  });

  test('someone not in the league is skipped, and said so', async () => {
    await fourPlayers();
    const result = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['p09', 'p04'] },
      APP_ADMIN
    );
    expect(result.data).toMatchObject({ removed: ['p04'], skipped: { notIn: ['p09'] } });
  });

  test('adds and removes in one call', async () => {
    await seed([['palaestra_leagues', 'tue', league()], ...manyPlayers(4)]);
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p01', 'p02', 'p03'] },
      APP_ADMIN
    );
    const result = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', add: ['p04'], remove: ['p01'] },
      APP_ADMIN
    );
    expect(result.message).toBe(
      'Tuesday: added 1 player; removed 1 player, waiving 2 unplayed pairings.'
    );
    expect((await get('palaestra_leagues', 'tue')).playerIds.sort()).toEqual(['p02', 'p03', 'p04']);
    // p04 is paired with the two who stay, not with p01, who is leaving: that
    // pairing is made if p01 comes back. The three p01 had are kept.
    expect((await pairings('tue')).length).toBe(5);
  });

  test('a removed player whose record is gone does not stop the league changing', async () => {
    await seed([
      ['palaestra_leagues', 'tue', league({ playerIds: ['p01', 'ghost'] })],
      ...manyPlayers(1, () => ({ leagueIds: ['tue'] })),
    ]);
    const result = await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['ghost'] },
      APP_ADMIN
    );
    expect(result.data.removed).toEqual(['ghost']);
    expect((await get('palaestra_leagues', 'tue')).playerIds).toEqual(['p01']);
  });

  test('leaves an audit entry saying who left and how many pairings were waived', async () => {
    await fourPlayers();
    const before = (await audits()).length;
    await call(
      functions.palaestraSetLeaguePlayers,
      { leagueId: 'tue', remove: ['p01'] },
      LEAGUE_ADMIN
    );
    const entries = (await audits()).filter((e) => e.actor === 'lea');
    expect((await audits()).length).toBe(before + 1);
    expect(entries[0]).toMatchObject({
      action: 'league.players',
      leagueId: 'tue',
      after: { added: [], removed: ['p01'], waived: 1 },
    });
  });
});

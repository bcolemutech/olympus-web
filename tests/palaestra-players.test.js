'use strict';

/**
 * The Palaestra's players (planning/the-palaestra-design.md §3, §4.2, §9, §10,
 * §11; PL1, PL7, RA6, RA10; P-201 / #958): the create, update, merge, link and
 * invite callables, through functions/index.js against the Firestore emulator,
 * with firebase-admin's Auth and the setup email stood in for. Who may call
 * each (an app admin, a league admin for the players in their leagues, and
 * nobody else), what each writes, and the audit entry each leaves.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-players --verbose"
 */

const PROJECT = 'demo-palaestra-players';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

// An in-memory Auth: the accounts by uid, each with its email and claims.
const mockUsers = new Map();
let mockNextUid = 1;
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
    createUser: async ({ email }) => {
      const uid = `new-${mockNextUid++}`;
      mockUsers.set(uid, { email, claims: undefined });
      return { uid, email };
    },
    setCustomUserClaims: async (uid, claims) => {
      mockUsers.get(uid).claims = claims;
    },
    deleteUser: async (uid) => {
      mockUsers.delete(uid);
    },
  }),
}));

// The setup email goes by one REST call, with a token from the function's own
// credentials; both are stood in for, and the call recorded.
jest.mock('../functions/node_modules/google-auth-library', () => {
  const actual = jest.requireActual('../functions/node_modules/google-auth-library');
  return {
    ...actual,
    GoogleAuth: class extends actual.GoogleAuth {
      async getAccessToken() {
        return 'test-token';
      }
    },
  };
});
const mockEmails = [];
let mockEmailFails = false;
let mockNoLinks = false;
global.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  mockEmails.push({ url, body });
  if (mockNoLinks && body.requestType === 'EMAIL_SIGNIN')
    return {
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'OPERATION_NOT_ALLOWED' } }),
    };
  return mockEmailFails
    ? { ok: false, status: 400, json: async () => ({ error: { message: 'EMAIL_EXISTS' } }) }
    : { ok: true, status: 200, json: async () => ({}) };
};

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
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

const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const audits = async () => (await db.collection('palaestra_audit').get()).docs.map((d) => d.data());
const refused = (promise, code, message) =>
  expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });

async function seed(docs) {
  for (const [collection, id, data] of docs) await db.collection(collection).doc(id).set(data);
}

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  mockUsers.clear();
  mockEmails.length = 0;
  mockNoLinks = false;
  mockEmailFails = false;
});

afterAll(() => functionsTest.cleanup());

describe('who may call', () => {
  test('a signed-out caller, or one without the palaestra app, is refused every callable', async () => {
    const calls = [
      [functions.palaestraCreatePlayer, { name: 'A' }],
      [functions.palaestraUpdatePlayer, { playerId: 'x', name: 'B' }],
      [functions.palaestraMergePlayers, { keeperId: 'x', duplicateId: 'y' }],
      [functions.palaestraLinkPlayerAccount, { playerId: 'x', uid: null }],
      [functions.palaestraInvitePlayer, { playerId: 'x', email: 'a@b.co' }],
    ];
    for (const [fn, data] of calls) {
      await refused(call(fn, data, undefined), 'unauthenticated');
      await refused(call(fn, data, NO_APP), 'permission-denied');
    }
    expect(await audits()).toEqual([]);
  });

  test('a player who is no admin is refused each, and nothing is written', async () => {
    await seed([
      ['palaestra_players', 'p1', player({ leagueIds: ['tue'] })],
      ['palaestra_players', 'p2', player({ name: 'Q', leagueIds: ['tue'] })],
      ['palaestra_leagues', 'tue', { name: 'Tuesday', admins: ['lea'], playerIds: ['p1', 'p2'] }],
    ]);
    await refused(call(functions.palaestraCreatePlayer, { name: 'A' }, PLAIN), 'permission-denied');
    await refused(
      call(functions.palaestraUpdatePlayer, { playerId: 'p1', name: 'B' }, PLAIN),
      'permission-denied'
    );
    await refused(
      call(functions.palaestraMergePlayers, { keeperId: 'p1', duplicateId: 'p2' }, PLAIN),
      'permission-denied'
    );
    await refused(
      call(functions.palaestraLinkPlayerAccount, { playerId: 'p1', uid: null }, PLAIN),
      'permission-denied'
    );
    await refused(
      call(functions.palaestraInvitePlayer, { playerId: 'p1', email: 'a@b.co' }, PLAIN),
      'permission-denied'
    );
    expect(await audits()).toEqual([]);
    expect((await get('palaestra_players', 'p1')).name).toBe('Pat');
    expect(mockEmails).toEqual([]);
  });

  test('a league admin is refused for a player outside their leagues, and for adding one', async () => {
    await seed([
      ['palaestra_players', 'out', player({ leagueIds: ['thu'] })],
      ['palaestra_players', 'none', player({ name: 'Nobody' })],
      ['palaestra_leagues', 'thu', { name: 'Thursday', admins: ['eve'], playerIds: ['out'] }],
    ]);
    await refused(
      call(functions.palaestraCreatePlayer, { name: 'A' }, LEAGUE_ADMIN),
      'permission-denied'
    );
    for (const id of ['out', 'none']) {
      await refused(
        call(functions.palaestraUpdatePlayer, { playerId: id, name: 'B' }, LEAGUE_ADMIN),
        'permission-denied'
      );
      await refused(
        call(functions.palaestraLinkPlayerAccount, { playerId: id, uid: null }, LEAGUE_ADMIN),
        'permission-denied'
      );
      await refused(
        call(functions.palaestraInvitePlayer, { playerId: id, email: 'a@b.co' }, LEAGUE_ADMIN),
        'permission-denied'
      );
    }
    expect(await audits()).toEqual([]);
  });
});

describe('palaestraCreatePlayer', () => {
  test('adds one player with the default seed, at Tier 4, provisional, in no league', async () => {
    const result = await call(functions.palaestraCreatePlayer, { name: '  Ann   Lee ' }, APP_ADMIN);
    expect(result).toMatchObject({ success: true, message: 'Added Ann Lee.' });
    const [made] = result.data.players;
    expect(made).toMatchObject({
      name: 'Ann Lee',
      nickname: null,
      uid: null,
      seedRating: 400,
      fitRating: 400,
      displayRating: 400,
      tier: 4,
      provisional: true,
      games: 0,
      gamesWon: 0,
      leagueIds: [],
      stats: { matches: 0, matchesWon: 0, breakAndRuns: 0, breakIns: 0, moneyScratches: 0 },
    });
    const stored = await get('palaestra_players', made.id);
    expect(stored.name).toBe('Ann Lee');
    expect(stored.createdAt).toBeTruthy();
  });

  test('takes a nickname and a seed, and the tier follows the seed', async () => {
    const result = await call(
      functions.palaestraCreatePlayer,
      { name: 'Big Mo', nickname: 'The Shark', seedRating: 650 },
      APP_ADMIN
    );
    expect(result.data.players[0]).toMatchObject({
      nickname: 'The Shark',
      seedRating: 650,
      displayRating: 650,
      tier: 9,
    });
    const low = await call(
      functions.palaestraCreatePlayer,
      { name: 'Lo', seedRating: 299 },
      APP_ADMIN
    );
    expect(low.data.players[0].tier).toBe(1);
  });

  test('adds many at once, each with its own seed, and says how many', async () => {
    const result = await call(
      functions.palaestraCreatePlayer,
      { players: [{ name: 'A' }, { name: 'B', seedRating: 500 }, { name: 'C', nickname: 'Cee' }] },
      APP_ADMIN
    );
    expect(result.message).toBe('Added 3 players.');
    expect(result.data.players.map((p) => [p.name, p.seedRating, p.nickname])).toEqual([
      ['A', 400, null],
      ['B', 500, null],
      ['C', 400, 'Cee'],
    ]);
    expect((await db.collection('palaestra_players').get()).size).toBe(3);
  });

  test('refuses the lot if one is wrong, and writes nothing', async () => {
    await refused(
      call(functions.palaestraCreatePlayer, { players: [{ name: 'A' }, { name: ' ' }] }, APP_ADMIN),
      'invalid-argument'
    );
    expect((await db.collection('palaestra_players').get()).size).toBe(0);
    expect(await audits()).toEqual([]);
  });

  test.each([
    ['no name', {}],
    ['a blank name', { name: '   ' }],
    ['a name that is not text', { name: 7 }],
    ['a name over 60 characters', { name: 'x'.repeat(61) }],
    ['a nickname over 40 characters', { name: 'A', nickname: 'x'.repeat(41) }],
    ['a seed below the slider', { name: 'A', seedRating: 99 }],
    ['a seed above the slider', { name: 'A', seedRating: 901 }],
    ['a seed that isn’t whole', { name: 'A', seedRating: 400.5 }],
    ['a seed that is text', { name: 'A', seedRating: '400' }],
    ['an empty array', { players: [] }],
    ['more than 100 at once', { players: Array.from({ length: 101 }, () => ({ name: 'A' })) }],
  ])('refuses %s', async (_what, data) => {
    await refused(call(functions.palaestraCreatePlayer, data, APP_ADMIN), 'invalid-argument');
  });

  test('leaves one audit entry for each player, with the actor and no league', async () => {
    const result = await call(
      functions.palaestraCreatePlayer,
      { players: [{ name: 'A' }, { name: 'B', seedRating: 520 }] },
      APP_ADMIN
    );
    const entries = await audits();
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        actor: 'boss',
        action: 'player.create',
        leagueId: null,
        before: null,
      });
      expect(entry.at).toBeTruthy();
      expect(entry.target.type).toBe('player');
    }
    const ids = result.data.players.map((p) => p.id).sort();
    expect(entries.map((e) => e.target.id).sort()).toEqual(ids);
    const b = entries.find((e) => e.after.name === 'B');
    expect(b.after.seedRating).toBe(520);
  });
});

describe('palaestraUpdatePlayer', () => {
  beforeEach(() =>
    seed([
      ['palaestra_players', 'p1', player({ leagueIds: ['tue'] })],
      ['palaestra_players', 'out', player({ name: 'Other', leagueIds: ['thu'] })],
      [
        'palaestra_leagues',
        'tue',
        { name: 'Tuesday', admins: ['lea'], playerIds: ['p1'], memberUids: [] },
      ],
      ['palaestra_leagues', 'thu', { name: 'Thursday', admins: ['eve'], playerIds: ['out'] }],
    ])
  );

  test('changes a name and a nickname, and clears a nickname with null', async () => {
    await call(
      functions.palaestraUpdatePlayer,
      { playerId: 'p1', name: 'Patricia', nickname: 'Trish' },
      APP_ADMIN
    );
    expect(await get('palaestra_players', 'p1')).toMatchObject({
      name: 'Patricia',
      nickname: 'Trish',
    });
    await call(functions.palaestraUpdatePlayer, { playerId: 'p1', nickname: null }, APP_ADMIN);
    expect((await get('palaestra_players', 'p1')).nickname).toBeNull();
  });

  test('moves the seed while provisional, and the shown rating and tier move with it', async () => {
    const result = await call(
      functions.palaestraUpdatePlayer,
      { playerId: 'p1', seedRating: 560 },
      APP_ADMIN
    );
    expect(result.data.player).toMatchObject({
      seedRating: 560,
      displayRating: 560,
      tier: 7,
      provisional: true,
    });
  });

  test('blends the seed with the fit by games played (§4.2)', async () => {
    await seed([
      [
        'palaestra_players',
        'mid',
        player({ name: 'Mid', games: 15, fitRating: 500, displayRating: 450, tier: 5 }),
      ],
    ]);
    const result = await call(
      functions.palaestraUpdatePlayer,
      { playerId: 'mid', seedRating: 300 },
      APP_ADMIN
    );
    // w = 1 - 15/30 = 0.5: half the seed, half the fit.
    expect(result.data.player.displayRating).toBe(400);
    expect(result.data.player.tier).toBe(4);
    expect(result.data.player.provisional).toBe(true);
  });

  test('refuses a new seed once the player is established, but still renames them', async () => {
    await seed([['palaestra_players', 'est', player({ name: 'Old Hand', games: 30 })]]);
    await refused(
      call(functions.palaestraUpdatePlayer, { playerId: 'est', seedRating: 500 }, APP_ADMIN),
      'failed-precondition'
    );
    expect((await get('palaestra_players', 'est')).seedRating).toBe(400);
    await call(functions.palaestraUpdatePlayer, { playerId: 'est', name: 'Older' }, APP_ADMIN);
    expect((await get('palaestra_players', 'est')).name).toBe('Older');
  });

  test('the same seed on an established player is no change, not a refusal', async () => {
    await seed([['palaestra_players', 'est', player({ name: 'Old Hand', games: 40 })]]);
    const result = await call(
      functions.palaestraUpdatePlayer,
      { playerId: 'est', seedRating: 400 },
      APP_ADMIN
    );
    expect(result.message).toBe('Nothing changed.');
  });

  test('keeps a league’s standings in step with the name and rating', async () => {
    await seed(
      [
        [
          'palaestra_leagues/tue/standings',
          'p1',
          { name: 'Pat', tier: 4, displayRating: 400, points: 6 },
        ],
      ].map(([c, id, d]) => [c, id, d])
    );
    await call(
      functions.palaestraUpdatePlayer,
      { playerId: 'p1', name: 'Patricia', seedRating: 610 },
      APP_ADMIN
    );
    const row = (await db.doc('palaestra_leagues/tue/standings/p1').get()).data();
    expect(row).toEqual({ name: 'Patricia', tier: 8, displayRating: 610, points: 6 });
  });

  test('says nothing changed, and logs nothing, when nothing did', async () => {
    const result = await call(
      functions.palaestraUpdatePlayer,
      { playerId: 'p1', name: 'Pat', nickname: null, seedRating: 400 },
      APP_ADMIN
    );
    expect(result).toMatchObject({ success: true, message: 'Nothing changed.' });
    expect(await audits()).toEqual([]);
  });

  test('refuses nothing to change, a missing player and bad values', async () => {
    await refused(
      call(functions.palaestraUpdatePlayer, { playerId: 'p1' }, APP_ADMIN),
      'invalid-argument'
    );
    await refused(
      call(functions.palaestraUpdatePlayer, { playerId: 'ghost', name: 'X' }, APP_ADMIN),
      'not-found'
    );
    await refused(
      call(functions.palaestraUpdatePlayer, { playerId: 'p1', seedRating: 1000 }, APP_ADMIN),
      'invalid-argument'
    );
    await refused(
      call(functions.palaestraUpdatePlayer, { name: 'X' }, APP_ADMIN),
      'invalid-argument'
    );
  });

  test('a league admin may change a player in their league, and the log has before and after', async () => {
    await call(
      functions.palaestraUpdatePlayer,
      { playerId: 'p1', name: 'Patricia', seedRating: 460 },
      LEAGUE_ADMIN
    );
    const [entry] = await audits();
    expect(entry).toMatchObject({
      actor: 'lea',
      action: 'player.update',
      target: { type: 'player', id: 'p1' },
      leagueId: null,
    });
    expect(entry.before).toMatchObject({ name: 'Pat', seedRating: 400 });
    expect(entry.after).toMatchObject({ name: 'Patricia', seedRating: 460 });
  });
});

describe('palaestraLinkPlayerAccount', () => {
  beforeEach(async () => {
    mockUsers.set('u-ann', { email: 'ann@example.com', claims: { apps: ['palaestra'] } });
    mockUsers.set('u-bob', { email: 'bob@example.com', claims: { apps: ['symposium'] } });
    await seed([
      ['palaestra_players', 'p1', player({ leagueIds: ['tue', 'thu'] })],
      ['palaestra_players', 'p2', player({ name: 'Q' })],
      ['palaestra_leagues', 'tue', { name: 'Tuesday', admins: ['lea'], memberUids: ['x'] }],
      ['palaestra_leagues', 'thu', { name: 'Thursday', admins: ['eve'], memberUids: [] }],
    ]);
  });

  test('links a player to an account by uid, and the player’s leagues take its uid as a member', async () => {
    const result = await call(
      functions.palaestraLinkPlayerAccount,
      { playerId: 'p1', uid: 'u-ann' },
      APP_ADMIN
    );
    expect(result.data.player.uid).toBe('u-ann');
    expect(result.data.hasApp).toBe(true);
    expect((await get('palaestra_players', 'p1')).uid).toBe('u-ann');
    expect((await get('palaestra_leagues', 'tue')).memberUids.sort()).toEqual(['u-ann', 'x']);
    expect((await get('palaestra_leagues', 'thu')).memberUids).toEqual(['u-ann']);
  });

  test('links by email, and says when the account can’t open the app yet', async () => {
    const result = await call(
      functions.palaestraLinkPlayerAccount,
      { playerId: 'p1', email: 'bob@example.com' },
      APP_ADMIN
    );
    expect(result.data.player.uid).toBe('u-bob');
    expect(result.data.hasApp).toBe(false);
    expect(result.message).toMatch(/don't have The Palaestra/);
    // Linking never grants the app: only an invite does.
    expect(mockUsers.get('u-bob').claims).toEqual({ apps: ['symposium'] });
  });

  test('refuses an account already linked to another player, naming them', async () => {
    await call(functions.palaestraLinkPlayerAccount, { playerId: 'p1', uid: 'u-ann' }, APP_ADMIN);
    await refused(
      call(functions.palaestraLinkPlayerAccount, { playerId: 'p2', uid: 'u-ann' }, APP_ADMIN),
      'failed-precondition',
      'That account is already linked to Pat. An account links to one player.'
    );
    expect((await get('palaestra_players', 'p2')).uid).toBeNull();
  });

  test('refuses a player already linked to another account, until it is unlinked', async () => {
    await call(functions.palaestraLinkPlayerAccount, { playerId: 'p1', uid: 'u-ann' }, APP_ADMIN);
    await refused(
      call(functions.palaestraLinkPlayerAccount, { playerId: 'p1', uid: 'u-bob' }, APP_ADMIN),
      'failed-precondition'
    );
  });

  test('linking the same account again changes nothing', async () => {
    await call(functions.palaestraLinkPlayerAccount, { playerId: 'p1', uid: 'u-ann' }, APP_ADMIN);
    const again = await call(
      functions.palaestraLinkPlayerAccount,
      { playerId: 'p1', uid: 'u-ann' },
      APP_ADMIN
    );
    expect(again.message).toMatch(/already linked/);
    expect(await audits()).toHaveLength(1);
  });

  test('unlinks with uid null, and the leagues drop it', async () => {
    await call(functions.palaestraLinkPlayerAccount, { playerId: 'p1', uid: 'u-ann' }, APP_ADMIN);
    const result = await call(
      functions.palaestraLinkPlayerAccount,
      { playerId: 'p1', uid: null },
      APP_ADMIN
    );
    expect(result.message).toBe('Unlinked Pat.');
    expect((await get('palaestra_players', 'p1')).uid).toBeNull();
    expect((await get('palaestra_leagues', 'tue')).memberUids).toEqual(['x']);
    expect((await get('palaestra_leagues', 'thu')).memberUids).toEqual([]);
    // Once unlinked, the account is free for another player.
    await call(functions.palaestraLinkPlayerAccount, { playerId: 'p2', uid: 'u-ann' }, APP_ADMIN);
    expect((await get('palaestra_players', 'p2')).uid).toBe('u-ann');
  });

  test('refuses an account that does not exist, and naming none', async () => {
    await refused(
      call(functions.palaestraLinkPlayerAccount, { playerId: 'p1', uid: 'ghost' }, APP_ADMIN),
      'not-found'
    );
    await refused(
      call(
        functions.palaestraLinkPlayerAccount,
        { playerId: 'p1', email: 'nobody@example.com' },
        APP_ADMIN
      ),
      'not-found'
    );
    await refused(
      call(functions.palaestraLinkPlayerAccount, { playerId: 'p1' }, APP_ADMIN),
      'invalid-argument'
    );
  });

  test('a league admin links a player in their league, and each change is logged', async () => {
    await call(
      functions.palaestraLinkPlayerAccount,
      { playerId: 'p1', uid: 'u-ann' },
      LEAGUE_ADMIN
    );
    await call(functions.palaestraLinkPlayerAccount, { playerId: 'p1', uid: null }, LEAGUE_ADMIN);
    const entries = (await audits()).sort((a, b) => a.action.localeCompare(b.action));
    expect(entries.map((e) => [e.actor, e.action])).toEqual([
      ['lea', 'player.link'],
      ['lea', 'player.unlink'],
    ]);
    expect(entries[0].after).toEqual({ uid: 'u-ann' });
    expect(entries[0].before).toEqual({ uid: null });
  });
});

describe('palaestraInvitePlayer', () => {
  beforeEach(() =>
    seed([
      ['palaestra_players', 'p1', player({ leagueIds: ['tue'] })],
      ['palaestra_players', 'p2', player({ name: 'Q', uid: 'u-q' })],
      ['palaestra_leagues', 'tue', { name: 'Tuesday', admins: ['lea'], memberUids: [] }],
    ])
  );

  test('makes a login for a new person with only the palaestra app, emails them, and links the record', async () => {
    const result = await call(
      functions.palaestraInvitePlayer,
      { playerId: 'p1', email: 'new@example.com' },
      APP_ADMIN
    );
    expect(result.data).toMatchObject({ created: true, player: { id: 'p1' } });
    const uid = result.data.uid;
    expect(mockUsers.get(uid)).toEqual({
      email: 'new@example.com',
      claims: { apps: ['palaestra'] },
    });
    expect(mockEmails).toHaveLength(1);
    expect(mockEmails[0].url).toMatch(/accounts:sendOobCode$/);
    expect(mockEmails[0].body).toMatchObject({
      requestType: 'EMAIL_SIGNIN',
      email: 'new@example.com',
      continueUrl: 'https://bcoletech.com/account/action/',
      canHandleCodeInApp: true,
      returnOobLink: false,
    });
    expect((await get('palaestra_players', 'p1')).uid).toBe(uid);
    expect((await get('palaestra_leagues', 'tue')).memberUids).toEqual([uid]);
  });

  test('until sign-in links are allowed, the invitation is a password link', async () => {
    mockNoLinks = true;
    const result = await call(
      functions.palaestraInvitePlayer,
      { playerId: 'p1', email: 'new@example.com' },
      APP_ADMIN
    );
    expect(result.data).toMatchObject({ created: true });
    expect(mockEmails.map((m) => m.body.requestType)).toEqual(['EMAIL_SIGNIN', 'PASSWORD_RESET']);
    expect(mockEmails[1].body).toMatchObject({ email: 'new@example.com', returnOobLink: false });
  });

  test('gives an existing user the palaestra app, keeps their other claims, links them and sends no email', async () => {
    mockUsers.set('u-eve', {
      email: 'eve@example.com',
      claims: { apps: ['symposium', 'muse'], admin: true, roles: { palaestra: 'admin' } },
    });
    const result = await call(
      functions.palaestraInvitePlayer,
      { playerId: 'p1', email: 'eve@example.com' },
      APP_ADMIN
    );
    expect(result.data).toMatchObject({ created: false, uid: 'u-eve' });
    expect(mockUsers.get('u-eve').claims).toEqual({
      apps: ['symposium', 'muse', 'palaestra'],
      admin: true,
      roles: { palaestra: 'admin' },
    });
    expect(mockEmails).toEqual([]);
    expect((await get('palaestra_players', 'p1')).uid).toBe('u-eve');
  });

  test('an existing user who has the app already is linked and their claims left alone', async () => {
    mockUsers.set('u-has', { email: 'has@example.com', claims: { apps: ['palaestra'] } });
    await call(
      functions.palaestraInvitePlayer,
      { playerId: 'p1', email: 'has@example.com' },
      APP_ADMIN
    );
    expect(mockUsers.get('u-has').claims).toEqual({ apps: ['palaestra'] });
  });

  test('an existing user with no claims at all gets just the palaestra app', async () => {
    mockUsers.set('u-blank', { email: 'blank@example.com', claims: undefined });
    await call(
      functions.palaestraInvitePlayer,
      { playerId: 'p1', email: 'blank@example.com' },
      APP_ADMIN
    );
    expect(mockUsers.get('u-blank').claims).toEqual({ apps: ['palaestra'] });
  });

  test('refuses an account already linked to another player, and grants nothing', async () => {
    mockUsers.set('u-q', { email: 'q@example.com', claims: { apps: ['symposium'] } });
    await refused(
      call(functions.palaestraInvitePlayer, { playerId: 'p1', email: 'q@example.com' }, APP_ADMIN),
      'failed-precondition'
    );
    expect((await get('palaestra_players', 'p1')).uid).toBeNull();
  });

  test('refuses a record that already has an account', async () => {
    await refused(
      call(functions.palaestraInvitePlayer, { playerId: 'p2', email: 'x@example.com' }, APP_ADMIN),
      'failed-precondition'
    );
    expect(mockUsers.size).toBe(0);
  });

  test('refuses an email that isn’t one, and a player that isn’t there', async () => {
    for (const email of ['', 'nope', 'a@b', 7]) {
      await refused(
        call(functions.palaestraInvitePlayer, { playerId: 'p1', email }, APP_ADMIN),
        'invalid-argument'
      );
    }
    await refused(
      call(functions.palaestraInvitePlayer, { playerId: 'ghost', email: 'a@b.co' }, APP_ADMIN),
      'not-found'
    );
  });

  test('takes the new login back if the email can’t be sent, leaving the record unlinked', async () => {
    mockEmailFails = true;
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await refused(
      call(
        functions.palaestraInvitePlayer,
        { playerId: 'p1', email: 'new@example.com' },
        APP_ADMIN
      ),
      'internal'
    );
    expect(mockUsers.size).toBe(0);
    expect((await get('palaestra_players', 'p1')).uid).toBeNull();
    expect(await audits()).toEqual([]);
    console.error.mockRestore();
  });

  test('a league admin invites a player in their league', async () => {
    const result = await call(
      functions.palaestraInvitePlayer,
      { playerId: 'p1', email: 'new@example.com' },
      LEAGUE_ADMIN
    );
    expect(result.success).toBe(true);
  });

  test('logs the invite without storing the email', async () => {
    await call(
      functions.palaestraInvitePlayer,
      { playerId: 'p1', email: 'new@example.com' },
      APP_ADMIN
    );
    const entries = await audits();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actor: 'boss',
      action: 'player.invite',
      target: { type: 'player', id: 'p1' },
    });
    expect(entries[0].after).toMatchObject({ existingAccount: false });
    expect(JSON.stringify(entries)).not.toMatch(/new@example\.com/);
  });
});

describe('palaestraMergePlayers', () => {
  const ts = (n) => new Date(Date.UTC(2026, 10, n));

  // Keeper k and duplicate d are both in league tue; d alone is in thu. Their
  // opponents are x (tue and thu) and y (tue). k has played x; d has played x
  // and y, and both in thu.
  beforeEach(() =>
    seed([
      [
        'palaestra_players',
        'k',
        player({
          name: 'Kay',
          seedRating: 450,
          fitRating: 470,
          games: 20,
          gamesWon: 11,
          leagueIds: ['tue'],
          stats: { matches: 4, matchesWon: 2, breakAndRuns: 1, breakIns: 2, moneyScratches: 0 },
        }),
      ],
      [
        'palaestra_players',
        'd',
        player({
          name: 'Kaye',
          seedRating: 350,
          games: 15,
          gamesWon: 6,
          leagueIds: ['tue', 'thu'],
          stats: { matches: 3, matchesWon: 1, breakAndRuns: 0, breakIns: 1, moneyScratches: 2 },
        }),
      ],
      ['palaestra_players', 'x', player({ name: 'Xan', leagueIds: ['tue', 'thu'] })],
      ['palaestra_players', 'y', player({ name: 'Yo', leagueIds: ['tue'] })],
      [
        'palaestra_leagues',
        'tue',
        {
          name: 'Tuesday',
          admins: ['lea'],
          playerIds: ['k', 'd', 'x', 'y'],
          memberUids: [],
        },
      ],
      [
        'palaestra_leagues',
        'thu',
        { name: 'Thursday', admins: ['lea'], playerIds: ['d', 'x'], memberUids: [] },
      ],
      [
        'palaestra_leagues/tue/pairings',
        'k_x',
        { a: 'k', b: 'x', played: 1, lastMatchId: 'm1', lastPlayedAt: ts(1), overdue: false },
      ],
      [
        'palaestra_leagues/tue/pairings',
        'd_x',
        { a: 'd', b: 'x', played: 2, lastMatchId: 'm2', lastPlayedAt: ts(5), overdue: true },
      ],
      [
        'palaestra_leagues/tue/pairings',
        'd_y',
        { a: 'd', b: 'y', played: 1, lastMatchId: 'm3', lastPlayedAt: ts(3), overdue: false },
      ],
      [
        'palaestra_leagues/tue/pairings',
        'd_k',
        { a: 'd', b: 'k', played: 0, lastMatchId: null, lastPlayedAt: null, overdue: false },
      ],
      [
        'palaestra_leagues/thu/pairings',
        'd_x',
        { a: 'd', b: 'x', played: 1, lastMatchId: 'm4', lastPlayedAt: ts(7), overdue: false },
      ],
      [
        'palaestra_leagues/tue/standings',
        'k',
        { name: 'Kay', tier: 5, displayRating: 460, points: 4, mw: 2, ml: 1, gw: 11, gl: 8 },
      ],
      [
        'palaestra_leagues/tue/standings',
        'd',
        { name: 'Kaye', tier: 3, displayRating: 360, points: 2, mw: 1, ml: 2, gw: 6, gl: 9 },
      ],
      [
        'palaestra_leagues/thu/standings',
        'd',
        { name: 'Kaye', tier: 3, displayRating: 360, points: 3, mw: 1, ml: 0, gw: 5, gl: 2 },
      ],
      [
        'palaestra_matches',
        'm1',
        {
          leagueId: 'tue',
          playerIds: ['k', 'x'],
          race: { k: 5, x: 5 },
          score: { k: 5, x: 3 },
          winnerId: 'k',
          status: 'final',
        },
      ],
      [
        'palaestra_matches',
        'm2',
        {
          leagueId: 'tue',
          playerIds: ['d', 'x'],
          race: { d: 4, x: 6, ratings: { d: 360, x: 520 } },
          score: { d: 4, x: 6 },
          winnerId: 'x',
          lag: { method: 'coin', winnerId: 'd', choice: 'break' },
          games: [{ winnerId: 'd', breakerId: 'd', flags: ['br'] }],
          forfeit: null,
          status: 'final',
          recordedBy: 'u-d',
        },
      ],
      [
        'palaestra_matches',
        'm3',
        { leagueId: 'tue', playerIds: ['y', 'd'], score: { y: 2, d: 5 }, winnerId: 'd' },
      ],
      [
        'palaestra_tournaments',
        't1',
        {
          leagueId: 'tue',
          entrantIds: ['d', 'x', 'y'],
          excludedIds: [],
          bracket: { nodes: [{ id: 'n1', slotA: 'd', slotB: 'x' }] },
        },
      ],
      ['palaestra_players/d/history', 'm2', { ratingBefore: 350, ratingAfter: 355 }],
      ['palaestra_players/d/history', 'm3', { ratingBefore: 355, ratingAfter: 362 }],
      ['palaestra_players/k/history', 'm1', { ratingBefore: 450, ratingAfter: 458 }],
    ])
  );

  const merge = (auth = APP_ADMIN, data = { keeperId: 'k', duplicateId: 'd' }) =>
    call(functions.palaestraMergePlayers, data, auth);

  test('deletes the duplicate and gives the keeper their totals, leagues and history', async () => {
    const result = await merge();
    expect(result.message).toBe('Merged Kaye into Kay.');
    expect((await db.collection('palaestra_players').doc('d').get()).exists).toBe(false);
    const k = await get('palaestra_players', 'k');
    expect(k).toMatchObject({
      name: 'Kay',
      seedRating: 450,
      games: 35,
      gamesWon: 17,
      stats: { matches: 7, matchesWon: 3, breakAndRuns: 1, breakIns: 3, moneyScratches: 2 },
      provisional: false,
    });
    expect(k.leagueIds.sort()).toEqual(['thu', 'tue']);
    // 35 games is established: the shown rating is the fit (§4.2).
    expect(k.displayRating).toBe(470);
    const history = await db.collection('palaestra_players/k/history').get();
    expect(history.docs.map((d) => d.id).sort()).toEqual(['m1', 'm2', 'm3']);
    expect((await db.collection('palaestra_players/d/history').get()).size).toBe(0);
  });

  test('moves every place the duplicate is named in a match, in lists, maps and fields', async () => {
    await merge();
    expect(await get('palaestra_matches', 'm2')).toMatchObject({
      playerIds: ['k', 'x'],
      race: { k: 4, x: 6, ratings: { k: 360, x: 520 } },
      score: { k: 4, x: 6 },
      lag: { method: 'coin', winnerId: 'k', choice: 'break' },
      games: [{ winnerId: 'k', breakerId: 'k', flags: ['br'] }],
      forfeit: null,
      winnerId: 'x',
      recordedBy: 'u-d', // a user, not a player: left as it was
    });
    expect(await get('palaestra_matches', 'm3')).toMatchObject({
      playerIds: ['y', 'k'],
      score: { y: 2, k: 5 },
      winnerId: 'k',
    });
    expect((await get('palaestra_matches', 'm1')).playerIds).toEqual(['k', 'x']);
    expect(await get('palaestra_tournaments', 't1')).toMatchObject({
      entrantIds: ['k', 'x', 'y'],
      bracket: { nodes: [{ id: 'n1', slotA: 'k', slotB: 'x' }] },
    });
  });

  test('moves the duplicate’s pairings, adding up those the keeper has too', async () => {
    await merge();
    const tue = await db.collection('palaestra_leagues/tue/pairings').get();
    const pairs = Object.fromEntries(tue.docs.map((d) => [d.id, d.data()]));
    // k_x: k's one game and d's two, the later result kept; d_y becomes k_y; d_k is gone.
    expect(Object.keys(pairs).sort()).toEqual(['k_x', 'k_y']);
    expect(pairs.k_x).toMatchObject({
      a: 'k',
      b: 'x',
      played: 3,
      lastMatchId: 'm2',
    });
    expect(pairs.k_y).toMatchObject({ a: 'k', b: 'y', played: 1, lastMatchId: 'm3' });
    // In Thursday, where the keeper wasn't, the pairing is just renamed.
    const thu = await db.collection('palaestra_leagues/thu/pairings').get();
    expect(thu.docs.map((d) => [d.id, d.data().a, d.data().b, d.data().played])).toEqual([
      ['k_x', 'k', 'x', 1],
    ]);
  });

  test('moves the league memberships, once each, and the standings with them', async () => {
    await merge();
    expect((await get('palaestra_leagues', 'tue')).playerIds.sort()).toEqual(['k', 'x', 'y']);
    expect((await get('palaestra_leagues', 'thu')).playerIds.sort()).toEqual(['k', 'x']);
    const tueStand = (await db.doc('palaestra_leagues/tue/standings/k').get()).data();
    expect(tueStand).toMatchObject({
      name: 'Kay',
      points: 6,
      mw: 3,
      ml: 3,
      gw: 17,
      gl: 17,
      tier: 5, // displayRating 470, the keeper's fit (35 games: established)
      displayRating: 470,
    });
    expect((await db.doc('palaestra_leagues/tue/standings/d').get()).exists).toBe(false);
    const thuStand = (await db.doc('palaestra_leagues/thu/standings/k').get()).data();
    expect(thuStand).toMatchObject({ name: 'Kay', points: 3, mw: 1, gw: 5 });
    expect((await db.doc('palaestra_leagues/thu/standings/d').get()).exists).toBe(false);
  });

  test('the keeper takes the duplicate’s account when they have none, and the leagues’ members follow', async () => {
    mockUsers.set('u-d', { email: 'd@example.com', claims: { apps: ['palaestra'] } });
    await db.collection('palaestra_players').doc('d').update({ uid: 'u-d' });
    await db
      .collection('palaestra_leagues')
      .doc('tue')
      .update({ memberUids: ['u-d'] });
    await db
      .collection('palaestra_leagues')
      .doc('thu')
      .update({ memberUids: ['u-d'] });
    await merge();
    expect((await get('palaestra_players', 'k')).uid).toBe('u-d');
    expect((await get('palaestra_leagues', 'tue')).memberUids).toEqual(['u-d']);
    expect((await get('palaestra_leagues', 'thu')).memberUids).toEqual(['u-d']);
  });

  test('the keeper keeps their own account, and the duplicate’s uid leaves the members', async () => {
    await db.collection('palaestra_players').doc('k').update({ uid: 'u-k' });
    await db.collection('palaestra_players').doc('d').update({ uid: null });
    await db
      .collection('palaestra_leagues')
      .doc('tue')
      .update({ memberUids: ['u-k'] });
    await merge();
    expect((await get('palaestra_players', 'k')).uid).toBe('u-k');
    // The keeper's account is now a member of Thursday too.
    expect((await get('palaestra_leagues', 'thu')).memberUids).toEqual(['u-k']);
    expect((await get('palaestra_leagues', 'tue')).memberUids).toEqual(['u-k']);
  });

  test('refuses when both are linked to accounts', async () => {
    await db.collection('palaestra_players').doc('k').update({ uid: 'u-k' });
    await db.collection('palaestra_players').doc('d').update({ uid: 'u-d' });
    await refused(merge(), 'failed-precondition');
    expect((await db.collection('palaestra_players').doc('d').get()).exists).toBe(true);
  });

  test('refuses when they have played each other, and changes nothing', async () => {
    await db
      .collection('palaestra_matches')
      .doc('m9')
      .set({ leagueId: 'tue', playerIds: ['k', 'd'], score: { k: 5, d: 1 }, winnerId: 'k' });
    await refused(
      merge(),
      'failed-precondition',
      'They have played each other. Void those matches first, then merge.'
    );
    expect((await db.collection('palaestra_players').doc('d').get()).exists).toBe(true);
    expect((await get('palaestra_matches', 'm2')).playerIds).toEqual(['d', 'x']);
    expect(await audits()).toEqual([]);
  });

  test('refuses when both are entered in the same tournament', async () => {
    await db
      .collection('palaestra_tournaments')
      .doc('t1')
      .update({ entrantIds: ['k', 'd', 'x'] });
    await refused(merge(), 'failed-precondition');
  });

  test('refuses merging a player into themselves, and one that is not there', async () => {
    await refused(merge(APP_ADMIN, { keeperId: 'k', duplicateId: 'k' }), 'invalid-argument');
    await refused(merge(APP_ADMIN, { keeperId: 'k', duplicateId: 'ghost' }), 'not-found');
    await refused(merge(APP_ADMIN, { keeperId: 'k' }), 'invalid-argument');
  });

  test('a league admin may merge two players whose leagues they all run, and not otherwise', async () => {
    await db
      .collection('palaestra_leagues')
      .doc('thu')
      .update({ admins: ['eve'] });
    await refused(merge(LEAGUE_ADMIN), 'permission-denied'); // Thursday isn't theirs
    await db
      .collection('palaestra_leagues')
      .doc('thu')
      .update({ admins: ['lea'] });
    await merge(LEAGUE_ADMIN);
    expect((await db.collection('palaestra_players').doc('d').get()).exists).toBe(false);
  });

  test('leaves one audit entry, for the keeper, saying what moved', async () => {
    await merge();
    const entries = await audits();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actor: 'boss',
      action: 'player.merge',
      target: { type: 'player', id: 'k' },
      leagueId: null,
    });
    expect(entries[0].before.duplicate).toMatchObject({ id: 'd', name: 'Kaye' });
    expect(entries[0].after.moved).toEqual({ matches: 2, tournaments: 1, history: 2 });
  });

  test('merges two players who are in no league', async () => {
    await seed([
      ['palaestra_players', 'a', player({ name: 'A', games: 2 })],
      ['palaestra_players', 'b', player({ name: 'B', games: 3 })],
    ]);
    // No league to run: a league admin may not.
    await refused(merge(LEAGUE_ADMIN, { keeperId: 'a', duplicateId: 'b' }), 'permission-denied');
    await merge(APP_ADMIN, { keeperId: 'a', duplicateId: 'b' });
    expect((await get('palaestra_players', 'a')).games).toBe(5);
    expect((await db.collection('palaestra_players').doc('b').get()).exists).toBe(false);
  });
});

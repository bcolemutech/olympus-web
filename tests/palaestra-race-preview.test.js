'use strict';

/**
 * The Palaestra's race preview (planning/the-palaestra-design.md §5, §11;
 * P-204 / #961): `palaestraPreviewRace` through functions/index.js against the
 * Firestore emulator. Any `palaestra` user previews two players' race from
 * their shown ratings, under a league's settings (one they may read) or the
 * defaults, with a round bonus; the answer matches race.js's plan, in the shape
 * a match keeps it, and nothing is written.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-race-preview --verbose"
 */

const PROJECT = 'demo-palaestra-race';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const path = require('path');
const functions = require('../functions/index');
const config = require('../functions/palaestra/config');
const races = require('../functions/palaestra/race');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);

const db = getFirestore();
const preview = (data, auth) => functionsTest.wrap(functions.palaestraPreviewRace)({ data, auth });
const refused = (promise, code, message) =>
  expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });

const APP_ADMIN = { uid: 'boss', token: { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true } };
const MEMBER = { uid: 'u-ann', token: { apps: ['palaestra'] } }; // Ann, in 'tue'
const LEAGUE_ADMIN = { uid: 'lea', token: { apps: ['palaestra'] } }; // runs 'tue'
const OUTSIDER = { uid: 'pat', token: { apps: ['palaestra'] } };
const NO_APP = { uid: 'nia', token: { apps: ['muse'] } };

const COLLECTIONS = ['palaestra_players', 'palaestra_leagues', 'palaestra_audit'];

const player = (name, displayRating, over = {}) => ({
  name,
  nickname: null,
  uid: null,
  seedRating: 400,
  fitRating: displayRating,
  displayRating,
  provisional: true,
  games: 0,
  leagueIds: [],
  ...over,
});

beforeEach(async () => {
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
  const docs = [
    ['palaestra_players', 'ann', player('Ann Lee', 500, { uid: 'u-ann', leagueIds: ['tue'] })],
    ['palaestra_players', 'bob', player('Bob Marsh', 600, { leagueIds: ['tue'] })],
    ['palaestra_players', 'cy', player('Cy Young', 650)],
    ['palaestra_players', 'dee', player('Dee Wu', 300)],
    ['palaestra_players', 'eli', player('Eli Fox', 412.37, { games: 12 })],
    ['palaestra_players', 'odd', { name: 'No Rating' }],
    [
      'palaestra_leagues',
      'tue',
      {
        name: 'Tuesday',
        status: 'active',
        admins: ['lea'],
        playerIds: ['ann', 'bob'],
        memberUids: ['u-ann'],
        settings: { ...config.DEFAULT_LEAGUE_SETTINGS, raceBase: 5 },
      },
    ],
    [
      'palaestra_leagues',
      'old',
      { name: 'Old', status: 'archived', admins: [], playerIds: [], memberUids: [] },
    ],
  ];
  for (const [collection, id, data] of docs) await db.collection(collection).doc(id).set(data);
});

afterAll(() => functionsTest.cleanup());

describe('palaestraPreviewRace', () => {
  test('a preview for two players matches the plan (600 vs 500 plays 5:3, 42.9%)', async () => {
    const plan = races.race(500, 600);
    const result = await preview({ playerA: 'ann', playerB: 'bob' }, OUTSIDER);
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      race: {
        ann: 3,
        bob: 5,
        base: 4,
        roundBonus: 0,
        ratings: { ann: 500, bob: 600 },
        p: plan.p,
        oddsWeaker: plan.oddsWeaker,
      },
      label: '5:3',
      strongId: 'bob',
      weakerId: 'ann',
      warning: false,
      players: [
        { id: 'ann', name: 'Ann Lee', displayRating: 500, target: 3 },
        { id: 'bob', name: 'Bob Marsh', displayRating: 600, target: 5 },
      ],
    });
    expect(result.message).toBe("Bob Marsh 5 : 3 Ann Lee; Ann Lee's chance 42.9%.");
  });

  test('uses the shown rating, fractions and all', async () => {
    const result = await preview({ playerA: 'eli', playerB: 'bob' }, OUTSIDER);
    const plan = races.race(412.37, 600);
    expect(result.data.race.ratings).toEqual({ eli: 412.37, bob: 600 });
    expect(result.data.race.eli).toBe(plan.targets[0]);
    expect(result.data.race.oddsWeaker).toBe(plan.oddsWeaker);
  });

  test('a long-odds race comes with its warning (650 vs 300 plays 6:2, 10.5%)', async () => {
    const result = await preview({ playerA: 'cy', playerB: 'dee' }, OUTSIDER);
    expect(result.data.label).toBe('6:2');
    expect(result.data.race).toMatchObject({ cy: 6, dee: 2, base: 4 });
    expect(result.data.warning).toBe(true);
    expect(result.message).toMatch(/Dee Wu's chance 10\.5%\. That is under 35%/);
  });

  test('a round bonus lengthens the race', async () => {
    const result = await preview({ playerA: 'ann', playerB: 'bob', roundBonus: 2 }, OUTSIDER);
    const plan = races.race(500, 600, { roundBonus: 2 });
    expect(result.data.race).toMatchObject({
      ann: plan.targets[0],
      bob: plan.targets[1],
      base: 4,
      roundBonus: 2,
    });
    expect(plan.targets[1]).toBeGreaterThan(5);
  });

  test('under a league’s settings, for its members, its admins and app admins', async () => {
    const plan = races.race(500, 600, { settings: { raceBase: 5 } });
    for (const who of [MEMBER, LEAGUE_ADMIN, APP_ADMIN]) {
      const result = await preview({ playerA: 'ann', playerB: 'bob', leagueId: 'tue' }, who);
      expect(result.data.race.base).toBe(5); // the league's race
      expect(result.data.race).toMatchObject({ ann: plan.targets[0], bob: plan.targets[1] });
    }
    // A league with no settings stored plays the defaults.
    const old = await preview({ playerA: 'ann', playerB: 'bob', leagueId: 'old' }, APP_ADMIN);
    expect(old.data.label).toBe('5:3');
  });

  test('a league the caller can’t read is as good as missing', async () => {
    await refused(
      preview({ playerA: 'ann', playerB: 'bob', leagueId: 'tue' }, OUTSIDER),
      'not-found',
      'No such league.'
    );
    await refused(
      preview({ playerA: 'ann', playerB: 'bob', leagueId: 'nope' }, APP_ADMIN),
      'not-found'
    );
  });

  test('equal ratings play even', async () => {
    await db.collection('palaestra_players').doc('cy').update({ displayRating: 600 });
    const result = await preview({ playerA: 'cy', playerB: 'bob' }, OUTSIDER);
    expect(result.data).toMatchObject({ label: '4:4', strongId: null, weakerId: null });
    expect(result.message).toBe('Cy Young and Bob Marsh play 4:4, even odds.');
  });

  test('refuses a signed-out caller and one without the app', async () => {
    await refused(preview({ playerA: 'ann', playerB: 'bob' }, undefined), 'unauthenticated');
    await refused(preview({ playerA: 'ann', playerB: 'bob' }, NO_APP), 'permission-denied');
  });

  test('refuses bad players and bad bonuses', async () => {
    await refused(preview({ playerB: 'bob' }, OUTSIDER), 'invalid-argument');
    await refused(preview({ playerA: 'ann', playerB: 'ann' }, OUTSIDER), 'invalid-argument');
    await refused(preview({ playerA: 'ann', playerB: 'a/b' }, OUTSIDER), 'invalid-argument');
    await refused(preview({ playerA: 'ann', playerB: 'zed' }, OUTSIDER), 'not-found');
    await refused(preview({ playerA: 'ann', playerB: 'odd' }, OUTSIDER), 'failed-precondition');
    for (const roundBonus of [-1, 1.5, 6, '1']) {
      await refused(
        preview({ playerA: 'ann', playerB: 'bob', roundBonus }, OUTSIDER),
        'invalid-argument'
      );
    }
    await refused(
      preview({ playerA: 'ann', playerB: 'bob', leagueId: 'a/b' }, OUTSIDER),
      'invalid-argument'
    );
  });

  test('writes nothing', async () => {
    const before = (await db.collection('palaestra_players').doc('ann').get()).updateTime;
    await preview({ playerA: 'ann', playerB: 'bob', leagueId: 'tue' }, APP_ADMIN);
    expect((await db.collection('palaestra_audit').get()).size).toBe(0);
    const after = (await db.collection('palaestra_players').doc('ann').get()).updateTime;
    expect(after.isEqual(before)).toBe(true);
  });
});

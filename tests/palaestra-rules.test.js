'use strict';

/**
 * The Palaestra's collections under the Firestore rules (planning/the-
 * palaestra-design.md D1, §9, §10; P-102 / #957): every read allowed and
 * refused by claim, role and membership, and every client write refused.
 *
 *   - players (and their history): any user with the palaestra claim
 *   - a league, its standings and pairings, its matches and its tournaments:
 *     its members (memberUids), its admins (admins) and app admins
 *   - the audit log: app admins, and a league's admins for its own entries
 *   - a user without the claim reads nothing, whatever their role or lists
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-rules --verbose"
 */

const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { readFileSync } = require('fs');
const { resolve } = require('path');
const {
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
} = require('firebase/firestore');

const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'demo-olympus-rules-test';

let testEnv;

const PLAYER = { apps: ['palaestra'] };
const APP_ADMIN = { apps: ['palaestra'], roles: { palaestra: 'admin' }, passkey: true };

// The people in the fixtures: ann is in the Tuesday league and runs it, bea is
// in it, cat is in the Thursday league only, and dan runs the Thursday one
// without playing in it.
const db = (uid, claims = PLAYER) => testEnv.authenticatedContext(uid, claims).firestore();

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(resolve(__dirname, '../firestore.rules'), 'utf8'),
      host,
      port: Number(port),
    },
  });
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.firestore();
    await setDoc(doc(s, 'palaestra_players', 'p_ann'), { name: 'Ann', displayRating: 450 });
    await setDoc(doc(s, 'palaestra_players', 'p_ann', 'history', 'm1'), { ratingAfter: 452 });
    await setDoc(doc(s, 'palaestra_leagues', 'tue'), {
      name: 'Tuesday',
      status: 'active',
      admins: ['ann'],
      memberUids: ['ann', 'bea'],
    });
    await setDoc(doc(s, 'palaestra_leagues', 'thu'), {
      name: 'Thursday',
      status: 'active',
      admins: ['dan'],
      memberUids: ['cat'],
    });
    for (const league of ['tue', 'thu']) {
      await setDoc(doc(s, 'palaestra_leagues', league, 'standings', 'p_ann'), { points: 2 });
      await setDoc(doc(s, 'palaestra_leagues', league, 'pairings', 'p_ann_p_bea'), { played: 1 });
      await setDoc(doc(s, 'palaestra_matches', `m_${league}`), {
        leagueId: league,
        status: 'final',
        startedAt: 1,
        playerIds: ['p_ann', 'p_bea'],
      });
      await setDoc(doc(s, 'palaestra_tournaments', `t_${league}`), {
        leagueId: league,
        status: 'live',
      });
      await setDoc(doc(s, 'palaestra_audit', `a_${league}`), {
        leagueId: league,
        action: 'edit_match',
      });
    }
    await setDoc(doc(s, 'palaestra_audit', 'a_none'), { leagueId: null, action: 'merge_players' });
    await setDoc(doc(s, 'palaestra_meta', 'ratings'), { requested: 1, done: 1, pending: [] });
  });
});

// Every document the tests read, by who may.
const league = (id) => ['palaestra_leagues', id];
const standing = (id) => ['palaestra_leagues', id, 'standings', 'p_ann'];
const pairing = (id) => ['palaestra_leagues', id, 'pairings', 'p_ann_p_bea'];
const match = (id) => ['palaestra_matches', `m_${id}`];
const tournament = (id) => ['palaestra_tournaments', `t_${id}`];
const audit = (id) => ['palaestra_audit', `a_${id}`];
const LEAGUE_PARTS = { league, standing, pairing, match, tournament };

const read = (database, path) => getDoc(doc(database, ...path));

describe('players', () => {
  test('any user with the palaestra claim reads them, and their history', async () => {
    await assertSucceeds(read(db('zed'), ['palaestra_players', 'p_ann']));
    await assertSucceeds(read(db('zed'), ['palaestra_players', 'p_ann', 'history', 'm1']));
    await assertSucceeds(getDocs(collection(db('zed'), 'palaestra_players')));
  });

  test('a user without the claim, a signed-out one, and another app’s user read nothing', async () => {
    for (const claims of [
      {},
      { apps: ['muse'] },
      { admin: true },
      { roles: { palaestra: 'admin' } },
    ]) {
      await assertFails(read(db('zed', claims), ['palaestra_players', 'p_ann']));
      await assertFails(read(db('zed', claims), ['palaestra_players', 'p_ann', 'history', 'm1']));
      await assertFails(getDocs(collection(db('zed', claims), 'palaestra_players')));
    }
    const out = testEnv.unauthenticatedContext().firestore();
    await assertFails(read(out, ['palaestra_players', 'p_ann']));
  });
});

describe('a league and what hangs from it', () => {
  test.each(Object.keys(LEAGUE_PARTS))('its %s is read by its members', async (part) => {
    await assertSucceeds(read(db('bea'), LEAGUE_PARTS[part]('tue')));
    await assertSucceeds(read(db('cat'), LEAGUE_PARTS[part]('thu')));
  });

  test.each(Object.keys(LEAGUE_PARTS))(
    'its %s is read by its admins, in it or not',
    async (part) => {
      await assertSucceeds(read(db('ann'), LEAGUE_PARTS[part]('tue')));
      await assertSucceeds(read(db('dan'), LEAGUE_PARTS[part]('thu')));
    }
  );

  test.each(Object.keys(LEAGUE_PARTS))('its %s is read by an app admin', async (part) => {
    await assertSucceeds(read(db('boss', APP_ADMIN), LEAGUE_PARTS[part]('tue')));
    await assertSucceeds(read(db('boss', APP_ADMIN), LEAGUE_PARTS[part]('thu')));
  });

  test.each(Object.keys(LEAGUE_PARTS))(
    'its %s is read by an app admin with a code, and not with only a password (S-406)',
    async (part) => {
      const { passkey: _, ...role } = APP_ADMIN;
      const second = { ...role, firebase: { sign_in_second_factor: 'totp' } };
      await assertSucceeds(read(db('boss', second), LEAGUE_PARTS[part]('tue')));
      await assertFails(read(db('boss', role), LEAGUE_PARTS[part]('tue')));
      // What they have without the role stays.
      await assertSucceeds(read(db('ann', role), LEAGUE_PARTS[part]('tue')));
      await assertSucceeds(read(db('bea', role), LEAGUE_PARTS[part]('tue')));
    }
  );

  test.each(Object.keys(LEAGUE_PARTS))(
    'its %s is refused to a player of another league and to one in none',
    async (part) => {
      await assertFails(read(db('cat'), LEAGUE_PARTS[part]('tue')));
      await assertFails(read(db('dan'), LEAGUE_PARTS[part]('tue')));
      await assertFails(read(db('bea'), LEAGUE_PARTS[part]('thu')));
      await assertFails(read(db('zed'), LEAGUE_PARTS[part]('tue')));
    }
  );

  test.each(Object.keys(LEAGUE_PARTS))(
    'its %s is refused to a member or admin without the palaestra claim, and a role alone',
    async (part) => {
      await assertFails(read(db('bea', {}), LEAGUE_PARTS[part]('tue')));
      await assertFails(read(db('ann', { apps: ['muse'] }), LEAGUE_PARTS[part]('tue')));
      await assertFails(
        read(db('boss', { roles: { palaestra: 'admin' } }), LEAGUE_PARTS[part]('tue'))
      );
      await assertFails(read(db('boss', { admin: true }), LEAGUE_PARTS[part]('tue')));
      await assertFails(
        read(testEnv.unauthenticatedContext().firestore(), LEAGUE_PARTS[part]('tue'))
      );
    }
  );

  test('a player’s own leagues are listed by memberUids and by admins', async () => {
    const leagues = collection(db('bea'), 'palaestra_leagues');
    const mine = await assertSucceeds(
      getDocs(query(leagues, where('memberUids', 'array-contains', 'bea')))
    );
    expect(mine.docs.map((d) => d.id)).toEqual(['tue']);

    const ran = await assertSucceeds(
      getDocs(
        query(collection(db('dan'), 'palaestra_leagues'), where('admins', 'array-contains', 'dan'))
      )
    );
    expect(ran.docs.map((d) => d.id)).toEqual(['thu']);
  });

  test('listing leagues is refused where it could return another’s', async () => {
    await assertFails(getDocs(collection(db('bea'), 'palaestra_leagues')));
    await assertFails(
      getDocs(
        query(
          collection(db('bea'), 'palaestra_leagues'),
          where('memberUids', 'array-contains', 'cat')
        )
      )
    );
  });

  test('an app admin lists every league', async () => {
    const all = await assertSucceeds(
      getDocs(collection(db('boss', APP_ADMIN), 'palaestra_leagues'))
    );
    expect(all.docs.map((d) => d.id).sort()).toEqual(['thu', 'tue']);
  });

  test('a league’s matches and tournaments are listed by its id', async () => {
    for (const name of ['palaestra_matches', 'palaestra_tournaments']) {
      const own = await assertSucceeds(
        getDocs(query(collection(db('bea'), name), where('leagueId', '==', 'tue')))
      );
      expect(own.size).toBe(1);
      await assertFails(
        getDocs(query(collection(db('bea'), name), where('leagueId', '==', 'thu')))
      );
      await assertFails(getDocs(collection(db('bea'), name)));
    }
    // The Matches tab's list: newest first, at most 100 (P-205).
    const newest = (uid, league) =>
      getDocs(
        query(
          collection(db(uid), 'palaestra_matches'),
          where('leagueId', '==', league),
          orderBy('startedAt', 'desc'),
          limit(100)
        )
      );
    expect((await assertSucceeds(newest('bea', 'tue'))).size).toBe(1);
    await assertFails(newest('bea', 'thu'));
    // A profile's matches: one player's in the league, newest first (P-206).
    const theirs = (uid, league) =>
      getDocs(
        query(
          collection(db(uid), 'palaestra_matches'),
          where('leagueId', '==', league),
          where('playerIds', 'array-contains', 'p_ann'),
          orderBy('startedAt', 'desc'),
          limit(200)
        )
      );
    expect((await assertSucceeds(theirs('bea', 'tue'))).size).toBe(1);
    await assertFails(theirs('bea', 'thu'));
    // Their rating's history, since a day, and a pairing by one of its players.
    await assertSucceeds(
      getDocs(
        query(
          collection(db('bea'), 'palaestra_players', 'p_ann', 'history'),
          where('at', '>=', 0),
          orderBy('at')
        )
      )
    );
    await assertSucceeds(
      getDocs(
        query(
          collection(db('bea'), 'palaestra_leagues', 'tue', 'pairings'),
          where('a', '==', 'p_ann')
        )
      )
    );
    await assertSucceeds(getDocs(collection(db('ann'), 'palaestra_leagues', 'tue', 'standings')));
    await assertFails(getDocs(collection(db('cat'), 'palaestra_leagues', 'tue', 'pairings')));
  });
});

describe('the audit log', () => {
  test('is read by an app admin, whichever league the entry is in, or none', async () => {
    for (const id of ['tue', 'thu', 'none']) {
      await assertSucceeds(read(db('boss', APP_ADMIN), audit(id)));
    }
    await assertSucceeds(getDocs(collection(db('boss', APP_ADMIN), 'palaestra_audit')));
  });

  test('is read by a league’s admins for that league’s entries only', async () => {
    await assertSucceeds(read(db('ann'), audit('tue')));
    await assertSucceeds(read(db('dan'), audit('thu')));
    await assertFails(read(db('ann'), audit('thu')));
    await assertFails(read(db('dan'), audit('tue')));
    await assertFails(read(db('ann'), audit('none')));

    await assertSucceeds(
      getDocs(query(collection(db('ann'), 'palaestra_audit'), where('leagueId', '==', 'tue')))
    );
    await assertFails(
      getDocs(query(collection(db('ann'), 'palaestra_audit'), where('leagueId', '==', 'thu')))
    );
    await assertFails(getDocs(collection(db('ann'), 'palaestra_audit')));
  });

  // The Audit screen and tab ask like this (P-403): a league, an action, who, a
  // date range, newest first, a page at a time.
  test('is read as the page asks: filtered, newest first, a page at a time', async () => {
    const log = (user) => collection(user, 'palaestra_audit');
    const asked = (...parts) => query(log(db('ann')), ...parts);
    const mine = [where('leagueId', '==', 'tue'), orderBy('at', 'desc'), limit(51)];
    await assertSucceeds(getDocs(asked(...mine)));
    await assertSucceeds(
      getDocs(
        asked(
          where('leagueId', '==', 'tue'),
          where('action', '==', 'match.result'),
          where('actor', 'in', ['ann', 'mcp:ann']),
          where('at', '>=', new Date(0)),
          where('at', '<', new Date(2e12)),
          orderBy('at', 'desc'),
          limit(51)
        )
      )
    );
    // Another league's, the ones with no league (merges, invites) and a filter
    // that doesn't name the league are refused, whatever else is asked.
    await assertFails(
      getDocs(asked(where('leagueId', '==', 'thu'), orderBy('at', 'desc'), limit(51)))
    );
    await assertFails(
      getDocs(asked(where('leagueId', '==', null), orderBy('at', 'desc'), limit(51)))
    );
    await assertFails(
      getDocs(asked(where('action', '==', 'match.result'), orderBy('at', 'desc'), limit(51)))
    );
    await assertFails(getDocs(query(log(db('bea')), ...mine)));
    // An app admin asks for any of them, or all.
    const boss = db('boss', APP_ADMIN);
    for (const filter of [
      [where('leagueId', '==', 'thu')],
      [where('leagueId', '==', null)],
      [where('action', '==', 'match.result')],
      [],
    ]) {
      await assertSucceeds(getDocs(query(log(boss), ...filter, orderBy('at', 'desc'), limit(51))));
    }
  });

  test('is refused to a plain member, a user in no league, and one without the claim', async () => {
    await assertFails(read(db('bea'), audit('tue')));
    await assertFails(read(db('zed'), audit('tue')));
    await assertFails(read(db('ann', {}), audit('tue')));
    await assertFails(read(db('boss', { roles: { palaestra: 'admin' } }), audit('tue')));
    const { passkey: _, ...weak } = APP_ADMIN;
    await assertFails(read(db('boss', weak), audit('tue')));
    await assertFails(read(testEnv.unauthenticatedContext().firestore(), audit('tue')));
  });
});

describe('the recompute’s lock (P-203)', () => {
  test('palaestra_meta is the server’s alone: no one reads it, an app admin included', async () => {
    for (const [uid, claims] of [
      ['boss', APP_ADMIN],
      ['ann', PLAYER],
      ['boss', { admin: true, apps: ['palaestra'], roles: { palaestra: 'admin' } }],
    ]) {
      await assertFails(read(db(uid, claims), ['palaestra_meta', 'ratings']));
      await assertFails(getDocs(collection(db(uid, claims), 'palaestra_meta')));
      await assertFails(
        setDoc(doc(db(uid, claims), 'palaestra_meta', 'ratings'), { lease: null }, { merge: true })
      );
    }
  });
});

describe('every client write is refused', () => {
  const WHO = {
    'a player': ['bea', PLAYER],
    'a league admin': ['ann', PLAYER],
    'an app admin': ['boss', APP_ADMIN],
    'a platform admin': [
      'boss',
      { admin: true, apps: ['palaestra'], roles: { palaestra: 'admin' } },
    ],
  };
  const DOCS = {
    'a player': ['palaestra_players', 'p_ann'],
    'a new player': ['palaestra_players', 'p_new'],
    'a player’s history entry': ['palaestra_players', 'p_ann', 'history', 'm1'],
    'a league': league('tue'),
    'a new league': league('new'),
    'a standing': standing('tue'),
    'a pairing': pairing('tue'),
    'a match': match('tue'),
    'a new match': ['palaestra_matches', 'm_new'],
    'a tournament': tournament('tue'),
    'an audit entry': audit('tue'),
    'a new audit entry': ['palaestra_audit', 'a_new'],
  };

  describe.each(Object.keys(WHO))('by %s', (who) => {
    const [uid, claims] = WHO[who];

    test.each(Object.keys(DOCS))('%s can’t be set, updated or deleted', async (name) => {
      const ref = doc(db(uid, claims), ...DOCS[name]);
      const body = { leagueId: 'tue', name: 'Mine', admins: [uid], memberUids: [uid] };
      await assertFails(setDoc(ref, body));
      await assertFails(setDoc(ref, { merge: 1 }, { merge: true }));
      await assertFails(updateDoc(ref, { name: 'Changed' }));
      await assertFails(deleteDoc(ref));
    });

    test('nothing can be added to a collection', async () => {
      for (const name of ['palaestra_players', 'palaestra_leagues', 'palaestra_matches']) {
        await assertFails(
          addDoc(collection(db(uid, claims), name), { leagueId: 'tue', name: 'X' })
        );
      }
    });
  });

  test('a league is no one’s to make themselves an admin of', async () => {
    await assertFails(updateDoc(doc(db('bea'), ...league('tue')), { admins: ['ann', 'bea'] }));
    const snap = await assertSucceeds(read(db('ann'), league('tue')));
    expect(snap.data().admins).toEqual(['ann']);
  });
});

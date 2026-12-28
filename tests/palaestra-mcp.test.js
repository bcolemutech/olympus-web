'use strict';

/**
 * The Palaestra connector (planning/the-palaestra-design.md §12; PL4, PL10,
 * PL11; P-207 / #964), driven by a real MCP client through /mcp/palaestra
 * against the Firestore emulator. Who gets in: a user with the app but not
 * its admin role is refused at consent, on refresh, and on a call, and one
 * whose role is taken away is refused on their next call. Then a league of
 * eight made from Claude: players added in one call by name, a match
 * recorded and its standings read back once the ratings are refitted (the
 * trigger, run here as Firestore would run it); a score that doesn't fit the
 * race refused in the callable's own words, with nothing written; names that
 * two players share; edits, voids and the match list; every write
 * audited as the connector's; and an 8-player single elimination set up,
 * started and played to its champion (P-502); and a forfeit, a withdrawal, a
 * correction that moves the bracket, one it refuses, and a cancel (P-503).
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest palaestra-mcp --verbose"
 */

const PROJECT = 'demo-palaestra-mcp';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.MCP_JWT_SECRET = 'test-signing-secret-palaestra-mcp';
delete process.env.FUNCTIONS_EMULATOR;
delete process.env.OLYMPUS_ORIGIN;

require('firebase-functions-test')({ projectId: PROJECT }, null);
require('../functions/index'); // initializes firebase-admin, as deployed
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
  StreamableHTTPClientTransport,
} = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [path.resolve(__dirname, '../functions')] })
);
const { palaestraApp } = require('../functions/mcp/apps/palaestra');
const { createRegistry } = require('../functions/mcp/registry');
const { handleAppRequest } = require('../functions/mcp/app-server');
const { signAccessToken } = require('../functions/mcp/oauth/tokens');
const { createInMemoryStore } = require('../functions/mcp/oauth/store');
const { createInMemoryAuditLog } = require('../functions/mcp/audit');
const { createAuthorizeHandler } = require('../functions/mcp/oauth/authorize');
const { createTokenHandler } = require('../functions/mcp/oauth/token');
const { base64UrlSha256 } = require('../functions/mcp/oauth/pkce');
const { createPlayerService } = require('../functions/palaestra/players');
const { createLeagueService } = require('../functions/palaestra/leagues');
const { createMatchService } = require('../functions/palaestra/matches');
const { createForfeitService } = require('../functions/palaestra/forfeits');
const { createTournamentService } = require('../functions/palaestra/tournaments');
const { createRacePreviewService } = require('../functions/palaestra/preview');
const { createRecomputeService } = require('../functions/palaestra/recompute');

jest.setTimeout(60000);

const CANONICAL = 'https://bcoletech.com';
const AUD = `${CANONICAL}/mcp/palaestra`;
const db = getFirestore();
const COLLECTIONS = [
  'palaestra_players',
  'palaestra_leagues',
  'palaestra_matches',
  'palaestra_tournaments',
  'palaestra_audit',
  'palaestra_meta',
];

// Who is who, as Auth has them now: changed by the tests to take a role away.
const ADMIN_CLAIMS = { apps: ['palaestra'], roles: { palaestra: 'admin' } };
const claims = new Map();
const resetClaims = () => {
  claims.clear();
  claims.set('boss', ADMIN_CLAIMS);
  claims.set('lea', { apps: ['palaestra'] }); // the app, not the role
  claims.set('muse-only', { apps: ['muse'], roles: { palaestra: 'admin' } });
};
resetClaims();

// Auth, faked: what the services ask of it.
const auth = {
  getUser: async (uid) => {
    if (!claims.has(uid)) throw Object.assign(new Error('none'), { code: 'auth/user-not-found' });
    return { uid, customClaims: claims.get(uid) };
  },
  getUserByEmail: async () => {
    throw Object.assign(new Error('none'), { code: 'auth/user-not-found' });
  },
};

const built = {
  players: createPlayerService({ db, auth, sendSetupEmail: async () => {} }),
  leagues: createLeagueService({ db, auth }),
  matches: createMatchService({ db }),
  forfeits: createForfeitService({ db }),
  tournaments: createTournamentService({ db }),
  preview: createRacePreviewService({ db }),
  ratings: createRecomputeService({ db }),
};
const app = palaestraApp({ db, services: () => built });
const registry = createRegistry();
registry.registerApp('palaestra', app);

const oauthStore = createInMemoryStore();
const mcpAudit = createInMemoryAuditLog();
function tokenFor(uid) {
  const grantId = `grant-${uid}`;
  oauthStore._debug.grants.set(grantId, { grantId, uid, appId: 'palaestra', revoked: false });
  return signAccessToken({
    uid,
    audience: AUD,
    scope: 'mcp:palaestra',
    issuer: CANONICAL,
    grantId,
  });
}

let server;
let base;
let boss;

async function connect(uid) {
  const client = new Client({ name: 'palaestra-test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp/palaestra`), {
      requestInit: { headers: { Authorization: `Bearer ${tokenFor(uid)}` } },
    })
  );
  return client;
}

// A tool's result as data; a tool error throws with its message.
async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.find((c) => c.type === 'text').text;
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

const get = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
const audits = async () =>
  (await db.collection('palaestra_audit').get()).docs
    .map((d) => d.data())
    .sort((x, y) => x.at.toMillis() - y.at.toMillis());

// P-203's trigger, run as Firestore would run it after a match is written.
async function trigger(matchId, before = null) {
  const after = (await get('palaestra_matches', matchId)) || null;
  await built.ratings.onMatchWritten(before, after, matchId);
}

const EIGHT = [
  { name: 'Ann Lee', seedRating: 520 },
  { name: 'Bob Marsh', nickname: 'The Shark', seedRating: 640 },
  { name: 'Cy Young', seedRating: 430 },
  { name: 'Dee Wu', seedRating: 480 },
  { name: 'Eli Fox', seedRating: 400 },
  { name: 'Fay Ng', seedRating: 560 },
  { name: 'Gus Hale', seedRating: 350 },
  { name: 'Hal Ito' },
];

// A league of eight, made as Claude would: players, a league, all added at once.
async function leagueOfEight() {
  await call(boss, 'create_player', { players: EIGHT });
  const made = await call(boss, 'create_league', {
    name: 'Tuesday 8-ball',
    settings: { raceMax: 7 },
  });
  const added = await call(boss, 'add_players_to_league', {
    league: 'Tuesday 8-ball',
    players: EIGHT.map((p) => p.name),
  });
  return { leagueId: made.league.id, made, added };
}

beforeAll(async () => {
  const web = express();
  web.use(express.json());
  web.all('/mcp/:appId', (req, res) =>
    handleAppRequest(req, res, {
      registry,
      appId: req.params.appId,
      getGrant: (grantId) => oauthStore.getGrant(grantId),
      getClaims: async (uid) => claims.get(uid) || {},
      audit: mcpAudit,
    })
  );
  await new Promise((resolve) => {
    server = web.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  boss = await connect('boss');
});

afterAll(async () => {
  await boss.close();
  await new Promise((resolve) => server.close(resolve));
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
});

beforeEach(async () => {
  resetClaims();
  for (const name of COLLECTIONS) await db.recursiveDelete(db.collection(name));
});

// ── Who gets in (PL11) ────────────────────────────────────
describe('app admins only', () => {
  const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
  const verifier = crypto.randomBytes(40).toString('base64url');
  const HEADERS = { host: 'olympus-dfa00.web.app', 'x-forwarded-proto': 'https' };
  function mockRes() {
    const r = { statusCode: 200, headers: {} };
    r.set = (k, v) => ((r.headers[k.toLowerCase()] = v), r);
    r.status = (c) => ((r.statusCode = c), r);
    r.json = (o) => ((r.body = o), r);
    r.send = (s) => ((r.html = s), r);
    return r;
  }
  function consent() {
    const store = createInMemoryStore();
    store.putClient({ clientId: 'client-1', clientName: 'Claude', redirectUris: [REDIRECT] });
    const audit = createInMemoryAuditLog();
    const authorize = createAuthorizeHandler({
      store,
      audit,
      isKnownApp: (appId) => registry.has(appId),
      refusal: (appId, c) => registry.refusal(appId, c),
      needsStrongSession: (appId) => registry.needsStrongSession(appId),
      // "boss" signed in with a passkey, "boss/weak" with only a password.
      verifyIdToken: async (idToken) => {
        const [uid, weak] = idToken.split('/');
        return { uid, ...(claims.get(uid) || {}), strong: !weak };
      },
    });
    // As functions/mcp/index.js re-checks on refresh: apps whose ask is met.
    const token = createTokenHandler({
      store,
      audit,
      getEntitlements: async (uid) => {
        const c = claims.get(uid) || {};
        return (c.apps || []).filter((appId) => !registry.refusal(appId, c));
      },
    });
    const approve = async (uid) => {
      const res = mockRes();
      await authorize(
        {
          method: 'POST',
          headers: HEADERS,
          body: {
            response_type: 'code',
            client_id: 'client-1',
            redirect_uri: REDIRECT,
            scope: 'mcp:palaestra',
            state: 's',
            code_challenge: base64UrlSha256(verifier),
            code_challenge_method: 'S256',
            idToken: uid,
          },
        },
        res
      );
      return res;
    };
    return { approve, token, audit };
  }

  test('the consent page refuses a user with the app but not the admin role, and says why', async () => {
    const { approve, audit } = consent();
    const res = await approve('lea');
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      error: 'access_denied',
      error_description:
        'The Palaestra’s connector is for its app admins only. League admins use the app.',
    });
    expect(audit.events('authorization_denied')).toEqual([
      expect.objectContaining({ uid: 'lea', appId: 'palaestra', reason: 'no_role' }),
    ]);
  });

  test('the consent page lets an app admin in, and still asks for the app itself', async () => {
    const { approve } = consent();
    const ok = await approve('boss');
    expect(ok.statusCode).toBe(200);
    expect(new URL(ok.body.redirect).searchParams.get('code')).toBeTruthy();
    // The role without the app is no way in.
    expect((await approve('muse-only')).statusCode).toBe(403);
  });

  test('the consent page refuses an app admin signed in with only a password (S-406)', async () => {
    const { approve, audit } = consent();
    const res = await approve('boss/weak');
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      error: 'insufficient_user_authentication',
      error_description: expect.stringMatching(/passkey or your authenticator app/),
    });
    expect(audit.events('authorization_denied')).toEqual([
      expect.objectContaining({ uid: 'boss', appId: 'palaestra', reason: 'weak_session' }),
    ]);
    // Without the role, that is what is said.
    expect((await approve('lea/weak')).body.error).toBe('access_denied');
  });

  test('a refresh after the role is taken away is refused', async () => {
    const { approve, token } = consent();
    const code = new URL((await approve('boss')).body.redirect).searchParams.get('code');
    const exchange = mockRes();
    await token(
      {
        method: 'POST',
        headers: HEADERS,
        body: {
          grant_type: 'authorization_code',
          code,
          redirect_uri: REDIRECT,
          client_id: 'client-1',
          code_verifier: verifier,
        },
      },
      exchange
    );
    expect(exchange.statusCode).toBe(200);
    claims.set('boss', { apps: ['palaestra'] });
    const refresh = mockRes();
    await token(
      {
        method: 'POST',
        headers: HEADERS,
        body: {
          grant_type: 'refresh_token',
          refresh_token: exchange.body.refresh_token,
          client_id: 'client-1',
        },
      },
      refresh
    );
    expect(refresh.statusCode).toBe(400);
    expect(refresh.body.error).toBe('invalid_grant');
  });

  test('a call from a user with the app but not the role is refused, as is one whose role goes', async () => {
    await expect(connect('lea')).rejects.toThrow();
    expect(mcpAudit.events('access_rejected')).toContainEqual(
      expect.objectContaining({ uid: 'lea', appId: 'palaestra', reason: 'no_role' })
    );

    // Connected as an admin, then the role is taken away: the next call fails.
    const later = await connect('boss');
    await expect(call(later, 'list_leagues')).resolves.toEqual({ leagues: [], count: 0 });
    claims.set('boss', { apps: ['palaestra'] });
    await expect(call(later, 'list_leagues')).rejects.toThrow();
    await later.close().catch(() => {});
    expect(await db.collection('palaestra_audit').get()).toHaveProperty('size', 0);
  });

  test('the host never serves it without its check', async () => {
    const res = mockRes();
    await expect(
      handleAppRequest({ headers: {}, method: 'POST' }, res, {
        registry,
        appId: 'palaestra',
        getGrant: async () => null,
      })
    ).rejects.toThrow(/requires getClaims/);
  });

  test('it offers the tools of §12 that P-200, P-401, P-402, P-403, P-502 and P-503 ship', async () => {
    const { tools } = await boss.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'list_leagues',
        'get_league',
        'get_standings',
        'list_players',
        'get_player',
        'list_matches',
        'get_match',
        'list_audit',
        'preview_race',
        'create_player',
        'update_player',
        'merge_players',
        'link_player_account',
        'invite_player',
        'create_league',
        'update_league_settings',
        'add_players_to_league',
        'remove_player_from_league',
        'advance_cycle',
        'record_forfeit',
        'overdue_report',
        'apply_sweep',
        'list_tournaments',
        'get_tournament',
        'create_tournament',
        'set_tournament_entrants',
        'start_tournament',
        'tournament_forfeit',
        'cancel_tournament',
        'record_match',
        'edit_match',
        'edit_games',
        'void_match',
        'recompute_ratings',
      ].sort()
    );
  });
});

// ── A league from Claude ──────────────────────────────────
describe('a league of eight', () => {
  test('made, filled in one call by name, a match recorded and its standings read back', async () => {
    const { leagueId, made, added } = await leagueOfEight();
    expect(made.message).toBe('Made the league Tuesday 8-ball.');
    expect(made.page).toBe(`https://bcoletech.com/apps/palaestra/#league/${leagueId}`);
    expect(added.message).toMatch(/8/);

    const league = await call(boss, 'get_league', { league: leagueId });
    expect(league.players.map((p) => p.name)).toEqual(EIGHT.map((p) => p.name).sort());
    expect(league.settings).toMatchObject({ raceBase: 4, raceMax: 7 });
    expect((await db.collection(`palaestra_leagues/${leagueId}/pairings`).get()).size).toBe(28);

    // Bob (640) against Cy (430), by a nickname and a name.
    const preview = await call(boss, 'preview_race', {
      playerA: 'The Shark',
      playerB: 'Cy Young',
      league: 'Tuesday 8-ball',
    });
    const bob = league.players.find((p) => p.name === 'Bob Marsh').id;
    const cy = league.players.find((p) => p.name === 'Cy Young').id;
    const raceBob = preview.race[bob];
    const raceCy = preview.race[cy];
    expect(preview.players.map((p) => p.target)).toEqual([raceBob, raceCy]);
    expect(raceBob).toBeGreaterThan(raceCy);

    const recorded = await call(boss, 'record_match', {
      league: 'Tuesday 8-ball',
      playerA: 'Bob Marsh',
      playerB: 'Cy Young',
      gamesA: raceBob,
      gamesB: raceCy - 1,
      gameType: 8,
    });
    expect(recorded.message).toBe(`Bob Marsh won against Cy Young, ${raceBob}–${raceCy - 1} in a ${raceBob}:${raceCy} race.`);
    expect(recorded.match).toMatchObject({
      status: 'final',
      winner: { id: bob, name: 'Bob Marsh' },
      score: `Bob Marsh ${raceBob} : ${raceCy - 1} Cy Young`,
    });

    await trigger(recorded.match.id);
    const table = await call(boss, 'get_standings', { league: 'Tuesday 8-ball' });
    expect(table.standings).toHaveLength(8);
    expect(table.standings[0]).toMatchObject({
      rank: 1,
      name: 'Bob Marsh',
      points: 2,
      matches: '1–0',
      games: `${raceBob}–${raceCy - 1}`,
    });
    // Cy lost one game short of his race: a hill loss, a point, above the six unplayed.
    expect(table.standings[1]).toMatchObject({ rank: 2, name: 'Cy Young', points: 1 });
    expect(table.standings[1].hillLosses).toBe(1);
    expect(table.standings.slice(2).every((r) => r.rank === 3 && r.points === 0)).toBe(true);

    const cyNow = await call(boss, 'get_player', { player: 'Cy Young' });
    expect(cyNow).toMatchObject({ games: raceBob + raceCy - 1, provisional: true });
    expect(cyNow.history).toHaveLength(1);
    expect(cyNow.history[0].matchId).toBe(recorded.match.id);
    expect(cyNow.stats).toMatchObject({ matches: 1, matchesWon: 0 });
  });

  test('cycles: the cycle and behind read back, a pairing one ahead refused, advance_cycle (P-401)', async () => {
    const { leagueId } = await leagueOfEight();
    const play = (a, b) =>
      call(boss, 'preview_race', { playerA: a, playerB: b, league: leagueId }).then((p) =>
        call(boss, 'record_match', {
          league: leagueId,
          playerA: a,
          playerB: b,
          gamesA: p.race[p.players[0].id],
          gamesB: 0,
          gameType: 9,
        })
      );
    let league = await call(boss, 'get_league', { league: leagueId });
    expect(league.cycle).toMatchObject({ cycle: 1, settled: 0, total: 28, needed: 21 });
    expect(league.cycle.says).toBe('Cycle 1: 0 of 28 pairings played (0%), moves on at 75% (21).');

    await play('Bob Marsh', 'Cy Young');
    let preview = await call(boss, 'preview_race', {
      playerA: 'Bob Marsh',
      playerB: 'Cy Young',
      league: leagueId,
    });
    expect(preview.pairing).toMatchObject({ played: 1, state: 'ahead', playable: true });
    await play('Bob Marsh', 'Cy Young'); // one ahead
    preview = await call(boss, 'preview_race', {
      playerA: 'Bob Marsh',
      playerB: 'Cy Young',
      league: leagueId,
    });
    expect(preview.pairing).toMatchObject({ played: 2, state: 'done', playable: false });
    await expect(play('Bob Marsh', 'Cy Young')).rejects.toThrow(
      /played a cycle ahead already: they can play again once the league reaches cycle 2/
    );

    const moved = await call(boss, 'advance_cycle', { league: 'Tuesday 8-ball' });
    expect(moved.message).toBe(
      'Tuesday 8-ball is in cycle 2 now, with 1 of 28 pairings played last cycle.'
    );
    const moved2 = await call(boss, 'advance_cycle', { league: leagueId });
    expect(moved2.currentCycle).toBe(3);
    league = await call(boss, 'get_league', { league: leagueId });
    expect(league.currentCycle).toBe(3);
    // Cycle 3: Bob and Cy owe none past; everyone else owes cycles 1 and 2.
    const behind = Object.fromEntries(league.players.map((p) => [p.name, p.behind]));
    expect(behind['Bob Marsh']).toBe(6);
    expect(behind['Ann Lee']).toBe(7);
    const table = await call(boss, 'get_standings', { league: leagueId });
    expect(table.standings.find((r) => r.name === 'Cy Young').behind).toBe(6);
    const logged = (await audits()).filter((e) => e.action === 'league.cycle');
    expect(logged.map((e) => [e.actor, e.after.by])).toEqual([
      ['mcp:boss', 'hand'],
      ['mcp:boss', 'hand'],
    ]);
  });

  test('forfeits, the overdue report and the sweep (P-402)', async () => {
    const { leagueId } = await leagueOfEight();
    const forfeited = await call(boss, 'record_forfeit', {
      league: leagueId,
      playerA: 'Ann Lee',
      playerB: 'Bob Marsh',
      forfeitedBy: ['Ann Lee'],
    });
    expect(forfeited.message).toBe(
      'Ann Lee forfeited: Bob Marsh is given the match, with no games counted.'
    );
    const listed = await call(boss, 'list_matches', { league: leagueId, status: 'forfeit' });
    expect(listed.count).toBe(1);
    expect(listed.matches[0]).toMatchObject({
      status: 'forfeit',
      score: null,
      winner: { name: 'Bob Marsh' },
      forfeit: {
        kind: 'explicit',
        cycle: 1,
        by: [{ name: 'Ann Lee' }],
        says: 'Ann Lee forfeited: Bob Marsh is given the match, with no games counted.',
      },
    });
    const one = await call(boss, 'get_match', { match: listed.matches[0].id });
    expect(one.forfeit.by).toEqual([{ id: expect.any(String), name: 'Ann Lee' }]);
    const table = await call(boss, 'get_standings', { league: leagueId });
    expect(table.standings.find((r) => r.name === 'Bob Marsh')).toMatchObject({
      points: 2,
      rank: 1,
    });

    // Three cycles on: every pairing owes the past cycles, Ann and Bob's one less (they played).
    for (let i = 0; i < 3; i++) await call(boss, 'advance_cycle', { league: leagueId });
    const overdue = await call(boss, 'overdue_report', { league: leagueId });
    expect(overdue.currentCycle).toBe(4);
    expect(overdue.rows).toHaveLength(28);
    const pair = (x, y) =>
      overdue.rows.find((r) => [r.aName, r.bName].sort().join('|') === [x, y].sort().join('|'));
    const annBob = pair('Ann Lee', 'Bob Marsh');
    const cyDee = pair('Cy Young', 'Dee Wu');
    expect(annBob).toMatchObject({ owed: 2, played: 1 });
    expect(cyDee).toMatchObject({ owed: 3, suggest: 'waive' });
    // Everyone is overdue on every pairing (7 each): equally behind, so waive.
    expect(annBob.suggest).toBe('waive');

    const swept = await call(boss, 'apply_sweep', {
      league: 'Tuesday 8-ball',
      rows: [
        { pairingId: cyDee.pairingId, choice: 'waive', owed: cyDee.owed },
        { pairingId: annBob.pairingId, choice: 'forfeitA', owed: 1 }, // moved
        { pairingId: pair('Eli Fox', 'Fay Ng').pairingId, choice: 'leave', owed: 3 },
      ],
    });
    expect(swept).toMatchObject({ applied: 1, refused: 1, left: 1, waivers: 3, forfeits: 0 });
    expect(swept.rows.find((r) => r.pairingId === annBob.pairingId).reason).toBe(
      'It owes 2 past cycles now, not 1: it has moved since the report.'
    );
    const pairing = await get(`palaestra_leagues/${leagueId}/pairings`, cyDee.pairingId);
    expect(pairing).toMatchObject({ played: 3, waived: 3 });
    const log = (await audits()).filter((e) => e.action === 'league.sweep');
    expect(log.map((e) => e.actor)).toEqual(['mcp:boss']);

    // A sweep that forfeits writes matches the list shows as the sweep's.
    await call(boss, 'apply_sweep', {
      league: leagueId,
      rows: [{ pairingId: annBob.pairingId, choice: 'both', owed: 2 }],
    });
    const sweptMatches = await call(boss, 'list_matches', { league: leagueId, status: 'forfeit' });
    expect(sweptMatches.count).toBe(3);
    expect(sweptMatches.matches.filter((m) => m.forfeit.kind === 'sweep')).toHaveLength(2);
    expect(sweptMatches.matches[0].forfeit.says).toMatch(/both forfeited: a loss for each/);
  });

  test('the change log, by league, action and who, paged by its cursor (P-403)', async () => {
    const { leagueId } = await leagueOfEight();
    // An account for Ann: the connector's changes are Claude's, for the admin's account.
    await call(boss, 'link_player_account', { player: 'Ann Lee', uid: 'boss' });
    await call(boss, 'record_forfeit', {
      league: leagueId,
      playerA: 'Ann Lee',
      playerB: 'Bob Marsh',
      forfeitedBy: ['Ann Lee'],
    });
    await call(boss, 'record_forfeit', {
      league: leagueId,
      playerA: 'Cy Young',
      playerB: 'Dee Wu',
      forfeitedBy: ['Cy Young', 'Dee Wu'],
    });
    await call(boss, 'advance_cycle', { league: leagueId });
    // Another league, whose entries a league filter leaves out.
    await call(boss, 'create_league', { name: 'Thursday 9-ball' });

    const everything = await call(boss, 'list_audit', { limit: 100 });
    expect(everything.next).toBeNull();
    expect(everything.entries[0]).toMatchObject({
      action: 'league.create',
      league: { name: 'Thursday 9-ball' },
      actor: 'mcp:boss',
      viaConnector: true,
      who: 'Ann Lee',
    });
    // Newest first.
    const times = everything.entries.map((e) => Date.parse(e.at));
    expect([...times].sort((x, y) => y - x)).toEqual(times);

    // By league: its own entries only, the player records (no league) left out.
    const tuesday = await call(boss, 'list_audit', { league: 'Tuesday 8-ball', limit: 100 });
    expect(tuesday.entries.length).toBeGreaterThan(0);
    expect(tuesday.entries.every((e) => e.league.id === leagueId)).toBe(true);
    expect(tuesday.entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(['league.create', 'league.players', 'match.forfeit', 'league.cycle'])
    );

    // By league and action: the two forfeits, newest first, with what changed.
    const forfeits = await call(boss, 'list_audit', {
      league: leagueId,
      action: 'match.forfeit',
    });
    expect(forfeits.entries).toHaveLength(2);
    expect(forfeits.entries[0].after).toMatchObject({
      status: 'forfeit',
      byIds: expect.any(Array),
    });
    expect(forfeits.entries[0].target.type).toBe('match');
    expect(forfeits.entries[0].after.byIds).toHaveLength(2);

    // By who: Ann's account, which is the connector's account too; Bob has none.
    const byAnn = await call(boss, 'list_audit', { actor: 'Ann Lee', limit: 100 });
    expect(byAnn.entries.length).toBe(everything.entries.length);
    await expect(call(boss, 'list_audit', { actor: 'Bob Marsh' })).rejects.toThrow(
      'Bob Marsh has no account linked, so has made no changes of their own.'
    );
    const byUid = await call(boss, 'list_audit', { actor: 'boss', action: 'league.cycle' });
    expect(byUid.entries).toHaveLength(1);
    const nobody = await call(boss, 'list_audit', { actor: 'somebody-else' });
    expect(nobody.entries).toEqual([]);

    // By date: nothing before today, everything on it.
    const day = new Date().toISOString().slice(0, 10);
    const before = await call(boss, 'list_audit', { to: day });
    expect(before.entries).toEqual([]);
    const tomorrow = new Date(Date.now() + 36 * 3600 * 1000).toISOString().slice(0, 10);
    const today = await call(boss, 'list_audit', { from: day, to: tomorrow, limit: 100 });
    expect(today.entries.length).toBe(everything.entries.length);
    await expect(call(boss, 'list_audit', { from: 'last week' })).rejects.toThrow(
      'from is a date, like 2026-12-01.'
    );

    // Paged by the cursor: every entry once, in order.
    const seen = [];
    let cursor;
    let pages = 0;
    do {
      const page = await call(boss, 'list_audit', { limit: 7, ...(cursor ? { cursor } : {}) });
      expect(page.entries.length).toBeLessThanOrEqual(7);
      seen.push(...page.entries.map((e) => e.id));
      cursor = page.next || undefined;
      pages++;
    } while (cursor);
    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(everything.entries.map((e) => e.id));
    await expect(call(boss, 'list_audit', { cursor: 'nope' })).rejects.toThrow(
      'That cursor is not from list_audit.'
    );
  });

  test('a score that doesn’t fit the race is refused as the callable refuses it, and nothing is written', async () => {
    const { leagueId } = await leagueOfEight();
    const preview = await call(boss, 'preview_race', {
      playerA: 'Ann Lee',
      playerB: 'Dee Wu',
      league: leagueId,
    });
    const [ann, dee] = preview.players.map((p) => p.id);
    expect(preview.players.map((p) => p.name)).toEqual(['Ann Lee', 'Dee Wu']);
    const [raceAnn, raceDee] = preview.players.map((p) => p.target);

    const tooMany = {
      league: leagueId,
      playerA: 'Ann Lee',
      playerB: 'Dee Wu',
      gamesA: raceAnn + 2,
      gamesB: 0,
      gameType: 9,
    };
    const unfinished = { ...tooMany, gamesA: raceAnn - 1, gamesB: raceDee - 1 };
    const tool = (args) =>
      call(boss, 'record_match', args).then(
        () => null,
        (e) => e.message
      );
    const toolSays = [await tool(tooMany), await tool(unfinished)];
    expect(toolSays[0]).toBe(`Ann Lee races to ${raceAnn}, so can’t win ${raceAnn + 2}.`);
    expect(toolSays[1]).toMatch(/^Nobody has won yet/);
    expect((await db.collection('palaestra_matches').get()).size).toBe(0);
    expect((await audits()).filter((e) => e.action.startsWith('match.'))).toEqual([]);

    // The callable's own words for the same scores, on a match it started.
    const caller = { uid: 'boss', appAdmin: true };
    const started = await built.matches.start(caller, {
      leagueId,
      playerIds: [ann, dee],
      gameType: 9,
    });
    const callableSays = [];
    for (const [gA, gB] of [
      [tooMany.gamesA, tooMany.gamesB],
      [unfinished.gamesA, unfinished.gamesB],
    ]) {
      callableSays.push(
        await built.matches
          .record(caller, { matchId: started.data.match.id, score: { [ann]: gA, [dee]: gB } })
          .then(
            () => null,
            (e) => e.message
          )
      );
    }
    expect(toolSays).toEqual(callableSays);
  });

  test('record_match keeps who broke first when told, and get_match shows it (P-301)', async () => {
    const { leagueId } = await leagueOfEight();
    const base = { league: leagueId, playerA: 'Eli Fox', playerB: 'Hal Ito', gamesA: 3, gamesB: 1 };

    // Named by name or by id; not told, it is left unsaid, as before.
    const told = await call(boss, 'record_match', { ...base, gameType: 8, firstBreak: 'Hal Ito' });
    const hal = told.match.players.find((p) => p.name === 'Hal Ito').id;
    expect(told.match.firstBreak).toEqual({ id: hal, name: 'Hal Ito' });
    expect(told.match.breakFormat).toBe('alternate');
    expect(await get('palaestra_matches', told.match.id)).toMatchObject({
      firstBreak: hal,
      breakFormat: 'alternate',
    });
    const got = await call(boss, 'get_match', { match: told.match.id });
    expect(got.firstBreak).toEqual({ id: hal, name: 'Hal Ito' });
    expect(got.breakFormat).toBe('alternate');

    const silent = await call(boss, 'record_match', { ...base, gameType: 8, gamesB: 2 });
    expect(silent.match.firstBreak).toBeNull();
    expect((await get('palaestra_matches', silent.match.id)).firstBreak).toBeNull();

    // Someone who isn't in the match can't have broken first; nothing is written.
    const before = (await db.collection('palaestra_matches').get()).size;
    await expect(
      call(boss, 'record_match', { ...base, gamesB: 0, gameType: 8, firstBreak: 'Ann Lee' })
    ).rejects.toThrow('The first break is one of the match’s two players.');
    expect((await db.collection('palaestra_matches').get()).size).toBe(before);
  });

  test('get_match shows a match scored rack by rack, each rack’s breaker and flags (P-302)', async () => {
    const { leagueId } = await leagueOfEight();
    const list = await call(boss, 'list_players', { league: leagueId });
    const id = (name) => list.players.find((p) => p.name === name).id;
    const [eli, hal] = [id('Eli Fox'), id('Hal Ito')];
    const caller = { uid: 'boss', appAdmin: true };
    const started = await built.matches.start(caller, {
      leagueId,
      playerIds: [eli, hal],
      gameType: 9,
      firstBreak: hal,
    });
    const matchId = started.data.match.id;
    await built.matches.recordGame(caller, {
      matchId,
      rack: 1,
      winnerId: hal,
      flags: ['breakAndRun'],
    });
    await built.matches.recordGame(caller, {
      matchId,
      rack: 2,
      winnerId: hal,
      flags: ['moneyScratch'],
    });
    // Hal broke rack 3 again, though it was Eli's turn.
    await built.matches.recordGame(caller, { matchId, rack: 3, winnerId: eli, brokeId: hal });
    const got = await call(boss, 'get_match', { match: matchId });
    expect(got.games).toEqual([
      {
        rack: 1,
        winner: { id: hal, name: 'Hal Ito' },
        brokeBy: { id: hal, name: 'Hal Ito' },
        flags: ['break-and-run'],
      },
      {
        rack: 2,
        winner: { id: hal, name: 'Hal Ito' },
        brokeBy: { id: eli, name: 'Eli Fox' },
        flags: ['scratch on the money ball'],
      },
      {
        rack: 3,
        winner: { id: eli, name: 'Eli Fox' },
        brokeBy: { id: hal, name: 'Hal Ito' },
        flags: [],
      },
    ]);
    expect(got.players.map((p) => p.games)).toEqual([1, 2]);
    // A match entered by its final score has no racks to show.
    const preview = await call(boss, 'preview_race', {
      playerA: 'Ann Lee',
      playerB: 'Dee Wu',
      league: leagueId,
    });
    const whole = await call(boss, 'record_match', {
      league: leagueId,
      playerA: 'Ann Lee',
      playerB: 'Dee Wu',
      gamesA: preview.players[0].target,
      gamesB: 0,
      gameType: 8,
    });
    expect((await call(boss, 'get_match', { match: whole.match.id })).games).toBeNull();
  });

  test('edit_games changes a rack’s flag, and the rating’s break-and-run weight follows (P-303)', async () => {
    const { leagueId } = await leagueOfEight();
    const list = await call(boss, 'list_players', { league: leagueId });
    const id = (name) => list.players.find((p) => p.name === name).id;
    const [eli, hal] = [id('Eli Fox'), id('Hal Ito')];
    const caller = { uid: 'boss', appAdmin: true };
    const started = await built.matches.start(caller, {
      leagueId,
      playerIds: [eli, hal],
      gameType: 9,
      firstBreak: eli,
    });
    const matchId = started.data.match.id;
    const target = started.data.match.race[eli];
    // Eli runs out his races: a plain win each rack, Hal takes the first.
    const plan = [hal, ...Array(target).fill(eli)];
    for (const [i, winnerId] of plan.entries()) {
      await built.matches.recordGame(caller, { matchId, rack: i + 1, winnerId });
    }
    await built.matches.record(caller, { matchId });
    const read = await call(boss, 'get_match', { match: matchId });
    expect(read.gamesVersion).toBe(plan.length);
    expect(read.games.map((g) => g.flags)).toEqual(plan.map(() => []));

    // Eli broke rack 1, so Hal broke rack 2 ... and Eli broke rack 3: his break-and-run is rack 3.
    const games = plan.map((winnerId, i) => ({
      winner: winnerId === eli ? 'Eli Fox' : 'Hal Ito',
      ...(i === 2 ? { flags: ['breakAndRun'] } : {}),
    }));
    const rate = async (name) => (await call(boss, 'get_player', { player: name })).fitRating;
    await call(boss, 'recompute_ratings', {});
    const wasFit = await rate('Eli Fox');
    const edited = await call(boss, 'edit_games', {
      match: matchId,
      games,
      version: read.gamesVersion,
    });
    expect(edited.message).toMatch(/^Saved \d+ racks: /);
    const after = await call(boss, 'get_match', { match: matchId });
    expect(after.gamesVersion).toBe(read.gamesVersion + 1);
    expect(after.games[2].flags).toEqual(['break-and-run']);
    expect(after.status).toBe('final');
    expect(after.players.find((p) => p.name === 'Eli Fox').raceTo).toBe(target);
    await call(boss, 'recompute_ratings', {});
    // The break-and-run weighs 1.5, so Eli rates above what plain racks gave him.
    expect(await rate('Eli Fox')).toBeGreaterThan(wasFit);

    // A stale version, a player who isn't in the match, a score that doesn't reach a race.
    await expect(
      call(boss, 'edit_games', { match: matchId, games, version: read.gamesVersion })
    ).rejects.toThrow(/^The racks changed since you opened them/);
    await expect(
      call(boss, 'edit_games', { match: matchId, games: [{ winner: 'Cy Young' }] })
    ).rejects.toThrow(/^Cy Young isn’t one of this match’s players \(rack 1\)/);
    await expect(
      call(boss, 'edit_games', { match: matchId, games: [{ winner: 'Eli Fox' }] })
    ).rejects.toThrow(/^Nobody has won yet/);
    // The steppers' tool points here.
    await expect(
      call(boss, 'edit_match', { match: matchId, games: { 'Eli Fox': target, 'Hal Ito': 0 } })
    ).rejects.toThrow(/Edit games/);
  });

  test('every write is audited as the connector’s', async () => {
    const { leagueId } = await leagueOfEight();
    const recorded = await call(boss, 'record_match', {
      league: leagueId,
      playerA: 'Eli Fox',
      playerB: 'Hal Ito',
      gamesA: 3,
      gamesB: 1,
      gameType: 8,
    });
    await call(boss, 'update_league_settings', { league: leagueId, settings: { raceBase: 5 } });
    await call(boss, 'void_match', { match: recorded.match.id, reason: 'wrong table' });
    const log = await audits();
    expect([...new Set(log.map((e) => e.action))]).toEqual([
      'player.create',
      'league.create',
      'league.players',
      'match.start',
      'match.result',
      'league.update',
      'match.void',
    ]);
    expect(log.filter((e) => e.action === 'player.create')).toHaveLength(8);
    expect(log.every((e) => e.actor === 'mcp:boss')).toBe(true);
    expect(log.find((e) => e.action === 'match.result').leagueId).toBe(leagueId);
    // The match itself names the person, as the page's do.
    expect(await get('palaestra_matches', recorded.match.id)).toMatchObject({
      startedBy: 'boss',
      recordedBy: 'boss',
      status: 'void',
    });
  });
});

describe('naming, matches and players', () => {
  test('a name two players share is refused with both, and an id still works', async () => {
    const made = await call(boss, 'create_player', {
      players: [{ name: 'Ann Lee' }, { name: 'ann  lee', nickname: 'Annie' }, { name: 'Bo Ray' }],
    });
    const [first, second] = made.players;
    const shared = await call(boss, 'get_player', { player: 'Ann Lee' }).catch((e) => e.message);
    expect(shared).toMatch(/^2 players are called “Ann Lee”: .+\. Name one by its id\.$/);
    expect(shared).toContain(`Ann Lee (${first.id})`);
    expect(shared).toContain(`ann lee (${second.id})`);
    await expect(call(boss, 'get_player', { player: 'Annie' })).resolves.toMatchObject({
      id: second.id,
    });
    await expect(call(boss, 'get_player', { player: first.id })).resolves.toMatchObject({
      id: first.id,
      tier: 4,
      tierName: 'Pike',
      provisionalProgress: '0/30',
    });
    await expect(call(boss, 'get_player', { player: 'Zed' })).rejects.toThrow(
      'No player is called “Zed”. list_players lists them.'
    );
    await expect(call(boss, 'get_league', { league: 'Nowhere' })).rejects.toThrow(
      'No league is called “Nowhere”. list_leagues lists them.'
    );
  });

  test('edit and void by the match, its list by league, player and state, and a removal', async () => {
    const { leagueId } = await leagueOfEight();
    const one = await call(boss, 'record_match', {
      league: leagueId,
      playerA: 'Eli Fox',
      playerB: 'Hal Ito',
      gamesA: 3,
      gamesB: 0,
      gameType: 8,
    });
    // Gus wins whatever he races to.
    const race = await call(boss, 'preview_race', {
      playerA: 'Eli Fox',
      playerB: 'Gus Hale',
      league: leagueId,
    });
    const two = await call(boss, 'record_match', {
      league: leagueId,
      playerA: 'Eli Fox',
      playerB: 'Gus Hale',
      gamesA: 0,
      gamesB: race.players[1].target,
      gameType: 9,
    });

    const edited = await call(boss, 'edit_match', {
      match: one.match.id,
      games: { 'Eli Fox': 3, 'hal ito': 2 },
    });
    expect(edited.message).toMatch(/3–2/);
    await expect(
      call(boss, 'edit_match', { match: one.match.id, games: { 'Cy Young': 3 } })
    ).rejects.toThrow(/^Cy Young isn’t one of this match’s players/);

    await call(boss, 'void_match', { match: two.match.id });
    const all = await call(boss, 'list_matches', { league: leagueId });
    expect(all.count).toBe(2);
    expect(all.matches[0].id).toBe(two.match.id); // newest first
    const finals = await call(boss, 'list_matches', { player: 'Eli Fox', status: 'final' });
    expect(finals.matches.map((m) => m.id)).toEqual([one.match.id]);
    expect(finals.matches[0].score).toBe('Eli Fox 3 : 2 Hal Ito');
    const got = await call(boss, 'get_match', { match: two.match.id });
    expect(got.status).toBe('void');
    const future = await call(boss, 'list_matches', { from: '2999-01-01' });
    expect(future.count).toBe(0);

    await call(boss, 'remove_player_from_league', { league: leagueId, player: 'Gus Hale' });
    const after = await call(boss, 'get_league', { league: leagueId });
    expect(after.players.map((p) => p.name)).not.toContain('Gus Hale');
    expect((await call(boss, 'list_players', { league: leagueId })).count).toBe(7);
    expect((await call(boss, 'list_players', { tier: 9 })).players.map((p) => p.name)).toEqual([]);
  });

  test('update, link and recompute go through the callables’ checks', async () => {
    const made = await call(boss, 'create_player', { players: [{ name: 'Ann Lee' }] });
    const id = made.players[0].id;
    const updated = await call(boss, 'update_player', {
      player: 'Ann Lee',
      nickname: 'Annie',
      seedRating: 470,
    });
    expect(updated.message).toMatch(/Ann Lee/);
    expect(await get('palaestra_players', id)).toMatchObject({
      nickname: 'Annie',
      seedRating: 470,
    });
    await expect(
      call(boss, 'link_player_account', { player: 'Annie', email: 'nobody@example.com' })
    ).rejects.toThrow('No Olympus account matches that.');
    await expect(call(boss, 'link_player_account', { player: 'Annie' })).rejects.toThrow(
      'Give the account’s email or user id, or unlink: true.'
    );
    const linked = await call(boss, 'link_player_account', { player: 'Annie', uid: 'lea' });
    expect(linked.message).toBe('Linked Ann Lee.');
    expect((await get('palaestra_players', id)).uid).toBe('lea');

    const refit = await call(boss, 'recompute_ratings');
    expect(refit.message).toMatch(/^Fitted 1 player from 0 matches/);
    const log = await audits();
    expect(log.map((e) => e.action)).toEqual(
      expect.arrayContaining(['player.update', 'ratings.recompute'])
    );
    expect(log.every((e) => e.actor === 'mcp:boss')).toBe(true);
  });
});

// ── A tournament from Claude (P-502) ──────────────────────
describe('a tournament of eight', () => {
  test('set up, started and played to the end, single elimination', async () => {
    const { leagueId } = await leagueOfEight();
    const made = await call(boss, 'create_tournament', {
      league: 'Tuesday 8-ball',
      name: 'Spring Cup',
      format: 'single',
      gameType: 9,
    });
    expect(made.message).toBe(
      'Set up Spring Cup in Tuesday 8-ball: single elimination, 9-ball, with 8 entrants.'
    );
    // The field, set by name and nickname: all eight.
    const field = await call(boss, 'set_tournament_entrants', {
      tournament: 'Spring Cup',
      players: EIGHT.map((p) => (p.nickname ? p.nickname : p.name)),
    });
    expect(field.message).toBe('Spring Cup has 8 entrants.');
    const started = await call(boss, 'start_tournament', { tournament: 'Spring Cup' });
    expect(started.message).toBe(
      'Started Spring Cup: 8 players drawn into a bracket of 8. 4 matches are ready to play.'
    );
    await expect(
      call(boss, 'set_tournament_entrants', { tournament: 'Spring Cup', players: ['Ann Lee'] })
    ).rejects.toThrow('Spring Cup has started: its field is locked.');

    // Each round's ready matches, each won by its first player at their race.
    const bonuses = [];
    let played = 0;
    let last;
    for (;;) {
      const t = await call(boss, 'get_tournament', { tournament: 'Spring Cup' });
      expect(t.tournament.status).toBe('live');
      expect(t.page).toBe(`https://bcoletech.com/apps/palaestra/#league/${leagueId}/tournaments`);
      if (!t.tournament.ready.length) break;
      for (const m of t.tournament.ready) {
        expect(m).toMatchObject({ daysWaiting: 0, waitingLong: false, live: false });
        const [a, b] = m.playerIds;
        const preview = await call(boss, 'preview_race', {
          playerA: a,
          playerB: b,
          league: leagueId,
          roundBonus: m.bonus,
        });
        bonuses.push(m.bonus);
        last = await call(boss, 'record_match', {
          tournament: 'Spring Cup',
          playerA: a,
          playerB: b,
          gamesA: preview.race[a],
          gamesB: 0,
        });
        played++;
        expect(last.match).toMatchObject({ status: 'final', winner: { id: a } });
        if (last.tournament.status === 'done') break;
        expect(last.message).toMatch(/goes on to W\d-\d\.$/);
      }
      if (last && last.tournament.status === 'done') break;
    }
    expect(played).toBe(7);
    expect(bonuses).toEqual([0, 0, 0, 0, 1, 1, 2]);
    expect(last.message).toMatch(/ wins Spring Cup\.$/);

    const done = await call(boss, 'get_tournament', { tournament: 'Spring Cup' });
    expect(done.message).toBe(`Spring Cup is over: ${done.tournament.champion.name} won it.`);
    expect(done.tournament).toMatchObject({ status: 'done', ready: [] });
    expect(done.tournament.places.map((p) => p.place)).toEqual([1, 2, 3, 3, 5, 5, 5, 5]);
    expect(done.tournament.places[0].playerId).toBe(last.tournament.winnerId);

    const listed = await call(boss, 'list_tournaments', { league: 'Tuesday 8-ball' });
    expect(listed.tournaments).toEqual([
      expect.objectContaining({
        name: 'Spring Cup',
        status: 'done',
        entrants: 8,
        champion: { id: done.tournament.champion.id, name: done.tournament.champion.name },
      }),
    ]);
    // A tournament match touches no pairing, and every write is the connector's.
    const pairings = (await db.collection(`palaestra_leagues/${leagueId}/pairings`).get()).docs;
    expect(pairings.every((d) => d.get('played') === 0)).toBe(true);
    const log = await audits();
    expect(log.filter((e) => e.action === 'tournament.advance')).toHaveLength(7);
    expect(
      log.filter((e) => e.action.startsWith('tournament.')).every((e) => e.actor === 'mcp:boss')
    ).toBe(true);
  });

  test('record_match on a bracket match is checked before anything is written', async () => {
    await leagueOfEight();
    await call(boss, 'create_tournament', {
      league: 'Tuesday 8-ball',
      name: 'Spring Cup',
      format: 'single',
      gameType: 9,
    });
    await call(boss, 'set_tournament_entrants', {
      tournament: 'Spring Cup',
      players: ['Ann Lee', 'Cy Young'],
    });
    const base = { tournament: 'Spring Cup', playerA: 'Ann Lee', playerB: 'Cy Young' };
    await expect(call(boss, 'record_match', { ...base, gamesA: 5, gamesB: 0 })).rejects.toThrow(
      'Spring Cup hasn’t started yet: start_tournament starts it.'
    );
    await call(boss, 'start_tournament', { tournament: 'Spring Cup' });
    await expect(
      call(boss, 'record_match', { ...base, league: 'Tuesday 8-ball', gamesA: 5, gamesB: 0 })
    ).rejects.toThrow('Name the league or the tournament, not both.');
    await expect(
      call(boss, 'record_match', { ...base, gamesA: 5, gamesB: 0, gameType: 8 })
    ).rejects.toThrow('Spring Cup plays 9-ball.');
    await expect(
      call(boss, 'record_match', { ...base, playerB: 'Bob Marsh', gamesA: 5, gamesB: 0 })
    ).rejects.toThrow('Ann Lee and Bob Marsh have no match ready in Spring Cup.');
    // Two in a final: the race has the final's 2 on top; one short is refused.
    const preview = await call(boss, 'preview_race', {
      playerA: 'Ann Lee',
      playerB: 'Cy Young',
      league: 'Tuesday 8-ball',
      roundBonus: 2,
    });
    const ann = preview.players[0].id;
    const cy = preview.players[1].id;
    await expect(
      call(boss, 'record_match', { ...base, gamesA: preview.race[ann] - 1, gamesB: 0 })
    ).rejects.toThrow(
      `Nobody has won yet: Ann Lee needs ${preview.race[ann]} and Cy Young ${preview.race[cy]}.`
    );
    expect((await db.collection('palaestra_matches').get()).size).toBe(0);
    const won = await call(boss, 'record_match', {
      ...base,
      bracketMatch: 'W1-1',
      gamesA: 0,
      gamesB: preview.race[cy],
    });
    expect(won.message).toMatch(/Cy Young wins Spring Cup\.$/);
    expect(won.tournament).toMatchObject({ status: 'done', winnerId: cy });
  });

  test('a forfeit, a withdrawal, a correction and a cancel (P-503)', async () => {
    await leagueOfEight();
    await call(boss, 'create_tournament', {
      league: 'Tuesday 8-ball',
      name: 'Spring Cup',
      format: 'double',
      gameType: 9,
    });
    await call(boss, 'set_tournament_entrants', {
      tournament: 'Spring Cup',
      players: ['Ann Lee', 'Cy Young', 'Dee Wu', 'Eli Fox'],
    });
    await call(boss, 'start_tournament', { tournament: 'Spring Cup' });
    const ready = async () =>
      (await call(boss, 'get_tournament', { tournament: 'Spring Cup' })).tournament;

    // W1-1's first player forfeits: the other goes on, the forfeiter drops.
    let t = await ready();
    const w11 = t.ready.find((m) => m.id === 'W1-1');
    const [quit, stay] = w11.playerIds;
    const forfeited = await call(boss, 'tournament_forfeit', {
      tournament: 'Spring Cup',
      player: quit,
      bracketMatch: 'W1-1',
    });
    expect(forfeited.message).toBe(
      `${w11.playerA} forfeited W1-1 of Spring Cup: ${w11.playerB} goes on to W2-1. ${w11.playerA} drops to L1-1.`
    );
    expect(forfeited.match).toMatchObject({ status: 'forfeit', winnerId: stay });

    // W1-2 recorded, then its winner changed before W2-1 starts: the bracket follows.
    const w12 = (await ready()).ready.find((m) => m.id === 'W1-2');
    const [a, b] = w12.playerIds;
    const preview = await call(boss, 'preview_race', {
      playerA: a,
      playerB: b,
      league: 'Tuesday 8-ball',
    });
    const recorded = await call(boss, 'record_match', {
      tournament: 'Spring Cup',
      playerA: a,
      playerB: b,
      gamesA: preview.race[a],
      gamesB: 0,
    });
    const fixed = await call(boss, 'edit_match', {
      match: recorded.match.id,
      games: { [a]: 0, [b]: preview.race[b] },
    });
    expect(fixed.message).toMatch(new RegExp(`${w12.playerB} goes on to W2-1\\.$`));
    t = await ready();
    expect(t.matches.find((m) => m.id === 'W2-1')).toMatchObject({
      playerA: w11.playerB,
      playerB: w12.playerB,
    });
    expect(t.matches.find((m) => m.id === 'L1-1')).toMatchObject({
      playerA: w11.playerA,
      playerB: w12.playerA,
    });

    // L1-1 under way: W1-2 can't change back, and the refusal names it.
    await built.matches.start(
      { uid: 'boss', appAdmin: true },
      { tournamentId: t.id, nodeId: 'L1-1' }
    );
    await expect(call(boss, 'void_match', { match: recorded.match.id })).rejects.toThrow(
      `L1-1 of Spring Cup has started (${w11.playerA} v ${w12.playerA}): void it first.`
    );

    // The forfeiter withdraws, conceding L1-1; then the tournament is cancelled.
    const out = await call(boss, 'tournament_forfeit', {
      tournament: 'Spring Cup',
      player: quit,
      withdraw: true,
    });
    expect(out.message).toBe(
      `${w11.playerA} withdrew from Spring Cup, conceding L1-1 to ${w12.playerA}: every match left is a walkover.`
    );
    const cancelled = await call(boss, 'cancel_tournament', { tournament: 'Spring Cup' });
    expect(cancelled.message).toMatch(/^Cancelled Spring Cup: its 3 decided matches are kept/);
    expect((await call(boss, 'list_tournaments', { status: 'cancelled' })).tournaments).toEqual([
      expect.objectContaining({ name: 'Spring Cup', status: 'cancelled' }),
    ]);
    expect((await ready()).ready).toEqual([]);
    const log = (await audits()).map((e) => e.action);
    expect(log).toEqual(
      expect.arrayContaining(['tournament.forfeit', 'tournament.withdraw', 'tournament.cancel'])
    );
  });
});

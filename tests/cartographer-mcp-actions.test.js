'use strict';

/**
 * Custom actions in the Cartographer connector (planning/click-actions.md §4.4,
 * CK4; L-743 / #942), driven by a real MCP client in the Firestore emulator:
 *
 *   - set_actions adds, changes and removes the actions of a character, a
 *     place in town, a location and a battle map's feature, and the reads
 *     (get_character, get_town, get_location, get_battle_map) show them;
 *   - a bad action is refused with its reason, and nothing is written;
 *   - an action may carry the crime doing it is (L-756), read back with it,
 *     and a crime of another kind is refused;
 *   - an action may have a price (L-762), once the world has money to pay it
 *     in, to a character there is;
 *   - a feature keeps its actions when it is moved, and the new criteria
 *     (battleMap.actions, place.actions) are met by them.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest cartographer-mcp-actions --verbose"
 */

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.MCP_JWT_SECRET = 'test-signing-secret-cartographer-actions';
delete process.env.FUNCTIONS_EMULATOR;
delete process.env.OLYMPUS_ORIGIN;

const path = require('path');
const express = require('express');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
  StreamableHTTPClientTransport,
} = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const functionsDir = path.resolve(__dirname, '../functions');
const { initializeApp } = require(require.resolve('firebase-admin/app', { paths: [functionsDir] }));
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const { cartographerApp } = require('../functions/mcp/apps/cartographer');
const { createFirestoreWorldReader } = require('../functions/mcp/apps/cartographer/reader');
const { createFirestoreWorldWriter } = require('../functions/mcp/apps/cartographer/writer');
const { createRegistry } = require('../functions/mcp/registry');
const { handleAppRequest } = require('../functions/mcp/app-server');
const { signAccessToken } = require('../functions/mcp/oauth/tokens');
const { createInMemoryStore } = require('../functions/mcp/oauth/store');

const CANONICAL = 'https://bcoletech.com';
const adminApp = initializeApp({ projectId: 'demo-cartographer-actions' }, 'cartographer-actions');
const db = getFirestore(adminApp);
const worlds = () => db.collection('loom_worlds');
const registry = createRegistry();
registry.registerApp(
  'cartographer',
  cartographerApp({
    reader: createFirestoreWorldReader(() => db),
    writer: createFirestoreWorldWriter(() => db),
    art: { load: async () => Buffer.alloc(0), draw: async () => ({}) },
  })
);
const oauthStore = createInMemoryStore();
let server;
let client;

const call = (name, args) => client.callTool({ name, arguments: args });
async function ok(name, args) {
  const result = await call(name, args);
  if (result.isError) throw new Error(`${name} failed: ${result.content[0].text}`);
  return result.structuredContent;
}
async function refused(name, args) {
  const result = await call(name, args);
  expect(result.isError).toBe(true);
  return result.content[0].text;
}

beforeAll(async () => {
  await db.recursiveDelete(worlds());
  const app = express();
  app.use(express.json());
  app.all('/mcp/:appId', (req, res) =>
    handleAppRequest(req, res, {
      registry,
      appId: req.params.appId,
      getGrant: (grantId) => oauthStore.getGrant(grantId),
    })
  );
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  server.keepAliveTimeout = 60000;
  oauthStore._debug.grants.set('g', {
    grantId: 'g',
    uid: 'builder-001',
    appId: 'cartographer',
    revoked: false,
  });
  const token = signAccessToken({
    uid: 'builder-001',
    audience: `${CANONICAL}/mcp/cartographer`,
    scope: 'mcp:cartographer',
    issuer: CANONICAL,
    grantId: 'g',
  });
  client = new Client({ name: 'cartographer-actions-test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${server.address().port}/mcp/cartographer`),
      { requestInit: { headers: { Authorization: `Bearer ${token}` } } }
    )
  );
}, 60000);

afterAll(async () => {
  await client.close();
  await new Promise((resolve) => server.close(resolve));
  await db.recursiveDelete(worlds());
  await db.terminate();
});

let W;
let M;
const doc = async (collection, id) =>
  (await worlds().doc(W).collection(collection).doc(id).get()).data();

const PULL = {
  id: 'pull-lever',
  label: 'Pull the lever',
  rule: 'The portcullis rises with a groan; the guards in the yard look up.',
};
const BRIBE = {
  id: 'bribe',
  label: 'Bribe the guard',
  category: 'talk',
  rule: 'He pockets the coin and looks the other way.',
  requires: { item: 'silver coin' },
  ap: 4,
};

beforeAll(async () => {
  ({ worldId: W } = await ok('create_world', {
    name: 'The Keep',
    backdrop: { colour: '#101828' },
  }));
  const made = await ok('set_battle_map', {
    worldId: W,
    name: 'The gatehouse',
    width: 12,
    height: 8,
    entries: [{ id: 'in', x: 1, y: 6 }],
    exits: [{ id: 'out', name: 'the stair', x: 0, y: 4, to: 'out' }],
    features: [
      { id: 'lever', name: 'the lever', x: 3, y: 3 },
      { id: 'altar', name: 'the altar', x: 6, y: 3 },
    ],
  });
  M = made.map.id;
  await ok('set_walls', {
    worldId: W,
    mapId: M,
    set: [
      {
        id: 'divide',
        material: 'stone',
        points: [
          [30, 0],
          [30, 40],
        ],
      },
    ],
  });
  await ok('set_doors', {
    worldId: W,
    mapId: M,
    set: [{ id: 'gate', material: 'wood', name: 'the gate', from: [30, 15], to: [30, 20] }],
  });
  // A settlement, a place in it, a point of interest and someone, written as
  // the other tools leave them.
  const at = (collection, id, data) =>
    worlds()
      .doc(W)
      .collection(collection)
      .doc(id)
      .set({ id, ...data });
  await at('locations', 'loc_keep', {
    name: 'Keepmoot',
    description: 'A walled town.',
    connections: ['poi_shrine'],
    npcIds: ['chr_hale'],
    factionIds: [],
    geo: { kind: 'settlement', population: 800 },
  });
  await at('locations', 'poi_shrine', {
    name: 'The shrine',
    description: 'A cairn by the road.',
    connections: ['loc_keep'],
    npcIds: [],
    factionIds: [],
    geo: { kind: 'poi' },
  });
  await at('places', 'plc_tavern', {
    locationId: 'loc_keep',
    name: 'The Tavern',
    kind: 'tavern',
    description: 'Low beams.',
    connections: [],
    npcIds: [],
    entrance: { via: ['road'] },
  });
  await at('characters', 'chr_hale', {
    name: 'Captain Hale',
    description: 'Commands the gate.',
    locationId: 'loc_keep',
  });
}, 60000);

describe('set_actions', () => {
  test('is there, and writes', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'set_actions');
    expect(tool.annotations.readOnlyHint).toBe(false);
  });

  test('on a character: added, read back by get_character with its rule and what it requires', async () => {
    const done = await ok('set_actions', {
      worldId: W,
      target: 'character',
      id: 'chr_hale',
      set: [PULL, BRIBE],
    });
    expect(done).toMatchObject({
      target: 'character',
      id: 'chr_hale',
      name: 'Captain Hale',
      added: ['pull-lever', 'bribe'],
      changed: [],
      removed: [],
    });
    expect((await doc('characters', 'chr_hale')).actions).toEqual([PULL, BRIBE]);
    const read = await ok('get_character', { worldId: W, characterId: 'chr_hale' });
    expect(read.actions).toEqual([PULL, BRIBE]);
  });

  test('on a place in town: read back by get_town', async () => {
    await ok('set_actions', {
      worldId: W,
      target: 'place',
      id: 'plc_tavern',
      set: [{ id: 'rent-room', label: 'Rent a room', rule: 'Two silver a night.' }],
    });
    const town = await ok('get_town', { worldId: W, locationId: 'loc_keep' });
    expect(town.places.find((p) => p.id === 'plc_tavern').actions).toEqual([
      { id: 'rent-room', label: 'Rent a room', rule: 'Two silver a night.' },
    ]);
  });

  test('on a location: read back by get_location', async () => {
    await ok('set_actions', {
      worldId: W,
      target: 'location',
      id: 'poi_shrine',
      set: [{ id: 'pray', label: 'Pray at the cairn', category: 'inspect', rule: 'A gull lands.' }],
    });
    const read = await ok('get_location', { worldId: W, locationId: 'poi_shrine' });
    expect(read.actions).toEqual([
      { id: 'pray', label: 'Pray at the cairn', category: 'inspect', rule: 'A gull lands.' },
    ]);
  });

  test('on a feature: read back by get_battle_map; it keeps them when moved', async () => {
    await ok('set_actions', {
      worldId: W,
      target: 'feature',
      mapId: M,
      id: 'lever',
      set: [PULL],
    });
    const read = await ok('get_battle_map', { worldId: W, mapId: M });
    expect(read.features.find((f) => f.id === 'lever').actions).toEqual([PULL]);
    expect(read.features.find((f) => f.id === 'altar').actions).toBeUndefined();
    // Moving the feature with the patch tool carries its actions along.
    await ok('set_features', { worldId: W, mapId: M, set: [{ id: 'lever', x: 4, y: 3 }] });
    const moved = (await ok('get_battle_map', { worldId: W, mapId: M })).features.find(
      (f) => f.id === 'lever'
    );
    expect(moved).toMatchObject({ x: 4, y: 3, actions: [PULL] });
  });

  test('a price needs the world to have money, and someone to pay', async () => {
    const TOLL = { id: 'toll', label: 'Pay the toll', rule: 'He nods.', price: { amount: 12 } };
    const onHale = { worldId: W, target: 'character', id: 'chr_hale' };
    const onAltar = { worldId: W, target: 'feature', mapId: M, id: 'altar' };
    const offering = (to) => ({ ...TOLL, id: 'offering', price: { amount: 1, to } });
    const altarWith = (to) => ({
      worldId: W,
      mapId: M,
      set: [{ id: 'altar', actions: [offering(to)] }],
    });
    expect(await refused('set_actions', { ...onHale, set: [TOLL] })).toMatch(/set_currency/);
    expect(await refused('set_features', altarWith('chr_hale'))).toMatch(/set_currency/);

    await ok('set_currency', {
      worldId: W,
      coins: [
        { name: 'copper', value: 1 },
        { name: 'silver penny', value: 10 },
      ],
    });
    await ok('set_actions', { ...onHale, set: [TOLL] });
    const read = await ok('get_character', { worldId: W, characterId: 'chr_hale' });
    expect(read.actions.find((a) => a.id === 'toll')).toEqual(TOLL);
    const { price, ...rest } = TOLL;
    for (const [bad, why] of [
      [{ amount: 0 }, /whole number/],
      [{ ...price, to: 'chr_hale' }, /leave out price\.to/],
    ]) {
      const set = [{ ...rest, price: bad }];
      expect(await refused('set_actions', { ...onHale, set })).toMatch(why);
    }

    // On a feature: to someone, by either tool, and kept when it is moved.
    expect(await refused('set_actions', { ...onAltar, set: [offering('chr_no')] })).toMatch(
      /"chr_no" is no character/
    );
    expect(await refused('set_features', altarWith('chr_no'))).toMatch(/"chr_no" is no character/);
    await ok('set_features', altarWith('chr_hale'));
    await ok('set_currency', { worldId: W, coins: null });
    const moved = await ok('set_features', { worldId: W, mapId: M, set: [{ id: 'altar', x: 7 }] });
    expect(moved.features.find((f) => f.id === 'altar').actions).toEqual([offering('chr_hale')]);

    await ok('set_actions', { ...onAltar, remove: ['offering'] });
    await ok('set_actions', { ...onHale, remove: ['toll'] });
  });

  test('a door it requires must be one the map has', async () => {
    const done = await ok('set_actions', {
      worldId: W,
      target: 'character',
      id: 'chr_hale',
      set: [
        {
          id: 'ask-gate',
          label: 'Ask him to open the gate',
          rule: 'Hale unbars it.',
          requires: { door: { map: M, id: 'gate', state: 'open' } },
        },
      ],
    });
    expect(done.added).toEqual(['ask-gate']);
    expect(
      await refused('set_actions', {
        worldId: W,
        target: 'character',
        id: 'chr_hale',
        set: [
          {
            id: 'ask-trapdoor',
            label: 'Ask about the trapdoor',
            rule: 'He shrugs.',
            requires: { door: { map: M, id: 'trapdoor', state: 'open' } },
          },
        ],
      })
    ).toMatch(/requires the door "trapdoor" on/);
  });

  test('set replaces an action of its id whole; remove takes it away; none left clears it', async () => {
    const changed = await ok('set_actions', {
      worldId: W,
      target: 'character',
      id: 'chr_hale',
      set: [{ id: 'bribe', label: 'Slip him a coin', rule: 'He nods.' }],
    });
    expect(changed).toMatchObject({ added: [], changed: ['bribe'], removed: [] });
    const stored = (await doc('characters', 'chr_hale')).actions.find((a) => a.id === 'bribe');
    // As a whole: the earlier category, requires and ap are gone.
    expect(stored).toEqual({ id: 'bribe', label: 'Slip him a coin', rule: 'He nods.' });
    const gone = await ok('set_actions', {
      worldId: W,
      target: 'character',
      id: 'chr_hale',
      remove: ['pull-lever', 'bribe', 'ask-gate'],
    });
    expect(gone.removed).toEqual(['pull-lever', 'bribe', 'ask-gate']);
    expect(await doc('characters', 'chr_hale')).not.toHaveProperty('actions');
    const read = await ok('get_character', { worldId: W, characterId: 'chr_hale' });
    expect(read.actions).toBeUndefined();
  });

  test('an action may carry its crime (L-756), stored and read back; another kind is refused', async () => {
    const steal = {
      id: 'take-offering',
      label: 'Take the offering',
      rule: 'The player pockets the coins on the altar.',
      crime: { law: 'theft from the shrine' },
    };
    await ok('set_actions', { worldId: W, target: 'feature', mapId: M, id: 'altar', set: [steal] });
    const stored = (await ok('get_battle_map', { worldId: W, mapId: M })).features.find(
      (f) => f.id === 'altar'
    ).actions;
    expect(stored).toEqual([{ ...steal, crime: { law: 'theft from the shrine', kind: 'other' } }]);
    expect(
      await refused('set_actions', {
        worldId: W,
        target: 'feature',
        mapId: M,
        id: 'altar',
        set: [{ ...steal, crime: { law: 'arson', kind: 'fire' } }],
      })
    ).toMatch(/kind/);
    await ok('set_actions', {
      worldId: W,
      target: 'feature',
      mapId: M,
      id: 'altar',
      remove: ['take-offering'],
    });
  });
});

describe('what is refused, with its reason', () => {
  const on = (set, extra = {}) => ({
    worldId: W,
    target: 'character',
    id: 'chr_hale',
    set,
    ...extra,
  });
  const ok1 = { id: 'wave', label: 'Wave', rule: 'He waves back.' };

  test('a bad action: nothing written', async () => {
    const before = await doc('characters', 'chr_hale');
    expect(await refused('set_actions', on([{ ...ok1, id: 'Wave It' }]))).toMatch(/id/);
    expect(await refused('set_actions', on([{ ...ok1, label: '' }]))).toMatch(/label/);
    expect(await refused('set_actions', on([{ ...ok1, label: 'x'.repeat(41) }]))).toMatch(/label/);
    expect(await refused('set_actions', on([{ ...ok1, rule: undefined }]))).toMatch(/rule/);
    expect(await refused('set_actions', on([{ ...ok1, category: 'fight' }]))).toMatch(/category/);
    expect(await refused('set_actions', on([{ ...ok1, ap: -1 }]))).toMatch(/ap/);
    expect(await refused('set_actions', on([{ ...ok1, secret: true }]))).toMatch(/secret|unrecog/i);
    expect(await refused('set_actions', on([{ ...ok1, requires: { item: '' } }]))).toMatch(
      /requires|item/
    );
    expect(await refused('set_actions', on([{ ...ok1, requires: { gold: 5 } }]))).toMatch(
      /requires|gold|item|door/
    );
    expect(await doc('characters', 'chr_hale')).toEqual(before);
  });

  test('the same id twice, too many, or something to remove that isn’t there', async () => {
    expect(await refused('set_actions', on([ok1, ok1]))).toMatch(/used twice/);
    const many = Array.from({ length: 13 }, (_, i) => ({ ...ok1, id: `a${i}` }));
    expect(await refused('set_actions', on(many))).toMatch(/12|at most/i);
    expect(await refused('set_actions', on(undefined, { remove: ['nothing'] }))).toMatch(
      /no action "nothing" to remove/
    );
    expect(await refused('set_actions', on(undefined))).toMatch(/something to set or remove/);
  });

  test('a thing that isn’t there, or a feature without its map', async () => {
    expect(
      await refused('set_actions', {
        worldId: W,
        target: 'character',
        id: 'chr_nobody',
        set: [ok1],
      })
    ).toMatch(/no character "chr_nobody"/);
    expect(
      await refused('set_actions', { worldId: W, target: 'feature', id: 'lever', set: [ok1] })
    ).toMatch(/needs its mapId/);
    expect(
      await refused('set_actions', {
        worldId: W,
        target: 'feature',
        mapId: M,
        id: 'throne',
        set: [ok1],
      })
    ).toMatch(/no feature "throne"/);
    expect(await refused('set_actions', { ...on([ok1]), mapId: M })).toMatch(
      /mapId is for a feature only/
    );
  });
});

describe('grading', () => {
  test('a feature with an action meets battleMap.actions, and something to do meets place.actions', async () => {
    const map = await ok('get_battle_map', { worldId: W, mapId: M });
    expect(map.checklist.find((c) => c.id === 'battleMap.actions')).toMatchObject({
      weight: 10,
      bonus: true,
      met: true,
    });
    // A map whose features have none: unmet, with the tool to use.
    await ok('set_actions', {
      worldId: W,
      target: 'feature',
      mapId: M,
      id: 'lever',
      remove: ['pull-lever'],
    });
    const bare = await ok('get_battle_map', { worldId: W, mapId: M });
    expect(bare.checklist.find((c) => c.id === 'battleMap.actions')).toMatchObject({
      met: false,
      progress: 0,
      tool: 'set_actions',
    });
    const shrine = await ok('get_location', { worldId: W, locationId: 'poi_shrine' });
    expect(shrine.checklist.find((c) => c.id === 'place.actions')).toMatchObject({
      weight: 5,
      bonus: true,
      met: true,
    });
    const inn = await ok('get_town', { worldId: W, locationId: 'loc_keep' });
    expect(
      inn.places.find((p) => p.id === 'plc_tavern').missing.map((m) => m.criterion)
    ).not.toContain('place.actions');
  });
});

'use strict';

/**
 * NPC types in the Cartographer connector (planning/npc-types.md §4.1–§4.3;
 * L-751 / #1070), driven by a real MCP client in the Firestore emulator:
 *
 *   - get_world lists the world's types (the built-ins) and its laws;
 *   - set_npc_types renames, hides and adds, refuses what is wrong, checks a
 *     guard's challenge against the world's system (d20 and dice pool), and
 *     won't remove a world's own type while anyone has it;
 *   - add_character and update_character give types and rules, checked;
 *     get_character shows them;
 *   - place_figures gives a group types and rules;
 *   - update_world and update_faction set laws, which get_world and
 *     get_faction show;
 *   - list_work groups the people lacking a type.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest cartographer-mcp-npc-types --verbose"
 */

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.MCP_JWT_SECRET = 'test-signing-secret-cartographer-npc-types';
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
const npcTypes = require('../functions/loom-canon/npc-types');
const { createSystemStore } = require('../functions/loom-canon/systems');

const CANONICAL = 'https://bcoletech.com';
const adminApp = initializeApp({ projectId: 'demo-cartographer-npc-types' }, 'npc-types');
const db = getFirestore(adminApp);
const worlds = () => db.collection('loom_worlds');
const registry = createRegistry();
registry.registerApp(
  'cartographer',
  cartographerApp({
    reader: createFirestoreWorldReader(() => db),
    writer: createFirestoreWorldWriter(() => db),
    systems: createSystemStore(() => db),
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
  client = new Client({ name: 'cartographer-npc-types-test', version: '0.0.0' });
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
const worldDoc = async () => (await worlds().doc(W).get()).data();
const doc = async (collection, id) =>
  (await worlds().doc(W).collection(collection).doc(id).get()).data();

beforeAll(async () => {
  ({ worldId: W } = await ok('create_world', {
    name: 'Saltmere',
    backdrop: { colour: '#101828' },
  }));
  const at = (collection, id, data) =>
    worlds()
      .doc(W)
      .collection(collection)
      .doc(id)
      .set({ id, ...data });
  await at('factions', 'fac_1', { name: 'The Harbour Council', description: 'Merchants.' });
  await at('locations', 'loc_salt', {
    name: 'Saltmere',
    description: 'A harbour town.',
    connections: [],
    npcIds: [],
    factionIds: ['fac_1'],
    geo: { kind: 'settlement', population: 2000 },
  });
  await at('places', 'plc_gull', {
    locationId: 'loc_salt',
    name: 'The Gull',
    kind: 'inn',
    description: 'Low beams and gull feathers.',
    connections: [],
    npcIds: [],
    entrance: { via: ['road'] },
  });
  const made = await ok('set_battle_map', {
    worldId: W,
    name: 'The quay',
    width: 10,
    height: 8,
    entries: [{ id: 'in', x: 1, y: 6 }],
    exits: [{ id: 'out', name: 'the road', x: 0, y: 4, to: 'out' }],
  });
  M = made.map.id;
}, 60000);

describe('get_world', () => {
  test('lists the built-in types and the default laws', async () => {
    const world = await ok('get_world', { worldId: W });
    expect(world.npcTypes.map((t) => t.id)).toEqual(npcTypes.BUILT_IN.map((t) => t.id));
    expect(world.npcTypes.find((t) => t.id === 'guard')).toMatchObject({
      label: 'Guard',
      icon: 'shield',
      interactions: ['way'],
      enforcesLaw: true,
      challenge: { says: 'Stop! In the name of the law.' },
      people: 0,
    });
    expect(world.laws).toEqual({ text: npcTypes.DEFAULT_LAWS, from: 'default' });
  });
});

describe('set_npc_types', () => {
  test('renames, hides and adds; get_world reads them back', async () => {
    const done = await ok('set_npc_types', {
      worldId: W,
      set: {
        guard: {
          label: 'Watch',
          rules: 'The Watch answers to the Harbour Council.',
          challenge: { says: 'Halt, in the Council’s name.', check: { skill: 'Insight' } },
        },
        entertainer: { hidden: true },
        smuggler: {
          custom: true,
          label: 'Smuggler',
          icon: 'anchor',
          interactions: ['rumours'],
          rules: 'Moves goods past the Watch for a price.',
        },
      },
    });
    expect(done.changed).toEqual(['guard', 'entertainer', 'smuggler']);
    expect((await worldDoc()).npcTypes).toEqual({
      guard: {
        label: 'Watch',
        rules: 'The Watch answers to the Harbour Council.',
        challenge: { says: 'Halt, in the Council’s name.', check: { skill: 'Insight' } },
      },
      entertainer: { hidden: true },
      smuggler: {
        custom: true,
        label: 'Smuggler',
        icon: 'anchor',
        interactions: ['rumours'],
        rules: 'Moves goods past the Watch for a price.',
      },
    });
    const world = await ok('get_world', { worldId: W });
    const byId = Object.fromEntries(world.npcTypes.map((t) => [t.id, t]));
    expect(byId.guard).toMatchObject({ label: 'Watch', icon: 'shield', enforcesLaw: true });
    expect(byId.entertainer.hidden).toBe(true);
    expect(byId.smuggler).toMatchObject({ label: 'Smuggler', custom: true, icon: 'anchor' });
  });

  test('refuses what is wrong, and writes nothing', async () => {
    const before = (await worldDoc()).npcTypes;
    expect(
      await refused('set_npc_types', { worldId: W, set: { thief: { label: 'Thief' } } })
    ).toMatch(/mark it custom: true/);
    expect(
      await refused('set_npc_types', { worldId: W, set: { guard: { custom: true } } })
    ).toMatch(/is a built-in type/);
    expect(await refused('set_npc_types', { worldId: W })).toMatch(/Give something/);
    expect((await worldDoc()).npcTypes).toEqual(before);
  });

  test('a guard’s challenge check is held to the world’s system: d20, then dice pool', async () => {
    // The d20 system (the default) has no Notice; the dice pool has no Insight.
    expect(
      await refused('set_npc_types', {
        worldId: W,
        set: { guard: { challenge: { says: 'Halt.', check: { skill: 'Notice' } } } },
      })
    ).toMatch(/guard.challenge.check: the system has no skill "Notice"/);
    await ok('update_world', { worldId: W, systemId: 'pool-scifi' });
    expect(
      await refused('set_npc_types', {
        worldId: W,
        set: { guard: { challenge: { says: 'Halt.', check: { skill: 'Insight' } } } },
      })
    ).toMatch(/no skill "Insight"/);
    await ok('set_npc_types', {
      worldId: W,
      set: {
        guard: {
          label: 'Watch',
          rules: 'The Watch answers to the Harbour Council.',
          challenge: { says: 'Halt, in the Council’s name.', check: { skill: 'Notice' } },
        },
      },
    });
    await ok('update_world', { worldId: W, systemId: 'd20-fantasy' });
  });
});

describe('interactions (L-754)', () => {
  test('a rule is overridden per type, and get_world reads it back', async () => {
    const rule = 'Tells only what the Harbour Council wants told.';
    await ok('set_npc_types', {
      worldId: W,
      set: { innkeeper: { interactionRules: { rumours: rule } } },
    });
    expect((await worldDoc()).npcTypes.innkeeper).toEqual({ interactionRules: { rumours: rule } });
    const world = await ok('get_world', { worldId: W });
    const innkeeper = world.npcTypes.find((t) => t.id === 'innkeeper');
    expect(innkeeper).toMatchObject({
      interactions: ['rumours', 'work'],
      interactionRules: { rumours: rule },
    });
    // Another type shows none.
    expect(world.npcTypes.find((t) => t.id === 'merchant').interactionRules).toBeUndefined();
  });

  test('one has a price, once the world has money, and get_world reads it back (L-762)', async () => {
    const set = { priest: { interactionPrices: { blessing: 10 } } };
    expect(await refused('set_npc_types', { worldId: W, set })).toMatch(/set_currency/);
    await ok('set_currency', { worldId: W, coins: [{ name: 'copper', value: 1 }] });
    await ok('set_npc_types', { worldId: W, set });
    const priced = async (typeId) =>
      (await ok('get_world', { worldId: W })).npcTypes.find((t) => t.id === typeId)
        .interactionPrices;
    expect(await priced('priest')).toEqual({ blessing: 10 });
    expect(await priced('guard')).toBeUndefined();
    expect(
      await refused('set_npc_types', {
        worldId: W,
        set: { priest: { interactionPrices: { blessing: 0.5 } } },
      })
    ).toMatch(/whole number of the smallest coin/);
    await ok('set_npc_types', { worldId: W, remove: ['priest'] });
    await ok('set_currency', { worldId: W, coins: null });
  });

  test('only for an interaction the type offers, as text, and one that exists', async () => {
    const before = (await worldDoc()).npcTypes;
    expect(
      await refused('set_npc_types', {
        worldId: W,
        set: { guard: { interactionRules: { work: 'Hires out.' } } },
      })
    ).toMatch(/guard doesn't offer "work": add it to interactions first/);
    // Offering it in the same call makes it so.
    await ok('set_npc_types', {
      worldId: W,
      set: {
        innkeeper: {
          interactions: ['rumours', 'work', 'way'],
          interactionRules: { way: 'Points to the harbour, and nowhere else.' },
        },
      },
    });
    expect(
      await refused('set_npc_types', {
        worldId: W,
        set: { innkeeper: { interactionRules: { fly: 'x' } } },
      })
    ).toMatch(/fly|interaction/i);
    expect((await worldDoc()).npcTypes.innkeeper.interactions).toEqual(['rumours', 'work', 'way']);
    // Removing the type puts its defaults back, rules included.
    await ok('set_npc_types', { worldId: W, remove: ['innkeeper'] });
    const world = await ok('get_world', { worldId: W });
    expect(world.npcTypes.find((t) => t.id === 'innkeeper')).toMatchObject({
      interactions: ['rumours', 'work'],
    });
    expect(world.npcTypes.find((t) => t.id === 'innkeeper').interactionRules).toBeUndefined();
    void before;
  });
});

describe('people’s types and rules', () => {
  let ada;

  test('add_character gives them, and get_character shows them with their labels', async () => {
    ({ character: ada } = await ok('add_character', {
      worldId: W,
      name: 'Ada Venn',
      description: 'Keeps the Gull.',
      locationId: 'loc_salt',
      placeId: 'plc_gull',
      townPoint: { x: 500, y: 500 },
      types: ['innkeeper', 'smuggler'],
      rules: 'Hides goods in the cellar for the Watch’s enemies.',
    }));
    expect(ada.types).toEqual(['innkeeper', 'smuggler']);
    expect(await doc('characters', ada.id)).toMatchObject({
      types: ['innkeeper', 'smuggler'],
      rules: 'Hides goods in the cellar for the Watch’s enemies.',
    });
    const read = await ok('get_character', { worldId: W, characterId: ada.id });
    expect(read.types).toEqual([
      { id: 'innkeeper', label: 'Innkeeper', icon: 'tankard' },
      { id: 'smuggler', label: 'Smuggler', icon: 'anchor' },
    ]);
    expect(read.rules).toBe('Hides goods in the cellar for the Watch’s enemies.');
    expect(read.checklist.find((c) => c.id === 'character.types').met).toBe(true);
  });

  test('a type the world hasn’t, or hides, is refused', async () => {
    expect(
      await refused('update_character', { worldId: W, characterId: ada.id, types: ['pirate'] })
    ).toMatch(/the world has no type "pirate"/);
    expect(
      await refused('update_character', {
        worldId: W,
        characterId: ada.id,
        types: ['entertainer'],
      })
    ).toMatch(/"entertainer" is hidden in this world/);
  });

  test('update_character changes and clears them', async () => {
    const changed = await ok('update_character', {
      worldId: W,
      characterId: ada.id,
      types: ['innkeeper'],
    });
    expect(changed.updated).toContain('types');
    expect((await doc('characters', ada.id)).types).toEqual(['innkeeper']);
    await ok('update_character', { worldId: W, characterId: ada.id, types: [], rules: null });
    const cleared = await doc('characters', ada.id);
    expect(cleared.types).toBeUndefined();
    expect(cleared.rules).toBeUndefined();
    await ok('update_character', { worldId: W, characterId: ada.id, types: ['smuggler'] });
  });

  test('a world’s own type in use can’t be removed; hiding a used one warns', async () => {
    expect(await refused('set_npc_types', { worldId: W, remove: ['smuggler'] })).toMatch(
      /"smuggler" is still given to 1 \(Ada Venn\)/
    );
    const hidden = await ok('set_npc_types', {
      worldId: W,
      set: { innkeeper: { hidden: true } },
    });
    expect(hidden.warnings).toBeUndefined();
    await ok('update_character', { worldId: W, characterId: ada.id, types: ['merchant'] });
    // A built-in put back as it was.
    await ok('set_npc_types', { worldId: W, remove: ['innkeeper'] });
    const shown = await ok('set_npc_types', { worldId: W, set: { merchant: { hidden: true } } });
    expect(shown.warnings).toEqual([
      'One person still has "merchant", hidden now: it gives them nothing until it is shown again.',
    ]);
    await ok('set_npc_types', { worldId: W, remove: ['merchant'] });
    await ok('set_npc_types', { worldId: W, remove: ['smuggler'] });
    expect((await worldDoc()).npcTypes.smuggler).toBeUndefined();
  });

  test('place_figures gives a group types and rules', async () => {
    const placed = await ok('place_figures', {
      worldId: W,
      mapId: M,
      figures: [
        {
          id: 'watch',
          name: 'Watchman',
          statBlock: { attributes: { STR: 12, DEX: 12, CON: 12, INT: 10, WIS: 10, CHA: 10 } },
          side: 'wary',
          challenge: { says: 'Halt.' },
          types: ['guard'],
          rules: 'Waves through anyone with a Council seal.',
          cells: [
            { x: 2, y: 2 },
            { x: 3, y: 2 },
          ],
        },
      ],
    });
    expect(placed.figures[0]).toMatchObject({
      types: [{ id: 'guard', label: 'Watch', icon: 'shield' }],
      rules: 'Waves through anyone with a Council seal.',
    });
    expect((await doc('battleMaps', M)).figures[0]).toMatchObject({
      types: ['guard'],
      rules: 'Waves through anyone with a Council seal.',
    });
    expect(
      await refused('place_figures', {
        worldId: W,
        mapId: M,
        figures: [
          {
            id: 'crew',
            name: 'Sailor',
            statBlock: { attributes: { STR: 12, DEX: 12, CON: 12, INT: 10, WIS: 10, CHA: 10 } },
            types: ['pirate'],
            cells: [{ x: 4, y: 4 }],
          },
        ],
      })
    ).toMatch(/figures\[0\]\.types: the world has no type "pirate"/);
    // The world's guard row counts the group.
    const world = await ok('get_world', { worldId: W });
    expect(world.npcTypes.find((t) => t.id === 'guard').people).toBe(1);
  });
});

describe('laws', () => {
  test('the world’s, then a realm’s over them; "" clears', async () => {
    await ok('update_world', { worldId: W, laws: 'No blades drawn in the market.' });
    expect((await worldDoc()).laws).toBe('No blades drawn in the market.');
    expect((await ok('get_world', { worldId: W })).laws).toEqual({
      text: 'No blades drawn in the market.',
      from: 'world',
    });
    expect((await ok('get_faction', { worldId: W, factionId: 'fac_1' })).laws).toMatchObject({
      from: 'world',
    });
    const set = await ok('update_faction', {
      worldId: W,
      factionId: 'fac_1',
      laws: 'Smuggling is hanged at the harbour mouth.',
    });
    expect(set.updated).toContain('laws');
    expect((await ok('get_faction', { worldId: W, factionId: 'fac_1' })).laws).toEqual({
      text: 'Smuggling is hanged at the harbour mouth.',
      from: 'realm',
      factionId: 'fac_1',
    });
    await ok('update_faction', { worldId: W, factionId: 'fac_1', laws: '' });
    expect((await doc('factions', 'fac_1')).laws).toBeUndefined();
    await ok('update_world', { worldId: W, laws: '' });
    expect((await worldDoc()).laws).toBeUndefined();
    expect((await ok('get_world', { worldId: W })).laws.from).toBe('default');
  });
});

describe('the work list', () => {
  test('people without a type are grouped, with how to type them', async () => {
    await ok('add_character', {
      worldId: W,
      name: 'Bram Tull',
      description: 'A dock hand.',
      locationId: 'loc_salt',
      townPoint: { x: 400, y: 400 },
    });
    const work = await ok('list_work', { worldId: W, need: 'types', limit: 50 });
    const group = work.items.find((i) => i.criterion === 'character.types');
    expect(group).toMatchObject({ need: 'types', tool: 'update_character' });
    expect(group.entities.map((e) => e.name)).toContain('Bram Tull');
    expect(work.howTo.types).toMatch(/update_character with types/);
  });
});

'use strict';

/**
 * Items in the world over MCP (planning/inventory.md §4.4, §4.5; L-773 /
 * #1107), driven by a real MCP client through /mcp/cartographer against the
 * Firestore emulator, under both built-in systems: items on a map
 * (set_map_items) and in a container (set_objects), hidden (set_hidden), what
 * a character, a group of figures and a stat block carry, all read back and
 * seen in view_image; ids not in the catalog, owners who aren't there and a
 * unique item in two places refused, with nothing written; an item that is
 * placed can't be taken out of the catalog.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest cartographer-mcp-placed --verbose"
 */

const PROJECT = 'demo-cartographer-placed';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.MCP_JWT_SECRET = 'test-signing-secret-cartographer-placed';
delete process.env.FUNCTIONS_EMULATOR;
delete process.env.OLYMPUS_ORIGIN;

// The admin app, as the Cloud Functions start it.
const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
require('../functions/index');

const path = require('path');
const express = require('express');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
  StreamableHTTPClientTransport,
} = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);

const loomCanon = require('../functions/loom-canon');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const { defaultSheet } = require('../functions/loom-canon/sheets');
const { cartographerApp } = require('../functions/mcp/apps/cartographer');
const { createFirestoreWorldReader } = require('../functions/mcp/apps/cartographer/reader');
const { createFirestoreWorldWriter } = require('../functions/mcp/apps/cartographer/writer');
const { createRegistry } = require('../functions/mcp/registry');
const { handleAppRequest } = require('../functions/mcp/app-server');
const { signAccessToken } = require('../functions/mcp/oauth/tokens');
const { createInMemoryStore } = require('../functions/mcp/oauth/store');
const { createInMemoryAuditLog } = require('../functions/mcp/audit');

const CANONICAL = 'https://bcoletech.com';
const AUD = `${CANONICAL}/mcp/cartographer`;
const BUILDER = 'builder-001';

const db = getFirestore();
const worlds = () => db.collection('loom_worlds');
const registry = createRegistry();
registry.registerApp(
  'cartographer',
  cartographerApp({
    reader: createFirestoreWorldReader(() => db),
    writer: createFirestoreWorldWriter(() => db),
    systems: { get: async (id) => BUILT_IN[id] || null },
  })
);
const oauthStore = createInMemoryStore();
const audit = createInMemoryAuditLog();

let server;
let client;

async function ok(name, args) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`${name} failed: ${result.content[0].text}`);
  return result.structuredContent;
}
async function refused(name, args) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError).toBe(true);
  return result.content[0].text;
}
const loaded = (worldId) => loomCanon.loadWorld(worldId, { db, playableOnly: false });

beforeAll(async () => {
  await db.recursiveDelete(worlds());
  const app = express();
  app.use(express.json());
  app.all('/mcp/:appId', (req, res) =>
    handleAppRequest(req, res, {
      registry,
      appId: req.params.appId,
      getGrant: (grantId) => oauthStore.getGrant(grantId),
      audit,
    })
  );
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  oauthStore._debug.grants.set('grant-builder', {
    grantId: 'grant-builder',
    uid: BUILDER,
    appId: 'cartographer',
    revoked: false,
  });
  const token = signAccessToken({
    uid: BUILDER,
    audience: AUD,
    scope: 'mcp:cartographer',
    issuer: CANONICAL,
    grantId: 'grant-builder',
  });
  client = new Client({ name: 'cartographer-placed-test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${server.address().port}/mcp/cartographer`),
      { requestInit: { headers: { Authorization: `Bearer ${token}` } } }
    )
  );
});

afterAll(async () => {
  await client.close();
  await new Promise((resolve) => server.close(resolve));
  await db.recursiveDelete(worlds());
  functionsTest.cleanup();
});

describe.each(Object.keys(BUILT_IN))('items placed in a world under %s', (systemId) => {
  let W;
  let M;
  let locationId;
  // A stat block's numbers, by the system's own attributes.
  const statBlock = { attributes: defaultSheet(BUILT_IN[systemId]).attributes };
  const on = (tool, args) => ok(tool, { worldId: W, ...args });
  const no = (tool, args) => refused(tool, { worldId: W, ...args });
  const version = async () => (await worlds().doc(W).get()).data().canonVersion;
  const CHEST = { id: 'chest', kind: 'chest', name: 'the chest', at: [7.5, 22.5], size: [3, 2] };

  beforeAll(async () => {
    ({ worldId: W } = await ok('create_world', { name: `Placed ${systemId}` }));
    await on('update_world', { systemId });
    const { added } = await on('add_locations', {
      locations: [
        { name: 'Port', kind: 'poi', description: 'A port.', markerType: 'fort', x: 100, y: 100 },
      ],
    });
    locationId = added[0].id;
    await on('add_items', {
      items: [
        { id: 'key', name: 'Brass Key', kind: 'key', unique: true },
        { id: 'coin', name: 'Silver Coin', kind: 'treasure', stackable: true, value: 1 },
        { id: 'letter', name: 'Sealed Letter', kind: 'document', text: 'Meet me at the mill.' },
      ],
    });
    const { map } = await on('set_battle_map', {
      name: 'The vault',
      width: 12,
      height: 8,
      entries: [{ id: 'in', x: 1, y: 6 }],
      exits: [{ id: 'out', name: 'the stair', x: 0, y: 4, to: 'out' }],
    });
    M = map.id;
    await on('set_ground', {
      mapId: M,
      set: [{ id: 'floor', material: 'stone', shape: { rect: { x: 0, y: 0, w: 60, h: 40 } } }],
    });
  });

  test('on a map, one hidden, and in a container, read back with their names', async () => {
    const done = await on('set_map_items', {
      mapId: M,
      set: [
        { itemId: 'coin', qty: 12, at: [22, 22] },
        { id: 'note', itemId: 'letter', at: [40, 30] },
        { id: 'lamp', soft: { name: 'a cracked lamp' }, at: [42, 12] },
      ],
    });
    expect(done).toMatchObject({ list: 'items', added: ['item-1', 'note', 'lamp'] });
    await on('set_hidden', { mapId: M, set: [{ id: 'note', dc: 12 }] });
    await on('set_objects', {
      mapId: M,
      set: [{ ...CHEST, container: { contents: 'straw', items: [{ itemId: 'key' }] } }],
    });
    const map = await on('get_battle_map', { mapId: M });
    expect(map.items).toMatchObject([
      { id: 'item-1', name: 'Silver Coin', qty: 12, square: { x: 4, y: 4 } },
      { id: 'note', name: 'Sealed Letter', hidden: true },
      { id: 'lamp', soft: { name: 'a cracked lamp' } },
    ]);
    expect(map.containers).toMatchObject([
      { id: 'chest', items: [{ id: 'c1', itemId: 'key', name: 'Brass Key' }] },
    ]);
    const { geometry } = await on('get_geometry', { mapId: M, lists: ['items'] });
    expect(geometry.items.map((i) => i.id)).toEqual(['item-1', 'note', 'lamp']);
  });

  test('view_image marks them, and what a chest holds', async () => {
    const result = await client.callTool({
      name: 'view_image',
      arguments: { worldId: W, of: 'battleMap', id: M },
    });
    expect(result.isError).toBeFalsy();
    const of = (id) => result.structuredContent.markers.find((m) => m.id === id);
    expect(of('item-1')).toMatchObject({ type: 'item', name: 'Silver Coin × 12' });
    expect(of('note')).toMatchObject({ of: 'items', name: 'Sealed Letter', dc: 12 });
    expect(of('chest')).toMatchObject({ holds: ['Brass Key'] });
  });

  test('carried by a character, a stat block and a group of figures', async () => {
    await on('set_stat_block', {
      id: 'guard',
      name: 'Guard',
      statBlock,
      carries: [{ itemId: 'coin', qty: 3 }],
    });
    // Set again without it, it is kept; the picture's way.
    await on('set_stat_block', { id: 'guard', name: 'Town guard', statBlock });

    const guard = async () => (await loaded(W)).statBlocks.guard;
    expect(await guard()).toMatchObject({
      name: 'Town guard',
      carries: [{ id: 'c1', itemId: 'coin', qty: 3 }],
    });

    const { character } = await on('add_character', {
      name: 'Odo',
      description: 'A keeper.',
      locationId,
      statBlock: 'guard',
    });
    const odo = () => on('get_character', { characterId: character.id });
    expect(await odo()).toMatchObject({
      carries: [{ itemId: 'coin', qty: 3, name: 'Silver Coin' }],
      carriesFrom: 'statBlock',
    });
    await on('update_character', {
      characterId: character.id,
      carries: [{ itemId: 'letter' }, { soft: { name: 'a pipe' } }],
    });
    expect((await odo()).carries.map((e) => e.id)).toEqual(['c1', 'c2']);
    expect(await odo()).not.toHaveProperty('carriesFrom');
    await on('update_character', { characterId: character.id, carries: [] });
    expect((await odo()).carries).toEqual([]);
    await on('update_character', { characterId: character.id, carries: null });
    expect((await odo()).carriesFrom).toBe('statBlock');

    await on('place_figures', {
      mapId: M,
      figures: [
        {
          id: 'raiders',
          name: 'Raider',
          statBlock,
          cells: [{ x: 8, y: 2 }],
          carries: [{ itemId: 'coin' }],
        },
        { id: 'watch', name: 'Guard', cells: [{ x: 9, y: 2 }], statBlock: 'guard' },
      ],
    });
    const map = await on('get_battle_map', { mapId: M });
    const rows = JSON.stringify(map.figures);
    expect(rows).toContain('"carriesFrom":"statBlock"');
    const world = await loaded(W);
    expect(world.battleMaps[M].figures[0].carries).toEqual([{ id: 'c1', itemId: 'coin' }]);
    // The group owns what lies there: a real owner; someone who isn't there isn't.
    await on('set_map_items', { mapId: M, set: [{ id: 'item-1', owner: 'raiders' }] });
  });

  test('refused, with why, and nothing written', async () => {
    const before = await version();
    const item = (fields) => ({ mapId: M, set: [{ at: [5, 5], ...fields }] });
    expect(await no('set_map_items', item({ itemId: 'nope' }))).toMatch(/no item "nope"/);
    expect(await no('set_map_items', item({}))).toMatch(/one of them/);
    expect(await no('set_map_items', item({ itemId: 'coin', at: [500, 5] }))).toBeTruthy();
    expect(await no('set_map_items', item({ itemId: 'coin', owner: 'chr_none' }))).toMatch(
      /no character, realm/
    );
    // One brass key, and it is in the chest.
    expect(await no('set_map_items', item({ itemId: 'key' }))).toMatch(
      /There is one Brass Key: it would be on The vault and in "the chest" on The vault/
    );
    expect(
      await no('set_objects', {
        mapId: M,
        set: [{ ...CHEST, container: { items: [{ itemId: 'nope' }] } }],
      })
    ).toMatch(/no item "nope"/);
    expect(
      await no('add_character', {
        name: 'Ann',
        description: 'A cook.',
        locationId,
        carries: [{ itemId: 'key' }],
      })
    ).toMatch(/There is one Brass Key/);
    expect(
      await no('set_stat_block', {
        id: 'guard',
        name: 'Guard',
        statBlock,
        carries: [{ itemId: 'key' }],
      })
    ).toMatch(/There is one Brass Key/);
    expect(
      await no('place_figures', {
        mapId: M,
        figures: [
          { id: 'r', name: 'R', statBlock, cells: [{ x: 8, y: 2 }], carries: [{ itemId: 'nope' }] },
        ],
      })
    ).toMatch(/no item "nope"/);
    expect(await no('update_item', { itemId: 'coin', unique: true })).toBeTruthy();
    expect(await no('update_world', { startingItems: [{ itemId: 'key' }] })).toMatch(
      /There is one Brass Key/
    );
    expect(await version()).toBe(before);
  });

  test('what is placed stays in the catalog until it is taken away', async () => {
    const retire = { type: 'item', id: 'key' };
    expect(await no('retire_entity', retire)).toMatch(/in "the chest" on The vault/);
    const { items } = await on('list_items', {});
    expect(items.find((i) => i.id === 'key').placed).toBe(1);
    await on('set_objects', { mapId: M, set: [{ ...CHEST, container: { contents: 'straw' } }] });
    await on('retire_entity', retire);
  });
});

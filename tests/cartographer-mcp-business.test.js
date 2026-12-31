'use strict';

/**
 * Traders over MCP (planning/businesses.md §4.2; L-781 / #1149), driven by a
 * real MCP client through /mcp/cartographer against the Firestore emulator,
 * under the d20 and the dice-pool built-ins: a shop filled in, changed, read
 * back and taken away, for a character and for figures with no name; what
 * won't do refused with nothing written; what other tools do to a shop; and
 * the work list naming what is missing.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest cartographer-mcp-business --verbose"
 */

const PROJECT = 'demo-cartographer-business';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.MCP_JWT_SECRET = 'test-signing-secret-cartographer-business';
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
const grading = require('../functions/loom-canon/grading');
const sheets = require('../functions/loom-canon/sheets');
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
  await db.recursiveDelete(db.collection('studio_images'));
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
  client = new Client({ name: 'cartographer-business-test', version: '0.0.0' });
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

describe.each(['d20-fantasy', 'pool-scifi'])('shops under %s', (systemId) => {
  const attributes = sheets.defaultSheet(BUILT_IN[systemId]).attributes;
  let worldId;
  let map;
  let odo;
  let ids;

  beforeEach(async () => {
    ({ worldId } = await ok('create_world', { name: `Trade ${systemId}` }));
    await ok('update_world', { worldId, systemId });
    await ok('set_currency', {
      worldId,
      coins: [
        { name: 'copper', value: 1 },
        { name: 'penny', value: 10 },
      ],
    });
    await ok('add_items', {
      worldId,
      items: [
        { id: 'ale', name: 'Ale', kind: 'consumable', value: 2, stackable: true },
        { id: 'wool', name: 'Wool', kind: 'trade-goods', value: 20, stackable: true },
        { id: 'sword', name: 'Sword', kind: 'weapon', value: 300 },
        { id: 'relic', name: 'Relic', kind: 'treasure', value: 900, unique: true },
      ],
    });
    const { added } = await ok('add_locations', {
      worldId,
      locations: ['Ayle', 'Bree', 'Mill'].map((name, i) => ({
        name,
        kind: 'settlement',
        description: `${name}, a place by the water.`,
        x: 100 + 100 * i,
        y: 100,
        population: 500,
      })),
    });
    const [ayle, bree, mill] = added.map((l) => l.id);
    await ok('connect_locations', { worldId, fromId: ayle, toId: bree, via: 'sea' });
    await ok('connect_locations', { worldId, fromId: ayle, toId: mill, via: 'road' });
    ids = { ayle, bree, mill };
    map = 'bm_square';
    await worlds()
      .doc(worldId)
      .collection('battleMaps')
      .doc(map)
      .set({
        id: map,
        name: 'The square',
        width: 8,
        height: 8,
        entries: [{ id: 'in', x: 0, y: 0 }],
        exits: [],
        features: [],
        figures: [],
        generic: null,
      });
    await worlds()
      .doc(worldId)
      .collection('places')
      .doc('plc_square')
      .set({
        id: 'plc_square',
        name: 'The square',
        kind: 'market',
        locationId: ayle,
        description: 'Stalls.',
        connections: [],
        npcIds: [],
        battleMap: { mapId: map },
      });
    odo = (
      await ok('add_character', {
        worldId,
        name: 'Odo Pell',
        description: 'A landlord.',
        locationId: ayle,
        types: ['innkeeper'],
        townPoint: { x: 500, y: 500 },
      })
    ).character.id;
    await stalls();
  });

  const stalls = (more = {}) =>
    ok('place_figures', {
      worldId,
      mapId: map,
      figures: [
        {
          id: 'stall',
          name: 'Stallholder',
          side: 'neutral',
          statBlock: { attributes },
          cells: [
            { x: 3, y: 3 },
            { x: 4, y: 3 },
          ],
          ...more,
        },
      ],
    });
  const set = (args) => ok('set_business', { worldId, target: 'character', id: odo, ...args });
  const no = (args) => refused('set_business', { worldId, target: 'character', id: odo, ...args });
  const shopOf = async () => (await loaded(worldId)).characters[odo].business;

  test('filled in from a type, looked over, read back and taken away', async () => {
    const made = await set({ fromDefaults: true });
    expect(made).toMatchObject({
      name: 'Odo Pell',
      business: {
        kind: 'tavern',
        stock: [{ itemId: 'ale', name: 'Ale', qty: 10, price: 2, restock: 'daily' }],
        services: [{ id: 'room', kind: 'room', price: 10, costs: '1 penny' }],
        hours: { open: 10, close: 2 },
        hoursFrom: 'kind',
      },
      chose: { kind: 'tavern', from: 'their type is innkeeper' },
    });
    expect(made.chose.notes.join(' ')).toMatch(/look the stock over/);
    // Refined: what is given replaces what it had, and the rest stays.
    await set({
      name: 'The Drowned Rat',
      markup: 1.5,
      stock: [
        { itemId: 'ale', qty: 20 },
        { itemId: 'relic', qty: 1, price: 50 },
      ],
    });
    const { business } = await ok('get_character', { worldId, characterId: odo });
    expect(business).toMatchObject({
      name: 'The Drowned Rat',
      stock: [
        { itemId: 'ale', qty: 20, price: 3, costs: '3 coppers', restock: 'daily' },
        { itemId: 'relic', price: 50, ownPrice: true, restock: null },
      ],
      markup: 1.5,
      buyShare: 0.5,
      services: [{ id: 'room' }],
    });
    expect(business.misfits).toBeUndefined();
    // Said again, nothing changes.
    expect((await set({ markup: 1.5 })).changed).toBe(false);
    expect((await set({ remove: true })).business).toBeNull();
    expect(await shopOf()).toBeUndefined();
    expect(await ok('get_character', { worldId, characterId: odo })).not.toHaveProperty('business');
  });

  test('stallholders with no name have a shop, kept when they are placed again', async () => {
    const at = { target: 'figure', id: `${map}/stall` };
    const made = await set({ ...at, fromDefaults: true });
    expect(made.business).toMatchObject({
      kind: 'market',
      stock: [{ itemId: 'ale' }, { itemId: 'wool' }],
    });
    expect(made.chose.from).toBe('The square is a market');
    const figures = async () => (await ok('get_battle_map', { worldId, mapId: map })).figures;
    expect((await figures())[0].business).toMatchObject({ kind: 'market', hoursFrom: 'kind' });
    await stalls({ name: 'Trader' });
    expect((await figures())[0]).toMatchObject({ name: 'Trader', business: { kind: 'market' } });
    // Each of the two would have the one relic.
    expect(await no({ ...at, stock: [{ itemId: 'relic', qty: 1 }] })).toMatch(/There is one Relic/);
    expect(await no({ ...at, id: `${map}/nobody`, till: 5 })).toMatch(
      /no group of figures "nobody"/
    );
    await set({ ...at, remove: true });
    expect((await figures())[0].business).toBeUndefined();
  });

  test('what won’t do is refused with why, and nothing is written', async () => {
    expect(await no({ markup: 2 })).toMatch(/no shop yet: give its kind/);
    expect(await no({})).toMatch(/Nothing to set/);
    const kind = 'tavern';
    expect(await no({ kind, stock: [{ itemId: 'copper', qty: 5 }] })).toMatch(/Copper is money/);
    expect(await no({ kind, stock: [{ itemId: 'spoon', qty: 5 }] })).toMatch(/no item "spoon"/);
    expect(await no({ kind, stock: [{ itemId: 'ale', qty: 5, price: 1.5 }] })).toMatch(
      /price must be a whole amount/
    );
    const sail = (to) => ({
      kind,
      services: [{ id: 'sail', kind: 'passage', label: 'Passage', price: 30, to }],
    });
    expect(await no(sail(ids.mill))).toMatch(/no sea route reaches Mill from Ayle/);
    expect(await shopOf()).toBeUndefined();
    await set(sail(ids.bree));
    expect((await shopOf()).services[0].to).toBe(ids.bree);
    // A place taken off the map is sailed to no more.
    await ok('retire_entity', { worldId, type: 'location', id: ids.bree });
    expect((await shopOf()).services).toEqual([]);
  });

  test('a world with no money refuses a shop, and one that loses it says who waits', async () => {
    await set({ kind: 'tavern', stock: [{ itemId: 'ale', qty: 5 }] });
    const none = await ok('set_currency', { worldId, coins: null });
    expect(none.warnings.join(' ')).toMatch(/Nobody trades without money.*Odo Pell/);
    expect(await no({ markup: 2 })).toMatch(/has no money.*set_currency/);
    expect(await no({ fromDefaults: true })).toMatch(/has no money/);
    const { traders } = await ok('list_work', { worldId });
    expect(traders.traders[0].misfits[0]).toMatch(/has no money/);
  });

  test('the other tools keep a shop right', async () => {
    await set({ kind: 'smithy', stock: [{ itemId: 'sword', qty: 1 }], till: 100 });
    const sword = { worldId, itemId: 'sword' };
    expect(await refused('update_item', { ...sword, value: null })).toMatch(
      /Odo Pell's shop: .*Sword is worth nothing/
    );
    await ok('update_item', { ...sword, value: 400 });
    expect(await refused('retire_entity', { worldId, type: 'item', id: 'sword' })).toMatch(
      /for sale from Odo Pell/
    );
    expect(
      await refused('set_currency', {
        worldId,
        coins: [
          { name: 'copper', value: 1 },
          { name: 'blade', value: 400, itemId: 'sword' },
        ],
      })
    ).toMatch(/Sword is money/);
  });

  test('the work list names the places that want a trader, and the shops with nothing to sell', async () => {
    const all = async () => await ok('list_work', { worldId, need: 'traders', limit: 100 });
    const world = await loaded(worldId);
    expect(grading.gradePlace(world, world.places.plc_square).criteria).toContainEqual(
      expect.objectContaining({ id: 'place.trader', met: false, tool: 'set_business' })
    );
    expect(grading.gradeLocation(world, world.locations[ids.ayle]).criteria).toContainEqual(
      expect.objectContaining({ id: 'settlement.traders', met: false, have: 0, want: 1 })
    );
    expect((await all()).howTo.traders).toMatch(/set_business/);
    expect((await all()).traders).toBeUndefined();
    await set({ kind: 'shop' });
    expect((await all()).traders).toEqual({
      total: 1,
      tool: 'set_business',
      traders: [{ target: 'character', id: odo, name: 'Odo Pell', nothingToSell: true }],
    });
    await set({ kind: 'tavern', stock: [{ itemId: 'ale', qty: 5 }] });
    expect((await all()).traders).toBeUndefined();
  });
});

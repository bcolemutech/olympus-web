'use strict';

/**
 * A world's money over MCP (planning/currency.md §4.1; L-761 / #1134), driven
 * by a real MCP client through /mcp/cartographer against the Firestore
 * emulator, under the d20 and the dice-pool built-ins: coins made and read
 * back, one taken over from an item already placed, what won't do refused,
 * the item tools leaving coins alone, and money taken away again.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest cartographer-mcp-currency --verbose"
 */

const PROJECT = 'demo-cartographer-currency';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.MCP_JWT_SECRET = 'test-signing-secret-cartographer-currency';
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
  client = new Client({ name: 'cartographer-currency-test', version: '0.0.0' });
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

const COINS = [
  { name: 'gold crown', value: 200, weight: 0.02 },
  { name: 'copper', value: 1, plural: 'coppers' },
  { name: 'silver penny', value: 10, description: 'A king on one side.' },
];
const itemsOf = async (worldId) => (await loaded(worldId)).items;
const newWorld = async (systemId, name) => {
  const { worldId } = await ok('create_world', { name });
  await ok('update_world', { worldId, systemId });
  return worldId;
};

describe.each(['d20-fantasy', 'pool-scifi'])('money under %s', (systemId) => {
  let worldId;
  beforeEach(async () => {
    worldId = await newWorld(systemId, `Mint ${systemId}`);
  });

  test('a world without any says so, and can’t start anyone with some', async () => {
    expect((await ok('get_world', { worldId })).currency).toBeNull();
    expect((await loaded(worldId)).currency).toBeNull();
    expect(await refused('set_currency', { worldId, starting: 5 })).toMatch(/no currency yet/);
    expect(await refused('set_currency', { worldId })).toMatch(/Nothing to change/);
  });

  test('coins are made as items, the largest first, with the starting money in words', async () => {
    const done = await ok('set_currency', { worldId, coins: COINS, starting: 234 });
    expect(done.added).toEqual(['gold-crown', 'copper', 'silver-penny']);
    const { currency } = await ok('get_world', { worldId });
    expect(currency).toEqual({
      coins: [
        {
          itemId: 'gold-crown',
          name: 'gold crown',
          plural: 'gold crowns',
          value: 200,
          weight: 0.02,
        },
        {
          itemId: 'silver-penny',
          name: 'silver penny',
          plural: 'silver pennies',
          value: 10,
          weight: 0,
        },
        { itemId: 'copper', name: 'copper', plural: 'coppers', value: 1, weight: 0 },
      ],
      starting: 234,
      startingCoins: '1 gold crown, 3 silver pennies, 4 coppers',
    });
    expect((await itemsOf(worldId))['silver-penny']).toMatchObject({
      name: 'Silver penny',
      kind: 'coin',
      value: 10,
      stackable: true,
      description: 'A king on one side.',
    });
    expect(await ok('list_items', { worldId, kind: 'coin' })).toMatchObject({ count: 3 });
    expect((await ok('list_items', { worldId, misfits: true })).count).toBe(0);
    // Said again, nothing changes; the starting money alone can.
    expect((await ok('set_currency', { worldId, coins: COINS })).changed).toBe(false);
    const more = await ok('set_currency', { worldId, starting: 10 });
    expect(more.currency).toMatchObject({ starting: 10, startingCoins: '1 silver penny' });
    expect(more.currency.coins).toHaveLength(3);
  });

  test('what won’t do is refused with why, and nothing is written', async () => {
    const no = (coins, starting) => refused('set_currency', { worldId, coins, starting });
    const one = COINS[1];
    expect(await no([{ name: 'groat', value: 4 }])).toMatch(/smallest coin is worth 1/);
    expect(await no([one, { name: 'groat', value: 1.5 }])).toMatch(/whole number, 1 or more/);
    expect(await no([one, { name: 'groat', value: 0 }])).toMatch(/whole number, 1 or more/);
    expect(await no([one, { name: 'groat', value: 1 }])).toMatch(/worth the same/);
    expect(await no([one, { name: 'groat', value: 4 }, { name: 'bob', value: 6 }])).toMatch(
      /bob \(6\) isn't a whole number of groats \(4\)/
    );
    expect(await no([one, { name: 'Copper', value: 5 }])).toMatch(/Two coins are called/);
    expect(await no([one], -1)).toMatch(/starting must be/);
    // A coin without a value doesn't reach the check.
    expect(await no([{ name: 'groat' }])).toMatch(/value/);
    expect(await itemsOf(worldId)).toEqual({});
    expect((await loaded(worldId)).currency).toBeNull();
  });

  test('an item already placed becomes a coin where it is, and treasure again after', async () => {
    await ok('add_items', {
      worldId,
      items: [
        { id: 'old-penny', name: 'Stapland penny', kind: 'treasure', stackable: true, weight: 0.1 },
        { id: 'purse', name: 'Purse', kind: 'other', capacity: 3 },
      ],
    });
    await ok('set_stat_block', {
      worldId,
      id: 'townsfolk',
      name: 'Townsfolk',
      statBlock: { attributes: sheets.defaultSheet(BUILT_IN[systemId]).attributes },
      carries: [{ itemId: 'old-penny', qty: 4 }],
    });
    const image = { imageId: 'img_0123456789abcdef', version: 1 };
    await worlds().doc(worldId).collection('items').doc('old-penny').update({ image });

    // By its name alone it would be a second one: told how to take it over.
    expect(
      await refused('set_currency', { worldId, coins: [{ name: 'Stapland penny', value: 1 }] })
    ).toMatch(/give itemId "old-penny"/);
    expect(
      await refused('set_currency', {
        worldId,
        coins: [{ name: 'purse', value: 1, itemId: 'purse' }],
      })
    ).toMatch(/only money: it has no capacity/);

    const penny = { name: 'penny', value: 1, itemId: 'old-penny' };
    const done = await ok('set_currency', {
      worldId,
      coins: [penny, { name: 'shilling', value: 12 }],
    });
    expect(done.added).toEqual(['shilling']);
    expect(done.currency.coins[1]).toMatchObject({ itemId: 'old-penny', plural: 'pennies' });
    expect((await itemsOf(worldId))['old-penny']).toMatchObject({
      name: 'Stapland penny',
      kind: 'coin',
      value: 1,
      weight: 0.1,
      image,
    });
    const { items } = await ok('list_items', { worldId, itemIds: ['old-penny'] });
    expect(items[0].placed).toEqual([{ where: 'carried by the stat block Townsfolk', qty: 4 }]);

    // The shilling left out is worth what it was, and is money no longer.
    const less = await ok('set_currency', { worldId, coins: [penny] });
    expect(less.nowTreasure).toEqual([{ id: 'shilling', name: 'Shilling' }]);
    expect((await itemsOf(worldId)).shilling).toMatchObject({ kind: 'treasure', value: 12 });
    const none = await ok('set_currency', { worldId, coins: null });
    expect(none.currency).toBeNull();
    expect((await itemsOf(worldId))['old-penny'].kind).toBe('treasure');
    expect((await loaded(worldId)).currency).toBeNull();
  });

  test('the item tools leave what makes a coin money alone', async () => {
    await ok('set_currency', { worldId, coins: COINS });
    const elsewhere = /set with set_currency/;
    expect(
      await refused('add_items', { worldId, items: [{ name: 'Groat', kind: 'coin', value: 4 }] })
    ).toMatch(elsewhere);
    const coin = { worldId, itemId: 'silver-penny' };
    expect(await refused('update_item', { ...coin, value: 12 })).toMatch(elsewhere);
    expect(await refused('update_item', { ...coin, value: null })).toMatch(elsewhere);
    expect(await refused('update_item', { ...coin, kind: 'treasure' })).toMatch(elsewhere);
    expect(await refused('update_item', { ...coin, stackable: false })).toMatch(/stackable/);
    expect(await refused('update_item', { ...coin, slot: 'ring' })).toMatch(/only money/);
    await ok('update_item', { ...coin, name: 'Marcher penny', weight: 0.05 });
    expect((await ok('get_world', { worldId })).currency.coins[1]).toMatchObject({
      name: 'silver penny',
      weight: 0.05,
    });
    expect(await refused('retire_entity', { worldId, type: 'item', id: 'silver-penny' })).toMatch(
      elsewhere
    );
    await ok('add_items', { worldId, items: [{ name: 'Ring', kind: 'treasure', value: 40 }] });
    expect(
      await refused('update_item', { worldId, itemId: 'ring', kind: 'coin', stackable: true })
    ).toMatch(elsewhere);

    // Another world's money doesn't come with its items.
    const to = await newWorld(systemId, 'Abroad');
    const { copied, skipped } = await ok('copy_items', { worldId: to, fromWorldId: worldId });
    expect(copied.map((i) => i.id)).toEqual(['ring']);
    expect(skipped).toHaveLength(3);
    expect(skipped[0].why).toMatch(/a coin there/);
  });
});

'use strict';

/**
 * A world's catalog of items over MCP (planning/inventory.md §4.5; L-771 /
 * #1105), driven by a real MCP client through /mcp/cartographer against the
 * Firestore emulator, under the d20 and the dice-pool built-ins: a sword,
 * armour, arrows, a potion, a key, a letter and a bag added and read back; a
 * weapon whose formula names what the system lacks refused; the carrying
 * limit, kinds and starting gear; items changed, taken away, and copied to a
 * world of the other system with what doesn't fit named.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest cartographer-mcp-items --verbose"
 */

const PROJECT = 'demo-cartographer-items';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.MCP_JWT_SECRET = 'test-signing-secret-cartographer-items';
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
  client = new Client({ name: 'cartographer-items-test', version: '0.0.0' });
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

const images = () => db.collection('studio_images');

const D20 = 'd20-fantasy';
const POOL = 'pool-scifi';
const TERMS = {
  [D20]: {
    sword: {
      reach: 1,
      attack: '1d20 + mod(STR) + 2',
      damage: '1d8 + mod(STR)',
      type: 'slashing',
    },
    shot: {
      range: { normal: 16, long: 64 },
      attack: '1d20 + mod(DEX) + 2',
      damage: '1d6',
      type: 'piercing',
    },
    armour: { Armour: 4 },
    heals: '2d4 + 2',
    limit: '15 * STR',
  },
  [POOL]: {
    sword: { reach: 1, attack: 'count((Body + Melee)d10, >= 7)', damage: '1d3', type: 'kinetic' },
    shot: {
      range: { normal: 10, long: 30 },
      attack: 'count((Reflex + Shooting)d10, >= 7)',
      damage: '1d3',
      type: 'energy',
    },
    armour: { defence: '1' },
    heals: 2,
    limit: '20 + 10 * Body',
  },
};
// The seven things of the acceptance criteria, and a bow for the arrows.
const gear = (systemId) => {
  const terms = TERMS[systemId];
  return [
    { name: 'Longsword', kind: 'weapon', weight: 3, slot: 'main-hand', attack: terms.sword },
    // Named before the arrows it uses: they are checked together.
    {
      name: 'Hunting Bow',
      kind: 'weapon',
      weight: 2,
      slot: 'main-hand',
      hands: 2,
      attack: terms.shot,
      ammo: 'arrows',
    },
    { name: 'Chain Shirt', kind: 'armour', weight: 20, slot: 'body', modifiers: terms.armour },
    { name: 'Arrows', kind: 'trade-goods', weight: 0.05, stackable: true },
    {
      name: 'Healing Draught',
      kind: 'consumable',
      weight: 0.5,
      stackable: true,
      use: { restore: { health: terms.heals }, ap: 3 },
    },
    { id: 'brass-key', name: 'The Brass Key', kind: 'key', unique: true },
    { name: 'Sealed Letter', kind: 'document', text: 'Meet me at the mill.' },
    { name: 'Leather Bag', kind: 'tool', weight: 1, capacity: 30 },
  ];
};
const world0 = async (systemId, name) => {
  const { worldId } = await ok('create_world', { name });
  await ok('update_world', { worldId, systemId });
  return worldId;
};
const version = async (worldId) => (await worlds().doc(worldId).get()).data().canonVersion;

describe.each([
  [D20, 'Swagger'],
  [POOL, 'Swagger'],
])('the catalog under %s', (systemId, missing) => {
  let worldId;

  beforeAll(async () => {
    worldId = await world0(systemId, `Armoury ${systemId}`);
  });

  test('a world with none says so, and loads as before', async () => {
    expect(await ok('list_items', { worldId })).toMatchObject({ items: [], count: 0 });
    expect((await ok('get_world', { worldId })).items).toMatchObject({
      count: 0,
      carry: null,
      ownKinds: [],
      startingItems: [],
    });
    expect((await loaded(worldId)).items).toEqual({});
  });

  test('all eight are added in a call, and read back', async () => {
    const { added, count } = await ok('add_items', { worldId, items: gear(systemId) });
    expect(count).toBe(8);
    expect(added.map((i) => i.id)).toEqual([
      'longsword',
      'hunting-bow',
      'chain-shirt',
      'arrows',
      'healing-draught',
      'brass-key',
      'sealed-letter',
      'leather-bag',
    ]);
    const { items } = await ok('list_items', { worldId, itemIds: added.map((i) => i.id) });
    gear(systemId).forEach((given, i) => {
      expect(items[i]).toMatchObject({ description: '', value: 0, ...given });
      expect(items[i]).not.toHaveProperty('misfits');
    });
    expect(items[3].ammoOf).toEqual([{ id: 'hunting-bow', name: 'Hunting Bow' }]);
    // In the world as the Loom loads it.
    expect((await loaded(worldId)).items['chain-shirt'].slot).toBe('body');
  });

  test('listed by kind, by search, and without what a document says', async () => {
    const weapons = await ok('list_items', { worldId, kind: 'weapon' });
    expect(weapons.items.map((i) => i.id)).toEqual(['hunting-bow', 'longsword']);
    const found = await ok('list_items', { worldId, search: 'letter' });
    expect(found.items).toEqual([expect.objectContaining({ id: 'sealed-letter', has: ['text'] })]);
    expect(found.items[0]).not.toHaveProperty('text');
    expect(await refused('list_items', { worldId, kind: 'spell' })).toMatch(/No kind "spell"/);
  });

  test('a formula the system can’t read is refused with why, and nothing is written', async () => {
    const before = await version(worldId);
    const { attack } = gear(systemId)[0];
    const text = await refused('add_items', {
      worldId,
      items: [
        { name: 'Torch', kind: 'tool' },
        {
          name: 'Rapier',
          kind: 'weapon',
          slot: 'main-hand',
          attack: { ...attack, attack: `1d20 + ${missing}` },
        },
        { name: 'brass key', kind: 'key' },
        { id: 'arrows', name: 'More arrows', kind: 'trade-goods' },
      ],
    });
    expect(text).toMatch(/Nothing was added/);
    expect(text).toMatch(new RegExp(`items\\[1\\] \\(Rapier\\): attack\\.attack: .*${missing}`));
    expect(text).toMatch(/items\[2\] \(brass key\): brass-key already has that name/);
    expect(text).toMatch(/items\[3\] \(More arrows\): the id "arrows" is Arrows’s/);
    expect(await version(worldId)).toBe(before);
    expect((await loaded(worldId)).items).not.toHaveProperty('torch');
  });

  test('the carrying limit: a number, a formula or null, and nothing else', async () => {
    const carry = async () => (await ok('get_world', { worldId })).items.carry;
    await ok('update_world', { worldId, carry: { limit: 150 } });
    expect(await carry()).toEqual({ unit: 'lb', limit: 150 });
    await ok('update_world', { worldId, carry: { unit: 'kg', limit: TERMS[systemId].limit } });
    expect(await carry()).toEqual({ unit: 'kg', limit: TERMS[systemId].limit });
    await ok('update_world', { worldId, carry: { limit: null } });
    expect(await carry()).toEqual({ unit: 'kg', limit: null });
    expect(await refused('update_world', { worldId, carry: { limit: `${missing} * 2` } })).toMatch(
      new RegExp(`carry\\.limit: .*${missing}`)
    );
    expect(await refused('update_world', { worldId, carry: { limit: -5 } })).toMatch(/above 0/);
    await refused('update_world', { worldId, carry: { limit: true } });
    await refused('update_world', { worldId, carry: { unit: 'stone' } });
    await ok('update_world', { worldId, carry: null });
    expect(await carry()).toBeNull();
  });

  test('starting gear, and what it holds in place', async () => {
    const startingItems = [
      { itemId: 'longsword', slot: 'main-hand' },
      { itemId: 'arrows', qty: 20 },
    ];
    await ok('update_world', { worldId, startingItems });
    expect((await loaded(worldId)).rules.startingItems).toEqual([
      { itemId: 'longsword', qty: 1, slot: 'main-hand' },
      { itemId: 'arrows', qty: 20 },
    ]);
    expect(
      await refused('update_world', { worldId, startingItems: [{ itemId: 'cannon' }] })
    ).toMatch(/no item "cannon"/);
    // Neither can be taken away, nor changed so it no longer fits.
    expect(await refused('retire_entity', { worldId, type: 'item', id: 'longsword' })).toMatch(
      /new character’s gear/
    );
    expect(await refused('retire_entity', { worldId, type: 'item', id: 'arrows' })).toMatch(
      /ammunition of Hunting Bow/
    );
    expect(
      await refused('update_item', { worldId, itemId: 'longsword', slot: null, attack: null })
    ).toMatch(/isn't worn there/);
    expect(await refused('update_item', { worldId, itemId: 'arrows', stackable: false })).toMatch(
      /Hunting Bow uses it up/
    );
    await ok('update_world', { worldId, startingItems: [] });
    expect((await loaded(worldId)).rules).not.toHaveProperty('startingItems');
  });

  test('an item changed, and taken away', async () => {
    const changed = await ok('update_item', {
      worldId,
      itemId: 'healing-draught',
      value: 50,
      description: 'Bitter, and red.',
      use: { clears: [systemId === D20 ? 'burning' : 'bleeding'] },
    });
    expect(changed.updated.sort()).toEqual(['description', 'use', 'value']);
    expect(changed.item.use).not.toHaveProperty('restore');
    await ok('update_item', { worldId, itemId: 'healing-draught', use: null, value: null });
    const item = (await loaded(worldId)).items['healing-draught'];
    expect(item).toMatchObject({ value: 0, description: 'Bitter, and red.' });
    expect(item).not.toHaveProperty('use');
    expect(await refused('update_item', { worldId, itemId: 'healing-draught' })).toMatch(
      /Nothing to change/
    );
    expect(await refused('update_item', { worldId, itemId: 'nope', value: 1 })).toMatch(/No item/);
    // A draft's is deleted.
    await ok('retire_entity', { worldId, type: 'item', id: 'healing-draught' });
    expect((await loaded(worldId)).items).not.toHaveProperty('healing-draught');
  });
});

describe('copied between worlds', () => {
  let from;
  let to;

  beforeAll(async () => {
    from = await world0(D20, 'Old Keep');
    to = await world0(POOL, 'Far Station');
    await ok('update_world', { worldId: from, itemKinds: [{ id: 'relic', name: 'Relic' }] });
    await ok('add_items', {
      worldId: from,
      items: [...gear(D20), { name: 'Saint’s Skull', kind: 'relic' }],
    });
  });

  test('to one with another system, with what doesn’t fit named', async () => {
    await ok('add_items', {
      worldId: to,
      items: [{ id: 'pass', name: 'Brass key', kind: 'key' }],
    });
    const result = await ok('copy_items', {
      worldId: to,
      fromWorldId: from,
      itemIds: ['hunting-bow', 'chain-shirt', 'sealed-letter', 'brass-key', 'saints-skull'],
    });
    const byId = Object.fromEntries(result.copied.map((i) => [i.id, i]));
    // Its arrows came with it.
    expect(Object.keys(byId).sort()).toEqual([
      'arrows',
      'chain-shirt',
      'hunting-bow',
      'saints-skull',
      'sealed-letter',
    ]);
    expect(byId['chain-shirt'].misfits.join()).toMatch(/"Armour" isn't something/);
    expect(byId['hunting-bow'].misfits.join()).toMatch(/"DEX"/);
    expect(byId['sealed-letter']).not.toHaveProperty('misfits');
    expect(result.kinds).toEqual([{ id: 'relic', name: 'Relic' }]);
    expect(result.skipped).toEqual([
      { id: 'brass-key', name: 'The Brass Key', why: 'its name is already here' },
    ]);
    const listed = await ok('list_items', { worldId: to, misfits: true });
    expect(listed.items.map((i) => i.id)).toEqual(['chain-shirt', 'hunting-bow']);
    expect((await ok('get_world', { worldId: to })).items.misfits).toHaveLength(2);
    // Put right, it fits.
    await ok('update_item', { worldId: to, itemId: 'chain-shirt', modifiers: { defence: 1 } });
    expect((await ok('list_items', { worldId: to, misfits: true })).count).toBe(1);
    // Again: all there already.
    expect(
      await ok('copy_items', { worldId: to, fromWorldId: from, itemIds: ['arrows'] })
    ).toMatchObject({ count: 0, skipped: [{ id: 'arrows' }] });
  });

  test('a kind in use can’t be left out; the refusals', async () => {
    expect(await refused('update_world', { worldId: to, itemKinds: [] })).toMatch(
      /Saint’s Skull \(relic\)/
    );
    expect(await refused('copy_items', { worldId: to, fromWorldId: to })).toMatch(/same world/);
    expect(
      await refused('copy_items', { worldId: to, fromWorldId: from, itemIds: ['cannon'] })
    ).toMatch(/no item "cannon"/);
  });

  test('a new system names what no longer fits it', async () => {
    await ok('update_world', {
      worldId: from,
      carry: { limit: '15 * STR' },
      startingItems: [{ itemId: 'longsword', slot: 'main-hand' }],
    });
    const { warnings } = await ok('update_world', { worldId: from, systemId: POOL });
    expect(warnings.join('\n')).toMatch(/3 item\(s\) don’t fit .*Chain Shirt, .*Longsword/);
    expect(warnings.join('\n')).toMatch(/carrying limit doesn’t fit/);
    // The items are kept as they were.
    expect((await loaded(from)).items.longsword.attack.type).toBe('slashing');
    await ok('update_world', { worldId: from, systemId: D20 });
    expect(await ok('list_items', { worldId: from, misfits: true })).toMatchObject({ count: 0 });
  });

  test('a picture goes with it, and is let go when a draft’s item is deleted', async () => {
    const image = { imageId: 'img_00000000000000aa', link: 'x', width: 8, height: 8 };
    await images().doc(image.imageId).set({ id: image.imageId, kind: 'item', usedIn: [] });
    await worlds().doc(from).collection('items').doc('leather-bag').update({ image });
    await worlds()
      .doc(from)
      .update({ canonVersion: (await version(from)) + 1 });
    await ok('copy_items', { worldId: to, fromWorldId: from, itemIds: ['leather-bag'] });
    const uses = async () => (await images().doc(image.imageId).get()).data().usedIn;
    expect(await uses()).toEqual([{ worldId: to, target: 'item', id: 'leather-bag' }]);
    const { items } = await ok('list_items', { worldId: to, search: 'bag' });
    expect(items[0].picture).toEqual({ imageId: image.imageId });
    // Changing the item keeps it.
    await ok('update_item', { worldId: to, itemId: 'leather-bag', value: 3 });
    expect((await loaded(to)).items['leather-bag'].image.imageId).toBe(image.imageId);
    await ok('retire_entity', { worldId: to, type: 'item', id: 'leather-bag' });
    expect(await uses()).toEqual([]);
  });

  test('a published world’s is retired: kept, listed nowhere, its id not used again', async () => {
    await worlds()
      .doc(to)
      .update({ status: 'published', canonVersion: (await version(to)) + 1 });
    await ok('retire_entity', { worldId: to, type: 'item', id: 'sealed-letter' });
    const raw = await worlds().doc(to).collection('items').doc('sealed-letter').get();
    expect(raw.data()).toMatchObject({ retired: true, text: 'Meet me at the mill.' });
    expect((await ok('list_items', { worldId: to, search: 'letter' })).count).toBe(0);
    expect(
      await refused('add_items', {
        worldId: to,
        items: [{ id: 'sealed-letter', name: 'Another letter', kind: 'document' }],
      })
    ).toMatch(/a retired item’s/);
    // One made from its name takes a new id.
    const { added } = await ok('add_items', {
      worldId: to,
      items: [{ name: 'Sealed Letter', kind: 'document' }],
    });
    expect(added[0].id).toBe('sealed-letter-2');
  });
});

describe('soft items the GM has given out in play (L-776)', () => {
  let WORLD;
  const kept = (key, fields) =>
    db
      .collection('loom_softcanon')
      .doc(`${WORLD}__item__${key}`)
      .set({
        worldId: WORLD,
        type: 'item',
        item: { kind: 'treasure', value: 5, weight: 1, description: '' },
        ...fields,
      });
  const softItems = async () => (await ok('list_work', { worldId: WORLD })).softItems;
  afterAll(() => db.recursiveDelete(db.collection('loom_softcanon')));

  test('list_work offers them for the catalog, most given first, until it has them', async () => {
    WORLD = await world0(D20, 'Soft things');
    expect(await softItems()).toBeUndefined();
    await kept('pearl-comb', { name: 'Pearl comb', referenceCount: 1 });
    await kept('tin-whistle', { name: 'the Tin whistle', referenceCount: 3 });
    // An invented person, and another world's thing, aren't among them.
    await kept('doral', { name: 'Doral', referenceCount: 2, type: 'person' });
    await kept('other', { name: 'Other', referenceCount: 2, worldId: 'elsewhere' });
    const listed = await softItems();
    expect(listed).toMatchObject({ total: 2, tool: 'add_items' });
    expect(listed.items).toEqual([
      { name: 'the Tin whistle', kind: 'treasure', value: 5, weight: 1, times: 3 },
      { name: 'Pearl comb', kind: 'treasure', value: 5, weight: 1, times: 1 },
    ]);
    await ok('add_items', {
      worldId: WORLD,
      items: [{ name: 'Tin Whistle', kind: 'treasure', value: 5, weight: 1 }],
    });
    expect((await softItems()).items.map((i) => i.name)).toEqual(['Pearl comb']);
  });
});

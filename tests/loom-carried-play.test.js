'use strict';

/**
 * A save's items in play (planning/inventory.md §4.3; L-772 / #1106), through
 * loomCreateSave, loomPlayTurn and loomGetMap with Gemini stubbed, under both
 * built-in systems (MD2), on the vault (./helpers/vault.js):
 *
 *   - a new game begins with its world's starting gear, worn where it says;
 *   - a save with a list of names has them as items from its next turn, and
 *     still opens what they opened;
 *   - one begun before its world set any gear is given it on its next turn,
 *     once, two turns at once included, and never again after dropping it;
 *   - over the limit a step costs double, the price the page was sent;
 *   - a document's text is sent only while it is carried.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-carried-play --verbose"
 */

const PROJECT = 'demo-loom-carried-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const apRules = require('../functions/loom-canon/ap');

const mockSystems = BUILT_IN;
const mockBase = { description: '', value: 0, stackable: false };
const mockItems = {
  sword: {
    ...mockBase,
    id: 'sword',
    name: 'Short Sword',
    kind: 'weapon',
    slot: 'main-hand',
    weight: 3,
  },
  key: { ...mockBase, id: 'key', name: 'Brass Key', kind: 'key', weight: 0 },
  letter: {
    ...mockBase,
    id: 'letter',
    name: 'Sealed Letter',
    kind: 'document',
    weight: 0,
    text: 'Meet me at the mill.',
  },
  anvil: { ...mockBase, id: 'anvil', name: 'Anvil', kind: 'other', weight: 50 },
  copper: { ...mockBase, id: 'copper', name: 'Copper', kind: 'coin', value: 1, stackable: true },
  crown: { ...mockBase, id: 'crown', name: 'Crown', kind: 'coin', value: 20, stackable: true },
};
const mockState = { id: 'd20-fantasy', startingItems: undefined, currency: null };
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const { COAST } = jest.requireActual('./helpers/coast');
  const { VAULT } = jest.requireActual('./helpers/vault');
  return {
    ...real,
    loadWorld: async (worldId, options) => {
      if (worldId !== COAST.id) return real.loadWorld(worldId, options);
      return {
        ...COAST,
        system: mockSystems[mockState.id],
        items: mockItems,
        carry: { unit: 'lb', limit: 40 },
        currency: mockState.currency,
        rules: {
          ...COAST.rules,
          ...(mockState.startingItems ? { startingItems: mockState.startingItems } : {}),
        },
        locations: {
          ...COAST.locations,
          'widows-reach': { ...COAST.locations['widows-reach'], battleMap: { mapId: 'bm_vault' } },
        },
        battleMaps: { bm_vault: VAULT() },
      };
    },
  };
});
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    if (options.systemInstruction.includes('INTERPRET stage')) {
      return { verb: 'look', targets: [], params: {} };
    }
    return { narration: 'You go on.', inventedEntities: [], suggestedActions: [] };
  },
}));

const path = require('path');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const { loomCreateSave, loomPlayTurn, loomGetMap } = require('../functions/index');
const { makeSave } = require('../functions/loom-models');
const db = getFirestore();
const WORLD = 'shattered-coast';
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };
const GEAR = [
  { itemId: 'sword', qty: 1, slot: 'main-hand' },
  { itemId: 'letter', qty: 1 },
];

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

const MONEY = {
  denominations: [
    { itemId: 'copper', name: 'copper', plural: 'coppers' },
    { itemId: 'crown', name: 'crown', plural: 'crowns' },
  ],
  starting: 45,
};
const PURSE = [
  ['crown', 2],
  ['copper', 5],
];

describe.each(Object.keys(mockSystems))('a save’s items in play under %s', (id) => {
  const system = mockSystems[id];
  const prices = apRules.pricesOf(system, sheets.defaultSheet(system));
  beforeEach(() => {
    mockState.id = id;
    mockState.startingItems = undefined;
    mockState.currency = null;
  });

  // The player at `cell` on the vault, their character as stored by the time
  // of the save (`inventory` before items), a turn of 20 AP.
  async function standing(saveId, cell, { items, ...character } = {}) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    const save = makeSave({
      ownerUid: PLAYER.uid,
      worldId: WORLD,
      name: 'Voyage',
      character: { name: 'Tam', sheet: sheets.defaultSheet(system) },
      location: 'widows-reach',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    delete save.character.items;
    Object.assign(save.character, items ? { items } : { inventory: [] }, character);
    await ref.set({
      ...save,
      mapId: 'bm_vault',
      cell,
      turn: { n: 1, ap: 20, kept: 0, plan: null },
    });
    return ref;
  }
  const play = (ref, action) =>
    loomPlayTurn.run({ data: { worldId: WORLD, saveId: ref.id, action }, auth: PLAYER });
  const viewOf = (ref) =>
    loomGetMap.run({ data: { worldId: WORLD, saveId: ref.id }, auth: PLAYER });
  const saved = async (ref) => (await ref.get()).data();
  const held = async (ref) => (await saved(ref)).character.items.map((e) => [e.itemId, e.where]);

  test('a new game begins with its world’s starting gear', async () => {
    mockState.startingItems = GEAR;
    const { saveId } = await loomCreateSave.run({
      data: { worldId: WORLD, name: 'New', characterName: 'Tam' },
      auth: PLAYER,
    });
    const { character } = await saved(db.collection('loom_saves').doc(saveId));
    expect(character.geared).toBe(true);
    expect(character.inventory).toBeUndefined();
    expect(character.items).toEqual([
      { id: 'i1', itemId: 'sword', qty: 1, where: 'main-hand' },
      { id: 'i2', itemId: 'letter', qty: 1, where: 'pack' },
    ]);
  });

  test('an old save’s names still open what they opened, as items from its next turn', async () => {
    const ref = await standing('old', { x: 2, y: 4 }, { inventory: ['A Brass Key', 'a lamp'] });
    // Seen as items before then too, without being written.
    expect((await viewOf(ref)).carrying.items.map((i) => i.name)).toEqual([
      'A Brass Key',
      'a lamp',
    ]);
    expect((await saved(ref)).character.items).toBeUndefined();
    await play(ref, { verb: 'object', object: 'chest', act: 'unlock' });
    const save = await saved(ref);
    expect(save.objects).toEqual({ bm_vault: { chest: 'open' } });
    expect(save.character.inventory).toBeUndefined();
    expect(save.character.items.map((e) => [e.id, e.soft.name, e.where])).toEqual([
      ['i1', 'A Brass Key', 'pack'],
      ['i2', 'a lamp', 'pack'],
    ]);
    expect(save.character.geared).toBeUndefined();
  });

  test('gear set after a save began is given once, and never again after dropping it', async () => {
    const ref = await standing('begun', { x: 1, y: 6 });
    await play(ref, { verb: 'end-turn' });
    expect(await held(ref)).toEqual([]);
    mockState.startingItems = GEAR;
    // Two turns at once give it once.
    await Promise.allSettled([
      play(ref, { verb: 'move', cell: { x: 2, y: 6 } }),
      play(ref, { verb: 'move', cell: { x: 2, y: 5 } }),
    ]);
    const given = [
      ['sword', 'main-hand'],
      ['letter', 'pack'],
    ];
    expect(await held(ref)).toEqual(given);
    await play(ref, { verb: 'end-turn' });
    expect(await held(ref)).toEqual(given);
    // Dropped: gone for good.
    await ref.update({ 'character.items': [] });
    await play(ref, { verb: 'end-turn' });
    expect(await held(ref)).toEqual([]);
  });

  test('a new game begins with its world’s starting money (L-761)', async () => {
    mockState.currency = MONEY;
    const { saveId } = await loomCreateSave.run({
      data: { worldId: WORLD, name: 'Rich', characterName: 'Tam' },
      auth: PLAYER,
    });
    const { character } = await saved(db.collection('loom_saves').doc(saveId));
    expect(character).toMatchObject({ funded: true });
    expect(character.items.map((e) => [e.itemId, e.qty])).toEqual(PURSE);
  });

  test('money set after a save began is given once, though its gear was before', async () => {
    const ref = await standing('poor', { x: 1, y: 6 }, { items: [], geared: true });
    const purse = async () => (await saved(ref)).character.items.map((e) => [e.itemId, e.qty]);
    await play(ref, { verb: 'end-turn' });
    expect(await purse()).toEqual([]);
    mockState.currency = MONEY;
    // Seen before then, and given once by two turns at once.
    expect((await viewOf(ref)).carrying.items.map((i) => i.name)).toEqual(['Crown', 'Copper']);
    await Promise.allSettled([
      play(ref, { verb: 'move', cell: { x: 2, y: 6 } }),
      play(ref, { verb: 'move', cell: { x: 2, y: 5 } }),
    ]);
    expect(await purse()).toEqual(PURSE);
    await ref.update({ 'character.items': [] });
    await play(ref, { verb: 'end-turn' });
    expect(await purse()).toEqual([]);
  });

  test('over the limit a step costs double, as the page was told', async () => {
    const at = { x: 1, y: 6 };
    const step = { verb: 'move', cell: { x: 2, y: 6 } };
    const light = await standing('light', at);
    const heavy = await standing('heavy', at, {
      items: [{ id: 'i1', itemId: 'anvil', qty: 1, where: 'pack' }],
    });
    const view = await viewOf(heavy);
    expect(view.carrying).toMatchObject({ weight: 50, limit: 40, unit: 'lb', over: true });
    expect(view.turn.prices.move).toBe(prices.move * 2);
    expect((await viewOf(light)).turn.prices.move).toBe(prices.move);
    await play(light, step);
    await play(heavy, step);
    expect((await saved(light)).turn.ap).toBe(20 - prices.move);
    expect((await saved(heavy)).turn.ap).toBe(20 - prices.move * 2);
  });

  test('a document’s text is sent only while it is carried', async () => {
    const without = await standing('unread', { x: 1, y: 6 });
    expect(JSON.stringify(await viewOf(without))).not.toMatch(/Sealed Letter|at the mill/);
    const having = await standing(
      'read',
      { x: 1, y: 6 },
      { items: [{ id: 'i1', itemId: 'letter', qty: 1, where: 'pack' }] }
    );
    expect((await viewOf(having)).carrying.items[0].text).toBe('Meet me at the mill.');
  });
});

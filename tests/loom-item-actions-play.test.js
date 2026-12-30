'use strict';

/**
 * Item actions in play (planning/inventory.md §4.6; L-774 / #1108), through
 * loomPlayTurn and loomGetMap with Gemini stubbed and every die high, under
 * both built-in systems (MD2), with AP on and off, on the stocked vault
 * (./helpers/stocked.js):
 *
 *   - their own things are moved at once: no call to the model, no turn on
 *     record, each answered with a line; two at once don't lose one another;
 *   - picking up is a turn in the rules' words, with no call either; the price
 *     the page is sent is the price paid;
 *   - out of reach, the walk there is offered first, priced, and Do it walks
 *     there and picks it up;
 *   - taking what is Odo's in a guard's sight is challenged by the GM; out of
 *     sight it isn't;
 *   - what isn't an item action is refused as it arrives.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-item-actions-play --verbose"
 */

const PROJECT = 'demo-loom-item-actions-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const crypto = require('crypto');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');

const mockCases = {
  'd20-fantasy': { system: BUILT_IN['d20-fantasy'] },
  'pool-scifi': { system: BUILT_IN['pool-scifi'] },
  // Either with AP off (MD9).
  'd20-fantasy, AP off': { system: { ...BUILT_IN['d20-fantasy'], ap: false } },
  'pool-scifi, AP off': { system: { ...BUILT_IN['pool-scifi'], ap: false } },
};
const mockState = { id: 'd20-fantasy', guards: false };
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const { COAST } = jest.requireActual('./helpers/coast');
  const stocked = jest.requireActual('./helpers/stocked');
  return {
    ...real,
    loadWorld: async (worldId, options) => {
      if (worldId !== COAST.id) return real.loadWorld(worldId, options);
      return {
        ...COAST,
        system: mockCases[mockState.id].system,
        locations: {
          ...COAST.locations,
          'widows-reach': { ...COAST.locations['widows-reach'], battleMap: { mapId: 'bm_vault' } },
        },
        items: { ...stocked.ITEMS, ...stocked.GEAR },
        statBlocks: stocked.STAT_BLOCKS,
        characters: {
          ...COAST.characters,
          chr_odo: stocked.ODO({ locationId: 'widows-reach' }),
        },
        battleMaps: {
          bm_vault: {
            ...stocked.STOCKED(),
            // The guards of the law, there only for the tests of it.
            figures: mockState.guards
              ? stocked.STOCKED().figures.map((f) => ({ ...f, types: ['guard'], side: 'neutral' }))
              : [],
          },
        },
      };
    },
  };
});
const mockPrompts = [];
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    mockPrompts.push(JSON.stringify(options));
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
const { loomPlayTurn, loomGetMap } = require('../functions/index');
const { makeSave } = require('../functions/loom-models');
const db = getFirestore();
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };

beforeAll(() => {
  // Every die rolls high.
  jest.spyOn(crypto, 'randomInt').mockImplementation((min, max) => max - 1);
});
afterAll(async () => {
  crypto.randomInt.mockRestore();
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

describe.each(Object.keys(mockCases))('item actions in play under %s', (id) => {
  const system = mockCases[id].system;
  const off = system.ap === false;
  beforeAll(() => {
    mockState.id = id;
  });
  beforeEach(() => {
    mockState.guards = false;
    mockPrompts.length = 0;
  });

  const THINGS = [
    { id: 'i1', itemId: 'sword', qty: 1, where: 'main-hand' },
    { id: 'i2', itemId: 'bow', qty: 1, where: 'pack' },
    { id: 'i3', itemId: 'mail', qty: 1, where: 'pack' },
    { id: 'i4', itemId: 'sack', qty: 1, where: 'pack' },
  ];

  // The player on the vault beside the key and the arrows, a turn of 20 AP.
  async function standing(saveId, fields = {}) {
    const ref = db.collection('loom_saves').doc(`${id.replace(/\W+/g, '-')}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'shattered-coast',
        name: 'Voyage',
        character: { name: 'Tam', items: THINGS, sheet: sheets.defaultSheet(system) },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      mapId: 'bm_vault',
      cell: { x: 2, y: 5 },
      turn: { n: 1, ap: 20, kept: 0, plan: null },
      ...fields,
    });
    return ref;
  }
  const on = (ref) => ({ worldId: 'shattered-coast', saveId: ref.id });
  const play = (ref, action) => loomPlayTurn.run({ data: { ...on(ref), action }, auth: PLAYER });
  const item = (ref, action) => play(ref, { verb: 'item', ...action });
  const viewOf = async (ref) =>
    JSON.parse(JSON.stringify(await loomGetMap.run({ data: on(ref), auth: PLAYER })));
  const dataOf = async (ref) => (await ref.get()).data();
  const where = async (ref) =>
    Object.fromEntries((await dataOf(ref)).character.items.map((e) => [e.itemId, e.where]));
  const turnsOf = async (ref) => (await ref.collection('loom_turns').get()).size;

  test('their own things are moved at once, unnarrated and unrecorded', async () => {
    const ref = await standing('own');
    const swapped = await item(ref, { act: 'equip', item: 'i2' });
    expect(swapped.narration).toBe('You take the Long Bow in hand, and put away the Short Sword.');
    expect(swapped.step).toMatchObject({ cell: { x: 2, y: 5 }, lines: [swapped.narration] });
    expect(swapped.refused).toBeUndefined();
    await item(ref, { act: 'equip', item: 'i3' });
    await item(ref, { act: 'stow', item: 'i1', to: 'i4' });
    expect(await where(ref)).toEqual({ sword: 'i4', bow: 'main-hand', mail: 'body', sack: 'pack' });
    const refused = await item(ref, { act: 'drop', item: 'i4' });
    expect(refused).toMatchObject({ refused: true, narration: 'Empty the Sack first.' });
    await item(ref, { act: 'drop', item: 'i2' });
    const map = await viewOf(ref);
    expect(map.battleMap.items.map((i) => i.name)).toContain('Long Bow');
    expect(map.carrying.items.map((i) => i.name)).not.toContain('Long Bow');
    expect((await dataOf(ref)).turn).toMatchObject({ n: 1, ap: 20 });
    expect(mockPrompts).toEqual([]);
    expect(await turnsOf(ref)).toBe(0);
  });

  test('two at once: neither undoes the other', async () => {
    const ref = await standing('both');
    await Promise.all([
      item(ref, { act: 'equip', item: 'i3' }),
      item(ref, { act: 'stow', item: 'i2', to: 'i4' }),
    ]);
    expect(await where(ref)).toMatchObject({ mail: 'body', bow: 'i4' });
  });

  test('picking up is a turn in the rules’ own words, at the price the page is sent', async () => {
    const ref = await standing('take');
    const before = await viewOf(ref);
    const took = await item(ref, { act: 'take', item: 'item-arrows', from: 'map' });
    expect(took.narration).toContain('You pick up Arrow × 20.');
    expect(took.ruled).toBe(true); // for the Inventory panel (L-775)
    expect(mockPrompts).toEqual([]);
    expect(await turnsOf(ref)).toBe(1);
    const after = await viewOf(ref);
    expect(after.battleMap.items.map((i) => i.name)).not.toContain('Arrow');
    expect(after.carrying.items).toContainEqual(
      expect.objectContaining({ name: 'Arrow', qty: 20 })
    );
    if (off) expect((await dataOf(ref)).turn.acted).toBe(true);
    else expect(before.turn.ap - after.turn.ap).toBe(before.turn.prices.actions.take);
  });

  test('out of reach: the walk there is offered, priced, then done', async () => {
    const ref = await standing('far', { cell: { x: 0, y: 1 } });
    const asked = await item(ref, { act: 'take', item: 'item-key', from: 'map' });
    expect(asked).toMatchObject({ refused: true, confirm: { action: 'pick up the Brass Key' } });
    expect(asked.confirm.lines).toEqual([
      expect.stringMatching(/^Walk \d+ ft to the Brass Key\.$/),
      'Then: Pick up the Brass Key.',
      off ? 'Uses your action.' : 'Costs 1 AP.',
    ]);
    expect(await where(ref)).not.toHaveProperty('key');
    const done = await play(ref, { verb: 'confirm' });
    expect(done.narration).toContain('You pick up the Brass Key.');
    expect(await where(ref)).toMatchObject({ key: 'pack' });
    expect((await dataOf(ref)).cell).not.toEqual({ x: 0, y: 1 });
    expect(mockPrompts).toEqual([]);
  });

  test('everything across the room: the walk offered, its price, then all of it (L-778)', async () => {
    const left = ['shield', 'hood', 'pouch', 'gem', 'ring', 'letter'].map((itemId, i) => ({
      id: 'left:' + (i + 1),
      itemId,
      qty: 1,
      at: [12.5, 27.5],
    }));
    const ref = await standing('all', {
      cell: { x: 0, y: 1 },
      mapItems: { bm_vault: { left } },
    });
    const things = left.map((e) => ({ item: e.id, from: 'map' }));
    const asked = await item(ref, { act: 'take-all', things });
    expect(asked).toMatchObject({ refused: true, confirm: { action: 'pick up everything' } });
    expect(asked.confirm.lines.slice(-1)).toEqual([off ? 'Uses your action.' : 'Costs 5 AP.']);
    const done = await play(ref, { verb: 'confirm' });
    expect(done.narration).toContain('You pick up the Shield, the Hood, the Pouch,');
    const held = await where(ref);
    for (const e of left) expect(held[e.itemId]).toBe('pack');
    expect((await dataOf(ref)).mapItems.bm_vault.left).toEqual([]);
    expect(mockPrompts).toEqual([]);
  });

  test('what is Odo’s, taken in a guard’s sight, is challenged; out of sight it isn’t', async () => {
    const quiet = await standing('unseen');
    await item(quiet, { act: 'take', item: 'item-key', from: 'map' });
    expect(mockPrompts).toEqual([]);
    expect((await dataOf(quiet)).sides || {}).toEqual({});
    mockState.guards = true;
    const ref = await standing('seen');
    const answer = await item(ref, { act: 'take', item: 'item-key', from: 'map' });
    expect(answer.narration).toBe('You go on.');
    expect(answer).not.toHaveProperty('ruled');
    expect(mockPrompts.join('\n')).toMatch(/theft/);
    expect((await dataOf(ref)).sides).toEqual({
      'fig-fig_guards-1': 'wary',
      'fig-fig_guards-2': 'wary',
    });
    expect(await where(ref)).toMatchObject({ key: 'pack' });
  });

  test('the fallen are searched, and what they carry is on the map from then', async () => {
    const ref = await standing('fallen', { figures: { chr_odo: { down: 'dead' } } });
    const odo = async () => (await viewOf(ref)).battleMap.people.find((p) => p.id === 'chr_odo');
    expect(await odo()).not.toHaveProperty('items');
    const searched = await item(ref, { act: 'search', from: 'person:chr_odo' });
    expect(searched.narration).toContain('You search Odo, and find the Signet Ring.');
    expect((await odo()).items).toEqual([expect.objectContaining({ name: 'Signet Ring' })]);
  });

  test('what isn’t an item action is refused', async () => {
    const ref = await standing('bad');
    for (const bad of [
      { act: 'steal', item: 'i1' },
      { act: 'take', item: 'a.b', from: 'map' },
    ]) {
      await expect(item(ref, bad)).rejects.toMatchObject({ code: 'invalid-argument' });
    }
  });
});

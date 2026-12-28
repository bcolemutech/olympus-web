'use strict';

/**
 * Items in the world in play (planning/inventory.md §4.4; L-773 / #1107),
 * through loomPlayTurn and loomGetMap with Gemini stubbed and every die high,
 * under both built-in systems (MD2), on the stocked vault
 * (./helpers/stocked.js):
 *
 *   - loomGetMap sends what lies on squares seen, a hidden item only once it is
 *     searched out, and never what people carry or a closed chest holds;
 *   - opening the chest tells the GM of what is in it, and sends it from then;
 *   - looking at a square and an open chest says what is there;
 *   - what one save has taken is there in another.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-placed-play --verbose"
 */

const PROJECT = 'demo-loom-placed-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const crypto = require('crypto');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const apRules = require('../functions/loom-canon/ap');

const mockCases = {
  'd20-fantasy': { system: BUILT_IN['d20-fantasy'] },
  'pool-scifi': { system: BUILT_IN['pool-scifi'] },
};
const mockState = { id: 'd20-fantasy' };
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
        items: stocked.ITEMS,
        statBlocks: stocked.STAT_BLOCKS,
        characters: {
          ...COAST.characters,
          chr_odo: stocked.ODO({ locationId: 'widows-reach' }),
        },
        battleMaps: { bm_vault: stocked.STOCKED() },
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

describe.each(Object.keys(mockCases))('items in the world in play under %s', (id) => {
  const system = mockCases[id].system;
  beforeAll(() => {
    mockState.id = id;
  });

  // The player beside the chest on the vault, with its key, a turn of 20 AP.
  async function standing(saveId, fields = {}) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'shattered-coast',
        name: 'Voyage',
        character: { name: 'Tam', inventory: ['brass key'], sheet: sheets.defaultSheet(system) },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
        ...fields,
      }),
      mapId: 'bm_vault',
      cell: { x: 2, y: 4 },
      turn: { n: 1, ap: 20, kept: 0, plan: null },
    });
    return ref;
  }
  const on = (ref) => ({ worldId: 'shattered-coast', saveId: ref.id });
  const play = (ref, action) => loomPlayTurn.run({ data: { ...on(ref), action }, auth: PLAYER });
  const viewOf = async (ref) =>
    JSON.parse(JSON.stringify(await loomGetMap.run({ data: on(ref), auth: PLAYER }))).battleMap;
  const told = () => mockPrompts.join('\n');
  const lying = async (ref) => (await viewOf(ref)).items.map((i) => i.name);

  test('what lies in sight is sent; what is hidden once it is searched out', async () => {
    const ref = await standing('search');
    const before = await viewOf(ref);
    expect(before.items.map((i) => i.name)).toEqual(['Brass Key', 'Arrow']);
    expect(before.people.map((p) => p.name)).toContain('Odo');
    expect(JSON.stringify(before)).not.toMatch(/letter|gem|sword|signet|carries/i);
    mockPrompts.length = 0;
    await play(ref, { verb: 'search' });
    expect(told()).toMatch(/You (find|notice) the Sealed Letter/);
    expect(await lying(ref)).toEqual(['Brass Key', 'Arrow', 'Sealed Letter']);
    // A second game hasn't found it.
    expect(await lying(await standing('unsearched'))).toEqual(['Brass Key', 'Arrow']);
  });

  test('opening the chest tells of what is in it, and it is sent from then on', async () => {
    const ref = await standing('chest');
    mockPrompts.length = 0;
    await play(ref, { verb: 'object', object: 'chest', act: 'unlock' });
    expect(told()).toContain('a silver dagger and 12 gold pieces, and the Short Sword');
    const chest = (await viewOf(ref)).objects.find((o) => o.id === 'chest');
    expect(chest.items.map((i) => i.name)).toEqual(['Short Sword']);
    // Looking at it says so again, and at the arrows' square, what lies there.
    mockPrompts.length = 0;
    await play(ref, { verb: 'look', object: 'chest' });
    expect(told()).toContain('and the Short Sword');
    mockPrompts.length = 0;
    await play(ref, { verb: 'look', cell: { x: 3, y: 5 } });
    expect(told()).toContain('Lying there: Arrow × 20.');
    expect(told()).not.toMatch(/Signet/);
  });

  test('taken in one game, still there in another', async () => {
    const taken = await standing('taken', {
      mapItems: { bm_vault: { taken: { 'item-key': 1 }, held: { chest: [] } } },
      objects: { bm_vault: { chest: 'open' } },
    });
    const other = await standing('other');
    expect(await lying(taken)).toEqual(['Arrow']);
    // The turn's own look round finds the letter, in this game alone.
    await play(taken, { verb: 'end-turn' });
    expect(await lying(taken)).toEqual(['Arrow', 'Sealed Letter']);
    expect(await lying(other)).toEqual(['Brass Key', 'Arrow']);
  });
});

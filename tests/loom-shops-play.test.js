'use strict';

/**
 * Shops as a game goes on (planning/businesses.md §4.3; L-782 / #1150),
 * through loomPlayTurn and loomGetMap with Gemini stubbed, under both built-in
 * systems (MD2), at Mira's inn on the Shattered Coast:
 *
 *   - two games of one world each have stock of their own;
 *   - what she has comes back by the save's clock, whether it was passed by
 *     waiting, resting or travelling; a unique item never does;
 *   - the page is told whether her shop is open, and when it opens; the GM is
 *     told it is shut, by the time the turn leaves it;
 *   - nothing is written to a save that only looks.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-shops-play --verbose"
 */

const PROJECT = 'demo-loom-shops-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const clock = require('../functions/loom-canon/clock');
const shops = require('../functions/loom-modules/trade/shops');

const mockState = { system: null, intent: null };
const mockItem = (id, kind, value, more = {}) => ({
  id,
  name: id,
  kind,
  description: '',
  value,
  weight: 0,
  stackable: true,
  ...more,
});
const mockInn = () =>
  jest.requireActual('./helpers/grid').gridMap({
    id: 'bm_inn',
    name: 'The Gull and Anchor',
    width: 12,
    height: 6,
    image: null,
    entries: [{ id: 'door', x: 1, y: 3 }],
    exits: [{ id: 'out', name: 'the street door', x: 0, y: 3, to: 'out' }],
    features: [],
    walls: [],
    doors: [],
    hazards: [],
    figures: [],
  });
const mockWorld = () => {
  const { COAST } = jest.requireActual('./helpers/coast');
  return {
    ...COAST,
    system: mockState.system,
    items: {
      copper: mockItem('copper', 'coin', 1),
      ale: mockItem('ale', 'consumable', 2),
      knife: mockItem('knife', 'tool', 20),
      crown: mockItem('crown', 'treasure', 900, { stackable: false, unique: true }),
    },
    currency: {
      denominations: [{ itemId: 'copper', name: 'copper', plural: 'coppers' }],
      starting: 0,
    },
    places: {
      plc_inn: {
        id: 'plc_inn',
        locationId: 'widows-reach',
        name: 'The Gull and Anchor',
        kind: 'inn',
        description: 'A low tavern by the quay.',
        sources: { description: 'mcp' },
        connections: [],
        npcIds: [],
        rules: {},
        entrance: { via: [] },
        battleMap: { mapId: 'bm_inn' },
      },
    },
    characters: {
      ...COAST.characters,
      mira: {
        id: 'mira',
        name: 'Mira',
        description: 'The innkeeper.',
        locationId: 'widows-reach',
        placeId: 'plc_inn',
        cell: { x: 3, y: 2 },
        business: {
          kind: 'tavern',
          name: 'The Gull and Anchor',
          stock: [
            { itemId: 'ale', qty: 10, restock: 'daily' },
            { itemId: 'knife', qty: 2, restock: 'weekly' },
            { itemId: 'crown', qty: 1, restock: null },
          ],
          till: 100,
          services: [],
        },
      },
    },
    battleMaps: { bm_inn: mockInn() },
  };
};
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  return {
    ...real,
    loadWorld: async (worldId, options) =>
      worldId === 'shattered-coast' ? mockWorld() : real.loadWorld(worldId, options),
  };
});
const mockPrompts = [];
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    if (options.systemInstruction.includes('INTERPRET stage')) {
      return JSON.parse(JSON.stringify(mockState.intent));
    }
    mockPrompts.push(options.userMessage);
    return { narration: 'Time passes.', inventedEntities: [], suggestedActions: [] };
  },
}));

const path = require('path');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const { loomPlayTurn, loomGetMap } = require('../functions/index');
const { applyStateMutations, makeSave } = require('../functions/loom-models');
const db = getFirestore();
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };
const at = (day, hour) => (day - 1) * clock.DAY + hour * clock.HOUR;

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

describe.each(['d20-fantasy', 'pool-scifi'])('Mira’s shop under %s', (id) => {
  beforeAll(() => {
    mockState.system = BUILT_IN[id];
  });
  beforeEach(() => {
    mockPrompts.length = 0;
  });

  // In the inn beside Mira; `sold`, after she has sold most of what she had.
  async function game(saveId, { sold = false, ...fields } = {}) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    const save = {
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'shattered-coast',
        name: 'Voyage',
        character: { name: 'Tam', items: [], sheet: sheets.defaultSheet(mockState.system) },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      placeId: 'plc_inn',
      mapId: 'bm_inn',
      cell: { x: 2, y: 3 },
      turn: { n: 1, ap: 20, kept: 0, plan: null },
      time: at(1, 12),
      ...fields,
    };
    if (sold) {
      const world = mockWorld();
      const out = [
        { id: 'ale', qty: 8 },
        { id: 'knife', qty: 2 },
        { id: 'crown', qty: 1 },
      ];
      applyStateMutations(save, [
        shops.deal(world, save, world.characters.mira, { out, money: -70 }),
      ]);
    }
    await ref.set(save);
    return ref;
  }
  const on = (ref) => ({ worldId: 'shattered-coast', saveId: ref.id });
  const play = (ref, data) => loomPlayTurn.run({ data: { ...on(ref), ...data }, auth: PLAYER });
  const typed = (ref, actionText, intent) => {
    mockState.intent = { targets: [], params: {}, ...intent };
    return play(ref, { actionText });
  };
  const dataOf = async (ref) => (await ref.get()).data();
  const has = async (ref) => {
    const save = await dataOf(ref);
    const world = mockWorld();
    const { stock, till } = shops.stateOf(world, save, world.characters.mira);
    return { ...Object.fromEntries(stock.map((e) => [e.itemId, e.qty])), till };
  };
  const shopOf = async (ref) => {
    const { battleMap } = await loomGetMap.run({ data: on(ref), auth: PLAYER });
    return battleMap.people.find((p) => p.id === 'mira').shop;
  };
  const LEFT = { ale: 2, till: 30 };

  test('two games have stock of their own, and looking writes nothing', async () => {
    const one = await game('one', { sold: true });
    const two = await game('two');
    expect(await has(one)).toEqual(LEFT);
    expect(await has(two)).toEqual({ ale: 10, knife: 2, crown: 1, till: 100 });
    // Beside her, what she has left in each is what the page is sent (L-783).
    expect(await shopOf(two)).toMatchObject({
      kind: 'tavern',
      name: 'The Gull and Anchor',
      open: true,
      till: 100,
    });
    const left = async (ref) => (await shopOf(ref)).stock.map((row) => [row.id, row.qty]);
    expect(await left(one)).toEqual([['ale', 2]]);
    expect(await left(two)).toEqual([
      ['ale', 10],
      ['knife', 2],
      ['crown', 1],
    ]);
    expect((await dataOf(two)).businesses).toBeUndefined();
  });

  test('a day waited brings back the ale and the till, not the knives or the crown', async () => {
    const ref = await game('waits', { sold: true });
    await typed(ref, 'wait until tonight', { verb: 'wait', params: { minutes: 600 } });
    expect(await has(ref)).toEqual(LEFT);
    await typed(ref, 'wait all day', { verb: 'wait', params: { minutes: 840 } });
    expect((await dataOf(ref)).time).toBe(at(2, 12));
    expect(await has(ref)).toEqual({ ale: 10, till: 100 });
  });

  test('so does a long rest that takes the clock past it', async () => {
    const ref = await game('rests', { sold: true });
    await typed(ref, 'wait until morning', { verb: 'wait', params: { minutes: 1020 } });
    expect(await has(ref)).toEqual(LEFT);
    await play(ref, { action: { verb: 'rest', rest: 'long' } });
    expect((await dataOf(ref)).time).toBe(at(2, 13));
    expect(await has(ref)).toEqual({ ale: 10, till: 100 });
  });

  test('weeks on the road bring back all but the crown', async () => {
    const ref = await game('travels', { sold: true, mapId: null, cell: null });
    await play(ref, { action: { verb: 'move', target: 'skeleton-cove' } });
    const save = await dataOf(ref);
    expect(save.location).toBe('skeleton-cove');
    expect(save.time).toBeGreaterThan(at(8, 12));
    expect(await has(ref)).toEqual({ ale: 10, knife: 2, till: 100 });
  });

  test('open at 01:00 and shut at 03:00, on the page and to the GM', async () => {
    const ref = await game('late', { time: at(2, 1) });
    expect((await shopOf(ref)).open).toBe(true);
    const talk = { verb: 'talk', targets: ['mira'] };
    await typed(ref, 'ask Mira how she is', talk);
    expect(mockPrompts.pop()).toMatch(/- mira: Mira\. .*Keeps a tavern .*: open now\./);
    // Two hours pass: the GM is told she has shut by the end of them.
    await typed(ref, 'wait two hours', { verb: 'wait', params: { minutes: 120 } });
    expect(mockPrompts.pop()).toMatch(/- mira: Mira\. .*SHUT now, and opens in the morning/);
    expect(await shopOf(ref)).toMatchObject({
      open: false,
      opens: expect.stringMatching(/^in the morning, in about \d/),
    });
  });

  test('down or turned hostile, she keeps no shop', async () => {
    const down = await game('down', { figures: { mira: { down: 'out' } } });
    expect(await shopOf(down)).toBeUndefined();
    const hostile = await game('hostile', { sides: { mira: 'hostile' } });
    expect(await shopOf(hostile)).toBeUndefined();
  });
});

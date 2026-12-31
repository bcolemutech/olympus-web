'use strict';

/**
 * Buying and selling in play (planning/businesses.md §4.4; L-783 / #1151),
 * through loomPlayTurn and loomGetMap with Gemini stubbed, under both built-in
 * systems (MD2), at Mira's inn on the Shattered Coast:
 *
 *   - a deal takes one call to the GM, who is told that it is settled, and
 *     whatever they answer moves nothing more; without them, the rules' own
 *     line stands;
 *   - the save, the turn's record and the journal's lines have it, in coins;
 *   - one that can't be done, or that wants a new yes, is answered with why and
 *     what it comes to, and nothing is spent, recorded or told;
 *   - what the page is sent comes round: bought, it is off the shelf.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-trading-play --verbose"
 */

const PROJECT = 'demo-loom-trading-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const clock = require('../functions/loom-canon/clock');
const shops = require('../functions/loom-modules/trade/shops');

const mockState = { system: null, intent: null, silent: false, tells: {} };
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
    if (mockState.silent) throw new Error('no model');
    return {
      narration: 'Mira counts it out. "A pleasure."',
      inventedEntities: [],
      suggestedActions: [],
      ...mockState.tells,
    };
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
const at = (day, hour) => (day - 1) * clock.DAY + hour * clock.HOUR;

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

describe.each(['d20-fantasy', 'pool-scifi'])('a deal with Mira under %s', (id) => {
  beforeAll(() => {
    mockState.system = BUILT_IN[id];
  });
  beforeEach(() => {
    mockPrompts.length = 0;
    Object.assign(mockState, { silent: false, tells: {} });
  });

  async function game(saveId, items, fields = {}) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'shattered-coast',
        name: 'Voyage',
        character: {
          name: 'Tam',
          items: items.map((e, i) => ({ id: `i${i + 1}`, qty: 1, where: 'pack', ...e })),
          sheet: sheets.defaultSheet(mockState.system),
        },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      placeId: 'plc_inn',
      mapId: 'bm_inn',
      cell: { x: 2, y: 3 },
      turn: { n: 1, ap: 0, kept: 0, plan: null },
      time: at(1, 12),
      ...fields,
    });
    return ref;
  }
  const on = (ref) => ({ worldId: 'shattered-coast', saveId: ref.id });
  const trade = (ref, deal) =>
    loomPlayTurn.run({
      data: { ...on(ref), action: { verb: 'trade', with: 'mira', ...deal } },
      auth: PLAYER,
    });
  const dataOf = async (ref) => (await ref.get()).data();
  const turnsOf = async (ref) =>
    (await ref.collection('loom_turns').get()).docs.map((d) => d.data());
  const shopOf = async (ref) => {
    const { battleMap } = await loomGetMap.run({ data: on(ref), auth: PLAYER });
    return battleMap.people.find((p) => p.id === 'mira').shop;
  };
  const has = (save) =>
    Object.fromEntries(save.character.items.map((e) => [e.itemId || e.soft.name, e.qty]));

  test('bought and sold in one deal: told once, settled, recorded, and off the shelf', async () => {
    const ref = await game('deal', [
      { itemId: 'copper', qty: 50 },
      { itemId: 'ale', qty: 4 },
    ]);
    const shop = await shopOf(ref);
    expect(shop).toMatchObject({ till: 100, purse: 50, pays: { i2: 1 } });
    // The GM tries to change it: another knife, more money, the ale taken again.
    mockState.tells = {
      itemChanges: [
        { change: 'add', item: 'knife', qty: 1, reason: 'thrown in' },
        { change: 'remove', item: 'copper', qty: 20, reason: 'the price' },
        { change: 'remove', item: 'ale', qty: 1, reason: 'sold' },
      ],
      moneyChanges: [
        { from: 'player', to: 'mira', coins: { copper: 20 }, by: 'force', reason: 'x' },
      ],
    };
    const answer = await trade(ref, {
      buy: [{ item: 'knife', qty: 1 }],
      sell: [{ entry: 'i2', qty: 2 }],
      total: 18,
    });
    expect(answer.refused).toBeUndefined();
    expect(answer.narration).toBe('Mira counts it out. "A pleasure."');
    expect(answer.itemLines).toEqual([
      'You bought the knife from Mira.',
      'You sold ale × 2 to Mira.',
      'You paid 18 coppers to Mira.',
    ]);
    expect(answer.talking).toMatchObject({ characterId: 'mira' });
    expect(mockPrompts).toHaveLength(1);
    expect(mockPrompts[0]).toContain(
      '- You sell ale × 2 and buy the knife, trading with Mira, and pay 18 coppers.'
    );
    expect(mockPrompts[0]).toMatch(/A DEAL DONE with Mira .*SETTLED/);
    expect(mockPrompts[0]).toContain('THE PRICE IS PAID already');
    expect(mockPrompts[0]).not.toContain('THE PLAYER IS SPEAKING TO');

    const save = await dataOf(ref);
    expect(has(save)).toEqual({ copper: 32, ale: 2, knife: 1 });
    expect(save.time).toBe(at(1, 12) + 300);
    expect(save.turn.ap).toBe(0);
    const [turn] = await turnsOf(ref);
    expect(turn.resolution.trade).toMatchObject({
      with: 'mira',
      bought: [{ name: 'knife', qty: 1 }],
      sold: [{ name: 'ale', qty: 2 }],
      total: 18,
    });
    expect(turn.resolution.payments).toEqual([
      expect.objectContaining({ from: 'player', to: 'mira', amount: 18, why: 'trade' }),
    ]);
    const after = await shopOf(ref);
    expect(after).toMatchObject({ till: 118, purse: 32 });
    expect(after.stock.map((r) => [r.id, r.qty])).toEqual([
      ['ale', 12],
      ['knife', 1],
      ['crown', 1],
    ]);
  });

  test('sold alone: Mira pays, and the journal says so', async () => {
    const ref = await game('sold', [{ itemId: 'knife', qty: 3 }]);
    const answer = await trade(ref, { sell: [{ entry: 'i1', qty: 3 }], total: -30 });
    expect(answer.itemLines).toEqual(['You sold knife × 3 to Mira.', 'Mira paid you 30 coppers.']);
    expect(has(await dataOf(ref))).toEqual({ copper: 30 });
  });

  test('without the model the rules’ own line stands', async () => {
    const ref = await game('silent', [{ itemId: 'copper', qty: 5 }]);
    mockState.silent = true;
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    const answer = await trade(ref, { buy: [{ item: 'ale', qty: 1 }], total: 2 });
    quiet.mockRestore();
    expect(answer.narration).toBe('You buy the ale, trading with Mira, and pay 2 coppers.');
    expect(has(await dataOf(ref))).toEqual({ copper: 3, ale: 1 });
  });

  test('a price that changed is sent back for a new yes, with nothing moved or told', async () => {
    const ref = await game('changed', [{ itemId: 'copper', qty: 50 }]);
    const before = await dataOf(ref);
    const answer = await trade(ref, { buy: [{ item: 'knife', qty: 1 }], total: 15 });
    expect(answer).toMatchObject({
      refused: true,
      narration: 'The price has changed. It comes to 20 coppers now.',
      trade: { total: 20 },
    });
    expect(await dataOf(ref)).toEqual(before);
    expect(await turnsOf(ref)).toEqual([]);
    expect(mockPrompts).toEqual([]);
  });

  test('shut, it is refused, and the page is sent no goods', async () => {
    const shut = await game('shut', [{ itemId: 'copper', qty: 50 }], { time: at(2, 4) });
    expect(await shopOf(shut)).toEqual({
      kind: 'tavern',
      name: 'The Gull and Anchor',
      open: false,
      opens: expect.any(String),
    });
    const ale = { buy: [{ item: 'ale', qty: 1 }], total: 2 };
    expect((await trade(shut, ale)).narration).toMatch(/^Mira is shut/);
    await expect(trade(shut, { ...ale, total: 'two' })).rejects.toThrow(/action must be/);
  });
});

'use strict';

/**
 * Actions with a price, in play (planning/currency.md §4.3, §4.4; L-762 /
 * #1135), through loomPlayTurn and loomGetMap with Gemini stubbed, under both
 * built-in systems (MD2), with AP on and off, in an inn on the Shattered Coast:
 *
 *   - the map is sent each price in the world's coins, with why the player
 *     can't pay it; refused, it takes no money, no AP and no turn;
 *   - taken, it is paid once and exactly, with change; the GM is told it is
 *     paid and can't charge for it again; and the turn records who paid whom,
 *     in which coins, and why;
 *   - what someone is paid is on them when they are searched;
 *   - a feature's goes to the character it names, and a type's to the person
 *     asked, one of a group of figures too.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-paying-play --verbose"
 */

const PROJECT = 'demo-loom-paying-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');

const mockCases = {
  'd20-fantasy': BUILT_IN['d20-fantasy'],
  'pool-scifi': BUILT_IN['pool-scifi'],
  'd20-fantasy, AP off': { ...BUILT_IN['d20-fantasy'], ap: false },
  'pool-scifi, AP off': { ...BUILT_IN['pool-scifi'], ap: false },
};
const mockState = { id: 'd20-fantasy' };

const mockCoin = (id, name, value) => ({
  id,
  name,
  kind: 'coin',
  description: '',
  value,
  weight: 0,
  stackable: true,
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
    features: [
      {
        id: 'box',
        name: 'the honesty box',
        x: 3,
        y: 4,
        actions: [
          {
            id: 'put-in',
            label: 'Pay for a candle',
            rule: 'A candle is theirs.',
            price: { amount: 2, to: 'mira' },
          },
        ],
      },
    ],
    walls: [],
    doors: [],
    hazards: [],
    figures: [
      {
        id: 'watch',
        name: 'Watchman',
        statBlock: {
          attributes: { STR: 12, DEX: 12, CON: 10, INT: 8, WIS: 8, CHA: 8, Body: 3, Reflex: 3 },
          attacks: [{ id: 'spear', name: 'Spear', reach: 1, attack: '1d20 + 2', damage: '1d6' }],
        },
        cells: [{ x: 4, y: 2 }],
        side: 'neutral',
        types: ['guide'],
      },
    ],
  });
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const { COAST } = jest.requireActual('./helpers/coast');
  return {
    ...real,
    loadWorld: async (worldId, options) => {
      if (worldId !== COAST.id) return real.loadWorld(worldId, options);
      return {
        ...COAST,
        system: mockCases[mockState.id],
        items: {
          copper: mockCoin('copper', 'Copper', 1),
          penny: mockCoin('penny', 'Silver penny', 10),
        },
        currency: {
          denominations: [
            { itemId: 'penny', name: 'silver penny', plural: 'silver pennies' },
            { itemId: 'copper', name: 'copper', plural: 'coppers' },
          ],
          starting: 0,
        },
        npcTypes: { guide: { interactionPrices: { way: 1 } } },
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
            entrance: null,
            battleMap: { mapId: 'bm_inn' },
          },
        },
        characters: {
          ...COAST.characters,
          mira: {
            id: 'mira',
            name: 'Mira',
            description: 'The innkeeper.',
            placeId: 'plc_inn',
            cell: { x: 3, y: 2 },
            carries: [{ itemId: 'copper', qty: 3 }],
            actions: [
              {
                id: 'mend',
                label: 'Have your coat mended',
                rule: 'Mira stitches the tear.',
                price: { amount: 6 },
                ap: 2,
              },
            ],
          },
        },
        battleMaps: { bm_inn: mockInn() },
      };
    },
  };
});
const mockPrompts = [];
const mockTold = { itemChanges: [] };
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    mockPrompts.push(options.userMessage);
    return {
      narration: 'The needle flashes.',
      inventedEntities: [],
      suggestedActions: [],
      itemChanges: mockTold.itemChanges,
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

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

describe.each(Object.keys(mockCases))('an action with a price under %s', (id) => {
  const system = mockCases[id];
  const off = system.ap === false;
  beforeAll(() => {
    mockState.id = id;
  });
  beforeEach(() => {
    mockPrompts.length = 0;
    mockTold.itemChanges = [];
  });

  // In the inn beside Mira and the box, with these coins.
  async function inTheInn(saveId, coins) {
    const ref = db.collection('loom_saves').doc(`${id.replace(/\W+/g, '-')}-${saveId}`);
    const items = Object.entries(coins).map(([itemId, qty], i) => ({
      id: `i${i + 1}`,
      itemId,
      qty,
      where: 'pack',
    }));
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'shattered-coast',
        name: 'Voyage',
        character: { name: 'Tam', items, sheet: sheets.defaultSheet(system) },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      placeId: 'plc_inn',
      mapId: 'bm_inn',
      cell: { x: 2, y: 3 },
      turn: { n: 1, ap: 20, kept: 0, plan: null },
    });
    return ref;
  }
  const on = (ref) => ({ worldId: 'shattered-coast', saveId: ref.id });
  const play = (ref, action) => loomPlayTurn.run({ data: { ...on(ref), action }, auth: PLAYER });
  const custom = (ref, target, actionId) => play(ref, { verb: 'custom', target, actionId });
  const mapOf = async (ref) => (await loomGetMap.run({ data: on(ref), auth: PLAYER })).battleMap;
  const personOf = async (ref, who) => (await mapOf(ref)).people.find((p) => p.id === who);
  const dataOf = async (ref) => (await ref.get()).data();
  const coinsOf = (list) => Object.fromEntries(list.map((e) => [e.itemId, e.qty]));
  const turnsOf = async (ref) =>
    (await ref.collection('loom_turns').get()).docs.map((d) => d.data());

  test('more than they have: greyed with what is missing, and nothing is spent', async () => {
    const ref = await inTheInn('short', { copper: 4 });
    const no = 'That costs 6 coppers: you are 2 coppers short.';
    expect((await personOf(ref, 'mira')).actions).toEqual([
      expect.objectContaining({ id: 'mend', price: { coins: '6 coppers', no } }),
    ]);
    expect(await custom(ref, 'mira', 'mend')).toMatchObject({ refused: true, narration: no });
    const save = await dataOf(ref);
    expect(coinsOf(save.character.items)).toEqual({ copper: 4 });
    expect(save.turn).toEqual({ n: 1, ap: 20, kept: 0, plan: null });
    expect(save.carried).toBeUndefined();
    expect(await turnsOf(ref)).toEqual([]);
    expect(mockPrompts).toEqual([]);
  });

  test('paid once, with change; the GM is told, and can’t charge again', async () => {
    const ref = await inTheInn('paid', { penny: 1 });
    const { actions } = await personOf(ref, 'mira');
    expect(actions[0].price).toEqual({ coins: '6 coppers' });
    mockTold.itemChanges = [
      { change: 'remove', item: 'copper', qty: 4, reason: 'the price' },
      { change: 'add', item: 'silver penny', qty: 1, reason: 'change' },
    ];
    const answer = await custom(ref, 'mira', 'mend');
    expect(answer.refused).toBeUndefined();
    expect(mockPrompts).toHaveLength(1);
    expect(mockPrompts[0]).toContain(
      '- You pay Mira 6 coppers, handing over 1 silver penny and getting 4 coppers back.'
    );
    expect(mockPrompts[0]).toContain('PAID: the rules have taken its price');
    // One line for the journal, whatever the GM tried (L-764).
    expect(answer.itemLines).toEqual(['You paid 6 coppers to Mira.']);
    // 3 of Mira's own and one the world made up.
    const save = await dataOf(ref);
    expect(coinsOf(save.character.items)).toEqual({ copper: 4 });
    expect(coinsOf(save.carried.mira)).toEqual({ penny: 1 });
    expect(off ? save.turn.acted : save.turn.ap === 20 - actions[0].cost).toBe(true);
    const [turn] = await turnsOf(ref);
    expect(turn.resolution.payments).toEqual([
      {
        from: 'player',
        to: 'mira',
        amount: 6,
        gave: [{ itemId: 'penny', qty: 1 }],
        back: [{ itemId: 'copper', qty: 4 }],
        made: [{ itemId: 'copper', qty: 1 }],
        why: 'Have your coat mended',
      },
    ]);
    expect(turn.resolution.moneyRefused.map((r) => r.why)).toEqual([
      'it is paid already',
      'it is paid already',
    ]);

    // What she was paid is found on her.
    await ref.update({
      figures: { mira: { down: 'out' } },
      turn: { n: 2, ap: 20, kept: 0, plan: null },
    });
    const searched = await play(ref, { verb: 'item', act: 'search', from: 'person:mira' });
    expect(searched.narration).toContain('the Silver penny');
  });

  test('out of AP, the price isn’t taken either', async () => {
    const ref = await inTheInn('tired', { copper: 9 });
    await ref.update({
      turn: { n: 1, ap: 0, kept: 0, plan: null, ...(off ? { acted: true } : {}) },
    });
    expect(await custom(ref, 'mira', 'mend')).toMatchObject({ refused: true });
    expect(coinsOf((await dataOf(ref)).character.items)).toEqual({ copper: 9 });
    expect(mockPrompts).toEqual([]);
  });

  test('a feature’s price goes to whom it names; a type’s to the person asked', async () => {
    const ref = await inTheInn('others', { copper: 3 });
    const box = (await mapOf(ref)).features.find((f) => f.id === 'box');
    expect(box.actions[0].price).toEqual({ coins: '2 coppers' });
    await custom(ref, 'feature:box', 'put-in');
    expect(coinsOf((await dataOf(ref)).carried.mira)).toEqual({ copper: 5 });

    await ref.update({ turn: { n: 2, ap: 20, kept: 0, plan: null } });
    const watchman = (await mapOf(ref)).people.find((p) => p.figure);
    expect(watchman.actions[0]).toMatchObject({ id: 'ask-way', price: { coins: '1 copper' } });
    await custom(ref, watchman.id, 'ask-way');
    const save = await dataOf(ref);
    expect(coinsOf(save.carried[watchman.id])).toEqual({ copper: 1 });
    expect(save.character.items).toEqual([]);
    // With nothing left, both are greyed.
    expect((await personOf(ref, watchman.id)).actions[0].price.no).toBe(
      'That costs 1 copper: you have no money.'
    );
  });
});

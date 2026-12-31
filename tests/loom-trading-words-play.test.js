'use strict';

/**
 * Buying in words and haggling in play (planning/businesses.md §4.4, RB2, RB3;
 * L-784 / #1152), through loomPlayTurn and loomGetMap with Gemini stubbed, under
 * both built-in systems (MD2), at Mira's inn on the Shattered Coast:
 *
 *   - "I'll take the knife" is the window's deal, told once, with INTERPRET and
 *     NARRATE both told what she has;
 *   - asking a price moves nothing, though the GM tries to sell it;
 *   - what she hasn't got is refused in the story;
 *   - a sale made up for a trader is refused at COMMIT, one for someone who
 *     isn't a trader stands;
 *   - a suggestion to buy says what it comes to, and is done on a yes;
 *   - haggling is rolled once, shows in the window and lasts till midnight.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-trading-words-play --verbose"
 */

const PROJECT = 'demo-loom-trading-words-play';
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
        ...(mockState.noShop
          ? {}
          : {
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
            }),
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
const mockRead = [];
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    if (options.systemInstruction.includes('INTERPRET stage')) {
      mockRead.push(options.systemInstruction);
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

describe.each(['d20-fantasy', 'pool-scifi'])('in words with Mira under %s', (id) => {
  beforeAll(() => {
    mockState.system = BUILT_IN[id];
  });
  beforeEach(() => {
    mockPrompts.length = 0;
    mockRead.length = 0;
    Object.assign(mockState, { silent: false, tells: {}, noShop: false });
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
  const say = (ref, actionText, intent) => {
    mockState.intent = { params: {}, ...intent };
    return loomPlayTurn.run({ data: { ...on(ref), actionText }, auth: PLAYER });
  };
  const act = (ref, action) => loomPlayTurn.run({ data: { ...on(ref), action }, auth: PLAYER });
  const dataOf = async (ref) => (await ref.get()).data();
  const turnsOf = async (ref) =>
    (await ref.collection('loom_turns').get()).docs.map((d) => d.data());
  const shopOf = async (ref) => {
    const { battleMap } = await loomGetMap.run({ data: on(ref), auth: PLAYER });
    return battleMap.people.find((p) => p.id === 'mira').shop;
  };
  const has = (save) =>
    Object.fromEntries(save.character.items.map((e) => [e.itemId || e.soft.name, e.qty]));

  const FRESH = { turn: { n: 1, ap: 20, kept: 0, plan: null } }; // talk costs AP, a deal none
  const KNIFE = {
    verb: 'trade',
    targets: ['mira'],
    params: { trade: { buy: [{ item: 'knife' }] } },
  };
  // The GM selling a knife of its own accord.
  const MADE_UP = {
    itemChanges: [{ change: 'add', item: 'knife', from: 'mira', qty: 1, reason: 'sold' }],
    moneyChanges: [
      { from: 'player', to: 'mira', coins: { copper: 20 }, by: 'agreed', reason: 'the knife' },
    ],
  };

  test('"I\'ll take the knife" makes the sale at the window\'s price, told once', async () => {
    const ref = await game('knife', [{ itemId: 'copper', qty: 50 }]);
    mockState.tells = MADE_UP; // it tries to sell it again
    const answer = await say(ref, "I'll take the knife", KNIFE);
    expect(answer.refused).toBeUndefined();
    expect(answer.itemLines).toEqual([
      'You bought the knife from Mira.',
      'You paid 20 coppers to Mira.',
    ]);
    const save = await dataOf(ref);
    expect(has(save)).toEqual({ copper: 30, knife: 1 });
    expect(save.time).toBe(at(1, 12) + 300);
    expect(mockRead[0]).toContain('TRADERS HERE, with what they sell');
    expect(mockRead[0]).toMatch(/Mira \[mira\]: .*knife \[.+?\], 20 coppers each \(2\)/);
    expect(mockPrompts).toHaveLength(1);
    expect(mockPrompts[0]).toMatch(/A DEAL DONE with Mira/);
    expect((await shopOf(ref)).stock.find((r) => r.name === 'knife').qty).toBe(1);
  });

  test('asking its price is talk: she is told what she has, and nothing moves', async () => {
    const ref = await game('price', [{ itemId: 'copper', qty: 50 }], FRESH);
    mockState.tells = MADE_UP;
    await say(ref, 'How much is the knife?', { verb: 'ask', targets: ['mira'] });
    expect(has(await dataOf(ref))).toEqual({ copper: 50 });
    expect(mockPrompts[0]).toContain('WHAT Mira HAS');
    expect(mockPrompts[0]).toContain('knife, 20 coppers each (2)');
    expect(mockPrompts[0]).toContain('THE PLAYER IS SPEAKING TO Mira');
  });

  test("what she hasn't got is refused in the story", async () => {
    const ref = await game('none', [{ itemId: 'copper', qty: 50 }]);
    mockState.tells = MADE_UP;
    const answer = await say(ref, 'I buy a halberd', {
      ...KNIFE,
      params: { trade: { buy: [{ item: 'halberd' }] } },
    });
    expect(answer.narration).toBe('Mira counts it out. "A pleasure."');
    expect(has(await dataOf(ref))).toEqual({ copper: 50 });
    expect(mockPrompts[0]).toContain('Mira has no halberd to sell.');
    expect(mockPrompts[0]).toMatch(/NO DEAL with Mira/);
    expect(mockPrompts[0]).not.toContain('THE PRICE IS PAID already');
  });

  test('a sale the GM makes up is refused for a trader, and stands for anyone else', async () => {
    const paying = { verb: 'pay', targets: ['mira'], params: { pays: true } };
    const ref = await game('made-up', [{ itemId: 'copper', qty: 50 }], FRESH);
    mockState.tells = MADE_UP;
    const answer = await say(ref, 'I pay her', paying);
    expect(has(await dataOf(ref))).toEqual({ copper: 50 });
    expect(answer.itemLines.join(' ')).toContain('buy from Mira by naming what you want');

    mockState.noShop = true;
    const plain = await game('no-shop', [{ itemId: 'copper', qty: 50 }], FRESH);
    await say(plain, 'I pay her', paying);
    expect(has(await dataOf(plain))).toEqual({ copper: 30, knife: 1 });
  });

  test('a suggestion to buy says what it comes to, and a yes does it', async () => {
    const ref = await game('suggested', [{ itemId: 'copper', qty: 50 }]);
    mockState.intent = KNIFE;
    const card = await act(ref, {
      verb: 'suggested',
      text: 'buy the knife',
      act: { verb: 'buy', target: 'mira' },
    });
    expect(card.confirm.lines).toEqual(['Buy the knife from Mira for 20 coppers.']);
    expect(has(await dataOf(ref))).toEqual({ copper: 50 });
    await act(ref, { verb: 'confirm' });
    expect(has(await dataOf(ref))).toEqual({ copper: 30, knife: 1 });
  });

  test('"I\'ll take it" is asked what, and spends nothing', async () => {
    const ref = await game('it', [{ itemId: 'copper', qty: 50 }]);
    const answer = await say(ref, "I'll take it", {
      ...KNIFE,
      params: { trade: { buy: [{ item: 'it' }] } },
    });
    expect(answer).toMatchObject({ refused: true, asked: expect.stringContaining('Name it.') });
    expect(await turnsOf(ref)).toEqual([]);
  });

  test('haggled once a day: rolled on a card, shown in the window, gone by morning', async () => {
    const ref = await game('haggle', [{ itemId: 'copper', qty: 50 }]);
    expect((await shopOf(ref)).haggle).toEqual({ check: expect.any(String) });
    const answer = await act(ref, { verb: 'haggle', with: 'mira' });
    expect(answer.roll).toMatchObject({ dice: expect.any(Array), verdict: expect.any(String) });
    const { off } = answer.trade.haggle;
    expect([0, 10, 20]).toContain(off);
    expect(mockPrompts[0]).toMatch(/HAGGLED with Mira/);
    expect(mockPrompts[0]).not.toContain('THE PRICE IS PAID already');
    const shop = await shopOf(ref);
    expect(shop.haggle).toEqual({ off });
    expect(shop.stock.find((r) => r.name === 'knife').price).toBe(20 - off / 5);
    // In words or by the button, not twice.
    const turns = (await turnsOf(ref)).length;
    const again = await act(ref, { verb: 'haggle', with: 'mira' });
    expect(again).toMatchObject({
      refused: true,
      narration: expect.stringMatching(/already today/),
    });
    expect(await turnsOf(ref)).toHaveLength(turns);
    await say(ref, 'come on, cheaper', { verb: 'haggle', targets: ['mira'] });
    expect((await shopOf(ref)).haggle).toEqual({ off });
    await ref.update({ time: at(2, 12) });
    expect((await shopOf(ref)).haggle).toEqual({ check: expect.any(String) });
    expect((await shopOf(ref)).stock.find((r) => r.name === 'knife').price).toBe(20);
  });
});

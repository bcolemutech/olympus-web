'use strict';

/**
 * The GM moving money in play (planning/currency.md §4.5; L-763 / #1136),
 * through loomPlayTurn with Gemini stubbed, under both built-in systems (MD2),
 * with AP on and off, on the stocked vault (./helpers/stocked.js), with Odo
 * to deal with:
 *
 *   - asking a price takes nothing, though the GM tries to; saying they'll pay
 *     it does, with no roll, and what it buys is theirs; NARRATE is told which;
 *   - a price they can't cover is refused, with a line, recorded, and what it
 *     was for isn't handed over;
 *   - a fine is taken without agreement; a reward arrives; pickpocketing gets
 *     only what someone has;
 *   - words alone move nothing;
 *   - a suggestion that pays is read by INTERPRET, and confirmed as any is.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-money-changes-play --verbose"
 */

const PROJECT = 'demo-loom-money-changes-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');

const mockCases = {
  'd20-fantasy': BUILT_IN['d20-fantasy'],
  'pool-scifi': BUILT_IN['pool-scifi'],
  // Either with AP off (MD9).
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
        system: mockCases[mockState.id],
        locations: {
          ...COAST.locations,
          'widows-reach': { ...COAST.locations['widows-reach'], battleMap: { mapId: 'bm_vault' } },
        },
        items: {
          ...stocked.ITEMS,
          ...stocked.GEAR,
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
        statBlocks: stocked.STAT_BLOCKS,
        characters: {
          ...COAST.characters,
          chr_odo: stocked.ODO({
            locationId: 'widows-reach',
            carries: [{ itemId: 'copper', qty: 7 }],
          }),
        },
        battleMaps: { bm_vault: { ...stocked.STOCKED(), figures: [] } },
      };
    },
  };
});
const mockPrompts = { read: [], told: [] };
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    if (options.systemInstruction.includes('INTERPRET stage')) {
      mockPrompts.read.push(options.systemInstruction);
      return mockState.read;
    }
    mockPrompts.told.push(options.systemInstruction + options.userMessage);
    return {
      narration: 'Odo counts out the coins.',
      inventedEntities: [],
      suggestedActions: [],
      ...mockState.answer,
    };
  },
}));

const path = require('path');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const { loomPlayTurn } = require('../functions/index');
const { makeSave } = require('../functions/loom-models');
const db = getFirestore();
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

const ASKING = { verb: 'ask', targets: ['chr_odo'], params: {} };
const PAYING = { verb: 'pay', targets: ['chr_odo'], params: { pays: true } };
const PRICE = {
  from: 'player',
  to: 'chr_odo',
  coins: { copper: 4 },
  by: 'agreed',
  reason: 'the shield',
};
const SHIELD = { change: 'add', item: 'shield', reason: 'bought from Odo' };

describe.each(Object.keys(mockCases))('the GM and money in play under %s', (id) => {
  const system = mockCases[id];
  beforeAll(() => {
    mockState.id = id;
  });
  beforeEach(() => {
    Object.assign(mockState, { read: ASKING, answer: {} });
    mockPrompts.read.length = 0;
    mockPrompts.told.length = 0;
  });

  async function standing(saveId, coins) {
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
      mapId: 'bm_vault',
      cell: { x: 2, y: 5 },
    });
    return ref;
  }
  // A turn typed (or chosen), read by INTERPRET as `read` and answered so.
  async function play(ref, said, read, answer = {}) {
    Object.assign(mockState, { read, answer });
    // A whole turn each time, whatever the last one cost.
    await ref.update({ turn: { n: 1, ap: 20, kept: 0, plan: null } });
    return loomPlayTurn.run({
      data: {
        worldId: 'shattered-coast',
        saveId: ref.id,
        ...(typeof said === 'string' ? { actionText: said } : { action: said }),
      },
      auth: PLAYER,
    });
  }
  const has = async (ref) =>
    Object.fromEntries(
      (await ref.get()).data().character.items.map((e) => [e.itemId || e.soft.name, e.qty])
    );
  const odoHas = async (ref) => {
    const { carried = {} } = (await ref.get()).data();
    return Object.fromEntries((carried.chr_odo || []).map((e) => [e.itemId, e.qty]));
  };
  const lastTurn = async (ref) => {
    const turns = await ref.collection('loom_turns').orderBy('index', 'desc').limit(1).get();
    return turns.docs[0].data().resolution;
  };

  test('asking a price takes nothing; saying they’ll pay it does', async () => {
    const ref = await standing('price', { penny: 1 });
    const buying = { moneyChanges: [PRICE], itemChanges: [SHIELD] };
    const asked = await play(ref, 'how much for the shield?', ASKING, buying);
    expect(mockPrompts.read[0]).toContain("THE PLAYER'S MONEY: 1 silver penny.");
    expect(mockPrompts.told[0]).toContain('HAS NOT AGREED TO PAY');
    expect(mockPrompts.told[0]).toContain('"moneyChanges"?:');
    expect(asked.itemLines).toEqual([
      "You keep your money: you haven't agreed to pay.",
      "Nothing is handed over: it wasn't paid for.",
    ]);
    expect(await has(ref)).toEqual({ penny: 1 });
    expect(await lastTurn(ref)).toMatchObject({
      moneyRefused: [{ change: PRICE, why: "they haven't agreed to pay" }],
      itemsRefused: [{ why: "it wasn't paid for" }],
    });

    const paid = await play(ref, 'done, here you are', PAYING, buying);
    expect(paid.refused).toBeUndefined();
    expect(paid.roll).toBeUndefined();
    expect(mockPrompts.told[1]).toContain('THE PLAYER AGREES TO PAY');
    expect(paid.itemLines).toEqual(['You paid 4 coppers to Odo.', 'You now have the Shield.']);
    expect(await has(ref)).toEqual({ copper: 6, shield: 1 });
    expect(await odoHas(ref)).toEqual({ copper: 1, penny: 1 });
    expect((await lastTurn(ref)).payments).toEqual([
      expect.objectContaining({ from: 'player', to: 'chr_odo', amount: 4, by: 'agreed' }),
    ]);
  });

  test('a price they can’t cover is refused with a line, and buys nothing', async () => {
    const ref = await standing('short', { copper: 3 });
    const answer = await play(ref, 'I’ll take it', PAYING, {
      moneyChanges: [PRICE],
      itemChanges: [SHIELD],
    });
    expect(answer.itemLines[0]).toBe("You can't pay 4 coppers: you are 1 copper short.");
    expect(await has(ref)).toEqual({ copper: 3 });
    const turn = await lastTurn(ref);
    expect(turn.payments).toBeUndefined();
    expect(turn.moneyRefused[0].why).toBe("they can't pay it");
  });

  test('a fine, a reward and a picked pocket need no agreement', async () => {
    const ref = await standing('others', { copper: 3 });
    const fine = { ...PRICE, coins: { penny: 1 }, by: 'law', reason: 'a fine' };
    const fined = await play(ref, 'shout at Odo', ASKING, { moneyChanges: [fine] });
    expect(fined.itemLines).toEqual(['You paid 3 coppers to Odo.']);
    const pocket = { from: 'chr_odo', to: 'player', coins: { penny: 5 }, by: 'force' };
    const picked = await play(ref, 'ask, and pick his pocket', ASKING, { moneyChanges: [pocket] });
    expect(picked.itemLines).toEqual(['You took 10 coppers from Odo.']);
    expect(await odoHas(ref)).toEqual({});
    const reward = { from: 'chr_odo', to: 'player', coins: { penny: 2 }, reason: 'the ring' };
    const given = await play(ref, 'tell Odo of the ring', ASKING, { moneyChanges: [reward] });
    expect(given.itemLines).toEqual(['Odo gave you 2 silver pennies.']);
    expect(await has(ref)).toEqual({ copper: 10, penny: 2 });
  });

  test('words alone move nothing', async () => {
    const ref = await standing('words', { copper: 3 });
    const answer = await play(ref, 'pay Odo', PAYING, { narration: 'You pay Odo 3 coppers.' });
    expect(answer.itemLines).toBeUndefined();
    expect(await has(ref)).toEqual({ copper: 3 });
    const turn = await lastTurn(ref);
    expect(turn).not.toHaveProperty('payments');
    expect(turn).not.toHaveProperty('moneyRefused');
  });

  test('a suggestion that pays is read by INTERPRET, and pays once confirmed', async () => {
    const ref = await standing('suggested', { copper: 9 });
    const suggestion = {
      verb: 'suggested',
      text: 'Agree to Odo’s price',
      act: { verb: 'talk', target: 'chr_odo' },
    };
    const answer = { moneyChanges: [PRICE] };
    await play(ref, suggestion, PAYING, answer);
    expect(mockPrompts.read).toHaveLength(1);
    expect(await has(ref)).toEqual({ copper: 9 });
    const done = await play(ref, { verb: 'confirm' }, PAYING, answer);
    expect(done.itemLines).toEqual(['You paid 4 coppers to Odo.']);
    expect(await has(ref)).toEqual({ copper: 5 });
  });
});

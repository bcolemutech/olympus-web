'use strict';

/**
 * The GM giving and taking things in play (planning/inventory.md §4.6, RI14;
 * L-776 / #1110), through loomPlayTurn with Gemini stubbed, under both
 * built-in systems (MD2), with AP on and off, on the stocked vault
 * (./helpers/stocked.js):
 *
 *   - a reward NARRATE gives arrives in the pack, its reason in the turn's
 *     record, and its line in the answer; narration alone gives nothing;
 *   - a removal of what they don't carry, and a one-of-a-kind thing that is
 *     elsewhere, are refused, and recorded so;
 *   - too much to carry is left at their feet, or with no battle map refused
 *     with a line;
 *   - something lying in sight is aimed at, reached and picked up in the
 *     story, once; the rules' own pick-up isn't doubled by its telling;
 *   - soft items made up are kept for the world's work list.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-item-changes-play --verbose"
 */

const PROJECT = 'demo-loom-item-changes-play';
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
        items: {
          ...stocked.ITEMS,
          ...stocked.GEAR,
          anvil: { id: 'anvil', name: 'Anvil', kind: 'other', weight: 500, value: 0 },
        },
        carry: { unit: 'lb', limit: 100 },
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
      return mockState.read || { verb: 'look', targets: [], params: {} };
    }
    return {
      narration: 'Odo thanks you, and hands you a shield.',
      inventedEntities: [],
      suggestedActions: [],
      ...(mockState.changes ? { itemChanges: mockState.changes } : {}),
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

beforeAll(() => {
  // Every die rolls high.
  jest.spyOn(crypto, 'randomInt').mockImplementation((min, max) => max - 1);
});
afterAll(async () => {
  crypto.randomInt.mockRestore();
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  await db.recursiveDelete(db.collection('loom_softcanon'));
  functionsTest.cleanup();
});

describe.each(Object.keys(mockCases))('the GM and items in play under %s', (id) => {
  const system = mockCases[id].system;
  beforeAll(() => {
    mockState.id = id;
  });
  beforeEach(() => {
    Object.assign(mockState, { guards: false, changes: null, read: null });
    mockPrompts.length = 0;
  });

  async function standing(saveId, fields = {}) {
    const ref = db.collection('loom_saves').doc(`${id.replace(/\W+/g, '-')}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'shattered-coast',
        name: 'Voyage',
        character: {
          name: 'Tam',
          items: [{ id: 'i1', itemId: 'sword', qty: 1, where: 'main-hand' }],
          sheet: sheets.defaultSheet(system),
        },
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
  const play = (ref, said) =>
    loomPlayTurn.run({
      data: {
        worldId: 'shattered-coast',
        saveId: ref.id,
        ...(typeof said === 'string' ? { actionText: said } : { action: said }),
      },
      auth: PLAYER,
    });
  const dataOf = async (ref) => (await ref.get()).data();
  const pack = async (ref) =>
    (await dataOf(ref)).character.items.map((e) => [e.itemId || e.soft.name, e.qty]);
  const lastTurn = async (ref) => {
    const turns = await ref.collection('loom_turns').orderBy('index', 'desc').limit(1).get();
    return turns.docs[0].data().resolution;
  };
  const SWORD = ['sword', 1];

  test('a reward arrives in the pack, with its reason on record; words alone give nothing', async () => {
    const ref = await standing('reward');
    const none = await play(ref, 'greet Odo');
    expect(none.narration).toContain('hands you a shield');
    expect(none.itemLines).toBeUndefined();
    expect(await pack(ref)).toEqual([SWORD]);
    expect((await lastTurn(ref)).itemChanges).toBeUndefined();

    mockState.changes = [{ change: 'add', item: 'shield', reason: 'for his lost ring' }];
    const given = await play(ref, 'greet Odo');
    expect(given.itemLines).toEqual(['You now have the Shield.']);
    expect(await pack(ref)).toEqual([SWORD, ['shield', 1]]);
    expect((await lastTurn(ref)).itemChanges).toEqual([
      {
        change: 'add',
        item: 'Shield',
        itemId: 'shield',
        qty: 1,
        reason: 'for his lost ring',
        to: 'pack',
      },
    ]);
    // Told of it the next turn, by both.
    mockState.changes = null;
    mockPrompts.length = 0;
    await play(ref, 'look about');
    const asked = mockPrompts.filter((p) => !p.includes('summarizer'));
    expect(asked).toHaveLength(2);
    for (const prompt of asked) {
      expect(prompt).toContain('Wielding: the Short Sword [i1].');
      expect(prompt).toContain('Carrying: the Shield [i2].');
      expect(prompt).toContain('the Brass Key [item:item-key]');
      expect(prompt).not.toContain('item-gem');
    }
  });

  test('what they don’t carry, and the one gem elsewhere, are refused and recorded', async () => {
    const ref = await standing('refused');
    mockState.changes = [
      { change: 'remove', item: 'Long Bow', reason: 'stolen' },
      { change: 'add', item: 'gem', reason: 'a gift' },
    ];
    const answer = await play(ref, 'look about');
    expect(answer.itemLines).toBeUndefined();
    expect(await pack(ref)).toEqual([SWORD]);
    const turn = await lastTurn(ref);
    expect(turn.itemChanges).toBeUndefined();
    expect(turn.itemsRefused).toEqual([
      { change: mockState.changes[0], why: "they don't carry it" },
      { change: mockState.changes[1], why: 'there is one, and it is elsewhere' },
    ]);
  });

  test('too much to carry: at their feet, or with no battle map refused with a line', async () => {
    mockState.changes = [{ change: 'add', item: 'anvil', reason: 'a joke' }];
    const ref = await standing('heavy');
    const left = await play(ref, 'look about');
    expect(left.itemLines).toEqual(["You can't carry the Anvil as well: it is left at your feet."]);
    expect(await pack(ref)).toEqual([SWORD]);
    expect((await dataOf(ref)).mapItems.bm_vault.left).toEqual([
      { id: 'left:1', itemId: 'anvil', qty: 1, at: [12.5, 27.5] },
    ]);
    const off = await standing('heavy-off', {
      location: 'port-meridian',
      mapId: null,
      cell: null,
    });
    const refused = await play(off, 'look about');
    expect(refused.itemLines[0]).toMatch(/The Anvil stays behind\.$/);
    expect((await dataOf(off)).mapItems).toBeUndefined();
  });

  test('picked up in the story: walked to, taken from the ground, and only once', async () => {
    const ref = await standing('ground', { cell: { x: 2, y: 3 } });
    mockState.read = { verb: 'take', targets: ['item:item-key'], params: { tier: 'minor' } };
    mockState.changes = [{ change: 'add', item: 'item:item-key', reason: 'picked up' }];
    const asked = await play(ref, 'pick up the key');
    expect(asked.confirm).toBeTruthy();
    expect(await pack(ref)).toEqual([SWORD]);
    const done = await play(ref, { verb: 'confirm' });
    expect(done.itemLines).toEqual(['You now have the Brass Key.']);
    expect(await pack(ref)).toEqual([SWORD, ['key', 1]]);
    expect((await dataOf(ref)).mapItems.bm_vault.taken).toEqual({ 'item-key': 1 });
  });

  test('a pick-up the rules made and the GM tells isn’t doubled', async () => {
    mockState.guards = true; // seen taking what is Odo's, so it is narrated
    const ref = await standing('ruled');
    mockState.changes = [{ change: 'add', item: 'key', reason: 'picked up' }];
    await play(ref, { verb: 'item', act: 'take', item: 'item-key', from: 'map' });
    expect(await pack(ref)).toEqual([SWORD, ['key', 1]]);
    expect((await lastTurn(ref)).itemsRefused[0].why).toBe('the rules moved it already');
    expect(mockPrompts.join()).toContain('The rules have already moved');
  });

  test('a soft item made up is kept for the work list, counted, and never as an entity', async () => {
    const ref = await standing('soft');
    const name = 'Pearl comb of ' + id;
    mockState.changes = [
      { change: 'add', item: name, reason: 'found', kind: 'treasure', value: 40, weight: 0.1 },
    ];
    await play(ref, 'look about');
    await play(ref, 'look about');
    expect(await pack(ref)).toEqual([SWORD, [name, 2]]);
    const kept = (await db.collection('loom_softcanon').where('type', '==', 'item').get()).docs.map(
      (d) => d.data()
    );
    expect(kept.find((k) => k.name === name)).toMatchObject({
      worldId: 'shattered-coast',
      referenceCount: 2,
      item: { kind: 'treasure', value: 40, weight: 0.1, description: '' },
    });
    const world = (await db.collection('loom_world_state').doc('shattered-coast').get()).data();
    expect(JSON.stringify(world.globalFlags)).not.toContain('comb');
  });
});

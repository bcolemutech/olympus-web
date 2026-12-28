'use strict';

/**
 * Gear that counts, in play (planning/inventory.md §4.2, §4.6; L-777 /
 * #1111), through loomPlayTurn and loomGetMap with Gemini stubbed, under both
 * built-in systems (MD2), with AP on and off:
 *
 *   - a save begun before its world set its starting gear sees it at the first
 *     look, and fights with it; put away, that attack is offered no more, and
 *     refused if it is asked for;
 *   - shots use up what the character carries, on the save, until the weapon is
 *     refused with nothing spent;
 *   - a consumable is used from the menu or by typing it, with no call to
 *     NARRATE, and is gone; its number and price are the map's;
 *   - everyone else fights as they did: their blows are read against the
 *     player's armour, and what they carry isn't on their sheet.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-gear-play --verbose"
 */

const PROJECT = 'demo-loom-gear-play';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const crypto = require('crypto');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const { ATTACKS, GEAR, carry } = require('./helpers/weapons');

const mockCases = Object.fromEntries(
  Object.keys(BUILT_IN).flatMap((id) => [
    [id, { base: id, system: BUILT_IN[id] }],
    [id + ', AP off', { base: id, system: { ...BUILT_IN[id], ap: false } }],
  ])
);
const mockState = { id: 'd20-fantasy', intent: null };
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const { COAST } = jest.requireActual('./helpers/coast');
  const weapons = jest.requireActual('./helpers/weapons');
  return {
    ...real,
    loadWorld: async (worldId, options) => {
      if (worldId !== COAST.id) return real.loadWorld(worldId, options);
      const { base, system } = mockCases[mockState.id];
      const gear = weapons.GEAR[base];
      return {
        ...COAST,
        system,
        items: weapons.catalogOf(base),
        rules: {
          ...COAST.rules,
          startingItems: [
            { itemId: gear.melee.id, qty: 1, slot: 'main-hand' },
            { itemId: gear.ranged.id, qty: 1 },
            { itemId: gear.ammo.id, qty: 2 },
          ],
        },
        locations: {
          ...COAST.locations,
          'widows-reach': { ...COAST.locations['widows-reach'], battleMap: { mapId: 'bm_hall' } },
        },
        characters: {
          ...COAST.characters,
          grell: {
            id: 'grell',
            name: 'Grell',
            description: 'A bandit with a notched blade.',
            locationId: 'widows-reach',
            cell: { x: 2, y: 2 },
            side: 'hostile',
            sheet: {
              ...jest.requireActual('../functions/loom-canon/sheets').defaultSheet(system),
              level: 5,
              attacks: weapons.ATTACKS[base].slice(0, 1),
              resources: Object.fromEntries(
                system.sheet.resources.map((r) => [r.id, { current: 5 }])
              ),
            },
            carries: [{ id: 'c1', itemId: gear.armour.id }],
          },
        },
        battleMaps: {
          // A wall across the north of it: whoever is behind it is out of sight.
          bm_hall: jest.requireActual('./helpers/grid').gridMap({
            id: 'bm_hall',
            name: 'The hall',
            width: 10,
            height: 5,
            entries: [{ id: 'door', x: 1, y: 2 }],
            exits: [{ id: 'out', name: 'the door', x: 0, y: 2, to: 'out' }],
            walls: [
              {
                points: [
                  { x: 5, y: 0 },
                  { x: 5, y: 3 },
                ],
              },
            ],
          }),
        },
      };
    },
  };
});
const mockPrompts = [];
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    if (options.systemInstruction.includes('COMBAT TURN stage')) return {};
    if (options.systemInstruction.includes('INTERPRET stage')) {
      mockPrompts.push('INTERPRET ' + options.systemInstruction);
      return mockState.intent;
    }
    mockPrompts.push('NARRATE ' + options.userMessage);
    return { narration: 'Steel rings out.', inventedEntities: [], suggestedActions: [] };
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

// In a fight with Grell, their turn.
const fighting = () => ({
  fight: {
    id: 'fight-1',
    mapId: 'bm_hall',
    by: 'seen',
    round: 2,
    order: ['player', 'grell'],
    turn: 'player',
    combatants: {
      player: { kind: 'player', side: 'party', name: 'Tam', initiative: 15, kept: 0 },
      grell: { kind: 'character', side: 'hostile', name: 'Grell', initiative: 5, kept: 0 },
    },
  },
});

let face = 1; // every die rolls this
beforeAll(() => {
  jest
    .spyOn(crypto, 'randomInt')
    .mockImplementation((min, max) => Math.min(max - 1, min + face - 1));
});
afterAll(async () => {
  crypto.randomInt.mockRestore();
  await db.recursiveDelete(db.collection('loom_saves'));
  await db.recursiveDelete(db.collection('loom_world_state'));
  functionsTest.cleanup();
});

describe.each(Object.keys(mockCases))('gear in play under %s', (id) => {
  const { base, system } = mockCases[id];
  const off = system.ap === false;
  const G = GEAR[base];
  const [melee, ranged] = ATTACKS[base].map((a) => a.id);
  beforeAll(() => {
    mockState.id = id;
  });
  beforeEach(() => {
    mockState.intent = null;
    mockPrompts.length = 0;
    face = 1;
  });

  // Beside Grell. With no `things`, a save from before the world had any gear.
  async function standing(saveId, things = null, { sheet = {}, ...fields } = {}) {
    const ref = db.collection('loom_saves').doc(`${id.replace(/\W+/g, '-')}-${saveId}`);
    const character = { name: 'Tam', sheet: { ...sheets.defaultSheet(system), ...sheet } };
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: 'shattered-coast',
        name: 'Voyage',
        character: things ? { ...character, items: carry(base, things), geared: true } : character,
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      mapId: 'bm_hall',
      cell: { x: 1, y: 2 },
      turn: { n: 1, ap: 20, kept: 0, plan: null },
      ...fields,
    });
    return ref;
  }
  const on = (ref) => ({ worldId: 'shattered-coast', saveId: ref.id });
  const play = (ref, data) => loomPlayTurn.run({ data: { ...on(ref), ...data }, auth: PLAYER });
  const viewOf = async (ref) =>
    JSON.parse(JSON.stringify(await loomGetMap.run({ data: on(ref), auth: PLAYER })));
  const saved = async (ref) => (await ref.get()).data();
  const attack = (ref, which) =>
    play(ref, { action: { verb: 'attack', target: 'grell', attack: which } });
  const have = async (ref, key) =>
    ((await saved(ref)).character.items || []).reduce(
      (n, e) => n + (e.itemId === G[key].id ? e.qty : 0),
      0
    );
  const offered = async (ref) => (await viewOf(ref)).combat.attacks.map((a) => a.id);
  const entryOf = async (ref, key) =>
    (await saved(ref)).character.items.find((e) => e.itemId === G[key].id).id;

  test('starting gear counts from the first look; put away, its attack is gone', async () => {
    const ref = await standing('old');
    expect(await offered(ref)).toEqual([melee, 'unarmed']);
    const hit = await attack(ref, melee);
    expect(hit.refused).toBeUndefined();
    expect((await saved(ref)).character).toMatchObject({ geared: true });
    await ref.update({ fight: null, figures: {}, turn: { n: 2, ap: 20, kept: 0, plan: null } });
    await play(ref, {
      action: { verb: 'item', act: 'unequip', item: await entryOf(ref, 'melee') },
    });
    expect(await offered(ref)).toEqual(['unarmed']);
    const gone = await attack(ref, melee);
    expect(gone).toMatchObject({ refused: true });
    expect(gone.narration).toContain(`You have no attack called ${melee} (Unarmed)`);
    expect(JSON.stringify((await viewOf(ref)).character.attacks)).not.toContain(`"${melee}"`);
  });

  test('shots use up what they carry, then the weapon is refused, nothing spent', async () => {
    const ref = await standing('shots', { ranged: 'main-hand', ammo: ['pack', 2] });
    const left = async () => (await viewOf(ref)).combat.attacks[0].uses;
    expect(await left()).toEqual({ name: G.ammo.name, left: 2 });
    for (const n of [1, 0]) {
      await attack(ref, ranged);
      expect(await have(ref, 'ammo')).toBe(n);
      expect(await left()).toEqual({ name: G.ammo.name, left: n });
      await ref.update({ turn: { n: 2, ap: 20, kept: 0, plan: null } });
    }
    const none = await attack(ref, ranged);
    expect(none).toMatchObject({
      refused: true,
      narration: `You're out of ${G.ammo.name.toLowerCase()}s.`,
    });
    const { turn } = await saved(ref);
    expect(turn.ap).toBe(20);
    expect(turn.acted).toBeFalsy();
  });

  test('a readied shot at a foe who comes into sight is taken from the pack too', async () => {
    const ref = await standing('ready', { ranged: 'main-hand', ammo: ['pack', 2] }, fighting());
    await ref.update({ figures: { grell: { cell: { x: 7, y: 0 } } } });
    const readied = await play(ref, { action: { verb: 'ready', attack: ranged } });
    expect(readied.refused).toBeUndefined();
    expect(await have(ref, 'ammo')).toBe(2);
    const round = await play(ref, { action: { verb: 'end-turn' } });
    expect(JSON.stringify(round)).toContain('into your readied');
    expect(await have(ref, 'ammo')).toBe(1);
    expect((await saved(ref)).character.sheet.gear || {}).not.toHaveProperty('spent');
  });

  test('a potion from the menu or typed: used up, unnarrated, at the price sent', async () => {
    const low = { ...sheets.defaultSheet(system).resources, health: { current: 1 } };
    const ref = await standing('potion', { potion: ['pack', 2] }, { sheet: { resources: low } });
    const card = (await viewOf(ref)).carrying.items[0];
    expect(card.numbers[0]).toMatch(/^Restores /);
    const drunk = await play(ref, { action: { verb: 'item', act: 'use', item: card.id } });
    expect(drunk).toMatchObject({ ruled: true });
    expect(drunk.narration).toContain(`You use the ${G.potion.name}.`);
    const { character, turn } = await saved(ref);
    const { current } = character.sheet.resources.health;
    expect(current).toBeGreaterThan(1);
    expect(await have(ref, 'potion')).toBe(1);
    if (off) expect(turn.acted).toBe(true);
    else expect(20 - turn.ap).toBe(card.use.cost);
    expect(mockPrompts).toEqual([]);

    await ref.update({
      turn: { n: 2, ap: 20, kept: 0, plan: null },
      'character.sheet.resources.health.current': 1,
    });
    mockState.intent = { verb: 'drink', targets: [card.id], params: {} };
    const typed = await play(ref, { actionText: 'I drink the last one' });
    expect(typed.narration).toContain(`You use the ${G.potion.name}.`);
    expect(await have(ref, 'potion')).toBe(0);
    expect(mockPrompts).toHaveLength(1);
    expect(mockPrompts[0]).toContain('To drink, eat or use up one of them');
  });

  test('a foe’s blow is read against the player’s armour', async () => {
    face = 6;
    const blow = async (name, where) => {
      const ref = await standing(name, { armour: where }, fighting());
      const { turns } = await play(ref, { action: { verb: 'end-turn' } });
      expect((await saved(ref)).figures.grell || {}).not.toHaveProperty('sheet.gear');
      return turns.find((t) => t.id === 'grell').attack.card.difficulty;
    };
    const more = (await blow('worn', 'body')) - (await blow('bare', 'pack'));
    expect(more).toBe(base === 'd20-fantasy' ? 4 : 1);
  });
});

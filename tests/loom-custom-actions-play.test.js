'use strict';

/**
 * Custom actions on characters, places and features (planning/click-actions.md
 * §3.1 CK4, §4.3, §4.4; L-743 / #942), played through loomPlayTurn with
 * Gemini stubbed, under both built-in systems. No INTERPRET call is made.
 *
 *   - A character's action, from in sight and within 6 squares, is narrated
 *     with its rule given to the GM, and costs AP; out of sight, or out of
 *     range, it is refused and nothing is spent.
 *   - A feature's needs the player beside it.
 *   - What `requires` isn't met is refused, and hidden from the map the page
 *     is sent (C9); the page never sees a rule or what a thing requires.
 *   - A place in town needs the player at its door; a point of interest, in it.
 *   - An action the thing doesn't carry is refused.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-custom-actions-play --verbose"
 */

const PROJECT = 'demo-loom-custom-actions';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const { pack } = require('../functions/loom-turn/town-seen');

const pt = (x, y) => ({ x, y });

// The Gull and Anchor 12 × 6: a wall down x = 6 with a shut door in it; Mira
// in the taproom, Grell in the back room beyond; the ale tap on the wall.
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
        id: 'tap',
        name: 'the ale tap',
        x: 2,
        y: 0,
        actions: [
          {
            id: 'pull-tap',
            label: 'Pull the tap',
            rule: 'The tap coughs, then pours a thin stream of the inn’s worst ale.',
            ap: 4,
          },
        ],
      },
      { id: 'hearth', name: 'the hearth', x: 4, y: 5 },
    ],
    walls: [{ points: [pt(6, 0), pt(6, 2)] }, { points: [pt(6, 3), pt(6, 6)] }],
    doors: [{ id: 'back-door', name: 'the back door', from: pt(6, 2), to: pt(6, 3) }],
    hazards: [],
  });

const mockCases = {
  'd20-fantasy': BUILT_IN['d20-fantasy'],
  'pool-scifi': BUILT_IN['pool-scifi'],
};
const mockState = { id: 'd20-fantasy' };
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
        locations: {
          ...COAST.locations,
          'widows-reach': {
            ...COAST.locations['widows-reach'],
            town: {
              ground: {
                buildings: [
                  { name: 'the warehouse', points: [pt(600, 600), pt(700, 600), pt(700, 700)] },
                ],
                water: [],
                walls: [],
                crossings: [],
              },
            },
          },
          'skeleton-cove': {
            ...COAST.locations['skeleton-cove'],
            actions: [
              {
                id: 'pray',
                label: 'Pray at the cairn',
                rule: 'The wind drops for a breath, and a gull lands on the stones.',
              },
            ],
          },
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
            entrance: null,
            position: pt(200, 800),
            battleMap: { mapId: 'bm_inn' },
            actions: [
              {
                id: 'rent-room',
                label: 'Rent a room',
                category: 'talk',
                rule: 'Mira names a price of two silver and hands over a rusty key.',
              },
            ],
          },
        },
        characters: {
          ...COAST.characters,
          mira: {
            id: 'mira',
            name: 'Mira',
            description: 'The innkeeper.',
            placeId: 'plc_inn',
            cell: pt(4, 1),
            actions: [
              {
                id: 'ask-rumours',
                label: 'Ask for rumours',
                category: 'talk',
                rule: 'Mira lowers her voice: three lanterns in the window mean the smugglers are in.',
                ap: 3,
              },
              {
                id: 'ask-cellar',
                label: 'Ask about the cellar',
                rule: 'Mira glances at the stairs and whispers that the cellar has a second door.',
                requires: { item: 'brass key' },
              },
              {
                id: 'ask-back-door',
                label: 'Ask her to open the back door',
                rule: 'Mira unbars the back door for you, grumbling.',
                requires: { door: { map: 'bm_inn', id: 'back-door', state: 'open' } },
              },
            ],
          },
          grell: {
            id: 'grell',
            name: 'Grell',
            description: 'A smuggler.',
            placeId: 'plc_inn',
            cell: pt(10, 2),
            actions: [
              { id: 'whisper', label: 'Whisper a password', rule: 'Grell stiffens, then nods.' },
            ],
          },
        },
        battleMaps: { bm_inn: mockInn() },
      };
    },
  };
});
const prompts = [];
let interpreted = 0;
jest.mock('../functions/gemini', () => ({
  callGemini: async (options) => {
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    if (options.systemInstruction.includes('INTERPRET stage')) {
      interpreted += 1;
      return { verb: 'look', targets: [], params: {} };
    }
    prompts.push(options.userMessage);
    return { narration: 'The room listens.', inventedEntities: [], suggestedActions: [] };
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
const WORLD = 'shattered-coast';

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  functionsTest.cleanup();
});

describe.each(Object.keys(mockCases))('Custom actions under %s', (id) => {
  const system = mockCases[id];
  beforeAll(() => {
    mockState.id = id;
  });
  beforeEach(() => {
    prompts.length = 0;
    interpreted = 0;
  });

  async function newSave(saveId, where, character = {}) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: WORLD,
        name: 'Voyage',
        character: { name: 'Tam', sheet: sheets.defaultSheet(system), ...character },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      placeId: null,
      mapId: null,
      cell: null,
      discovered: ['widows-reach', 'skeleton-cove', 'the-drowned-shoals'],
      ...where,
    });
    // The west half of the town seen, so its places are found (a town with ground).
    const squares = new Uint8Array(200 * 200);
    for (let y = 0; y < 200; y++) for (let x = 0; x < 100; x++) squares[y * 200 + x] = 1;
    await ref
      .collection('seenTowns')
      .doc('widows-reach')
      .set({ locationId: 'widows-reach', side: 200, squares: pack(squares) });
    return ref;
  }
  // In the inn, on its map, at a square.
  const inTheInn = (saveId, cell = pt(2, 3), character) =>
    newSave(saveId, { placeId: 'plc_inn', mapId: 'bm_inn', cell }, character);

  const play = (ref, action) =>
    loomPlayTurn.run({ data: { worldId: WORLD, saveId: ref.id, action }, auth: PLAYER });
  const custom = (ref, target, actionId) => play(ref, { verb: 'custom', target, actionId });
  const mapOf = (ref) => loomGetMap.run({ data: { worldId: WORLD, saveId: ref.id }, auth: PLAYER });
  const saved = async (ref) => (await ref.get()).data();
  const turns = async (ref) => (await ref.collection('loom_turns').get()).size;
  const apLeft = async (ref) => (await mapOf(ref)).turn.ap;

  describe('a character’s action', () => {
    test('in sight and in range: narrated with its rule, no INTERPRET, AP spent', async () => {
      const ref = await inTheInn('mira');
      const before = await apLeft(ref);
      const answer = await custom(ref, 'mira', 'ask-rumours');
      expect(answer.refused).toBeUndefined();
      expect(answer.narration).toBe('The room listens.');
      expect(interpreted).toBe(0);
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain('PLAYER ACTION:\nAsk for rumours');
      expect(prompts[0]).toContain('- You ask for rumours.');
      expect(prompts[0]).toContain('CUSTOM ACTION: the player chose "Ask for rumours" at Mira.');
      expect(prompts[0]).toContain('three lanterns in the window mean the smugglers are in');
      expect(await apLeft(ref)).toBeLessThan(before);
      expect(await turns(ref)).toBe(1);
    });

    test('out of sight: refused, nothing spent, no model', async () => {
      const ref = await inTheInn('grell');
      const before = await apLeft(ref);
      const answer = await custom(ref, 'grell', 'whisper');
      expect(answer).toMatchObject({ refused: true });
      expect(answer.narration).toMatch(/see|sight/i);
      expect(prompts).toHaveLength(0);
      expect(interpreted).toBe(0);
      expect(await apLeft(ref)).toBe(before);
      expect(await turns(ref)).toBe(0);
    });

    test('in sight but beyond 6 squares: refused, nothing spent', async () => {
      // The back door open, the far room is in sight along its row; Grell is 9 squares off.
      const ref = await newSave('grell-far', {
        placeId: 'plc_inn',
        mapId: 'bm_inn',
        cell: pt(1, 2),
        doors: { bm_inn: { 'back-door': 'open' } },
      });
      const grell = (await mapOf(ref)).battleMap.people.find((p) => p.id === 'grell');
      expect(grell).toBeTruthy();
      const before = await apLeft(ref);
      const answer = await custom(ref, 'grell', 'whisper');
      expect(answer).toMatchObject({
        refused: true,
        narration: 'You need to be closer to Grell (within 6 squares).',
      });
      expect(prompts).toHaveLength(0);
      expect(await apLeft(ref)).toBe(before);
      expect(await turns(ref)).toBe(0);
    });

    test('an action they don’t carry, or someone else’s: refused', async () => {
      const ref = await inTheInn('wrong');
      const none = await custom(ref, 'mira', 'whisper');
      expect(none).toMatchObject({
        refused: true,
        narration: "There's nothing like that to do here.",
      });
      const nobody = await custom(ref, 'nobody-here', 'whisper');
      expect(nobody).toMatchObject({ refused: true });
      expect(prompts).toHaveLength(0);
      expect(await turns(ref)).toBe(0);
    });
  });

  describe('a feature’s action', () => {
    test('beside it: narrated with its rule, at its own AP price', async () => {
      const ref = await inTheInn('tap', pt(2, 1));
      const before = await apLeft(ref);
      const asked = (await mapOf(ref)).battleMap.features.find((f) => f.id === 'tap');
      expect(asked.actions).toEqual([
        expect.objectContaining({ id: 'pull-tap', label: 'Pull the tap', category: 'interact' }),
      ]);
      const answer = await custom(ref, 'feature:tap', 'pull-tap');
      expect(answer.refused).toBeUndefined();
      expect(prompts[0]).toContain(
        'CUSTOM ACTION: the player chose "Pull the tap" at the ale tap.'
      );
      expect(prompts[0]).toContain('pours a thin stream of the inn’s worst ale');
      expect(before - (await apLeft(ref))).toBe(asked.actions[0].cost);
      expect(interpreted).toBe(0);
    });

    test('not beside it: refused, nothing spent', async () => {
      const ref = await inTheInn('tap-far', pt(2, 3));
      const before = await apLeft(ref);
      const answer = await custom(ref, 'feature:tap', 'pull-tap');
      expect(answer).toMatchObject({
        refused: true,
        narration: 'You need to be beside the ale tap.',
      });
      expect(prompts).toHaveLength(0);
      expect(await apLeft(ref)).toBe(before);
    });

    test('a feature that isn’t on this map: refused', async () => {
      const ref = await inTheInn('tap-gone');
      const answer = await custom(ref, 'feature:well', 'pull-tap');
      expect(answer).toMatchObject({ refused: true });
      expect(prompts).toHaveLength(0);
    });
  });

  describe('what it requires', () => {
    test('an item not carried: refused, hidden from the map; carried: offered and taken', async () => {
      const without = await inTheInn('no-key');
      const hidden = (await mapOf(without)).battleMap.people.find((p) => p.id === 'mira');
      expect(hidden.actions.map((a) => a.id)).toEqual(['ask-rumours']);
      const refused = await custom(without, 'mira', 'ask-cellar');
      expect(refused).toMatchObject({ refused: true, narration: 'You need brass key for that.' });
      expect(prompts).toHaveLength(0);
      expect(await turns(without)).toBe(0);

      // Item names match as the doors' keys do: any case, an article ignored.
      const withKey = await inTheInn('key', pt(2, 3), { inventory: ['A Brass Key'] });
      const shown = (await mapOf(withKey)).battleMap.people.find((p) => p.id === 'mira');
      expect(shown.actions.map((a) => a.id)).toEqual(['ask-rumours', 'ask-cellar']);
      const answer = await custom(withKey, 'mira', 'ask-cellar');
      expect(answer.refused).toBeUndefined();
      expect(prompts[0]).toContain('the cellar has a second door');
    });

    test('a door in a state: refused while it is shut, offered once it is open', async () => {
      const shut = await inTheInn('door-shut');
      const refused = await custom(shut, 'mira', 'ask-back-door');
      expect(refused).toMatchObject({
        refused: true,
        narration: 'That needs the back door to be open.',
      });
      const open = await newSave('door-open', {
        placeId: 'plc_inn',
        mapId: 'bm_inn',
        cell: pt(2, 3),
        doors: { bm_inn: { 'back-door': 'open' } },
      });
      const shown = (await mapOf(open)).battleMap.people.find((p) => p.id === 'mira');
      expect(shown.actions.map((a) => a.id)).toContain('ask-back-door');
      const answer = await custom(open, 'mira', 'ask-back-door');
      expect(answer.refused).toBeUndefined();
      expect(prompts[0]).toContain('Mira unbars the back door for you');
    });
  });

  describe('a place’s action', () => {
    test('standing at a place in town: narrated; from far off, refused', async () => {
      const near = await newSave('inn-door', { townPoint: pt(200, 800) });
      const answer = await custom(near, 'plc_inn', 'rent-room');
      expect(answer.refused).toBeUndefined();
      expect(prompts[0]).toContain('CUSTOM ACTION: the player chose "Rent a room"');
      expect(prompts[0]).toContain('two silver');
      expect(interpreted).toBe(0);

      const far = await newSave('inn-far', { townPoint: pt(800, 100) });
      const refused = await custom(far, 'plc_inn', 'rent-room');
      expect(refused).toMatchObject({
        refused: true,
        narration: 'You are not at The Gull and Anchor: go there first.',
      });
      expect(prompts).toHaveLength(1);
    });

    test('the map offers a place’s actions only while the player is at it', async () => {
      const near = await mapOf(await newSave('map-near', { townPoint: pt(200, 800) }));
      const inn = near.town.places.find((p) => p.id === 'plc_inn');
      expect(inn.actions).toEqual([{ id: 'rent-room', label: 'Rent a room', category: 'talk' }]);
      const far = await mapOf(await newSave('map-far', { townPoint: pt(100, 880) }));
      expect(far.town.places.find((p) => p.id === 'plc_inn').actions).toBeUndefined();
    });

    test('a point of interest: in it, narrated; elsewhere, refused', async () => {
      const there = await newSave('cove', { location: 'skeleton-cove' });
      const answer = await custom(there, 'skeleton-cove', 'pray');
      expect(answer.refused).toBeUndefined();
      expect(prompts[0]).toContain('a gull lands on the stones');
      const places = (await mapOf(there)).places;
      expect(places.find((p) => p.id === 'skeleton-cove').actions).toEqual([
        { id: 'pray', label: 'Pray at the cairn', category: 'interact' },
      ]);
      const away = await newSave('cove-away', { townPoint: pt(200, 800) });
      const refused = await custom(away, 'skeleton-cove', 'pray');
      expect(refused).toMatchObject({ refused: true });
      expect((await mapOf(away)).places.find((p) => p.id === 'skeleton-cove').actions).toBe(
        undefined
      );
    });
  });

  describe('what the page is sent, and what it may ask', () => {
    test('never a rule or what an action requires', async () => {
      const ref = await inTheInn('secrets', pt(2, 3), { inventory: ['brass key'] });
      const text = JSON.stringify(await mapOf(ref));
      expect(text).toContain('Ask for rumours');
      expect(text).not.toContain('lanterns');
      expect(text).not.toContain('"rule"');
      expect(text).not.toContain('requires');
      expect(text).not.toContain('two silver');
    });

    test('a malformed custom action is turned down before anything runs', async () => {
      const ref = await inTheInn('bad');
      await expect(play(ref, { verb: 'custom', target: 'mira' })).rejects.toThrow(/action must be/);
      await expect(custom(ref, 'mira', 'Ask For Rumours')).rejects.toThrow(/action must be/);
      await expect(custom(ref, 'a b', 'ask-rumours')).rejects.toThrow(/action must be/);
      expect(prompts).toHaveLength(0);
      expect(await saved(ref)).toBeTruthy();
    });
  });
});

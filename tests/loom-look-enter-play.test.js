'use strict';

/**
 * Look and Enter (planning/click-actions.md §3.1 CK2, §4.3; L-742 / #941),
 * played through loomPlayTurn with Gemini stubbed, under both built-in
 * systems. No INTERPRET call is made for either.
 *
 *   - Look at someone on a battle map, a place in town, a spot in the street,
 *     a place or a route on the world map: free (no AP, no time, no turn
 *     recorded), the GM given only what the save knows; someone out of sight,
 *     a place not found and a spot never seen are refused, and nothing hidden
 *     is named.
 *   - Enter: from a building's door in town onto its map, at its entry,
 *     narrated as moving there is; from far off, a place not found, or one
 *     with nothing to go into, refused, nothing changed; a point of interest
 *     on the world map, from standing at it off its map.
 *   - The map says what can be entered now, for the click menu (C9).
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-look-enter-play --verbose"
 */

const PROJECT = 'demo-loom-look-enter';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const { pack } = require('../functions/loom-turn/town-seen');

const pt = (x, y) => ({ x, y });
const rect = (x0, y0, x1, y1) => [pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1)];

// The Gull and Anchor 12 × 6: a wall down x = 6 with a shut door in it; Mira
// in the taproom, Grell in the back room beyond.
const mockInn = () =>
  jest.requireActual('./helpers/grid').gridMap({
    id: 'bm_inn',
    name: 'The Gull and Anchor',
    width: 12,
    height: 6,
    image: null,
    entries: [{ id: 'door', x: 1, y: 3 }],
    exits: [{ id: 'out', name: 'the street door', x: 0, y: 3, to: 'out' }],
    features: [{ id: 'tap', name: 'the ale tap', x: 2, y: 0 }],
    walls: [{ points: [pt(6, 0), pt(6, 2)] }, { points: [pt(6, 3), pt(6, 6)] }],
    doors: [{ id: 'back-door', name: 'the back door', from: pt(6, 2), to: pt(6, 3) }],
    hazards: [],
  });
const mockCove = () =>
  jest.requireActual('./helpers/grid').gridMap({
    id: 'bm_cove',
    name: 'The cove',
    width: 6,
    height: 6,
    image: null,
    entries: [{ id: 'beach', x: 2, y: 2 }],
    exits: [{ id: 'out', name: 'the cliff path', x: 0, y: 0, to: 'out' }],
    features: [],
  });

const mockPlace = (id, name, position, extra = {}) => ({
  id,
  locationId: 'widows-reach',
  name,
  kind: 'building',
  description: `${name}, as the locals know it.`,
  sources: { description: 'mcp' },
  connections: [],
  npcIds: [],
  rules: {},
  entrance: null,
  position,
  ...extra,
});

const mockCases = {
  'd20-fantasy': BUILT_IN['d20-fantasy'],
  'pool-scifi': BUILT_IN['pool-scifi'],
};
const mockState = { id: 'd20-fantasy' };
jest.mock('../functions/loom-canon', () => {
  const real = jest.requireActual('../functions/loom-canon');
  const { COAST } = jest.requireActual('./helpers/coast');
  const { GATEWAY } = jest.requireActual('./helpers/towns');
  return {
    ...real,
    loadWorld: async (worldId, options) => {
      if (worldId !== COAST.id) return real.loadWorld(worldId, options);
      return {
        ...COAST,
        system: mockCases[mockState.id],
        locations: {
          ...COAST.locations,
          // A town with ground: its west half seen by the saves here.
          'widows-reach': {
            ...COAST.locations['widows-reach'],
            town: {
              ground: {
                buildings: [{ name: 'the warehouse', points: rect(600, 600, 700, 700) }],
                water: [],
                walls: [],
                crossings: [],
              },
            },
          },
          'skeleton-cove': { ...COAST.locations['skeleton-cove'], battleMap: { mapId: 'bm_cove' } },
        },
        places: {
          plc_gate: mockPlace('plc_gate', 'The Sea Gate', pt(100, 900), {
            kind: 'gate',
            entrance: { via: ['road', 'trail', 'sea'] },
            battleMap: { mapId: GATEWAY.id },
          }),
          plc_inn: mockPlace('plc_inn', 'The Gull and Anchor', pt(200, 800), {
            kind: 'inn',
            description: 'A low tavern by the quay.',
            battleMap: { mapId: 'bm_inn' },
          }),
          // Nothing to go into: no map.
          plc_chandlery: mockPlace('plc_chandlery', 'The Chandlery', pt(300, 700)),
          // In the unseen east half: never found.
          plc_den: mockPlace('plc_den', "The Smugglers' Den", pt(900, 100), {
            battleMap: { mapId: 'bm_inn' },
          }),
        },
        characters: {
          ...COAST.characters,
          mira: {
            id: 'mira',
            name: 'Mira',
            description: 'The innkeeper.',
            placeId: 'plc_inn',
            cell: pt(4, 1),
          },
          grell: {
            id: 'grell',
            name: 'Grell',
            description: 'A smuggler.',
            placeId: 'plc_inn',
            cell: pt(10, 4),
          },
        },
        battleMaps: { bm_inn: mockInn(), bm_cove: mockCove(), [GATEWAY.id]: GATEWAY },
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
    return { narration: 'Salt and tar.', inventedEntities: [], suggestedActions: [] };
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
const { UNKNOWN } = require('../functions/loom-turn/town-found');
const db = getFirestore();
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };
const WORLD = 'shattered-coast';

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_saves'));
  functionsTest.cleanup();
});

// The west half of the town seen (x < 500): the gate, the inn and the
// chandlery found; the den not.
function westSeen() {
  const squares = new Uint8Array(200 * 200);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 100; x++) squares[y * 200 + x] = 1;
  return { locationId: 'widows-reach', side: 200, squares: pack(squares) };
}

describe.each(Object.keys(mockCases))('Look and Enter under %s', (id) => {
  const system = mockCases[id];
  beforeAll(() => {
    mockState.id = id;
  });
  beforeEach(() => {
    prompts.length = 0;
    interpreted = 0;
  });

  async function newSave(saveId, where) {
    const ref = db.collection('loom_saves').doc(`${id}-${saveId}`);
    await ref.set({
      ...makeSave({
        ownerUid: PLAYER.uid,
        worldId: WORLD,
        name: 'Voyage',
        character: { name: 'Tam', sheet: sheets.defaultSheet(system) },
        location: 'widows-reach',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      placeId: null,
      mapId: null,
      cell: null,
      // Where it began, and its neighbours (as a new game records them).
      discovered: ['widows-reach', 'skeleton-cove', 'the-drowned-shoals'],
      ...where,
    });
    await ref.collection('seenTowns').doc('widows-reach').set(westSeen());
    return ref;
  }
  // On the street at a point, in the town.
  const onStreet = (saveId, point) => newSave(saveId, { townPoint: point });
  // In the inn, on its map, in its taproom.
  const inTheInn = (saveId) =>
    newSave(saveId, { placeId: 'plc_inn', mapId: 'bm_inn', cell: pt(2, 3) });

  const play = (ref, action) =>
    loomPlayTurn.run({ data: { worldId: WORLD, saveId: ref.id, action }, auth: PLAYER });
  const look = (ref, target) => play(ref, { verb: 'look', ...target });
  const enter = (ref, place) => play(ref, { verb: 'enter', place });
  const saved = async (ref) => (await ref.get()).data();
  const turns = async (ref) => (await ref.collection('loom_turns').get()).size;
  // Look is free: the save as it was, and no turn recorded.
  async function unchanged(ref, before) {
    const after = await saved(ref);
    expect(after.turn).toEqual(before.turn);
    expect(after.time).toEqual(before.time);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(await turns(ref)).toBe(0);
  }

  describe('Look', () => {
    test('at someone in sight on a battle map: about them, free, nobody unseen named', async () => {
      const ref = await inTheInn('mira');
      const before = await saved(ref);
      const answer = await look(ref, { person: 'mira' });
      expect(answer.narration).toBe('Salt and tar.');
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain('The player looks at Mira, in sight now.');
      expect(prompts[0]).toContain('- Someone there: Mira, The innkeeper..');
      expect(prompts[0]).not.toContain('Grell');
      expect(interpreted).toBe(0);
      await unchanged(ref, before);
    });

    test('at someone out of sight: refused, with no model', async () => {
      const ref = await inTheInn('grell');
      const answer = await look(ref, { person: 'grell' });
      expect(answer).toMatchObject({ refused: true, narration: "You don't see them from here." });
      expect(prompts).toHaveLength(0);
      expect(await turns(ref)).toBe(0);
    });

    test('at a place found in town: from canon, how far; free', async () => {
      const ref = await onStreet('inn', pt(100, 880));
      const before = await saved(ref);
      const answer = await look(ref, { place: 'plc_inn' });
      expect(answer.narration).toBe('Salt and tar.');
      expect(prompts).toHaveLength(1);
      const prompt = prompts[0];
      expect(prompt).toContain('The player looks at The Gull and Anchor, in sight now.');
      expect(prompt).toContain(
        "- A place in Widow's Reach: The Gull and Anchor (inn), A low tavern by the quay.."
      );
      expect(prompt).toMatch(/- It is about \d+ m from the player\./);
      expect(prompt).toContain('Describe only this,');
      // The den isn't found: never named.
      expect(prompt).not.toContain('Smugglers');
      expect(interpreted).toBe(0);
      await unchanged(ref, before);
    });

    test('at a place not found: refused, with no model', async () => {
      const ref = await onStreet('den', pt(100, 880));
      const answer = await look(ref, { place: 'plc_den' });
      expect(answer).toMatchObject({ refused: true, narration: "You don't know that place." });
      expect(prompts).toHaveLength(0);
    });

    test('at a spot in the street: seen, with the places found near it; unseen, refused', async () => {
      const ref = await onStreet('street', pt(100, 880));
      const before = await saved(ref);
      await look(ref, { point: pt(210, 790), street: true });
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain("- A spot in the streets of Widow's Reach.");
      expect(prompts[0]).toMatch(/- Near it: The Gull and Anchor \(about \d+ m\)/);
      const far = await look(ref, { point: pt(890, 110), street: true });
      expect(far).toMatchObject({ refused: true, narration: "You haven't seen that spot." });
      expect(prompts).toHaveLength(1);
      await unchanged(ref, before);
    });

    test('at a place and a route on the world map: what the save knows; the rest refused', async () => {
      const ref = await onStreet('world', pt(100, 880));
      const before = await saved(ref);
      await look(ref, { place: 'skeleton-cove' });
      expect(prompts[0]).toContain('- A point of interest: Skeleton Cove');
      expect(prompts[0]).toMatch(/- A way leads there from here: .+\./);
      await look(ref, { route: { from: 'widows-reach', to: 'skeleton-cove' } });
      expect(prompts[1]).toContain("between Widow's Reach and Skeleton Cove.");
      expect(prompts[1]).toMatch(/- From here, it takes .+\./);
      // Fort Augustine isn't discovered from here: neither it nor its routes.
      const fort = await look(ref, { place: 'fort-augustine' });
      expect(fort).toMatchObject({ refused: true, narration: "You don't know that place." });
      const way = await look(ref, { route: { from: 'the-drowned-shoals', to: 'fort-augustine' } });
      expect(way).toMatchObject({ refused: true, narration: "You don't know that way." });
      expect(prompts).toHaveLength(2);
      await unchanged(ref, before);
    });
  });

  describe('Enter', () => {
    test('from beside a building’s door: onto its map, at its entry, narrated', async () => {
      const ref = await onStreet('door', pt(200, 800));
      const answer = await enter(ref, 'plc_inn');
      expect(answer.refused).toBeUndefined();
      expect(answer.narration).toBe('Salt and tar.');
      expect(interpreted).toBe(0);
      const after = await saved(ref);
      expect(after).toMatchObject({
        location: 'widows-reach',
        placeId: 'plc_inn',
        mapId: 'bm_inn',
        cell: pt(1, 3),
      });
      expect(after.townPoint || null).toBeNull();
      expect(await turns(ref)).toBe(1);
    });

    test('from far off: refused, nothing changed', async () => {
      const ref = await onStreet('far', pt(100, 880));
      const before = await saved(ref);
      const answer = await enter(ref, 'plc_inn');
      expect(answer).toMatchObject({
        refused: true,
        narration: 'You are not at the door of The Gull and Anchor: go there first.',
      });
      expect(prompts).toHaveLength(0);
      const after = await saved(ref);
      expect(after.townPoint).toEqual(before.townPoint);
      expect(after.mapId).toBeNull();
      expect(await turns(ref)).toBe(0);
    });

    test('a place not found, one with nothing to go into, or where you already are', async () => {
      const ref = await onStreet('locks', pt(300, 700));
      expect((await enter(ref, 'plc_den')).narration).toBe(UNKNOWN);
      expect((await enter(ref, 'plc_chandlery')).narration).toBe(
        'There is no way into The Chandlery to take.'
      );
      const inside = await inTheInn('inside');
      expect((await enter(inside, 'plc_inn')).narration).toBe(
        "You're already in The Gull and Anchor."
      );
      expect(prompts).toHaveLength(0);
      expect(await turns(ref)).toBe(0);
    });

    test('a point of interest on the world map, standing at it off its map', async () => {
      const ref = await newSave('cove', { location: 'skeleton-cove' });
      const answer = await enter(ref, 'skeleton-cove');
      expect(answer.refused).toBeUndefined();
      expect(await saved(ref)).toMatchObject({
        location: 'skeleton-cove',
        mapId: 'bm_cove',
        cell: pt(2, 2),
      });
      // Somewhere else: travel there first.
      const away = await newSave('cove-away', { townPoint: pt(100, 880) });
      expect((await enter(away, 'skeleton-cove')).narration).toBe(
        'You are not at Skeleton Cove: travel there first.'
      );
    });

    test('the map says what can be entered now, for the click menu', async () => {
      const at = async (ref) =>
        loomGetMap.run({ data: { worldId: WORLD, saveId: ref.id }, auth: PLAYER });
      const door = await at(await onStreet('map-door', pt(200, 800)));
      const enterable = (places) => places.filter((p) => p.enter).map((p) => p.id);
      expect(enterable(door.town.places)).toEqual(['plc_inn']);
      const far = await at(await onStreet('map-far', pt(100, 880)));
      expect(enterable(far.town.places)).toEqual([]);
      const cove = await at(await newSave('map-cove', { location: 'skeleton-cove' }));
      expect(enterable(cove.places)).toEqual(['skeleton-cove']);
    });
  });
});

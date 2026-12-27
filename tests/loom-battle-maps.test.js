'use strict';

/**
 * The battle-map layer (planning/the-loom-layered-worlds.md §9; L-351 / #400):
 * arriving at a place with a map lands on it, moving on the grid (to a cell,
 * a feature, an exit), leaving by an exit (out to the town, or onto another
 * map), what the narrator and the interpreter are told, new games, and
 * grading with generic maps. Played through the Loom's callables on a Nisia
 * world in the Firestore emulator (Gemini mocked), plus pure tests.
 *
 * Run: firebase emulators:exec --only firestore --project demo-olympus-rules-test \
 *        "cd tests && npx jest loom-battle-maps --verbose"
 */

const PROJECT = 'demo-loom-battle-maps';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = PROJECT;

const mockCallGemini = jest.fn();
jest.mock('../functions/gemini', () => ({
  callGemini: (...args) => mockCallGemini(...args),
}));

const functionsTest = require('firebase-functions-test')({ projectId: PROJECT }, null);
const { layOutTowns, mapPlaces, offMap, GATEWAY } = require('./helpers/towns');
const { loomCreateSave, loomDeleteSave, loomPlayTurn, loomGetMap } = require('../functions/index');
const { OUT_OF_AP } = require('../functions/loom-turn/steps');
const { unpack, withSquares } = require('../functions/loom-turn/seen');
const sight = require('../functions/loom-canon/sight');
const mapPaths = require('../functions/loom-canon/map-paths');
const { gridMap, gridFields, layersSeen } = require('./helpers/grid');

const fs = require('fs');
const path = require('path');
const functionsDir = path.resolve(__dirname, '../functions');
const { getFirestore, FieldValue } = require(
  require.resolve('firebase-admin/firestore', { paths: [functionsDir] })
);
const { parseAzgaarExport } = require('../functions/cartographer/parse');
const { mapToCanon } = require('../functions/cartographer/map');
const { loadDraftWorld } = require('../functions/cartographer/load');
const loomCanon = require('../functions/loom-canon');
const maps = require('../functions/loom-canon/maps');
const grading = require('../functions/loom-canon/grading');
const { evaluate } = require('../functions/loom-turn/adjudicate');
const { validateSave } = require('../functions/loom-models');

const db = getFirestore();
const PLAYER = { uid: 'player-001', token: { apps: ['loom'] } };
const WORLD = 'nisia-b0b0b0';
const worldRef = db.collection('loom_worlds').doc(WORLD);
const WRITTEN = { description: 'mcp' };

// Burdendal (loc_1): a gate, a market and a tavern. The tavern, the Gull &
// Anchor, has its own map, with stairs down to a cellar map; the market has a
// generic market-stall map; the gate the helpers' generic gateway (every open
// place needs a map, L-622).
const PLACES = {
  plc_1_gate: {
    name: 'The North Gate',
    kind: 'gate',
    entrance: { via: ['road', 'trail'] },
    connections: ['plc_1_market', 'plc_1_tavern'],
  },
  plc_1_market: {
    name: 'Market Square',
    kind: 'market',
    connections: ['plc_1_gate', 'plc_1_tavern'],
    battleMap: { mapId: 'bm_stall' },
  },
  plc_1_tavern: {
    name: 'The Gull & Anchor',
    kind: 'tavern',
    connections: ['plc_1_gate', 'plc_1_market'],
    battleMap: { mapId: 'bm_tavern' },
  },
};
const MAPS = {
  bm_tavern: {
    name: 'The Gull & Anchor, ground floor',
    width: 12,
    height: 8,
    image: null,
    entries: [
      { id: 'door', x: 1, y: 4 },
      { id: 'stair-top', x: 10, y: 6 },
    ],
    exits: [
      { id: 'front-door', name: 'the front door', x: 0, y: 4, to: 'out' },
      { id: 'cellar-stairs', name: 'the cellar stairs', x: 11, y: 7, to: { map: 'bm_cellar' } },
    ],
    features: [
      { id: 'bar', name: 'the bar', x: 3, y: 2 },
      { id: 'hearth', name: 'the hearth', x: 9, y: 1 },
    ],
    generic: null,
  },
  bm_cellar: {
    name: 'The cellar',
    width: 6,
    height: 6,
    image: null,
    entries: [{ id: 'stair-foot', x: 5, y: 5 }],
    exits: [
      {
        id: 'stairs-up',
        name: 'the stairs up',
        x: 5,
        y: 4,
        to: { map: 'bm_tavern', entry: 'stair-top' },
      },
    ],
    features: [{ id: 'casks', name: 'the casks', x: 1, y: 1 }],
    generic: null,
  },
  bm_stall: {
    name: 'A market stall',
    width: 8,
    height: 8,
    image: null,
    entries: [{ id: 'aisle', x: 4, y: 7 }],
    exits: [{ id: 'aisle-out', name: 'the aisle', x: 4, y: 7, to: 'out' }],
    features: [],
    generic: { kind: 'market', terrain: null },
  },
};

async function bump() {
  await worldRef.update({ canonVersion: (await worldRef.get()).data().canonVersion + 1 });
}

// Every turn is the move given: a target, a target list, or null (look).
const prompts = { interpret: [], narrate: [] };
function playerMovesTo(target) {
  mockCallGemini.mockImplementation(async (options) => {
    if (options.systemInstruction.includes('INTERPRET stage')) {
      prompts.interpret.push(options.systemInstruction);
      return target
        ? { verb: 'move', targets: Array.isArray(target) ? target : [target], params: {} }
        : { verb: 'look', targets: [], params: {} };
    }
    if (options.systemInstruction.includes('summarizer')) return 'A summary.';
    prompts.narrate.push(options.userMessage);
    return { narration: 'You go on.', inventedEntities: [], suggestedActions: [] };
  });
}

const newGame = () =>
  loomCreateSave.run({
    data: { worldId: WORLD, name: 'Voyage', characterName: 'Tam' },
    auth: PLAYER,
  });
const turn = (saveId) =>
  loomPlayTurn.run({ data: { worldId: WORLD, saveId, actionText: 'go on' }, auth: PLAYER });
const saveOf = async (saveId) => (await db.collection('loom_saves').doc(saveId).get()).data();
const lastResolution = async (saveId) =>
  (
    await db
      .collection('loom_saves')
      .doc(saveId)
      .collection('loom_turns')
      .orderBy('index', 'desc')
      .limit(1)
      .get()
  ).docs[0].data().resolution;
async function moveTo(saveId, target) {
  playerMovesTo(target);
  await turn(saveId);
  return lastResolution(saveId);
}
// A step on the grid, as the grid view sends it: the callable's answer.
// (Steps are worked out without the GM and aren't recorded, L-613.)
async function stepTo(saveId, cell) {
  playerMovesTo(null);
  return loomPlayTurn.run({
    data: { worldId: WORLD, saveId, action: { verb: 'move', cell } },
    auth: PLAYER,
  });
}
const continueOn = (saveId) =>
  loomPlayTurn.run({
    data: { worldId: WORLD, saveId, action: { verb: 'continue' } },
    auth: PLAYER,
  });
const endTurn = (saveId) =>
  loomPlayTurn.run({
    data: { worldId: WORLD, saveId, action: { verb: 'end-turn' } },
    auth: PLAYER,
  });
const standAt = (saveId, placeId, mapId = null, cell = null) =>
  db.collection('loom_saves').doc(saveId).update({ location: 'loc_1', placeId, mapId, cell });
const where = async (saveId) => {
  const { location, placeId, mapId, cell } = await saveOf(saveId);
  return { location, placeId, mapId, cell };
};
// A save that saw these squares of a map on an earlier visit (its L-632
// record), keyed "x,y": every square when none are given. Moves go only over
// ground the save knows (L-635).
async function remember(saveId, mapId, squares) {
  const map = (await worldRef.collection('battleMaps').doc(mapId).get()).data();
  let all = squares;
  if (!all) {
    all = {};
    for (let x = 0; x < map.width; x++)
      for (let y = 0; y < map.height; y++) all[x + ',' + y] = true;
  }
  await db
    .collection('loom_saves')
    .doc(saveId)
    .collection('seen')
    .doc(mapId)
    .set(withSquares(null, map, all));
}

beforeAll(async () => {
  await db.recursiveDelete(db.collection('loom_worlds'));
  await db.recursiveDelete(db.collection('loom_saves'));
  const parsed = parseAzgaarExport(
    fs.readFileSync(path.join(__dirname, 'fixtures/azgaar/nisia.json'))
  );
  await loadDraftWorld({
    db,
    mapped: mapToCanon(parsed),
    source: parsed.source,
    uploadedBy: 'builder-001',
    worldId: WORLD,
  });
  await worldRef.update({
    status: 'published',
    openingHook: 'A storm drives your ship ashore at Burdendal.',
    rules: { startingLocationId: 'loc_1' },
    canonVersion: 2,
  });
  for (const [id, place] of Object.entries(PLACES)) {
    await worldRef
      .collection('places')
      .doc(id)
      .set({
        id,
        locationId: 'loc_1',
        description: `${place.name}, as the locals know it.`,
        sources: WRITTEN,
        npcIds: [],
        rules: {},
        entrance: null,
        ...place,
      });
  }
  for (const [id, map] of Object.entries(MAPS)) {
    await worldRef
      .collection('battleMaps')
      .doc(id)
      .set({ id, sources: WRITTEN, ...map });
  }
  await worldRef.collection('characters').doc('chr_brannoch').set({
    id: 'chr_brannoch',
    name: 'Brannoch the Innkeeper',
    description: 'Keeps the Gull & Anchor.',
    locationId: 'loc_1',
    placeId: 'plc_1_tavern',
  });
  await worldRef
    .collection('locations')
    .doc('loc_1')
    .update({ description: 'Written up: Burdendal.', sources: WRITTEN });
  await layOutTowns(worldRef, 'loc_1');
  await mapPlaces(worldRef, 'places', 'plc_1_gate');
  await bump();
});

beforeEach(() => {
  loomCanon.clearWorldCache();
  mockCallGemini.mockReset();
  prompts.interpret.length = 0;
  prompts.narrate.length = 0;
});

afterAll(async () => {
  await db.recursiveDelete(db.collection('loom_worlds'));
  await db.recursiveDelete(db.collection('loom_saves'));
  functionsTest.cleanup();
});

describe('a visit to the Gull & Anchor', () => {
  let saveId;
  beforeAll(async () => {
    ({ saveId } = await newGame());
  });

  test('walking into a place with a map lands on it, at its entry', async () => {
    // A new game starts on the gate's map; the player walks out of it first.
    expect(await where(saveId)).toMatchObject({ placeId: 'plc_1_gate', mapId: GATEWAY.id });
    await offMap(db, saveId);
    expect(await moveTo(saveId, 'plc_1_tavern')).toMatchObject({
      outcome: 'success',
      constraints: ['You make your way to The Gull & Anchor.'],
    });
    expect(await where(saveId)).toEqual({
      location: 'loc_1',
      placeId: 'plc_1_tavern',
      mapId: 'bm_tavern',
      cell: { x: 1, y: 4 },
    });
  });

  test('loomGetMap gives the grid view the map, where the player stands, and who is there', async () => {
    const view = await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER });
    expect(view.battleMap).toEqual({
      id: 'bm_tavern',
      name: 'The Gull & Anchor, ground floor',
      width: 12,
      height: 8,
      artSet: 'classic', // the art set it's drawn with (L-944)
      image: null,
      here: { x: 1, y: 4 },
      // Where in it, in feet, and how wide the character is (L-922).
      herePoint: { x: 7.5, y: 22.5 },
      size: { id: 'medium', width: 2.5 },
      host: { id: 'plc_1_tavern', name: 'The Gull & Anchor' },
      entries: [
        { id: 'door', x: 1, y: 4 },
        { id: 'stair-top', x: 10, y: 6 },
      ],
      exits: [
        { id: 'front-door', name: 'the front door', x: 0, y: 4, to: 'out' },
        {
          id: 'cellar-stairs',
          name: 'the cellar stairs',
          x: 11,
          y: 7,
          to: { map: 'bm_cellar', name: 'The cellar' },
        },
      ],
      features: [
        { id: 'bar', name: 'the bar', x: 3, y: 2 },
        { id: 'hearth', name: 'the hearth', x: 9, y: 1 },
      ],
      // Characters have no cells yet: listed, not placed.
      people: [{ id: 'chr_brannoch', name: 'Brannoch the Innkeeper' }],
      hazards: [], // none here (L-815)
      areas: [], // none here (#670)
      items: [], // nothing lying about (L-773)
      hereArea: null,
      // Open ground, all in sight: 96 bits set, 12 bytes of 0xff (L-633).
      fog: {
        seen: '/'.repeat(16),
        inSight: '/'.repeat(16),
        // What's in sight, to the sight lines (L-924): with no walls yet, all
        // of the room, 60 × 40 ft.
        view: [0, 0, 60, 0, 60, 40, 0, 40],
      },
    });
    expect(view.town).toMatchObject({ locationId: 'loc_1', here: 'plc_1_tavern' });
  });

  test('the narrator is told where on the map, the features, and the only ways on', async () => {
    playerMovesTo(null);
    await turn(saveId);
    const message = prompts.narrate.at(-1);
    expect(message).toContain(
      'ON THE MAP OF The Gull & Anchor (The Gull & Anchor, ground floor, 12 × 8 cells): ' +
        'the player stands at (1, 4).'
    );
    expect(message).toContain('Features: the bar (3, 2); the hearth (9, 1).');
    expect(message).toContain('- the front door (0, 4): out of The Gull & Anchor');
    expect(message).toContain('- the cellar stairs (11, 7): to The cellar');
    expect(message).not.toContain('WAYS ON FROM'); // the town's ways wait until they leave
  });

  test('the interpreter knows the features and the ways out, as targets', async () => {
    playerMovesTo(null);
    await turn(saveId);
    const prompt = prompts.interpret.at(-1);
    expect(prompt).toContain('- feature:bar (feature here): the bar');
    expect(prompt).toContain('- exit:front-door (way out of here): the front door');
  });

  test('walking to a feature, typed', async () => {
    expect(await moveTo(saveId, 'feature:bar')).toMatchObject({
      outcome: 'success',
      constraints: ['You move to the bar.'],
    });
    expect((await where(saveId)).cell).toEqual({ x: 3, y: 2 });
    // The grid view follows: the player stands at the bar now.
    const view = await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER });
    expect(view.battleMap.here).toEqual({ x: 3, y: 2 });
    expect((await moveTo(saveId, 'feature:bar')).constraints).toEqual(["You're already there."]);
    expect((await moveTo(saveId, 'feature:piano')).outcome).toBe('invalid_target');
  });

  test('stepping to a cell, from the grid; nothing blocks movement, but the edges do', async () => {
    const first = await stepTo(saveId, { x: 9, y: 1 });
    expect(first.step).toMatchObject({
      cell: { x: 9, y: 1 },
      lines: ["You're at the hearth."],
    });
    // The time comes with a step (L-376); a step takes none of its own.
    expect(first.time).toEqual({
      seconds: (await saveOf(saveId)).time,
      label: expect.stringMatching(/^Day \d+, \w+$/),
    });
    expect((await stepTo(saveId, { x: 6, y: 5 })).step).toMatchObject({
      cell: { x: 6, y: 5 },
      lines: [],
    });
    expect((await where(saveId)).cell).toEqual({ x: 6, y: 5 });
    expect((await stepTo(saveId, { x: 12, y: 0 })).step.lines).toEqual(["That's off the map."]);
    await endTurn(saveId);
  });

  test('anywhere else waits until they have left the map', async () => {
    expect((await moveTo(saveId, 'plc_1_market')).constraints).toEqual([
      'To leave The Gull & Anchor, go out by the front door first.',
    ]);
    expect((await moveTo(saveId, 'loc_631')).outcome).toBe('blocked');
    expect((await moveTo(saveId, 'plc_1_tavern')).constraints).toEqual(["You're already there."]);
  });

  test('stairs to another map, and back up to the entry they name', async () => {
    expect(await moveTo(saveId, 'exit:cellar-stairs')).toMatchObject({
      outcome: 'success',
      constraints: ['You go by the cellar stairs to The cellar.'],
    });
    expect(await where(saveId)).toMatchObject({
      placeId: 'plc_1_tavern',
      mapId: 'bm_cellar',
      cell: { x: 5, y: 5 },
    });
    // On the cellar, the way out of the tavern is back up the stairs.
    expect((await moveTo(saveId, 'plc_1_market')).constraints).toEqual([
      'To leave The Gull & Anchor, go out by the stairs up first.',
    ]);
    // Stepping onto an exit's cell leaves by it, too.
    await stepTo(saveId, { x: 5, y: 4 });
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_tavern', cell: { x: 10, y: 6 } });
  });

  test('out by the front door: back in town, at the tavern, off its map', async () => {
    expect(await moveTo(saveId, 'exit:front-door')).toMatchObject({
      outcome: 'success',
      constraints: ['You leave The Gull & Anchor by the front door.'],
    });
    expect(await where(saveId)).toEqual({
      location: 'loc_1',
      placeId: 'plc_1_tavern',
      mapId: null,
      cell: null,
    });
    const view = await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER });
    expect(view.battleMap).toBeNull();
    playerMovesTo(null);
    await turn(saveId);
    expect(prompts.narrate.at(-1)).toContain('WAYS ON FROM The Gull & Anchor, Burdendal:');
  });

  test('going to the place again steps back onto its map', async () => {
    expect(await moveTo(saveId, 'plc_1_tavern')).toMatchObject({
      outcome: 'success',
      constraints: ['You go into The Gull & Anchor.'],
    });
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_tavern', cell: { x: 1, y: 4 } });
  });

  test('a generic map works like any other', async () => {
    await standAt(saveId, 'plc_1_tavern');
    await moveTo(saveId, 'plc_1_market');
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_stall', cell: { x: 4, y: 7 } });
    await moveTo(saveId, 'exit:aisle-out');
    await moveTo(saveId, 'plc_1_gate');
    expect(await where(saveId)).toEqual({
      location: 'loc_1',
      placeId: 'plc_1_gate',
      mapId: GATEWAY.id,
      cell: { x: 1, y: 1 },
    });
  });
});

describe('nobody is stranded, and the turn request is checked', () => {
  test('a retired map closes its place, but a save on it can still leave by its exits', async () => {
    const { saveId } = await newGame();
    await worldRef.collection('battleMaps').doc('bm_tavern').update({ retired: true });
    await bump();
    await standAt(saveId, 'plc_1_gate');
    expect((await moveTo(saveId, 'plc_1_tavern')).constraints).toEqual([
      'The way to The Gull & Anchor is closed. Turn back.',
    ]);
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 2, y: 2 });
    await moveTo(saveId, 'exit:front-door');
    expect(await where(saveId)).toMatchObject({ mapId: null, cell: null });
    await worldRef.collection('battleMaps').doc('bm_tavern').update({ retired: false });
    await bump();
  });

  test('a grid step off a map is refused; bad cells are refused before the turn', async () => {
    const { saveId } = await newGame();
    await offMap(db, saveId);
    expect((await stepTo(saveId, { x: 1, y: 1 })).step.lines).toEqual([
      "There's no map here to move on.",
    ]);
    for (const cell of [{ x: -1, y: 0 }, { x: 0, y: 64 }, { x: 1.5, y: 2 }, null]) {
      await expect(
        loomPlayTurn.run({
          data: { worldId: WORLD, saveId, action: { verb: 'move', cell } },
          auth: PLAYER,
        })
      ).rejects.toMatchObject({ code: 'invalid-argument' });
    }
  });

  test('a game that starts at a place with a map starts on it', async () => {
    await worldRef
      .collection('places')
      .doc('plc_1_gate')
      .update({ battleMap: { mapId: 'bm_stall' } });
    await bump();
    const { saveId } = await newGame();
    expect(await where(saveId)).toMatchObject({
      placeId: 'plc_1_gate',
      mapId: 'bm_stall',
      cell: { x: 4, y: 7 },
    });
    // Back to its gateway (a place with no map is closed now, L-622).
    await worldRef
      .collection('places')
      .doc('plc_1_gate')
      .update({ battleMap: { mapId: GATEWAY.id } });
    await bump();
  });
});

describe('points of interest, and the rules engine (pure)', () => {
  // A settlement and a ruin linked by a trail; the ruin has a battle map.
  const world = {
    id: 'w',
    status: 'published',
    locations: {
      town: {
        id: 'town',
        name: 'Town',
        connections: ['ruin'],
        description: 'Written.',
        sources: WRITTEN,
        geo: { kind: 'settlement', links: { ruin: 'trail' } },
      },
      ruin: {
        id: 'ruin',
        name: 'The Ruin',
        connections: ['town'],
        description: 'Broken towers.',
        sources: WRITTEN,
        geo: { kind: 'poi', links: { town: 'trail' } },
        battleMap: { mapId: 'bm_ruin' },
      },
    },
    // The town needs a layout to be open (the town requirement): one gate.
    places: {
      plc_gate: {
        id: 'plc_gate',
        locationId: 'town',
        name: 'The Gate',
        description: 'A gate.',
        sources: WRITTEN,
        entrance: { via: ['trail'] },
        connections: [],
        battleMap: { mapId: GATEWAY.id }, // open places need maps (L-622)
      },
    },
    battleMaps: {
      [GATEWAY.id]: GATEWAY,
      bm_ruin: {
        id: 'bm_ruin',
        name: 'The Ruin',
        width: 10,
        height: 10,
        entries: [{ id: 'gap', x: 0, y: 5 }],
        exits: [{ id: 'gap-out', name: 'the gap in the wall', x: 0, y: 5, to: 'out' }],
        features: [],
        generic: null,
      },
      bm_walled: {
        id: 'bm_walled',
        name: 'No way out',
        width: 4,
        height: 4,
        entries: [{ id: 'in', x: 1, y: 1 }],
        exits: [],
        features: [],
        generic: null,
      },
    },
    factions: {},
    characters: {},
  };
  const move = (save, targets, params = {}) =>
    evaluate({ verb: 'move', targets, params }, {}, save, 10, world);

  test('travelling to a point of interest with a map lands on it', () => {
    const result = move({ location: 'town' }, ['ruin']);
    expect(result.outcome).toBe('success');
    expect(result.mutations).toEqual(
      expect.arrayContaining([
        { target: 'save', op: 'set-flag', path: 'location', value: 'ruin' },
        { target: 'save', op: 'set-flag', path: 'mapId', value: 'bm_ruin' },
        { target: 'save', op: 'set-flag', path: 'cell', value: { x: 0, y: 5 } },
      ])
    );
  });

  test('leaving it by its exit is back out in the world; then travel is as before', () => {
    const left = move({ location: 'ruin', mapId: 'bm_ruin', cell: { x: 4, y: 4 } }, [
      'exit:gap-out',
    ]);
    expect(left.constraints).toEqual(['You leave The Ruin by the gap in the wall.']);
    expect(move({ location: 'ruin', mapId: null }, ['town']).outcome).toBe('success');
  });

  test('a map with no exits holds nobody: the move goes ahead, off the map', () => {
    const result = move({ location: 'ruin', mapId: 'bm_walled', cell: { x: 1, y: 1 } }, ['town']);
    expect(result.outcome).toBe('success');
    // Off the walled map, and onto the town gate's (L-622).
    expect(result.mutations).toEqual(
      expect.arrayContaining([
        { target: 'save', op: 'set-flag', path: 'location', value: 'town' },
        { target: 'save', op: 'set-flag', path: 'mapId', value: GATEWAY.id },
      ])
    );
  });

  test('saves validate their place on a map', () => {
    const save = (extra) => ({
      ownerUid: 'u',
      worldId: 'w',
      name: 'n',
      character: { name: 'c', condition: 'healthy', inventory: [], abilities: [], goals: [] },
      privateFlags: {},
      relationships: {},
      recentSummary: '',
      ...extra,
    });
    expect(validateSave(save({ mapId: 'bm_ruin', cell: { x: 0, y: 5 } })).valid).toBe(true);
    expect(validateSave(save({ mapId: null, cell: null })).valid).toBe(true);
    expect(validateSave(save({ mapId: 7 })).valid).toBe(false);
    expect(validateSave(save({ cell: { x: -1, y: 0 } })).valid).toBe(false);
  });

  test('map helpers: kind, entry, edges', () => {
    expect(maps.kindOf(world, world.locations.ruin)).toBe('own');
    expect(maps.kindOf(world, world.locations.town)).toBeNull();
    expect(maps.entryCell(world.battleMaps.bm_ruin, 'nowhere')).toEqual({ x: 0, y: 5 });
    expect(maps.inBounds(world.battleMaps.bm_ruin, { x: 10, y: 0 })).toBe(false);
  });
});

describe('grading with battle maps (on in play since L-622)', () => {
  const layers = { town: null, battleMap: maps.kindOf };
  const base = () => ({
    id: 'w',
    status: 'published',
    locations: {
      ruin: {
        id: 'ruin',
        name: 'The Ruin',
        description: 'Broken towers.',
        sources: WRITTEN,
        geo: { kind: 'poi' },
      },
    },
    places: {
      plc_inn: {
        id: 'plc_inn',
        locationId: 'loc_x',
        name: 'The Inn',
        description: 'Warm.',
        sources: WRITTEN,
        npcIds: [],
        connections: [],
      },
    },
    battleMaps: {
      bm_own: gridMap({
        id: 'bm_own',
        name: 'The Ruin',
        width: 4,
        height: 4,
        generic: null,
        walls: [
          {
            points: [
              { x: 2, y: 0 },
              { x: 2, y: 3 },
            ],
          },
        ],
        // Rubble is difficult ground: floors, so the map is drawn (PL2; L-929).
        obstacles: [{ id: 'rubble', name: 'rubble', kind: 'difficult', x: 3, y: 3 }],
      }),
      bm_generic: {
        id: 'bm_generic',
        name: 'An inn',
        width: 4,
        height: 4,
        generic: { kind: 'tavern' },
      },
    },
    lore: {
      l1: { id: 'l1', title: 'Towers', text: '…', entityRefs: ['ruin', 'plc_inn'] },
    },
    characters: {},
    factions: {},
  });

  test('battle maps are required in play', () => {
    expect(grading.LAYER_CHECKS.battleMap).toEqual(expect.any(Function));
    const w = base();
    expect(grading.gradeLocation(w, w.locations.ruin).grade).toBe('unbuilt');
  });

  test('no map: Unbuilt, and closed', () => {
    const w = base();
    const ruin = grading.gradeLocation(w, w.locations.ruin, { layers });
    expect(ruin).toMatchObject({ grade: 'unbuilt', band: 'unbuilt', score: 0 });
    expect(ruin.checklist.filter((item) => item.for === 'playable')).toEqual([
      { need: 'battleMap', for: 'playable', message: 'It has no battle map.' },
    ]);
    expect(grading.gradePlace(w, w.places.plc_inn, { layers }).grade).toBe('unbuilt');
  });

  // Its own map, with walls, is a criterion of the score (L-691).
  const ownMap = (graded) => graded.criteria.find((c) => c.id === 'place.ownMap');

  test('a generic map: Playable, but earning nothing for a map of its own', () => {
    const w = base();
    w.locations.ruin.battleMap = { mapId: 'bm_generic' };
    w.places.plc_inn.battleMap = { mapId: 'bm_generic' };
    const generic = expect.objectContaining({
      need: 'battleMap',
      for: 'score',
      message: 'It uses a generic battle map.',
    });
    for (const graded of [
      grading.gradeLocation(w, w.locations.ruin, { layers }),
      grading.gradePlace(w, w.places.plc_inn, { layers }),
    ]) {
      expect(graded.grade).toBe('playable');
      expect(graded.checklist).toContainEqual(generic);
      expect(ownMap(graded)).toMatchObject({ met: false, progress: 0 });
    }
  });

  test('its own map scores, in full when drawn; a retired map counts as none', () => {
    const w = base();
    w.locations.ruin.battleMap = { mapId: 'bm_own' };
    expect(ownMap(grading.gradeLocation(w, w.locations.ruin, { layers }))).toMatchObject({
      met: true,
    });
    // Its own map needs floors and walls, or art (L-628; PL2, L-929).
    w.battleMaps.bm_own = { ...w.battleMaps.bm_own, geometry: {} };
    const bare = grading.gradeLocation(w, w.locations.ruin, { layers });
    expect(ownMap(bare)).toMatchObject({ met: false, progress: 0.5 });
    expect(bare.checklist).toContainEqual(
      expect.objectContaining({
        need: 'drawn',
        message: 'Its battle map is not drawn: it has no floors or walls, and no art.',
      })
    );
    w.battleMaps.bm_own.retired = true;
    expect(grading.gradeLocation(w, w.locations.ruin, { layers }).grade).toBe('unbuilt');
  });
});

describe('moving without the GM (L-613)', () => {
  let saveId;
  beforeEach(async () => {
    ({ saveId } = await newGame());
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
    mockCallGemini.mockReset();
    mockCallGemini.mockImplementation(async () => {
      throw new Error('Gemini was called');
    });
  });
  const turnOf = async () => (await saveOf(saveId)).turn;
  const recorded = async () =>
    (await db.collection('loom_saves').doc(saveId).collection('loom_turns').get()).size;

  test('a move in reach: walked, movement spent, nothing narrated or recorded', async () => {
    const before = await recorded();
    const answer = await stepTo(saveId, { x: 9, y: 1 });
    expect(answer).toEqual({
      narration: "You're at the hearth.",
      stateSummary: '',
      suggestedActions: [],
      // The time, for the map's clock (L-376).
      time: { seconds: 8 * 3600, label: 'Day 1, morning' },
      // 42.7 ft from the door's middle to the hearth's: 9 AP (L-922).
      step: {
        cell: { x: 9, y: 1 },
        point: { x: 47.5, y: 7.5 },
        ap: 11,
        plan: null,
        lines: ["You're at the hearth."],
      },
    });
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_tavern', cell: { x: 9, y: 1 } });
    expect((await saveOf(saveId)).gridPoint).toEqual({ x: 47.5, y: 7.5 });
    // How far it walked, in feet: 42.7 (L-922).
    expect(await turnOf()).toEqual({ n: 1, ap: 11, kept: 0, plan: null, moved: 43 });
    expect(await recorded()).toBe(before);
    expect(mockCallGemini).not.toHaveBeenCalled();
  });

  test('a move past reach stops partway and keeps the rest as the plan', async () => {
    await db
      .collection('loom_saves')
      .doc(saveId)
      .update({ turn: { n: 1, ap: 3, kept: 0, plan: null } });
    const { step } = await stepTo(saveId, { x: 9, y: 4 });
    expect(step.cell).toEqual({ x: 4, y: 4 });
    expect(step.ap).toBe(0);
    expect(step.lines).toEqual(["That's as far as your AP takes you. End your turn to go on."]);
    expect(step.plan).toMatchObject({ layer: 'battleMap', mapId: 'bm_tavern', to: { x: 9, y: 4 } });
    // The squares still to go (L-922: the way is found afresh each move).
    expect(step.plan.path.map((s) => [s.x, s.y])).toEqual([
      [5, 4],
      [6, 4],
      [7, 4],
      [8, 4],
      [9, 4],
    ]);
    // With no movement left, a move goes nowhere but is planned.
    const again = await stepTo(saveId, { x: 4, y: 1 });
    expect(again.step).toMatchObject({ cell: { x: 4, y: 4 }, ap: 0 });
    expect(again.step.plan.to).toEqual({ x: 4, y: 1 });
    expect(mockCallGemini).not.toHaveBeenCalled();
  });

  test('Continue next turn walks the plan; End turn says how far you went', async () => {
    // A character with a speed of 5: its world's system works its AP pool out as 5
    // (L-811). The hearth (42.7 ft, 9 AP) takes two turns.
    const systems = require('../functions/loom-canon/systems');
    const slow = { ...systems.BUILT_IN['d20-fantasy'], id: 'slow-d20', name: 'Slow d20' };
    slow.sheet = { ...slow.sheet, ap: '5' };
    await systems.setSystem(db, slow, { uid: 'test' });
    const version = (await worldRef.get()).data().canonVersion;
    await worldRef.update({ systemId: 'slow-d20', canonVersion: version + 1 });
    await db
      .collection('loom_saves')
      .doc(saveId)
      .update({ turn: { n: 1, ap: 5, kept: 0, plan: null } });
    await stepTo(saveId, { x: 9, y: 1 });
    expect((await continueOn(saveId)).step.lines).toEqual([OUT_OF_AP]);
    const before = (await saveOf(saveId)).time;
    expect(before).toBe(8 * 3600); // a game made by loomCreateSave starts on Day 1, 08:00
    // On the straight line, as far as 5 AP goes: to the last point on the way
    // within 25 ft (L-922).
    expect((await endTurn(saveId)).narration).toBe('Turn 1 ends. You moved 24 ft.');
    // A battle-map turn is 6 seconds of game time (L-371; game time T4).
    expect((await saveOf(saveId)).time).toBe(before + 6);
    const { step } = await continueOn(saveId);
    // The rest, 17.7 ft: 4 AP.
    expect(step).toMatchObject({ cell: { x: 9, y: 1 }, ap: 1, plan: null });
    expect(step.lines).toEqual(["You're at the hearth."]);
    expect((await endTurn(saveId)).narration).toBe('Turn 2 ends. You moved 18 ft, to the hearth.');
    expect(await turnOf()).toEqual({ n: 3, ap: 5, kept: 0, plan: null });
    expect((await continueOn(saveId)).step.lines).toEqual([
      'You have no way planned. Tap where to go.',
    ]);
    expect(mockCallGemini).not.toHaveBeenCalled();
    await worldRef.update({
      systemId: FieldValue.delete(),
      canonVersion: (await worldRef.get()).data().canonVersion + 1,
    });
  });

  test('loomGetMap shows the plan only while it is for the map you stand on', async () => {
    await db
      .collection('loom_saves')
      .doc(saveId)
      .update({ turn: { n: 1, ap: 1, kept: 0, plan: null } });
    await stepTo(saveId, { x: 6, y: 4 });
    const view = await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER });
    expect(view.turn).toMatchObject({ ap: 0, plan: { to: { x: 6, y: 4 } } });
    await standAt(saveId, 'plc_1_tavern', 'bm_cellar', { x: 5, y: 5 });
    const elsewhere = await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER });
    expect(elsewhere.turn.plan).toBeNull();
  });

  test('a path that reaches an exit leaves by it, narrated, with the movement spent', async () => {
    playerMovesTo(null);
    const answer = await stepTo(saveId, { x: 11, y: 7 });
    expect(answer.step).toBeUndefined();
    expect(answer.narration).toBe('You go on.');
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_cellar', cell: { x: 5, y: 5 } });
    // 52.2 ft to the stairs' middle: 11 AP (L-922).
    expect((await turnOf()).ap).toBe(9);
    expect(await lastResolution(saveId)).toMatchObject({
      outcome: 'success',
      constraints: ['You go by the cellar stairs to The cellar.'],
    });
  });

  test('an exit is never on the way somewhere else', async () => {
    // Past the front door's square (0, 4), one square at a time: around it.
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 0, y: 3 });
    await db
      .collection('loom_saves')
      .doc(saveId)
      .update({ turn: { n: 1, ap: 1, kept: 0, plan: null } });
    const { step } = await stepTo(saveId, { x: 0, y: 5 });
    expect(step.cell).toEqual({ x: 1, y: 4 });
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_tavern', cell: { x: 1, y: 4 } });
  });

  test('two moves at once cannot spend the same movement', async () => {
    await db
      .collection('loom_saves')
      .doc(saveId)
      .update({ turn: { n: 1, ap: 6, kept: 0, plan: null } });
    const [a, b] = await Promise.all([
      stepTo(saveId, { x: 6, y: 4 }),
      stepTo(saveId, { x: 1, y: 0 }),
    ]);
    // The moves cost 5 and 4. Whichever went first, the other had only what
    // was left (1 or 2) and stopped partway: all 6 spent, never 9.
    expect((await turnOf()).ap).toBe(0);
    const stopped = [a, b].filter((r) => r.step.lines[0] === OUT_OF_AP);
    expect(stopped).toHaveLength(1);
  });
});

describe('typed actions and the turn (L-614)', () => {
  let saveId;
  const calls = { interpret: 0, narrate: 0 };
  // The player types something INTERPRET reads as `verb` (a move to `target`).
  function playerTypes(verb, target) {
    mockCallGemini.mockReset();
    mockCallGemini.mockImplementation(async (options) => {
      if (options.systemInstruction.includes('INTERPRET stage')) {
        calls.interpret += 1;
        return { verb, targets: target ? [target] : [], params: {} };
      }
      if (options.systemInstruction.includes('summarizer')) return 'A summary.';
      calls.narrate += 1;
      prompts.narrate.push(options.userMessage);
      return { narration: 'You go on.', inventedEntities: [], suggestedActions: ['Look around'] };
    });
  }
  const type = (text) =>
    loomPlayTurn.run({ data: { worldId: WORLD, saveId, actionText: text }, auth: PLAYER });
  const turnOf = async () => (await saveOf(saveId)).turn;
  const recorded = async () =>
    (await db.collection('loom_saves').doc(saveId).collection('loom_turns').get()).size;

  beforeEach(async () => {
    ({ saveId } = await newGame());
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
    calls.interpret = 0;
    calls.narrate = 0;
  });

  test('acting uses the action; a second action is turned down plainly', async () => {
    // Persuading rolls, and carries across the room (talking needs no roll,
    // and needs him beside you: #673).
    playerTypes('persuade', 'chr_brannoch');
    const acted = await type('ask about rooms');
    expect(acted.narration).toBe('You go on.');
    // The die comes back for the panel's roll card (L-726), and is recorded.
    expect(acted.roll).toMatchObject({
      die: 20,
      value: expect.any(Number),
      difficulty: 10,
      against: 'Easy',
      success: acted.roll.value >= 10,
      // The check (L-803): the system's formula, the rung, the degree.
      formula: '1d20 + modifier + rank',
      rung: 'Easy',
      degree: expect.stringMatching(/success|failure|criticalSuccess|criticalFailure/),
    });
    const turns = await db.collection('loom_saves').doc(saveId).collection('loom_turns').get();
    const last = turns.docs.map((d) => d.data()).sort((a, b) => b.index - a.index)[0];
    expect(last.resolution.roll).toEqual(acted.roll);
    // A typed action costs a standard action's 10 AP (L-832; its tier: L-835).
    expect((await turnOf()).ap).toBe(10);
    // Another, while the AP left pays for it; then one it won't, turned down.
    await type('ask about the cellar');
    expect((await turnOf()).ap).toBe(0);
    const before = await recorded();
    expect(await type('ask about the stables')).toEqual({
      narration: 'That costs 10 AP; you have 0.',
      stateSummary: '',
      suggestedActions: [],
      refused: true,
      time: { seconds: 8 * 3600, label: 'Day 1, morning' },
    });
    expect(calls).toEqual({ interpret: 3, narrate: 2 }); // read, but not narrated
    expect(await recorded()).toBe(before); // nor recorded
  });

  test('after acting, moving still works, and End turn refills the AP', async () => {
    playerTypes('search');
    await type('search the floor');
    playerTypes('move', 'feature:bar');
    expect((await type('go to the bar')).narration).toBe('You go on.');
    expect(await where(saveId)).toMatchObject({ cell: { x: 3, y: 2 } });
    // The search's 10 AP, and the 14.1 ft to the bar, 3 AP (L-922).
    expect(await turnOf()).toMatchObject({ ap: 7, moved: 14 });
    await endTurn(saveId);
    playerTypes('search');
    await type('search the bar');
    expect(await turnOf()).toMatchObject({ n: 2, ap: 10 });
    expect(calls.narrate).toBe(3); // the search, the walk, and the next turn's search
  });

  test('a typed move follows the path and spends movement, like a tap', async () => {
    playerTypes('move', 'feature:hearth');
    await type('go to the hearth');
    expect(await lastResolution(saveId)).toMatchObject({
      outcome: 'success',
      constraints: ['You move to the hearth.'],
    });
    expect(await where(saveId)).toMatchObject({ cell: { x: 9, y: 1 } });
    // As the tap: 9 AP, 42.7 ft walked (L-922).
    expect(await turnOf()).toEqual({ n: 1, ap: 11, kept: 0, plan: null, moved: 43 });
  });

  test('past reach, a typed move heads that way and keeps the plan', async () => {
    await db
      .collection('loom_saves')
      .doc(saveId)
      .update({ turn: { n: 1, ap: 3, kept: 0, plan: null } });
    playerTypes('move', 'feature:hearth');
    await type('go to the hearth');
    expect((await lastResolution(saveId)).constraints).toEqual([
      'You head for the hearth.',
      OUT_OF_AP,
    ]);
    const turn = await turnOf();
    expect(turn.ap).toBe(0);
    expect(turn.plan).toMatchObject({ mapId: 'bm_tavern', to: { x: 9, y: 1 } });
  });

  test('a typed exit beyond reach is headed for; next turn, Continue leaves by it', async () => {
    await db
      .collection('loom_saves')
      .doc(saveId)
      .update({ turn: { n: 1, ap: 4, kept: 0, plan: null } });
    playerTypes('move', 'exit:cellar-stairs');
    await type('take the cellar stairs');
    expect((await lastResolution(saveId)).constraints[0]).toBe('You head for the cellar stairs.');
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_tavern' });
    await endTurn(saveId);
    playerTypes('look');
    await continueOn(saveId);
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_cellar', cell: { x: 5, y: 5 } });
  });

  test('the narrator is told the turn: the AP left of the pool', async () => {
    playerTypes('move', 'feature:bar');
    await type('go to the bar');
    // The bar is 14.1 ft away: 3 AP (L-922).
    expect(prompts.narrate.at(-1)).toContain('Turn 1. Action points left: 17 of 20.');
    playerTypes('talk', 'chr_brannoch');
    await type('hail the innkeeper');
    // A few words cost 2 (L-832).
    expect(prompts.narrate.at(-1)).toContain('Turn 1. Action points left: 15 of 20.');
  });

  test('standing on an exit, leaving by it costs nothing', async () => {
    await standAt(saveId, 'plc_1_market', 'bm_stall', { x: 4, y: 7 });
    playerTypes('move', 'exit:aisle-out');
    await type('leave the stall');
    expect(await where(saveId)).toMatchObject({ placeId: 'plc_1_market', mapId: null });
    expect((await turnOf()).ap).toBe(20);
  });
});

describe('walls and doors on the way (L-624)', () => {
  // The tavern gains a wall at x = 6 with the kitchen door in its gap at
  // y 3–4: the hearth (9, 1) is through it.
  const WALL = {
    walls: [
      {
        points: [
          { x: 6, y: 0 },
          { x: 6, y: 3 },
        ],
      },
      {
        points: [
          { x: 6, y: 4 },
          { x: 6, y: 8 },
        ],
      },
    ],
    doors: [
      { id: 'kitchen-door', name: 'the kitchen door', from: { x: 6, y: 3 }, to: { x: 6, y: 4 } },
    ],
  };
  const tavernRef = () => worldRef.collection('battleMaps').doc('bm_tavern');
  let saveId;
  beforeAll(async () => {
    await tavernRef().update(gridFields(WALL, FieldValue));
    await bump();
  });
  afterAll(async () => {
    await tavernRef().update(gridFields({}, FieldValue));
    await bump();
  });
  beforeEach(async () => {
    ({ saveId } = await newGame());
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
    await remember(saveId, 'bm_tavern'); // the kitchen, seen before (L-635)
    mockCallGemini.mockReset();
    playerMovesTo(null);
  });

  test('a step through the closed door opens it, stops there, and the save remembers', async () => {
    const { step } = await stepTo(saveId, { x: 9, y: 1 });
    expect(step.lines).toEqual(['You open the kitchen door.']);
    expect(step.cell.x).toBe(5); // stopped before the door
    expect(step.plan).toMatchObject({ to: { x: 9, y: 1 } });
    const save = await saveOf(saveId);
    expect(save.doors).toEqual({ bm_tavern: { 'kitchen-door': 'open' } });
    // 4 squares to the door, and 2 to open it (L-832).
    expect(save.turn.ap).toBe(14);
    const view = await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER });
    // Its geometry as far as seen (L-928: nothing else), the door open.
    expect(layersSeen(view.battleMap)).toEqual({
      walls: WALL.walls,
      doors: [
        {
          id: 'kitchen-door',
          name: 'the kitchen door',
          from: { x: 6, y: 3 },
          to: { x: 6, y: 4 },
          state: 'open',
        },
      ],
      obstacles: [],
    });
    expect(view.battleMap.walls).toBeUndefined();
  });

  test('Continue goes on through the open door', async () => {
    await stepTo(saveId, { x: 9, y: 1 });
    const { step } = await continueOn(saveId);
    expect(step.cell).toEqual({ x: 9, y: 1 });
    expect(step.lines).toEqual(["You're at the hearth."]);
  });

  test('another save finds the door shut', async () => {
    await stepTo(saveId, { x: 9, y: 1 });
    const other = (await newGame()).saveId;
    await standAt(other, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
    await remember(other, 'bm_tavern');
    expect((await stepTo(other, { x: 9, y: 1 })).step.lines).toEqual([
      'You open the kitchen door.',
    ]);
    expect((await saveOf(other)).doors).toEqual({ bm_tavern: { 'kitchen-door': 'open' } });
  });

  test('a typed move opens it too, and says so', async () => {
    playerMovesTo('feature:hearth');
    await turn(saveId);
    expect((await lastResolution(saveId)).constraints).toEqual([
      'You head for the hearth.',
      'You open the kitchen door.',
    ]);
    expect((await saveOf(saveId)).doors).toEqual({ bm_tavern: { 'kitchen-door': 'open' } });
  });

  const tapDoor = (id, open, door = 'kitchen-door') =>
    loomPlayTurn.run({
      data: { worldId: WORLD, saveId: id, action: { verb: 'door', door, open } },
      auth: PLAYER,
    });

  test('a tap beside the door opens it (2 AP); the way through is then clear', async () => {
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 5, y: 3 });
    const { step } = await tapDoor(saveId, true);
    expect(step).toMatchObject({ ap: 18, lines: ['You open the kitchen door.'] });
    expect((await saveOf(saveId)).doors).toEqual({ bm_tavern: { 'kitchen-door': 'open' } });
    expect((await stepTo(saveId, { x: 9, y: 1 })).step.lines).toEqual(["You're at the hearth."]);
  });

  test('a tap closes it again; a path through stops there once more', async () => {
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 5, y: 3 });
    await tapDoor(saveId, true);
    expect((await tapDoor(saveId, false)).step.lines).toEqual(['You close the kitchen door.']);
    expect((await saveOf(saveId)).doors).toEqual({ bm_tavern: { 'kitchen-door': 'closed' } });
    expect((await stepTo(saveId, { x: 9, y: 1 })).step.lines).toEqual([
      'You open the kitchen door.',
    ]);
  });

  test('a door is opened only from beside it, and only in this save', async () => {
    expect((await tapDoor(saveId, true)).step.lines).toEqual([
      'You need to be beside the kitchen door.',
    ]);
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 6, y: 3 });
    await tapDoor(saveId, true);
    const other = (await newGame()).saveId;
    await standAt(other, 'plc_1_tavern', 'bm_tavern', { x: 5, y: 3 });
    expect((await tapDoor(other, false)).step.lines).toEqual(['The kitchen door is already shut.']);
    expect((await tapDoor(saveId, true, 'vault')).step.lines).toEqual([
      "There's no such door here.",
    ]);
  });

  test('a door action is checked before the turn', async () => {
    for (const action of [
      { verb: 'door', door: 'kitchen-door' },
      { verb: 'door', door: 'Kitchen Door', open: true },
      { verb: 'door', open: true },
    ]) {
      await expect(
        loomPlayTurn.run({ data: { worldId: WORLD, saveId, action }, auth: PLAYER })
      ).rejects.toMatchObject({ code: 'invalid-argument' });
    }
  });

  test('the wall is never walked through: no door, no way', async () => {
    await tavernRef().update(
      gridFields(
        {
          walls: [
            {
              points: [
                { x: 6, y: 0 },
                { x: 6, y: 8 },
              ],
            },
          ],
        },
        FieldValue
      )
    );
    await bump();
    expect((await stepTo(saveId, { x: 9, y: 1 })).step.lines).toEqual([
      "There's no way there from here.",
    ]);
    await tavernRef().update(gridFields(WALL, FieldValue));
    await bump();
  });
});

describe('locked doors (L-626)', () => {
  // The kitchen door, locked: the pantry key opens it.
  const LOCKED = {
    walls: [
      {
        points: [
          { x: 6, y: 0 },
          { x: 6, y: 3 },
        ],
      },
      {
        points: [
          { x: 6, y: 4 },
          { x: 6, y: 8 },
        ],
      },
    ],
    doors: [
      {
        id: 'kitchen-door',
        name: 'the kitchen door',
        from: { x: 6, y: 3 },
        to: { x: 6, y: 4 },
        locked: true,
        key: 'the pantry key',
      },
    ],
  };
  const tavernRef = () => worldRef.collection('battleMaps').doc('bm_tavern');
  const tap = (id) =>
    loomPlayTurn.run({
      data: {
        worldId: WORLD,
        saveId: id,
        action: { verb: 'door', door: 'kitchen-door', open: true },
      },
      auth: PLAYER,
    });
  const besideTheDoor = async (inventory) => {
    const { saveId } = await newGame();
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 5, y: 3 });
    await remember(saveId, 'bm_tavern'); // the kitchen, seen before (L-635)
    // A list of names, as a save from before items has it (L-772).
    await db
      .collection('loom_saves')
      .doc(saveId)
      .update({ 'character.inventory': inventory, 'character.items': FieldValue.delete() });
    return saveId;
  };
  beforeAll(async () => {
    await tavernRef().update(gridFields(LOCKED, FieldValue));
    await bump();
  });
  afterAll(async () => {
    await tavernRef().update(gridFields({}, FieldValue));
    await bump();
  });
  beforeEach(() => {
    mockCallGemini.mockReset();
    playerMovesTo(null);
  });

  test('the key opens it, for this save only; without it, it stays locked and blocks the way', async () => {
    const withKey = await besideTheDoor(['pantry key']);
    expect((await tap(withKey)).step.lines).toEqual([
      'You unlock the kitchen door with the pantry key and open it.',
    ]);
    expect((await saveOf(withKey)).doors).toEqual({ bm_tavern: { 'kitchen-door': 'open' } });
    const without = await besideTheDoor([]);
    expect((await tap(without)).step.lines).toEqual(['The kitchen door is locked.']);
    expect((await stepTo(without, { x: 9, y: 1 })).step.lines).toEqual([
      "There's no way there from here.",
    ]);
  });

  test('a typed attempt targets the door, and the GM is told the doors as they stand', async () => {
    const saveId = await besideTheDoor(['pantry key']);
    mockCallGemini.mockImplementation(async (options) => {
      if (options.systemInstruction.includes('INTERPRET stage')) {
        prompts.interpret.push(options.systemInstruction);
        return { verb: 'unlock', targets: ['door:kitchen-door'], params: {} };
      }
      prompts.narrate.push(options.userMessage);
      return { narration: 'The key turns.', inventedEntities: [], suggestedActions: [] };
    });
    await loomPlayTurn.run({
      data: { worldId: WORLD, saveId, actionText: 'unlock the kitchen door' },
      auth: PLAYER,
    });
    expect(prompts.interpret.at(-1)).toContain('- door:kitchen-door (door here): the kitchen door');
    expect(await lastResolution(saveId)).toMatchObject({
      outcome: 'success',
      constraints: ['You unlock the kitchen door with the pantry key and open it.'],
    });
    expect(prompts.narrate.at(-1)).toContain('Doors: the kitchen door (open).');
    // Opening it with the key costs the door's 2 AP (L-832).
    expect((await saveOf(saveId)).turn.ap).toBe(18);
  });
});

describe('what a save has seen (L-632)', () => {
  // The kitchen wall again, x = 6 with its door at y 3–4, and a stool in the
  // front room's corner at (1, 7), for a typed walk down the west wall.
  const KITCHEN = {
    walls: [
      {
        points: [
          { x: 6, y: 0 },
          { x: 6, y: 3 },
        ],
      },
      {
        points: [
          { x: 6, y: 4 },
          { x: 6, y: 8 },
        ],
      },
    ],
    doors: [
      { id: 'kitchen-door', name: 'the kitchen door', from: { x: 6, y: 3 }, to: { x: 6, y: 4 } },
    ],
    features: [...MAPS.bm_tavern.features, { id: 'stool', name: 'the stool', x: 1, y: 7 }],
  };
  const tavernRef = () => worldRef.collection('battleMaps').doc('bm_tavern');
  const seenRef = (saveId, mapId) =>
    db.collection('loom_saves').doc(saveId).collection('seen').doc(mapId);
  // The squares a save has seen on a map, keyed "x,y", or null for none yet.
  const seenOn = async (saveId, mapId) => {
    const snap = await seenRef(saveId, mapId).get();
    if (!snap.exists) return null;
    const { width, height, squares } = snap.data();
    return unpack(squares, width, height);
  };
  const tapDoor = (saveId, open) =>
    loomPlayTurn.run({
      data: { worldId: WORLD, saveId, action: { verb: 'door', door: 'kitchen-door', open } },
      auth: PLAYER,
    });
  const kitchenOpen = (saveId) =>
    db.collection('loom_saves').doc(saveId).update({ 'doors.bm_tavern.kitchen-door': 'open' });
  beforeAll(async () => {
    await tavernRef().update({ ...gridFields(KITCHEN, FieldValue), features: KITCHEN.features });
    await bump();
  });
  afterAll(async () => {
    await tavernRef().update({
      ...gridFields({}, FieldValue),
      features: MAPS.bm_tavern.features,
    });
    await bump();
  });
  beforeEach(() => {
    mockCallGemini.mockReset();
    playerMovesTo(null);
  });

  test('a new game sees from where it starts; arriving at a place, from its entry', async () => {
    const { saveId } = await newGame();
    expect(Object.keys(await seenOn(saveId, GATEWAY.id))).toHaveLength(9);
    await offMap(db, saveId);
    await moveTo(saveId, 'plc_1_tavern');
    const seen = await seenOn(saveId, 'bm_tavern');
    // The front room, west of the kitchen wall; nothing behind its shut door.
    expect(Object.keys(seen)).toHaveLength(48);
    expect(seen['5,0']).toBe(true);
    expect(seen['6,3']).toBeUndefined();
    expect(seen['9,1']).toBeUndefined();
  });

  test('opening the door adds what is in sight through it; closing it forgets nothing', async () => {
    const { saveId } = await newGame();
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 5, y: 2 });
    await stepTo(saveId, { x: 5, y: 3 });
    expect((await seenOn(saveId, 'bm_tavern'))['9,1']).toBeUndefined();
    expect((await tapDoor(saveId, true)).step.lines).toEqual(['You open the kitchen door.']);
    expect((await seenOn(saveId, 'bm_tavern'))['9,1']).toBe(true);
    await tapDoor(saveId, false);
    expect((await seenOn(saveId, 'bm_tavern'))['9,1']).toBe(true);
  });

  test('a walk sees from every square on the way, and what it saw is kept', async () => {
    // With the kitchen door open, (11, 3) is in sight through it from (1, 3)
    // and (1, 4) on the way down the west wall, but from neither end.
    const tavern = (await tavernRef().get()).data();
    const open = { 'kitchen-door': 'open' };
    expect(sight.inSight(tavern, { x: 1, y: 0 }, open)['11,3']).toBeUndefined();
    expect(sight.inSight(tavern, { x: 1, y: 7 }, open)['11,3']).toBeUndefined();
    const { saveId } = await newGame();
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 0 });
    await kitchenOpen(saveId);
    expect((await stepTo(saveId, { x: 1, y: 7 })).step.cell).toEqual({ x: 1, y: 7 });
    expect((await seenOn(saveId, 'bm_tavern'))['11,3']).toBe(true);
    // Walking on, out of sight of it, keeps it.
    await stepTo(saveId, { x: 0, y: 7 });
    expect((await seenOn(saveId, 'bm_tavern'))['11,3']).toBe(true);
  });

  test('a typed walk too; the squares walked are not kept in the turn record', async () => {
    const { saveId } = await newGame();
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 0 });
    await kitchenOpen(saveId);
    const resolution = await moveTo(saveId, 'feature:stool');
    expect(resolution.constraints).toEqual(['You move to the stool.']);
    expect(resolution.walked).toBeUndefined();
    expect((await seenOn(saveId, 'bm_tavern'))['11,3']).toBe(true);
  });

  test('squares walked before a door opens are seen with it shut', async () => {
    // From (1, 0) toward (10, 1): the walk opens the door from beside it, at
    // (5, 2) (within 5 ft of it, L-922), and stops there. Through the open
    // door, (9, 5) would be in sight from squares on the way, but not from
    // (5, 2), where it opened; nor with the door shut.
    const open = { 'kitchen-door': 'open' };
    const tavern = (await tavernRef().get()).data();
    const walkedBefore = [
      { x: 2, y: 0 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
      { x: 3, y: 2 },
      { x: 4, y: 2 },
    ];
    const fromStop = sight.inSight(tavern, { x: 5, y: 2 }, open);
    const shut = Object.assign({}, ...walkedBefore.map((sq) => sight.inSight(tavern, sq, {})));
    const throughOnly = new Set(
      walkedBefore
        .flatMap((sq) => Object.keys(sight.inSight(tavern, sq, open)))
        .filter((k) => !fromStop[k] && !shut[k])
    );
    expect(throughOnly.has('9,5')).toBe(true);
    const { saveId } = await newGame();
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 0 });
    // Every other square seen before (L-635), so the way is known.
    const before = {};
    for (let x = 0; x < 12; x++) {
      for (let y = 0; y < 8; y++) if (!throughOnly.has(x + ',' + y)) before[x + ',' + y] = true;
    }
    await remember(saveId, 'bm_tavern', before);
    const { step } = await stepTo(saveId, { x: 10, y: 1 });
    expect(step).toMatchObject({ cell: { x: 5, y: 2 }, lines: ['You open the kitchen door.'] });
    expect(step.plan).toMatchObject({ to: { x: 10, y: 1 } });
    const seen = await seenOn(saveId, 'bm_tavern');
    for (const k of throughOnly) expect({ [k]: seen[k] }).toEqual({ [k]: undefined });
  });

  test('down the cellar stairs, the cellar has its own record, from its entry', async () => {
    const { saveId } = await newGame();
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 10, y: 6 });
    await stepTo(saveId, { x: 11, y: 7 });
    expect(await where(saveId)).toMatchObject({ mapId: 'bm_cellar', cell: { x: 5, y: 5 } });
    expect(Object.keys(await seenOn(saveId, 'bm_cellar'))).toHaveLength(36);
  });

  test('deleting the save deletes what it has seen', async () => {
    const { saveId } = await newGame();
    expect(await seenOn(saveId, GATEWAY.id)).not.toBeNull();
    await loomDeleteSave.run({ data: { saveId }, auth: PLAYER });
    const left = await db.collection('loom_saves').doc(saveId).collection('seen').get();
    expect(left.empty).toBe(true);
  });

  describe('the GM sees what you see (L-636)', () => {
    // Every prompt the model is given, while the player looks about (or,
    // typed, aims at `target`).
    let told;
    const playerLooks = (verb = 'look', target) => {
      told = [];
      mockCallGemini.mockReset();
      mockCallGemini.mockImplementation(async (options) => {
        told.push(options.systemInstruction + '\n' + options.userMessage);
        if (options.systemInstruction.includes('INTERPRET stage')) {
          return { verb, targets: target ? [target] : [], params: {} };
        }
        if (options.systemInstruction.includes('summarizer')) return 'A summary.';
        return { narration: 'You look about.', inventedEntities: [], suggestedActions: [] };
      });
    };
    const narrated = () => told[told.length - 1];

    test('from the front room, the GM is never told of the kitchen', async () => {
      const { saveId } = await newGame();
      await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
      playerLooks('search', 'the hearth');
      await turn(saveId);
      expect(told.join('\n')).not.toMatch(/the hearth|feature:hearth|cellar stairs|cellar-stairs/);
      // The hearth, named, is matched on the server and turned down unseen,
      // spending nothing.
      expect(await lastResolution(saveId)).toMatchObject({
        outcome: 'blocked',
        constraints: ["You don't see that here."],
      });
      expect((await saveOf(saveId)).turn.ap).toBe(20);
    });

    test('through the open door the kitchen is told; shut again, remembered', async () => {
      const { saveId } = await newGame();
      await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 5, y: 3 });
      await tapDoor(saveId, true);
      playerLooks();
      await turn(saveId);
      expect(narrated()).toContain(
        'Features: the bar (3, 2); the hearth (9, 1); the stool (1, 7).'
      );
      expect(narrated()).toContain('- the cellar stairs (11, 7): to The cellar\n');

      await endTurn(saveId);
      await tapDoor(saveId, false);
      playerLooks();
      await turn(saveId);
      expect(narrated()).toContain('Features: the bar (3, 2); the stool (1, 7).');
      expect(narrated()).toContain('Features remembered, out of sight now: the hearth (9, 1).');
      expect(narrated()).toContain(
        '- the cellar stairs (11, 7): to The cellar (remembered, out of sight now)'
      );
    });
  });

  describe('moves only on ground you know (L-635)', () => {
    // The kitchen's walls and door kept, a pillar beside them.
    const pillar = (x, y) =>
      tavernRef().update(
        gridFields(
          { ...KITCHEN, obstacles: [{ id: 'pillar', name: 'a pillar', kind: 'solid', x, y }] },
          FieldValue
        )
      );
    afterEach(async () => {
      await tavernRef().update(gridFields(KITCHEN, FieldValue));
      await bump();
    });

    test('a tap into the dark is turned down, and nothing is spent', async () => {
      const { saveId } = await newGame();
      await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
      const { step } = await stepTo(saveId, { x: 9, y: 1 });
      expect(step).toMatchObject({
        cell: { x: 1, y: 4 },
        ap: 20,
        lines: ["You haven't seen that."],
      });
    });

    test('so is a typed move to somewhere not seen', async () => {
      const { saveId } = await newGame();
      await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
      expect(await moveTo(saveId, 'feature:hearth')).toMatchObject({
        outcome: 'blocked',
        constraints: ["You haven't seen that."],
      });
      expect(await where(saveId)).toMatchObject({ cell: { x: 1, y: 4 } });
    });

    test('a path that would cross unknown ground goes around it', async () => {
      // From (1, 0), a pillar at (1, 2) hides (2, 5); the quickest way to
      // (3, 7) crosses it. The way over known ground is just as quick.
      await pillar(1, 2);
      await bump();
      const tavern = (await tavernRef().get()).data();
      const from = { x: 1, y: 0 };
      expect(sight.inSight(tavern, from, {})['2,5']).toBeUndefined();
      // In feet (L-922): round the pillar's corner and on through (2, 5).
      const plan = mapPaths.planner(tavern, {});
      const quickest = mapPaths.pathTo(
        plan,
        mapPaths.centreOf(from),
        mapPaths.centreOf({ x: 3, y: 7 })
      );
      expect(mapPaths.squaresOf(mapPaths.stations(plan, quickest))).toContainEqual({ x: 2, y: 5 });

      const { saveId } = await newGame();
      await standAt(saveId, 'plc_1_tavern', 'bm_tavern', from);
      await db
        .collection('loom_saves')
        .doc(saveId)
        .update({ turn: { n: 1, ap: 4, kept: 0, plan: null } });
      const { step } = await stepTo(saveId, { x: 3, y: 7 });
      expect(step.cell).toEqual({ x: 2, y: 4 });
      expect(step.plan.path.map(({ x, y }) => [x, y])).toEqual([
        [3, 5],
        [3, 6],
        [3, 7],
      ]);
    });

    test('with no known way round, it is turned down', async () => {
      // From the front door's entry, (0, 3) is in sight past a pillar at
      // (1, 3), but the only way there (the exit is never walked through, nor
      // the pillar's corner squeezed past) runs behind the pillar, unseen.
      await pillar(1, 3);
      await bump();
      const { saveId } = await newGame();
      await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
      expect((await stepTo(saveId, { x: 0, y: 3 })).step.lines).toEqual([
        "There's no way there from here.",
      ]);
    });
  });

  describe('only what is seen leaves the server (L-633)', () => {
    const gridOf = async (saveId) =>
      (await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER })).battleMap;
    const ids = (list) => list.map((item) => item.id);
    const fogOf = (grid) => ({
      seen: unpack(grid.fog.seen, grid.width, grid.height),
      inSight: unpack(grid.fog.inSight, grid.width, grid.height),
    });

    test('a feature behind a closed door is absent, and appears once the door opens', async () => {
      const { saveId } = await newGame();
      await offMap(db, saveId);
      await moveTo(saveId, 'plc_1_tavern');
      let grid = await gridOf(saveId);
      // From the front door: the front room only, with the bar and the stool.
      // The hearth, the cellar stairs and the stair-top entry are all behind
      // the kitchen wall.
      expect(ids(grid.features)).toEqual(['bar', 'stool']);
      expect(ids(grid.exits)).toEqual(['front-door']);
      expect(ids(grid.entries)).toEqual(['door']);
      expect(layersSeen(grid).walls).toEqual(KITCHEN.walls);
      expect(layersSeen(grid).doors).toEqual([{ ...KITCHEN.doors[0], state: 'closed' }]);
      expect(Object.keys(fogOf(grid).seen)).toHaveLength(48);

      await stepTo(saveId, { x: 5, y: 3 });
      await tapDoor(saveId, true);
      grid = await gridOf(saveId);
      expect(ids(grid.features)).toEqual(['bar', 'hearth', 'stool']);
      expect(ids(grid.exits)).toEqual(['front-door', 'cellar-stairs']);
      expect(fogOf(grid).inSight['9,1']).toBe(true);
    });

    test('shut again, the kitchen is still sent as seen, but not in sight', async () => {
      const { saveId } = await newGame();
      await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 5, y: 3 });
      await tapDoor(saveId, true);
      await tapDoor(saveId, false);
      const grid = await gridOf(saveId);
      expect(ids(grid.features)).toEqual(['bar', 'hearth', 'stool']);
      const fog = fogOf(grid);
      expect(fog.seen['9,1']).toBe(true);
      expect(fog.inSight['9,1']).toBeUndefined();
      expect(fog.inSight['5,3']).toBe(true);
    });

    test('a save with no record yet is sent what is in sight now', async () => {
      const { saveId } = await newGame();
      await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
      expect(await seenOn(saveId, 'bm_tavern')).toBeNull();
      const grid = await gridOf(saveId);
      expect(ids(grid.features)).toEqual(['bar', 'stool']);
      expect(grid.fog.seen).toBe(grid.fog.inSight);
    });
  });
});

describe('people on the map (L-642)', () => {
  // The tavern gains a wall at x = 6 from the top down to y = 3, leaving the
  // way into the kitchen open below it. Old Mags stands in the kitchen by the
  // hearth (9, 1), out of sight of the bar side; Wim stands in the room.
  const tavernRef = () => worldRef.collection('battleMaps').doc('bm_tavern');
  const characters = () => worldRef.collection('characters');
  const PEOPLE = {
    chr_old_mags: { name: 'Old Mags', cell: { x: 9, y: 2 } },
    chr_wim: { name: 'Wim', cell: { x: 3, y: 4 } },
  };
  let saveId;
  beforeAll(async () => {
    await tavernRef().update(
      gridFields(
        {
          walls: [
            {
              points: [
                { x: 6, y: 0 },
                { x: 6, y: 3 },
              ],
            },
          ],
        },
        FieldValue
      )
    );
    for (const [id, person] of Object.entries(PEOPLE)) {
      await characters()
        .doc(id)
        .set({
          id,
          description: 'A regular.',
          locationId: 'loc_1',
          placeId: 'plc_1_tavern',
          ...person,
        });
    }
    await bump();
  });
  afterAll(async () => {
    await tavernRef().update(gridFields({}, FieldValue));
    for (const id of Object.keys(PEOPLE)) await characters().doc(id).delete();
    await bump();
  });
  beforeEach(async () => {
    ({ saveId } = await newGame());
    await remember(saveId, 'bm_tavern');
    mockCallGemini.mockReset();
    playerMovesTo(null);
  });
  const peopleOn = async () =>
    (await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER })).battleMap.people;

  test('a step passes through someone, at the normal cost', async () => {
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 4 });
    const { step } = await stepTo(saveId, { x: 5, y: 4 });
    expect(step.cell).toEqual({ x: 5, y: 4 });
    expect(step.ap).toBe(16);
  });

  test("but can't stop on them: a way to Wim ends beside him", async () => {
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 6 });
    const { step } = await stepTo(saveId, { x: 3, y: 4 });
    expect(step.lines).toEqual(["You're beside Wim."]);
    expect(step.plan).toBeNull();
    expect(Math.max(Math.abs(step.cell.x - 3), Math.abs(step.cell.y - 4))).toBe(1);
    const next = await stepTo(saveId, { x: 3, y: 4 });
    expect(next.narration).toBe("You're beside Wim.");
  });

  test('the grid view gets the squares of those in sight only', async () => {
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 1 });
    expect(await peopleOn()).toEqual(
      expect.arrayContaining([{ id: 'chr_wim', name: 'Wim', x: 3, y: 4, width: 2.5 }])
    );
    expect((await peopleOn()).map((p) => p.id)).not.toContain('chr_old_mags');
  });

  test('walking stops when Old Mags comes into view; the plan is kept, and Continue goes on', async () => {
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 1 });
    const { step } = await stepTo(saveId, { x: 10, y: 6 });
    expect(step.lines).toEqual(['Old Mags is at the hearth.']);
    expect(step.plan).toMatchObject({ to: { x: 10, y: 6 } });
    expect(step.ap).toBeGreaterThan(0);
    const sees = sight.inSight((await tavernRef().get()).data(), step.cell, {});
    expect(sees['9,2']).toBe(true);
    expect(await peopleOn()).toEqual(
      // Just come into view round the doorway: most of her behind the wall
      // (L-923: cover from the geometry).
      expect.arrayContaining([
        { id: 'chr_old_mags', name: 'Old Mags', x: 9, y: 2, width: 2.5, cover: 'heavy' },
      ])
    );
    const on = await continueOn(saveId);
    expect(on.step.cell).toEqual({ x: 10, y: 6 });
    expect(on.step.plan).toBeNull();
  });

  test('"go to Old Mags", typed: over to her, ending beside her; out of sight, nobody', async () => {
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 1, y: 1 });
    const unseen = await moveTo(saveId, 'chr_old_mags');
    expect(unseen.constraints).toEqual(["You don't see anyone like that here."]);
    await standAt(saveId, 'plc_1_tavern', 'bm_tavern', { x: 7, y: 5 });
    const resolution = await moveTo(saveId, 'chr_old_mags');
    expect(resolution.constraints[0]).toBe('You go over to Old Mags.');
    const { cell } = await where(saveId);
    expect(Math.max(Math.abs(cell.x - 9), Math.abs(cell.y - 2))).toBe(1);
  });
});

describe('people anywhere (L-685): a town walker and a wanderer in the wilds', () => {
  const characters = () => worldRef.collection('characters');
  beforeAll(async () => {
    await characters()
      .doc('chr_crier')
      .set({
        id: 'chr_crier',
        name: 'The town crier',
        description: 'Bellows the news in every square.',
        locationId: 'loc_1',
        townPoint: { x: 500, y: 500 },
      });
    await characters()
      .doc('chr_wanderer')
      .set({
        id: 'chr_wanderer',
        name: 'The Wanderer',
        description: 'A grey cloak on the moor road, never seen in town.',
        worldPoint: { x: 812, y: 400 },
      });
    await bump();
  });
  afterAll(async () => {
    await characters().doc('chr_crier').delete();
    await characters().doc('chr_wanderer').delete();
    await bump();
  });

  test('a new game, a turn naming the wanderer, and the map: nothing breaks', async () => {
    const { saveId } = await newGame();
    mockCallGemini.mockImplementation(async (options) => {
      if (options.systemInstruction.includes('INTERPRET stage')) {
        return { verb: 'talk', targets: ['chr_wanderer'], params: {} };
      }
      if (options.systemInstruction.includes('summarizer')) return 'A summary.';
      prompts.narrate.push(options.userMessage);
      return { narration: 'Nobody answers.', inventedEntities: [], suggestedActions: [] };
    });
    const result = await loomPlayTurn.run({
      data: { worldId: WORLD, saveId, actionText: 'call out to the wanderer' },
      auth: PLAYER,
    });
    expect(result.narration).toBe('Nobody answers.');
    const told = prompts.narrate.at(-1);
    // The crier is about town; the wanderer, in the wilds, is not told of.
    expect(told).toContain('Bellows the news in every square.');
    expect(told).not.toContain('A grey cloak on the moor road');
    const view = await loomGetMap.run({ data: { worldId: WORLD, saveId }, auth: PLAYER });
    expect(view.places.length).toBeGreaterThan(0);
  });
});

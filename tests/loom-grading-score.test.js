'use strict';

/**
 * The score (planning/the-loom-grading.md §4; L-691 / #552): the criteria
 * registry, quality checks, rollups, bands, the world's score, and the
 * calibration against a copy of Nisia's built places. Pure; no emulator.
 *
 * Run: cd tests && npx jest loom-grading-score --verbose
 */

const {
  RUBRIC_VERSION,
  CRITERIA,
  WEIGHTS,
  QUALITY,
  LAYER_CHECKS,
  bandOf,
  gradeLocation,
  gradePlace,
  gradeCharacter,
  gradeBattleMap,
  gradeEntity,
  gradeWorld,
  placeWeights,
  isPlayable,
  isPlaceOpen,
} = require('../functions/loom-canon/grading');
const NISIA = require('./fixtures/nisia-built.json');

const WRITTEN = { description: 'mcp' };
const words = (n) => Array(n).fill('word').join(' ');
const LONG = words(QUALITY.words.lore);
const SHORT = words(QUALITY.words.lore - 1);
const SQUARE = [
  { x: 100, y: 100 },
  { x: 200, y: 100 },
  { x: 200, y: 200 },
];
// Layers without a town layout to build: these tests are about the score.
// A sheet for the built-in fantasy system, the system Nisia plays by (L-813).
const SHEET = require('../functions/loom-canon/sheets').defaultSheet(
  require('../functions/loom-canon/systems').BUILT_IN['d20-fantasy']
);
const layers = { ...LAYER_CHECKS, town: () => true };

const criterion = (id) => CRITERIA.find((c) => c.id === id);
const check = (id, world, entity, kind) => criterion(id).check(world, entity, { kind, layers });

// A region map painted all over, with one region shaped on it (L-718).
const ALL = { rect: { x: 0, y: 0, w: 1000, h: 1000 } };
const PAINTED = {
  id: 'map_world',
  name: 'The Sea',
  kind: 'region',
  space: { width: 1000, height: 1000 },
  geometry: {
    ground: [{ id: 'sea', material: 'ocean', shape: ALL }],
    zones: [{ id: 'county', region: 'reg_1', shape: ALL }],
  },
};

// A coin lying on it, one of the world's items (L-773).
const COIN = { id: 'item-1', itemId: 'coin', qty: 3, at: [12, 12] };
const withItems = (map, items = [COIN]) => ({ ...map, geometry: { ...map.geometry, items } });
const MAP = withItems(
  require('./helpers/grid').gridMap({
    id: 'bm_inn',
    name: 'The inn',
    width: 8,
    height: 8,
    // A floor painting (L-955): the only painting a grid draws.
    image: {
      imageId: 'img_00000000000000a1',
      link: 'https://x/inn',
      width: 8,
      height: 8,
      format: 'png',
      view: 'floor',
    },
    entries: [{ id: 'door', x: 0, y: 1 }],
    exits: [{ id: 'out', name: 'the door', x: 0, y: 0, to: 'out' }],
    features: [
      { id: 'bar', name: 'the bar', x: 3, y: 3 },
      { id: 'hearth', name: 'the hearth', x: 5, y: 5 },
    ],
    walls: [{ points: [SQUARE[0], SQUARE[1]] }],
    generic: null,
  })
);

function world(overrides = {}) {
  return {
    id: 'score-test',
    status: 'published',
    tagline: 'Salt and smoke',
    openingHook: 'The bells are ringing.',
    map: { imagePath: 'maps/world.png' },
    // Its cover (L-704): a library image reference.
    cover: { imageId: 'img_00000000000000c0', link: 'https://x/c', width: 600, height: 300 },
    rules: { startingLocationId: 'port', startingItems: [{ itemId: 'coin', qty: 2 }] },
    // Its catalog of items, with pictures (L-771, L-773).
    items: {
      coin: {
        id: 'coin',
        name: 'Silver Coin',
        kind: 'treasure',
        stackable: true,
        image: { imageId: 'img_00000000000000d1', link: 'https://x/coin' },
      },
    },
    // Its game system (L-801), set and passing its checks.
    systemId: 'pirate-d20',
    system: {
      ...require('../functions/loom-canon/systems').BUILT_IN['d20-fantasy'],
      id: 'pirate-d20',
    },
    locations: {
      port: {
        id: 'port',
        name: 'Port',
        description: words(60),
        sources: WRITTEN,
        connections: ['ruin'],
        factionIds: ['fac_1'],
        npcIds: [],
        geo: { kind: 'settlement', population: 500, regionId: 'reg_1' },
        town: { ground: { buildings: [{ points: SQUARE }] }, image: { path: 'art/port.png' } },
      },
      ruin: {
        id: 'ruin',
        name: 'Ruin',
        description: words(60),
        sources: WRITTEN,
        connections: ['port', 'far'],
        npcIds: [],
        geo: { kind: 'poi' },
        battleMap: { mapId: 'bm_ruin' },
      },
      far: {
        id: 'far',
        name: 'Far',
        description: 'Imported.',
        sources: { description: 'import' },
        connections: ['ruin'],
        geo: { kind: 'poi' },
      },
    },
    places: {
      plc_inn: {
        id: 'plc_inn',
        locationId: 'port',
        name: 'The Inn',
        description: words(60),
        sources: WRITTEN,
        npcIds: ['chr_mara', 'chr_tom'],
        connections: [],
        entrance: { via: ['road'] },
        battleMap: { mapId: 'bm_inn' },
      },
    },
    battleMaps: { bm_inn: MAP, bm_ruin: { ...MAP, id: 'bm_ruin', name: 'The ruin' } },
    characters: {
      chr_mara: {
        id: 'chr_mara',
        name: 'Mara',
        description: words(40),
        factionId: 'fac_1',
        types: ['innkeeper'],
        carries: [{ id: 'c1', itemId: 'coin', qty: 5 }],
        locationId: 'port',
        placeId: 'plc_inn',
      },
      chr_tom: {
        id: 'chr_tom',
        name: 'Tom',
        description: words(40),
        factionId: 'fac_1',
        types: ['guard'],
        carries: [{ id: 'c1', soft: { name: 'a whistle' } }],
        locationId: 'port',
        placeId: 'plc_inn',
      },
    },
    // Its brief (L-711) and its land painted (L-718): terrain over the whole
    // top map, and the one region shaped over it.
    brief: {
      genre: 'Pirate fantasy',
      tone: 'Salt and smoke',
      era: 'An age of sail',
      artDirection: 'Inked sea charts',
    },
    topMapId: 'map_world',
    maps: { map_world: PAINTED },
    lore: {
      l_port: { id: 'l_port', title: 'Founding', text: LONG, entityRefs: ['port', 'plc_inn'] },
      l_inn: { id: 'l_inn', title: 'The ale', text: LONG, entityRefs: ['plc_inn', 'chr_mara'] },
      l_tom: { id: 'l_tom', title: 'Tom', text: LONG, entityRefs: ['chr_tom', 'plc_inn'] },
      l_realm: { id: 'l_realm', title: 'Crowns', text: LONG, entityRefs: ['fac_1'] },
      l_reg: { id: 'l_reg', title: 'Fields', text: LONG, entityRefs: ['reg_1'] },
      l_reg2: { id: 'l_reg2', title: 'Hills', text: LONG, entityRefs: ['reg_1', 'fac_1'] },
    },
    factions: {
      fac_1: { id: 'fac_1', name: 'Kingdom', description: words(80), sources: WRITTEN },
    },
    regions: {
      reg_1: {
        id: 'reg_1',
        name: 'County',
        factionId: 'fac_1',
        description: words(80),
        sources: WRITTEN,
      },
    },
    ...overrides,
  };
}

const without = (w, collection, id, patch) => ({
  ...w,
  [collection]: { ...w[collection], [id]: { ...w[collection][id], ...patch } },
});

describe('the registry', () => {
  test('every criterion has an id, kinds, a weight from the table, a need and a tool', () => {
    const ids = new Set();
    for (const c of CRITERIA) {
      expect(c).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          kinds: expect.any(Array),
          weight: expect.any(Number),
          feature: expect.any(String),
          label: expect.any(String),
          need: expect.any(String),
          tool: expect.any(String),
          check: expect.any(Function),
        })
      );
      expect(ids.has(c.id)).toBe(false);
      ids.add(c.id);
      const [table, key] = c.id.split('.');
      expect(c.weight).toBe(WEIGHTS[table][key]);
    }
    expect(RUBRIC_VERSION).toBe(21);
  });

  test('the weights in the table are the criteria’s, kind by kind', () => {
    for (const [table, weights] of Object.entries(WEIGHTS)) {
      const ofTable = CRITERIA.filter((c) => c.id.startsWith(table + '.'));
      expect(Object.fromEntries(ofTable.map((c) => [c.id.split('.')[1], c.weight]))).toEqual(
        weights
      );
    }
  });
});

describe('settlement criteria', () => {
  const port = (w) => w.locations.port;

  test('residents for its size: partial progress', () => {
    const w = world();
    // A village of 500 wants 2: Mara and Tom, at the inn.
    expect(check('settlement.residents', w, port(w))).toEqual({ progress: 1 });
    const one = without(w, 'characters', 'chr_tom', { retired: true });
    expect(check('settlement.residents', one, port(one))).toEqual({
      progress: 0.5,
      have: 1,
      want: 2,
      message: 'A village needs 2 residents (it has 1).',
    });
    // A capital counts one size up: a town wants 4.
    const capital = { ...port(w), geo: { ...port(w).geo, capital: true } };
    expect(check('settlement.residents', w, capital)).toMatchObject({
      progress: 0.5,
      want: 4,
    });
  });

  test('lore for its size counts only long entries, and fully only with variety', () => {
    const w = world();
    // Three entries touch the port, the inn, Mara and Tom: varied, and 2 wanted.
    expect(check('settlement.lore', w, port(w))).toEqual({ progress: 1 });
    // Short lore doesn't count.
    const short = world({
      lore: { l: { id: 'l', title: 'F', text: SHORT, entityRefs: ['port'] } },
    });
    expect(check('settlement.lore', short, port(short))).toMatchObject({ progress: 0, have: 0 });
    // Two long entries, both only about the port: half, for want of variety.
    const same = world({
      lore: {
        a: { id: 'a', title: 'A', text: LONG, entityRefs: ['port'] },
        b: { id: 'b', title: 'B', text: LONG, entityRefs: ['port'] },
      },
    });
    expect(check('settlement.lore', same, port(same))).toEqual({
      progress: 0.5,
      have: 2,
      want: 2,
      message: 'Its lore is all about one thing: write some about its places or people.',
    });
    const oneOnly = world({ lore: { a: same.lore.a } });
    expect(check('settlement.lore', oneOnly, port(oneOnly))).toMatchObject({
      progress: 0.25,
      have: 1,
    });
  });

  test('town art, ground, a long description and lore that links', () => {
    const w = world();
    for (const id of [
      'settlement.townArt',
      'settlement.ground',
      'settlement.description',
      'settlement.loreLinks',
    ]) {
      expect(check(id, w, port(w))).toEqual({ progress: 1 });
    }
    const bare = {
      ...port(w),
      description: words(59),
      town: {},
    };
    expect(check('settlement.townArt', w, bare)).toMatchObject({
      progress: 0,
      message: 'Its town has no art.',
    });
    expect(check('settlement.ground', w, bare)).toMatchObject({
      progress: 0,
      message: 'Its town has no ground yet.',
    });
    expect(check('settlement.description', w, bare)).toEqual({
      progress: 0,
      have: 59,
      want: 60,
      message: 'Its description needs at least 60 words (it has 59).',
    });
    // A long imported description doesn't count either.
    const imported = { ...port(w), sources: { description: 'import' } };
    expect(check('settlement.description', w, imported).progress).toBe(0);
    const lonely = world({
      lore: { a: { id: 'a', title: 'A', text: LONG, entityRefs: ['port'] } },
    });
    expect(check('settlement.loreLinks', lonely, port(lonely))).toMatchObject({
      progress: 0,
      message: 'No lore about it names two or more places or people.',
    });
  });
});

describe('point of interest and place criteria', () => {
  test('its own map with walls; half without; none for a generic one', () => {
    const w = world();
    expect(check('place.ownMap', w, w.places.plc_inn, 'place')).toEqual({ progress: 1 });
    const bare = without(w, 'battleMaps', 'bm_inn', { geometry: {}, image: null });
    expect(check('place.ownMap', bare, bare.places.plc_inn, 'place')).toMatchObject({
      progress: 0.5,
      need: 'drawn',
    });
    const generic = without(w, 'battleMaps', 'bm_inn', { generic: { kind: 'tavern' } });
    expect(check('place.ownMap', generic, generic.places.plc_inn, 'place')).toEqual({
      progress: 0,
      message: 'It uses a generic battle map.',
    });
  });

  test('art on its own map', () => {
    const w = world();
    expect(check('place.mapArt', w, w.places.plc_inn, 'place')).toEqual({ progress: 1 });
    const plain = without(w, 'battleMaps', 'bm_inn', { image: null });
    expect(check('place.mapArt', plain, plain.places.plc_inn, 'place')).toMatchObject({
      progress: 0,
      message: 'Its battle map has no artwork or floor painting.',
    });
    const generic = without(w, 'battleMaps', 'bm_inn', { generic: { kind: 'tavern' } });
    expect(check('place.mapArt', generic, generic.places.plc_inn, 'place').progress).toBe(0);
  });

  test('people there and lore about it: two of each, partial', () => {
    const w = world();
    expect(check('place.someone', w, w.places.plc_inn, 'place')).toEqual({ progress: 1 });
    expect(check('place.lore', w, w.places.plc_inn, 'place')).toEqual({ progress: 1 });
    const one = without(w, 'characters', 'chr_tom', { retired: true });
    const alone = { ...one.places.plc_inn, npcIds: ['chr_mara'] };
    expect(check('place.someone', one, alone, 'place')).toMatchObject({
      progress: 0.5,
      have: 1,
      want: QUALITY.placePeople,
    });
    // A point of interest: people whose home it is.
    expect(check('place.someone', w, w.locations.ruin, 'poi')).toMatchObject({
      progress: 0,
      message: 'Nobody is found here.',
    });
    // Three entries name the inn; with two retired, one is left.
    const fewer = without(without(w, 'lore', 'l_tom', { retired: true }), 'lore', 'l_inn', {
      retired: true,
    });
    expect(check('place.lore', fewer, fewer.places.plc_inn, 'place')).toMatchObject({
      progress: 0.5,
      have: 1,
      want: QUALITY.placeLore,
    });
  });

  test('a long enough description', () => {
    const w = world();
    expect(check('place.description', w, w.places.plc_inn, 'place')).toEqual({
      progress: 1,
      tool: 'update_place',
    });
    const short = { ...w.places.plc_inn, description: words(10) };
    expect(check('place.description', w, short, 'place')).toMatchObject({
      progress: 0,
      have: 10,
      want: QUALITY.words.place,
    });
  });
});

describe('custom actions (L-743; click-actions.md §4.7)', () => {
  const LEVER = { id: 'pull', label: 'Pull the lever', rule: 'The gate rises.' };
  const withActions = (map) => ({
    ...map,
    features: [{ ...map.features[0], actions: [LEVER] }, ...map.features.slice(1)],
  });

  test('a battle map wants a feature with an action: a bonus, so no map is marked down', () => {
    const w = world();
    expect(check('battleMap.actions', w, MAP)).toMatchObject({
      progress: 0,
      have: 0,
      want: 1,
      message: expect.stringContaining('set_actions'),
    });
    expect(check('battleMap.actions', w, withActions(MAP))).toEqual({ progress: 1 });
    // A feature whose action is no good counts for nothing.
    const bad = { ...MAP, features: [{ ...MAP.features[0], actions: [{ id: 'x' }] }] };
    expect(check('battleMap.actions', w, bad).progress).toBe(0);
    // It is a bonus: the score without it is full, and with it can't pass 100.
    expect(criterion('battleMap.actions')).toMatchObject({ bonus: true, weight: 10 });
    const plain = gradeBattleMap(w, MAP);
    expect(plain.score).toBeGreaterThanOrEqual(0);
    expect(gradeBattleMap(w, withActions(MAP)).score).toBeGreaterThanOrEqual(plain.score);
    expect(gradeBattleMap(w, withActions(MAP)).score).toBeLessThanOrEqual(100);
  });

  test('a place or point of interest wants something to do there', () => {
    const w = world();
    const inn = w.places.plc_inn;
    // Its own map has features but no actions: nothing to do yet.
    expect(check('place.actions', w, inn, 'place')).toMatchObject({
      progress: 0,
      message: expect.stringContaining('set_actions'),
    });
    // An action on the place itself.
    expect(check('place.actions', w, { ...inn, actions: [LEVER] }, 'place')).toEqual({
      progress: 1,
    });
    // Or on a feature of its own map.
    const featured = { ...w, battleMaps: { ...w.battleMaps, bm_inn: withActions(MAP) } };
    expect(check('place.actions', featured, inn, 'place')).toEqual({ progress: 1 });
    // Or on an object of it.
    const lever = {
      ...MAP,
      geometry: {
        ...(MAP.geometry || {}),
        objects: [{ id: 'lever', kind: 'lever', actions: [LEVER] }],
      },
    };
    const objected = { ...w, battleMaps: { ...w.battleMaps, bm_inn: lever } };
    expect(check('place.actions', objected, inn, 'place')).toEqual({ progress: 1 });
    // A generic map is shared by many places: its features aren't this one's.
    const generic = {
      ...w,
      battleMaps: { ...w.battleMaps, bm_inn: { ...withActions(MAP), generic: { kind: 'tavern' } } },
    };
    expect(check('place.actions', generic, inn, 'place').progress).toBe(0);
    // A point of interest the same.
    const ruin = w.locations.ruin;
    expect(check('place.actions', w, ruin, 'poi').progress).toBe(0);
    expect(check('place.actions', w, { ...ruin, actions: [LEVER] }, 'poi')).toEqual({
      progress: 1,
    });
    expect(criterion('place.actions')).toMatchObject({ bonus: true, weight: 5 });
  });

  test('a bonus adds points over the rest and never takes any away', () => {
    const w = world();
    const inn = w.places.plc_inn;
    const without = gradePlace(w, inn, { layers });
    const withOne = gradePlace(w, { ...inn, actions: [LEVER] }, { layers });
    expect(withOne.score).toBeGreaterThanOrEqual(without.score);
    expect(withOne.score).toBeLessThanOrEqual(100);
    expect(without.checklist.map((i) => i.criterion)).toContain('place.actions');
    expect(withOne.checklist.map((i) => i.criterion)).not.toContain('place.actions');
  });
});

describe('character, battle map, realm and world criteria', () => {
  test('a character: a long description, lore about them, a realm, a sheet', () => {
    const w = world();
    const mara = { ...w.characters.chr_mara, sheet: SHEET };
    expect(gradeCharacter(w, mara)).toMatchObject({ score: 100, band: 'legendary' });
    // A sheet for the world's rules (L-813): none, or one they no longer fit.
    const bare = { ...mara };
    delete bare.sheet;
    expect(gradeCharacter(w, bare)).toMatchObject({ score: 78.9, band: 'vivid' });
    expect(check('character.sheet', w, bare)).toMatchObject({
      progress: 0,
      message: 'They have no sheet; give them one with set_sheet.',
    });
    const misfit = { ...mara, sheet: { ...SHEET, level: 0 } };
    expect(check('character.sheet', w, misfit)).toMatchObject({
      progress: 0,
      message:
        'Their sheet no longer fits the world’s rules: The level is 0; it must be from 1 to 20.',
    });
    const thin = { ...mara, description: words(39), factionId: 'fac_gone' };
    expect(check('character.description', w, thin)).toMatchObject({ progress: 0, have: 39 });
    expect(check('character.faction', w, thin)).toMatchObject({
      progress: 0,
      message: 'They belong to no realm.',
    });
    expect(check('character.lore', w, { ...mara, id: 'chr_nobody' })).toMatchObject({
      progress: 0,
    });
  });

  test('a battle map is drawn when its data is enough to draw it, or it has art (PL2; L-929)', () => {
    const w = world();
    const geo = require('../functions/loom-canon/map-geometry');
    const layerGeometry = require('../functions/loom-canon/layer-geometry');
    const floor = { id: 'floor', material: 'stone', shape: { rect: { x: 0, y: 0, w: 60, h: 40 } } };
    const wall = {
      id: 'wall',
      material: 'stone',
      points: [
        [0, 0],
        [60, 0],
      ],
    };
    const bare = { ...MAP, geometry: {}, image: null };
    const given = (shapes) => ({ ...bare, geometry: geo.normalize(shapes) });
    // Floors and walls: drawn from its data.
    const both = given({ ground: [floor], walls: [wall] });
    expect(layerGeometry.drawnOf(both)).toBe('full');
    expect(check('battleMap.drawn', w, both)).toEqual({ progress: 1 });
    // Neither: not drawn, and it says what would draw it.
    expect(layerGeometry.drawnOf(bare)).toBe('none');
    expect(check('battleMap.drawn', w, bare)).toMatchObject({
      progress: 0,
      need: 'drawn',
      tool: 'set_ground',
      message: 'Its battle map is not drawn: it has no floors or walls, and no art.',
    });
    // One of them: half, and the other is what it lacks.
    expect(check('battleMap.drawn', w, given({ ground: [floor] }))).toMatchObject({
      progress: 0.5,
      tool: 'set_walls',
      message:
        'Its battle map has floors but no walls: draw them (set_walls), or, for open country, ' +
        'add lines or objects (set_lines, set_objects), or give it art.',
    });
    expect(check('battleMap.drawn', w, given({ walls: [wall] }))).toMatchObject({
      progress: 0.5,
      tool: 'set_ground',
      message: 'Its battle map has walls but no floors: draw them (set_ground), or give it art.',
    });
    // Doors, windows and objects stand in walls and on floors: alone, nothing.
    const door = { id: 'd', material: 'wood', from: [10, 0], to: [15, 0] };
    const chest = { id: 'c', kind: 'chest', at: [10, 10], size: [3, 2] };
    expect(check('battleMap.drawn', w, given({ doors: [door], objects: [chest] })).progress).toBe(
      0
    );
    // Art alone is enough.
    expect(check('battleMap.drawn', w, { ...bare, image: MAP.image })).toEqual({ progress: 1 });
  });

  test('a battle map: walls, art, features and exits', () => {
    const w = world();
    expect(gradeBattleMap(w, MAP)).toMatchObject({ score: 100 });
    const bare = { ...MAP, geometry: {}, image: null, features: [MAP.features[0]], exits: [] };
    expect(check('battleMap.drawn', w, bare).progress).toBe(0);
    expect(check('battleMap.art', w, bare).progress).toBe(0);
    expect(check('battleMap.look', w, bare)).toMatchObject({ progress: 0, need: 'drawn' });
    expect(check('battleMap.features', w, bare)).toMatchObject({ progress: 0.5, have: 1 });
    expect(check('battleMap.exits', w, bare).progress).toBe(0);
    expect(gradeBattleMap(w, bare).score).toBe(
      // Out of 110: all its criteria but its art, which is a bonus.
      Math.round((WEIGHTS.battleMap.features / 2 / 110) * 1000) / 10
    );
  });

  describe('the look and the art bonus (GR1, GR2; L-947)', () => {
    const geo = require('../functions/loom-canon/map-geometry');
    const floor = (w, h) => ({
      id: 'floor',
      material: 'stone',
      shape: { rect: { x: 0, y: 0, w, h } },
    });
    const walls = (w, h) => [
      {
        id: 'n',
        material: 'stone',
        points: [
          [0, 0],
          [w, 0],
        ],
      },
      {
        id: 's',
        material: 'stone',
        points: [
          [0, h],
          [w, h],
        ],
      },
    ];
    const drawn = (shapes, patch = {}) => ({
      ...MAP,
      image: null,
      geometry: geo.normalize(shapes),
      ...patch,
    });
    const chest = { id: 'c', kind: 'chest', at: [10, 10], size: [3, 2] };

    test('a map with everything painted meets the look; a "?" box does not', () => {
      const w = world();
      const painted = drawn({ ground: [floor(60, 40)], walls: walls(60, 40), objects: [chest] });
      expect(check('battleMap.look', w, painted)).toEqual({ progress: 1 });
      const odd = { id: 'o', kind: 'moonstone-altar', at: [20, 20], size: [3, 3] };
      const withBox = drawn({
        ground: [floor(60, 40)],
        walls: walls(60, 40),
        objects: [chest, odd],
      });
      expect(check('battleMap.look', w, withBox)).toMatchObject({
        progress: 0.75,
        have: 3,
        want: 4,
        lacking: ['moonstone-altar'],
      });
      expect(criterion('battleMap.look')).toMatchObject({ need: 'look', tool: 'set_object_art' });
      // Art of its own made for the isometric view, on the object or its kind
      // in the world, paints it (L-956).
      const art = { imageId: 'img_1', link: 'https://x/1', view: 'iso' };
      const own = drawn({
        ground: [floor(60, 40)],
        walls: walls(60, 40),
        objects: [chest, { ...odd, art }],
      });
      expect(check('battleMap.look', w, own)).toEqual({ progress: 1 });
      const kinds = { ...w, objectKinds: { 'moonstone-altar': { art } } };
      expect(check('battleMap.look', kinds, withBox)).toEqual({ progress: 1 });
    });

    test('a material the world’s set does not paint lacks art', () => {
      const w = { ...world(), art: { set: 'no-such-set' } };
      // A set there isn't is drawn as classic, which paints it all.
      const m = drawn({ ground: [floor(60, 40)], walls: walls(60, 40) });
      expect(check('battleMap.look', w, m)).toEqual({ progress: 1 });
      const look = require('../functions/loom-canon/look');
      const mats = require('../functions/loom-canon/materials');
      const real = mats.materialArt;
      mats.materialArt = (kind, id, set) =>
        kind === 'wall' ? { ...real(kind, id, set), from: 'catalog' } : real(kind, id, set);
      try {
        expect(look.unpainted(w, m).materials).toEqual(['wall/stone']);
        expect(check('battleMap.look', w, m).lacking).toEqual(['wall/stone']);
      } finally {
        mats.materialArt = real;
      }
    });

    test('a grid dressed in the set’s isometric art grades as it did (L-956)', () => {
      const w = world();
      const m = drawn({ ground: [floor(60, 40)], walls: walls(60, 40), objects: [chest] });
      const look = require('../functions/loom-canon/look');
      expect(look.unpainted(w, m)).toMatchObject({ total: 3, painted: 3, ignored: [] });
      expect(check('battleMap.look', w, m)).toEqual({ progress: 1 });
    });

    describe('art made for another view is missing on a grid', () => {
      const odd = { id: 'o', kind: 'moonstone-altar', at: [20, 20], size: [3, 3] };
      const link = 'https://x/altar';
      const base = { ground: [floor(60, 40)], walls: walls(60, 40) };
      const kindsOf = (view) => ({
        objectKinds: { 'moonstone-altar': { art: { imageId: 'img_2', link, view } } },
      });

      test.each(['three-quarter', 'top-down', undefined])(
        'an object kind’s art marked %s loses the look until it is isometric',
        (view) => {
          const w = { ...world(), ...kindsOf(view) };
          const m = drawn({ ...base, objects: [chest, odd] });
          expect(check('battleMap.look', w, m)).toMatchObject({
            progress: 0.75,
            lacking: ['moonstone-altar'],
            message: expect.stringContaining('Art made for another view is not drawn on a grid'),
          });
          const fixed = { ...world(), ...kindsOf('iso') };
          expect(check('battleMap.look', fixed, m)).toEqual({ progress: 1 });
        }
      );

      test('an object’s own art follows the same rule', () => {
        const m = (view) =>
          drawn({ ...base, objects: [{ ...odd, art: { imageId: 'img_3', link, view } }] });
        expect(check('battleMap.look', world(), m('three-quarter')).lacking).toEqual([
          'moonstone-altar',
        ]);
        expect(check('battleMap.look', world(), m('iso'))).toEqual({ progress: 1 });
      });

      test('a kind the set paints is drawn from the set whatever art the world gave it', () => {
        const w = {
          ...world(),
          objectKinds: { chest: { art: { imageId: 'img_4', link, view: 'three-quarter' } } },
        };
        const m = drawn({ ...base, objects: [chest] });
        expect(check('battleMap.look', w, m)).toEqual({ progress: 1 });
      });

      test('a world’s own ground not made for a grid is drawn as its like, a set’s ground', () => {
        const own = (view) => ({
          ...world(),
          materials: [{ id: 'moss', like: 'stone', art: { link: 'https://x/m', view } }],
        });
        const m = drawn({ ground: [{ ...floor(60, 40), material: 'moss' }], walls: walls(60, 40) });
        const look = require('../functions/loom-canon/look');
        // Made for a grid (an isometric or floor picture): drawn, and nothing is ignored.
        for (const view of ['iso', 'floor']) {
          expect(look.unpainted(own(view), m)).toMatchObject({ painted: 2, ignored: [] });
        }
        // Made for another view: not drawn on a grid, which lays its like's ground instead;
        // it is painted, but its art is named as ignored.
        expect(look.unpainted(own('top-down'), m)).toMatchObject({
          painted: 2,
          ignored: ['ground/moss'],
        });
        expect(check('battleMap.look', own('top-down'), m)).toEqual({ progress: 1 });
      });
    });

    test('a map with a floor painting is looked at for what stands, not its floors', () => {
      const w = world();
      const odd = { id: 'o', kind: 'moonstone-altar', at: [20, 20], size: [3, 3] };
      const m = drawn({ objects: [odd] }, { image: MAP.image });
      expect(check('battleMap.look', w, m)).toMatchObject({ lacking: ['moonstone-altar'] });
      const flat = drawn(
        { ground: [{ ...floor(6, 6), material: 'nothing' }] },
        { image: MAP.image }
      );
      expect(check('battleMap.look', w, flat)).toEqual({ progress: 1 });
      // Its walls stand from the data, so they are looked at (L-956).
      const look = require('../functions/loom-canon/look');
      const standing = drawn(
        { ground: [floor(60, 40)], walls: walls(60, 40) },
        { image: MAP.image }
      );
      expect(look.unpainted(w, standing, { floorPainting: true })).toMatchObject({ total: 1 });
      expect(look.unpainted(w, standing)).toMatchObject({ total: 2 });
    });

    test('top-down artwork, marked or not, is its own art, shown as painted (L-961)', () => {
      const w = world();
      const artwork = { ...MAP.image, view: 'top-down' };
      const unmarked = { path: 'art/inn.png', width: 8, height: 8, format: 'png' };
      const odd = { id: 'o', kind: 'moonstone-altar', at: [20, 20], size: [3, 3] };
      for (const image of [artwork, unmarked]) {
        // It earns the bonus, and its look in full: nothing is drawn from the
        // set over it, even what the set has no art for.
        expect(check('battleMap.art', w, drawn({}, { image }))).toEqual({ progress: 1 });
        const m = drawn(
          { ground: [{ ...floor(6, 6), material: 'nothing' }], objects: [odd] },
          { image }
        );
        expect(check('battleMap.look', w, m)).toEqual({ progress: 1 });
        // A place whose own map it is has art on it.
        const placed = without(world(), 'battleMaps', 'bm_inn', { image });
        expect(check('place.mapArt', placed, placed.places.plc_inn, 'place')).toEqual({
          progress: 1,
        });
      }
      // A floor painting earns the bonus too.
      expect(check('battleMap.art', w, { ...MAP, image: MAP.image })).toEqual({ progress: 1 });
    });

    test('art made for another view counts for nothing on a grid', () => {
      const w = world();
      const image = { ...MAP.image, view: 'three-quarter' };
      // Its floors are drawn from the data, so they are looked at; with none, it
      // is not drawn at all.
      const flat = drawn({ ground: [{ ...floor(6, 6), material: 'nothing' }] }, { image });
      expect(check('battleMap.look', w, flat)).toMatchObject({ lacking: ['ground/nothing'] });
      const bare = drawn({}, { image });
      expect(check('battleMap.look', w, bare)).toMatchObject({ progress: 0, need: 'drawn' });
      expect(check('battleMap.art', w, bare)).toMatchObject({
        progress: 0,
        message: expect.stringContaining('another view'),
      });
    });

    test('art is a bonus: a map with its own art scores over the same one without', () => {
      const w = world();
      const data = drawn(
        { ground: [floor(60, 40)], walls: walls(60, 40), objects: [chest], items: [COIN] },
        { features: MAP.features, exits: MAP.exits }
      );
      const base = gradeBattleMap(w, data);
      expect(base.score).toBe(100);
      expect(base.criteria.find((c) => c.id === 'battleMap.art')).toMatchObject({
        bonus: true,
        met: false,
      });
      // Short of the top, the art adds its bonus points.
      const short = { ...data, exits: [] };
      const withArt = { ...short, image: MAP.image };
      // Top-down artwork earns it as well (L-961); art for another view doesn't.
      const topDown = { ...short, image: { ...MAP.image, view: 'top-down' } };
      expect(gradeBattleMap(w, topDown).score).toBe(gradeBattleMap(w, withArt).score);
      const other = { ...short, image: { ...MAP.image, view: 'iso' } };
      expect(gradeBattleMap(w, other).score).toBe(gradeBattleMap(w, short).score);
      expect(gradeBattleMap(w, withArt).score - gradeBattleMap(w, short).score).toBeCloseTo(
        WEIGHTS.battleMap.art - WEIGHTS.battleMap.exits * 0 - 0,
        5
      );
      expect(gradeBattleMap(w, { ...withArt }).score).toBeLessThanOrEqual(100);
      expect(gradeBattleMap(w, { ...data, image: MAP.image }).score).toBe(100);
    });

    test('a 64 x 64 square map with no art reaches the top band on its data alone', () => {
      const w = world();
      const feet = 64 * 5;
      const big = drawn(
        { ground: [floor(feet, feet)], walls: walls(feet, feet), objects: [chest], items: [COIN] },
        { width: 64, height: 64, features: MAP.features, exits: MAP.exits }
      );
      const graded = gradeBattleMap(w, big);
      expect(graded).toMatchObject({ score: 100, band: 'legendary' });
      expect(graded.checklist.map((i) => i.criterion)).toEqual([
        'battleMap.actions',
        'battleMap.art',
      ]);
    });

    test('the work list names what lacks art', () => {
      const w = world();
      const odd = { id: 'o', kind: 'moonstone-altar', at: [20, 20], size: [3, 3] };
      const m = drawn({ ground: [floor(60, 40)], walls: walls(60, 40), objects: [odd] });
      const graded = gradeBattleMap(w, m);
      expect(graded.checklist).toContainEqual(
        expect.objectContaining({ criterion: 'battleMap.look', lacking: ['moonstone-altar'] })
      );
      expect(graded.criteria.find((c) => c.id === 'battleMap.look').lacking).toEqual([
        'moonstone-altar',
      ]);
    });
  });

  test('a realm and a region: a description, lore and people for their size', () => {
    const w = world();
    expect(check('realm.description', w, w.factions.fac_1, 'realm')).toEqual({ progress: 1 });
    expect(check('realm.lore', w, w.factions.fac_1, 'realm')).toEqual({ progress: 1 });
    expect(check('realm.people', w, w.factions.fac_1, 'realm')).toEqual({ progress: 1 });
    // The region's people are those living in its settlements.
    expect(check('realm.people', w, w.regions.reg_1, 'region')).toEqual({ progress: 1 });
    expect(check('realm.description', w, w.regions.reg_1, 'region')).toEqual({
      progress: 1,
      tool: 'update_region',
    });
    // A realm of 25 settlements or more wants two of each.
    const many = Object.fromEntries(
      Array.from({ length: QUALITY.realmPer }, (_, i) => [
        `s${i}`,
        { id: `s${i}`, name: `S${i}`, factionIds: ['fac_1'], geo: { kind: 'settlement' } },
      ])
    );
    const big = world({ locations: { ...world().locations, ...many } });
    expect(check('realm.lore', big, big.factions.fac_1, 'realm')).toEqual({ progress: 1 });
    const fewLore = { ...big, lore: { l_realm: big.lore.l_realm } };
    expect(check('realm.lore', fewLore, big.factions.fac_1, 'realm')).toMatchObject({
      progress: 0.5,
      have: 1,
      want: 2,
    });
  });

  test('the world: a game system, set and passing its checks (L-801)', () => {
    const { BUILT_IN } = require('../functions/loom-canon/systems');
    const fantasy = BUILT_IN['d20-fantasy'];
    const w = world();
    // None named: it plays by the built-in, but hasn't chosen.
    const unset = { ...w, systemId: null, system: fantasy };
    expect(check('world.system', unset, unset)).toMatchObject({
      progress: 0,
      message: expect.stringMatching(/no game system/),
    });
    const set = { ...w, systemId: 'pirate-d20', system: { ...fantasy, id: 'pirate-d20' } };
    expect(check('world.system', set, set)).toEqual({ progress: 1 });
    const missing = { ...w, systemId: 'gone', system: null };
    expect(check('world.system', missing, missing)).toMatchObject({
      progress: 0,
      message: 'It names the game system "gone", which doesn\'t exist.',
    });
    const broken = { ...set, system: { ...set.system, checks: { formula: 'd20', ladder: [] } } };
    expect(check('world.system', broken, broken)).toMatchObject({
      progress: 0,
      message: expect.stringMatching(/^Its game system fails its checks: checks\.ladder/),
    });
    expect(criterion('world.system')).toMatchObject({ weight: 15, tool: 'update_world' });
  });

  test('the world: map art, world-wide lore, its hook and tagline, and a cover', () => {
    const w = world();
    expect(check('world.mapArt', w, w)).toEqual({ progress: 1 });
    expect(check('world.cover', w, w)).toEqual({ progress: 1 });
    expect(check('world.cover', { ...w, cover: null }, w)).toMatchObject({
      progress: 0,
      message: 'The world has no cover image for the Loom’s world list.',
    });
    // Map art from the library (L-704) counts as an older path does.
    const libraryMap = { ...w, map: { image: { imageId: 'img_00000000000000a0', link: 'x' } } };
    expect(check('world.mapArt', libraryMap, libraryMap)).toEqual({ progress: 1 });
    expect(check('world.lore', w, w)).toEqual({ progress: 1 });
    expect(check('world.hook', w, w)).toEqual({ progress: 1 });
    const bare = world({ map: null, tagline: '', lore: {} });
    expect(check('world.mapArt', bare, bare).progress).toBe(0);
    expect(check('world.lore', bare, bare)).toMatchObject({ progress: 0, want: 3 });
    expect(check('world.hook', bare, bare)).toMatchObject({
      progress: 0.5,
      message: 'It has no tagline.',
    });
  });
});

// Items (L-773; planning/inventory.md §4.8): each criterion met and missed.
describe('items', () => {
  const itemIds = [
    'place.items',
    'character.carries',
    'battleMap.items',
    'world.items',
    'world.itemArt',
  ];
  const chest = (container) => ({
    id: 'chest',
    kind: 'chest',
    at: [20, 20],
    size: [3, 2],
    container,
  });

  test('to find at a place: on its own map, lying there or in a container', () => {
    const w = world();
    const ruin = w.locations.ruin;
    expect(check('place.items', w, ruin, 'poi')).toEqual({ progress: 1 });
    expect(check('place.items', w, w.places.plc_inn, 'place')).toEqual({ progress: 1 });
    const on = (map) => ({ ...w, battleMaps: { ...w.battleMaps, bm_ruin: map } });
    const empty = withItems(w.battleMaps.bm_ruin, []);
    expect(check('place.items', on(empty), ruin, 'poi')).toMatchObject({
      progress: 0,
      message: expect.stringContaining('nothing to find here'),
    });
    // In a container it counts; words alone in one don't.
    const holding = (container) => ({
      ...empty,
      geometry: { ...empty.geometry, objects: [chest(container)] },
    });
    const filled = on(holding({ items: [{ id: 'c1', itemId: 'coin' }] }));
    expect(check('place.items', filled, ruin, 'poi')).toEqual({ progress: 1 });
    expect(check('place.items', on(holding({ contents: 'straw' })), ruin, 'poi').progress).toBe(0);
    // A generic map is shared, so what is on it isn't the place's.
    const generic = on({ ...w.battleMaps.bm_ruin, generic: { type: 'cave' } });
    expect(check('place.items', generic, ruin, 'poi').progress).toBe(0);
    // And with no map of its own there is nowhere for anything to be.
    const mapless = { ...ruin, battleMap: null };
    expect(check('place.items', w, mapless, 'poi').message).toMatch(/no battle map of its own/);
  });

  test('on a battle map: lying on it or in its containers', () => {
    const w = world();
    expect(check('battleMap.items', w, MAP)).toEqual({ progress: 1 });
    const empty = withItems(MAP, []);
    expect(check('battleMap.items', w, empty)).toMatchObject({ progress: 0 });
    const filled = {
      ...empty.geometry,
      objects: [chest({ items: [{ id: 'c1', itemId: 'coin' }] })],
    };
    expect(check('battleMap.items', w, { ...empty, geometry: filled })).toEqual({ progress: 1 });
  });

  test('carried by someone: their own, or their stat block’s; [] is nothing', () => {
    const w = world({
      statBlocks: {
        guard: { id: 'guard', name: 'Guard', carries: [{ id: 'c1', itemId: 'coin' }] },
      },
    });
    const { carries, ...mara } = w.characters.chr_mara;
    expect(check('character.carries', w, { ...mara, carries })).toEqual({ progress: 1 });
    expect(check('character.carries', w, mara)).toMatchObject({ progress: 0 });
    expect(check('character.carries', w, { ...mara, statBlock: 'guard' })).toEqual({ progress: 1 });
    expect(
      check('character.carries', w, { ...mara, statBlock: 'guard', carries: [] })
    ).toMatchObject({ progress: 0 });
  });

  test('a world’s catalog: some items, weapons that fit, and starting gear, a third each', () => {
    const w = world();
    expect(check('world.items', w, w)).toEqual({ progress: 1 });
    expect(check('world.items', { ...w, items: {} }, w)).toMatchObject({ progress: 0 });
    const retired = { coin: { ...w.items.coin, retired: true } };
    expect(check('world.items', { ...w, items: retired }, w)).toMatchObject({ progress: 0 });
    const gearless = { ...w, rules: { startingLocationId: 'port' } };
    expect(check('world.items', gearless, gearless)).toMatchObject({
      progress: 2 / 3,
      tool: 'update_world',
    });
    // A blade that rolls what the system hasn't.
    const blade = {
      id: 'blade',
      name: 'Odd Blade',
      kind: 'weapon',
      slot: 'main-hand',
      weapon: { damage: '1d6 + NERVE' },
    };
    const misfit = { ...w, items: { ...w.items, blade } };
    expect(check('world.items', misfit, misfit)).toMatchObject({
      progress: 2 / 3,
      lacking: ['Odd Blade'],
    });
  });

  test('their pictures: the share that have one, and nothing asked of an empty catalog', () => {
    const w = world();
    expect(check('world.itemArt', w, w)).toEqual({ progress: 1 });
    const half = { ...w, items: { ...w.items, key: { id: 'key', name: 'Key', kind: 'key' } } };
    expect(check('world.itemArt', half, half)).toMatchObject({
      progress: 0.5,
      lacking: ['Key'],
    });
    expect(criterion('world.itemArt').applies({ ...w, items: {} })).toBe(false);
  });

  test('a world whose system leaves the items module off is asked none of it', () => {
    const w = world();
    const off = { ...w, system: { ...w.system, modules: { ...w.system.modules, items: false } } };
    for (const id of itemIds) expect(criterion(id).applies(off)).toBe(false);
    for (const id of itemIds) expect(criterion(id).applies(w)).toBe(true);
    // Nor is it marked down for having none.
    const bare = { ...off, items: {}, rules: { startingLocationId: 'port' } };
    expect(gradeWorld(bare).ownScore).toBe(100);
  });
});

describe('scores and rollups', () => {
  test('an entity’s own score is its met weight over its total weight', () => {
    const w = world();
    const port = without(w, 'locations', 'port', {
      town: { ground: w.locations.port.town.ground },
    });
    const graded = gradeLocation(port, port.locations.port, { layers });
    // Its region is a bonus (L-718): over the rest, not part of the total. The
    // fixture's port sits in a painted region, so it earns it.
    // This world has no money, so it isn't asked for traders (L-781).
    const { region: bonus, traders, ...rest } = WEIGHTS.settlement;
    expect(traders).toBe(10);
    const total = Object.values(rest).reduce((a, b) => a + b, 0);
    expect(graded.ownScore).toBe(
      Math.round(((total - WEIGHTS.settlement.townArt) / total) * 1000) / 10 + bonus
    );
    expect(graded.checklist).toEqual([
      expect.objectContaining({
        need: 'townArt',
        for: 'score',
        criterion: 'settlement.townArt',
        weight: WEIGHTS.settlement.townArt,
        gain: WEIGHTS.settlement.townArt,
      }),
    ]);
  });

  test('a settlement: 60% its own, 40% its town’s places and its people', () => {
    const w = world();
    const g = gradeLocation(w, w.locations.port, { layers });
    const inside = [
      gradePlace(w, w.places.plc_inn).score,
      gradeCharacter(w, w.characters.chr_mara).score,
      gradeCharacter(w, w.characters.chr_tom).score,
    ];
    const mean = inside.reduce((a, b) => a + b, 0) / inside.length;
    expect(g.score).toBeCloseTo(0.6 * g.ownScore + 0.4 * mean, 1);
  });

  test('a place: 70% its own, 30% its battle map and the people there', () => {
    const w = world();
    const thin = without(w, 'characters', 'chr_tom', { description: words(5) });
    const g = gradePlace(thin, thin.places.plc_inn);
    const inside = [
      gradeBattleMap(thin, MAP).score,
      gradeCharacter(thin, thin.characters.chr_mara).score,
      gradeCharacter(thin, thin.characters.chr_tom).score,
    ];
    const mean = inside.reduce((a, b) => a + b, 0) / inside.length;
    expect(g.score).toBeCloseTo(0.7 * g.ownScore + 0.3 * mean, 1);
    // A point of interest the same way: with nobody there, only its map.
    const ruin = gradeLocation(w, w.locations.ruin);
    expect(ruin.score).toBeCloseTo(0.7 * ruin.ownScore + 0.3 * 100, 1);
  });

  test('a realm: 70% its own, 30% its regions; a region scores only itself', () => {
    const w = world();
    const region = gradeEntity(w, 'region', w.regions.reg_1);
    const realm = gradeEntity(w, 'faction', w.factions.fac_1);
    expect(region.score).toBe(region.ownScore);
    expect(realm.score).toBeCloseTo(0.7 * realm.ownScore + 0.3 * region.score, 1);
    const weak = without(w, 'regions', 'reg_1', { description: '' });
    expect(gradeEntity(weak, 'faction', weak.factions.fac_1).score).toBeLessThan(realm.score);
  });

  test('a place below Playable scores 0 wherever it is averaged', () => {
    const w = world();
    const closed = without(w, 'places', 'plc_inn', { sources: { description: 'import' } });
    expect(gradePlace(closed, closed.places.plc_inn)).toMatchObject({
      grade: 'stub',
      band: 'stub',
      score: 0,
    });
    // The port's town now averages a 0 for its inn.
    expect(gradeLocation(closed, closed.locations.port, { layers }).score).toBeLessThan(
      gradeLocation(w, w.locations.port, { layers }).score
    );
  });

  test('bands: Playable under 40, Rich from 40, Vivid from 70, Legendary from 90', () => {
    expect(bandOf(0)).toBe('playable');
    expect(bandOf(39.9)).toBe('playable');
    expect(bandOf(40)).toBe('rich');
    expect(bandOf(69.9)).toBe('rich');
    expect(bandOf(70)).toBe('vivid');
    expect(bandOf(89.9)).toBe('vivid');
    expect(bandOf(90)).toBe('legendary');
    expect(bandOf(100)).toBe('legendary');
  });
});

describe('the world’s score', () => {
  test('places weigh by nearness to play: 3, then 1 within two steps, then 0.25', () => {
    const chain = {};
    // start (open) – a (frontier) – b – c – d
    const ids = ['start', 'a', 'b', 'c', 'd'];
    ids.forEach((id, i) => {
      chain[id] = {
        id,
        name: id,
        connections: [ids[i - 1], ids[i + 1]].filter(Boolean),
        geo: { kind: 'poi' },
      };
    });
    const w = { status: 'published', rules: { startingLocationId: 'start' }, locations: chain };
    const grades = new Map(ids.map((id) => [id, { grade: id === 'start' ? 'playable' : 'stub' }]));
    expect(Object.fromEntries(placeWeights(w, grades))).toEqual({
      start: 3,
      a: 3,
      b: 1,
      c: 1,
      d: 0.25,
    });
  });

  test('80% its places, weighted, and 20% its own criteria', () => {
    const w = world();
    const summary = gradeWorld(w);
    const weights = placeWeights(
      w,
      new Map(Object.values(w.locations).map((l) => [l.id, gradeLocation(w, l)]))
    );
    let sum = 0;
    let weighed = 0;
    for (const l of Object.values(w.locations)) {
      sum += weights.get(l.id) * gradeLocation(w, l).score;
      weighed += weights.get(l.id);
    }
    // Its places, with the land painted on its top map (L-718): 80% its
    // places' average and 20% the map's own score, which is full here.
    const placesScore = 0.8 * (sum / weighed) + 0.2 * 100;
    expect(summary.placesScore).toBeCloseTo(placesScore, 1);
    expect(summary.ownScore).toBe(100);
    expect(summary.score).toBeCloseTo(0.8 * placesScore + 0.2 * 100, 1);
    expect(summary.band).toBe(bandOf(summary.score));
    // Far, imported, is a closed frontier place: it weighs 3 and scores 0.
    expect(weights.get('far')).toBe(3);
  });
});

// ── Calibration: a copy of Nisia's built places (L-691) ───────────────────
// tests/fixtures/nisia-built.json holds what was built in Nisia when rubric
// 4 was tuned: its twelve written-up towns, their places, maps, people and
// lore, as counts (words, walls, features), read over MCP. Every one of its
// settlements, and the places marked rubric2Rich, met rubric 2's Rich bar.

// `sheets`: Nisia's people with their sheets (L-813, rubric 7), as a built
// Nisia has them; without, as it was built before sheets.
function nisia({ sheets = true, types = true } = {}) {
  const many = (n, make) => Array.from({ length: n || 0 }, (_, i) => make(i));
  const w = {
    id: 'nisia',
    status: 'published',
    tagline: NISIA.world.tagline ? 'Explore' : '',
    openingHook: NISIA.world.openingHook ? 'Out your door.' : '',
    map: { hasImage: NISIA.world.mapHasImage },
    rules: { startingLocationId: NISIA.world.startingLocationId },
    locations: {},
    places: {},
    battleMaps: {},
    characters: {},
    lore: {},
    factions: {},
    regions: {},
  };
  for (const s of NISIA.settlements) {
    w.locations[s.id] = {
      id: s.id,
      name: s.name,
      description: words(s.descriptionWords),
      sources: WRITTEN,
      connections: s.connections,
      factionIds: [s.factionId],
      npcIds: s.npcIds,
      geo: {
        kind: 'settlement',
        population: s.population,
        capital: s.capital,
        regionId: s.regionId,
      },
      town: {
        ...(s.hasGround ? { ground: { buildings: [{ points: SQUARE }] } } : {}),
        ...(s.hasTownArt ? { image: { path: 'art' } } : {}),
      },
    };
    w.factions[s.factionId] = { id: s.factionId, name: s.factionId };
    w.regions[s.regionId] = { id: s.regionId, name: s.regionId, factionId: s.factionId };
  }
  for (const p of NISIA.places) {
    w.places[p.id] = {
      id: p.id,
      name: p.name,
      locationId: p.locationId,
      description: words(p.descriptionWords),
      sources: WRITTEN,
      npcIds: p.npcIds,
      connections: [],
      ...(p.mapId ? { battleMap: { mapId: p.mapId } } : {}),
    };
  }
  for (const [id, m] of Object.entries(NISIA.battleMaps)) {
    w.battleMaps[id] = {
      id,
      width: m.width,
      height: m.height,
      image: m.hasImage ? { path: 'art', width: m.width, height: m.height } : null,
      // Its walls, doors or obstacles, in its geometry (L-928).
      ...(m.walls || m.doors || m.obstacles
        ? { geometry: { walls: [{ id: 'w', material: 'stone', points: 'M0 0 L5 0' }] } }
        : {}),
      features: many(m.features, (i) => ({ id: `f${i}` })),
      exits: many(m.exits, (i) => ({ id: `e${i}` })),
      entries: many(m.entries, (i) => ({ id: `n${i}` })),
      generic: m.generic ? { kind: 'generic' } : null,
    };
  }
  for (const c of NISIA.characters) {
    w.characters[c.id] = {
      ...c,
      description: words(c.descriptionWords),
      ...(sheets ? { sheet: SHEET } : {}),
    };
  }
  // Its people typed as a town's are (L-751): a guard, a merchant, the rest
  // commoners; a city wants priests and crafters too.
  if (types) {
    const order = ['guard', 'merchant', 'commoner'];
    for (const s of NISIA.settlements) {
      (s.npcIds || []).forEach((id, i) => {
        if (w.characters[id]) w.characters[id].types = [order[i % order.length]];
      });
    }
    for (const c of Object.values(w.characters)) if (!c.types) c.types = ['commoner'];
  }
  for (const l of NISIA.lore) {
    w.lore[l.id] = { id: l.id, title: l.id, text: words(l.words), entityRefs: l.entityRefs };
  }
  return w;
}

describe('calibrated on Nisia', () => {
  const w = nisia();

  test('the gate is unchanged: every place open under rubric 3 is open still', () => {
    for (const location of Object.values(w.locations)) {
      expect(isPlayable(w, location, { layers })).toBe(true);
    }
    for (const place of Object.values(w.places)) {
      expect(isPlaceOpen(w, place, { layers })).toBe(true);
    }
  });

  test('settlements that met rubric 2’s Rich bar score Rich (40–69)', () => {
    const scores = NISIA.settlements
      .filter((s) => s.rubric2Rich)
      .map((s) => [s.name, gradeLocation(w, w.locations[s.id], { layers })]);
    expect(scores).toHaveLength(12);
    for (const [name, graded] of scores) {
      expect({ name, band: graded.band }).toEqual({ name, band: 'rich' });
    }
  });

  test('its people’s sheets count: without them, every town scores lower (rubric 7)', () => {
    const bare = nisia({ sheets: false });
    for (const s of NISIA.settlements.filter((x) => x.rubric2Rich)) {
      const withSheets = gradeLocation(w, w.locations[s.id], { layers }).score;
      const without = gradeLocation(bare, bare.locations[s.id], { layers }).score;
      expect([s.name, without < withSheets]).toEqual([s.name, true]);
    }
  });

  test('its people’s types count: untyped, every town scores lower (rubric 19)', () => {
    const bare = nisia({ types: false });
    for (const s of NISIA.settlements.filter((x) => x.rubric2Rich)) {
      const typed = gradeLocation(w, w.locations[s.id], { layers }).score;
      const without = gradeLocation(bare, bare.locations[s.id], { layers }).score;
      expect([s.name, without < typed]).toEqual([s.name, true]);
    }
  });

  test('items move a score only by their own criteria (rubric 20)', () => {
    // The same world with a system that leaves the module off is graded as before.
    const system = require('../functions/loom-canon/systems').BUILT_IN['d20-fantasy'];
    const before = { ...w, system: { ...system, modules: { ...system.modules, items: false } } };
    const NEW = /^(place|battleMap|world)\.items$|^character\.carries$|^world\.itemArt$/;
    const kinds = [
      ...NISIA.settlements.map((s) => ['location', 'locations', s.id]),
      ...NISIA.places.map((p) => ['place', 'places', p.id]),
      ...NISIA.characters.map((c) => ['character', 'characters', c.id]),
      ...Object.keys(NISIA.battleMaps).map((id) => ['battleMap', 'battleMaps', id]),
    ];
    for (const [kind, collection, id] of kinds) {
      const now = gradeEntity(w, kind, w[collection][id], { layers });
      const then = gradeEntity(before, kind, before[collection][id], { layers });
      expect(now.criteria.filter((c) => !NEW.test(c.id))).toEqual(then.criteria);
      expect(now.score).toBeLessThanOrEqual(then.score);
    }
  });

  test('traders move a score only by their own criteria (rubric 21)', () => {
    // With money it is asked for traders. With none written yet, each town loses
    // 3 to 6 points, and the one nearest the bar falls below it until it has some.
    const paid = {
      ...w,
      items: { copper: { id: 'copper', name: 'Copper', kind: 'coin', value: 1 } },
      currency: { denominations: [{ itemId: 'copper', name: 'copper', plural: 'coppers' }] },
    };
    const below = [];
    for (const s of NISIA.settlements.filter((x) => x.rubric2Rich)) {
      const then = gradeLocation(w, w.locations[s.id], { layers });
      const now = gradeLocation(paid, paid.locations[s.id], { layers });
      expect(now.criteria.filter((c) => c.id !== 'settlement.traders')).toEqual(then.criteria);
      expect(then.score - now.score).toBeGreaterThan(0);
      expect(then.score - now.score).toBeLessThan(6);
      if (now.band !== then.band) below.push(s.name);
    }
    expect(below).toEqual(['Sudbuse']);
  });

  test('places that met it score Rich too, and what Vivid needs shows', () => {
    const rich = NISIA.places.filter((p) => p.rubric2Rich);
    expect(rich.length).toBeGreaterThan(0);
    for (const p of rich) {
      const graded = gradePlace(w, w.places[p.id], { layers });
      expect({ name: p.name, band: graded.band }).toEqual({ name: p.name, band: 'rich' });
      // Lore about it is what each lacks most.
      expect(graded.checklist[0]).toMatchObject({ criterion: 'place.lore' });
    }
  });

  test('places that didn’t meet it score lower', () => {
    const below = NISIA.places
      .filter((p) => !p.rubric2Rich)
      .map((p) => gradePlace(w, w.places[p.id], { layers }).score);
    const above = NISIA.places
      .filter((p) => p.rubric2Rich)
      .map((p) => gradePlace(w, w.places[p.id], { layers }).score);
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(below)).toBeLessThan(mean(above) - 20);
  });
});

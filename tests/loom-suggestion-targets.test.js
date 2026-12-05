'use strict';

/**
 * Suggestions on the map (planning/click-actions.md §3.1 CK5, §4.6; L-744 /
 * #943): NARRATE's suggested actions carry, beside their target, what hovering
 * them lights on the map (`light`), only for a target present and in sight;
 * and a world can turn it off (`play.suggestionTargets`). The pipeline's NARRATE
 * stage, with Gemini stubbed; no emulator.
 *
 *   - On a battle map: a person, a door and an object in sight are lit; a person
 *     behind a wall, and an object there, are not;
 *   - in a town: its places, and the people at the place the player is in (lit
 *     as that place); not people at other places or in other towns;
 *   - on the world map: where the player is and the places it leads to;
 *   - a world with the switch off sends no `light` on any suggestion, its
 *     targets still kept for acting;
 *   - what's lit never comes from the model: a `light` it writes is ignored.
 *
 * Run: cd tests && npx jest loom-suggestion-targets --verbose
 */

const mockCallGemini = jest.fn();
jest.mock('../functions/gemini', () => ({
  callGemini: (...args) => mockCallGemini(...args),
}));
jest.mock('../functions/loom-turn/retrieval', () => ({
  retrieveContextForEntities: async () => [],
}));

const { narrateResolution, sanitizeSuggestions } = require('../functions/loom-turn/narrate');
const { knownTo } = require('../functions/loom-turn/seen');
const playSettings = require('../functions/loom-canon/play-settings');
const { VAULT } = require('./helpers/vault');

beforeEach(() => mockCallGemini.mockReset());

const suggesting = (list) =>
  mockCallGemini.mockResolvedValue({
    narration: 'It is quiet.',
    inventedEntities: [],
    suggestedActions: list,
  });

const narrate = (world, save, known) =>
  narrateResolution({
    actionText: 'look around',
    proposedAction: { verb: 'look', targets: [], params: {} },
    resolution: { outcome: 'success', mutations: [], constraints: [] },
    canonWorld: world,
    save,
    worldState: {},
    known,
  }).then((told) => told.suggestedActions);

// ── A battle map ──────────────────────────────────────────────────────

// The vault (./helpers/vault.js): the gate in the wall at x = 30 ft, locked;
// west of it the chest, crate, shelf and lever; east, the strongbox. A guard
// stands west, in sight; a ghost east, behind the wall.
function vaultWorld(extra = {}) {
  return {
    id: 'w-vault',
    name: 'The Vault',
    locations: {
      loc_v: {
        id: 'loc_v',
        name: 'The vault',
        battleMap: { mapId: 'bm_vault' },
        connections: [],
        npcIds: [],
        factionIds: [],
      },
    },
    places: {},
    factions: {},
    lore: {},
    rules: {},
    battleMaps: { bm_vault: VAULT() },
    characters: {
      chr_guard: { id: 'chr_guard', name: 'the guard', locationId: 'loc_v', cell: { x: 3, y: 3 } },
      chr_ghost: { id: 'chr_ghost', name: 'a ghost', locationId: 'loc_v', cell: { x: 9, y: 4 } },
    },
    ...extra,
  };
}
const standing = () => ({
  location: 'loc_v',
  placeId: null,
  mapId: 'bm_vault',
  cell: { x: 3, y: 0 },
  doors: {},
  character: { name: 'Tam', speed: 20 },
  turn: { n: 1, ap: 20, kept: 0, plan: null },
  recentSummary: '',
});

describe('on a battle map', () => {
  const asked = [
    { text: 'talk to the guard', verb: 'talk', target: 'chr_guard' },
    { text: 'ask the ghost', verb: 'talk', target: 'chr_ghost' },
    { text: 'open the chest', verb: 'open', target: 'object:chest' },
    { text: 'try the gate', verb: 'use', target: 'door:gate' },
  ];

  test('a person, an object and a door in sight are lit; a person behind the wall is not', async () => {
    const world = vaultWorld();
    const save = standing();
    suggesting(asked);
    const got = await narrate(world, save, knownTo(world, save, null));
    expect(got).toEqual([
      { text: 'talk to the guard', verb: 'talk', target: 'chr_guard', light: 'chr_guard' },
      // The ghost is a name in the world, so its target stays; nothing is lit.
      { text: 'ask the ghost', verb: 'talk', target: 'chr_ghost' },
      { text: 'open the chest', verb: 'open', target: 'object:chest', light: 'object:chest' },
      { text: 'try the gate', verb: 'use', target: 'door:gate', light: 'door:gate' },
    ]);
  });

  test('an object behind the wall, not seen, is dropped with its target', async () => {
    const world = vaultWorld();
    const save = standing();
    suggesting([{ text: 'search the strongbox', verb: 'search', target: 'object:strongbox' }]);
    const got = await narrate(world, save, knownTo(world, save, null));
    expect(got).toEqual([{ text: 'search the strongbox', verb: 'search' }]);
  });

  test('something seen before but out of sight now is not lit', async () => {
    const world = vaultWorld();
    const save = standing();
    // As if every square had been seen once: the strongbox is known, not in sight.
    const everything = {};
    for (let x = 0; x < 12; x++) for (let y = 0; y < 8; y++) everything[x + ',' + y] = true;
    suggesting([{ text: 'search the strongbox', verb: 'search', target: 'object:strongbox' }]);
    const got = await narrate(world, save, everything);
    expect(got).toEqual([
      { text: 'search the strongbox', verb: 'search', target: 'object:strongbox' },
    ]);
  });

  test('a world that turns it off sends no light, and keeps the targets', async () => {
    const world = vaultWorld({ play: { suggestionTargets: false } });
    const save = standing();
    suggesting(asked);
    const got = await narrate(world, save, knownTo(world, save, null));
    expect(got.map((s) => s.target)).toEqual([
      'chr_guard',
      'chr_ghost',
      'object:chest',
      'door:gate',
    ]);
    expect(got.some((s) => 'light' in s)).toBe(false);
  });

  test('a light the model writes itself is ignored', async () => {
    const world = vaultWorld();
    const save = standing();
    suggesting([
      { text: 'ask the ghost', verb: 'talk', target: 'chr_ghost', light: 'chr_ghost' },
      { text: 'wander', light: 'chr_guard' },
    ]);
    const got = await narrate(world, save, knownTo(world, save, null));
    expect(got).toEqual([
      { text: 'ask the ghost', verb: 'talk', target: 'chr_ghost' },
      { text: 'wander' },
    ]);
  });
});

// ── A town ────────────────────────────────────────────────────────────

function townWorld(extra = {}) {
  const place = (id, name, more = {}) => ({
    id,
    name,
    locationId: 'loc_t',
    description: 'A place.',
    npcIds: [],
    connections: [],
    ...more,
  });
  return {
    id: 'w-town',
    name: 'The Town',
    locations: {
      loc_t: { id: 'loc_t', name: 'Tarn', connections: ['loc_n'], npcIds: [], factionIds: [] },
      loc_n: { id: 'loc_n', name: 'Nook', connections: ['loc_t'], npcIds: [], factionIds: [] },
      loc_z: { id: 'loc_z', name: 'Zed', connections: [], npcIds: [], factionIds: [] },
    },
    places: {
      pl_inn: place('pl_inn', 'The inn', { entrance: true, connections: ['pl_market'] }),
      pl_market: place('pl_market', 'The market', { connections: ['pl_inn'] }),
    },
    factions: {},
    lore: {},
    rules: {},
    characters: {
      chr_keeper: {
        id: 'chr_keeper',
        name: 'the keeper',
        locationId: 'loc_t',
        placeId: 'pl_inn',
      },
      chr_hawker: {
        id: 'chr_hawker',
        name: 'the hawker',
        locationId: 'loc_t',
        placeId: 'pl_market',
      },
      chr_walker: { id: 'chr_walker', name: 'a walker', locationId: 'loc_t' },
      chr_far: { id: 'chr_far', name: 'a stranger', locationId: 'loc_n' },
    },
    ...extra,
  };
}
const inTown = () => ({
  location: 'loc_t',
  placeId: 'pl_inn',
  character: { name: 'Tam', speed: 20 },
  turn: { n: 1, ap: 20, kept: 0, plan: null },
  recentSummary: '',
});

describe('in a town', () => {
  test('its places and the people at this place are lit, as the place they are at', async () => {
    suggesting([
      { text: 'talk to the keeper', verb: 'talk', target: 'chr_keeper' },
      { text: 'go to the market', verb: 'move', target: 'pl_market' },
      { text: 'greet the walker', verb: 'talk', target: 'chr_walker' },
      { text: 'ask the hawker', verb: 'talk', target: 'chr_hawker' },
    ]);
    const got = await narrate(townWorld(), inTown(), null);
    expect(got).toEqual([
      // The keeper is at the inn, where the player is: the inn is lit.
      { text: 'talk to the keeper', verb: 'talk', target: 'chr_keeper', light: 'pl_inn' },
      { text: 'go to the market', verb: 'move', target: 'pl_market', light: 'pl_market' },
      // A resident with no place of their own is about town, here too.
      { text: 'greet the walker', verb: 'talk', target: 'chr_walker', light: 'pl_inn' },
      // The hawker is at another place: not in sight.
      { text: 'ask the hawker', verb: 'talk', target: 'chr_hawker' },
    ]);
  });

  test('a person in another town is not lit', async () => {
    suggesting([{ text: 'find the stranger', verb: 'move', target: 'chr_far' }]);
    const got = await narrate(townWorld(), inTown(), null);
    expect(got).toEqual([{ text: 'find the stranger', verb: 'move', target: 'chr_far' }]);
  });

  test('the world map: here and the places it leads to; no further', async () => {
    suggesting([
      { text: 'go to Nook', verb: 'travel', target: 'loc_n' },
      { text: 'stay in Tarn', verb: 'look', target: 'loc_t' },
      { text: 'go to Zed', verb: 'travel', target: 'loc_z' },
    ]);
    const got = await narrate(townWorld(), inTown(), null);
    expect(got).toEqual([
      { text: 'go to Nook', verb: 'travel', target: 'loc_n', light: 'loc_n' },
      { text: 'stay in Tarn', verb: 'look', target: 'loc_t', light: 'loc_t' },
      { text: 'go to Zed', verb: 'travel', target: 'loc_z' },
    ]);
  });

  test('a world that turns it off sends no light', async () => {
    suggesting([
      { text: 'talk to the keeper', verb: 'talk', target: 'chr_keeper' },
      { text: 'go to the market', verb: 'move', target: 'pl_market' },
    ]);
    const got = await narrate(townWorld({ play: { suggestionTargets: false } }), inTown(), null);
    expect(got).toEqual([
      { text: 'talk to the keeper', verb: 'talk', target: 'chr_keeper' },
      { text: 'go to the market', verb: 'move', target: 'pl_market' },
    ]);
  });
});

// ── The switch ────────────────────────────────────────────────────────

describe('the world’s switch', () => {
  test('is on unless the world says false', () => {
    expect(playSettings.suggestionTargetsOn(null)).toBe(true);
    expect(playSettings.suggestionTargetsOn({})).toBe(true);
    expect(playSettings.suggestionTargetsOn({ play: {} })).toBe(true);
    expect(playSettings.suggestionTargetsOn({ play: { suggestionTargets: true } })).toBe(true);
    expect(playSettings.suggestionTargetsOn({ play: { suggestionTargets: false } })).toBe(false);
  });

  test('only what differs from the default is kept', () => {
    const del = Symbol('delete');
    const on = {};
    const off = { play: { suggestionTargets: false } };
    expect(playSettings.playChanges(on, { suggestionTargets: false }, del)).toEqual({
      'play.suggestionTargets': false,
    });
    expect(playSettings.playChanges(on, { suggestionTargets: true }, del)).toEqual({});
    expect(playSettings.playChanges(off, { suggestionTargets: true }, del)).toEqual({
      'play.suggestionTargets': del,
    });
    expect(playSettings.playChanges(off, { suggestionTargets: false }, del)).toEqual({});
    expect(playSettings.playChanges(on, {}, del)).toEqual({});
    expect(playSettings.playOf(on)).toEqual({});
    expect(playSettings.playOf(off)).toEqual({ suggestionTargets: false });
  });

  test('sanitizeSuggestions lights nothing without a map of lights', () => {
    const known = [{ id: 'chr_guard' }];
    const list = [{ text: 'talk', verb: 'talk', target: 'chr_guard' }];
    expect(sanitizeSuggestions(list, known)).toEqual(list);
    expect(sanitizeSuggestions(list, known, new Map([['chr_guard', 'chr_guard']]))).toEqual([
      { ...list[0], light: 'chr_guard' },
    ]);
  });
});

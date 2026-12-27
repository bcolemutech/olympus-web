'use strict';

/**
 * Items in the world (planning/inventory.md §4.4; L-773 / #1107), pure, under
 * both built-in systems (MD2), on the stocked vault (./helpers/stocked.js):
 *
 *   - an item is sent to the page only once its square has been seen, a hidden
 *     one only once found;
 *   - what a closed container or a standing person carries is never sent, nor
 *     a document's text, nor whose anything is;
 *   - an item taken in one save is still there in another, and canon is never
 *     changed;
 *   - taking some of a stack, taking what was left, leaving things on the
 *     ground, in a container and with someone;
 *   - who carries what: their own list, else their stat block's; [] nothing;
 *   - what the world says against a list, an owner, a unique item in two
 *     places; the shape as stored in the geometry and on a save.
 *
 * Run: cd tests && npx jest loom-placed.test --verbose
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const maps = require('../functions/loom-canon/maps');
const geo = require('../functions/loom-canon/map-geometry');
const hidden = require('../functions/loom-canon/hidden');
const { battleView } = require('../functions/loom-turn/map-view');
const { applyStateMutations, makeSave, validateSave } = require('../functions/loom-models');
const { figures } = require('../functions/loom-modules/combat');
const { placed } = require('../functions/loom-modules/items');
const { STOCKED, ITEMS, STAT_BLOCKS, ODO } = require('./helpers/stocked');

const names = (list) => list.map((entry) => entry.name);
const freeze = (value) => {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
};

describe.each(Object.keys(BUILT_IN))('items in the world under %s', (id) => {
  const system = BUILT_IN[id];
  const world = freeze({
    id: 'w',
    system,
    items: ITEMS,
    battleMaps: { bm_vault: STOCKED() },
    locations: { vault: { id: 'vault', name: 'Vault', battleMap: { mapId: 'bm_vault' } } },
    places: {},
    characters: { chr_odo: ODO({ locationId: 'vault' }) },
    statBlocks: STAT_BLOCKS,
    factions: {},
    regions: {},
    lore: {},
  });
  const save = (fields = {}) => ({
    location: 'vault',
    mapId: 'bm_vault',
    cell: { x: 2, y: 4 }, // beside the chest, the wall between it and the east room
    character: { name: 'Tam', items: [], sheet: sheets.defaultSheet(system) },
    turn: { n: 1, ap: 20, kept: 0, plan: null },
    ...fields,
  });
  const mapOf = (state) => maps.positionOf(world, state).map;
  const sent = (state) => JSON.parse(JSON.stringify(battleView(world, state, null)));
  const chestOf = (view) => view.objects.find((o) => o.id === 'chest');

  test('only what lies on squares seen is sent, as it looks', () => {
    const view = sent(save());
    expect(view.items).toEqual([
      {
        id: 'item-key',
        name: 'Brass Key',
        kind: 'key',
        description: 'Worn smooth.',
        qty: 1,
        weight: 0.1,
        image: { link: 'https://x/key' },
        x: 2,
        y: 6,
        point: { x: 12.5, y: 32.5 },
      },
      expect.objectContaining({ id: 'item-arrows', name: 'Arrow', qty: 20, x: 3, y: 5 }),
    ]);
    // Nothing of the gem behind the wall, or the letter not yet found, nor
    // whose the key is, anywhere in what is sent.
    expect(JSON.stringify(view)).not.toMatch(/gem|letter|mill|owner/i);
    // In the east room, the gem and not the rest.
    expect(names(sent(save({ cell: { x: 9, y: 6 } })).items)).toEqual(['Sea Gem']);
  });

  test('a hidden one is noticed like any hidden thing, by name, and sent once found', () => {
    const state = save();
    const everywhere = {};
    for (let y = 0; y < 8; y++) for (let x = 0; x < 6; x++) everywhere[x + ',' + y] = true;
    // Seen but not noticed: still not sent.
    const missed = hidden.notice(system, mapOf(state), state, {
      dice: () => 1,
      inSight: everywhere,
      world,
    });
    expect(missed.found).toEqual([]);
    applyStateMutations(state, missed.mutations);
    expect(names(sent(state).items)).toEqual(['Brass Key', 'Arrow']);
    const found = hidden.notice(system, mapOf(state), state, {
      dice: (sides) => sides,
      inSight: everywhere,
      search: true,
      world,
    });
    expect(found.lines).toEqual(['You find the Sealed Letter.']);
    applyStateMutations(state, found.mutations);
    const view = sent(state);
    expect(names(view.items)).toEqual(['Brass Key', 'Arrow', 'Sealed Letter']);
    // What it says is read only once it is carried.
    expect(JSON.stringify(view)).not.toMatch(/mill/);
    // Found in this save only.
    expect(names(sent(save()).items)).toEqual(['Brass Key', 'Arrow']);
  });

  test('a container’s items only once it is open; what people carry never', () => {
    for (const state of [undefined, { bm_vault: { chest: 'closed' } }]) {
      const view = sent(save(state ? { objects: state } : {}));
      expect(chestOf(view)).not.toHaveProperty('items');
      expect(JSON.stringify(view)).not.toMatch(/sword|signet|chr_odo.*carries/i);
    }
    const open = sent(save({ objects: { bm_vault: { chest: 'open' } } }));
    expect(chestOf(open).items).toEqual([
      { id: 'c1', name: 'Short Sword', kind: 'weapon', qty: 1, weight: 3 },
    ]);
    // Odo stands in sight, and the guards: seen, without a word of what they have.
    expect(names(open.people)).toContain('Odo');
    expect(JSON.stringify(open)).not.toMatch(/signet|carries|owner/i);
  });

  test('taken in one save, still there in another', () => {
    const [mine, theirs] = [save(), save()];
    const map = mapOf(mine);
    const key = placed.take(world, mine, { map }, 'item-key');
    // Whose it was goes with it, as ./carried.js `add` keeps it.
    expect(key.entry).toEqual({ itemId: 'key', qty: 1, owner: 'chr_odo' });
    applyStateMutations(mine, key.mutations);
    expect(names(sent(mine).items)).toEqual(['Arrow']);
    expect(names(sent(theirs).items)).toEqual(['Brass Key', 'Arrow']);
    expect(placed.take(world, mine, { map }, 'item-key')).toBeNull();

    // From a container and from someone the same way.
    const chest = map.geometry.objects.find((o) => o.id === 'chest');
    const sword = placed.take(world, mine, { map, object: chest }, 'c1');
    expect(sword.entry).toEqual({ itemId: 'sword', qty: 1, owner: 'chr_odo' });
    applyStateMutations(mine, sword.mutations);
    expect(placed.heldIn(map, chest, mine)).toEqual([]);
    expect(placed.heldIn(map, chest, theirs)).toHaveLength(1);
    const odo = world.characters.chr_odo;
    applyStateMutations(mine, placed.take(world, mine, { person: odo }, 'c1').mutations);
    expect(placed.carriedBy(world, mine, odo)).toEqual([]);
    expect(placed.carriedBy(world, theirs, odo)).toHaveLength(1);
    // The key stays gone while the rest changed, and the save is a good one.
    expect(names(sent(mine).items)).toEqual(['Arrow']);
    expect(placed.problemsOf(mine)).toEqual([]);
  });

  test('some of a stack, and more than there are', () => {
    const state = save();
    const map = mapOf(state);
    expect(placed.take(world, state, { map }, 'item-arrows', 21)).toBeNull();
    expect(placed.take(world, state, { map }, 'item-arrows', 0)).toBeNull();
    const five = placed.take(world, state, { map }, 'item-arrows', 5);
    expect(five.entry).toEqual({ itemId: 'arrow', qty: 5 });
    applyStateMutations(state, five.mutations);
    expect(sent(state).items.find((i) => i.name === 'Arrow').qty).toBe(15);
    applyStateMutations(state, placed.take(world, state, { map }, 'item-arrows', 15).mutations);
    expect(names(sent(state).items)).toEqual(['Brass Key']);
  });

  test('left on the ground, in a container and with someone, for this save', () => {
    const state = save();
    const map = mapOf(state);
    const at = [7, 33];
    const leave = (to, thing) =>
      applyStateMutations(state, placed.leave(world, state, to, thing).mutations);
    leave({ map, at }, { itemId: 'arrow', qty: 3 });
    leave({ map, at }, { itemId: 'arrow', qty: 4 }); // joins its like there
    leave({ map, at }, { soft: { name: 'a lamp' }, qty: 1 });
    const mine = sent(state).items.slice(2);
    expect(mine.map((i) => [i.id, i.name, i.qty, i.x, i.y])).toEqual([
      ['left:1', 'Arrow', 7, 1, 6],
      ['left:2', 'a lamp', 1, 1, 6],
    ]);
    applyStateMutations(state, placed.take(world, state, { map }, 'left:1').mutations);
    expect(names(sent(state).items)).toEqual(['Brass Key', 'Arrow', 'a lamp']);

    const crate = map.geometry.objects.find((o) => o.id === 'crate');
    leave({ map, object: crate }, { itemId: 'ring', qty: 1 });
    expect(placed.tells(world, state, map, crate, 'straw')).toBe('straw, and the Signet Ring');
    const odo = world.characters.chr_odo;
    leave({ person: odo }, { itemId: 'key', qty: 1 });
    expect(placed.carriedBy(world, state, odo).map((e) => e.itemId)).toEqual(['ring', 'key']);
    expect(placed.problemsOf(state)).toEqual([]);
    expect(sent(save()).items).toHaveLength(2);
  });

  test('what someone carries: their own list, else their stat block’s; each figure has it', () => {
    const block = { statBlock: 'guard' };
    expect(placed.carriesOf(world, block)).toEqual(STAT_BLOCKS.guard.carries);
    expect(placed.carriesOf(world, { ...block, carries: [] })).toEqual([]);
    expect(placed.carriesOf(world, { carries: [{ itemId: 'ring' }] })).toHaveLength(1);
    expect(placed.carriesOf(world, {})).toEqual([]);
    const map = world.battleMaps.bm_vault;
    const each = map.figures.flatMap((g) => figures.instancesOf(system, g, world));
    expect(each).toHaveLength(2);
    for (const one of each) expect(one.carries).toEqual(STAT_BLOCKS.guard.carries);
  });

  test('a save keeps what it took and left, and nothing misshapen', () => {
    const fields = {
      ownerUid: 'u',
      worldId: 'w',
      name: 'V',
      character: { name: 'Tam' },
      location: 'vault',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const mapItems = { bm_vault: { taken: { 'item-key': 1 } } };
    const carried = { chr_odo: [{ id: 'c1', itemId: 'ring', qty: 1 }] };
    expect(makeSave({ ...fields, mapItems, carried })).toMatchObject({ mapItems, carried });
    expect(makeSave(fields)).not.toHaveProperty('mapItems');
    const errors = (extra) => {
      const result = validateSave({ ...makeSave(fields), ...extra });
      return JSON.stringify(result);
    };
    expect(errors({ mapItems, carried })).not.toMatch(/mapItems|carried/);
    expect(errors({ mapItems: { bm_vault: { taken: { a: 0 } } } })).toMatch(/mapItems must be/);
    expect(errors({ mapItems: { m: { left: [{ id: 'x', itemId: 'k', qty: 1 }] } } })).toMatch(
      /mapItems must be/
    );
    expect(errors({ carried: { chr_odo: [{ id: 'c1', qty: 1 }] } })).toMatch(/carried must be/);
  });
});

describe('what the world says against them', () => {
  const world = {
    system: BUILT_IN['d20-fantasy'],
    items: { ...ITEMS, old: { ...ITEMS.key, id: 'old', retired: true } },
    battleMaps: { bm_vault: STOCKED() },
    characters: { chr_odo: ODO({ locationId: 'vault' }) },
    factions: { fac_1: { id: 'fac_1', name: 'Crown' } },
    statBlocks: STAT_BLOCKS,
  };

  test('ids of the catalog, soft kinds, one of a unique thing, and how many things', () => {
    const wrong = (list) => placed.checkThings(world, list, 'carries').join(' ');
    expect(wrong([{ itemId: 'key' }, { soft: { name: 'a hat' } }])).toBe('');
    expect(wrong([{ itemId: 'nope' }])).toMatch(/no item "nope"/);
    expect(wrong([{ itemId: 'gem', qty: 2 }])).toMatch(/there is one Sea Gem/);
    expect(wrong([{ soft: { name: 'a hat', kind: 'headgear' } }])).toMatch(/kind must be one of/);
    expect(wrong([{}])).toMatch(/one of them/);
    expect(wrong([{ itemId: 'key', soft: { name: 'x' } }])).toMatch(/one of them/);
    expect(wrong([{ itemId: 'key', qty: 1.5 }])).toMatch(/whole number/);
    expect(wrong(Array.from({ length: 31 }, () => ({ itemId: 'key' })))).toMatch(/at most 30/);
  });

  test('an owner is a character, a realm or a group on the map', () => {
    const map = world.battleMaps.bm_vault;
    for (const owner of [undefined, 'chr_odo', 'fac_1', 'fig_guards']) {
      expect(placed.checkOwner(world, map, owner, 'x')).toEqual([]);
    }
    expect(placed.checkOwner(world, map, 'chr_none', 'x')[0]).toMatch(/no character, realm/);
  });

  test('where an item is, and a unique one in two places', () => {
    expect(placed.placesOf(world, 'gem')).toEqual([{ where: 'on The vault', qty: 1 }]);
    expect(placed.placesOf(world, 'sword')).toEqual([{ where: 'in "chest" on The vault', qty: 1 }]);
    expect(placed.placesOf(world, 'arrow')).toEqual([
      { where: 'on The vault', qty: 20 },
      { where: 'carried by the stat block Guard', qty: 5 },
    ]);
    expect(placed.uniqueProblems(world, ['gem', 'arrow'])).toEqual([]);
    const twice = {
      ...world,
      characters: { chr_odo: { ...world.characters.chr_odo, carries: [{ itemId: 'gem' }] } },
    };
    expect(placed.uniqueProblems(twice, ['gem'])[0]).toBe(
      'There is one Sea Gem: it would be on The vault and carried by Odo.'
    );
    const many = {
      ...world,
      battleMaps: {},
      statBlocks: { g: { id: 'g', name: 'G', carries: [{ itemId: 'gem' }] } },
    };
    expect(placed.uniqueProblems(many, ['gem'])[0]).toMatch(/stat block may stand for many/);
  });

  test('the geometry’s own checks, and ids given', () => {
    const size = { width: 60, height: 40 };
    const problems = (geometry) => geo.check(geometry, size).join(' ');
    const at = [10, 10];
    expect(problems({ items: [{ id: 'a', itemId: 'key', at }] })).toBe('');
    expect(problems({ items: [{ id: 'a', itemId: 'key', at }], hidden: ['a'] })).toBe('');
    expect(problems({ items: [{ id: 'a', itemId: 'key' }] })).not.toBe('');
    expect(problems({ items: [{ id: 'a', at }] })).toMatch(/one of them/);
    const chest = (items) => ({
      objects: [{ id: 'o', kind: 'chest', at, size: [3, 2], container: { items } }],
    });
    expect(problems(chest([{ id: 'c1', itemId: 'key' }]))).toBe('');
    expect(problems(chest([{ id: 'c1', itemId: 'key', at }]))).not.toBe('');
    const stored = geo.normalize({
      items: [{ itemId: 'key', at }],
      ...chest([{ itemId: 'key' }, { id: 'c1', itemId: 'ring' }]),
    });
    expect(stored.items[0].id).toBe('item-1');
    const ids = stored.objects[0].container.items.map((e) => e.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids[1]).toBe('c1');
  });
});

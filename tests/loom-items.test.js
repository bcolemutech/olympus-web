'use strict';

/**
 * A world's catalog of items (planning/inventory.md §4.1, §4.2; L-771 /
 * #1105): what an item, a carrying limit, a kind and a character's gear must
 * be, checked against two systems that differ in kind (the d20 and the
 * dice-pool built-ins), one with slots of its own, and one with the module off.
 *
 * Run: cd tests && npx jest loom-items
 */

const items = require('../functions/loom-canon/items');
const { BUILT_IN, validateSystem } = require('../functions/loom-canon/systems');
const settings = require('../functions/loom-modules/items/settings');

const D20 = BUILT_IN['d20-fantasy'];
const POOL = BUILT_IN['pool-scifi'];

const base = { description: '', value: 0, weight: 1, stackable: false };
// The same seven things in each system's own terms.
const GEAR = {
  'd20-fantasy': {
    sword: {
      ...base,
      kind: 'weapon',
      slot: 'main-hand',
      attack: {
        reach: 1,
        attack: '1d20 + mod(STR) + 2',
        damage: '1d8 + mod(STR)',
        type: 'slashing',
      },
    },
    bow: {
      ...base,
      kind: 'weapon',
      slot: 'main-hand',
      hands: 2,
      ammo: 'arrow',
      attack: {
        range: { normal: 16, long: 64 },
        attack: '1d20 + mod(DEX) + 2',
        damage: '1d6',
        type: 'piercing',
      },
    },
    armour: { ...base, kind: 'armour', slot: 'body', modifiers: { Armour: 4, Stealth: '-2' } },
    potion: {
      ...base,
      kind: 'consumable',
      stackable: true,
      use: { restore: { health: '2d4 + 2' }, clears: ['burning'], ap: 3 },
    },
  },
  'pool-scifi': {
    sword: {
      ...base,
      kind: 'weapon',
      slot: 'main-hand',
      attack: {
        reach: 1,
        attack: 'count((Body + Melee)d10, >= 7)',
        damage: '1d3',
        type: 'kinetic',
      },
    },
    bow: {
      ...base,
      kind: 'weapon',
      slot: 'main-hand',
      hands: 2,
      ammo: 'arrow',
      attack: {
        range: { normal: 10, long: 30 },
        attack: 'count((Reflex + Shooting)d10, >= 7)',
        damage: '1d3',
        type: 'energy',
      },
    },
    armour: { ...base, kind: 'armour', slot: 'body', modifiers: { defence: '1', dice: -1 } },
    potion: {
      ...base,
      kind: 'consumable',
      stackable: true,
      use: { restore: { health: 2, stress: '1d2' }, clears: ['bleeding'] },
    },
  },
};
const PLAIN = {
  arrow: { ...base, kind: 'trade-goods', stackable: true },
  key: { ...base, kind: 'key', unique: true },
  letter: { ...base, kind: 'document', text: 'Meet me at the mill.' },
  bag: { ...base, kind: 'tool', capacity: 30 },
};
const catalogFor = (system) =>
  Object.fromEntries(
    Object.entries({ ...GEAR[system.id], ...PLAIN }).map(([id, item]) => [
      id,
      { id, name: `The ${id}`, ...item },
    ])
  );
const worldOf = (system, more = {}) => ({ id: 'w', items: catalogFor(system), rules: {}, ...more });

describe.each([
  ['the d20', D20],
  ['the dice pool', POOL],
])('items under %s', (_, system) => {
  const world = worldOf(system);
  const check = (id, change) =>
    items.misfitsOf(world, system, { ...world.items[id], ...change }).join(' ');

  test('a sword, a bow, armour, a potion, arrows, a key, a letter and a bag all fit', () => {
    for (const item of Object.values(world.items)) {
      expect([item.id, items.misfitsOf(world, system, item)]).toEqual([item.id, []]);
    }
  });

  test('a weapon’s attack is the item’s, by its id and name', () => {
    expect(items.attackOf(world.items.sword)).toMatchObject({
      id: 'sword',
      name: 'The sword',
      reach: 1,
    });
    expect(items.attackOf(world.items.key)).toBeNull();
    expect(check('sword', { attack: { ...world.items.sword.attack, id: 'x' } })).toMatch(
      /leave out id and name/
    );
    // One that would take the unarmed attack's place is refused.
    expect(check('sword', { id: 'unarmed' })).toMatch(/unarmed attack/);
  });

  test('formulas and names the system lacks are refused, each with why', () => {
    const attack = world.items.sword.attack;
    expect(check('sword', { attack: { ...attack, attack: '1d20 + Swagger' } })).toMatch(
      /attack\.attack: Unknown name "Swagger"/
    );
    expect(check('sword', { attack: { ...attack, type: 'sonic' } })).toMatch(/damage types/);
    expect(check('armour', { modifiers: { Swagger: 1 } })).toMatch(/isn't something an item/);
    expect(check('armour', { modifiers: { checks: '1d4' } })).toMatch(/can't roll dice/);
    expect(check('potion', { use: { restore: { mana: 1 } } })).toMatch(/"mana" isn't one of/);
    expect(check('potion', { use: { clears: ['dizzy'] } })).toMatch(/no condition "dizzy"/);
    expect(
      check('potion', { use: { effect: { condition: 'dizzy', duration: { turns: 1 } } } })
    ).toMatch(/use\.effect: There is no condition "dizzy"/);
    expect(check('potion', { use: { ap: 2 } })).toMatch(/must do something/);
  });

  test('ammunition is a stackable item of the world, for a weapon', () => {
    expect(check('bow', { ammo: 'bolt' })).toMatch(/no item "bolt"/);
    expect(check('bow', { ammo: 'key' })).toMatch(/must be stackable/);
    expect(check('bag', { ammo: 'arrow' })).toMatch(/needs an attack/);
    expect(check('bow', { attack: { ...world.items.bow.attack, ammo: 'health' } })).toMatch(
      /ammunition is the item's ammo/
    );
    expect(items.usersOf(world, 'arrow').ammoOf).toEqual([{ id: 'bow', name: 'The bow' }]);
  });

  test('numbers count while worn, so they need a slot; hands and stacks make sense', () => {
    expect(check('sword', { slot: undefined })).toMatch(/attack needs a slot/);
    expect(check('armour', { slot: undefined })).toMatch(/modifiers needs a slot/);
    expect(check('armour', { slot: 'tail' })).toMatch(/slot must be one of/);
    expect(check('armour', { hands: 2 })).toMatch(/Body isn't a hand/);
    expect(check('sword', { stackable: true })).toMatch(/can't be stackable/);
    expect(check('bag', { stackable: true })).toMatch(/container can't be stackable/);
    expect(check('key', { stackable: true })).toMatch(/unique item can't be stackable/);
  });

  test('a carrying limit is a number, a formula or null', () => {
    const scores = { 'd20-fantasy': '15 * STR', 'pool-scifi': '20 + 10 * Body' };
    const limit = (value) => items.validateCarry(system, { unit: 'kg', limit: value });
    expect(limit(150)).toEqual([]);
    expect(limit(scores[system.id])).toEqual([]);
    expect(limit(null)).toEqual([]);
    expect(limit(0).join()).toMatch(/above 0/);
    expect(limit('Swagger * 2').join()).toMatch(/Unknown name/);
    expect(limit('2d6').join()).toMatch(/can't roll dice/);
    expect(limit(true).join()).toMatch(/a number, a formula/);
    expect(limit(undefined).join()).toMatch(/a number, a formula/);
    expect(items.validateCarry(system, { unit: 'stone', limit: 1 }).join()).toMatch(/lb or kg/);
  });

  test('starting gear: real items, worn where they fit and there is room', () => {
    const wrong = (list) => items.validateStarting(world, system, list).join(' ');
    expect(
      wrong([
        { itemId: 'sword', qty: 1, slot: 'main-hand' },
        { itemId: 'armour', qty: 1, slot: 'body' },
        { itemId: 'arrow', qty: 20 },
        { itemId: 'bow', qty: 1 },
      ])
    ).toBe('');
    // Something for a hand fits either.
    expect(wrong([{ itemId: 'sword', qty: 1, slot: 'off-hand' }])).toBe('');
    expect(wrong([{ itemId: 'cannon', qty: 1 }])).toMatch(/no item "cannon"/);
    expect(wrong([{ itemId: 'sword', qty: 1, slot: 'head' }])).toMatch(/isn't worn there/);
    expect(wrong([{ itemId: 'arrow', qty: 1, slot: 'belt' }])).toMatch(/isn't worn there/);
    expect(wrong([{ itemId: 'key', qty: 2 }])).toMatch(/there is one The key/);
    expect(wrong([{ itemId: 'arrow', qty: 0 }])).toMatch(/qty must be/);
    expect(
      wrong([
        { itemId: 'sword', qty: 1, slot: 'main-hand' },
        { itemId: 'sword', qty: 1, slot: 'main-hand' },
      ])
    ).toMatch(/room for 1/);
    // A bow takes both hands.
    expect(
      wrong([
        { itemId: 'bow', qty: 1, slot: 'main-hand' },
        { itemId: 'sword', qty: 1, slot: 'off-hand' },
      ])
    ).toMatch(/takes 3 hands, and there are 2/);
  });
});

test('an item of one system is a misfit in another', () => {
  const moved = { ...worldOf(D20) };
  expect(items.misfitsOf(moved, POOL, moved.items.sword).join(' ')).toMatch(/"STR" isn.t one of/);
  expect(items.misfitsOf(moved, POOL, moved.items.armour).join(' ')).toMatch(/"Armour" isn't/);
  expect(items.misfitsOf(moved, POOL, moved.items.letter)).toEqual([]);
});

test('kinds of the world’s own, beside the built-in ones', () => {
  const kinds = [{ id: 'relic', name: 'Relic' }];
  expect(items.validateKinds(kinds)).toEqual([]);
  expect(items.validateKinds([{ id: 'weapon', name: 'Arms' }]).join()).toMatch(/already a kind/);
  expect(items.validateKinds([...kinds, ...kinds]).join()).toMatch(/already a kind/);
  const skull = { ...base, id: 'skull', name: 'Skull', kind: 'relic' };
  expect(items.misfitsOf(worldOf(D20, { itemKinds: kinds }), D20, skull)).toEqual([]);
  expect(items.misfitsOf(worldOf(D20), D20, skull).join()).toMatch(/kind must be one of/);
});

test('names are compared as a player says them', () => {
  expect(items.nameKey(' The  Brass Key')).toBe(items.nameKey('a brass key'));
  expect(items.nameKey('Anvil')).toBe('anvil');
});

test('a retired item is none of the catalog', () => {
  const world = worldOf(D20);
  world.items.key.retired = true;
  expect(items.itemOf(world, 'key')).toBeNull();
  expect(items.itemOf(world, 'constructor')).toBeNull();
  expect(items.liveItems(world).map((i) => i.id)).not.toContain('key');
});

describe('a system’s slots (modules.items)', () => {
  const own = (modules) => {
    const system = JSON.parse(JSON.stringify(D20));
    system.id = 'mine';
    system.modules.items = modules;
    return system;
  };

  test('the ten places by default, in both built-ins', () => {
    for (const system of [D20, POOL]) {
      const slots = settings.slotsOf(system);
      expect(slots.reduce((n, s) => n + s.count, 0)).toBe(10);
      expect(slots.filter((s) => s.hand).map((s) => s.id)).toEqual(['main-hand', 'off-hand']);
    }
  });

  test('its own in their place, checked when it is saved', () => {
    const system = own({ slots: [{ id: 'grip', name: 'Grip', hand: true, count: 3 }] });
    const saved = validateSystem(system);
    expect(saved.errors).toEqual([]);
    expect(saved.warnings.join()).not.toMatch(/modules\.items/);
    const world = worldOf(D20);
    expect(items.misfitsOf(world, system, world.items.sword).join()).toMatch(/\(grip\)/);
    expect(items.misfitsOf(world, system, { ...world.items.bow, slot: 'grip' })).toEqual([]);
    expect(validateSystem(own({ slots: [] })).errors.join()).toMatch(/1 to 20/);
    expect(validateSystem(own({ slots: [{ id: 'pack', name: 'Pack' }] })).errors.join()).toMatch(
      /not worn/
    );
    expect(validateSystem(own({ weight: 1 })).errors.join()).toMatch(/isn't an items setting/);
  });

  test('left off, nothing is worn, and what is only carried still fits', () => {
    const system = own(false);
    expect(validateSystem(system).errors).toEqual([]);
    const world = worldOf(D20);
    expect(items.misfitsOf(world, system, world.items.sword).join()).toMatch(/leave items off/);
    expect(items.misfitsOf(world, system, world.items.letter)).toEqual([]);
  });
});

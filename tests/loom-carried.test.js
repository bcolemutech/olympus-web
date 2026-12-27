'use strict';

/**
 * What a save's character carries (planning/inventory.md §4.3; L-772 /
 * #1106): items of the catalog and soft ones, an old save's names read as
 * soft items, starting gear given once, keys by id or name, and the load:
 * its limit, being over it, and what it does to a step's price. Pure, under
 * the d20 and the dice-pool built-ins, one with slots of its own, one with
 * the items module off, and one with AP off. The emulator suite
 * (loom-carried-play) plays it through loomPlayTurn.
 *
 * Run: cd tests && npx jest loom-carried.test
 */

const carried = require('../functions/loom-modules/items/carried');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const customs = require('../functions/loom-turn/custom');
const { mapView } = require('../functions/loom-turn/map-view');
const { planStep, planDoor, viewPrices } = require('../functions/loom-turn/steps');
const { gridMap } = require('./helpers/grid');

const D20 = BUILT_IN['d20-fantasy'];
const POOL = BUILT_IN['pool-scifi'];
const withModule = (system, items) => ({ ...system, modules: { ...system.modules, items } });
const OWN_SLOTS = withModule(D20, {
  slots: [
    { id: 'paw', name: 'Paw', hand: true, count: 2 },
    { id: 'collar', name: 'Collar' },
  ],
});
const OFF = withModule(D20, false);

const base = { description: '', value: 0, weight: 1, stackable: false };
const CATALOG = {
  sword: { ...base, name: 'Short Sword', kind: 'weapon', slot: 'main-hand', weight: 3 },
  shield: { ...base, name: 'Shield', kind: 'armour', slot: 'off-hand', weight: 6 },
  greatsword: {
    ...base,
    name: 'Greatsword',
    kind: 'weapon',
    slot: 'main-hand',
    hands: 2,
    weight: 6,
  },
  ring: { ...base, name: 'Ring', kind: 'magical', slot: 'ring', weight: 0 },
  arrow: { ...base, name: 'Arrow', kind: 'trade-goods', stackable: true, weight: 0.1 },
  'saints-key': { ...base, name: 'The Saint’s Key', kind: 'key', unique: true, weight: 0 },
  letter: {
    ...base,
    name: 'Sealed Letter',
    kind: 'document',
    weight: 0,
    text: 'Meet me at the mill.',
  },
  anvil: { ...base, name: 'Anvil', kind: 'other', weight: 50 },
  sack: { ...base, name: 'Sack', kind: 'other', weight: 1, capacity: 30 },
  collar: { ...base, name: 'Spiked Collar', kind: 'armour', slot: 'collar' },
};
const items = Object.fromEntries(Object.entries(CATALOG).map(([id, i]) => [id, { id, ...i }]));

// A room 10 by 6 with a strip of mud at x = 3 and a locked door at x = 6.
const ROOM = (key) =>
  gridMap({
    id: 'bm_room',
    name: 'The room',
    width: 10,
    height: 6,
    entries: [{ id: 'in', x: 0, y: 2 }],
    exits: [{ id: 'out', name: 'the way out', x: 0, y: 5, to: 'out' }],
    features: [],
    obstacles: [{ id: 'mud', name: 'mud', kind: 'difficult', x: 3, y: 0, h: 6 }],
    walls: [
      {
        points: [
          { x: 6, y: 0 },
          { x: 6, y: 6 },
        ],
      },
    ],
    doors: [
      {
        id: 'gate',
        name: 'the gate',
        from: { x: 6, y: 2 },
        to: { x: 6, y: 3 },
        locked: true,
        key,
      },
    ],
  });
const worldOf = (system, { rules = {}, key = 'saints-key', ...more } = {}) => ({
  id: 'w',
  name: 'W',
  system,
  items,
  rules,
  locations: { hall: { id: 'hall', name: 'The hall', battleMap: { mapId: 'bm_room' } } },
  battleMaps: { bm_room: ROOM(key) },
  characters: {},
  ...more,
});
const saveOf = (system, character = {}, more = {}) =>
  sheets.withAp(
    {
      location: 'hall',
      mapId: 'bm_room',
      cell: { x: 0, y: 2 },
      turn: { n: 1, ap: 20, plan: null },
      character: { name: 'Tam', sheet: sheets.defaultSheet(system), items: [], ...character },
      ...more,
    },
    system
  );
const entry = (itemId, qty = 1, where = 'pack', id = itemId) => ({ id, itemId, qty, where });
const wheres = (list) => list.map((e) => [e.itemId || e.soft.name, e.qty, e.where]);

describe.each([
  ['the d20', D20],
  ['the dice pool', POOL],
])('carrying under %s', (_, system) => {
  const world = (more) => worldOf(system, more);
  const save = (character, more) => saveOf(system, character, more);

  test('an old save’s names read as soft items, weighing nothing, and are written so once', () => {
    const old = save({ items: undefined, inventory: ['A Brass Key', { name: 'a lamp' }, ' '] });
    const expected = [
      {
        id: 'i1',
        soft: { name: 'A Brass Key', kind: 'other', value: 0, weight: 0, description: '' },
        qty: 1,
        where: 'pack',
      },
      {
        id: 'i2',
        soft: { name: 'a lamp', kind: 'other', value: 0, weight: 0, description: '' },
        qty: 1,
        where: 'pack',
      },
    ];
    expect(carried.itemsOf(old)).toEqual(expected);
    expect(carried.settle(world(), old)).toEqual({ items: expected });
    expect(carried.settle(world(), save({ items: expected }))).toBeNull();
    expect(carried.problemsOf(expected)).toEqual([]);
    expect(carried.loadOf(world({ carry: { unit: 'lb', limit: 10 } }), old).weight).toBe(0);
  });

  test('starting gear is worn where it says, the rest packed, and given once', () => {
    const rules = {
      startingItems: [
        { itemId: 'sword', qty: 1, slot: 'main-hand' },
        { itemId: 'arrow', qty: 20 },
        { itemId: 'letter', qty: 2 },
        { itemId: 'saints-key', qty: 1 },
      ],
    };
    const given = carried.settle(world({ rules }), save());
    expect(given.geared).toBe(true);
    expect(wheres(given.items)).toEqual([
      ['sword', 1, 'main-hand'],
      ['arrow', 20, 'pack'],
      // Not stackable: one each, with ids of their own.
      ['letter', 1, 'pack'],
      ['letter', 1, 'pack'],
      ['saints-key', 1, 'pack'],
    ]);
    expect(carried.problemsOf(given.items)).toEqual([]);
    // Dropped, all of it: nothing comes back.
    expect(carried.settle(world({ rules }), save({ items: [], geared: true }))).toBeNull();
    // A world with none yet doesn't use up the once.
    expect(carried.settle(world(), save())).toBeNull();
    expect(carried.settle(world({ rules: { startingItems: [] } }), save())).toBeNull();
  });

  test('gear for a save begun before joins what it has: no second unique, full hands to the pack', () => {
    const rules = {
      startingItems: [
        { itemId: 'sword', qty: 1, slot: 'main-hand' },
        { itemId: 'ring', qty: 1, slot: 'ring' },
        { itemId: 'arrow', qty: 5 },
        { itemId: 'saints-key', qty: 1 },
      ],
    };
    const had = [
      entry('greatsword', 1, 'off-hand', 'i1'),
      entry('saints-key', 1, 'pack', 'i2'),
      entry('arrow', 3, 'pack', 'i3'),
    ];
    const given = carried.settle(world({ rules }), save({ items: had }));
    expect(wheres(given.items)).toEqual([
      ['greatsword', 1, 'off-hand'],
      ['saints-key', 1, 'pack'],
      ['arrow', 8, 'pack'],
      ['sword', 1, 'pack'],
      ['ring', 1, 'ring'],
    ]);
  });

  test('a lock’s key by the item’s id or a name; the line says its name', () => {
    const w = world();
    const by = (character, key) => carried.carries(w, save(character), key);
    expect(by({ items: [entry('saints-key')] }, 'saints-key')).toBe(true);
    expect(by({ items: [entry('saints-key')] }, "the saint's key")).toBe(true);
    expect(by({ items: undefined, inventory: ["the saint's key"] }, 'saints-key')).toBe(true);
    // In a carried container it still counts.
    expect(by({ items: [entry('sack'), entry('saints-key', 1, 'sack')] }, 'saints-key')).toBe(true);
    expect(by({ items: [entry('letter')] }, 'saints-key')).toBe(false);
    expect(by({ items: [entry('letter')] }, null)).toBe(false);

    const beside = (character) => save(character, { cell: { x: 5, y: 2 } });
    expect(planDoor(w, beside({ items: [entry('saints-key')] }), 'gate', true)).toMatchObject({
      lines: ['You unlock the gate with the Saint’s Key and open it.'],
      door: { state: 'open' },
    });
    expect(planDoor(w, beside(), 'gate', true)).toEqual({ refused: 'The gate is locked.' });
    // By name, as before the catalog, for a save from before items.
    const named = world({ key: 'the brass key' });
    const old = beside({ items: undefined, inventory: ['A Brass Key'] });
    expect(planDoor(named, old, 'gate', true)).toMatchObject({
      lines: ['You unlock the gate with the brass key and open it.'],
    });
  });

  test('a custom action’s `requires` by the item’s id, its refusal by its name', () => {
    const shrine = {
      id: 'shrine',
      name: 'Shrine',
      actions: [
        { id: 'open', label: 'Open it', rule: 'It opens.', requires: { item: 'saints-key' } },
      ],
    };
    const w = world();
    const offered = (character) => customs.viewOf(w, save(character), shrine, {}) || [];
    expect(offered({ items: [entry('saints-key')] }).map((a) => a.id)).toEqual(['open']);
    expect(offered({}).map((a) => a.id)).toEqual([]);
    expect(customs.requiresRefusal(w, save(), shrine.actions[0])).toBe(
      'You need the Saint’s Key for that.'
    );
  });

  test('everything carried is weighed, against a number, a formula or their own limit', () => {
    const list = [
      entry('sword', 1, 'main-hand'),
      entry('sack'),
      entry('arrow', 30, 'sack'),
      { id: 'x', soft: carried.softItem({ name: 'a stone', weight: 2.5 }), qty: 2, where: 'pack' },
    ];
    const load = (carry, more) => carried.loadOf(world({ carry }), save({ items: list, ...more }));
    expect(load({ unit: 'kg', limit: 12 })).toEqual({
      weight: 12,
      limit: 12,
      unit: 'kg',
      over: false,
      full: false,
    });
    expect(load({ unit: 'kg', limit: 11.9 })).toMatchObject({ over: true, full: false });
    expect(load({ unit: 'kg', limit: 6 })).toMatchObject({ over: true, full: true });
    expect(load(null)).toMatchObject({ limit: null, unit: 'lb', over: false, full: false });
    expect(load({ unit: 'lb', limit: 5 }, { carryLimit: 40 })).toMatchObject({
      limit: 40,
      over: false,
    });
    const strength = system === D20 ? 'STR' : 'Body';
    const { sheet } = save().character;
    expect(load({ unit: 'lb', limit: `${strength} * 5` }).limit).toBe(
      sheet.attributes[strength] * 5
    );
    // A formula that no longer fits the system sets no limit.
    expect(load({ unit: 'lb', limit: 'Swagger * 5' }).limit).toBeNull();
  });

  test('over the limit a square costs double, on the page and in the walk; other prices do not change', () => {
    const w = world({ carry: { unit: 'lb', limit: 40 } });
    const light = save();
    const heavy = save({ items: [entry('anvil')] });
    const map = w.battleMaps.bm_room;
    const [a, b] = [viewPrices(w, light, map), viewPrices(w, heavy, map)];
    expect(b).toEqual({ ...a, move: a.move * 2, difficult: a.difficult * 2 });
    // Two squares on open floor, paid for by the server as the page plans it.
    const walk = (who) => planStep(w, who, { cell: { x: 2, y: 2 } });
    const spent = (who) => 20 - walk(who).turn.ap;
    expect(walk(heavy).cell).toEqual({ x: 2, y: 2 });
    expect(spent(heavy)).toBe(spent(light) * 2);
    // Through the mud, both kinds of ground doubled.
    const muddy = (who) =>
      20 - planStep(w, { ...who, cell: { x: 2, y: 2 } }, { cell: { x: 4, y: 2 } }).turn.ap;
    expect(muddy(heavy)).toBe(muddy(light) * 2);
  });

  test('at twice the limit a pick-up is refused, saying why; up to it, not', () => {
    const w = world({ carry: { unit: 'lb', limit: 40 } });
    const one = save({ items: [entry('anvil')] });
    expect(carried.pickUpRefusal(w, one, { itemId: 'sword', qty: 10 })).toBeNull();
    expect(carried.pickUpRefusal(w, one, { itemId: 'anvil', qty: 1 })).toBe(
      "You can't carry any more: you have 50 lb, and 80 lb is the most you can lift."
    );
    const twice = save({ items: [entry('anvil'), entry('arrow', 300)] });
    expect(carried.pickUpRefusal(w, twice, { soft: { name: 'a pin', weight: 0 }, qty: 1 })).toMatch(
      /can't carry any more/
    );
    expect(carried.pickUpRefusal(world(), one, { itemId: 'anvil', qty: 9 })).toBeNull();
  });

  test('with AP off a load slows nothing, and only the refusal is left', () => {
    const off = { ...system, ap: false };
    const w = worldOf(off, { carry: { unit: 'lb', limit: 40 } });
    const [light, heavy] = [saveOf(off), saveOf(off, { items: [entry('anvil')] })];
    const map = w.battleMaps.bm_room;
    expect(viewPrices(w, heavy, map)).toEqual(viewPrices(w, light, map));
    expect(planStep(w, heavy, { cell: { x: 5, y: 2 } }).cell).toEqual({ x: 5, y: 2 });
    expect(carried.pickUpRefusal(w, heavy, { itemId: 'anvil', qty: 1 })).toMatch(/80 lb/);
  });

  test('the page gets what they carry, with a document’s text, and nothing else of the catalog', () => {
    const w = world({ carry: { unit: 'lb', limit: 40 } });
    const without = mapView(w, save({ items: [entry('sword', 1, 'main-hand')] }), null, null);
    expect(without.carrying).toMatchObject({
      items: [
        {
          id: 'sword',
          itemId: 'sword',
          name: 'Short Sword',
          kind: 'weapon',
          qty: 1,
          where: 'main-hand',
          weight: 3,
          slot: 'main-hand',
        },
      ],
      weight: 3,
      limit: 40,
      unit: 'lb',
      over: false,
      full: false,
    });
    expect(without.carrying.slots.map((s) => s.id)).toContain('main-hand');
    const sent = JSON.stringify(without);
    expect(sent).not.toContain('Meet me at the mill.');
    expect(sent).not.toContain('Sealed Letter');
    const held = mapView(w, save({ items: [entry('letter')] }), null, null);
    expect(held.carrying.items[0].text).toBe('Meet me at the mill.');
  });

  test('a retired item is still itself on a save that has it; one gone keeps a name', () => {
    const w = world();
    w.items = { ...items, sword: { ...items.sword, retired: true } };
    const { items: sent } = carried.viewOf(
      w,
      save({ items: [entry('sword'), entry('old-lamp', 2)] })
    );
    expect(sent.map((i) => [i.name, i.weight])).toEqual([
      ['Short Sword', 3],
      ['old lamp', 0],
    ]);
  });
});

test('a system’s own slots are where its gear is worn', () => {
  const rules = {
    startingItems: [
      { itemId: 'collar', qty: 1, slot: 'collar' },
      { itemId: 'sword', qty: 1, slot: 'main-hand' },
    ],
  };
  const world = worldOf(OWN_SLOTS, { rules });
  const given = carried.settle(world, saveOf(OWN_SLOTS));
  expect(wheres(given.items)).toEqual([
    ['collar', 1, 'collar'],
    ['sword', 1, 'pack'], // no such slot here
  ]);
  const { slots } = carried.viewOf(world, saveOf(OWN_SLOTS));
  expect(slots.map((s) => s.id)).toEqual(['paw', 'collar']);
});

test('with the module off nothing is worn or limited, and things are still carried', () => {
  const rules = {
    startingItems: [
      { itemId: 'sword', qty: 1, slot: 'main-hand' },
      { itemId: 'anvil', qty: 3 },
      { itemId: 'saints-key', qty: 1 },
    ],
  };
  const world = worldOf(OFF, { rules, carry: { unit: 'lb', limit: 10 } });
  const { items: list } = carried.settle(world, saveOf(OFF));
  expect(new Set(list.map((e) => e.where))).toEqual(new Set(['pack']));
  const save = saveOf(OFF, { items: list });
  expect(carried.viewOf(world, save)).toMatchObject({
    weight: 153,
    limit: null,
    over: false,
    slots: [],
  });
  const map = world.battleMaps.bm_room;
  expect(viewPrices(world, save, map)).toEqual(viewPrices(world, saveOf(OFF), map));
  expect(carried.pickUpRefusal(world, save, { itemId: 'anvil', qty: 9 })).toBeNull();
  expect(carried.carries(world, save, 'saints-key')).toBe(true);
});

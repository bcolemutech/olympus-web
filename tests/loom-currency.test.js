'use strict';

/**
 * A world's money (planning/currency.md §4.1, §4.2; L-761 / #1134): amounts
 * as the fewest coins and in words, what won't do as a currency, coins as
 * items that weigh, stack, and are taken and left, and starting money given
 * once. Pure, under the d20 and the dice-pool built-ins and with the items
 * module off. The emulator suites are cartographer-mcp-currency (the tool)
 * and loom-carried-play (a game's starting money).
 *
 * Run: cd tests && npx jest loom-currency
 */

const currency = require('../functions/loom-canon/currency');
const items = require('../functions/loom-canon/items');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const { carried, placed } = require('../functions/loom-modules/items');
const itemChanges = require('../functions/loom-turn/item-changes');

const D20 = BUILT_IN['d20-fantasy'];
const POOL = BUILT_IN['pool-scifi'];
const OFF = { ...D20, modules: { ...D20.modules, items: false } };

const coin = (id, value, weight) => ({
  id,
  name: id,
  kind: 'coin',
  description: '',
  value,
  weight,
  stackable: true,
});
const CATALOG = {
  copper: coin('copper', 1, 0.01),
  penny: coin('penny', 10, 0.01),
  crown: coin('crown', 200, 0.02),
  sword: {
    id: 'sword',
    name: 'Sword',
    kind: 'weapon',
    description: '',
    value: 300,
    weight: 3,
    stackable: false,
    slot: 'main-hand',
  },
};
// Listed in no order: their values say which is larger.
const MONEY = {
  denominations: [
    { itemId: 'penny', name: 'silver penny', plural: 'silver pennies' },
    { itemId: 'copper', name: 'copper', plural: 'coppers' },
    { itemId: 'crown', name: 'gold crown', plural: 'gold crowns' },
  ],
  starting: 0,
};
const worldOf = (system, more = {}) => ({
  id: 'w',
  system,
  items: CATALOG,
  currency: MONEY,
  rules: {},
  ...more,
});
const WORLD = worldOf(D20);

describe('amounts', () => {
  test('are the fewest coins, and come back to the same amount', () => {
    expect(currency.fewest(WORLD, 434)).toEqual([
      { itemId: 'crown', qty: 2 },
      { itemId: 'penny', qty: 3 },
      { itemId: 'copper', qty: 4 },
    ]);
    for (const amount of [0, 1, 9, 10, 199, 200, 211, 98765]) {
      expect(currency.amountOf(WORLD, currency.fewest(WORLD, amount))).toBe(amount);
    }
  });

  test('are said in coins, the largest first', () => {
    expect(currency.say(WORLD, 434)).toBe('2 gold crowns, 3 silver pennies, 4 coppers');
    expect(currency.say(WORLD, 211)).toBe('1 gold crown, 1 silver penny, 1 copper');
    expect(currency.say(WORLD, 0)).toBe('0 coppers');
  });

  test('what a thing is worth is said in coins, and a coin in the next smaller', () => {
    const worth = (id) => currency.worthOf(WORLD, CATALOG[id]);
    expect(worth('sword')).toBe('1 gold crown, 10 silver pennies');
    expect(['crown', 'penny', 'copper'].map(worth)).toEqual([
      '20 silver pennies',
      '10 coppers',
      '',
    ]);
    expect(currency.worthOf(WORLD, { value: 3 })).toBe('3 coppers');
    expect(currency.worthOf(WORLD, { value: 0 })).toBe('');
    expect(currency.worthOf(worldOf(D20, { currency: null }), CATALOG.sword)).toBe('');
  });

  test('a world with no money has none', () => {
    const none = worldOf(D20, { currency: null });
    expect(currency.coinsOf(none)).toEqual([]);
    expect(currency.fewest(none, 50)).toEqual([]);
    expect(currency.say(none, 50)).toBe('');
    expect(currency.startingOf(none)).toEqual([]);
  });

  test('only coins count: a sword worth 300 is not money', () => {
    const list = [
      { itemId: 'sword', qty: 1 },
      { itemId: 'penny', qty: 3 },
      { soft: { name: 'penny', value: 10 }, qty: 5 },
    ];
    expect(currency.amountOf(WORLD, list)).toBe(30);
  });

  test('a plural to begin with', () => {
    expect(['penny', 'crown', 'cross', 'day', 'gold piece'].map(currency.pluralOf)).toEqual([
      'pennies',
      'crowns',
      'crosses',
      'days',
      'gold pieces',
    ]);
  });
});

test('soft things are never coins: neither an author’s nor the GM’s', () => {
  expect(items.softKindsOf(WORLD).map((k) => k.id)).not.toContain('coin');
  expect(
    placed.checkThings(WORLD, [{ soft: { name: 'a groat', kind: 'coin' } }], 'carries')
  ).toHaveLength(1);
  const save = { character: { items: [] }, location: null };
  itemChanges.apply(WORLD, save, [
    { change: 'add', item: 'a strange groat', kind: 'coin', value: 5, reason: 'found' },
  ]);
  expect(save.character.items[0].soft).toMatchObject({ name: 'a strange groat', kind: 'other' });
});

describe.each([
  ['the d20', D20],
  ['the dice pool', POOL],
  ['no items module', OFF],
])('starting money under %s', (name, system) => {
  const world = (more) => worldOf(system, more);
  const rich = { currency: { ...MONEY, starting: 234 } };
  const save = (character) => ({ character });
  const coins = (list) => list.map((e) => [e.itemId, e.qty, e.where]);

  test('is given as the fewest coins, in the pack, with the gear', () => {
    const rules = { startingItems: [{ itemId: 'sword', qty: 1 }] };
    const given = carried.settle(world({ ...rich, rules }), save({ sheet: {} }));
    expect(given).toMatchObject({ geared: true, funded: true });
    expect(coins(given.items)).toEqual([
      ['sword', 1, 'pack'],
      ['crown', 1, 'pack'],
      ['penny', 3, 'pack'],
      ['copper', 4, 'pack'],
    ]);
  });

  test('is given once to a game already geared, joining what it has', () => {
    const had = [{ id: 'i1', itemId: 'penny', qty: 2, where: 'pack' }];
    const before = save({ items: had, geared: true });
    const given = carried.settle(world(rich), before);
    expect(given.geared).toBeUndefined();
    expect(coins(given.items)).toContainEqual(['penny', 5, 'pack']);
    // Spent, it isn't given again.
    expect(carried.settle(world(rich), save({ items: [], geared: true, funded: true }))).toBeNull();
  });

  test('none, or no money at all, changes nothing', () => {
    const before = save({ items: [] });
    expect(carried.settle(world(), before)).toBeNull();
    expect(carried.settle(world({ currency: null }), before)).toBeNull();
  });
});

test('coins weigh as any item does', () => {
  const save = { character: { items: [{ id: 'i1', itemId: 'crown', qty: 50, where: 'pack' }] } };
  expect(carried.loadOf(WORLD, save).weight).toBe(1);
});

test('coins found on someone are taken from them, and join a purse', () => {
  const world = worldOf(D20, {
    characters: { edda: { id: 'edda', name: 'Edda', carries: [{ itemId: 'penny', qty: 5 }] } },
  });
  const save = { character: { items: [{ id: 'i1', itemId: 'penny', qty: 1, where: 'pack' }] } };
  const { person } = { person: world.characters.edda };
  const [entry] = placed.carriedBy(world, save, person);
  const took = placed.take(world, save, { person }, entry.id, 3);
  expect(took.entry).toMatchObject({ itemId: 'penny', qty: 3 });
  expect(took.mutations).toHaveLength(1);
  expect(took.mutations[0].value).toEqual([expect.objectContaining({ itemId: 'penny', qty: 2 })]);
  const list = carried.add(world, carried.itemsOf(save), took.entry);
  expect(currency.amountOf(world, list)).toBe(40);
  expect(list).toHaveLength(1);
});

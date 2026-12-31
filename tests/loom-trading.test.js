'use strict';

/**
 * Buying and selling by the rules (functions/loom-turn/trading.js; planning/
 * businesses.md §4.4; L-783 / #1151): exact prices, half for what is sold until
 * the till can't pay, change from a real till and the nearest they can settle
 * at, a total that has changed, and each refusal, with nothing moved. Pure,
 * under both built-in systems. The emulator suite is loom-trading-play, and the
 * window's loom-trade-page.
 *
 * Run: cd tests && npx jest loom-trading.test
 */

const trading = require('../functions/loom-turn/trading');
const { evaluate } = require('../functions/loom-turn/adjudicate');
const shops = require('../functions/loom-modules/trade/shops');
const { purse } = require('../functions/loom-modules/items');
const { applyStateMutations } = require('../functions/loom-models');
const currency = require('../functions/loom-canon/currency');
const clock = require('../functions/loom-canon/clock');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const { gridMap } = require('./helpers/grid');

const clone = (v) => JSON.parse(JSON.stringify(v));
const item = (id, kind, value, more = {}) => ({
  id,
  name: id,
  kind,
  description: '',
  value,
  weight: 0,
  stackable: true,
  ...more,
});
const ITEMS = {
  copper: item('copper', 'coin', 1),
  penny: item('penny', 'coin', 10),
  crown: item('crown', 'coin', 200),
  sword: item('sword', 'weapon', 300, { stackable: false, weight: 3, slot: 'main-hand' }),
  ale: item('ale', 'consumable', 2),
  anvil: item('anvil', 'tool', 50, { stackable: false, weight: 90 }),
  gem: item('gem', 'treasure', 900, { stackable: false, unique: true }),
  twig: item('twig', 'other', 1),
  sack: item('sack', 'other', 4, { stackable: false, capacity: 20 }),
};
const SHOP = {
  kind: 'smithy',
  name: 'The Forge',
  markup: 1.5,
  stock: [
    { itemId: 'sword', qty: 2, restock: 'weekly' },
    { itemId: 'ale', qty: 10, price: 3, restock: 'daily' },
    { itemId: 'anvil', qty: 1, restock: 'weekly' },
    { itemId: 'gem', qty: 1, restock: null },
  ],
  till: 400,
  services: [],
};

describe.each(Object.keys(BUILT_IN))('a deal under %s', (id) => {
  const worldOf = (shop = {}, person = {}) => ({
    id: 'w',
    system: BUILT_IN[id],
    items: ITEMS,
    carry: { unit: 'lb', limit: 40 },
    currency: {
      denominations: [
        { itemId: 'crown', name: 'crown', plural: 'crowns' },
        { itemId: 'penny', name: 'penny', plural: 'pennies' },
        { itemId: 'copper', name: 'copper', plural: 'coppers' },
      ],
    },
    locations: { fort: { id: 'fort', name: 'The fort', battleMap: { mapId: 'bm' } } },
    places: {},
    characters: {
      mag: {
        id: 'mag',
        name: 'Mag',
        locationId: 'fort',
        cell: { x: 5, y: 2 },
        business: { ...SHOP, ...shop },
        ...person,
      },
    },
    battleMaps: {
      bm: gridMap({
        id: 'bm',
        name: 'The gate',
        width: 14,
        height: 5,
        entries: [{ id: 'in', x: 0, y: 0 }],
        exits: [],
        features: [],
        figures: [],
      }),
    },
  });
  // The player two squares from Mag, at noon, with these coins and things.
  const saveOf = (coins, things = [], more = {}) => ({
    location: 'fort',
    mapId: 'bm',
    cell: { x: 3, y: 2 },
    time: 12 * clock.HOUR,
    turn: { n: 1, ap: 0, kept: 0, plan: null },
    character: {
      name: 'Tam',
      items: Object.entries(coins)
        .map(([itemId, qty]) => ({ itemId, qty, where: 'pack' }))
        .concat(things)
        .map((e, i) => ({ id: `i${i + 1}`, qty: 1, where: 'pack', ...e })),
    },
    ...more,
  });
  const action = (more) => trading.read({ verb: 'trade', with: 'mag', buy: [], sell: [], ...more });
  const has = (save) => {
    const out = {};
    for (const e of save.character.items) {
      const name = e.itemId || e.soft.name;
      out[name] = (out[name] || 0) + e.qty;
    }
    return out;
  };
  // A deal done, as the turn does it; or its refusal, with the save untouched.
  const deal = (world, save, more) => {
    const { with: who, ...params } = action(more);
    const was = clone(save);
    const r = evaluate(
      { verb: 'trade', targets: [who], params: { with: who, ...params } },
      {},
      save,
      () => 1,
      world
    );
    expect(save).toEqual(was);
    if (r.outcome !== 'success') {
      expect(r).toMatchObject({ outcome: 'blocked', plain: true, mutations: [] });
      return { refused: r.constraints[0], ...r.trade };
    }
    const after = applyStateMutations(clone(save), r.mutations);
    return { r, after, has: has(after), shop: shops.stateOf(world, after, world.characters.mag) };
  };
  const buySword = { buy: [{ item: 'sword', qty: 1 }], total: 450 };

  test('a sword at the exact price, to the pack, off the stock, for no AP and five minutes', () => {
    const world = worldOf();
    const save = saveOf({ crown: 3 });
    const done = deal(world, save, buySword);
    // 600 for 450: a hundred and fifty back.
    expect(done.has).toEqual({ sword: 1, penny: 15 });
    expect(purse.amountIn(world, done.after)).toBe(150);
    expect(done.after.character.items.find((e) => e.itemId === 'sword').where).toBe('pack');
    expect(done.shop.stock.find((e) => e.id === 'sword').qty).toBe(1);
    expect(done.shop.till).toBe(850);
    expect(done.after.turn).toEqual(save.turn);
    expect(done.after.time - save.time).toBe(300);
    expect(done.r.constraints).toEqual([
      'You buy the sword, trading with Mag, and pay 2 crowns, 5 pennies.',
    ]);
    expect(done.r.payments).toEqual([
      expect.objectContaining({ from: 'player', to: 'mag', amount: 450, why: 'trade' }),
    ]);
  });

  test('money is neither made nor lost, whatever the coins', () => {
    const world = worldOf();
    const all = (save) =>
      purse.amountIn(world, save) + shops.stateOf(world, save, world.characters.mag).till;
    for (const coins of [{ crown: 1 }, { penny: 1, copper: 2 }, { copper: 40 }, { crown: 2 }]) {
      const save = saveOf(coins);
      for (const qty of [1, 3, 4]) {
        const first = deal(world, save, { buy: [{ item: 'ale', qty }], total: 3 * qty });
        const done = first.offer
          ? deal(world, save, { buy: [{ item: 'ale', qty }], total: 3 * qty, pay: first.offer })
          : first;
        expect(done.has.ale).toBe(qty);
        expect(all(done.after)).toBe(all(save));
      }
    }
  });

  test('half its value for what is sold, until the till can’t pay', () => {
    const world = worldOf();
    const swords = [{ itemId: 'sword' }, { itemId: 'sword' }, { itemId: 'sword' }];
    const save = saveOf({}, swords);
    const two = deal(world, save, {
      sell: [
        { entry: 'i1', qty: 1 },
        { entry: 'i2', qty: 1 },
      ],
      total: -300,
    });
    expect(purse.amountIn(world, two.after)).toBe(300);
    expect(two.has.sword).toBe(1);
    expect(two.shop.till).toBe(100);
    expect(two.shop.stock.find((e) => e.id === 'sword').qty).toBe(4);
    expect(two.r.payments).toEqual([
      expect.objectContaining({ from: 'mag', to: 'player', amount: 300 }),
    ]);
    expect(deal(world, two.after, { sell: [{ entry: 'i3', qty: 1 }], total: -150 }).refused).toBe(
      'Mag has only 10 pennies to pay you with, and that comes to 15 pennies.'
    );
    // But the till needn't cover what goods do: a sword for ale.
    const swap = deal(world, two.after, {
      sell: [{ entry: 'i3', qty: 1 }],
      buy: [{ item: 'ale', qty: 10 }],
      total: -120,
    });
    expect(swap.refused).toMatch(/has only 10 pennies/);
    const even = deal(worldOf({ till: 0 }), saveOf({ crown: 1 }, swords), {
      sell: [{ entry: 'i2', qty: 1 }],
      buy: [
        { item: 'ale', qty: 10 },
        { item: 'anvil', qty: 1 },
      ],
      total: -45,
    });
    expect(even.refused).toMatch(/has only 0 coppers/);
  });

  test('goods both ways that come out even need no money at all', () => {
    const world = worldOf({ till: 0, markup: 1, buyShare: 1 });
    const done = deal(world, saveOf({}, [{ itemId: 'sword' }]), {
      sell: [{ entry: 'i1', qty: 1 }],
      buy: [{ item: 'sword', qty: 1 }],
      total: 0,
    });
    expect(done.r.payments).toBeUndefined();
    expect(done.r.trade.total).toBe(0);
    expect(done.has).toEqual({ sword: 1 });
    expect(done.r.constraints[0]).toMatch(/an even trade\.$/);
  });

  test('a total that isn’t what they were shown wants a new yes', () => {
    const world = worldOf();
    const save = saveOf({ crown: 3 });
    expect(deal(world, save, { ...buySword, total: 300 })).toEqual({
      refused: 'The price has changed. It comes to 2 crowns, 5 pennies now.',
      total: 450,
    });
    // As the author changed it since; agreed to, it is done.
    expect(deal(worldOf({ markup: 1 }), save, buySword).total).toBe(300);
    expect(deal(worldOf({ markup: 1 }), save, { ...buySword, total: 300 }).has.sword).toBe(1);
  });

  test('without change in the till, the nearest they can settle at is offered, then taken', () => {
    const world = worldOf({ till: 5 });
    const save = saveOf({ penny: 2 });
    const ale = { buy: [{ item: 'ale', qty: 1 }], total: 3 };
    const first = deal(world, save, ale);
    // Seven back for a penny, and five in the till: five back, five paid.
    expect(first).toEqual({
      refused: "Mag hasn't the change for 3 coppers. The nearest you can settle at is 5 coppers.",
      total: 3,
      offer: 5,
    });
    expect(deal(world, save, { ...ale, pay: 4 }).offer).toBe(5);
    const done = deal(world, save, { ...ale, pay: 5 });
    expect(done.has).toEqual({ penny: 1, copper: 5, ale: 1 });
    expect(done.shop.till).toBe(10);
    expect(done.r.payments[0].amount).toBe(5);
    // With the change there, an offer once made costs no more than the price.
    expect(deal(worldOf(), save, { ...ale, pay: 5 }).shop.till).toBe(403);
  });

  test('refused with its reason: no money, too heavy, more than they have, what they won’t buy', () => {
    const world = worldOf();
    const no = (save, more) => deal(world, save, more).refused;
    expect(no(saveOf({}), buySword)).toBe('That comes to 2 crowns, 5 pennies: you have no money.');
    expect(no(saveOf({ crown: 2 }), buySword)).toMatch(/you are 5 pennies short/);
    const heavy = { buy: [{ item: 'anvil', qty: 1 }], total: 75 };
    expect(no(saveOf({ crown: 1 }), heavy)).toBe(
      "You can't carry all that: it would come to 90 lb, and 80 lb is the most you can lift."
    );
    expect(no(saveOf({ crown: 9 }), { buy: [{ item: 'sword', qty: 3 }], total: 1350 })).toBe(
      'Mag has only 2 of the sword.'
    );
    expect(no(saveOf({ crown: 9 }), { buy: [{ item: 'hat', qty: 1 }], total: 1 })).toMatch(
      /doesn't have that any more/
    );
    // Money, and what is worth too little to pay a coin for.
    const twig = saveOf({ copper: 5 }, [{ itemId: 'twig' }]);
    expect(no(twig, { sell: [{ entry: 'i1', qty: 1 }], total: 0 })).toMatch(/won't buy/);
    expect(no(twig, { sell: [{ entry: 'i2', qty: 1 }], total: 0 })).toBe("Mag won't buy the twig.");
    expect(no(twig, { sell: [{ entry: 'i9', qty: 1 }], total: 0 })).toBe("You don't have that.");
    // A bag with something in it, but not with that sold too.
    const bag = saveOf({}, [{ itemId: 'sack' }, { itemId: 'sword', where: 'i1' }]);
    expect(no(bag, { sell: [{ entry: 'i1', qty: 1 }], total: -2 })).toBe('Empty the sack first.');
    const both = [
      { entry: 'i1', qty: 1 },
      { entry: 'i2', qty: 1 },
    ];
    expect(deal(world, bag, { sell: both, total: -152 }).has).toEqual({
      penny: 15,
      copper: 2,
    });
  });

  test('refused with its reason: a fight, a shut shop, too far off, someone down or hostile', () => {
    const world = worldOf();
    const no = (more, w = world) => deal(w, saveOf({ crown: 3 }, [], more), buySword).refused;
    const combatants = { player: { side: 'player' }, x: { side: 'hostile', name: 'X' } };
    const fight = { round: 1, turn: 0, order: ['player', 'x'], combatants };
    expect(no({ fight })).toBe("You can't trade in a fight.");
    expect(no({ time: 22 * clock.HOUR })).toMatch(
      /^Mag is shut: they open in the morning, in about 10 hours\.$/
    );
    expect(no({ cell: { x: 12, y: 2 } })).toMatch(/closer to Mag \(within 6 squares\)/);
    expect(no({ figures: { mag: { down: 'out' } } })).toBe("Mag won't trade with you.");
    expect(no({}, worldOf({}, { side: 'hostile' }))).toBe("Mag won't trade with you.");
    expect(no({}, { ...worldOf(), currency: null })).toBe("Mag won't trade with you.");
    expect(no({}, { ...worldOf(), characters: {} })).toMatch(/aren't here/);
  });

  test('the page is sent the goods only near enough to deal, and never a document’s words', () => {
    const world = worldOf({
      stock: SHOP.stock.concat({ itemId: 'letter', qty: 1, restock: null }),
    });
    world.items = { ...ITEMS, letter: item('letter', 'document', 6, { text: 'Burn this.' }) };
    const save = saveOf({ penny: 4 }, [{ itemId: 'sword' }, { itemId: 'twig' }]);
    const view = (more = {}) =>
      trading.viewOf(world, { ...save, ...more }, world.characters.mag).shop;
    const shop = view();
    expect(shop).toMatchObject({
      kind: 'smithy',
      name: 'The Forge',
      open: true,
      till: 400,
      purse: 40,
      pays: { i2: 150 },
      coins: [{ name: 'crown', plural: 'crowns', value: 200 }, { value: 10 }, { value: 1 }],
    });
    expect(shop.stock.map((r) => [r.id, r.qty, r.price])).toEqual([
      ['sword', 2, 450],
      ['ale', 10, 3],
      ['anvil', 1, 75],
      ['gem', 1, 1350],
      ['letter', 1, 9],
    ]);
    expect(JSON.stringify(shop)).not.toContain('Burn this');
    const shut = { kind: 'smithy', name: 'The Forge', open: false, opens: expect.any(String) };
    expect(view({ cell: { x: 12, y: 2 } })).toEqual({
      kind: 'smithy',
      name: 'The Forge',
      open: true,
    });
    expect(Object.keys(view({ time: 0 })).sort()).toEqual(Object.keys(shut).sort());
  });

  test('what was sold to them is for sale: by its value, a soft thing too', () => {
    const world = worldOf();
    const soft = { name: 'a tin whistle', kind: 'other', value: 20, weight: 0, description: '' };
    const sold = deal(world, saveOf({ crown: 1 }, [{ soft }]), {
      sell: [{ entry: 'i2', qty: 1 }],
      total: -10,
    });
    const { stock } = trading.viewOf(world, sold.after, world.characters.mag).shop;
    const whistle = stock.find((r) => r.name === 'a tin whistle');
    expect(whistle).toMatchObject({ id: 'soft:1', price: 30, qty: 1 });
    const back = deal(world, sold.after, { buy: [{ item: 'soft:1', qty: 1 }], total: 30 });
    expect(back.has['a tin whistle']).toBe(1);
  });
});

test('an action is read only as the window sends it', () => {
  const good = { verb: 'trade', with: 'mag', buy: [{ item: 'ale', qty: 1 }], total: 3 };
  expect(trading.read({ ...good, extra: 1 })).toEqual({ ...good, sell: [] });
  for (const bad of [
    { ...good, with: 'a b' },
    { ...good, total: 1.5 },
    { ...good, total: undefined },
    { ...good, pay: '3' },
    { ...good, buy: [] },
    { ...good, buy: [{ item: 'ale', qty: 0 }] },
    { ...good, buy: [{ item: 'ale' }] },
    { ...good, buy: good.buy.concat(good.buy) },
    { ...good, sell: 'all' },
    { ...good, buy: Array.from({ length: 41 }, (_, i) => ({ item: `a${i}`, qty: 1 })) },
  ]) {
    expect(trading.read(bad)).toBeNull();
  }
});

test('a till holds change for anything up to it', () => {
  const world = {
    items: ITEMS,
    currency: {
      denominations: ['crown', 'penny', 'copper'].map((id) => ({ itemId: id, name: id })),
    },
  };
  for (let till = 0; till <= 650; till += 7) {
    const coins = trading.floatOf(world, till);
    expect(currency.amountOf(world, coins)).toBe(till);
    for (const amount of [1, 9, 10, 11, 199, till].filter((n) => n && n <= till)) {
      expect(currency.exchange(world, { have: coins, amount }).over).toBe(0);
    }
  }
});

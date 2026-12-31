'use strict';

/**
 * Buying in words and haggling by the rules (functions/loom-turn/trading.js;
 * planning/businesses.md §4.4, RB2 and RB3; L-784 / #1152): what INTERPRET read
 * matched to what a trader has, at the window's prices; what is talk and not a
 * deal; what they haven't got told by them, with nothing moved; one roll a day
 * for a discount that holds till midnight; and a sale the GM makes up for a
 * trader refused, where anyone else's stands. Pure, under both built-in systems.
 * The emulator suite is loom-trading-words-play.
 *
 * Run: cd tests && npx jest loom-trading-words.test
 */

const money = require('../functions/loom-turn/money-changes');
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
  'long-bow': item('long-bow', 'weapon', 40, { stackable: false, name: 'Long Bow' }),
  shortbow: item('shortbow', 'weapon', 20, { stackable: false, name: 'Shortbow' }),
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
    { itemId: 'long-bow', qty: 1, restock: 'weekly' },
    { itemId: 'shortbow', qty: 2, restock: 'weekly' },
  ],
  till: 400,
  services: [],
};

describe.each(Object.keys(BUILT_IN))('asked for in words under %s', (id) => {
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
  const ask = (world, save, verb, trade, more = {}) =>
    trading.typed(world, save, {
      verb,
      targets: ['mag'],
      params: { ...(trade ? { trade } : {}), ...more },
    });
  const run = (world, save, proposed, dice = () => 1) => evaluate(proposed, {}, save, dice, world);
  const amount = (world, save) => currency.amountOf(world, save.character.items);
  // Every die its highest: the best the dice can do.
  const best = (sides) => sides;

  describe('a deal', () => {
    test('"I\'ll take the shortbow" is the window\'s own deal, at its price', () => {
      const world = worldOf();
      const save = saveOf({ penny: 10 });
      const proposed = ask(world, save, 'trade', { buy: [{ item: 'the shortbow' }] });
      // Matched by name though the words aren't the item's id.
      expect(proposed).toEqual({
        verb: 'trade',
        targets: ['mag'],
        params: {
          with: 'mag',
          words: true,
          buy: [{ item: expect.any(String), qty: 1 }],
          sell: [],
          total: 30,
        },
      });
      expect(trading.saysOf(world, save, proposed.params)).toMatch(
        /^Buy .*Shortbow.* from Mag for 3 pennies$/
      );
      const r = run(world, save, proposed);
      expect(r.outcome).toBe('success');
      applyStateMutations(save, r.mutations);
      expect(amount(world, save)).toBe(70);
      expect(save.character.items.some((e) => e.itemId === 'shortbow')).toBe(true);
    });

    test('how many, both ways at once, and all of a thing', () => {
      const world = worldOf();
      const save = saveOf({ copper: 50 }, [{ itemId: 'ale', qty: 4 }]);
      const { params } = ask(world, save, 'trade', {
        buy: [{ item: 'shortbow', qty: 1 }],
        sell: [{ item: 'ales', qty: 'all' }],
      });
      expect(params).toMatchObject({ sell: [{ entry: 'i2', qty: 4 }], total: 26 });
    });

    test('a plain "buy" that names the thing is one too', () => {
      const world = worldOf();
      const save = saveOf({ copper: 50 });
      expect(
        trading.typed(world, save, { verb: 'buy', targets: ['mag', 'shortbow'], params: {} }).params
      ).toMatchObject({ total: 30 });
      // Aimed at nobody: the trader in sight.
      expect(
        trading.typed(world, save, { verb: 'buy', targets: [], params: { item: 'ale', qty: 2 } })
      ).toMatchObject({ verb: 'trade', targets: ['mag'], params: { total: 6 } });
    });

    test('a name that fits two things, or none, is asked about, and spends nothing', () => {
      const world = worldOf();
      const save = saveOf({ penny: 10 });
      const which = run(world, save, ask(world, save, 'trade', { buy: [{ item: 'bow' }] }));
      // "bow" is a word of the Long Bow alone: no question.
      expect(which.outcome).toBe('success');
      const it = run(world, save, ask(world, save, 'trade', { buy: [{ item: 'it' }] }));
      expect(it).toMatchObject({
        outcome: 'blocked',
        plain: true,
        ask: 'What do you want to buy from Mag? Name it.',
        mutations: [],
      });
      const two = worldOf();
      two.items = { ...ITEMS, shortbow: { ...ITEMS.shortbow, name: 'Short Bow' } };
      expect(run(two, save, ask(two, save, 'trade', { buy: [{ item: 'bow' }] }))).toMatchObject({
        plain: true,
        ask: expect.stringMatching(/^Which do you mean: the .* or the .*\?$/),
        mutations: [],
      });
    });

    test("what they haven't got, or can't do, is told by the trader; nothing moves", () => {
      const world = worldOf();
      const save = saveOf({ copper: 5 }, [{ itemId: 'twig' }]);
      const no = (trade) => {
        const was = clone(save);
        const r = run(world, save, ask(world, save, 'trade', trade));
        expect(r).toMatchObject({ outcome: 'blocked', mutations: [], trade: { with: 'mag' } });
        expect(r.plain).toBeUndefined();
        expect(save).toEqual(was);
        expect(trading.narrateSection(world, r)).toMatch(/^NO DEAL with Mag/);
        return r.constraints[0];
      };
      expect(no({ buy: [{ item: 'halberd' }] })).toBe('Mag has no halberd to sell.');
      expect(no({ buy: [{ item: 'shortbow', qty: 3 }] })).toMatch(/^Mag has only 2 of/);
      expect(no({ buy: [{ item: 'shortbow' }] })).toMatch(/you are 2 pennies, 5 coppers short/);
      expect(no({ sell: [{ item: 'halberd' }] })).toBe('You have no halberd to sell.');
      expect(no({ sell: [{ item: 'twig' }] })).toMatch(/^Mag won't buy/);
      save.time = 3 * clock.HOUR;
      expect(no({ buy: [{ item: 'ale' }] })).toMatch(/^Mag is shut/);
    });

    test('too far off, or in a fight, it is turned down plainly', () => {
      const world = worldOf();
      const far = saveOf({ copper: 50 }, [], { cell: { x: 13, y: 2 } });
      expect(
        run(world, far, ask(world, far, 'trade', { buy: [{ item: 'halberd' }] }))
      ).toMatchObject({
        outcome: 'blocked',
        plain: true,
        constraints: [expect.not.stringMatching(/halberd/)],
      });
    });
  });

  describe("what isn't a deal", () => {
    test('asking is talk; paying one who keeps no shop is left to the story', () => {
      const world = worldOf();
      const save = saveOf({ copper: 50 });
      expect(ask(world, save, 'ask', null)).toBeNull();
      // Called a trade, with nothing named.
      expect(ask(world, save, 'trade', { buy: [] })).toMatchObject({
        verb: 'ask',
        targets: ['mag'],
      });
      const plain = worldOf();
      delete plain.characters.mag.business;
      expect(ask(plain, save, 'trade', { buy: [{ item: 'ale' }] }, { pays: true })).toEqual({
        verb: 'pay',
        targets: ['mag'],
        params: { pays: true },
      });
      expect(ask(plain, save, 'buy', null)).toBeNull();
      // Haggling with them is a check, as it was, with nothing slipped in.
      expect(ask(plain, save, 'haggle', null, { with: 'mag', check: { skill: 'x' } })).toEqual({
        verb: 'haggle',
        targets: ['mag'],
        params: { check: { skill: 'x' } },
      });
    });

    test('the GM is told what a trader has only when they are spoken to', () => {
      const world = worldOf();
      const save = saveOf({ copper: 50 });
      const asked = trading.waresSection(world, save, ['mag'], 'mag');
      expect(asked).toContain('Never narrate a sale they do not state');
      expect(asked).toContain('Shortbow, 3 pennies each (2)');
      expect(asked).toMatch(/50% of what they are worth, and have 2 crowns to pay with/);
      expect(trading.waresSection(world, save, ['mag'], null)).not.toContain('Shortbow');
      expect(trading.waresSection(world, save, [], 'mag')).toBe('');
    });
  });

  describe('haggling', () => {
    const haggle = { verb: 'haggle', targets: ['mag'], params: { with: 'mag', words: true } };
    const priceOf = (world, save) =>
      trading.viewOf(world, save, world.characters.mag).shop.stock.find((r) => r.name === 'sword');

    test("in words it is the window's own, by the system's check", () => {
      const world = worldOf();
      const save = saveOf({});
      expect(ask(world, save, 'haggle', null, { check: { skill: 'x' } })).toEqual(haggle);
      const { shop } = trading.viewOf(world, save, world.characters.mag);
      expect(shop.haggle).toEqual({ check: expect.any(String) });
      expect(trading.interpretSection(world, save)).toContain('"haggle"');
    });

    test('won, it comes off every price until midnight, once, and through a sale', () => {
      const world = worldOf();
      const save = saveOf({ crown: 5 });
      const r = run(world, save, haggle, best);
      expect(r.outcome).toBe('success');
      expect(r.roll.success).toBe(true);
      const { off } = r.trade.haggle;
      expect([10, 20]).toContain(off);
      expect(r.constraints).toEqual([
        `Mag takes ${off}% off everything they sell you until midnight.`,
      ]);
      const till = clone(save.time);
      applyStateMutations(save, r.mutations);
      expect(save.time).toBe(till); // it takes no time of its own
      const cheaper = Math.round(450 * (1 - off / 100));
      expect(priceOf(world, save)).toMatchObject({ price: cheaper, was: 450 });
      // Not twice.
      expect(run(world, save, haggle, best)).toMatchObject({
        outcome: 'blocked',
        constraints: ['You have haggled with Mag already today.'],
        mutations: [],
      });
      // In words, at the lower price, which then stands.
      const deal = ask(world, save, 'trade', { buy: [{ item: 'sword' }] });
      expect(deal.params.total).toBe(cheaper);
      const bought = run(world, save, deal);
      expect(bought.outcome).toBe('success');
      applyStateMutations(save, bought.mutations);
      expect(priceOf(world, save)).toMatchObject({ price: cheaper });
      // One second to midnight, and after it.
      const day = save.time - (save.time % clock.DAY);
      expect(
        shops.haggledOn(world, { ...save, time: day + clock.DAY - 1 }, world.characters.mag)
      ).toEqual({ discount: off / 100 });
      const next = { ...save, time: day + clock.DAY + 12 * clock.HOUR };
      expect(priceOf(world, next)).toMatchObject({ price: 450 });
      expect(priceOf(world, next).was).toBeUndefined();
      expect(run(world, next, haggle, best).outcome).toBe('success');
    });

    test("lost, the prices stand, and that was the day's try", () => {
      const world = worldOf();
      const save = saveOf({});
      const r = run(world, save, haggle, () => 1);
      expect(r).toMatchObject({ outcome: 'failure', trade: { haggle: { off: 0 } } });
      applyStateMutations(save, r.mutations);
      expect(priceOf(world, save).price).toBe(450);
      expect(trading.viewOf(world, save, world.characters.mag).shop.haggle).toEqual({ off: 0 });
      expect(run(world, save, haggle, best).outcome).toBe('blocked');
    });

    test('where the system has none, there is no button and no roll', () => {
      const world = worldOf();
      world.system = clone(world.system);
      world.system.modules.trade = { haggle: null };
      const save = saveOf({});
      expect(trading.viewOf(world, save, world.characters.mag).shop.haggle).toBeUndefined();
      expect(run(world, save, haggle, best).constraints).toEqual([
        "Mag's prices are what they are.",
      ]);
    });
  });

  describe('a sale the GM makes up', () => {
    const paid = {
      from: 'player',
      to: 'mag',
      coins: { copper: 4 },
      by: 'agreed',
      reason: 'the ale',
    };
    const settle = (world, save, change, more = {}) =>
      money.apply(world, save, [change], { present: ['mag'], mark: true, goods: true, ...more });

    test('is refused for a trader, with a line; not for anyone else, nor for no goods', () => {
      const save = saveOf({ copper: 50 });
      const trader = settle(worldOf(), save, paid);
      expect(trader.unpaid).toBe(true);
      expect(JSON.stringify(trader)).toContain('You keep your money: buy from Mag');
      const plain = worldOf();
      delete plain.characters.mag.business;
      expect(settle(plain, save, paid).unpaid).toBeFalsy();
      // Paying a trader for something that isn't goods: a room, a favour.
      expect(settle(worldOf(), save, paid, { goods: false }).unpaid).toBeFalsy();
      // A fine or a robbery is no sale.
      expect(settle(worldOf(), save, { ...paid, by: 'law' }).unpaid).toBeFalsy();
      // Named to nobody, but spoken to them.
      const { to, ...nobody } = paid;
      void to;
      expect(settle(worldOf(), save, nobody, { talkingTo: 'mag' }).unpaid).toBe(true);
    });
  });
});

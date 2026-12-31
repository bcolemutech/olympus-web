'use strict';

/**
 * Shops in a game (planning/businesses.md §4.3; L-782 / #1150): what a trader
 * has left by the save's clock, what never comes back, an author's later
 * change, when they are open, who would trade, and what the page and the GM
 * are told. Pure, under the d20 and the dice-pool built-ins and with the
 * module off. The emulator suite is loom-shops-play.
 *
 * Run: cd tests && npx jest loom-shops
 */

const shops = require('../functions/loom-modules/trade/shops');
const business = require('../functions/loom-canon/business');
const placed = require('../functions/loom-modules/items/placed');
const itemChanges = require('../functions/loom-turn/item-changes');
const { withFigures } = require('../functions/loom-modules/combat/figures');
const { applyStateMutations, makeSave } = require('../functions/loom-models');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const clock = require('../functions/loom-canon/clock');
const { gridMap } = require('./helpers/grid');

const D20 = BUILT_IN['d20-fantasy'];
const POOL = BUILT_IN['pool-scifi'];
const at = (day, hour, minute = 0) => (day - 1) * clock.DAY + hour * clock.HOUR + minute * 60;

const item = (id, kind, value, more = {}) => ({
  id,
  name: id,
  kind,
  description: '',
  value,
  weight: 1,
  stackable: false,
  ...more,
});
const SHOP = {
  kind: 'tavern',
  name: 'The Rat',
  stock: [
    { itemId: 'ale', qty: 10, restock: 'daily' },
    { itemId: 'sword', qty: 2, restock: 'weekly' },
    { itemId: 'crown', qty: 1, restock: null },
  ],
  till: 100,
  services: [],
};
const STALL = { ...SHOP, name: undefined, kind: 'market', stock: SHOP.stock.slice(0, 1) };
delete STALL.name;

const worldOf = (system, shop = SHOP) => {
  const map = gridMap({
    id: 'bm',
    name: 'A square',
    width: 6,
    height: 6,
    entries: [{ id: 'in', x: 0, y: 0 }],
    exits: [],
    features: [],
    generic: { kind: 'market' },
    figures: [
      {
        id: 'stall',
        name: 'Stallholder',
        side: 'neutral',
        statBlock: { attributes: {} },
        cells: [{ x: 3, y: 3 }],
        business: STALL,
      },
    ],
  });
  const place = (id) => ({
    id,
    name: id,
    kind: 'market',
    locationId: 'port',
    battleMap: { mapId: 'bm' },
  });
  return {
    id: 'w',
    system,
    items: {
      copper: item('copper', 'coin', 1, { stackable: true }),
      ale: item('ale', 'consumable', 2, { stackable: true }),
      sword: item('sword', 'weapon', 300),
      crown: item('crown', 'treasure', 900, { unique: true }),
      rope: item('rope', 'tool', 5),
    },
    currency: { denominations: [{ itemId: 'copper', name: 'copper', plural: 'coppers' }] },
    locations: { port: { id: 'port', name: 'Port', geo: { kind: 'settlement' } } },
    places: { north: place('north'), south: place('south') },
    characters: { odo: { id: 'odo', name: 'Odo', locationId: 'port', business: shop } },
    battleMaps: { bm: map },
  };
};

describe.each([
  ['d20-fantasy', D20],
  ['pool-scifi', POOL],
])('stock and till under %s', (id, system) => {
  const world = worldOf(system);
  const { odo } = world.characters;
  const START = at(1, 12);
  const has = (save, w = world) =>
    Object.fromEntries(
      shops.stateOf(w, save, w.characters.odo).stock.map((e) => [e.itemId || e.soft.name, e.qty])
    );
  const till = (save) => shops.stateOf(world, save, odo).till;
  // A deal done in a save, at its time.
  const dealt = (save, change, w = world, person = odo) => {
    const next = JSON.parse(JSON.stringify(save));
    return applyStateMutations(next, [shops.deal(w, save, person, change)]);
  };
  const later = (save, seconds) => ({ ...save, time: save.time + seconds });
  const emptied = () =>
    dealt(
      { time: START },
      {
        out: [
          { id: 'ale', qty: 10 },
          { id: 'sword', qty: 1 },
          { id: 'crown', qty: 1 },
        ],
        into: [
          { itemId: 'rope', qty: 1 },
          { soft: { name: 'a tin whistle' }, qty: 2 },
        ],
        money: -60,
      }
    );

  test('until someone deals they have what canon says, and looking writes nothing', () => {
    const save = { time: START };
    expect(has(save)).toEqual({ ale: 10, sword: 2, crown: 1 });
    expect(till(save)).toBe(100);
    expect(save).toEqual({ time: START });
    // An author's change reaches them at once.
    const changed = worldOf(system, { ...SHOP, stock: SHOP.stock.slice(0, 1), till: 5 });
    expect(has(save, changed)).toEqual({ ale: 10 });
  });

  test('a deal is this save’s alone', () => {
    const one = emptied();
    expect(has(one)).toEqual({ sword: 1, rope: 1, 'a tin whistle': 2 });
    expect(till(one)).toBe(40);
    expect(has({ time: START })).toEqual({ ale: 10, sword: 2, crown: 1 });
    expect(shops.problemsOf(one)).toEqual([]);
    // It is kept as a save keeps things, and checked.
    const kept = makeSave({
      ownerUid: 'u',
      worldId: 'w',
      name: 'n',
      character: { name: 'Tam' },
      businesses: one.businesses,
    });
    expect(kept.businesses).toEqual(one.businesses);
  });

  test('a day brings back what is daily and the till; a week, the rest; a unique item, never', () => {
    const save = emptied();
    expect(has(later(save, clock.DAY - 1))).toEqual({ sword: 1, rope: 1, 'a tin whistle': 2 });
    const day = later(save, clock.DAY);
    expect(has(day)).toEqual({ ale: 10, sword: 1, rope: 1, 'a tin whistle': 2 });
    expect(till(day)).toBe(100);
    expect(has(later(save, shops.WEEK - 1)).sword).toBe(1);
    // What was sold to them has moved on.
    expect(has(later(save, shops.WEEK))).toEqual({ ale: 10, sword: 2 });
    expect(has(later(save, 10 * shops.WEEK))).toEqual({ ale: 10, sword: 2 });
  });

  test('looking in between changes nothing; a deal starts the day again only once it ran out', () => {
    let save = emptied();
    // Half a day on, another deal: the day still counts from the first.
    save = dealt(later(save, clock.DAY / 2), { out: [{ id: 'sword', qty: 1 }] });
    expect(has(later(save, clock.DAY / 2)).ale).toBe(10);
    expect(has(later(save, shops.WEEK - clock.DAY / 2))).toEqual({ ale: 10, sword: 2 });
    // Three days on, ale again: it is back a day after that, the sword still by the first week.
    save = dealt(later(save, 2.5 * clock.DAY), { out: [{ id: 'ale', qty: 4 }] });
    expect(has(later(save, clock.DAY - 1)).ale).toBe(6);
    expect(has(later(save, clock.DAY)).ale).toBe(10);
    expect(has(later(save, 4 * clock.DAY - 1)).sword).toBeUndefined();
    expect(has(later(save, 4 * clock.DAY)).sword).toBe(2);
  });

  test('a unique item is gone for good, through later deals, unless sold back', () => {
    let save = emptied();
    save = dealt(later(save, 2 * shops.WEEK), { out: [{ id: 'ale', qty: 1 }] });
    expect(has(later(save, 2 * shops.WEEK))).toEqual({ ale: 10, sword: 2 });
    save = dealt(save, { into: [{ itemId: 'crown', qty: 1 }], money: -90 });
    expect(has(later(save, shops.WEEK)).crown).toBe(1);
  });

  test('more than they have, of a thing or of money, is no deal', () => {
    const save = { time: START };
    const no = (change) => expect(shops.deal(world, save, odo, change)).toBeNull();
    no({ out: [{ id: 'sword', qty: 3 }] });
    no({ out: [{ id: 'rope', qty: 1 }] });
    no({ out: [{ id: 'ale', qty: 0 }] });
    no({ money: -101 });
    expect(shops.deal(world, save, odo, { money: -100 }).value.till).toBe(0);
  });

  test('more ale sold to them stays till the week is out', () => {
    const save = dealt({ time: START }, { into: [{ itemId: 'ale', qty: 5 }] });
    expect(has(later(save, clock.DAY)).ale).toBe(15);
    expect(has(later(save, shops.WEEK)).ale).toBe(10);
  });

  test('an author’s later change reaches a shop dealt with when it restocks', () => {
    const save = emptied();
    const changed = worldOf(system, {
      ...SHOP,
      till: 500,
      stock: [
        { itemId: 'ale', qty: 20, restock: 'daily' },
        { itemId: 'rope', qty: 3, restock: 'weekly' },
      ],
    });
    expect(has(later(save, clock.HOUR), changed)).toEqual({
      sword: 1,
      rope: 1,
      'a tin whistle': 2,
    });
    expect(has(later(save, clock.DAY), changed)).toMatchObject({ ale: 20, sword: 1, rope: 1 });
    expect(has(later(save, shops.WEEK), changed)).toEqual({ ale: 20, rope: 3 });
    // An item gone from the catalog is gone from the shelf.
    delete changed.items.sword;
    expect(has(later(save, clock.HOUR), changed).sword).toBeUndefined();
  });

  test('a stallholder on a map two places share has stock of their own in each', () => {
    const standing = (placeId) => ({
      time: START,
      location: 'port',
      placeId,
      mapId: 'bm',
      cell: { x: 0, y: 0 },
    });
    const seen = withFigures(world, standing('north'));
    const stall = seen.characters['fig-stall'];
    expect(stall.business).toEqual(STALL);
    const save = dealt(standing('north'), { out: [{ id: 'ale', qty: 7 }] }, seen, stall);
    expect(Object.keys(save.businesses)).toEqual(['north:fig-stall']);
    expect(shops.stateOf(seen, save, stall).stock).toEqual([{ id: 'ale', itemId: 'ale', qty: 3 }]);
    const south = { ...save, placeId: 'south' };
    expect(shops.stateOf(seen, south, stall).stock[0].qty).toBe(10);
  });

  test('who would trade: not the hostile, the down or the fled, nor where there is no trade', () => {
    const trades = (person, save = {}, w = world) => shops.tradesNow(w, save, person);
    expect(trades(odo)).toBe(true);
    expect(trades({ ...odo, side: 'neutral' })).toBe(true);
    expect(trades({ ...odo, side: 'hostile' })).toBe(false);
    for (const down of ['dead', 'out', 'dying']) {
      expect(trades(odo, { figures: { odo: { down } } })).toBe(false);
    }
    const fled = { figures: { odo: { gone: 'fled' } } };
    expect(trades(odo, fled)).toBe(false);
    expect(trades(withFigures(world, fled).characters.odo, fled)).toBe(false);
    expect(trades({ id: 'nan', name: 'Nan' })).toBe(false);
    expect(trades(odo, {}, { ...world, currency: null })).toBe(false);
    const off = { ...system, modules: { ...system.modules, trade: false } };
    expect(trades(odo, {}, { ...world, system: off })).toBe(false);
    // Turned hostile in this save.
    const turned = { sides: { odo: 'hostile' } };
    expect(shops.viewOf(world, turned, withFigures(world, turned).characters.odo)).toEqual({});
  });

  test('a unique item for sale is the trader’s: the GM can’t hand it out', () => {
    const save = { time: START, character: { items: [] } };
    expect(placed.uniquesIn(world, save).get('crown')).toEqual({ shop: odo });
    const given = itemChanges.apply(
      world,
      JSON.parse(JSON.stringify(save)),
      [{ change: 'add', item: 'crown', qty: 1, reason: 'a gift' }],
      { present: ['odo'] }
    );
    expect(given.accepted).toEqual([]);
    expect(given.refused[0].why).toMatch(/there is one, and it is elsewhere/);
    // Sold, it is with whoever bought it.
    expect(placed.uniquesIn(world, emptied()).has('crown')).toBe(false);
    // One who fled keeps what they left.
    const fled = { ...save, figures: { odo: { gone: 'fled' } } };
    expect(placed.uniquesIn(withFigures(world, fled), fled).has('crown')).toBe(true);
  });
});

describe('hours (BU4)', () => {
  const TAVERN = { open: 10, close: 2 };
  const DAY = { open: 8, close: 18 };

  test('a tavern open 10–02 is open at 01:00 and shut at 03:00', () => {
    expect(shops.openAt(TAVERN, at(2, 1))).toBe(true);
    expect(shops.openAt(TAVERN, at(2, 3))).toBe(false);
    expect(shops.openAt(TAVERN, at(2, 2))).toBe(false);
    expect(shops.openAt(TAVERN, at(2, 10))).toBe(true);
    expect(shops.openAt(TAVERN, at(2, 9, 59))).toBe(false);
    expect(shops.nextOpening(TAVERN, at(2, 3))).toBe(at(2, 10));
  });

  test('by day, dawn to dusk, always, and until midnight', () => {
    expect([7, 8, 17, 18].map((h) => shops.openAt(DAY, at(1, h)))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect([4, 5, 19, 20].map((h) => shops.openAt('dawn-dusk', at(3, h)))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect([0, 12, 23].every((h) => shops.openAt({ open: 0, close: 24 }, at(1, h)))).toBe(true);
    expect([17, 18, 23, 0].map((h) => shops.openAt({ open: 18, close: 0 }, at(4, h)))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    // After closing, it is tomorrow.
    expect(shops.nextOpening(DAY, at(1, 18))).toBe(at(2, 8));
    expect(shops.nextOpening('dawn-dusk', at(1, 23))).toBe(at(2, 5));
  });

  test('the page is told open or shut and when it opens, never the stock or till', () => {
    const view = (time, more = {}) => {
      const world = worldOf(D20, { ...SHOP, ...more });
      return shops.viewOf(world, { time }, world.characters.odo).shop;
    };
    expect(view(at(1, 12))).toEqual({ kind: 'tavern', name: 'The Rat', open: true });
    expect(view(at(2, 3))).toEqual({
      kind: 'tavern',
      name: 'The Rat',
      open: false,
      opens: 'in the morning, in about 7 hours',
    });
    // Already morning: how long is enough.
    expect(view(at(2, 9, 30)).opens).toBe('in about 30 minutes');
    expect(view(at(1, 21), { hours: 'dawn-dusk' }).opens).toBe('at dawn, in about 8 hours');
    expect(view(at(1, 18), { hours: DAY }).opens).toBe('in the morning, in about 14 hours');
  });

  test('the GM is told, by the time the turn leaves it', () => {
    const world = worldOf(D20);
    const { odo } = world.characters;
    const save = { time: at(1, 12) };
    expect(shops.lineFor(world, save, odo)).toBe('Keeps a tavern (The Rat): open now.');
    expect(shops.lineFor(world, save, odo, at(2, 3))).toMatch(
      /^Keeps a tavern \(The Rat\): SHUT now, and opens in the morning, .* sell nothing/
    );
    const { peopleSection } = require('../functions/loom-turn/people');
    expect(peopleSection(world, save, save, ['odo'], at(2, 3))).toMatch(/- odo: Odo\. .*SHUT now/);
  });
});

test('a save’s records are checked', () => {
  const good = { stock: [], till: 0, sold: { crown: 1 }, restockedAt: { daily: 0, weekly: 0 } };
  const ok = (r) => shops.problemsOf({ businesses: { odo: r } }).length === 0;
  expect(ok(good)).toBe(true);
  expect(ok({ ...good, till: -1 })).toBe(false);
  expect(ok({ ...good, restockedAt: 5 })).toBe(false);
  expect(ok({ ...good, stock: [{ id: 'ale', itemId: 'ale', qty: 0 }] })).toBe(false);
  expect(shops.problemsOf({ businesses: [] })).toHaveLength(1);
  expect(shops.problemsOf({})).toEqual([]);
  expect(business.hoursOf(SHOP)).toEqual({ open: 10, close: 2 });
});

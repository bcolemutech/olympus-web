'use strict';

/**
 * Traders in canon (planning/businesses.md §4.1, §4.2, §4.6; L-781 / #1149):
 * the trade module's settings, what won't do in a shop, prices, defaults from
 * the world's own catalog, and the grading criteria. Pure, under the d20 and
 * the dice-pool built-ins and with the module off. The emulator suite is
 * cartographer-mcp-business (the tool).
 *
 * Run: cd tests && npx jest loom-business
 */

const business = require('../functions/loom-canon/business');
const trade = require('../functions/loom-modules/trade/settings');
const placed = require('../functions/loom-modules/items/placed');
const { BUILT_IN, validateSystem } = require('../functions/loom-canon/systems');
const { CRITERIA, WEIGHTS, LAYER_CHECKS } = require('../functions/loom-canon/grading');

const copy = (v) => JSON.parse(JSON.stringify(v));
const D20 = BUILT_IN['d20-fantasy'];
const POOL = BUILT_IN['pool-scifi'];
const withTrade = (system, settings) => ({
  ...copy(system),
  modules: { ...copy(system.modules), trade: settings },
});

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
const CATALOG = {
  copper: item('copper', 'coin', 1, { stackable: true }),
  penny: item('penny', 'coin', 10, { stackable: true }),
  sword: item('sword', 'weapon', 300, { slot: 'main-hand' }),
  mail: item('mail', 'armour', 900, { slot: 'body' }),
  hammer: item('hammer', 'tool', 15),
  ale: item('ale', 'consumable', 2, { stackable: true }),
  salve: item('salve', 'consumable', 40, {
    stackable: true,
    use: { restore: { health: '2' } },
  }),
  wool: item('wool', 'trade-goods', 20, { stackable: true }),
  crown: item('crown', 'treasure', 5000, { unique: true }),
  pebble: item('pebble', 'other', 0),
  old: item('old', 'tool', 5, { retired: true }),
};
const MONEY = {
  denominations: [
    { itemId: 'penny', name: 'penny', plural: 'pennies' },
    { itemId: 'copper', name: 'copper', plural: 'coppers' },
  ],
  starting: 0,
};
const place = (id, kind, more = {}) => ({ id, name: id, kind, locationId: 'port', ...more });
const person = (id, more = {}) => ({ id, name: id, locationId: 'port', ...more });
const port = (id, links, geo = {}) => ({
  id,
  name: id,
  geo: { kind: 'settlement', population: 500, x: 0, y: 0, links, ...geo },
  connections: Object.keys(links),
});

const worldOf = (system, more = {}) => ({
  id: 'w',
  status: 'draft',
  system,
  items: copy(CATALOG),
  currency: MONEY,
  // port –sea– isle –sea– cape; port –road– mill.
  locations: {
    port: port('port', { isle: 'sea', mill: 'road' }),
    isle: port('isle', { port: 'sea', cape: 'sea' }),
    cape: port('cape', { isle: 'sea' }),
    mill: port('mill', { port: 'road' }),
  },
  places: {
    inn: place('inn', 'Inn'),
    forge: place('forge', 'smithy'),
    chapel: place('chapel', 'chapel'),
    square: place('square', 'market', { battleMap: { mapId: 'bm' } }),
    gate: place('gate', 'gate'),
  },
  characters: {
    odo: person('odo', { placeId: 'inn' }),
    mag: person('mag', { placeId: 'gate', types: ['crafter'] }),
    nan: person('nan', { placeId: 'gate' }),
  },
  battleMaps: {
    bm: {
      id: 'bm',
      name: 'The square',
      width: 5,
      height: 5,
      figures: [{ id: 'stall', name: 'Stallholder', side: 'neutral', cells: [{ x: 1, y: 1 }] }],
    },
  },
  lore: {},
  factions: {},
  regions: {},
  ...more,
});
const who = (world, id) => ({ character: world.characters[id] });
const stallOf = (world) => ({ map: world.battleMaps.bm, group: world.battleMaps.bm.figures[0] });
const SHOP = {
  kind: 'smithy',
  stock: [{ itemId: 'sword', qty: 2, restock: 'weekly' }],
  till: 500,
  services: [],
};

describe('the trade module’s settings (RB15)', () => {
  test.each([
    ['d20-fantasy', 'Persuasion'],
    ['pool-scifi', 'Persuade'],
  ])('%s buys at half, haggles by %s, and wants a bed in town', (id, skill) => {
    expect(validateSystem(copy(BUILT_IN[id]))).toMatchObject({ errors: [], warnings: [] });
    expect(trade.settingsOf(BUILT_IN[id])).toEqual({
      buyShare: 0.5,
      haggle: {
        check: { skill },
        dc: 'Moderate',
        discounts: {
          criticalSuccess: 0.2,
          success: 0.1,
          successAtCost: 0.1,
          failure: 0,
          criticalFailure: 0,
        },
      },
      bedInTown: true,
    });
  });

  test('left out, the defaults with no haggling; false, off', () => {
    expect(trade.settingsOf({})).toEqual({ buyShare: 0.5, haggle: null, bedInTown: true });
    expect(trade.settingsOf(withTrade(D20, false))).toBeNull();
    expect(validateSystem(withTrade(D20, false)).errors).toEqual([]);
    expect(trade.settingsOf(withTrade(POOL, { buyShare: 0, bedInTown: false }))).toMatchObject({
      buyShare: 0,
      bedInTown: false,
    });
  });

  test('what won’t do is named', () => {
    const wrong = (settings) => validateSystem(withTrade(D20, settings)).errors.join(' ');
    expect(wrong([])).toMatch(/must be the trade module's settings/);
    expect(wrong({ tax: 1 })).toMatch(/"tax" isn't a trade setting/);
    expect(wrong({ buyShare: 2 })).toMatch(/buyShare must be a share/);
    expect(wrong({ bedInTown: 'yes' })).toMatch(/bedInTown must be true or false/);
    expect(wrong({ haggle: { check: { skill: 'Persuade' }, dc: 'Tough' } })).toMatch(
      /"Persuade" isn't one of the system's skills.*dc must be a rung/
    );
    expect(wrong({ haggle: { check: {}, dc: 'Hard' } })).toMatch(/\{ skill \} or \{ attribute \}/);
    expect(
      wrong({
        haggle: { check: { attribute: 'CHA' }, dc: 'Hard', discounts: { success: 1, luck: 0.1 } },
      })
    ).toMatch(/discounts\.success must be a share.*"luck" isn't a degree/);
  });
});

describe.each([
  ['d20-fantasy', D20],
  ['pool-scifi', POOL],
])('a shop under %s', (id, system) => {
  const world = worldOf(system);
  const wrong = (change, holder = who(world, 'odo')) =>
    business.validate(world, system, { ...SHOP, ...change }, holder).join(' ');

  test('one that will do', () => {
    expect(wrong({})).toBe('');
    expect(
      wrong({
        kind: 'tavern',
        name: 'The Drowned Rat',
        markup: 1.5,
        buyShare: 0.25,
        hours: { open: 10, close: 2 },
        services: [
          { id: 'room', kind: 'room', label: 'A room', price: 10 },
          {
            id: 'heal',
            kind: 'healing',
            label: 'Healing',
            price: 40,
            use: {
              restore: { [system.sheet.resources[0].id]: '4' },
              clears: [system.sheet.conditions[0].id],
            },
          },
          { id: 'whet', kind: 'job', label: 'Sharpen a blade', price: 1, rule: 'It is keen.' },
          { id: 'isle', kind: 'passage', label: 'Passage to Isle', price: 30, to: 'isle' },
        ],
      })
    ).toBe('');
  });

  test('stock: coins, unknown and retired items, and prices that aren’t whole', () => {
    const row = (more) => wrong({ stock: [{ itemId: 'sword', qty: 1, restock: null, ...more }] });
    expect(row({ itemId: 'copper' })).toMatch(/copper is money, not something to sell/);
    expect(row({ itemId: 'spoon' })).toMatch(/no item "spoon"/);
    expect(row({ itemId: 'old' })).toMatch(/no item "old"/);
    for (const price of [1.5, 0, -2]) expect(row({ price })).toMatch(/price must be a whole/);
    expect(row({ qty: 0 })).toMatch(/qty must be a whole number/);
    expect(row({ restock: 'yearly' })).toMatch(/restock must be daily or weekly, or null/);
    expect(row({ itemId: 'pebble' })).toMatch(/pebble is worth nothing/);
    expect(row({ itemId: 'pebble', price: 3 })).toBe('');
    expect(row({ itemId: 'crown', restock: 'weekly' })).toMatch(/it never restocks/);
    expect(row({ itemId: 'crown', qty: 2 })).toMatch(/there is one crown/);
    expect(wrong({ stock: SHOP.stock.concat(SHOP.stock) })).toMatch(/sword is listed twice/);
  });

  test('the rest: kind, till, markup, share, hours', () => {
    expect(wrong({ kind: 'bank' })).toMatch(/kind must be one of market, tavern/);
    expect(wrong({ colour: 'red' })).toMatch(/"colour" isn't part of a business/);
    expect(wrong({ till: 2.5 })).toMatch(/till must be a whole amount/);
    expect(wrong({ markup: 0 })).toMatch(/markup must be/);
    expect(wrong({ buyShare: 1.1 })).toMatch(/buyShare must be/);
    expect(wrong({ hours: 'dawn-dusk' })).toBe('');
    expect(wrong({ hours: { open: 0, close: 24 } })).toBe('');
    expect(wrong({ hours: { open: 8, close: 8 } })).toMatch(/same hour/);
    expect(wrong({ hours: { open: 8.5, close: 18 } })).toMatch(/whole hours/);
  });

  test('services: what each kind needs', () => {
    const one = (more, holder) =>
      wrong({ services: [{ id: 's', kind: 'room', label: 'S', price: 5, ...more }] }, holder);
    expect(one({ price: 2.5 })).toMatch(/price must be a whole/);
    expect(one({ kind: 'haircut' })).toMatch(/kind must be one of/);
    expect(one({ to: 'isle' })).toMatch(/"to" isn't part of a room/);
    expect(one({ kind: 'job' })).toMatch(/rule must be/);
    expect(one({ kind: 'healing' })).toMatch(/use must say what it does/);
    expect(one({ kind: 'healing', use: { restore: { mana: '3' } } })).toMatch(/"mana" isn't one/);
    expect(one({ kind: 'healing', use: { clears: ['hiccups'] } })).toMatch(
      /no condition "hiccups"/
    );
    expect(one({ kind: 'healing', use: { effect: {} } })).toMatch(/must say what it does/);
    // Passage: by sea, in one leg or several, from where they are.
    expect(one({ kind: 'passage', to: 'cape' })).toBe('');
    expect(one({ kind: 'passage', to: 'mill' })).toMatch(/no sea route reaches mill from port/);
    expect(one({ kind: 'passage', to: 'port' })).toMatch(/they are at port already/);
    expect(one({ kind: 'passage', to: 'moon' })).toMatch(/no place on the map/);
    expect(one({ kind: 'passage', to: 'isle' }, stallOf(world))).toBe('');
    expect(one({ kind: 'passage', to: 'isle' }, { character: { id: 'x' } })).toMatch(
      /at no place on the map/
    );
  });

  test('a world with no money, or whose rules leave trade off, has no shops', () => {
    const poor = worldOf(system, { currency: null });
    expect(business.isOn(world)).toBe(true);
    expect(business.isOn(poor)).toBe(false);
    expect(business.validate(poor, system, SHOP, who(poor, 'odo'))).toEqual([
      expect.stringMatching(/no money.*set_currency/),
    ]);
    const off = withTrade(system, false);
    expect(business.isOn(worldOf(off))).toBe(false);
    expect(business.validate(worldOf(off), off, SHOP, who(world, 'odo'))).toEqual([
      expect.stringMatching(/leave trade off/),
    ]);
  });

  test('prices: value times markup, a price of its own, and what they pay', () => {
    const at = (more, row = {}) =>
      business.priceOf(world, { ...SHOP, ...more }, { itemId: 'hammer', ...row });
    expect(at({})).toBe(15);
    expect(at({ markup: 1.5 })).toBe(23);
    expect(at({ markup: 0.01 })).toBe(1);
    expect(at({ markup: 1.5 }, { price: 4 })).toBe(4);
    expect(business.paysFor(system, SHOP, 15)).toBe(7);
    expect(business.paysFor(system, { ...SHOP, buyShare: 0 }, 15)).toBe(0);
  });

  test('a shop for each kind from the world’s own catalog, saying what was chosen', () => {
    const made = (holder, kind) => {
      const done = business.defaults(world, system, holder, kind);
      expect(business.validate(world, system, done.business, holder)).toEqual([]);
      return { ...done, sells: done.business.stock.map((row) => row.itemId) };
    };
    const tavern = made(who(world, 'odo'));
    expect(tavern.chose).toMatchObject({ kind: 'tavern', from: 'inn is an Inn' });
    // What does something in the rules is a potion, as far as anyone can tell.
    expect(tavern.sells).toEqual(['ale']);
    expect(tavern.business.services).toMatchObject([{ kind: 'room', price: 10 }]);
    expect(tavern.chose.notes.join(' ')).toMatch(/can't be told from potions/);

    // At a gate, her type says.
    const smithy = made(who(world, 'mag'));
    expect(smithy.chose).toMatchObject({ kind: 'smithy', from: 'their type is crafter' });
    expect(smithy.sells).toEqual(['hammer', 'sword', 'mail']);
    expect(smithy.business.services).toMatchObject([{ kind: 'job' }]);
    // Three hammers, a sword and mail, at half.
    expect(smithy.business.till).toBe(622);

    const market = made(stallOf(world));
    expect(market.chose.kind).toBe('market');
    expect(market.sells).toEqual(['ale', 'hammer', 'wool', 'salve']);
    const temple = made(who(world, 'nan'), 'temple');
    expect(temple.sells).toEqual(['salve']);
    expect(temple.business.services).toMatchObject([{ kind: 'healing', price: 40 }]);
    const shop = made(who(world, 'nan'), 'shop');
    expect(shop.sells).toEqual([]);
    expect(shop.chose.notes.join(' ')).toMatch(/sells nothing until told/);
    // Neither a gate nor someone with no type says.
    expect(business.defaults(world, system, who(world, 'nan'))).toBeNull();
    // An empty catalog says so.
    const bare = worldOf(system, { items: { copper: CATALOG.copper, penny: CATALOG.penny } });
    expect(business.defaults(bare, system, who(bare, 'odo')).chose.notes.join(' ')).toMatch(
      /Nothing in the world's catalog suits a tavern/
    );
  });

  test('a change to the world breaks a shop, or doesn’t', () => {
    const w = worldOf(system);
    w.characters.odo.business = SHOP;
    const free = copy(w);
    free.items.sword.value = 0;
    expect(business.newProblems(w, free, system)).toEqual([
      expect.stringMatching(/^odo's shop: .*sword is worth nothing/),
    ]);
    expect(business.newProblems(free, free, system)).toEqual([]);
  });
});

test('a business after a change: fields whole, null taken away, restock by the item', () => {
  const world = worldOf(D20);
  const first = business.merge(world, null, {
    kind: 'market',
    stock: [
      { itemId: 'ale', qty: 5 },
      { itemId: 'hammer', qty: 1 },
      { itemId: 'crown', qty: 1 },
      { itemId: 'wool', qty: 1, restock: null },
    ],
    markup: 2,
  });
  expect(first.stock.map((r) => r.restock)).toEqual(['daily', 'weekly', null, null]);
  expect(first).toMatchObject({ kind: 'market', till: 0, services: [], markup: 2 });
  expect(business.hoursOf(first)).toEqual({ open: 8, close: 18 });
  const next = business.merge(world, first, { markup: null, stock: null, till: 50 });
  expect(next).toEqual({ kind: 'market', stock: [], till: 50, services: [] });
});

test('warnings: nothing to sell, an empty till, a price below what they pay', () => {
  const world = worldOf(D20);
  const said = (more) => business.warningsOf(world, D20, { ...SHOP, ...more }).join(' ');
  expect(said({})).toBe('');
  expect(said({ stock: [] })).toMatch(/nothing to sell/);
  expect(said({ till: 0 })).toMatch(/till is empty/);
  expect(said({ markup: 0.4 })).toMatch(/less than they would pay to buy it back: sword/);
});

test('what is for sale is somewhere: a unique item can’t be in two places', () => {
  const world = worldOf(D20);
  const stock = [{ itemId: 'crown', qty: 1, restock: null }];
  world.characters.odo.business = { ...SHOP, stock };
  expect(placed.placesOf(world, 'crown')).toEqual([{ where: 'for sale from odo', qty: 1 }]);
  expect(placed.uniqueProblems(world, ['crown'])).toEqual([]);
  world.characters.mag.carries = [{ itemId: 'crown' }];
  expect(placed.uniqueProblems(world, ['crown'])).toEqual([
    'There is one crown: it would be for sale from odo and carried by mag.',
  ]);
  delete world.characters.mag.carries;
  // A group of two would have one each.
  delete world.characters.odo.business;
  Object.assign(world.battleMaps.bm.figures[0], {
    business: { ...SHOP, stock },
    cells: [
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ],
  });
  expect(placed.uniqueProblems(world, ['crown'])).toHaveLength(1);
});

describe('grading (§4.6; rubric 21)', () => {
  const criterion = (id) => CRITERIA.find((c) => c.id === id);
  const check = (id, world, entity, kind) =>
    criterion(id).check(world, entity, { kind, layers: LAYER_CHECKS });
  const keeps = (kind) => ({ ...SHOP, kind });

  test('the weights', () => {
    expect(WEIGHTS.settlement.traders).toBe(10);
    expect(WEIGHTS.place.trader).toBe(10);
    expect(criterion('settlement.traders').tool).toBe('set_business');
  });

  test('none is asked of a world with no money, or with trade off', () => {
    const applies = (id, world, entity) => criterion(id).applies(world, entity);
    const world = worldOf(D20);
    expect(applies('settlement.traders', world, world.locations.port)).toBe(true);
    expect(applies('place.trader', world, world.places.inn)).toBe(true);
    // A gate suggests no trader.
    expect(applies('place.trader', world, world.places.gate)).toBe(false);
    for (const none of [worldOf(D20, { currency: null }), worldOf(withTrade(D20, false))]) {
      expect(applies('settlement.traders', none, none.locations.port)).toBe(false);
      expect(applies('place.trader', none, none.places.inn)).toBe(false);
    }
  });

  test('a village wants a tavern or a market; a shop with nothing to sell is none', () => {
    const world = worldOf(D20);
    const { port: village } = world.locations;
    expect(check('settlement.traders', world, village)).toEqual({
      progress: 0,
      have: 0,
      want: 1,
      lacking: ['tavern or market'],
      message:
        'A village wants 1 trader, among them a tavern or market (it has 0). Nobody sells ' +
        'anything at inn (an Inn); forge (a smithy); chapel (a chapel). Give people shops with ' +
        'set_business.',
    });
    world.characters.odo.business = { ...keeps('tavern'), stock: [] };
    expect(check('settlement.traders', world, village).progress).toBe(0);
    world.characters.odo.business = keeps('smithy');
    expect(check('settlement.traders', world, village)).toMatchObject({ progress: 0.5, have: 1 });
    world.characters.odo.business = keeps('tavern');
    expect(check('settlement.traders', world, village)).toEqual({ progress: 1 });
  });

  test('more for a town and a city, figures on its own maps among them', () => {
    const world = worldOf(D20);
    const sized = (population) => ({
      ...world.locations.port,
      geo: { ...world.locations.port.geo, population },
    });
    world.characters.odo.business = keeps('tavern');
    world.battleMaps.bm.figures[0].business = keeps('market');
    // Two of three, with both kinds it needs.
    expect(check('settlement.traders', world, sized(2000))).toMatchObject({ have: 2, want: 3 });
    expect(check('settlement.traders', world, sized(2000)).lacking).toBeUndefined();
    expect(check('settlement.traders', world, sized(12000))).toMatchObject({
      have: 2,
      want: 5,
      lacking: ['smithy', 'temple'],
    });
    expect(check('settlement.traders', world, sized(40000)).want).toBe(7);
    world.characters.mag.business = keeps('shop');
    expect(check('settlement.traders', world, sized(2000))).toEqual({ progress: 1 });
    // A generic map is shared: its stallholders aren't the town's.
    world.battleMaps.bm.generic = { kind: 'market' };
    expect(check('settlement.traders', world, sized(2000)).have).toBe(2);
  });

  test('a place whose kind suggests a trader wants one there', () => {
    const world = worldOf(D20);
    const { inn, square } = world.places;
    expect(check('place.trader', world, inn, 'place')).toMatchObject({
      progress: 0,
      message: expect.stringMatching(/^It is an Inn, but nobody sells anything here/),
    });
    world.characters.odo.business = keeps('tavern');
    expect(check('place.trader', world, inn, 'place')).toEqual({ progress: 1 });
    world.battleMaps.bm.figures[0].business = keeps('market');
    expect(check('place.trader', world, square, 'place')).toEqual({ progress: 1 });
  });

  test('selling something answers for carrying something', () => {
    const world = worldOf(D20);
    const { odo } = world.characters;
    expect(check('character.carries', world, odo).message).toMatch(/a shop with set_business/);
    odo.business = keeps('tavern');
    expect(check('character.carries', world, odo)).toEqual({ progress: 1 });
    // Not where nobody can buy it.
    expect(check('character.carries', worldOf(D20, { currency: null }), odo).progress).toBe(0);
  });
});

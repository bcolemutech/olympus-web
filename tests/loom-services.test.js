'use strict';

/**
 * Services and beds by the rules (functions/loom-turn/services.js, functions/
 * loom-modules/trade/beds.js and ../combat/rests.js; planning/businesses.md §4.5,
 * RB4, RB6, RB10; L-785 / #1153): a room, healing and a small job paid for from a
 * real till; a long rest in a settlement that sells rooms wanting one; healing
 * that would do nothing refused, unpaid; the same in words; and a bed the GM
 * records. Pure, under both built-in systems. The emulator suite is
 * loom-services-play, and the window's loom-trade-page.
 *
 * Run: cd tests && npx jest loom-services.test
 */

const services = require('../functions/loom-turn/services');
const trading = require('../functions/loom-turn/trading');
const { evaluate } = require('../functions/loom-turn/adjudicate');
const { mapView } = require('../functions/loom-turn/map-view');
const { beds, shops } = require('../functions/loom-modules/trade');
const { applyStateMutations } = require('../functions/loom-models');
const sheets = require('../functions/loom-canon/sheets');
const currency = require('../functions/loom-canon/currency');
const clock = require('../functions/loom-canon/clock');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const { gridMap } = require('./helpers/grid');

const clone = (v) => JSON.parse(JSON.stringify(v));
const at = (day, hour) => (day - 1) * clock.DAY + hour * clock.HOUR;
const coin = (id, value) => ({
  id,
  name: id,
  kind: 'coin',
  description: '',
  value,
  weight: 0,
  stackable: true,
});
const mapOf = (id) =>
  gridMap({
    id,
    name: id,
    width: 14,
    height: 5,
    entries: [{ id: 'in', x: 0, y: 0 }],
    exits: [],
    features: [],
    figures: [],
  });
const place = (id, name, mapId) => ({
  id,
  name,
  kind: 'place',
  locationId: 'mill',
  description: '',
  connections: [],
  npcIds: [],
  entrance: { via: [] },
  battleMap: { mapId },
});
// What ends with healing in each system, and what it is short of.
const AILS = { 'd20-fantasy': 'poisoned', 'pool-scifi': 'wounded' };

describe.each(Object.keys(BUILT_IN))('services under %s', (id) => {
  const system = BUILT_IN[id];
  const worldOf = ({ rennick = {}, trade } = {}) => ({
    id: 'w',
    system: trade === undefined ? system : { ...system, modules: { ...system.modules, trade } },
    items: {
      copper: coin('copper', 1),
      penny: coin('penny', 10),
      ale: { ...coin('ale', 2), kind: 'consumable', name: 'Ale' },
    },
    currency: {
      denominations: [
        { itemId: 'penny', name: 'penny', plural: 'pennies' },
        { itemId: 'copper', name: 'copper', plural: 'coppers' },
      ],
    },
    locations: {
      mill: { id: 'mill', name: 'Millbrook', geo: { kind: 'settlement' } },
      oak: { id: 'oak', name: 'The Oak', geo: { kind: 'poi' }, battleMap: { mapId: 'bm_oak' } },
    },
    places: {
      rat: place('rat', 'The Drowned Rat', 'bm_rat'),
      gate: place('gate', 'The Gate', 'bm_gate'),
    },
    characters: {
      rennick: {
        id: 'rennick',
        name: 'Big Rennick',
        locationId: 'mill',
        placeId: 'rat',
        cell: { x: 5, y: 2 },
        business: {
          kind: 'tavern',
          stock: [{ itemId: 'ale', qty: 5, restock: 'daily' }],
          till: 50,
          hours: { open: 0, close: 24 },
          services: [
            { id: 'bed', kind: 'room', label: 'A bed upstairs', price: 12 },
            {
              id: 'physic',
              kind: 'healing',
              label: 'The widow’s physic',
              price: 20,
              use: { restore: { health: '3' }, clears: [AILS[id]] },
            },
            { id: 'edge', kind: 'job', label: 'Sharpen a blade', price: 1, rule: 'It gleams.' },
          ],
        },
        ...rennick,
      },
      dunn: { id: 'dunn', name: 'Dunn', locationId: 'mill', placeId: 'gate', cell: { x: 4, y: 2 } },
    },
    battleMaps: { bm_rat: mapOf('bm_rat'), bm_gate: mapOf('bm_gate'), bm_oak: mapOf('bm_oak') },
    factions: {},
    regions: {},
    lore: {},
  });
  const saveOf = (coppers = 100, more = {}) => ({
    location: 'mill',
    placeId: 'rat',
    mapId: 'bm_rat',
    cell: { x: 3, y: 2 },
    time: at(1, 21),
    turn: { n: 1, ap: 0, kept: 0, plan: null },
    character: {
      name: 'Tam',
      sheet: sheets.defaultSheet(system),
      items: [{ id: 'i1', itemId: 'copper', qty: coppers, where: 'pack' }],
    },
    ...more,
  });
  const atGate = { placeId: 'gate', mapId: 'bm_gate' };
  const run = (world, save, verb, params = {}, targets = ['rennick']) =>
    evaluate({ verb, targets, params }, {}, save, () => 6, world);
  const pay = (world, save, service, price, more = {}) =>
    run(world, save, 'service', { with: 'rennick', id: service, price, ...more });
  const restLong = (world, save) => run(world, save, 'rest', { rest: 'long' }, []);
  const health = (save) => save.character.sheet.resources.health.current;
  const money = (world, save) => currency.amountOf(world, save.character.items);
  const done = (save, r) => {
    expect(r.outcome).toBe('success');
    applyStateMutations(save, r.mutations);
  };
  const refused = (save, r, line) => {
    const was = clone(save);
    expect(r).toMatchObject({ outcome: 'blocked', mutations: [] });
    expect(r.constraints[0]).toMatch(line);
    expect(save).toEqual(was);
  };

  describe('the bed rule', () => {
    test('a long rest without a bed is refused, saying who has rooms and at what price', () => {
      const world = worldOf();
      const save = saveOf(100, atGate);
      refused(save, restLong(world, save), /^You need a bed to rest long in Millbrook\. /);
      expect(restLong(world, save).constraints[0]).toContain(
        'Big Rennick at The Drowned Rat has a room for 1 penny, 2 coppers.'
      );
      // Shut, it says when they open.
      const shut = worldOf();
      shut.characters.rennick.business.hours = { open: 8, close: 18 };
      expect(restLong(shut, save).constraints[0]).toMatch(/\(shut: opens in the morning/);
      // The Character panel says the same before it is pressed.
      const { rests } = mapView(world, save, null, null);
      expect(rests[0].no).toBeUndefined();
      expect(rests[1].no).toMatch(/^You need a bed/);
    });

    test('a short rest never needs one', () => {
      const world = worldOf();
      const save = saveOf(0, atGate);
      expect(run(world, save, 'rest', { rest: 'short' }, []).outcome).toBe('success');
    });

    test('it is as today out of town, where nobody sells a room, or the rules don’t ask', () => {
      const free = (world, save) => {
        const r = restLong(world, save);
        expect(r.outcome).toBe('success');
        expect(r.constraints[0]).toBe('You rest for 8 hours.');
      };
      free(worldOf(), saveOf(0, { location: 'oak', placeId: null, mapId: 'bm_oak' }));
      const none = worldOf();
      none.characters.rennick.business.services.shift();
      free(none, saveOf(0));
      const gone = worldOf();
      free(gone, saveOf(0, { ...atGate, figures: { rennick: { down: 'dead' } } }));
      free(worldOf({ rennick: { side: 'hostile' } }), saveOf(0, atGate));
      free(worldOf({ trade: { bedInTown: false } }), saveOf(0));
      free(worldOf({ trade: false }), saveOf(0));
    });

    test('a stallholder on another map who sells a room counts as well', () => {
      const world = worldOf();
      const { business } = world.characters.rennick;
      delete world.characters.rennick.business;
      world.battleMaps.bm_rat.figures = [
        { id: 'keeper', name: 'The keeper', side: 'neutral', cells: [{ x: 5, y: 2 }], business },
      ];
      refused(
        saveOf(0, atGate),
        restLong(world, saveOf(0, atGate)),
        /The keeper at The Drowned Rat/
      );
    });
  });

  describe('a room', () => {
    test('paid for, it is theirs for the night, and a long rest there restores', () => {
      const world = worldOf();
      const save = saveOf();
      save.character.sheet.resources.health.current = 1;
      const r = pay(world, save, 'bed', 12);
      done(save, r);
      expect(r.constraints).toEqual([
        'You pay Big Rennick 1 penny, 2 coppers. You have a room at The Drowned Rat until midday tomorrow.',
      ]);
      expect([money(world, save), save.time]).toEqual([88, at(1, 21) + 300]);
      expect(shops.stateOf(world, save, world.characters.rennick).till).toBe(62);
      expect(health(save)).toBe(1); // not slept yet
      // Not two of them.
      refused(save, pay(world, save, 'bed', 12), /^You have a room there already/);
      // Somewhere else in town it is pointed to.
      const away = { ...clone(save), ...atGate };
      refused(away, restLong(world, away), /^Your bed is at The Drowned Rat/);

      const { rests } = mapView(world, save, null, null);
      expect(rests[1]).toMatchObject({ bed: 'The Drowned Rat', until: 'morning' });
      const slept = restLong(world, save);
      done(save, slept);
      expect(slept.constraints).toContain('You sleep until morning.');
      expect(save.time).toBe(at(2, 7));
      expect(slept.time).toMatchObject({ seconds: at(2, 7) - at(1, 21) - 300 });
      expect(health(save)).toBe(sheets.maxima(system, save.character.sheet).health);
      // Slept in, it is used up.
      expect(save.bed).toBeNull();
    });

    test('taken by day it is slept in later, and the next night as well as this', () => {
      const world = worldOf();
      const save = saveOf(100, { time: at(1, 9) });
      done(save, pay(world, save, 'bed', 12));
      expect(save.bed.until).toBe(at(2, 12));
      save.time = at(1, 22);
      done(save, restLong(world, save));
      expect(save.time).toBe(at(2, 7));
      // An hour later it is too soon; that night it isn't, though a day hasn't passed.
      save.time = at(2, 9);
      done(save, pay(world, save, 'bed', 12));
      const soon = restLong(world, save).constraints[0];
      expect(soon).toBe(
        "You've had your long rest today. You can rest long again from Day 2, midday."
      );
      save.time = at(2, 21);
      done(save, restLong(world, save));
      expect(save.time).toBe(at(3, 7));
    });

    test('by midday it is given up; before dawn, that is today', () => {
      const world = worldOf();
      const save = saveOf(100, { time: at(2, 2) });
      const r = pay(world, save, 'bed', 12);
      expect(r.constraints[0]).toContain('until midday today.');
      done(save, r);
      expect(save.bed.until).toBe(at(2, 12));
      save.time = at(2, 12);
      refused(save, restLong(world, save), /^You need a bed/);
    });

    test('with the day’s rest had and no time to sleep again, it isn’t sold', () => {
      const world = worldOf();
      const save = saveOf(100, { time: at(2, 3), rested: { long: at(2, 2) } });
      refused(save, pay(world, save, 'bed', 12), /couldn't rest long again before/);
    });
  });

  describe('healing', () => {
    test('restores and ends what it says, paid once', () => {
      const world = worldOf();
      const save = saveOf();
      save.character.sheet.resources.health.current = 1;
      save.character.sheet.conditions = [{ id: AILS[id] }];
      const r = pay(world, save, 'physic', 20);
      done(save, r);
      const max = sheets.maxima(system, save.character.sheet).health;
      expect(health(save)).toBe(Math.min(max, 4));
      expect(save.character.sheet.conditions).toEqual([]);
      expect(money(world, save)).toBe(80);
      expect(r.constraints.join(' ')).toMatch(/: 1 → /);
      expect(r.payments).toEqual([expect.objectContaining({ to: 'rennick', amount: 20 })]);
    });

    test('that would do nothing is refused, and costs nothing', () => {
      const world = worldOf();
      const save = saveOf();
      refused(save, pay(world, save, 'physic', 20), /would do nothing for you now/);
      const [, physic] = services.viewOf(world, save, world.characters.rennick);
      expect(physic).toMatchObject({ coins: '2 pennies', no: 'It would do nothing for you now.' });
      expect(physic.does.join(' ')).toMatch(/Restores 3 .*Ends /);
    });
  });

  describe('a small job', () => {
    test('is paid for and told by its rule, which the page never has', () => {
      const world = worldOf();
      const save = saveOf();
      const sheet = clone(save.character.sheet);
      const r = pay(world, save, 'edge', 1);
      done(save, r);
      expect(r.constraints).toEqual(['You pay Big Rennick 1 copper: sharpen a blade.']);
      expect(save.character.sheet).toEqual(sheet);
      expect(trading.narrateSection(world, r)).toContain('It gleams.');
      expect(JSON.stringify(r)).not.toContain('It gleams.');
      const shown = trading.viewOf(world, save, world.characters.rennick);
      expect(JSON.stringify(shown)).not.toContain('It gleams.');
    });
  });

  describe('what can’t be paid for', () => {
    test('shut, short of money, too far, or not theirs to do', () => {
      const world = worldOf();
      const poor = saveOf(5);
      refused(poor, pay(world, poor, 'bed', 12), /you are 7 coppers short/);
      const far = saveOf(100, { cell: { x: 13, y: 2 } });
      refused(far, pay(world, far, 'bed', 12), /closer/);
      const save = saveOf();
      refused(save, pay(world, save, 'passage', 12), /doesn't do that/);
      world.characters.rennick.business.hours = { open: 8, close: 18 };
      refused(save, pay(world, save, 'bed', 12), /is shut/);
      // Shut or far off, their menu still has them, with their prices.
      expect(
        trading.viewOf(world, save, world.characters.rennick).shop.services.map((s) => s.coins)
      ).toEqual(['1 penny, 2 coppers', '2 pennies', '1 copper']);
    });

    test('a price that changed, and a till with no change, want a new yes', () => {
      const world = worldOf();
      const save = saveOf();
      const r = pay(world, save, 'bed', 10);
      refused(save, r, /^The price has changed\. It comes to 1 penny, 2 coppers now/);
      expect(r.trade).toEqual({ total: 12 });
      world.characters.rennick.business.till = 0;
      const coins = saveOf(0);
      coins.character.items = [{ id: 'i1', itemId: 'penny', qty: 3, where: 'pack' }];
      const over = pay(world, coins, 'bed', 12);
      expect(over.trade).toEqual({ total: 12, offer: 20 });
      done(coins, pay(world, coins, 'bed', 12, { pay: 20 }));
      expect(money(world, coins)).toBe(10);
    });

    test('haggling takes its share off these too', () => {
      const world = worldOf();
      const save = saveOf();
      applyStateMutations(save, [shops.haggle(world, save, world.characters.rennick, 0.1)]);
      const [bed] = services.viewOf(world, save, world.characters.rennick);
      expect(bed).toMatchObject({ price: 11, was: 12 });
      done(save, pay(world, save, 'bed', 11));
    });
  });

  describe('in words', () => {
    const say = (world, save, verb, trade, more = {}) =>
      services.typed(world, save, {
        verb,
        targets: ['rennick'],
        params: { ...(trade ? { trade } : {}), ...more },
      });

    test('by its id, its name or its kind, it is the same as from the window', () => {
      const world = worldOf();
      const save = saveOf();
      const bed = {
        verb: 'service',
        targets: ['rennick'],
        params: { with: 'rennick', words: true, id: 'bed', price: 12 },
      };
      expect(say(world, save, 'trade', { service: 'bed' })).toEqual(bed);
      expect(say(world, save, 'trade', { service: 'a room for the night' })).toEqual(bed);
      expect(say(world, save, 'rent', null)).toEqual(bed);
      expect(say(world, save, 'trade', { buy: [{ item: 'room' }] })).toEqual(bed);
      expect(services.saysOf(world, save, bed.params)).toBe(
        'Pay Big Rennick 1 penny, 2 coppers: a bed upstairs'
      );
      done(save, run(world, save, 'service', bed.params));
      expect(save.bed.placeId).toBe('rat');
    });

    test('goods stay goods, talk stays talk, and what they don’t do is told by them', () => {
      const world = worldOf();
      const save = saveOf();
      expect(say(world, save, 'trade', { buy: [{ item: 'ale' }] })).toBeNull();
      expect(say(world, save, 'ask', null)).toBeNull();
      const no = say(world, save, 'trade', { service: 'shoe my horse' });
      const r = run(world, save, 'service', no.params);
      refused(save, r, /^Big Rennick doesn't do that/);
      expect(r).toMatchObject({ trade: { with: 'rennick' } });
      expect(r.plain).toBeUndefined();
      const both = say(world, save, 'trade', { service: 'bed', buy: [{ item: 'ale' }] });
      expect(run(world, save, 'service', both.params).ask).toMatch(/^One thing at a time/);
    });

    test('INTERPRET and NARRATE are told of them, with their prices', () => {
      const world = worldOf();
      const save = saveOf();
      expect(trading.interpretSection(world, save)).toContain(
        'SERVICES: A bed upstairs [bed], 1 penny, 2 coppers; '
      );
      const told = trading.waresSection(world, save, ['rennick'], 'rennick');
      expect(told).toContain('WHAT THEY DO for money');
      expect(told).toContain('A bed upstairs, 1 penny, 2 coppers');
    });
  });

  describe('a bed offered in the story', () => {
    const offer = (world, save, by, more = {}) =>
      beds.offered(world, save, beds.sanitize({ by, reason: 'kindness' }), {
        present: ['dunn'],
        ...more,
      });

    test('is good for the night, anywhere in town', () => {
      const world = worldOf();
      const save = saveOf(0, atGate);
      expect(beds.narrateSection(world, save)).toMatch(/The player has none.*"bed"/);
      const given = offer(world, save, 'Dunn');
      expect(given.line).toBe('You have a bed for the night, from Dunn.');
      applyStateMutations(save, given.mutations);
      expect(beds.narrateSection(world, save)).toContain('The player has one, from Dunn');
      done(save, restLong(world, save));
    });

    test('only where one is needed, from someone there, and paid for if it was to be', () => {
      const world = worldOf();
      const save = saveOf(0, atGate);
      const why = (...args) => offer(...args).why;
      expect(why(world, save, 'rennick')).toBe("they aren't here");
      expect(why(world, save, 'dunn', { unpaid: true })).toBe("it wasn't paid for");
      expect(why(world, { ...save, bed: beds.bedAt(world, save, { by: 'x' }) }, 'dunn')).toBe(
        'they have one already'
      );
      // Someone the world doesn't know is the story's to have.
      expect(offer(world, save, 'a farmer’s wife').line).toMatch(/from a farmer’s wife/);
      const oak = saveOf(0, { location: 'oak', placeId: null, mapId: 'bm_oak' });
      expect(why(world, oak, 'dunn')).toBe('no bed is needed here');
      expect(beds.narrateSection(world, oak)).toBe('');
      expect(beds.sanitize({ reason: 'x' })).toBeNull();
    });
  });
});

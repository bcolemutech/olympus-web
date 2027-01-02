'use strict';

/**
 * Passage by sea (planning/businesses.md §4.5; RB5; L-786 / #1154), pure, under
 * both built-in systems (MD2): where someone in port sells passage, sailing there
 * is paid for, whichever way it is gone about.
 *
 *   - to a neighbour, on a journey of several legs, across country or from the
 *     captain: asked for with its price, and nothing happens until it is agreed;
 *   - agreed to, it is paid and the journey made, with its time and arrival;
 *   - too little money, or a captain who is shut, and no time passes;
 *   - where nobody sells it, sailing is free.
 *
 * Run: cd tests && npx jest loom-passage.test --verbose
 */

const { evaluate, passageAsked } = require('../functions/loom-turn/adjudicate');
const services = require('../functions/loom-turn/services');
const { shops } = require('../functions/loom-modules/trade');
const wildPlan = require('../functions/loom-canon/wild-plan');
const { mapView } = require('../functions/loom-turn/map-view');
const { applyStateMutations } = require('../functions/loom-models');
const sheets = require('../functions/loom-canon/sheets');
const { purse } = require('../functions/loom-modules/items');
const clock = require('../functions/loom-canon/clock');
const travel = require('../functions/loom-canon/travel');
const { BUILT_IN } = require('../functions/loom-canon/systems');
const { harbour, captain } = require('./helpers/harbour');
const { andorWorld } = require('./fixtures/andor-world');
const frames = require('../functions/loom-canon/frames');

const clone = (v) => JSON.parse(JSON.stringify(v));
const at = (day, hour) => (day - 1) * clock.DAY + hour * clock.HOUR;
describe.each(Object.keys(BUILT_IN))('passage under %s', (id) => {
  const system = BUILT_IN[id];
  const worldOf = (people) => harbour(system, people);
  const saveOf = (coppers = 100, more = {}) => ({
    location: 'dunmere',
    placeId: 'd_quay',
    visited: ['dunmere'],
    discovered: ['dunmere', 'keton', 'carrow', 'lirra'],
    time: at(1, 10),
    turn: { n: 1, ap: 0, kept: 0, plan: null },
    character: {
      name: 'Tam',
      sheet: sheets.defaultSheet(system),
      items: coppers ? [{ id: 'i1', itemId: 'copper', qty: coppers, where: 'pack' }] : [],
    },
    ...more,
  });
  const move = (to, fare) => ({ verb: 'move', targets: [to], params: fare ? { fare } : {} });
  const run = (world, save, action) => evaluate(action, {}, save, () => 6, world, null, null);
  const money = (world, save) => purse.amountIn(world, save);
  const done = (save, r) => {
    expect([r.outcome, r.constraints]).toEqual(['success', expect.anything()]);
    applyStateMutations(save, clone(r.mutations.filter((m) => m.target === 'save')));
    return save;
  };
  // Turned down with nothing moved, and the same said before anything is walked to.
  const refused = (world, save, to, words) => {
    const r = run(world, save, move(to));
    expect(r).toMatchObject({ outcome: 'blocked', plain: true, mutations: [] });
    expect(r.constraints[0]).toMatch(words);
    expect(r.fare).toBeUndefined();
    expect(passageAsked(world, save, move(to))).toEqual({ refused: r.constraints[0] });
  };
  const asked = (world, save, to) => {
    const r = run(world, save, move(to));
    expect(r).toMatchObject({ outcome: 'blocked', plain: true, mutations: [] });
    expect(passageAsked(world, save, move(to))).toMatchObject({ fare: { total: r.fare.total } });
    return r.fare;
  };
  const hours = (world, from, to) =>
    clock.duration(travel.trip(world, from, to, clock.START).seconds);

  describe('to a neighbour', () => {
    test('asked for with its price; agreed to, paid, and the journey made', () => {
      const world = worldOf();
      const save = saveOf();
      const fare = asked(world, save, 'keton');
      expect(fare).toEqual({
        total: 12,
        lines: [
          `Passage from Dunmere to Keton with Vell: 1 penny, 2 coppers, ${hours(world, 'dunmere', 'keton')}.`,
        ],
      });
      const r = run(world, save, move('keton', { total: fare.total }));
      expect(r.constraints[0]).toBe('You pay Vell 1 penny, 2 coppers for passage to Keton.');
      expect(r.constraints[r.constraints.length - 1]).toMatch(
        /at sea, you arrive at Keton, at The Water Gate\.$/
      );
      expect(r.payments).toEqual([
        expect.objectContaining({ to: 'vell', name: 'Vell', amount: 12, why: 'passage' }),
      ]);
      expect(r).not.toHaveProperty('legs');
      const trip = travel.trip(world, 'dunmere', 'keton', save.time);
      done(save, r);
      expect([save.location, save.placeId, save.time]).toEqual(['keton', 'k_quay', trip.to]);
      expect(money(world, save)).toBe(88);
      expect(save.businesses.vell.till).toBe(62);
    });

    test('it has come to more since: asked again, never charged what wasn’t agreed', () => {
      const r = run(worldOf(), saveOf(), move('keton', { total: 5 }));
      expect(r).toMatchObject({ outcome: 'blocked', mutations: [], fare: { total: 12 } });
    });

    test('too little money, or a captain who is shut: no time passes', () => {
      const world = worldOf();
      refused(world, saveOf(5), 'keton', /^Passage from Dunmere .* You are 7 coppers short\.$/);
      refused(world, saveOf(0), 'keton', /You have no money\.$/);
      refused(
        world,
        saveOf(100, { time: at(1, 20) }),
        'keton',
        /^Vell at The Sailor's Rest sells passage from Dunmere to Keton, and is shut: they open .*in about 12 hours\.$/
      );
    });

    test('agreed while he was open, he sails though the walk to the quay made it late', () => {
      const r = run(worldOf(), saveOf(100, { time: at(1, 18) }), move('keton', { total: 12 }));
      expect(r.outcome).toBe('success');
    });

    test('no change in the till: the card says what it comes to', () => {
      const vell = captain('vell', 'Vell', [['keton', 12]]);
      vell.business.till = 0;
      const world = worldOf({ vell });
      const save = saveOf(0);
      save.character.items = [{ id: 'i1', itemId: 'penny', qty: 3, where: 'pack' }];
      const fare = asked(world, save, 'keton');
      expect(fare.total).toBe(20);
      expect(fare.lines[1]).toBe('Vell has no change for less.');
      done(save, run(world, save, move('keton', fare)));
      expect(money(world, save)).toBe(10);
    });

    test('of several, the cheapest who is open; haggled down today, for less', () => {
      const late = captain('late', 'Late', [['keton', 3]]);
      late.business.hours = { open: 20, close: 23 };
      const world = worldOf({
        vell: captain('vell', 'Vell', [['keton', 12]]),
        odo: captain('odo', 'Odo', [['keton', 10]]),
        late,
      });
      const save = saveOf();
      expect(asked(world, save, 'keton').total).toBe(10);
      applyStateMutations(save, [shops.haggle(world, save, world.characters.vell, 0.5)]);
      expect(asked(world, save, 'keton').lines[0]).toMatch(/with Vell: 6 coppers/);
    });
  });

  test('no way from here to the quay: that is said, and no price asked', () => {
    const world = worldOf();
    world.places.d_gate.connections = [];
    const save = saveOf(100, { placeId: 'd_gate' });
    expect(passageAsked(world, save, move('keton'))).toBeNull();
    const r = run(world, save, move('keton'));
    expect(r.constraints).toEqual(['To set out for Keton by sea, go to The Quay first.']);
  });

  describe('free', () => {
    const sails = (world, save, to = 'keton') => {
      expect(passageAsked(world, save, move(to))).toBeNull();
      const r = run(world, save, move(to));
      expect([r.outcome, r.payments]).toEqual(['success', undefined]);
      done(save, r);
      expect([save.location, money(world, save)]).toEqual([to, 0]);
    };

    test('where nobody sells it, or only to somewhere else, or they are dead or hostile', () => {
      sails(worldOf({}), saveOf(0));
      sails(worldOf({ vell: captain('vell', 'Vell', [['lirra', 9]]) }), saveOf(0));
      sails(worldOf({ vell: captain('vell', 'Vell', [['keton', 9]], { side: 'hostile' }) }), {
        ...saveOf(0),
      });
      sails(worldOf(), saveOf(0, { figures: { vell: { down: 'dead' } } }));
    });

    test('and by road, or from a port nobody sells it at', () => {
      sails(worldOf(), saveOf(0, { placeId: 'd_gate' }), 'carrow');
      sails(worldOf(), saveOf(0, { location: 'keton', placeId: 'k_quay' }), 'dunmere');
    });
  });

  describe('a journey of several legs', () => {
    const been = { visited: ['carrow', 'dunmere', 'keton', 'lirra'] };

    test('by road and then by sea: paid at the port it comes to, before setting out', () => {
      const world = worldOf();
      const save = saveOf(100, { ...been, location: 'carrow', placeId: null });
      const fare = asked(world, save, 'keton');
      expect(fare.total).toBe(12);
      refused(world, { ...save, character: saveOf(3).character }, 'keton', /9 coppers short/);
      const r = run(world, save, move('keton', fare));
      expect(r.journey).toMatchObject({ stops: ['carrow', 'dunmere', 'keton'] });
      done(save, r);
      expect([save.location, money(world, save)]).toEqual(['keton', 88]);
    });

    test('whoever sells it would be shut by then: refused before setting out', () => {
      const world = worldOf();
      refused(
        world,
        saveOf(100, { ...been, location: 'carrow', placeId: null, time: at(1, 17) }),
        'keton',
        /from Dunmere to Keton, and would be shut when you get there: they open /
      );
    });

    test('a passage pays for as far as it goes; each port after is looked at again', () => {
      const through = worldOf({
        vell: captain('vell', 'Vell', [
          ['lirra', 30],
          ['keton', 12],
        ]),
      });
      expect(asked(through, saveOf(100, been), 'lirra').total).toBe(30);
      // Only to Keton: free from there.
      expect(asked(worldOf(), saveOf(100, been), 'lirra').total).toBe(12);
      // And sold there too, by someone open when they put in.
      const both = worldOf({
        vell: captain('vell', 'Vell', [['keton', 12]]),
        mo: captain('mo', 'Mo', [['lirra', 7]], { locationId: 'keton', placeId: null }),
      });
      both.characters.mo.business.hours = { open: 0, close: 24 };
      const save = saveOf(100, been);
      const fare = asked(both, save, 'lirra');
      expect(fare.total).toBe(19);
      expect(fare.lines[2]).toBe('That is 1 penny, 9 coppers in all.');
      const r = run(both, save, move('lirra', fare));
      expect(r.payments.map((p) => [p.name, p.amount])).toEqual([
        ['Vell', 12],
        ['Mo', 7],
      ]);
      done(save, r);
      expect(money(both, save)).toBe(81);
      expect([save.businesses.vell.till, save.businesses.mo.till]).toEqual([62, 57]);
      refused(both, saveOf(15, been), 'lirra', /You are 4 coppers short/);
    });

    test('to a port they have never been to, by the ship that goes there', () => {
      const world = worldOf({ vell: captain('vell', 'Vell', [['lirra', 30]]) });
      const save = saveOf();
      const fare = asked(world, save, 'lirra');
      done(save, run(world, save, move('lirra', fare)));
      expect([save.location, save.visited]).toEqual(['lirra', ['dunmere']]);
      // Nobody goes there: as it was.
      expect(run(worldOf(), saveOf(), move('lirra')).constraints[0]).toMatch(/directly from here/);
    });
  });

  test('someone with no name, at a stall on another map, sells it as well', () => {
    const { business } = captain('vell', 'Vell', [['keton', 12]]);
    const world = worldOf({});
    world.battleMaps.bm_rest.figures = [
      { id: 'boatman', name: 'The boatman', side: 'neutral', cells: [{ x: 5, y: 2 }], business },
    ];
    const save = saveOf();
    const fare = asked(world, save, 'keton');
    done(save, run(world, save, move('keton', fare)));
    expect(money(world, save)).toBe(88);
    expect(save.businesses['d_rest:fig-boatman'].till).toBe(62);
  });

  test('on a trip from one region’s map to another’s, for the leg by sea between them', () => {
    const { items, currency } = worldOf({});
    const base = andorWorld();
    // Vega and Sol, their lane a sea; Vell, at Vega, sells passage over it.
    base.maps.sector.routeKinds = { sea: { speed: 2, roundTheClock: true } };
    for (const place of Object.values(base.mapPlaces)) {
      for (const link of place.links || []) if (link.kind === 'jump') link.kind = 'sea';
    }
    const vell = captain('vell', 'Vell', [['pl_sol', 12]], {
      locationId: 'pl_vega',
      placeId: null,
    });
    vell.business.hours = { open: 0, close: 24 };
    const play = frames.playWorld({ ...base, system, items, currency, characters: { vell } });
    const { view, save } = frames.frameOf(play, {
      ...saveOf(100, { location: undefined, placeId: undefined }),
      at: [
        { mapId: 'sector', placeId: 'pl_vega' },
        { mapId: 'vega', placeId: 'pl_station' },
      ],
      discovered: ['pl_vega', 'pl_sol', 'pl_sol_port'],
    });
    const fare = asked(view, save, 'pl_sol_port');
    expect(fare.lines).toEqual([
      'Passage from Vega to Sol with Vell: 1 penny, 2 coppers, about 10 hours.',
    ]);
    const r = run(view, save, move('pl_sol_port', fare));
    expect(r.payments).toHaveLength(1);
    expect(r.constraints[0]).toBe('You pay Vell 1 penny, 2 coppers for passage to Sol.');
    expect(r.journey.stages).toHaveLength(3);
  });

  test('a sea route it is sold along is no short cut across country', () => {
    const lanes = (world) => wildPlan.lanesOf(world, saveOf()).map((l) => l.id);
    const all = ['carrow|dunmere', 'dunmere|keton', 'keton|lirra'];
    expect(lanes(worldOf({}))).toEqual(all);
    expect(lanes(worldOf())).toEqual([all[0], all[2]]);
    expect(lanes(worldOf({ vell: captain('vell', 'Vell', [['lirra', 9]]) }))).toEqual([
      all[0],
      all[2],
    ]);
  });

  describe('from the captain', () => {
    const aboard = { placeId: 'd_rest', mapId: 'bm_rest', cell: { x: 3, y: 2 } };
    const pay = (world, save, to, price, more = {}) =>
      run(world, save, {
        verb: 'service',
        targets: ['vell'],
        params: { with: 'vell', id: `to-${to}`, price, ...more },
      });

    test('paid, they sail from where they stand, by way of the quay', () => {
      const world = worldOf();
      const save = saveOf(100, aboard);
      const r = pay(world, save, 'keton', 12);
      expect(r.constraints[0]).toBe('You pay Vell 1 penny, 2 coppers for passage to Keton.');
      expect(r.time.seconds).toBeGreaterThan(
        travel.trip(world, 'dunmere', 'keton', save.time).seconds
      );
      done(save, r);
      expect([save.location, save.placeId, save.mapId]).toEqual(['keton', 'k_quay', null]);
      expect([money(world, save), save.businesses.vell.till]).toEqual([88, 62]);
    });

    test('by way of another port, without going ashore there', () => {
      const world = worldOf({ vell: captain('vell', 'Vell', [['lirra', 30]]) });
      const save = saveOf(100, aboard);
      const r = pay(world, save, 'lirra', 30);
      expect(r.journey).toMatchObject({ stops: ['dunmere', 'keton', 'lirra'] });
      expect(done(save, r).location).toBe('lirra');
    });

    test('shut, short, too far off, a price that changed: nothing moves', () => {
      const world = worldOf();
      const no = (save, price, words) => {
        const r = pay(world, save, 'keton', price);
        expect(r).toMatchObject({ outcome: 'blocked', mutations: [] });
        expect(r.constraints[0]).toMatch(words);
      };
      no(saveOf(100, { ...aboard, time: at(1, 20) }), 12, /^Vell is shut/);
      no(saveOf(5, aboard), 12, /7 coppers short/);
      no(saveOf(100, aboard), 9, /The price has changed/);
      no(saveOf(100), 12, /./);
      const shut = worldOf();
      shut.locations.keton.retired = true;
      expect(pay(shut, saveOf(100, aboard), 'keton', 12).constraints[0]).toBe(
        'No ship can take you to Keton now.'
      );
    });

    test('the page is sent it, with how long it takes; the map, what it costs', () => {
      const world = worldOf();
      const [service] = services.viewOf(world, saveOf(100, aboard), world.characters.vell);
      expect(service).toMatchObject({
        kind: 'passage',
        coins: '1 penny, 2 coppers',
        does: [`To Keton: ${hours(world, 'dunmere', 'keton')}`],
      });
      const view = mapView(world, saveOf(), null, null);
      const link = view.links.find((l) => l.to === 'keton' || l.from === 'keton');
      expect(link.travel.passage).toBe('1 penny, 2 coppers');
      const road = view.links.find((l) => l.to === 'carrow' || l.from === 'carrow');
      expect(road.travel).not.toHaveProperty('passage');
      const far = mapView(
        world,
        saveOf(100, { location: 'carrow', placeId: null, visited: ['carrow', 'dunmere', 'keton'] }),
        null,
        null
      );
      expect(far.places.find((p) => p.id === 'keton').journey.passage).toBe('1 penny, 2 coppers');
    });

    test('in words, by where it goes or that it is passage; and which, when he sells two', () => {
      const world = worldOf({
        vell: captain('vell', 'Vell', [
          ['lirra', 30],
          ['keton', 12],
        ]),
      });
      const typed = (service) =>
        services.typed(world, saveOf(100, aboard), {
          verb: 'trade',
          targets: ['vell'],
          params: { trade: { service } },
        });
      expect(typed('the ship to Keton').params).toMatchObject({ id: 'to-keton', price: 12 });
      expect(typed('passage').params.which).toMatch(/^Which do you mean: passage to/);
    });
  });
});

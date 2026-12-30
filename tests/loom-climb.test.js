'use strict';

/**
 * Climbing over low things (planning/npc-types.md §3.2 HT2, §4.9; L-758 /
 * #1100): a wall or an object at most 4 ft high is climbed over for the
 * system's `climb`, once for each on the way; a path goes round when that's
 * cheaper; higher things still block; nobody stops on top; the preview is
 * the charge, and the step says what was climbed. Under both built-in
 * systems, with different prices and with 'never'. Pure; no emulator.
 *
 * Run: cd tests && npx jest loom-climb --verbose
 */

const { BUILT_IN, validateSystem } = require('../functions/loom-canon/systems');
const apRules = require('../functions/loom-canon/ap');
const mp = require('../functions/loom-canon/map-paths');
const geo = require('../functions/loom-canon/map-geometry');
const sheets = require('../functions/loom-canon/sheets');
const mapView = require('../functions/loom-turn/map-view');
const { planStep } = require('../functions/loom-turn/steps');
const { evaluate } = require('../functions/loom-turn/adjudicate');
const { planTurn } = require('../functions/loom-modules/combat/tactics');

const copyOf = (v) => JSON.parse(JSON.stringify(v));
const ring = (id, name, x, y, w, h, height, extra = {}) => ({
  id,
  name,
  material: 'wood',
  height,
  blocksSight: false,
  points: [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
    [x, y],
  ],
  ...extra,
});
// A room 10 × 7 squares (50 × 35 ft), its way out at (0, 6).
const room = (geometry, extra = {}) => ({
  id: 'bm_room',
  name: 'The room',
  width: 10,
  height: 7,
  entries: [{ id: 'in', x: 0, y: 6 }],
  exits: [{ id: 'out', name: 'the way out', x: 0, y: 6, to: 'out' }],
  features: [],
  geometry: geo.normalize(geometry),
  ...extra,
});
// The bar, wall to wall along row 2 (y 10–15 ft), 3 ft high.
const barAt = (height) => room({ walls: [ring('bar', 'the bar', 0, 10, 50, 5, height)] });
const BAR = barAt(3);
const START = { x: 5, y: 4 };
const BEHIND = { x: 5, y: 1 };

const systemWith = (id, climb) => {
  const s = copyOf(BUILT_IN[id]);
  if (climb !== undefined) s.ap.costs.climb = climb;
  return s;
};
const worldOf = (system, map) => ({
  id: 'w',
  name: 'W',
  system,
  locations: { room: { id: 'room', name: 'The room', battleMap: { mapId: map.id } } },
  places: {},
  factions: {},
  lore: {},
  rules: {},
  battleMaps: { [map.id]: map },
  characters: {},
});
const saveOf = (system, cell, { ap = 40, traits, conditions, ...extra } = {}) => ({
  location: 'room',
  mapId: 'bm_room',
  cell,
  doors: {},
  character: {
    name: 'Tam',
    inventory: [],
    sheet: { ...sheets.defaultSheet(system, traits ? { traits } : {}), ...(conditions || {}) },
  },
  turn: { n: 1, ap, kept: 0, plan: null },
  recentSummary: '',
  ...extra,
});
const spent = (save, step) => save.turn.ap - step.turn.ap;
// The page's own preview of the same move: loomGetMap's view and prices,
// through JSON, on the shared planner.
const previewOf = (world, save, cell) => {
  const view = copyOf(mapView.battleView(world, save, null));
  const turn = copyOf(mapView.turnView(save, world));
  const plan = mp.viewPlanner(view, turn.prices, { goal: cell });
  return mp.moveTo(plan, mp.centreOf(save.cell), { cell }, turn.ap);
};

describe.each([
  ['d20-fantasy', undefined, 4],
  ['d20-fantasy', 7, 7],
  ['pool-scifi', undefined, 4],
  ['pool-scifi', 2, 2],
])('climbing under %s, climb %s', (id, own, climb) => {
  const system = systemWith(id, own);
  const world = worldOf(system, BAR);

  test('the bar is climbed when it is the only way, for its price once, and said', () => {
    expect(validateSystem(system).errors).toEqual([]);
    const save = saveOf(system, START);
    const step = planStep(world, save, { cell: BEHIND });
    expect(step.cell).toEqual(BEHIND);
    expect(spent(save, step)).toBe(3 + climb); // 15 ft, and over
    expect(step.lines).toContain('You climb over the bar.');
  });

  test('the preview is the charge, and names what it climbs', () => {
    const save = saveOf(system, START);
    const preview = previewOf(world, save, BEHIND);
    expect(preview.path.ap).toBe(3 + climb);
    expect(preview.path.climbs).toEqual([expect.objectContaining({ id: 'bar', name: 'the bar' })]);
    expect(preview.walk).toMatchObject({ spent: 3 + climb, reached: true });
  });

  test('short of the AP to get over, it stops before it, never on top', () => {
    for (let ap = 0; ap < 3 + climb; ap++) {
      const save = saveOf(system, START, { ap });
      const step = planStep(world, save, { cell: BEHIND });
      expect(step.cell.y).toBeGreaterThan(2);
      expect(step.point.y).toBeGreaterThanOrEqual(16.25 - 1e-6);
      expect(step.climbLines).toBeUndefined();
      expect(spent(save, step)).toBe(previewOf(world, save, BEHIND).walk.spent);
      expect(step.turn.plan.to).toEqual(BEHIND);
    }
  });

  test('typed, the walk tells NARRATE what was climbed', () => {
    const map = { ...BAR, features: [{ id: 'stove', name: 'the stove', ...BEHIND }] };
    const action = { verb: 'move', targets: ['feature:stove'], params: {} };
    const out = evaluate(action, {}, saveOf(system, START), 10, worldOf(system, map));
    expect(out.outcome).toBe('success');
    expect(out.constraints).toEqual(['You climb over the bar.', 'You move to the stove.']);
  });

  test('nobody is sent to stop on it', () => {
    expect(planStep(world, saveOf(system, START), { cell: { x: 5, y: 2 } })).toEqual({
      refused: "There's no room for you there.",
    });
    const plan = mp.planner(BAR, { prices: apRules.pricesOf(system, sheets.defaultSheet(system)) });
    const reached = mp.reachable(plan, mp.centreOf(START), 12);
    expect(reached.some((c) => c.y < 2)).toBe(true); // over it
    expect(reached.some((c) => c.y === 2)).toBe(false);
    expect(reached.find((c) => c.x === 5 && c.y === 1).ap).toBe(3 + climb);
  });

  test('a figure climbs by the same price', () => {
    const prices = apRules.pricesOf(system, sheets.defaultSheet(system));
    const sword = { id: 'sword', name: 'Sword', reach: 1 };
    const turn = (me) =>
      planTurn({
        me: { cell: START, attacks: [sword], role: 'brute', speed: 6, ...me },
        foes: [{ id: 'player', cell: { x: 5, y: 0 }, health: { current: 9, max: 9 } }],
        occupied: new Map([['5,0', 'player']]),
        map: BAR,
      });
    const last = (plan) => plan.path[plan.path.length - 1];
    expect(last(turn({ ap: 30, prices, attackAp: { sword: 10 } })).square.y).toBe(1);
    // With no climbing, there's no way.
    const none = turn({ ap: 30, prices: { ...prices, climb: Infinity }, attackAp: { sword: 10 } });
    expect(none.path).toEqual([]);
    // With AP off, it's a step more of their speed.
    expect(last(turn({})).square.y).toBe(1);
  });
});

describe.each(['d20-fantasy', 'pool-scifi'])('low things under %s', (id) => {
  const system = systemWith(id);
  const go = (map, cell, options, from = START) => {
    const save = saveOf(options.system || system, from, options);
    const step = planStep(worldOf(options.system || system, map), save, { cell });
    return { ...step, spent: step.turn && spent(save, step) };
  };

  test("'never' in the system blocks as before, whatever a trait says", () => {
    const never = systemWith(id, 'never');
    never.sheet.traits = [{ id: 'nimble', name: 'Nimble', costs: { climb: 1 } }];
    expect(validateSystem(never).errors).toEqual([]);
    for (const traits of [[], ['nimble']]) {
      expect(go(BAR, BEHIND, { system: never, traits }).refused).toBe(
        "There's no way there from here."
      );
    }
    // The page has no price for it either.
    const save = saveOf(never, START);
    const world = worldOf(never, BAR);
    expect(copyOf(mapView.turnView(save, world)).prices.climb).toBeNull();
    expect(previewOf(world, save, BEHIND)).toEqual({ none: 'way' });
    // Only climbing can be switched off by the system.
    const still = systemWith(id);
    still.ap.costs.move = 'never';
    expect(validateSystem(still).errors.join(' ')).toContain('ap.costs.move must be a whole');
  });

  test('a trait’s or a condition’s price is paid', () => {
    const s = systemWith(id);
    s.sheet.traits = [
      { id: 'nimble', name: 'Nimble', costs: { climb: 1 } },
      { id: 'stiff', name: 'Stiff', costs: { climb: 'x2' } },
      { id: 'legless', name: 'On wheels', costs: { climb: 'never' } },
    ];
    expect(validateSystem(s).errors).toEqual([]);
    expect(go(BAR, BEHIND, { system: s, traits: ['nimble'] }).spent).toBe(4);
    expect(go(BAR, BEHIND, { system: s, traits: ['stiff'] }).spent).toBe(11);
    expect(go(BAR, BEHIND, { system: s, traits: ['legless'] }).refused).toBeTruthy();
  });

  test('a low table is gone round when that is cheaper, over when it isn’t', () => {
    // A table in the middle of the floor, 5 × 3 ft, across the straight way.
    const table = (size) => room({ objects: [{ id: 't', kind: 'table', at: [27.5, 15], size }] });
    const round = go(table([5, 3]), BEHIND, {});
    expect(round.climbLines).toBeUndefined();
    expect(round.spent).toBe(4);
    // One 40 ft long, in a room of 50, is climbed, by its kind's name.
    const over = go(table([40, 3]), BEHIND, {});
    expect(over.climbLines).toEqual(['You climb over the table.']);
    expect(over.spent).toBe(7);
  });

  test('a wall above 4 ft is never climbed; one of 4 ft is; one with no height never', () => {
    expect(go(barAt(4), BEHIND, {}).cell).toEqual(BEHIND);
    for (const height of [4.5, 8, undefined]) {
      expect(go(barAt(height), BEHIND, {}).refused).toBe("There's no way there from here.");
    }
  });

  test('an object goes by its own height, else its kind’s', () => {
    const across = (extra) =>
      room({ objects: [{ id: 'o', kind: 'table', at: [25, 15], size: [50, 3], ...extra }] });
    expect(go(across({}), BEHIND, {}).cell).toEqual(BEHIND);
    expect(go(across({ height: 6 }), BEHIND, {}).refused).toBeTruthy();
    expect(go(across({ kind: 'statue' }), BEHIND, {}).refused).toBeTruthy();
    expect(go(across({ kind: 'statue', height: 2 }), BEHIND, {}).cell).toEqual(BEHIND);
  });

  test('two low things are paid for each; a fence line is one', () => {
    const two = room({
      walls: [
        {
          id: 'f1',
          name: 'the fence',
          material: 'fence',
          height: 3,
          points: [
            [0, 10],
            [50, 10],
          ],
        },
        {
          id: 'f2',
          name: 'the rail',
          material: 'wood',
          height: 3,
          points: [
            [0, 17],
            [50, 17],
          ],
        },
      ],
    });
    const step = go(two, BEHIND, {});
    expect(step.spent).toBe(3 + 2 * 4);
    expect(step.climbLines).toEqual(['You climb over the rail and the fence.']);
  });

  test('a low fence round a yard is crossed, its inside walked; a counter is one thing', () => {
    // Round all of the map.
    const yard = room({ walls: [ring('fence', 'the fence', 1, 1, 48, 33, 3)] });
    const inside = go(yard, BEHIND, {});
    expect(inside.cell).toEqual(BEHIND);
    expect(inside.climbLines).toBeUndefined();
    // A pen with no gate, 20 × 20 ft: into it, and stopping there.
    const pen = room({ walls: [ring('pen', 'the pen', 15, 0, 20, 20, 3)] });
    const into = go(pen, BEHIND, {});
    expect(into.cell).toEqual(BEHIND);
    expect(into.climbLines).toEqual(['You climb over the pen.']);
    // An L-shaped counter, 5 ft deep, is climbed once, and never stood on.
    const counter = {
      ...ring('l', 'the counter', 0, 0, 1, 1, 3),
      points: [
        [0, 10],
        [50, 10],
        [50, 35],
        [45, 35],
        [45, 15],
        [0, 15],
        [0, 10],
      ],
    };
    const over = go(room({ walls: [counter] }), BEHIND, {});
    expect(over.climbLines).toEqual(['You climb over the counter.']);
    expect(over.spent).toBe(3 + 4);
    expect(go(room({ walls: [counter] }), { x: 5, y: 2 }, {}).refused).toBeTruthy();
    // An obstacle from before geometry is a block of squares, whatever its size.
    const block = room({ walls: [ring('layer-pool', 'the pool', 15, 0, 20, 20, 3)] });
    expect(go(block, BEHIND, {}).refused).toBe("There's no room for you there.");
  });

  test('half seen, the preview is still the charge', () => {
    // The yard's way in and out not seen yet.
    const map = room({
      walls: [ring('fence', 'the fence', 1, 1, 48, 33, 3), ring('bar', 'the bar', 1, 10, 48, 5, 3)],
    });
    const world = worldOf(system, map);
    const save = saveOf(system, START);
    const known = {};
    for (let x = 2; x < 9; x++) for (let y = 0; y < 5; y++) known[x + ',' + y] = true;
    const step = planStep(world, save, { cell: BEHIND }, known);
    expect(step.cell).toEqual(BEHIND);
    const view = copyOf(mapView.battleView(world, save, null));
    const turn = copyOf(mapView.turnView(save, world));
    const plan = mp.viewPlanner(view, turn.prices, {
      goal: BEHIND,
      known: (sq) => Boolean(known[sq.x + ',' + sq.y]),
    });
    const preview = mp.moveTo(plan, mp.centreOf(START), { cell: BEHIND }, turn.ap);
    expect(preview.walk.spent).toBe(spent(save, step));
    expect(preview.path.climbs.map((l) => l.id)).toEqual(['bar']);
  });

  test('someone squeezed against it steps away free, and pays to go over', () => {
    const at = { gridPoint: { x: 27.5, y: 15.4 } };
    const from = { x: 5, y: 3 };
    const away = go(BAR, { x: 5, y: 5 }, at, from);
    expect(away.climbLines).toBeUndefined();
    expect(away.spent).toBe(3);
    const over = go(BAR, BEHIND, at, from);
    expect(over.climbLines).toEqual(['You climb over the bar.']);
    expect(over.spent).toBe(2 + 4);
  });

  test('over a parapet onto a drop is a fall', () => {
    const roof = room({
      ground: [
        {
          id: 'roof',
          material: 'stone',
          height: 20,
          shape: { rect: { x: 0, y: 15, w: 50, h: 20 } },
        },
      ],
      walls: [
        {
          id: 'p',
          name: 'the parapet',
          material: 'stone',
          height: 3,
          points: [
            [0, 15],
            [50, 15],
          ],
        },
      ],
    });
    const step = go(roof, BEHIND, {});
    expect(step.fall).toEqual({ feet: 20, mapId: 'bm_room' });
    expect(step.climbLines).toEqual(['You climb over the parapet.']);
  });

  test('someone who comes into view while climbing stops the walk past it, not before', () => {
    // A tall screen beside the bar hides them until the bar's top.
    const map = room({
      walls: [
        ring('bar', 'the bar', 0, 10, 50, 5, 3),
        {
          id: 'screen',
          material: 'wood',
          points: [
            [0, 9.9],
            [24, 9.9],
          ],
        },
      ],
    });
    const world = worldOf(system, map);
    world.characters.odo = { id: 'odo', name: 'Odo', locationId: 'room', cell: { x: 1, y: 0 } };
    const save = saveOf(system, START);
    const step = planStep(world, save, { cell: { x: 6, y: 0 } });
    expect(step.cell.y).toBeLessThan(2);
    expect(step.lines.join(' ')).toContain('Odo');
  });

  test('with AP off, a climb is free', () => {
    const off = { ...systemWith(id), ap: false };
    const step = go(BAR, BEHIND, { system: off });
    expect(step.cell).toEqual(BEHIND);
    expect(step.spent).toBe(0);
    expect(step.lines).toContain('You climb over the bar.');
  });
});

test('builders’ checks don’t climb unless asked', () => {
  const entries = [{ x: 0, y: 6 }];
  expect(mp.squaresReached(BAR, entries)['5,1']).toBeUndefined();
  expect(mp.squaresReached(BAR, entries, { climb: true })['5,1']).toBe(true);
});

test('the rules reference lists the climb', () => {
  const costs = apRules.rulesView(BUILT_IN['d20-fantasy']).costs;
  expect(costs).toContainEqual({ id: 'climb', name: 'Climbing over something low', ap: 4 });
});

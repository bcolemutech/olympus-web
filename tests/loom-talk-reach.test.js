'use strict';

/**
 * Talk reach (planning/npc-types.md §3.2 HT1, §4.8; L-757 / #1099): on a
 * battle map, out of a fight, talking with someone needs them in sight and
 * within 6 squares (functions/loom-turn/adjudicate.js), and out of range the
 * walk offered ends at the cheapest square in range that sees them
 * (functions/loom-turn/reach.js), not beside them, as with an innkeeper shut
 * in behind his bar. Under both built-in systems.
 * Pure; no emulator.
 *
 * Run: cd tests && npx jest loom-talk-reach --verbose
 */

const { BUILT_IN } = require('../functions/loom-canon/systems');
const sheets = require('../functions/loom-canon/sheets');
const sight = require('../functions/loom-canon/sight');
const { evaluate, needsBeside, NOBODY_SEEN } = require('../functions/loom-turn/adjudicate');
const { reachPlan } = require('../functions/loom-turn/reach');
const custom = require('../functions/loom-turn/custom');
const { gridMap } = require('./helpers/grid');

// A tavern 14 × 10: the bar along row 1 and its end at (6, 0), with barrels,
// shut Odo in behind it; a back room (x ≥ 10, y < 3) with Rennick in it, its
// door shut.
const TAVERN = gridMap({
  id: 'bm_tavern',
  name: 'The tavern',
  width: 14,
  height: 10,
  image: null,
  entries: [{ id: 'front', x: 6, y: 8 }],
  exits: [{ id: 'street', name: 'the street', x: 6, y: 9, to: 'out' }],
  features: [{ id: 'fire', name: 'the fire', x: 1, y: 5 }],
  walls: [
    {
      points: [
        { x: 10, y: 0 },
        { x: 10, y: 3 },
        { x: 11, y: 3 },
      ],
    },
    {
      points: [
        { x: 12, y: 3 },
        { x: 14, y: 3 },
      ],
    },
  ],
  doors: [{ id: 'back', name: 'the back door', from: { x: 11, y: 3 }, to: { x: 12, y: 3 } }],
  obstacles: [
    { id: 'bar', name: 'the bar', kind: 'low', x: 2, y: 1, w: 5 },
    { id: 'bar-end', name: 'the bar', kind: 'low', x: 6, y: 0 },
    { id: 'barrels', name: 'barrels', kind: 'low', x: 0, y: 0, w: 2, h: 2 },
  ],
});
const person = (id, name, x, y) => ({
  id,
  name,
  locationId: 'loc_inn',
  cell: { x, y },
  actions: [{ id: 'chat', label: 'Pass the time', category: 'talk', rule: 'They chat.' }],
});
const worldOf = (system) => ({
  id: 'w-inn',
  name: 'The Inn',
  system,
  locations: {
    loc_inn: {
      id: 'loc_inn',
      name: 'The inn',
      battleMap: { mapId: 'bm_tavern' },
      connections: [],
      npcIds: [],
      factionIds: [],
    },
  },
  places: {},
  factions: {},
  lore: {},
  rules: {},
  battleMaps: { bm_tavern: TAVERN },
  characters: {
    odo: person('odo', 'Odo', 4, 0),
    drover: person('drover', 'a drover', 6, 6),
    rennick: person('rennick', 'Rennick', 11, 0),
  },
});
const far = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const ODO = { x: 4, y: 0 };

describe.each(['d20-fantasy', 'pool-scifi'])('talk reach under %s', (id) => {
  const system = BUILT_IN[id];
  const world = worldOf(system);
  const at = (cell, extra = {}) => ({
    location: 'loc_inn',
    placeId: null,
    mapId: 'bm_tavern',
    cell,
    doors: {},
    character: { name: 'Tam', inventory: [], sheet: sheets.defaultSheet(system) },
    turn: { n: 1, ap: 20, kept: 0, plan: null },
    recentSummary: '',
    ...extra,
  });
  const to = (verb, target) => ({ verb, targets: [target], params: {} });
  const act = (verb, target, save) => evaluate(to(verb, target), {}, save, 10, world);
  const walk = (verb, target, save) => reachPlan(world, save, to(verb, target));

  test('in sight at 5 squares: talked to, with no walk', () => {
    const save = at({ x: 5, y: 5 });
    expect(walk('talk', 'odo', save)).toBeNull();
    expect(act('talk', 'odo', save).outcome).toBe('success');
  });

  test('telling someone the work is done is talk too: no roll, nor any walk (#1146)', () => {
    const save = at({ x: 5, y: 5 });
    for (const verb of ['report', 'inform', 'announce']) {
      expect(walk(verb, 'odo', save)).toBeNull();
      const done = act(verb, 'odo', save);
      expect(done.outcome).toBe('success');
      expect(done.roll).toBeUndefined();
    }
  });

  test('at 6 squares still; at 7 not', () => {
    expect(act('ask', 'odo', at({ x: 4, y: 6 })).outcome).toBe('success');
    expect(act('ask', 'odo', at({ x: 4, y: 7 }))).toMatchObject({
      outcome: 'blocked',
      constraints: ['You need to be closer to Odo (within 6 squares).'],
    });
  });

  test('at 8 squares: a walk to a square in range that sees them, and no nearer', () => {
    const save = at({ x: 6, y: 8 });
    const plan = walk('talk', 'odo', save);
    expect(plan).toMatchObject({ kind: 'map', name: 'Odo', toward: true, thisTurn: true });
    expect(far(plan.cell, ODO)).toBe(6);
    expect(sight.sees(TAVERN, { cell: plan.cell }, ODO, {})).toBe(true);
    // From there, talk is done with no more walking.
    expect(walk('talk', 'odo', at(plan.cell))).toBeNull();
    expect(act('talk', 'odo', at(plan.cell)).outcome).toBe('success');
  });

  test('never to a square someone stands on, nor one not seen yet', () => {
    // The drover has (6, 6), straight ahead.
    expect(walk('talk', 'odo', at({ x: 6, y: 8 })).cell).not.toEqual({ x: 6, y: 6 });
    const known = {};
    for (let x = 0; x < 14; x++) for (let y = 7; y < 10; y++) known[x + ',' + y] = true;
    known['3,6'] = true;
    const plan = reachPlan(world, at({ x: 6, y: 8 }), to('talk', 'odo'), known);
    expect(plan.cell).toEqual({ x: 3, y: 6 });
  });

  test('shut in behind the bar, Odo is talked to; to whisper, the bar is climbed (L-758)', () => {
    const save = at({ x: 4, y: 3 });
    expect(act('talk', 'odo', save).outcome).toBe('success');
    const over = walk('whisper', 'odo', save);
    expect(over).toMatchObject({ name: 'Odo', climbs: 'the bar', thisTurn: true });
    expect(over.cell.y).toBe(0);
    // Where a system doesn't climb, there's no way to him.
    const never = JSON.parse(JSON.stringify(system));
    never.ap.costs.climb = 'never';
    expect(reachPlan(worldOf(never), save, to('whisper', 'odo'))).toEqual({
      refused: "There's no way to Odo from here.",
    });
    expect(act('whisper', 'odo', save).constraints).toEqual(['You need to be beside Odo.']);
  });

  test('a whisper, a hand on someone and a close look still need them beside you', () => {
    const save = at({ x: 6, y: 3 });
    for (const verb of ['whisper', 'shove', 'pickpocket', 'examine']) {
      expect(act(verb, 'drover', save).constraints).toEqual(['You need to be beside a drover.']);
    }
    const plan = walk('whisper', 'drover', save);
    expect(far(plan.cell, { x: 6, y: 6 })).toBe(1);
    expect(plan.toward).toBeUndefined();
  });

  test('someone out of sight is neither talked to nor walked to', () => {
    const save = at({ x: 11, y: 4 });
    expect(act('talk', 'rennick', save).constraints).toEqual([NOBODY_SEEN]);
    expect(walk('talk', 'rennick', save)).toBeNull();
  });

  test('their custom actions keep the same range and the same words', () => {
    const refusal = (cell) =>
      custom.reachRefusal(world, at(cell), custom.locate(world, at(cell), 'odo'));
    expect(refusal({ x: 4, y: 6 })).toBeNull();
    expect(refusal({ x: 4, y: 7 })).toBe('You need to be closer to Odo (within 6 squares).');
  });
});

test('in a fight, words carry as before: no range on talk, the rest as it was', () => {
  expect(needsBeside('talk', true)).toBe(false);
  expect(needsBeside('whisper', true)).toBe(false);
  expect(needsBeside('haggle', true)).toBe(true);
  expect(needsBeside('haggle', false)).toBe(false);
  expect(needsBeside('shove', true)).toBe(true);
});

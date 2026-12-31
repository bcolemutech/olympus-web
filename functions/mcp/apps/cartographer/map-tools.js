'use strict';

const { z } = require('zod');
const { FieldValue } = require('firebase-admin/firestore');
const { ToolError } = require('../../registry');
const maps = require('../../../loom-canon/maps');
const positions = require('../../../loom-canon/positions');
const layers = require('../../../loom-canon/layers');
const layerGeometry = require('../../../loom-canon/layer-geometry');
const mapPaths = require('../../../loom-canon/map-paths');
const areas = require('../../../loom-canon/areas');
const mapAreas = require('../../../loom-canon/map-areas');
const apRules = require('../../../loom-canon/ap');
const hazards = require('../../../loom-canon/hazards');
const { systemOf } = require('../../../loom-canon/checks');
const customRules = require('../../../loom-canon/custom-actions');
const {
  worldId,
  entityId,
  challenge,
  triggers,
  customActions,
  personTypes,
  personRules,
  carries,
} = require('./schemas');
const geo = require('../../../loom-canon/map-geometry');
const placed = require('../../../loom-modules/items/placed');
const { helpers } = require('./write-tools');
const views = require('./views');
const figures = require('../../../loom-modules/combat/figures');
const scale = require('../../../loom-canon/scale');
const { tokenInput, writeToken } = require('./token-tools');

// The Cartographer's MCP battle-map tools (planning/the-loom-layered-worlds.md
// §9; L-352 / #401): Claude draws the grids that points of interest and places
// in town are walked on (loom-canon/maps.js), and assigns them. They run
// through the same validated, versioned edits as the world tools (writer.js).
//
//   - A map has at least one entry and one exit, every cell it names is on its
//     grid, no two exits share a cell, and no feature sits on an exit (stepping
//     onto an exit leaves by it).
//   - An exit to another map names a live map, and an entry on it that exists;
//     changing a map can't remove an entry another map's exit leads to.
//   - Points of interest and places in town take maps; settlements have towns.
//   - Walls, doors and obstacles (L-622 / #447; loom-canon/layers.js) pass its
//     checks: on the grid and its lines, nothing blocking an entry or exit,
//     every entry able to reach an exit. Given with the grid, or alone with
//     set_map_layers; replacing a grid without them keeps them.
//   - Characters standing on a map (L-641) are warned about when a change
//     leaves them off the grid or on something they can't stand on. Giving a
//     place another map, or none, moves its characters to a position there
//     (L-682): a free square near the new map's entry, or the place's door in
//     town; a point of interest without a map needs none.
//
//   - Hazards (L-815; loom-canon/hazards.js): a gas cloud, a fire, thorns, set
//     with set_hazards: an area on the grid, the effect it puts on (one of the
//     world's system's conditions, with how long and its save), checked
//     against the map and the system. Replacing a grid keeps them, warning
//     about any that no longer fit it.
//   - Areas (#670; loom-canon/map-areas.js): named stretches of the map (the
//     back room, behind the bar), outlines on the grid's corners, for the
//     player's label and the GM's sense of where they are; never clicked.
//     Given with the grid or with set_map_layers; replacing a grid without
//     them keeps them. A feature whose name sounds like a space is warned
//     about, as a candidate to be an area.
//
// Images can't be sent over MCP: they are uploaded on the Cartographer page.
// Removing a map is retire_entity (type battleMap), in write-tools.js.

const { live, newId, changedFields } = helpers;

const coord = z
  .number()
  .int()
  .min(0)
  .max(maps.MAX_SIDE - 1);
const cellId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'ids are lowercase letters, digits and dashes')
  .describe('Unique on this map, e.g. "front-door". Typed moves name it.');
const label = z.string().trim().min(1).max(60);
const entry = z.strictObject({ id: cellId, x: coord, y: coord });
// What using a feature or working a door costs in action points, in place of
// the system's (L-831; a stiff lever 8, a rusted portcullis 10).
const ownAp = z
  .number()
  .int()
  .min(1)
  .max(apRules.MAX_COST)
  .optional()
  .describe("Its own cost in action points, in place of the system's (a rusted portcullis 10).");
// A long action (L-832; action points CT4): one that takes more AP than a
// turn has, put in over several turns until it's done.
const longAction = (example) =>
  z
    .strictObject({
      ap: z.number().int().min(1).max(1000).describe('The AP it takes in all.'),
    })
    .optional()
    .describe(
      `Makes it a long action, worked at over several turns until its AP are put in (${example}).`
    );
const feature = z.strictObject({
  id: cellId,
  name: label.describe('As players would say it: "the bar".'),
  x: coord,
  y: coord,
  ap: ownAp,
  long: longAction('a ritual circle: { ap: 40 }'),
  actions: customActions
    .optional()
    .describe('Its custom actions (L-743), as set_actions sets them: "Pull the lever".'),
});
const exit = z.strictObject({
  id: cellId,
  name: label.describe('As players would say it: "the front door".'),
  x: coord,
  y: coord,
  to: z
    .union([
      z.literal('out'),
      z.strictObject({
        map: entityId('battle map', 'list_battle_maps'),
        entry: cellId.optional().describe('An entry on that map; its first if left out.'),
      }),
    ])
    .describe('"out" (back to the town, or the world), or { map, entry }: another map.'),
});
// Layers (L-622): corners are the grid points between squares, so square
// (x, y) runs from corner (x, y) to (x + 1, y + 1), as in SVG art.
const corner = z.number().int().min(0).max(maps.MAX_SIDE);
const point = z.strictObject({ x: corner, y: corner });
// Areas (#670): outlines on the same corners.
const area = z.strictObject({
  id: cellId,
  name: label.describe('As players would say it: "the back room", "behind the bar".'),
  polygon: z
    .array(point)
    .min(3)
    .max(mapAreas.MAX_CORNERS)
    .describe(
      'Its outline: corners of the grid, in order around it (square (x, y) runs from corner ' +
        '(x, y) to (x + 1, y + 1)), e.g. the 4 × 3 squares at the top-left are ' +
        '[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }]. A square is in it ' +
        'when its centre is.'
    ),
});
const AREAS = z.array(area).max(mapAreas.MAX_AREAS);
const wall = z
  .strictObject({
    points: z
      .array(point)
      .min(2)
      .max(200)
      .describe('Corners along the grid lines, each run straight across or down.'),
  })
  .describe('A wall: a line along the grid lines, between squares.');
const door = z.strictObject({
  id: cellId,
  name: label.describe('As players would say it: "the cellar door".'),
  from: point.describe('One end: a corner.'),
  to: point.describe('The other end: the next corner along the grid line (one square long).'),
  locked: z.boolean().optional().describe('Locked doors stop players until opened.'),
  ap: ownAp,
  long: longAction('picking a hard lock: { ap: 30 }'),
  key: label
    .optional()
    .describe('What opens it when locked: a catalog item’s id (list_items) or an item’s name.'),
  difficulty: z
    .number()
    .int()
    .min(5)
    .max(30)
    .optional()
    .describe('How hard its lock is to pick or force (a d20 roll must reach it); 15 if left out.'),
});
const obstacle = z.strictObject({
  id: cellId,
  name: label.describe('As players would say it: "the bar", "a pillar".'),
  kind: z
    .enum(layers.KINDS)
    .describe(
      'solid blocks movement and sight (a pillar); low blocks movement only (a table, the bar, ' +
        'a pit); difficult costs 2 movement a square (rubble, mud).'
    ),
  x: coord,
  y: coord,
  w: z
    .number()
    .int()
    .min(1)
    .max(maps.MAX_SIDE)
    .optional()
    .describe('Squares across; 1 if left out.'),
  h: z.number().int().min(1).max(maps.MAX_SIDE).optional().describe('Squares down; 1 if left out.'),
});
// Hazards (L-815): an area, the effect it puts on, and its save.
const hazardArea = z
  .strictObject({
    shape: z
      .enum(['burst', 'cone', 'line', 'square'])
      .describe(
        'burst: every square within radius (a diagonal step counts one, so a square of ' +
          'squares); cone: a 90° wedge out from beside the origin, length long, toward facing; ' +
          'line: a strip out from beside the origin, length long and width wide (1); square: ' +
          'size × size squares with the origin its top-left.'
      ),
    x: coord.describe('The origin square.'),
    y: coord,
    radius: z.number().int().min(1).max(areas.MAX_REACH).optional().describe('burst'),
    length: z.number().int().min(1).max(areas.MAX_REACH).optional().describe('cone, line'),
    width: z.number().int().min(1).max(areas.MAX_REACH).optional().describe('line; 1 if left out'),
    size: z.number().int().min(1).max(areas.MAX_REACH).optional().describe('square'),
    facing: z.enum(Object.keys(areas.FACINGS)).optional().describe('cone, line (north is up)'),
  })
  .describe(
    'Squares whose centre is inside, in line of effect from the origin: walls and closed ' +
      'doors stop it.'
  );
const hazardEffect = z.strictObject({
  condition: z
    .string()
    .min(1)
    .max(40)
    .describe("One of the world's system's conditions (get_system: sheet.conditions)."),
  duration: z
    .union([
      z.strictObject({ rounds: z.number().int().min(1).max(100) }),
      z.strictObject({ turns: z.number().int().min(1).max(100) }),
      z.strictObject({
        seconds: z
          .number()
          .int()
          .min(1)
          .max(30 * 86400),
      }),
      z.strictObject({ untilSaved: z.literal(true) }),
    ])
    .describe(
      '{ turns } (End turn ticks them; a round is a turn until combat), { seconds } of game ' +
        'time, or { untilSaved: true } (needs a save at the end of each turn).'
    ),
  save: z
    .strictObject({
      skill: z.string().min(1).max(40).optional(),
      attribute: z.string().min(1).max(40).optional(),
      against: z
        .union([z.string().min(1).max(200), z.number()])
        .describe(
          'A rung of the ladder ("Moderate"), a number on the d20 scale locks use (placed on ' +
            "the system's ladder), or a formula."
        ),
      when: z
        .union([z.enum(['apply', 'endOfTurn']), z.array(z.enum(['apply', 'endOfTurn'])).min(1)])
        .describe('apply: rolled when it lands, to resist it; endOfTurn: to shake it off.'),
    })
    .optional()
    .describe('The check the character rolls against it (their skill or attribute).'),
});
const hazard = z.strictObject({
  id: cellId,
  name: label.describe('As players would say it: "the gas", "the burning oil".'),
  description: z
    .string()
    .trim()
    .max(300)
    .optional()
    .describe('What it looks like, for the narrator: "a yellow fog, low to the floor".'),
  area: hazardArea,
  effect: hazardEffect,
  hidden: z
    .union([
      z.literal(true),
      z.strictObject({
        dc: z
          .union([z.number().min(0).max(40), z.string().trim().min(1).max(40)])
          .optional()
          .describe('How hard it is to notice: a number, or a rung ("Hard"). Default Moderate.'),
      }),
    ])
    .optional()
    .describe(
      'A trap the player does not see until they notice or search it out (L-927): true, or ' +
        '{ dc }. Until then it is not drawn, but it still springs when walked into.'
    ),
});

// Figures placed from a stat block (L-824; loom-modules/combat/figures.js).
const figureGroup = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
    .describe('The group’s id: lowercase letters, digits and dashes ("bandits").'),
  name: label.describe('What one is called: "Bandit". Several are numbered: "Bandit 3".'),
  description: z.string().trim().max(300).optional().describe('What they look like.'),
  statBlock: z
    .union([z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/), z.object({}).passthrough()])
    .describe(
      'Their stat block, as set_sheet takes it: { attributes (every one), skills?, ' +
        'resources?, level?, traits?, attacks? }; or a named stat block’s id (L-393; ' +
        'list_stat_blocks), whose changes reach them.'
    ),
  overrides: z
    .object({})
    .passthrough()
    .optional()
    .describe('What differs from the stat block: a partial one.'),
  side: z
    .enum(figures.SIDES)
    .optional()
    .describe(
      'hostile (the default), party, neutral, or wary: they challenge before they fight ' +
        '(L-392), turning hostile when attacked, when their challenge’s check fails, or by a ' +
        'trigger.'
    ),
  challenge: challenge.optional(),
  triggers: triggers.optional(),
  role: z
    .enum(figures.ROLES)
    .optional()
    .describe('How they fight (default: archer with a ranged attack, else brute).'),
  posture: z
    .enum(figures.POSTURES)
    .optional()
    .describe('How much risk they take (default steady).'),
  leader: z.boolean().optional().describe('Whether their fall shakes the rest.'),
  types: personTypes.optional(),
  rules: personRules.optional(),
  carries: carries
    .optional()
    .describe(
      'What each of them carries (L-773): [{ itemId | soft, qty? }], items of the world ' +
        '(list_items) or soft ones, over their stat block’s; [] for nothing.'
    ),
  token: tokenInput
    .optional()
    .describe(
      'Their picture on the battle map (L-931): { image, crop? }, a library image of kind ' +
        'token or portrait, over their stat block’s; null takes it away. Left out, a group ' +
        'keeps the one it had under the same id.'
    ),
  cells: z
    .array(z.union([z.strictObject({ x: coord, y: coord }), z.literal('auto')]))
    .min(1)
    .max(20)
    .describe(
      'The squares they stand on: one figure each; "auto" for the nearest open square to the ' +
        'entry (L-394).'
    ),
});

// A map's hazards against the world's system (loom-canon/hazards.js): its
// errors as one tool error, its warnings returned.
function checkHazards(world, map, list) {
  const { errors, warnings } = hazards.validate(systemOf(world), map, list);
  if (errors.length) throw new ToolError(errors.join(' '));
  return warnings;
}

const LAYER_SHAPES = {
  walls: z.array(wall).max(200),
  doors: z.array(door).max(60),
  obstacles: z.array(obstacle).max(200),
};

// The layers' checks (loom-canon/layers.js), as one tool error.
function checkLayers(map) {
  const problems = layers.check(map);
  if (problems.length) throw new ToolError(problems.join(' '));
}

// A map's areas checked against its grid (#670): a ToolError naming every
// problem, or nothing.
function checkAreas(map) {
  const errors = mapAreas.validate(map, map.areas || []);
  if (errors.length) throw new ToolError(errors.join(' '));
}

// What to warn about once a map's layers pass: none at all, and features
// nobody can get to (on or beside them) from an entry.
function layerWarnings(map) {
  if (!layerGeometry.hasShapes(map)) {
    return [
      'It has no walls, doors or obstacles: players walk anywhere on it, and a place with it ' +
        'as its own map earns only half its score for a map. Add them with set_map_layers.',
    ];
  }
  const reached = mapPaths.squaresReached(map, map.entries || []);
  // Locked doors open (L-394): what lies behind one isn't walled in.
  const unlocked = mapPaths.squaresReached(map, map.entries || [], { open: () => true });
  // And low things are climbed over (L-758).
  const climbed = mapPaths.squaresReached(map, map.entries || [], {
    open: () => true,
    climb: true,
  });
  const near = (f, by) =>
    [-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => by[`${f.x + dx},${f.y + dy}`]));
  return (map.features || [])
    .filter((f) => !near(f, reached))
    .map((f) =>
      near(f, unlocked)
        ? `${f.name} at (${f.x}, ${f.y}) is behind a locked door: only someone who opens it ` +
          'gets there.'
        : near(f, climbed)
          ? `${f.name} at (${f.x}, ${f.y}) is only reached by climbing over something low ` +
            '(at most 4 ft).'
          : `Nobody can reach ${f.name} at (${f.x}, ${f.y}) from an entry: it's walled in.`
    );
}

// Characters a changed map leaves where nobody can stand (L-641).
function standingWarnings(world, map) {
  const after = { ...world, battleMaps: { ...world.battleMaps, [map.id]: map } };
  return maps.standingOn(after, map).flatMap(({ character, host, cell }) => {
    const problem = maps.squareProblem(after, map, host, cell, character.id);
    return problem
      ? [
          `${character.name} (${character.id}) stands where they can't: ${problem}. Move them ` +
            'with update_character (cell).',
        ]
      : [];
  });
}

// A battle map as the grid tools see it (L-928; EX4): its walls, doors and
// obstacles in squares and corners (its old fields while it has them, else
// read back from its geometry), each of `layers` given in place of its own,
// and `geometry`, what they make with the map's own items kept: what's
// checked, and what's stored. The layers themselves are never stored.
function withGrid(map, layers = {}) {
  const m = map || {};
  const own = layerGeometry.hasLayers(m)
    ? { walls: m.walls || [], doors: m.doors || [], obstacles: m.obstacles || [] }
    : layerGeometry.layersOf(m.geometry);
  const grid = {};
  for (const k of layerGeometry.LAYERS) grid[k] = layers[k] !== undefined ? layers[k] : own[k];
  const geometry = layerGeometry.converted({ ...grid, geometry: layerGeometry.ownOf(m.geometry) });
  return { ...m, ...grid, geometry };
}

// The fields a grid tool writes for new layers: the geometry (or a delete
// when nothing is left), and the old fields deleted where the map still has
// them.
function gridFields(map, grid) {
  const fields = {
    geometry: Object.keys(grid.geometry).length ? grid.geometry : FieldValue.delete(),
  };
  for (const k of layerGeometry.LAYERS)
    if (map && map[k] !== undefined) fields[k] = FieldValue.delete();
  return fields;
}

// A map as stored: without the grid tools' lists.
function stored(map) {
  const out = { ...map };
  for (const k of layerGeometry.LAYERS) delete out[k];
  if (out.geometry && !Object.keys(out.geometry).length) delete out.geometry;
  return out;
}

const layerCounts = (map) => ({
  walls: (map.walls || []).length,
  doors: (map.doors || []).length,
  obstacles: (map.obstacles || []).length,
  areas: (map.areas || []).length,
});

const generic = z
  .strictObject({
    kind: z
      .string()
      .trim()
      .toLowerCase()
      .min(2)
      .max(40)
      .describe('What sort of place it fits: tavern, temple, forest-clearing…'),
    terrain: z.string().trim().toLowerCase().min(2).max(40).nullable().optional(),
  })
  .describe('Makes it generic: reusable, assignable to any number of places.');

// Every way a definition can be wrong, against the world it would join.
function checkMap(world, id, def) {
  const cell = (item) => `(${item.x}, ${item.y})`;
  const onGrid = (item) => item.x < def.width && item.y < def.height;
  for (const [list, what] of [
    [def.entries, 'entry'],
    [def.exits, 'exit'],
    [def.features, 'feature'],
  ]) {
    const ids = new Set();
    for (const item of list) {
      if (ids.has(item.id)) throw new ToolError(`Two ${what} ids are "${item.id}".`);
      ids.add(item.id);
      if (!onGrid(item)) {
        throw new ToolError(
          `The ${what} "${item.id}" at ${cell(item)} is off the ${def.width} × ${def.height} grid.`
        );
      }
    }
  }
  const exitAt = new Map();
  for (const e of def.exits) {
    const key = cell(e);
    if (exitAt.has(key)) {
      throw new ToolError(`The exits "${exitAt.get(key)}" and "${e.id}" share the cell ${key}.`);
    }
    exitAt.set(key, e.id);
  }
  for (const f of def.features) {
    if (exitAt.has(cell(f))) {
      throw new ToolError(
        `The feature "${f.id}" sits on the exit "${exitAt.get(cell(f))}" at ${cell(f)}: ` +
          'stepping onto an exit leaves by it, so move the feature.'
      );
    }
  }
  // A price its features' actions are given needs money, and someone to be paid
  // (L-762). One already there stands, whatever has become of them since.
  const before = ((world.battleMaps || {})[id] || {}).features || [];
  for (const f of def.features) {
    const had = JSON.stringify((before.find((b) => b.id === f.id) || {}).actions);
    if (JSON.stringify(f.actions) === had) continue;
    const problems = (f.actions || []).flatMap((a) => customRules.priceProblems(world, a));
    if (problems.length) throw new ToolError(`The feature "${f.id}": ${problems.join(' ')}`);
  }
  // Exits to other maps (or this one) lead to entries that exist.
  for (const e of def.exits) {
    if (e.to === 'out') continue;
    const target = e.to.map === id ? def : (world.battleMaps || {})[e.to.map];
    if (!target || (e.to.map !== id && target.retired)) {
      throw new ToolError(
        `The exit "${e.id}" leads to "${e.to.map}", which is no live battle map. Use ` +
          'list_battle_maps to see them.'
      );
    }
    if (e.to.entry && !(target.entries || []).some((x) => x.id === e.to.entry)) {
      throw new ToolError(`The exit "${e.id}" leads to an entry "${e.to.entry}" it doesn't have.`);
    }
  }
  // Other maps' exits into this one must still find their entries.
  for (const other of Object.values(world.battleMaps || {})) {
    if (other.id === id || other.retired) continue;
    for (const e of other.exits || []) {
      if (!e.to || e.to === 'out' || e.to.map !== id || !e.to.entry) continue;
      if (!def.entries.some((x) => x.id === e.to.entry)) {
        throw new ToolError(
          `"${e.name}" on ${other.name} (${other.id}) leads to this map's entry ` +
            `"${e.to.entry}", which this change removes. Keep it, or change that exit first.`
        );
      }
    }
  }
}

// A point of interest or a place in town, which takes a battle map.
function mappable(world, id) {
  if ((world.places || {})[id]) return { collection: 'places', entity: live(world, 'place', id) };
  if (world.locations[id]) {
    const location = live(world, 'location', id);
    if ((location.geo || {}).kind === 'settlement') {
      throw new ToolError(
        `${location.name} is a settlement: it has a town, not a battle map. Give one of its ` +
          'places a map (get_town lists them).'
      );
    }
    return { collection: 'locations', entity: location };
  }
  throw new ToolError(
    `No point of interest or place in town "${id}". Use find_locations or get_town to look one up.`
  );
}

// Everyone at a place whose map changes is given a position that fits the
// new one (L-682): squares on the old map mean nothing on the new. Each is
// placed in turn, so two never share a square. Returns [{ id, name, position }].
function movePeople(e, world, collection, entity, map) {
  const host = { ...entity };
  if (map) host.battleMap = { mapId: map.id };
  else delete host.battleMap;
  const after = {
    ...world,
    [collection]: { ...world[collection], [entity.id]: host },
    characters: { ...(world.characters || {}) },
  };
  const moved = [];
  for (const character of Object.values(world.characters || {})) {
    if (character.retired) continue;
    if ((maps.characterHost(after, character) || {}).id !== entity.id) continue;
    const bare = { ...character };
    for (const field of positions.FIELDS) delete bare[field];
    const fallback = positions.defaultPosition(after, bare) || {};
    const fields = {};
    for (const field of positions.FIELDS) {
      if (fallback[field]) fields[field] = fallback[field];
      else if (character[field] != null) fields[field] = FieldValue.delete();
    }
    if (!Object.keys(fields).length) continue;
    e.update(e.ref('characters', character.id), fields);
    const placed = { ...bare, ...fallback };
    after.characters[character.id] = placed;
    moved.push({
      id: character.id,
      name: character.name,
      position: positions.positionView(after, placed),
    });
  }
  return moved;
}

function mapTools({ writer }) {
  const edit = (ctx, args, change) => writer.edit(args.worldId, ctx.uid, change);
  const replacing = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
  const editNote =
    'Works on drafts and published worlds; a change to a published world reaches games on ' +
    'their next turn.';

  return [
    {
      name: 'set_battle_map',
      title: 'Create or change a battle map',
      description:
        'Draw a battle map: a grid (at most 64 × 64 cells; { x, y } from the top-left, 0-based) ' +
        'with entries (where players arrive: the first, unless an exit names one), exits ' +
        '(stepping onto one leaves by it: "out" to the town or the world, or to an entry on ' +
        'another map, for floors and wings), features (named spots players act on: the lever, ' +
        'the altar) and areas (named stretches players are in: the back room, behind the bar; ' +
        'see set_map_layers). Walls, doors, obstacles and areas (see set_map_layers) can come ' +
        'with it; replacing a grid without them keeps the ones it has. Leave out mapId to make a new ' +
        'map; give it to replace that map’s grid (its image is kept, but players forget what ' +
        'they had seen of it). `generic` makes it ' +
        'reusable for any ' +
        'number of places (a tavern, a forest clearing): it opens a place, but only a place’s ' +
        'own map adds to its score. Assign maps with assign_battle_map. Images are uploaded on ' +
        'the Cartographer page. A shortcut: a battle map is a grid of the same id in get_map, ' +
        'and set_grid changes it too (add_map makes a grid at any depth; L-905). ' +
        editNote,
      inputSchema: {
        worldId,
        mapId: entityId('battle map', 'list_battle_maps')
          .optional()
          .describe('The map to replace; leave out to make a new one.'),
        name: label.describe('e.g. "The Gull & Anchor, ground floor".'),
        width: z.number().int().min(1).max(maps.MAX_SIDE),
        height: z.number().int().min(1).max(maps.MAX_SIDE),
        entries: z.array(entry).min(1).max(20),
        exits: z.array(exit).min(1).max(20),
        features: z.array(feature).max(60).optional(),
        walls: LAYER_SHAPES.walls.optional(),
        doors: LAYER_SHAPES.doors.optional(),
        obstacles: LAYER_SHAPES.obstacles.optional(),
        areas: AREAS.optional(),
        generic: generic.nullable().optional(),
      },
      annotations: replacing,
      handler: (ctx, args) =>
        edit(ctx, args, (e) => {
          const { world } = e;
          const before = args.mapId ? live(world, 'battleMap', args.mapId) : null;
          const id = before ? before.id : newId(world, 'battleMap', 'bm', args.name);
          const def = {
            name: args.name,
            width: args.width,
            height: args.height,
            entries: args.entries,
            exits: args.exits,
            features: args.features || [],
          };
          checkMap(world, id, def);
          // Its walls, doors and obstacles as geometry (L-928): those given,
          // else its own; its own geometry kept.
          const grid = withGrid(before, {
            walls: args.walls,
            doors: args.doors,
            obstacles: args.obstacles,
          });
          for (const layer of layerGeometry.LAYERS) def[layer] = grid[layer];
          def.geometry = grid.geometry;
          def.areas = args.areas || (before && before.areas) || [];
          checkLayers(def);
          checkAreas(def);
          // Its hazards are kept (L-815); any that no longer fit are said.
          def.hazards = (before && before.hazards) || [];
          // And its figures (L-824).
          def.figures = (before && before.figures) || [];
          const misfit = def.hazards.length
            ? hazards.validate(systemOf(world), def, def.hazards).errors
            : [];
          const doc = {
            id,
            ...stored(def),
            image: before ? before.image || null : null,
            generic:
              args.generic === undefined ? (before ? before.generic || null : null) : args.generic,
            sources: { map: 'mcp' },
            // A replaced grid is a new map to players: what they had seen of
            // it is forgotten (loom-turn/seen.js; L-641).
            ...(before ? { revision: (before.revision || 0) + 1 } : {}),
          };
          e.set(e.ref('battleMaps', id), doc);
          const result = {
            map: views.battleMapRow(
              { ...world, battleMaps: { ...world.battleMaps, [id]: doc } },
              doc
            ),
          };
          if (!before) result.created = true;
          const warnings = [
            ...layerWarnings({ ...doc, ...grid }),
            ...standingWarnings(world, doc),
            ...views.areaWarnings(doc),
          ];
          if (misfit.length) {
            warnings.push(
              `Its hazards no longer fit it: ${misfit.join(' ')} Fix them with set_hazards.`
            );
          }
          if (before) {
            warnings.unshift(
              'Players who had explored it start over: what they had seen of it is forgotten.'
            );
          }
          if (before && (before.width > args.width || before.height > args.height)) {
            warnings.unshift(
              'The grid is smaller now: players standing beyond its edge are moved to its entry.'
            );
          }
          if (warnings.length) result.warnings = warnings;
          return result;
        }),
    },
    {
      name: 'set_map_layers',
      title: 'Set a battle map’s walls, doors, obstacles and areas',
      description:
        'Give a battle map what blocks movement and sight, and its areas, without resending its ' +
        'grid. ' +
        'Coordinates: square (x, y) runs from corner (x, y) to corner (x + 1, y + 1), as in the ' +
        'map’s SVG art (viewBox one unit per square). Walls are lines along the grid lines ' +
        'between corners (each run straight across or down), e.g. the top of a 12-wide map is ' +
        '{ points: [{ x: 0, y: 0 }, { x: 12, y: 0 }] }. Doors are one square long, in a gap ' +
        'left in a wall (from one corner to the next), closed to start with; locked ones need ' +
        'their key or a picked lock. Obstacles are rectangles of squares: solid (blocks movement ' +
        'and sight: a pillar), low (blocks movement only: a table, the bar, a pit) or difficult ' +
        '(costs 2 movement a square: rubble). A feature can sit on an obstacle (the bar on the ' +
        'bar); players stand beside it. Nothing that blocks may cover an entry or exit, and every ' +
        'entry must reach an exit without a locked door. Areas are named stretches of the map ' +
        'players are in rather than spots they act on (the back room, the hearth, behind the ' +
        'bar): an outline of grid corners in order around it; a square is in it when its centre ' +
        'is, and where areas overlap a square is in the smallest. Players see an area’s name on ' +
        'the grid once they have seen any of it (it is never clicked), and the GM is told which ' +
        'area they stand in and which they can see; "go to the back room" walks into it. Keep ' +
        'features for what players use: the lever, the altar. Each list given replaces that list; an ' +
        'empty list clears it; one left out is kept. A place’s own map needs these to count in ' +
        'full toward its score. To trace the art: view_image it, follow its walls along the ' +
        'nearest grid lines, put each door in the gap where the art has one, a table or a ' +
        'counter as a low obstacle, a pillar or a statue as a solid one; then view_image again ' +
        'and move what doesn’t sit on the art. A shortcut: walls, ' +
        'doors and obstacles are stored as the map’s geometry (walls, doors, pillars, low walls ' +
        'and rough ground, in feet), which is what play reads, and get_battle_map reads them ' +
        'back. ' +
        editNote,
      inputSchema: {
        worldId,
        mapId: entityId('battle map', 'list_battle_maps'),
        walls: LAYER_SHAPES.walls.optional(),
        doors: LAYER_SHAPES.doors.optional(),
        obstacles: LAYER_SHAPES.obstacles.optional(),
        areas: AREAS.optional(),
      },
      annotations: replacing,
      handler: (ctx, args) =>
        edit(ctx, args, (e) => {
          const { world } = e;
          const map = live(world, 'battleMap', args.mapId);
          const given = ['walls', 'doors', 'obstacles', 'areas'].filter(
            (l) => args[l] !== undefined
          );
          if (!given.length) {
            throw new ToolError(
              'Give walls, doors or obstacles, or areas (an empty list clears them).'
            );
          }
          const grid = withGrid(map, {
            walls: args.walls,
            doors: args.doors,
            obstacles: args.obstacles,
          });
          const next = { ...grid, ...(args.areas !== undefined ? { areas: args.areas } : {}) };
          checkLayers(next);
          checkAreas(next);
          const fields = {
            ...(args.areas !== undefined ? { areas: args.areas } : {}),
            ...(given.some((l) => layerGeometry.LAYERS.includes(l)) ? gridFields(map, grid) : {}),
          };
          e.update(e.ref('battleMaps', map.id), fields);
          const result = {
            map: views.battleMapRow(
              { ...world, battleMaps: { ...world.battleMaps, [map.id]: stored(next) } },
              stored(next)
            ),
            layers: layerCounts(next),
            updated: given,
          };
          const warnings = [
            ...layerWarnings(next),
            ...standingWarnings(world, next),
            ...views.areaWarnings(next),
          ];
          if (warnings.length) result.warnings = warnings;
          return result;
        }),
    },
    {
      name: 'set_hazards',
      title: 'Set a battle map’s hazards',
      description:
        'Place hazards on a battle map (L-815): a gas cloud, a fire, a patch of thorns. Each is ' +
        'an area (a burst, cone, line or square, in line of effect from its origin: walls and ' +
        'closed doors stop it) and the effect it puts on whoever walks into it: one of the ' +
        "world's system's conditions (get_system lists them, each with what it does), for how " +
        'long, and the save that resists it (rolled when it lands) or shakes it off (at the end ' +
        'of each turn). Walking from outside it into it triggers it: the Loom rolls the save ' +
        'with its own dice and puts the condition on a failure, and the narrator is told. ' +
        'Players see a hazard on the grid while it is in sight. The list replaces the map’s ' +
        'hazards; an empty list clears them. get_battle_map shows them with their squares. ' +
        editNote,
      inputSchema: {
        worldId,
        mapId: entityId('battle map', 'list_battle_maps'),
        hazards: z.array(hazard).max(hazards.MAX_HAZARDS),
      },
      annotations: replacing,
      handler: (ctx, args) =>
        edit(ctx, args, (e) => {
          const { world } = e;
          const map = live(world, 'battleMap', args.mapId);
          const list = args.hazards.map((h) => JSON.parse(JSON.stringify(h)));
          const warnings = checkHazards(world, map, list);
          e.update(e.ref('battleMaps', map.id), { hazards: list });
          const next = { ...map, hazards: list };
          const result = {
            map: views.battleMapRow(
              { ...world, battleMaps: { ...world.battleMaps, [map.id]: next } },
              next
            ),
            hazards: views.hazardRows(world, next),
          };
          if (warnings.length) result.warnings = warnings;
          return result;
        }),
    },
    {
      name: 'place_figures',
      title: 'Place figures on a battle map',
      description:
        'Place unnamed fighters on a battle map from a stat block (L-824): "bandit × 4". Each ' +
        'group has a name, a stat block (as set_sheet takes it, with attacks), a side ' +
        '(hostile by default: they start a fight when a player comes into sight; wary: they ' +
        'challenge first, with a challenge and triggers, L-392), how they ' +
        'fight (role: brute, skirmisher, archer, guard, caster or leader), how much risk they ' +
        'take (posture: cowardly, cautious, steady, bold or reckless; it sets when they break ' +
        'and flee), whether one is a leader whose fall shakes the rest, what they are (types, ' +
        'L-751: the world’s, as on characters; guards with a challenge stop a crime) and how ' +
        'they act beyond them (rules), what each carries (carries, L-773), and one square each. ' +
        'In play each is numbered ("Bandit 3"), with its own health in each save. The list ' +
        'replaces the map’s figures; an empty list clears them. Each shows its token picture ' +
        '(token, or set_token), else its stat block’s, else its initials. A group keeps the ' +
        'shop it had under the same id (set_business). get_battle_map ' +
        'shows them. ' +
        editNote,
      inputSchema: {
        worldId,
        mapId: entityId('battle map', 'list_battle_maps'),
        figures: z.array(figureGroup).max(figures.MAX_GROUPS),
      },
      annotations: replacing,
      handler: (ctx, args) =>
        edit(ctx, args, async (e) => {
          const { world } = e;
          const map = live(world, 'battleMap', args.mapId);
          // Their tokens apart (L-931): checked once the list is.
          const given = args.figures.map((g) => g.token);
          // Squares for "auto" first (L-394), then the whole list checked.
          const list = figures.placeAuto(
            world,
            map,
            args.figures.map((g) => {
              const copy = JSON.parse(JSON.stringify(g));
              delete copy.token;
              // Types and rules (L-751): none is left out.
              if (Array.isArray(copy.types) && !copy.types.length) delete copy.types;
              if (typeof copy.rules === 'string' && !copy.rules.trim()) delete copy.rules;
              // What each carries (L-773), an id a thing.
              if (copy.carries) copy.carries = geo.numbered(copy.carries);
              return copy;
            })
          );
          // A group keeps its shop under the same id (L-781; set_business).
          const shops = new Map((map.figures || []).map((g) => [g.id, g.business]));
          for (const g of list) if (shops.get(g.id)) g.business = shops.get(g.id);
          const errors = figures.validateFigures(world, systemOf(world), map, list);
          errors.push(
            ...placed.uniqueProblems(
              {
                ...world,
                battleMaps: { ...world.battleMaps, [map.id]: { ...map, figures: list } },
              },
              list
                .flatMap((g) => (g.carries || []).concat((g.business || {}).stock || []))
                .map((entry) => entry.itemId)
            )
          );
          if (errors.length) throw new ToolError(errors.join(' '));
          // Each group's token (L-931): the one given, else the one it had
          // under the same id; a group gone lets its image go. Images' "in
          // use" kept right.
          const before = new Map((map.figures || []).map((g) => [g.id, g.token || null]));
          const use = (id) => ({ worldId: args.worldId, target: 'figure', id: `${map.id}/${id}` });
          for (let i = 0; i < list.length; i += 1) {
            const was = before.get(list[i].id) || null;
            const token =
              given[i] === undefined
                ? was
                : await writeToken(e, given[i], was, use(list[i].id), `figures[${i}].token`);
            if (token) list[i].token = token;
          }
          const kept = new Set(list.map((g) => g.id));
          for (const [id, was] of before) {
            if (!kept.has(id) && was) await writeToken(e, null, was, use(id));
          }
          e.update(e.ref('battleMaps', map.id), { figures: list });
          const next = { ...map, figures: list };
          const result = { figures: views.figureRows(world, next) };
          const warnings = [];
          if (map.generic) {
            warnings.push(
              `${map.name} is a generic map: its figures stand at every place that uses it.`
            );
          }
          // A figure whose size class doesn't fit where it stands (L-945).
          const system = systemOf(world);
          warnings.push(
            ...scale.figureWarnings(
              next,
              list.flatMap((g) => figures.instancesOf(system, g, world))
            )
          );
          if (warnings.length) result.warnings = warnings;
          return result;
        }),
    },
    {
      name: 'assign_battle_map',
      title: 'Assign a battle map',
      description:
        'Give a point of interest or a place in town a battle map, its own or a generic one ' +
        '(list_battle_maps). Arriving there in the Loom lands players on it, at its entry. ' +
        'Settlements have towns, not maps: give one of their places a map. mapId null takes ' +
        'the map away. Characters there are moved to a position that fits: a free square near ' +
        'the new map’s entry, or, with no map, the place’s door in town (a point of interest ' +
        'without a map needs none). The result lists who moved where. ' +
        editNote,
      inputSchema: {
        worldId,
        placeId: entityId('point of interest or place in town', 'find_locations or get_town'),
        mapId: entityId('battle map', 'list_battle_maps').nullable(),
      },
      annotations: replacing,
      handler: (ctx, args) =>
        edit(ctx, args, (e) => {
          const { world } = e;
          const { collection, entity } = mappable(world, args.placeId);
          const current = (entity.battleMap && entity.battleMap.mapId) || null;
          const map = args.mapId ? live(world, 'battleMap', args.mapId) : null;
          const fields = {};
          const moved = [];
          if ((map ? map.id : null) !== current) {
            fields.battleMap = map ? { mapId: map.id } : FieldValue.delete();
            e.update(e.ref(collection, entity.id), fields);
            moved.push(...movePeople(e, world, collection, entity, map));
          }
          return {
            place: { id: entity.id, name: entity.name },
            ...(moved.length ? { moved } : {}),
            battleMap: map ? { id: map.id, name: map.name, generic: Boolean(map.generic) } : null,
            updated: changedFields(fields),
            ...(map && map.generic
              ? {
                  note:
                    'A generic map opens the place, but only its own map adds to its score ' +
                    '(set_battle_map, then assign it).',
                }
              : {}),
          };
        }),
    },
  ];
}

module.exports = {
  mapTools,
  checkMap,
  checkLayers,
  checkAreas,
  layerWarnings,
  standingWarnings,
  withGrid,
  gridFields,
  stored,
  shapes: { entry, exit, feature, AREAS, LAYER_SHAPES, label, generic },
};

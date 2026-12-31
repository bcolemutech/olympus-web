'use strict';

/**
 * Figures and tactics settings (planning/combat.md §3 EN1–EN3, §4.6; L-824 /
 * #656): unnamed fighters placed many at once from a stat block ("bandit ×
 * 4"), and every fighter's role and posture.
 *
 *   battleMap.figures: [group]   (decided 2026-10-21: on the battle map, until
 *                                L-792's templates)
 *     id         lowercase letters, digits and dashes
 *     name       "Bandit"; each is named with a number when there are several
 *                ("Bandit 3")
 *     statBlock  the short form of a sheet (../../loom-canon/sheets.js): every
 *                attribute, and attacks; or the id of one of the world's named
 *                stat blocks (L-393; ../../loom-canon/stat-blocks.js)
 *     overrides? what differs from it: a partial stat block
 *     side       hostile (the default), party, neutral or wary (L-392)
 *     challenge? what a wary group says, and the check that answers it
 *     triggers?  what turns them: [{ on, target?, then }] (./wary.js)
 *     role?      brute, skirmisher, archer, guard, caster or leader
 *     posture?   cowardly, cautious, steady, bold or reckless
 *     leader?    whether their fall shakes the rest (EN4)
 *     token?     their picture (L-931; ../../loom-canon/tokens.js), over
 *                their stat block's
 *     types?     what they are (L-751; ../../loom-canon/npc-types.js): the
 *                world's type ids, at most 4
 *     rules?     how they act beyond their types, for the game master
 *     carries?   what each of them carries (L-773; ../items/placed.js), over
 *                their stat block's
 *     business?  the shop each of them keeps (L-781; ../../loom-canon/business.js),
 *                set with set_business
 *     cells      the squares they stand on, one each
 *
 * A named character's role, posture and leader are on their canon record
 * (set_tactics). Without a role, a fighter with a ranged attack is an archer
 * and any other a brute; without a posture, steady.
 *
 * In a save: every fighter's state is `save.figures[id]` (L-822): their sheet
 * as hurt, `down`, and now `cell` (where they have moved to) and `gone` (left
 * the map: 'fled'). withFigures gives the world as a save sees it: its map's
 * figures standing among the characters, and everyone where the save has them.
 * Someone it turned keeps the side canon gave them as `canonSide` (L-774).
 */

const maps = require('../../loom-canon/maps');
const sheets = require('../../loom-canon/sheets');
const { attacksOf } = require('./attacks');
const wary = require('./wary');
const statBlocks = require('../../loom-canon/stat-blocks');
const tokens = require('../../loom-canon/tokens');
const npcTypes = require('../../loom-canon/npc-types');
const placed = require('../items/placed');

const ROLES = ['brute', 'skirmisher', 'archer', 'guard', 'caster', 'leader'];
const POSTURES = ['cowardly', 'cautious', 'steady', 'bold', 'reckless'];
const SIDES = ['party', 'hostile', 'neutral', 'wary'];
const GROUP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_GROUPS = 20;
const MAX_FIGURES = 20;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const key = (cell) => cell.x + ',' + cell.y;
const copyOf = (v) => JSON.parse(JSON.stringify(v));

/** A figure's id in play: the group's id, numbered when there are several. */
function figureId(group, n) {
  return 'fig-' + group.id + ((group.cells || []).length > 1 ? '-' + n : '');
}

/**
 * The figures a group stands for, each as a character would be: id, name,
 * cell, side... `world` resolves a named stat block (L-393).
 */
function instancesOf(system, group, world = null) {
  const cells = Array.isArray(group.cells) ? group.cells : [];
  const sheet = sheets.sheetFromStatBlock(system, statBlocks.blockOf(world, group) || {});
  // Their picture (L-931): the group's own, else its stat block's.
  const token = tokens.tokenOf(group, world);
  // What each carries (L-773), the same way.
  const carries = placed.carriesOf(world, group);
  return cells.map((cell, i) => ({
    id: figureId(group, i + 1),
    name: cells.length > 1 ? `${group.name} ${i + 1}` : group.name,
    figure: group.id,
    cell: { x: cell.x, y: cell.y },
    side: SIDES.includes(group.side) ? group.side : 'hostile',
    ...(group.role ? { role: group.role } : {}),
    ...(group.posture ? { posture: group.posture } : {}),
    ...(group.leader ? { leader: true } : {}),
    ...(group.challenge ? { challenge: copyOf(group.challenge) } : {}),
    ...(group.triggers ? { triggers: copyOf(group.triggers) } : {}),
    ...(token ? { token } : {}),
    ...(Array.isArray(group.types) && group.types.length ? { types: [...group.types] } : {}),
    ...(group.rules ? { rules: group.rules } : {}),
    ...(carries.length ? { carries: copyOf(carries) } : {}),
    ...(group.business ? { business: copyOf(group.business) } : {}),
    sheet: copyOf(sheet),
  }));
}

/** A fighter's role (EN3): theirs, else archer with a ranged attack, else brute. */
function roleOf(system, fighter) {
  if (ROLES.includes(fighter.role)) return fighter.role;
  const list = attacksOf(system, fighter.sheet);
  return list.some((a) => a.range) ? 'archer' : 'brute';
}

/** A fighter's posture (EN3): theirs, else steady. */
function postureOf(fighter) {
  return POSTURES.includes(fighter.posture) ? fighter.posture : 'steady';
}

/** What's wrong with a role, posture and leader, each named. */
function validateTactics(t, where = 'tactics') {
  const errors = [];
  if (t.role !== undefined && t.role !== null && !ROLES.includes(t.role)) {
    errors.push(`${where}.role must be one of ${ROLES.join(', ')}.`);
  }
  if (t.posture !== undefined && t.posture !== null && !POSTURES.includes(t.posture)) {
    errors.push(`${where}.posture must be one of ${POSTURES.join(', ')}.`);
  }
  if (t.leader !== undefined && typeof t.leader !== 'boolean') {
    errors.push(`${where}.leader must be true or false.`);
  }
  return errors;
}

// Why a figure can't stand on a square, or null: what blocks, an entry, an
// exit, or someone in `taken` ("x,y" → name).
function whyNot(map, cell, taken) {
  const obstacle = maps.blockerAt(map, cell);
  if (obstacle && obstacle.kind !== 'difficult') return ` is ${obstacle.name} (${obstacle.kind}).`;
  if ((map.entries || []).some((e) => maps.sameCell(e, cell))) {
    return ' is an entry, where players arrive.';
  }
  if ((map.exits || []).some((e) => maps.sameCell(e, cell))) return ' is an exit.';
  if (taken.has(key(cell))) return `: ${taken.get(key(cell))} stands there.`;
  return null;
}

/**
 * Squares for a list of groups whose cells may be "auto" (L-394): each the
 * open square nearest the map's first entry not yet taken (by characters on
 * the map, other figures, or those given before it). Returns the list with
 * every cell a square; one with no square left keeps "auto", for the check
 * to refuse.
 */
function placeAuto(world, map, list) {
  const taken = new Map();
  for (const { character, cell } of maps.standingOn(world, map)) {
    taken.set(key(cell), character.name);
  }
  for (const g of list) {
    for (const c of (g && Array.isArray(g.cells) && g.cells) || []) {
      if (isObject(c)) taken.set(key(c), g.name || 'a figure');
    }
  }
  const from = (map.entries || [])[0] || { x: 0, y: 0 };
  return list.map((g) => {
    if (!g || !Array.isArray(g.cells) || !g.cells.includes('auto')) return g;
    return {
      ...g,
      cells: g.cells.map((c) => {
        if (c !== 'auto') return c;
        const cell = maps.nearestOpen(map, from, (sq) => !whyNot(map, sq, taken));
        if (!cell) return c;
        taken.set(key(cell), g.name || 'a figure');
        return cell;
      }),
    };
  });
}

/**
 * What's wrong with a map's figures (as place_figures would set them), each
 * named: their shape, stat blocks against the system, and squares (on the
 * grid, free of what blocks, of entries and exits, of characters standing on
 * the map, and of each other). Errors only.
 */
function validateFigures(world, system, map, list) {
  if (!Array.isArray(list)) return ['figures must be a list.'];
  const errors = [];
  if (list.length > MAX_GROUPS) errors.push(`At most ${MAX_GROUPS} groups of figures a map.`);
  const ids = new Set();
  const taken = new Map();
  for (const { character, cell } of maps.standingOn(world, map)) {
    taken.set(key(cell), character.name);
  }
  list.forEach((g, i) => {
    const at = `figures[${i}]`;
    if (!isObject(g)) return errors.push(`${at} must be an object.`);
    if (typeof g.id !== 'string' || !GROUP_ID.test(g.id)) {
      errors.push(`${at}.id must be lowercase letters, digits and dashes.`);
    } else if (ids.has(g.id)) errors.push(`${at}.id "${g.id}" is used twice.`);
    else ids.add(g.id);
    if (typeof g.name !== 'string' || !g.name.trim() || g.name.length > 60) {
      errors.push(`${at}.name is required (at most 60 characters).`);
    }
    if (g.side !== undefined && !SIDES.includes(g.side)) {
      errors.push(`${at}.side must be one of ${SIDES.join(', ')}.`);
    }
    errors.push(...validateTactics(g, at));
    errors.push(...wary.validateAgainst(system, map, g, at));
    // What they are (L-751), from the world's types.
    errors.push(...npcTypes.checkPerson(world || {}, g, at));
    // What each carries (L-773), from the world's catalog.
    if (g.carries !== undefined) {
      errors.push(...placed.checkThings(world, g.carries, `${at}.carries`));
    }
    if (typeof g.statBlock === 'string') {
      // One of the world's named stat blocks (L-393), with any overrides.
      errors.push(...statBlocks.validateOverrides(g.overrides, `${at}.overrides`));
      if (!((world && world.statBlocks) || {})[g.statBlock]) {
        errors.push(`${at}.statBlock: no stat block "${g.statBlock}" (list_stat_blocks).`);
      } else {
        sheets
          .validateStatBlock(system, statBlocks.blockOf(world, g))
          .forEach((e) => errors.push(`${at}.statBlock: ${e}`));
      }
    } else if (!isObject(g.statBlock)) {
      errors.push(`${at}.statBlock is required: every attribute, or a named stat block's id.`);
    } else {
      errors.push(...statBlocks.validateOverrides(g.overrides, `${at}.overrides`));
      sheets
        .validateStatBlock(system, statBlocks.blockOf(world, g))
        .forEach((e) => errors.push(`${at}.statBlock: ${e}`));
    }
    if (!Array.isArray(g.cells) || !g.cells.length || g.cells.length > MAX_FIGURES) {
      errors.push(`${at}.cells must list 1 to ${MAX_FIGURES} squares, one a figure.`);
      return;
    }
    g.cells.forEach((cell, j) => {
      const where = `${at}.cells[${j}]`;
      if (!isObject(cell) || !maps.inBounds(map, cell)) {
        errors.push(`${where} must be a square on the ${map.width} × ${map.height} grid.`);
        return;
      }
      const square = `(${cell.x}, ${cell.y})`;
      const why = whyNot(map, cell, taken);
      if (why) {
        // The nearest open square (L-394), to try instead.
        const near = maps.nearestOpen(map, cell, (c) => !whyNot(map, c, taken));
        errors.push(
          `${where} ${square}${why}` +
            (near ? ` The nearest open square is (${near.x}, ${near.y}).` : '')
        );
      } else taken.set(key(cell), g.name || 'a figure');
    });
  });
  return errors;
}

/**
 * The groups a save has had spawned on a map (L-927; ./spawns.js), from
 * `save.spawned[mapId]`: figures of the save's, shaped like `place_figures`'.
 */
function spawnedOn(save, mapId) {
  const list = save && isObject(save.spawned) ? save.spawned[mapId] : null;
  return Array.isArray(list) ? list.filter(isObject) : [];
}

/**
 * Whose side canon has someone on, whatever this save has turned them to
 * (L-774): what was `side` before withFigures changed it, wary read as the
 * system has it; null for nobody's.
 */
function canonSideOf(system, character) {
  return 'canonSide' in character ? character.canonSide : wary.sideIn(system, character, null);
}

/**
 * The world as a save sees it (L-824): the figures on the map it stands on,
 * standing at its place as characters do (with their side, role, posture and
 * sheet), and every fighter where the save has them: moved (`cell`), or gone
 * from the map (fled), from `save.figures`. Characters keep their canon
 * record otherwise; the world itself isn't changed.
 */
function withFigures(world, save) {
  const states = (save && save.figures) || {};
  const sides = (save && save.sides) || {};
  const host = save && save.mapId ? maps.hostOf(world, save) : null;
  const map = host ? maps.mapOf(world, host) : null;
  const onMap = map && map.id === save.mapId;
  const system = require('../../loom-canon/checks').systemOf(world);
  // Wary figures (L-392): sides turned in this save, and wary read as
  // hostile in a system without them.
  const waryOff = !wary.isOn(system);
  if (!onMap && !Object.keys(states).length && !Object.keys(sides).length && !waryOff) {
    return world;
  }
  const characters = {};
  const sided = (c) => {
    const side = wary.sideIn(system, c, sides);
    // Turned wary by the law (L-753): they challenge with their type's words.
    const challenge =
      sides[c.id] === wary.WARY && side === wary.WARY && !c.challenge
        ? npcTypes.lawChallengeOf(world, c)
        : null;
    if (challenge) return { ...c, side, canonSide: canonSideOf(system, c), challenge };
    return side && side !== c.side ? { ...c, side, canonSide: canonSideOf(system, c) } : c;
  };
  const place = (c) => {
    const s = states[c.id];
    if (!s) return sided(c);
    if (s.gone) return { ...c, retired: true, gone: s.gone };
    // Where they stand: their square, and their point in it in feet (L-922).
    return sided(
      s.cell
        ? {
            ...c,
            cell: { x: s.cell.x, y: s.cell.y },
            ...(s.point ? { point: { x: s.point.x, y: s.point.y } } : {}),
          }
        : c
    );
  };
  for (const [id, c] of Object.entries(world.characters || {})) characters[id] = place(c);
  if (onMap) {
    const isPlace = Boolean((world.places || {})[host.id]);
    // Those placed on the map, and those this save's events have spawned there (L-927).
    for (const group of (map.figures || []).concat(spawnedOn(save, map.id))) {
      for (const f of instancesOf(system, group, world)) {
        if (characters[f.id]) continue; // a character of that id wins
        characters[f.id] = place({
          ...f,
          description: group.description || `${group.name}, one of a group.`,
          ...(isPlace
            ? { placeId: host.id, locationId: host.locationId }
            : { locationId: host.id }),
        });
      }
    }
  }
  return { ...world, characters };
}

module.exports = {
  ROLES,
  POSTURES,
  SIDES,
  MAX_GROUPS,
  figureId,
  instancesOf,
  roleOf,
  postureOf,
  validateTactics,
  validateFigures,
  placeAuto,
  spawnedOn,
  canonSideOf,
  withFigures,
};

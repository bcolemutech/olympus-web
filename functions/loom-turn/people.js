'use strict';

const tokens = require('../loom-canon/tokens');
const seen = require('./seen');

/**
 * The people a save has met (planning/portraits-and-tokens.md §4.1, §4.6,
 * PT4; L-732 / #938).
 *
 * A save keeps, for each character it has met:
 *
 *   met: { [characterId]: { firstAtTurn, lastAtTurn, placeId, locationId } }
 *
 * The turns are indexes of `loom_turns`. `firstAtTurn`, `placeId` (the place
 * in a town it stood in, or null) and `locationId` (the settlement, or null
 * out on the road) are written once, where the character was first met;
 * `lastAtTurn` follows them each turn they are seen again, for the People
 * panel's order (most recently seen first).
 *
 * Someone is met when they are in sight or spoken with (`note`, run by
 * COMMIT):
 *   - on a battle map, the people in sight there (./seen.js);
 *   - anywhere else, the people in the scene as NARRATE counts it
 *     (`resolveSceneEntityIds`), which is also who may speak, but not a
 *     character only the player's words name;
 *   - whoever speaks in the turn, or the player talks to (L-731).
 * Figures from stat blocks (bandits, guards, the nameless) are never met:
 * only the world's own characters are, and a retired one is left out.
 *
 * The panel is sent only the people in `met` (`viewOf`): their name, a line
 * of their description, their token picture, where they were met, and how
 * they feel about the player, never a thing about anyone the save hasn't
 * met. Pure.
 */

const MAX_LINE = 160;
const MAX_FEELING = 40;
const DEFAULT_FEELING = 'neutral';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Someone the world has as a character, and can be met: not a figure, and not
// retired (a character who fell in play is `gone`, and stays met).
const meetable = (c) => Boolean(c) && !c.figure && !(c.retired && !c.gone);

/**
 * The characters in sight of a save now, by id: on a battle map the people in
 * sight there; elsewhere the scene's cast (NARRATE's, with nobody named by
 * the player's words alone, and nobody in the wilds).
 */
function inSightOf(world, save) {
  if (!world || !save) return [];
  const characters = world.characters || {};
  let ids;
  if (save.mapId) {
    ids = seen.peopleInSight(world, save).map((p) => p.character.id);
  } else {
    // NARRATE's own scene; required here, not above, so the map's answer
    // doesn't load the narrator (and its model client) with it.
    const { resolveSceneEntityIds } = require('./narrate');
    ids = resolveSceneEntityIds(world, save, { targets: [] }, null);
  }
  return ids.filter((id) => meetable(characters[id]));
}

/** Where a save stands, as a meeting records it. */
function whereOf(save) {
  return { placeId: save.placeId || null, locationId: save.location || null };
}

/**
 * Notes who the save meets this turn (`turn`, the turn's index), changing
 * `save.met` in place: those in sight (`inSightOf`) and `spoken` (the ids of
 * whoever speaks or is talked to, who count as met even out of sight). A
 * character already met keeps where and when they were first met, and
 * `lastAtTurn` moves to this turn. Returns the ids met for the first time.
 */
function note(save, world, turn, spoken = []) {
  const characters = (world && world.characters) || {};
  const ids = new Set(inSightOf(world, save));
  for (const id of spoken || []) {
    if (typeof id === 'string' && meetable(characters[id])) ids.add(id);
  }
  if (!ids.size) return [];
  const met = isObject(save.met) ? save.met : {};
  const where = whereOf(save);
  const first = [];
  for (const id of ids) {
    const was = met[id];
    if (was) {
      met[id] = { ...was, lastAtTurn: Math.max(was.lastAtTurn || 0, turn) };
    } else {
      met[id] = { firstAtTurn: turn, lastAtTurn: turn, ...where };
      first.push(id);
    }
  }
  save.met = met;
  return first;
}

// The first sentence of a description, at most MAX_LINE characters.
function lineOf(text) {
  const s = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  const first = s.match(/^.*?[.!?](?=\s|$)/);
  const line = first ? first[0] : s;
  return line.length > MAX_LINE ? line.slice(0, MAX_LINE - 1).trimEnd() + '…' : line;
}

// A settlement or place's name, wherever on the world's maps it is (the world
// a save is seen in holds the places of the map it stands on).
function nameOf(world, kind, id) {
  if (!id) return null;
  const direct = ((world && world[kind]) || {})[id];
  if (direct) return direct.name || id;
  if (kind === 'locations') {
    for (const byId of Object.values((world && world.regionLocations) || {})) {
      if (isObject(byId) && byId[id]) return byId[id].name || id;
    }
  }
  return null;
}

// Where they were met, in words: "The Drowned Anchor, Widow's Reach", or null
// (out on the road, or somewhere the world no longer has).
function whereText(world, m) {
  const place = nameOf(world, 'places', m.placeId);
  const settlement = nameOf(world, 'locations', m.locationId);
  if (place && settlement && place !== settlement) return `${place}, ${settlement}`;
  return place || settlement || null;
}

/**
 * How a character feels about the player: the save's own word for it
 * (`relationships`), else their faction's or realm's default stance, else
 * neutral. A word: "friendly", "wary", "trusted".
 */
function feelingOf(world, save, character) {
  const own = save && save.relationships ? save.relationships[character.id] : null;
  if (typeof own === 'string' && own.trim()) return own.trim().slice(0, MAX_FEELING);
  const faction = character.factionId && ((world && world.factions) || {})[character.factionId];
  return (
    (faction && typeof faction.disposition === 'string' && faction.disposition) || DEFAULT_FEELING
  );
}

/**
 * What the People panel is sent: one entry for each character in `save.met`
 * the world still has, most recently seen first (then by name):
 * `{ characterId, name, line, token?, where, feeling, gone? }`.
 * `where` is a name or null; `token` is the page's `{ link, crop }` or
 * `{ file, version, crop }`, left out with no picture.
 */
function viewOf(world, save) {
  const met = save && isObject(save.met) ? save.met : {};
  const characters = (world && world.characters) || {};
  return Object.entries(met)
    .map(([id, m]) => {
      const c = characters[id];
      if (!meetable(c) || !isObject(m)) return null;
      const token = tokens.forPlayer(tokens.tokenOf(c, world));
      return {
        last: m.lastAtTurn || 0,
        entry: {
          characterId: id,
          name: c.name || id,
          line: lineOf(c.description),
          ...(token ? { token } : {}),
          where: whereText(world, m),
          feeling: feelingOf(world, save, { ...c, id }),
          ...(c.gone ? { gone: true } : {}),
        },
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.last - a.last || a.entry.name.localeCompare(b.entry.name))
    .map((x) => x.entry);
}

module.exports = { inSightOf, note, viewOf, lineOf, feelingOf, DEFAULT_FEELING };

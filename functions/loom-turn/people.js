'use strict';

const tokens = require('../loom-canon/tokens');
const npcTypes = require('../loom-canon/npc-types');
const realms = require('../loom-canon/realms');
const seen = require('./seen');
const shops = require('../loom-modules/trade/shops');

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
          // What they are, and what this save has set aside (L-752).
          ...typesView(world, save, { ...c, id }),
          ...(c.gone ? { gone: true } : {}),
        },
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.last - a.last || a.entry.name.localeCompare(b.entry.name))
    .map((x) => x.entry);
}

// ── What people are, for the GM (planning/npc-types.md §4.3, RU1–RU4,
// TY6; L-752 / #1071) ─────────────────────────────────────────────────
//
// A save may set a person's type aside (the GM's say, with a reason):
//
//   typesSetAside: { [personId]: { [typeId]: { reason, atTurn } } }
//
// A type set aside gives that person nothing in that save: no rules, no
// interactions, no part in enforcing the law. Other saves are untouched.
// Restoring it removes the entry. Figures are keyed by their own id
// ("fig-watch-2"), so one of a group can lose a type the rest keep.

const MAX_REASON = 160;
const MAX_CHANGES = 6;

/** The types a save has set aside for someone: `{ [typeId]: { reason, atTurn } }`. */
function setAsideFor(save, id) {
  const all = save && isObject(save.typesSetAside) ? save.typesSetAside : {};
  return isObject(all[id]) ? all[id] : {};
}

/**
 * A person's types in a save: `active` (the world's, not hidden, not set
 * aside here), and `setAside` (`{ type, reason }`), each primary first.
 */
function typesIn(world, save, person) {
  const aside = setAsideFor(save, person.id);
  const all = npcTypes.activeTypes(world, person);
  return {
    active: all.filter((t) => !aside[t.id]),
    setAside: all
      .filter((t) => aside[t.id])
      .map((t) => ({ type: t, reason: String(aside[t.id].reason || '') })),
  };
}

/**
 * The realm where a position stands (RU4): its settlement's or place's
 * realm, else the realm of the region painted under it (the wilds, or a
 * settlement no realm holds), else null.
 */
function realmHere(world, position) {
  const factions = (world && world.factions) || {};
  const live = (f) => Boolean(f) && !f.retired;
  const location =
    position && position.location && ((world && world.locations) || {})[position.location];
  for (const id of (location && location.factionIds) || []) {
    if (live(factions[id])) return factions[id];
  }
  const mapId = world && world.frame && world.frame.mapId;
  const w = position && position.wild;
  const point =
    w && Number.isFinite(w.x) && Number.isFinite(w.y)
      ? { mapId: position.wildMap || mapId, at: [w.x, w.y] }
      : location &&
          location.geo &&
          Number.isFinite(location.geo.x) &&
          Number.isFinite(location.geo.y)
        ? { mapId, at: [location.geo.x, location.geo.y] }
        : null;
  if (!point || !point.mapId) return null;
  const realm = realms.whereOn(world, point.mapId, point.at).realm;
  return realm && live(factions[realm.id]) ? factions[realm.id] : null;
}

/**
 * The laws where a position stands (RU4): the realm's, else the world's,
 * else theft and violence; `{ text, from, factionId?, realm? }`, with the
 * realm's name when its laws are the ones that apply.
 */
function lawsHere(world, position) {
  const realm = realmHere(world, position);
  const laws = npcTypes.lawsOf(world, realm ? realm.id : null);
  return laws.from === 'realm' ? { ...laws, realm: realm.name || realm.id } : laws;
}

// One person's line in PEOPLE: their types and those types' rules, their own
// rules (which win), whether their shop is open once this resolves (L-782), and
// what this save has set aside.
function personLine(world, save, ids, person, now) {
  const { active, setAside } = typesIn(world, save, person);
  const own = typeof person.rules === 'string' ? person.rules.trim() : '';
  // One of a group may be down while the rest still trade.
  const shop = ids.map((id) => shops.lineFor(world, save, { ...person, id }, now)).find(Boolean);
  if (!active.length && !setAside.length && !own && !shop) return null;
  const parts = [];
  parts.push(
    active.length
      ? 'Types: ' + active.map((t) => `${t.label} (${t.id})`).join(', ') + '.'
      : 'No type.'
  );
  for (const t of active) if (t.rules) parts.push(`As ${t.label.toLowerCase()}: ${t.rules}`);
  if (own) parts.push(`Their own rules, which win over their types': ${own}`);
  if (shop) parts.push(shop);
  if (setAside.length) {
    parts.push(
      'Set aside in this game, giving nothing: ' +
        setAside
          .map(({ type, reason }) => `${type.label} (${type.id})` + (reason ? ` — ${reason}` : ''))
          .join('; ') +
        '.'
    );
  }
  return '- ' + ids.join(', ') + ': ' + (person.name || ids[0]) + '. ' + parts.join(' ');
}

/**
 * The PEOPLE section of NARRATE's prompt (RU1–RU3): for each person present
 * (`present`, ids of characters and figures in `world`, as WHO CAN SPEAK
 * lists them) with a type or rules of their own, what they are and how to
 * play them; figures of one group on one line. Then the laws where the
 * player stands (RU4), and how to set a type aside (TY6). `now` is the time once
 * the turn resolves, by which a shop is open or shut (L-782). Null when nobody
 * is present.
 */
function peopleSection(world, save, position, present, now) {
  const characters = (world && world.characters) || {};
  const ids = (present || []).filter((id) => characters[id]);
  if (!ids.length) return null;
  // Figures of one group, with nothing set aside, share a line.
  const rows = [];
  const byGroup = new Map();
  for (const id of ids) {
    const c = { ...characters[id], id };
    const plain = c.figure && !Object.keys(setAsideFor(save, id)).length;
    if (plain && byGroup.has(c.figure)) {
      byGroup.get(c.figure).ids.push(id);
      continue;
    }
    const row = { ids: [id], person: c.figure ? { ...c, name: c.name.replace(/ \d+$/, '') } : c };
    if (plain) byGroup.set(c.figure, row);
    rows.push(row);
  }
  const lines = rows.map((r) => personLine(world, save, r.ids, r.person, now)).filter(Boolean);
  const laws = lawsHere(world, position);
  const lawsFrom =
    laws.from === 'realm'
      ? `the laws of ${laws.realm}`
      : laws.from === 'world'
        ? 'the laws of this world'
        : 'no laws written here, so';
  return (
    'PEOPLE (what those here are, and how to play them; a person’s own rules win over ' +
    'their types’):\n' +
    (lines.length ? lines.join('\n') : '(nobody here has a type)') +
    '\nLAWS HERE (' +
    lawsFrom +
    '): ' +
    laws.text +
    (lines.length
      ? '\nWhen the story makes a type no longer fit someone here (the innkeeper sold the ' +
        'inn, the guard turned outlaw), you may set it aside in this game, or restore one set ' +
        'aside: add "typeChanges": [{ "characterId": their id, "typeId": the type’s id, ' +
        '"setAside": true or false, "reason": a few words }]. Rarely needed; leave it out ' +
        'otherwise.'
      : '')
  );
}

/** NARRATE's `typeChanges` as given, well formed: at most MAX_CHANGES. */
function sanitizeTypeChanges(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (c) =>
        isObject(c) &&
        typeof c.characterId === 'string' &&
        typeof c.typeId === 'string' &&
        typeof c.setAside === 'boolean'
    )
    .slice(0, MAX_CHANGES)
    .map((c) => ({
      characterId: c.characterId,
      typeId: c.typeId,
      setAside: c.setAside,
      reason: typeof c.reason === 'string' ? c.reason.trim().slice(0, MAX_REASON) : '',
    }));
}

/**
 * COMMIT's check of NARRATE's type changes (TY6): only for someone present
 * this turn (`present`), and only a type they have (in the world, not
 * hidden). `{ accepted, refused: [{ change, why }] }`; a change that changes
 * nothing (setting aside what is aside) is accepted and does nothing.
 */
function checkTypeChanges(world, changes, present) {
  const characters = (world && world.characters) || {};
  const here = new Set(present || []);
  const accepted = [];
  const refused = [];
  for (const change of changes || []) {
    const person = characters[change.characterId];
    if (!person || !here.has(change.characterId)) {
      refused.push({ change, why: 'not present' });
    } else if (!npcTypes.activeTypes(world, person).some((t) => t.id === change.typeId)) {
      refused.push({ change, why: 'no such type' });
    } else accepted.push(change);
  }
  return { accepted, refused };
}

/** Applies checked type changes to `save.typesSetAside` in place, at turn `turn`. */
function applyTypeChanges(save, changes, turn) {
  if (!changes || !changes.length) return;
  const all = isObject(save.typesSetAside) ? { ...save.typesSetAside } : {};
  for (const { characterId, typeId, setAside, reason } of changes) {
    const theirs = isObject(all[characterId]) ? { ...all[characterId] } : {};
    if (setAside) theirs[typeId] = { reason: reason || '', atTurn: turn };
    else delete theirs[typeId];
    if (Object.keys(theirs).length) all[characterId] = theirs;
    else delete all[characterId];
  }
  if (Object.keys(all).length) save.typesSetAside = all;
  else delete save.typesSetAside;
}

/**
 * A person's types for the page (L-755 shows them): `{ types?, setAside? }`,
 * each `{ id, label, icon }`, set-aside ones with their reason. Never a
 * type's rules or the person's own (A5).
 */
function typesView(world, save, person) {
  const { active, setAside } = typesIn(world, save, person);
  const row = (t) => ({ id: t.id, label: t.label, icon: t.icon });
  return {
    ...(active.length ? { types: active.map(row) } : {}),
    ...(setAside.length
      ? { setAside: setAside.map(({ type, reason }) => ({ ...row(type), reason })) }
      : {}),
  };
}

module.exports = {
  inSightOf,
  note,
  viewOf,
  lineOf,
  feelingOf,
  DEFAULT_FEELING,
  setAsideFor,
  typesIn,
  realmHere,
  lawsHere,
  peopleSection,
  sanitizeTypeChanges,
  checkTypeChanges,
  applyTypeChanges,
  typesView,
};

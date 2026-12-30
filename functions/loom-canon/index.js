'use strict';

/**
 * The Loom — Canon layer (design doc §4, §7, §8; L-103 / #296).
 *
 * Canon is read-only at play time: places, factions, characters, and lore.
 * There is no write path into canon from play, client or server (L-141 /
 * #310): worlds change only through the Cartographer (its page and its MCP
 * tools). Every world is a Cartographer world in Firestore: the hand-authored
 * static worlds, text-only, are gone (L-686 / #519), since every world needs
 * geometry for its characters to have a place (planning/the-loom-movement-
 * and-vision.md §6a).
 *
 * Schema:
 *
 *   CanonWorld
 *     id, name, tagline, openingHook
 *     locations:  { [locationId]:  CanonLocation  }
 *     factions:   { [factionId]:   CanonFaction   }
 *     characters: { [characterId]: CanonCharacter }
 *     lore:       { [loreId]:      CanonLoreEntry }
 *     rules:      { ...small world-level rule-set hooks, data only }
 *
 *   CanonLocation
 *     id, name, description
 *     connections: string[]   — ids of directly reachable locations
 *     factionIds:  string[]   — factions with a default presence here
 *     npcIds:      string[]   — characters found here by default
 *     rules:       object     — rule-set hooks (e.g. { requiresAbility, hostileToFactionId })
 *
 *   CanonFaction
 *     id, name, description
 *     disposition: 'friendly' | 'neutral' | 'hostile'  — default stance toward the player
 *
 *   CanonCharacter
 *     id, name, description
 *     factionId:  string | undefined  — faction this character belongs to
 *     locationId: string              — default/home location
 *
 *   CanonLoreEntry
 *     id, title, text
 *     entityRefs: string[]  — location/faction/character ids this lore concerns
 *
 * Rule-set hooks are plain data consumed by the deterministic rules engine
 * (§5 ADJUDICATE, L-112 / #299) once it exists — this module does not
 * interpret them.
 *
 * Firestore-backed worlds (the Cartographer; C-4 / #371, design
 * planning/the-cartographer-design.md §3.3, §4.2). loadWorld(worldId, { db })
 * assembles one from `loom_worlds/{worldId}` and its entity subcollections —
 * the CanonWorld shape,
 * extended with optional `geo` / `politics` / `regions` / `map`, `places` (the
 * town layer: places inside settlements, ./town.js; L-342 / #396; and places
 * in the new shape, on `maps`), `maps`, `topMapId` and `tree` (maps inside
 * maps to any depth, ./levels.js; L-901), and the world's `status` and
 * `canonVersion`. Only `published` worlds are playable.
 *
 * Canon can be edited while a world is being played (the Cartographer's MCP
 * tools), so each call re-reads the world document — one read — and reuses a
 * per-instance cache only while `canonVersion` is unchanged. An edit therefore
 * reaches every game on its next turn.
 *
 * Retired entities (soft-removed from a published world) stay in the world so
 * a save that references one still resolves, but they are dropped from every
 * location's connections and default cast: nobody can travel to a retired
 * place or meet a retired character.
 *
 * The turn pipeline loads a world once per turn and then works on the object
 * (findEntity, entitySnippet).
 */

/** Recursively freezes an object graph so canon can never be mutated at play time. */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

/**
 * Resolves an entity id of unknown kind against a world object's locations,
 * factions, characters, and places in town (checked in that order). Returns
 * { type, entity } or null.
 */
function findEntity(world, entityId) {
  if (!world) return null;
  if (world.locations[entityId]) return { type: 'location', entity: world.locations[entityId] };
  if (world.factions[entityId]) return { type: 'faction', entity: world.factions[entityId] };
  if (world.characters[entityId]) {
    return { type: 'character', entity: world.characters[entityId] };
  }
  if (world.places && world.places[entityId]) {
    return { type: 'place', entity: world.places[entityId] };
  }
  return null;
}

/**
 * Builds a denormalized text snippet for an entity — its own description plus
 * any lore entries that reference it — for the NARRATE stage (L-113 / #300)
 * and entity-keyed retrieval (L-117 / #304) to drop into prompt context.
 * Returns null if the entity does not exist in the world.
 */
function entitySnippet(world, entityId) {
  const resolved = findEntity(world, entityId);
  if (!resolved) return null;

  const lines = [resolved.entity.name + ' — ' + resolved.entity.description];

  Object.values(world.lore).forEach(function (loreEntry) {
    if (!loreEntry.retired && (loreEntry.entityRefs || []).indexOf(entityId) !== -1) {
      lines.push(loreEntry.title + ': ' + loreEntry.text);
    }
  });

  return lines.join('\n\n');
}

// ── Firestore-backed worlds ──────────────────────────────────────────────

const systems = require('./systems');

const WORLDS_COLLECTION = 'loom_worlds';
const ENTITY_COLLECTIONS = [
  'locations',
  'factions',
  'regions',
  'characters',
  'lore',
  'places',
  'battleMaps', // battle maps of places and points of interest (L-351; ./maps.js)
  'statBlocks', // named stat blocks characters and figures name (L-393; ./stat-blocks.js)
  'items', // its catalog of items (L-771; ./items.js)
  'maps', // maps inside maps, any depth (L-901; ./levels.js)
];
const LOADABLE_STATUSES = ['draft', 'published'];

// worldId → { canonVersion, world }, per Cloud Functions instance.
const worldCache = new Map();

// Drops retired entities from every reference a player could follow, while
// keeping the entities themselves resolvable.
function toPlayView(world) {
  const live = function (collection) {
    return function (id) {
      return Boolean(collection[id]) && !collection[id].retired;
    };
  };
  const isLiveLocation = live(world.locations);
  const isLiveFaction = live(world.factions);
  const isLiveCharacter = live(world.characters);
  Object.values(world.locations).forEach(function (location) {
    location.connections = (location.connections || []).filter(isLiveLocation);
    location.factionIds = (location.factionIds || []).filter(isLiveFaction);
    location.npcIds = (location.npcIds || []).filter(isLiveCharacter);
  });
  // Places in town (L-342) follow the same rules.
  const isLivePlace = live(world.places || {});
  Object.values(world.places || {}).forEach(function (place) {
    place.connections = (place.connections || []).filter(isLivePlace);
    place.npcIds = (place.npcIds || []).filter(isLiveCharacter);
  });
  return world;
}

async function readFirestoreWorld(db, worldId, meta) {
  const worldRef = db.collection(WORLDS_COLLECTION).doc(worldId);
  const snaps = await Promise.all(
    ENTITY_COLLECTIONS.map(function (name) {
      return worldRef.collection(name).get();
    })
  );
  const world = {
    id: worldId,
    name: meta.name,
    tagline: meta.tagline || '',
    openingHook: meta.openingHook || '',
    // What kind of world it is (L-711; ./brief.js): { genre, tone, era, artDirection }.
    brief: meta.brief || null,
    status: meta.status,
    canonVersion: meta.canonVersion,
    map: meta.map || null,
    // Its cover image (L-704): a library image reference (./art.js).
    cover: meta.cover || null,
    // The image studio's settings (L-709): its default style.
    studio: meta.studio || null,
    // Its game system (L-801; planning/game-systems.md): set over MCP, or none.
    systemId: meta.systemId || null,
    rules: meta.rules || {},
    // The top of its map tree (L-901; planning/map-levels.md MP4), or null
    // for a world from before map levels.
    topMapId: meta.topMapId || null,
    // Its own object kinds (L-925; ./materials.js): { [kind]: { art?, name?, size? } },
    // beside the catalog's. An object's art is its own, else its kind's here,
    // else the catalog's, else a box with a question mark.
    objectKinds: meta.objectKinds || {},
    // Its own ground materials (L-713; ./materials.js): [{ id, name, like,
    // art? }], each behaving as the built-in ground it is like.
    materials: Array.isArray(meta.materials) ? meta.materials : [],
    // Crossing its wilds (L-361; ./wild-paths.js): { materials: { [id]:
    // { speed?, danger?, impassable? } } }, over the materials' defaults.
    wilds: meta.wilds || {},
    // Events on the way across its country (L-364; ../loom-modules/wilds/events.js): the
    // world's table of encounters, the fallback after a region's and a map's.
    encounters: Array.isArray(meta.encounters) ? meta.encounters : [],
    // Its art (L-944; ./art-sets.js): { set }, the art set its maps are
    // drawn with; the built-in `classic` when it names none.
    art: meta.art || {},
    // Its tokens (L-933; ./tokens.js): { player }, the portraits offered to
    // players for their own character's token, library image references.
    tokens: meta.tokens || {},
    // How it is played (L-744; ./play-settings.js): { suggestionTargets? }.
    play: meta.play || {},
    // Its NPC types (L-751; ./npc-types.js): { [typeId]: entry } over the
    // built-in types, and its laws (RU4), text, where no realm has its own.
    npcTypes: meta.npcTypes || {},
    laws: meta.laws || '',
    // Its items (L-771; ./items.js): what a character can carry, { unit,
    // limit }, or null where it isn't set, and item kinds of its own. The
    // catalog is `items`; a new character's gear, `rules.startingItems`.
    carry: meta.carry || null,
    itemKinds: Array.isArray(meta.itemKinds) ? meta.itemKinds : [],
    // Its money (L-761; ./currency.js): which items are its coins, and what a
    // new character has; null, a world without any.
    currency: meta.currency || null,
  };
  ENTITY_COLLECTIONS.forEach(function (name, i) {
    world[name] = {};
    snaps[i].docs.forEach(function (doc) {
      world[name][doc.id] = doc.data();
    });
  });
  // Places in the levels model with no settlement (L-902: the world map's
  // places, and grids' ways in and out) load apart from today's town
  // places, which everything that plays reads, until L-903 moves the rules.
  world.mapPlaces = {};
  for (const [id, place] of Object.entries(world.places)) {
    if (place.mapId && !place.locationId) {
      world.mapPlaces[id] = place;
      delete world.places[id];
    }
  }
  // Its maps as a tree from the top (L-901): { top, orphans }.
  world.tree = require('./levels').treeOf(world);
  // Each place's region and realm from where it sits, unless set by hand
  // (L-712; ./realms.js), for every reader.
  require('./realms').resolvePlaces(world);
  return deepFreeze(toPlayView(world));
}

/**
 * Loads a world for play — or, with playableOnly: false, for authoring tools.
 * Worlds come from Firestore via `db`.
 * Returns the frozen CanonWorld, or null if it doesn't exist, isn't fully
 * loaded, or (when playableOnly) isn't published yet.
 */
async function loadWorld(worldId, { db, playableOnly = true } = {}) {
  if (!db || typeof worldId !== 'string' || !worldId) return null;

  const snap = await db.collection(WORLDS_COLLECTION).doc(worldId).get();
  if (!snap.exists) return null;
  const meta = snap.data();
  if (LOADABLE_STATUSES.indexOf(meta.status) === -1) return null;
  if (playableOnly && meta.status !== 'published') return null;

  // Its game system as it is now (L-801; SY2): read on every load, since a
  // system changes without the world's canonVersion changing. The built-in
  // fantasy system when the world names none (SY4); null when it names one
  // that doesn't exist.
  const system = await systems.loadSystem(db, meta.systemId || null);
  const systemKey = system ? system.id + '@' + (system.version || 0) : 'none';

  const cached = worldCache.get(worldId);
  if (
    cached &&
    cached.canonVersion === meta.canonVersion &&
    cached.world.status === meta.status &&
    cached.systemKey === systemKey
  ) {
    return cached.world;
  }

  const world =
    cached && cached.canonVersion === meta.canonVersion && cached.world.status === meta.status
      ? cached.world
      : await readFirestoreWorld(db, worldId, meta);
  // Named stat blocks (L-393): each character naming one gets the sheet it
  // stands for in this system, so a change to the block reaches them all.
  const withSystem = require('./stat-blocks').resolve(
    Object.freeze(Object.assign({}, world, { system: system })),
    system
  );
  worldCache.set(worldId, {
    canonVersion: meta.canonVersion,
    systemKey: systemKey,
    world: withSystem,
  });
  return withSystem;
}

// What a save is told when its world has been taken back to draft (L-957):
// nothing in the save is lost, and it plays again once the world is published.
const REWORKED_MESSAGE =
  'This world is being reworked and can’t be played until it is published again. ' +
  'Your game is kept as it is.';

/**
 * Whether a world exists but is a draft (L-957): a world a save is in can only
 * be one if it was unpublished, so a turn or a map for it is refused with
 * REWORKED_MESSAGE rather than "Unknown world".
 */
async function isReworked(worldId, { db } = {}) {
  if (!db || typeof worldId !== 'string' || !worldId) return false;
  const snap = await db.collection(WORLDS_COLLECTION).doc(worldId).get();
  return snap.exists && snap.data().status === 'draft';
}

/** Test hook: forget every cached Firestore world. */
function clearWorldCache() {
  worldCache.clear();
}

module.exports = {
  findEntity,
  entitySnippet,
  loadWorld,
  isReworked,
  REWORKED_MESSAGE,
  clearWorldCache,
  WORLDS_COLLECTION,
  ENTITY_COLLECTIONS,
};

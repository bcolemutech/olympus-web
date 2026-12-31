'use strict';

// Pure views over a loaded world (the CanonWorld shape from functions/
// loom-canon, as imported by the Cartographer), sized for a conversation:
// rows carry ids for follow-up calls plus the names a reader needs, long lists
// are paged or capped, and nothing here mutates the (frozen) world.

const {
  gradeLocation,
  gradeEntity,
  gradeWorld,
  isPlayable,
  gradePlace,
  gradeCharacter,
  gradeBattleMap,
} = require('../../../loom-canon/grading');
const town = require('../../../loom-canon/town');
const customActions = require('../../../loom-canon/custom-actions');
const maps = require('../../../loom-canon/maps');
const mapAreas = require('../../../loom-canon/map-areas');
const positions = require('../../../loom-canon/positions');
const layerGeometry = require('../../../loom-canon/layer-geometry');
const ground = require('../../../loom-canon/ground');
const artOf = require('../../../loom-canon/art');
const routes = require('../../../loom-canon/routes');
const { validateSheet, apFor, sheetFromStatBlock } = require('../../../loom-canon/sheets');
const statBlocks = require('../../../loom-canon/stat-blocks');
const tokens = require('../../../loom-canon/tokens');
const realms = require('../../../loom-canon/realms');
const npcTypes = require('../../../loom-canon/npc-types');
const placed = require('../../../loom-modules/items/placed');

// A token picture as the tools show it (L-931): its image, link and crop.
function tokenView(token) {
  return tokens.isToken(token)
    ? { imageId: token.imageId, link: token.link, crop: tokens.cropOf(token) }
    : null;
}
const figures = require('../../../loom-modules/combat/figures');
const { businessView } = require('./business-tools');
const { systemOf } = require('../../../loom-canon/checks');
const hazards = require('../../../loom-canon/hazards');
const { conditionOf } = require('../../../loom-canon/conditions');

const LIST_CAP = 200;
const TOP_SETTLEMENTS = 10;
const COMPASS = [
  'north',
  'northeast',
  'east',
  'southeast',
  'south',
  'southwest',
  'west',
  'northwest',
];

const iso = (ms) => (typeof ms === 'number' ? new Date(ms).toISOString() : null);

function fold(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

// A route's waypoints and rules, when it has them (L-715), as seen from `from`.
function routeExtrasOf(world, from, toId) {
  const there = world.locations[toId];
  if (!there) return {};
  const waypoints = routes.waypointsOf(world, from, there);
  const rules = routes.rulesOf(world, from, there);
  return {
    ...(waypoints.length ? { waypoints } : {}),
    ...(Object.keys(rules).length ? { rules } : {}),
  };
}

function ref(collection, id, label = 'name') {
  if (!id) return null;
  const entity = collection[id];
  return { id, [label]: entity ? entity[label] : null };
}

const geoOf = (location) => location.geo || {};
const kindOf = (location) => geoOf(location).kind || 'place';
const populationOf = (location) => Math.round(geoOf(location).population || 0);

function hasPosition(location) {
  const { x, y } = geoOf(location);
  return typeof x === 'number' && typeof y === 'number';
}

// Straight-line distance in map units and the compass direction from a to b
// (map y grows downward, so north is -y).
function bearing(a, b) {
  if (!hasPosition(a) || !hasPosition(b)) return { distance: null, direction: null };
  const dx = b.geo.x - a.geo.x;
  const dy = a.geo.y - b.geo.y;
  const distance = Math.round(Math.hypot(dx, dy));
  if (distance === 0) return { distance: 0, direction: null };
  const degrees = (Math.atan2(dx, dy) * 180) / Math.PI;
  return { distance, direction: COMPASS[Math.round((degrees + 360) / 45) % 8] };
}

// Connection steps from `fromId` to every reachable location.
function hopsFrom(world, fromId) {
  const hops = new Map([[fromId, 0]]);
  const queue = [fromId];
  while (queue.length) {
    const id = queue.shift();
    for (const next of world.locations[id].connections || []) {
      if (!hops.has(next) && world.locations[next]) {
        hops.set(next, hops.get(id) + 1);
        queue.push(next);
      }
    }
  }
  return hops;
}

function capped(items, cap = LIST_CAP) {
  return items.length > cap
    ? { items: items.slice(0, cap), note: `Showing ${cap} of ${items.length}.` }
    : { items, note: null };
}

function loreAbout(world, entityId) {
  return Object.values(world.lore || {})
    .filter((entry) => !entry.retired && (entry.entityRefs || []).includes(entityId))
    .map((entry) => ({ id: entry.id, title: entry.title, text: entry.text }));
}

function charactersAt(world, location) {
  const ids = new Set(location.npcIds || []);
  for (const character of Object.values(world.characters || {})) {
    if (character.locationId === location.id && !character.retired) ids.add(character.id);
  }
  return [...ids].map((id) => ref(world.characters, id));
}

const byPopulationThenName = (a, b) =>
  populationOf(b) - populationOf(a) || a.name.localeCompare(b.name);

// A grade, its score and band, what it is missing (the gate's items first,
// then the unmet criteria, most score first), and the whole checklist: every
// criterion with its weight and progress (functions/loom-canon/grading.js;
// the score: L-691, in the reads: L-692).
const graded = ({ grade, band, score, checklist, criteria }) => ({
  grade,
  band,
  score,
  missing: checklist,
  checklist: criteria || [],
});

// ── Rows ───────────────────────────────────────────────────────────────

// `within` drops the region or realm a list is already scoped to.
function locationRow(world, location, within = {}) {
  const geo = geoOf(location);
  const row = { id: location.id, name: location.name, kind: kindOf(location) };
  if (geo.kind === 'settlement') row.population = populationOf(location);
  if (geo.capital) row.capital = true;
  if (geo.port) row.port = true;
  if (geo.markerType) row.markerType = geo.markerType;
  const region = geo.regionId && world.regions[geo.regionId];
  if (region && !within.region) row.region = region.name;
  const faction = world.factions[(location.factionIds || [])[0]];
  if (faction && !within.realm) row.realm = faction.name;
  const { grade, band, score } = gradeLocation(world, location);
  row.grade = grade;
  row.band = band;
  row.score = score;
  if (location.retired) row.retired = true;
  return row;
}

function worldRow(meta) {
  const row = {
    id: meta.id,
    name: meta.name,
    tagline: meta.tagline || '',
    status: meta.status,
    canonVersion: meta.canonVersion,
    counts: meta.counts || {},
    createdAt: iso(meta.createdAtMs),
    updatedAt: iso(meta.updatedAtMs),
  };
  if (meta.publishedAtMs) row.publishedAt = iso(meta.publishedAtMs);
  if (meta.status === 'failed' && meta.error) row.error = meta.error;
  return row;
}

// ── Tool results ───────────────────────────────────────────────────────

function worldOverview(meta, world) {
  const locations = Object.values(world.locations);
  const live = (items) => items.filter((item) => !item.retired);
  const settlementsIn = new Map();
  for (const location of locations) {
    if (kindOf(location) !== 'settlement' || location.retired) continue;
    for (const id of location.factionIds || []) {
      settlementsIn.set(id, (settlementsIn.get(id) || 0) + 1);
    }
  }
  const regions = Object.values(world.regions || {});
  const regionRow = (region) => ({ id: region.id, name: region.name });

  const factions = Object.values(world.factions)
    .map((faction) => ({
      id: faction.id,
      name: faction.name,
      form: (faction.politics || {}).formName || null,
      capital: ref(world.locations, (faction.politics || {}).capitalLocationId),
      settlements: settlementsIn.get(faction.id) || 0,
      regions: regions.filter((r) => r.factionId === faction.id).map(regionRow),
      ...(faction.retired ? { retired: true } : {}),
    }))
    .sort((a, b) => b.settlements - a.settlements || a.name.localeCompare(b.name));

  const characters = capped(
    Object.values(world.characters || {}).map((c) => ({
      id: c.id,
      name: c.name,
      location: c.locationId ? ref(world.locations, c.locationId).name : null,
      // Where they are (L-682): a square, a town point or a world point.
      position: positions.positionView(world, c),
      ...(c.retired ? { retired: true } : {}),
    }))
  );
  const lore = capped(
    Object.values(world.lore || {}).map((entry) => ({
      id: entry.id,
      title: entry.title,
      ...(entry.retired ? { retired: true } : {}),
    }))
  );

  const start = (world.rules || {}).startingLocationId;
  const missing = [];
  if (!world.openingHook) missing.push('an opening hook');
  if (!start || !world.locations[start] || world.locations[start].retired) {
    missing.push('a starting location');
  } else if (!isPlayable(world, world.locations[start])) {
    missing.push('a starting location players can enter (get_location lists what it needs)');
  }

  const map = world.map || {};
  const completion = gradeWorld(world);
  const result = {
    id: world.id,
    name: world.name,
    tagline: world.tagline || '',
    openingHook: world.openingHook || '',
    // What kind of world it is (L-711): the fields it has, or null.
    brief: require('../../../loom-canon/brief').briefOf(world),
    status: world.status,
    canonVersion: world.canonVersion,
    startingLocation: start ? ref(world.locations, start) : null,
    // Its game system (L-801): the one it names, or the built-in it plays by
    // until it names one.
    system: world.system
      ? {
          id: world.system.id,
          name: world.system.name,
          version: world.system.version || 0,
          ...(world.systemId ? {} : { notChosen: true }),
        }
      : { id: world.systemId, missing: true },
    // Whether a character down with no one to help dies (L-827).
    death: require('../../../loom-modules/combat/down').deathOf(world),
    // Whether characters grow here (L-841): false when the world turns it off.
    advancement: require('../../../loom-modules/advancement').isOn(world),
    // How it is played (L-744): whether hovering a suggestion lights its target.
    play: {
      suggestionTargets: require('../../../loom-canon/play-settings').suggestionTargetsOn(world),
    },
    // Its off-road travel (L-362): the wilds settings in play, its system's
    // with its own over them, or false when it is off.
    wilds: require('../../../loom-modules/wilds/settings').settingsOf(world.system, world) || false,
    // Events on the way across country (L-364): the world's own table, the fallback.
    ...((world.encounters || []).length ? { encounters: world.encounters } : {}),
    readyToPublish: missing.length === 0,
    ...(missing.length ? { missing } : {}),
    map: {
      width: map.width || null,
      height: map.height || null,
      hasImage: Boolean(artOf.worldMapArt(world)),
      // A library image (L-704): its id, for studio tools.
      ...(artOf.worldMapArt(world) && artOf.worldMapArt(world).imageId
        ? { imageId: artOf.worldMapArt(world).imageId }
        : {}),
      ...(map.distance ? { distance: map.distance } : {}),
      ...(map.backdrop ? { backdrop: map.backdrop } : {}),
    },
    source: !meta.source
      ? null
      : meta.source.kind === 'scratch'
        ? { kind: 'scratch' }
        : { mapName: meta.source.mapName || null, azgaarVersion: meta.source.version || null },
    // The world's score and band (L-691): 80% its places, weighted by
    // nearness to play, and 20% its own criteria; completion has the rest.
    ...(({ score, band }) => (score === undefined ? {} : { score, band }))(completion),
    completion,
    // The cover image players see on the Loom's world list (L-704).
    cover: artOf.coverArt(world)
      ? (({ imageId, width, height }) => ({ imageId, width, height }))(artOf.coverArt(world))
      : null,
    counts: {
      settlements: live(locations.filter((l) => kindOf(l) === 'settlement')).length,
      pointsOfInterest: live(locations.filter((l) => kindOf(l) === 'poi')).length,
      factions: live(Object.values(world.factions)).length,
      regions: regions.length,
      characters: live(Object.values(world.characters || {})).length,
      lore: live(Object.values(world.lore || {})).length,
      retired: [world.locations, world.factions, world.characters || {}, world.lore || {}]
        .map((c) => Object.values(c).filter((e) => e.retired).length)
        .reduce((a, b) => a + b, 0),
    },
    factions,
    otherRegions: regions
      .filter((r) => !r.factionId || !world.factions[r.factionId])
      .map(regionRow),
    characters: characters.items,
    lore: lore.items,
    createdAt: iso(meta.createdAtMs),
    updatedAt: iso(meta.updatedAtMs),
  };
  if (meta.publishedAtMs) result.publishedAt = iso(meta.publishedAtMs);
  if (characters.note) result.charactersNote = characters.note;
  if (lore.note) result.loreNote = lore.note;
  if ((meta.warnings || []).length) result.importWarnings = meta.warnings;
  return result;
}

function findLocations(world, query) {
  const { name, regionId, factionId, near, kind, grade, band } = query;
  const { includeRetired = false } = query;
  const { limit, offset } = query;
  const origin = near ? world.locations[near] : null;
  const needle = name ? fold(name) : '';

  let matches = Object.values(world.locations).filter(
    (location) =>
      (includeRetired || !location.retired) &&
      location.id !== near &&
      (!kind || kindOf(location) === kind) &&
      (!regionId || geoOf(location).regionId === regionId) &&
      (!factionId || (location.factionIds || []).includes(factionId)) &&
      (!needle || fold(location.name).includes(needle)) &&
      (!grade || gradeLocation(world, location).grade === grade) &&
      (!band || gradeLocation(world, location).band === band)
  );

  // Exact name matches first, then prefixes; then nearest (with `near`) or
  // largest first.
  const nameRank = (location) => {
    if (!needle) return 0;
    const folded = fold(location.name);
    return folded === needle ? 0 : folded.startsWith(needle) ? 1 : 2;
  };
  let rows;
  if (origin) {
    const hops = hopsFrom(world, origin.id);
    rows = matches
      .map((location) => ({ location, ...bearing(origin, location) }))
      .sort(
        (a, b) =>
          nameRank(a.location) - nameRank(b.location) ||
          (a.distance ?? Infinity) - (b.distance ?? Infinity) ||
          a.location.name.localeCompare(b.location.name)
      )
      .map(({ location, distance, direction }) => ({
        ...locationRow(world, location),
        distance,
        direction,
        hops: hops.has(location.id) ? hops.get(location.id) : null,
      }));
  } else {
    matches = matches.sort((a, b) => nameRank(a) - nameRank(b) || byPopulationThenName(a, b));
    rows = matches.map((location) => locationRow(world, location));
  }

  const page = rows.slice(offset, offset + limit);
  const result = { total: rows.length, offset, count: page.length, locations: page };
  if (offset + page.length < rows.length) result.nextOffset = offset + page.length;
  if (origin) result.near = { id: origin.id, name: origin.name };
  return result;
}

function locationDetail(world, location) {
  const geo = geoOf(location);
  const links = geo.links || {};
  const result = {
    id: location.id,
    name: location.name,
    kind: kindOf(location),
    description: location.description || '',
    ...graded(gradeLocation(world, location)),
  };
  if (location.retired) result.retired = true;
  Object.assign(result, actionsOn(location));
  if (geo.kind === 'settlement') {
    result.population = populationOf(location);
    result.capital = Boolean(geo.capital);
    result.port = Boolean(geo.port);
  }
  if (geo.biome) result.biome = geo.biome;
  if (geo.markerType) result.markerType = geo.markerType;
  // A point of interest's battle map (L-351, L-352): see get_battle_map.
  if (geo.kind !== 'settlement') result.battleMap = mapRef(world, location);
  // How dangerous it is (L-824).
  if (geo.kind !== 'settlement') result.danger = location.danger || 'none';
  // What a generic spawn on its map is filled from when a rest is broken (L-927).
  if (geo.kind !== 'settlement' && (location.encounters || []).length) {
    result.encounters = location.encounters;
  }
  // What Azgaar says about a town: the seeds for its layout (L-341).
  if (geo.seeds) result.seeds = geo.seeds;
  // Its town layout, if it has one (L-342, L-343): see get_town for the rest.
  const inTown = town.placesOf(world, location.id);
  if (inTown.length) {
    result.town = {
      places: inTown.length,
      waysInAndOut: inTown.filter(town.isEntrance).map((place) => place.name),
      valid: town.layoutReport(world, location).valid,
    };
  }
  result.region = geo.regionId ? ref(world.regions, geo.regionId) : null;
  result.factions = (location.factionIds || []).map((id) => ref(world.factions, id));
  // Where they came from (L-712): taken from where it sits, or set by hand.
  if (result.region) {
    result.region.from = geo.regionFrom === 'position' ? 'position' : 'set by hand';
  }
  if (geo.realmFrom === 'region') result.factionsFrom = 'region';
  // Each route's length in miles (L-372): the map's straight line, scaled,
  // × 1.25 for winding, or the length of its waypoints' line with none
  // (L-715; loom-canon/routes.js); null without positions. Its waypoints and
  // rules when it has them.
  result.connections = (location.connections || []).map((id) => ({
    ...ref(world.locations, id),
    via: links[id] || null,
    miles: routes.roundMiles(routes.routeMiles(world, location, world.locations[id])),
    ...routeExtrasOf(world, location, id),
    direction: bearing(location, world.locations[id] || {}).direction,
    ...(world.locations[id]
      ? (({ grade, band }) => ({ grade, band }))(gradeLocation(world, world.locations[id]))
      : {}),
  }));
  result.characters = charactersAt(world, location);
  result.lore = loreAbout(world, location.id);
  result.rules = location.rules || {};
  result.startingLocation = (world.rules || {}).startingLocationId === location.id;
  if (hasPosition(location)) result.position = { x: geo.x, y: geo.y };
  return result;
}

function factionDetail(world, faction) {
  const politics = faction.politics || {};
  const settlements = Object.values(world.locations)
    .filter(
      (l) => kindOf(l) === 'settlement' && !l.retired && (l.factionIds || []).includes(faction.id)
    )
    .sort(byPopulationThenName);

  // Relations grouped by stance — "ally: [...], rival: [...]" reads better
  // than one row per realm.
  const relations = {};
  for (const [otherId, relation] of Object.entries(politics.relations || {})) {
    if (!world.factions[otherId]) continue;
    (relations[relation] = relations[relation] || []).push(ref(world.factions, otherId));
  }

  const result = {
    id: faction.id,
    name: faction.name,
    description: faction.description || '',
    ...graded(gradeEntity(world, 'faction', faction)),
    disposition: faction.disposition || 'neutral',
    form: politics.formName || null,
    government: politics.form || null,
    capital: ref(world.locations, politics.capitalLocationId),
    settlements: settlements.length,
    largestSettlements: settlements
      .slice(0, TOP_SETTLEMENTS)
      .map((location) => locationRow(world, location, { realm: true })),
    regions: Object.values(world.regions || {})
      .filter((region) => region.factionId === faction.id)
      .map((region) => ({
        id: region.id,
        name: region.name,
        settlements: regionLocations(world, region).length,
      })),
    // Its colour on the map, and its land: its regions' zones (L-712).
    colour: realms.colourOf(faction),
    land: realms.realmLand(world, faction.id).land,
    relations,
    // The laws on its land (L-751): its own, else the world's, else theft and
    // violence.
    laws: npcTypes.lawsOf(world, faction.id),
    characters: Object.values(world.characters || {})
      .filter((c) => c.factionId === faction.id && !c.retired)
      .map((c) => ({ id: c.id, name: c.name })),
    lore: loreAbout(world, faction.id),
  };
  if (faction.retired) result.retired = true;
  return result;
}

// A region's locations: those it lists (an Azgaar province's), and those in
// it by hand or by where they sit (L-712).
function regionLocations(world, region) {
  const listed = new Set(region.locationIds || []);
  return Object.values(world.locations || {}).filter(
    (l) => listed.has(l.id) || geoOf(l).regionId === region.id
  );
}

function regionDetail(world, region) {
  const locations = regionLocations(world, region).sort(byPopulationThenName);
  const list = capped(
    locations.map((location) => locationRow(world, location, { region: true, realm: true })),
    100
  );
  const result = {
    id: region.id,
    name: region.name,
    description: region.description || '',
    ...graded(gradeEntity(world, 'region', region)),
    form: region.formName || null,
    realm: region.factionId ? ref(world.factions, region.factionId) : null,
    // How dangerous its wilds are (L-361): null when unset (it counts as 1).
    danger: typeof region.danger === 'number' ? region.danger : null,
    // Events on the way across its land (L-364): its table, as written.
    ...((region.encounters || []).length ? { encounters: region.encounters } : {}),
    capital: ref(world.locations, region.capitalLocationId),
    // Its shape (L-712): the zones naming it, by map.
    land: realms.regionLand(world, region.id),
    settlements: locations.length,
    locations: list.items,
    lore: loreAbout(world, region.id),
  };
  if (list.note) result.locationsNote = list.note;
  return result;
}

// A town's ground at a glance (L-653): how many of each shape, the named
// ones, and what is wrong with the town on it (ground.js check). Null for a
// town without ground; `shapes` adds the shapes themselves.
function groundSummary(world, settlement, { shapes = false } = {}) {
  if (!ground.hasGround(settlement)) return null;
  const given = ground.groundOf(settlement);
  const summary = {};
  for (const kind of ground.KINDS) {
    const list = given[kind] || [];
    summary[kind] = {
      count: list.length,
      named: list.map((shape) => shape.name).filter(Boolean),
    };
  }
  summary.problems = ground.check(world, settlement);
  if (shapes) {
    summary.shapes = Object.fromEntries(ground.KINDS.map((kind) => [kind, given[kind] || []]));
  }
  return summary;
}

// A settlement's town in full (L-343 / #397): its places, the world routes and
// which ways out serve them, and what is wrong with the layout, if anything.
function townDetail(world, settlement, { groundShapes = false } = {}) {
  const links = (settlement.geo && settlement.geo.links) || {};
  const places = Object.values(world.places || {})
    .filter((place) => place.locationId === settlement.id)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const entrances = places.filter((place) => !place.retired && town.isEntrance(place));
  const report = town.layoutReport(world, settlement);
  return {
    id: settlement.id,
    name: settlement.name,
    ...(({ grade, band, score }) => ({ grade, band, score }))(gradeLocation(world, settlement)),
    ...(settlement.geo && settlement.geo.seeds ? { seeds: settlement.geo.seeds } : {}),
    // Its art (L-347), uploaded on the Cartographer page: the image's size,
    // drawn fitted to the town's 0–1000 square, or null.
    art: artOf.townArt(settlement)
      ? (({ imageId, width, height }) => ({
          ...(imageId ? { imageId } : {}),
          width,
          height,
        }))(artOf.townArt(settlement))
      : null,
    // Its real size (L-651): metres across its 0–1000 square, and whether
    // Claude set it (update_location townSize) or it is the default by size.
    size: town.townSize(settlement),
    // Its ground (L-653): buildings, water, walls and crossings, or null.
    ground: groundSummary(world, settlement, { shapes: groundShapes }),
    // In a town with ground, players walk its streets (L-665).
    ...(ground.hasGround(settlement)
      ? {
          walking:
            'Players walk this town’s ground to each place’s door (its position); links ' +
            'between places aren’t used.',
        }
      : {}),
    layout: report,
    // Everyone found in this town, and where (L-682).
    people: Object.values(world.characters || {})
      .filter((c) => !c.retired && c.locationId === settlement.id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({ id: c.id, name: c.name, position: positions.positionView(world, c) })),
    routes: (settlement.connections || []).map((id) => ({
      ...ref(world.locations, id),
      via: links[id] || null,
      waysOut: town
        .waysFor(entrances, links[id] || null, id)
        .map((place) => ({ id: place.id, name: place.name })),
    })),
    places: places.map((place) => {
      const graded = gradePlace(world, place);
      const row = {
        id: place.id,
        name: place.name,
        kind: place.kind || null,
        description: place.description || '',
        entranceFor: place.entrance ? (place.entrance.via || []).slice() : null,
        // The world places it serves, only (L-395).
        ...(place.entrance && (place.entrance.to || []).length
          ? { entranceTo: place.entrance.to.slice() }
          : {}),
        // How dangerous it is (L-824).
        danger: place.danger || 'none',
        ...((place.encounters || []).length ? { encounters: place.encounters } : {}),
        grade: graded.grade,
        band: graded.band,
        score: graded.score,
        missing: graded.checklist,
        connections: (place.connections || []).map((id) => ref(world.places, id)),
        residents: Object.values(world.characters || {})
          .filter(
            (c) => !c.retired && (c.placeId === place.id || (place.npcIds || []).includes(c.id))
          )
          .map((c) => ({ id: c.id, name: c.name })),
        lore: loreAbout(world, place.id),
      };
      // Its lore coverage (L-395), at a glance.
      row.loreCount = row.lore.length;
      if (place.position) row.position = place.position;
      row.battleMap = mapRef(world, place);
      Object.assign(row, actionsOn(place));
      if (place.retired) row.retired = true;
      return row;
    }),
    // Lore coverage (L-395): about the town itself, and its live places'.
    lore: loreCoverage(world, settlement, places),
  };
}

function loreCoverage(world, settlement, places) {
  const live = places.filter((place) => !place.retired);
  const counts = live.map((place) => loreAbout(world, place.id).length);
  return {
    town: loreAbout(world, settlement.id).length,
    places: counts.reduce((sum, n) => sum + n, 0),
    placesWithNone: live.filter((place, i) => !counts[i]).map((place) => place.name),
  };
}

// A named character's sheet as get_character shows it (L-813): null without
// one; with one, its pool of action points worked out by the world's system (L-832) and, when the
// system has changed under it, what no longer fits.
function sheetView(world, character) {
  if (!character.sheet) return null;
  const system = systemOf(world);
  const misfits = validateSheet(system, character.sheet);
  const { speed, ...sheet } = character.sheet;
  void speed;
  return {
    ...sheet,
    ap: apFor(system, character.sheet),
    ...(misfits.length ? { misfits } : {}),
  };
}

// A thing's custom actions as the tools show them (L-743): all of each,
// its rule and what it requires included, to the author only.
function actionsOn(thing) {
  const actions = customActions.actionsOf(thing);
  return actions.length ? { actions } : {};
}

// A person's types (L-751), each with its label, and a type the world has
// hidden or no longer has marked; their own rules.
function personTypesView(world, person) {
  const out = {};
  if (Array.isArray(person.types) && person.types.length) {
    out.types = person.types.map((id) => {
      const type = npcTypes.typeOf(world, id);
      if (!type) return { id, missing: true };
      return { id, label: type.label, icon: type.icon, ...(type.hidden ? { hidden: true } : {}) };
    });
  }
  if (person.rules) out.rules = person.rules;
  return out;
}

// Things as the tools show them (L-773): a catalog item with its name, or that
// the world has it no longer.
const thingRow = (world, entry) =>
  entry.itemId === undefined
    ? entry
    : { ...entry, name: ((world.items || {})[entry.itemId] || {}).name || null };

// What someone carries (L-773), and where the list is from; nothing when they
// have none.
function carriesView(world, holder) {
  const list = placed.carriesOf(world, holder);
  if (!list.length && !holder.carries) return {};
  return {
    carries: list.map((entry) => thingRow(world, entry)),
    ...(holder.carries ? {} : { carriesFrom: 'statBlock' }),
  };
}

function characterDetail(world, character) {
  const result = {
    id: character.id,
    name: character.name,
    description: character.description || '',
    faction: character.factionId ? ref(world.factions, character.factionId) : null,
    location: character.locationId ? ref(world.locations, character.locationId) : null,
    ...(character.placeId ? { place: ref(world.places || {}, character.placeId) } : {}),
    // Their side in a fight (L-821): party, hostile or neutral; how they fight
    // (L-824: set_tactics), with the defaults.
    side: character.side || 'neutral',
    // A wary one's challenge, and what turns them (L-392).
    ...(character.challenge ? { challenge: character.challenge } : {}),
    ...(character.triggers ? { triggers: character.triggers } : {}),
    // What they are, and how they act beyond it (L-751).
    ...personTypesView(world, character),
    // What they carry (L-773): their own list, else their stat block's.
    ...carriesView(world, character),
    // What they sell (L-781; set_business).
    ...businessView(world, character, { character }),
    // What players can do with them besides (L-743; set_actions).
    ...actionsOn(character),
    tactics: {
      role: figures.roleOf(systemOf(world), character),
      posture: figures.postureOf(character),
      ...(character.leader ? { leader: true } : {}),
      // How they fight in their own terms, for the model choosing their
      // turns (L-825).
      ...(character.combatNotes ? { combatNotes: character.combatNotes } : {}),
    },
    // Their token picture (L-931): their own, else their stat block's, and
    // where it comes from.
    ...(tokens.tokenOf(character, world)
      ? {
          token: {
            ...tokenView(tokens.tokenOf(character, world)),
            from: tokens.isToken(character.token) ? 'own' : 'statBlock',
          },
        }
      : {}),
    // Where they are (L-682): a square, a town point or a world point, or why
    // they have none yet.
    position: positions.positionView(world, character),
    // Its score and band (L-692): characters are never gated.
    ...graded(gradeCharacter(world, character)),
    // Their sheet (L-813), with its speed worked out and what no longer fits.
    sheet: sheetView(world, character),
    lore: loreAbout(world, character.id),
  };
  if (character.retired) result.retired = true;
  return result;
}

function loreDetail(world, entry) {
  const kinds = [
    ['location', world.locations],
    ['faction', world.factions],
    ['region', world.regions || {}],
    ['character', world.characters || {}],
    ['place', world.places || {}],
  ];
  const result = {
    id: entry.id,
    title: entry.title,
    text: entry.text || '',
    about: (entry.entityRefs || []).map((id) => {
      const found = kinds.find(([, collection]) => collection[id]);
      return found
        ? { id, type: found[0], name: found[1][id].name }
        : { id, type: null, name: null };
    }),
  };
  if (entry.retired) result.retired = true;
  return result;
}

// ── Battle maps (L-351, L-352) ─────────────────────────────────────────

// A place's battle map, in short: { id, name, generic }, or null.
function mapRef(world, entity) {
  const map = maps.mapOf(world, entity);
  return map ? { id: map.id, name: map.name, generic: Boolean(map.generic) } : null;
}

// The places and points of interest that use a map.
function usersOf(world, mapId) {
  const uses = (e) => !e.retired && e.battleMap && e.battleMap.mapId === mapId;
  return [
    ...Object.values(world.locations)
      .filter(uses)
      .map((l) => ({ type: 'location', id: l.id, name: l.name })),
    ...Object.values(world.places || {})
      .filter(uses)
      .map((p) => ({
        type: 'place',
        id: p.id,
        name: p.name,
        town: (world.locations[p.locationId] || {}).name || null,
      })),
  ];
}

function battleMapRow(world, map) {
  return {
    id: map.id,
    name: map.name,
    size: { width: map.width, height: map.height },
    generic: map.generic || null,
    hasImage: Boolean(map.image),
    // What its art is (L-961): 'top-down', artwork shown flat; 'floor', a floor
    // painting under what stands (L-955); null, none drawn.
    artwork: artOf.artworkOf(map),
    // Walls, doors or obstacles (L-622), in its geometry since L-928: what a
    // place's own map needs to count in full toward its score.
    hasLayers: layerGeometry.hasShapes(map),
    // How much of it is drawn from its data (PL2; L-929): full, part or none.
    drawn: layerGeometry.drawnOf(map),
    usedBy: usersOf(world, map.id).length,
    ...(map.retired ? { retired: true } : {}),
  };
}

// A map's hazards (L-815), each with the condition it puts on and the
// squares it covers (doors as the map has them).
function hazardRows(world, map) {
  const system = systemOf(world);
  return (map.hazards || []).map((h) => {
    const condition = conditionOf(system, h.effect && h.effect.condition);
    const squares = Object.keys(hazards.squaresOf(map, h)).map((k) => {
      const [x, y] = k.split(',').map(Number);
      return { x, y };
    });
    return {
      ...h,
      ...(condition ? { conditionName: condition.name } : {}),
      squares,
    };
  });
}

// A map's figures (L-824), each group with its role, posture and squares,
// and the names its figures go by in play.
function figureRows(world, map) {
  const system = systemOf(world);
  return (map.figures || []).map((g) => ({
    ...g,
    // Their token (L-931): the group's own, else its stat block's.
    ...(tokens.tokenOf(g, world)
      ? {
          token: {
            ...tokenView(tokens.tokenOf(g, world)),
            from: tokens.isToken(g.token) ? 'own' : 'statBlock',
          },
        }
      : {}),
    side: g.side || 'hostile',
    ...personTypesView(world, g),
    // What each carries (L-773), their own or their stat block's.
    ...carriesView(world, g),
    // What each sells (L-781).
    ...businessView(world, g, { map, group: g }),
    role: figures.roleOf(system, {
      ...g,
      sheet: sheetFromStatBlock(system, statBlocks.blockOf(world, g) || {}),
    }),
    posture: figures.postureOf(g),
    named: figures
      .instancesOf(system, g, world)
      .map((f) => ({ id: f.id, name: f.name, ...f.cell })),
  }));
}

// Features whose names say a space more than a spot (#670): candidates to be
// areas, which are labels and context rather than things to click.
function areaWarnings(map) {
  return (map.features || [])
    .filter(mapAreas.soundsLikeAnArea)
    .map(
      (f) =>
        `The feature "${f.name}" (${f.id}) sounds like a space more than a spot: if players are ` +
        'anywhere in it rather than acting on one square, make it an area (areas, with ' +
        'set_map_layers) and keep features for what they use.'
    );
}

// The items on a map (L-773): those lying on it, with their square, and what
// is in its containers.
function itemRows(world, map) {
  const geometry = map.geometry || {};
  const hidden = new Set((geometry.hidden || []).map((h) => (typeof h === 'string' ? h : h.id)));
  const lying = (geometry.items || []).map((entry) => ({
    ...thingRow(world, entry),
    square: placed.squareOf(map, entry),
    ...(hidden.has(entry.id) ? { hidden: true } : {}),
  }));
  const containers = (geometry.objects || [])
    .filter((o) => o.container && (o.container.items || []).length)
    .map((o) => ({
      id: o.id,
      ...(o.name ? { name: o.name } : {}),
      ...(o.container.owner ? { owner: o.container.owner } : {}),
      items: o.container.items.map((entry) => thingRow(world, entry)),
    }));
  return {
    ...(lying.length ? { items: lying } : {}),
    ...(containers.length ? { containers } : {}),
  };
}

function battleMapDetail(world, map) {
  const exitTo = (exit) => {
    if (!exit.to || exit.to === 'out') return 'out';
    const next = (world.battleMaps || {})[exit.to.map];
    return {
      map: exit.to.map,
      mapName: next ? next.name : null,
      entry: exit.to.entry || null,
    };
  };
  return {
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    image: artOf.mapArt(map)
      ? (({ imageId, width, height, format }) => ({
          ...(imageId ? { imageId } : {}),
          width,
          height,
          format,
          ...(artOf.artworkOf(map)
            ? {}
            : {
                note:
                  'Made for another view, so the grid does not draw it. Give it artwork: ' +
                  'studio_generate from this map, then studio_assign it.',
              }),
        }))(artOf.mapArt(map))
      : null,
    // What its art is (L-961): 'top-down', artwork shown flat in play; 'floor', a
    // floor painting under what stands from its data (L-955); null, none drawn.
    artwork: artOf.artworkOf(map),
    generic: map.generic || null,
    entries: map.entries || [],
    exits: (map.exits || []).map((exit) => ({ ...exit, to: exitTo(exit) })),
    features: map.features || [],
    // Its walls, doors and obstacles in corners and squares, read back from
    // its geometry (L-928), as set_map_layers takes them.
    ...layerGeometry.layersOf(map.geometry),
    // Its areas (#670), with how many squares each holds.
    areas: (map.areas || []).map((area) => ({
      ...area,
      squares: mapAreas.squaresOf(map, area).length,
    })),
    // Its hazards (L-815), with their squares.
    hazards: hazardRows(world, map),
    // Its figures (L-824), each numbered as players meet them.
    figures: figureRows(world, map),
    // What lies on it (L-773; set_map_items) and what its containers hold.
    ...itemRows(world, map),
    // Who stands where (L-641); on a generic map, at which place.
    characters: maps.standingOn(world, map).map(({ character, host, cell }) => ({
      id: character.id,
      name: character.name,
      x: cell.x,
      y: cell.y,
      at: { id: host.id, name: host.name },
    })),
    usedBy: usersOf(world, map.id),
    // Its score and band (L-692): battle maps are never gated.
    ...graded(gradeBattleMap(world, map)),
    ...(map.retired ? { retired: true } : {}),
    ...(areaWarnings(map).length ? { warnings: areaWarnings(map) } : {}),
  };
}

module.exports = {
  mapRef,
  usersOf,
  battleMapRow,
  battleMapDetail,
  areaWarnings,
  hazardRows,
  figureRows,
  worldRow,
  worldOverview,
  findLocations,
  locationDetail,
  factionDetail,
  regionDetail,
  townDetail,
  groundSummary,
  characterDetail,
  loreDetail,
  bearing,
  hopsFrom,
  fold,
};

'use strict';

const { isPlayable, isPlaceOpen } = require('../loom-canon/grading');
const artSets = require('../loom-canon/art-sets');
const town = require('../loom-canon/town');
const routes = require('../loom-canon/routes');
const maps = require('../loom-canon/maps');
const mapObjects = require('../loom-canon/objects');
const mapAreas = require('../loom-canon/map-areas');
const { discoveredBy } = require('./discovery');
const { apOf, turnStateOf } = require('../loom-models');
const { planOn, doorStatesOf, objectStatesOf, hasKey, pricesFor, viewPrices } = require('./steps');
const customs = require('./custom');
const { knownMap, artLink, drawnGeometry } = require('./known-map');
const tokens = require('../loom-canon/tokens');
const metPeople = require('./people');
const sight = require('../loom-canon/sight');
const levels = require('../loom-canon/levels');
const realmBorders = require('../loom-canon/realm-borders');
const { walksTown, townPlanOf, streetOf } = require('./town-steps');
const ground = require('../loom-canon/ground');
const artOf = require('../loom-canon/art');
const townSeen = require('./town-seen');
const { foundIn } = require('./town-found');
const { canEnter } = require('./entering');
const townPaths = require('../loom-canon/town-paths');
const seen = require('./seen');
const travel = require('../loom-canon/travel');
const journeys = require('../loom-canon/journeys');
const clock = require('../loom-canon/clock');
const checks = require('../loom-canon/checks');
const carried = require('../loom-modules/items/carried');
const placed = require('../loom-modules/items/placed');
const trading = require('./trading');
const { beds } = require('../loom-modules/trade');
const apRules = require('../loom-canon/ap');
const advancement = require('../loom-modules/advancement');
const levelUp = require('../loom-modules/advancement/level-up');
const sheets = require('../loom-canon/sheets');
const hazards = require('../loom-canon/hazards');
const conditions = require('../loom-canon/conditions');
const combat = require('../loom-modules/combat');
const wildJourneys = require('./wild-journeys');
const sailing = require('./sailing');
const wildPlan = require('../loom-canon/wild-plan');

const ROUTES = ['road', 'trail', 'sea'];
const TOWN_SPAN = 1000; // town coordinates run 0–1000 each way (place.position)

// The short and long rest (L-827), for the Character panel's buttons (L-778). A
// long one in a settlement may want a bed (L-785): `no` says why it can't be had,
// and who sells rooms; `bed`, where they have one to sleep in.
function restsView(canonWorld, save) {
  const bed = beds.sleepsIn(canonWorld, save);
  const no = beds.refusal(canonWorld, save);
  return combat.rests.viewOf(canonWorld, save, { bed: Boolean(bed) }).map((r) => ({
    ...r,
    ...(r.kind === 'long' && !r.from && no ? { no } : {}),
    ...(r.kind === 'long' && bed ? { bed: bed.at || 'the bed you were offered' } : {}),
  }));
}

/**
 * What a save may see of its world's map (planning/the-loom-layered-worlds.md
 * §7; L-331 / #393), for the Loom's map view: only the places it has
 * discovered (./discovery.js), with their positions, the links between them,
 * whether each is open to players (the gate, L-322), and where the save
 * stands. Nothing undiscovered is ever included, and no descriptions: the
 * story still comes through turns.
 *
 * A place without coordinates comes without x/y, and a world without a map
 * gets `map` null (every world has both since L-686 / #519; tests may not).
 *
 * In a settlement with a town layout, `town` is the town the save stands in,
 * for the town view (townView below); elsewhere it is null. On a battle map,
 * `battleMap` is what the save has seen of that map, for the grid view
 * (battleView below; `record` is the save's seen record for it, ./seen.js);
 * else null. `turn` is the save's turn (L-611 / #441; on AP, L-832): `{ n,
 * ap, pool, kept, long?, plan, prices }`, a fresh one for an older save. `rules` is the
 * world's game system for the rules reference (../loom-canon/checks.js rulesOf).
 * `character` is the character's sheet as the player reads it, for the
 * Character panel and the strip on the map (L-814; ../loom-canon/sheets.js
 * characterView), or null for a save without one. `met` is everyone the
 * save has met, for the People panel (L-732; ./people.js viewOf). `fight` is the fight
 * the save is in (L-821; ../loom-modules/combat/play.js viewOf): the round,
 * whose turn, and everyone in it in order, or null. `combat` is what the
 * player fights with on a battle map (L-828), or null elsewhere. `wilds` is
 * what the page plans a journey across country with, and `journey` the one
 * under way with its camps (L-367; wildsView below), both null with off-road
 * travel off.
 */
function mapView(canonWorld, save, record, townRecord) {
  const discovered = new Set(discoveredBy(canonWorld, save));
  if (save.location) discovered.add(save.location);

  const places = [];
  for (const id of discovered) {
    const place = canonWorld.locations[id];
    // A retired place stays on the map only while the save stands in it.
    if (!place || (place.retired && id !== save.location)) continue;
    const geo = place.geo || {};
    const row = {
      id,
      name: place.name,
      kind: geo.kind || 'place',
      open: isPlayable(canonWorld, place),
    };
    if (typeof geo.x === 'number' && typeof geo.y === 'number') {
      row.x = geo.x;
      row.y = geo.y;
    }
    if (geo.kind === 'settlement') {
      row.population = Math.round(geo.population || 0);
      if (geo.capital) row.capital = true;
      if (geo.port) row.port = true;
    }
    if (geo.markerType) row.markerType = geo.markerType;
    if (place.retired) row.retired = true;
    // Enter (L-742): it can be gone into now, from where the save stands.
    if (canEnter(canonWorld, save, id)) row.enter = true;
    Object.assign(row, placeCustomView(canonWorld, save, 'location', place));
    // A settlement visited before that isn't a neighbour (L-384; JA6): its
    // journey from here, for the world map's Journey to (its time and the
    // towns passed), or `false` when no way the save knows leads there.
    const near = id === save.location || (canonWorld.locations[save.location] || {}).connections;
    const visited = Array.isArray(save.visited) && save.visited.includes(id);
    if (visited && id !== save.location && !(near || []).includes(id)) {
      const j = journeys.journeyOf(canonWorld, save, save.location, id, clock.timeOf(save));
      // What its sailings cost where passage is sold (L-786).
      const fare = j && sailing.wordsOf(canonWorld, save, j.legs);
      row.journey = j
        ? {
            label: clock.duration(j.seconds),
            through: j.through,
            vias: j.vias,
            ...(fare ? { passage: fare } : {}),
          }
        : false;
    }
    places.push(row);
  }

  const shown = new Set(places.map((p) => p.id));
  const links = [];
  const seen = new Set();
  for (const { id } of places) {
    const place = canonWorld.locations[id];
    const via = (place.geo && place.geo.links) || {};
    for (const other of place.connections || []) {
      const key = [id, other].sort().join('|');
      if (!shown.has(other) || seen.has(key)) continue;
      seen.add(key);
      const link = { from: id, to: other, via: via[other] || null };
      // The route's bends, from here to the other (L-715): the world view
      // draws it along them.
      const bends = routes.waypointsOf(canonWorld, id, other);
      if (bends.length) link.waypoints = bends;
      // A route out of here: how long it takes (L-373; game time R3).
      const out = id === save.location ? other : other === save.location ? id : null;
      if (out) link.travel = estimate(canonWorld, save, out);
      links.push(link);
    }
  }

  const map = canonWorld.map;
  const mapImage = map && map.width ? artOf.forPlayer(artOf.worldMapArt(canonWorld)) : null;
  // The art set its maps are drawn with (L-944), on each level's data.
  const artSet = artSets.setFor(canonWorld).name;
  // The world's own ground, art as links (L-713), on each level's data.
  const own = ownMaterialsView(canonWorld);
  const withOwn = own ? { materials: own } : {};
  const townData = townView(canonWorld, save, discovered, townRecord);
  const battleData = battleView(canonWorld, save, record);
  const wilds = wildsView(canonWorld, save, new Set(places.map((p) => p.id)));
  return {
    worldId: canonWorld.id,
    name: canonWorld.name,
    artSet,
    ...withOwn,
    here: save.location || null,
    // In the wilds (L-363): the point on this map the save stands at, and
    // the journey across country it is on (the way still ahead, the camps
    // made; L-367). With off-road travel off, no journey is shown and
    // nothing is offered.
    wild: !save.location && save.wild ? { x: save.wild.x, y: save.wild.y } : null,
    journey: wilds ? journeyView(canonWorld, save) : null,
    // What the page needs to plan across country as the turn does (L-367).
    wilds,
    places,
    links,
    town: townData ? { ...townData, artSet, ...withOwn } : townData,
    battleMap: battleData ? { ...battleData, artSet, ...withOwn } : battleData,
    // The turn (L-611 / #441; L-832): which it is, the AP left of the
    // character's pool, any long action under way, any plan kept, and what
    // a step costs them.
    turn: turnView(save, canonWorld),
    fight: combat.play.viewOf(save),
    // What the player fights with on a battle map (L-828; combat UI2): their
    // attacks, for the click menu's Attack, and whether Subdue applies.
    combat: combatView(canonWorld, save),
    // The player down (L-827: dying, stable or out), and a story that ended.
    down: save.down || null,
    ended: save.ended || null,
    rests: restsView(canonWorld, save),
    // The save's time, for the map's clock (L-376): "Day 1, evening".
    time: clock.timeView(clock.timeOf(save)),
    // The world's game system as players read it, for the rules reference
    // (L-805; game systems SY7).
    rules: {
      ...checks.rulesOf(checks.systemOf(canonWorld)),
      // Its action points: the pool, each cost and the tiers (L-837).
      ap: apRules.rulesView(checks.systemOf(canonWorld)),
      // How characters grow here (L-841), for the rules reference (L-845).
      advancement: advancement.rulesView(checks.systemOf(canonWorld), canonWorld),
    },
    // The sheet, in the system's words, every number worked out (L-814; CS8).
    character: sheets.characterView(
      checks.systemOf(canonWorld),
      save.character,
      clock.timeOf(save),
      { world: canonWorld }
    ),
    // What they carry (L-772), its weight and their limit.
    carrying: carried.viewOf(canonWorld, save, { linkOf: artLink }),
    // Their own token (L-933): a portrait's link and crop, or their upload's
    // file to read as its owner; null with none (drawn as initials).
    token: tokens.forPlayer(save.character && save.character.token),
    // Everyone the save has met, for the People panel (L-732): only those in
    // `save.met`, never a word about anyone it hasn't.
    met: metPeople.viewOf(canonWorld, save),
    // A level offered at the last long rest and not yet taken (L-845), with
    // the rules' own suggestion: the level-up form after a reload.
    levelUp: levelUpView(canonWorld, save),
    map:
      map && map.width
        ? {
            width: map.width,
            height: map.height,
            // Its art (L-704): a library image's link, or an older path.
            image: mapImage,
            // A world made from scratch (L-391): its plain colour, under any art.
            ...(map.backdrop ? { backdrop: map.backdrop } : {}),
            // The region map's own geometry, whole (L-924), and its space,
            // for drawing it under the places.
            ...regionDrawing(canonWorld),
            // Who holds the land (L-714; R8): each realm's edge, its colour
            // and name, on a map with no image of its own.
            ...(mapImage ? {} : realmsDrawing(canonWorld)),
          }
        : null,
  };
}

// The journey across country a save is on, as the map draws it (L-363):
// where it heads, the path still ahead from where it stands, the legs
// walked, and the hours of travel left. Null with none, or one on another map.
function journeyView(canonWorld, save) {
  const j = save.journey;
  if (!j || !canonWorld.frame || j.mapId !== canonWorld.frame.mapId || !(j.path || []).length) {
    return null;
  }
  const done = j.done || 0;
  const here = wildJourneys.pointAt(j, done);
  const ahead = [{ x: here[0], y: here[1] }].concat(
    j.path.filter((p, i) => j.times[i] > done + 1e-6).map((p) => ({ x: p.x, y: p.y }))
  );
  const left = Math.max(0, j.hours - done);
  return {
    mapId: j.mapId,
    to: j.to,
    path: ahead,
    camps: (j.camps || []).map((p) => ({ x: p.x, y: p.y })),
    leg: j.leg || 0,
    hoursLeft: left,
    label: clock.duration(left * clock.HOUR) + ' of travel',
  };
}

// What the page plans a journey across country with (L-367; planning/off-
// road-travel.md §4.7, TR5), so its preview is the turn's plan: the wilds
// module's pace and day, the map's scale and unit, the world's own overrides
// of its ground's speed and danger, the regions' dangers and the zones that
// name them (a map's drawn geometry has no zones), and the routes as lanes,
// each at its kind's speed, only those between places the save has found
// (nothing undiscovered is sent) and that it may take. Null when off-road
// travel is off here, the map has no ground, or the save isn't on this map.
function wildsView(canonWorld, save, shown) {
  const frame = canonWorld.frame;
  const settings = frame && !save.mapId && wildJourneys.settingsFor(canonWorld);
  const bounds = wildPlan.boundsOf(canonWorld);
  const stored = frame && levels.mapOf(canonWorld, frame.mapId);
  if (!settings || !bounds || !stored || !drawnGeometry(stored.geometry)) return null;
  const regions = wildPlan.regionDangers(canonWorld);
  const zones = ((stored.geometry && stored.geometry.zones) || [])
    .filter((z) => z && z.region && z.region in regions && z.shape)
    .map((z) => ({ id: z.id, region: z.region, shape: z.shape }));
  const own = routes.ownUnit(canonWorld);
  return {
    pace: settings.pace,
    dayHours: settings.dayHours,
    discover: settings.discover,
    scale: wildPlan.scaleOf(canonWorld),
    unit: own ? ((canonWorld.map && canonWorld.map.distance) || {}).unit || 'units' : 'miles',
    ...(canonWorld.wilds && canonWorld.wilds.materials
      ? { overrides: { materials: canonWorld.wilds.materials } }
      : {}),
    regions,
    zones,
    lanes: wildPlan
      .lanesOf(canonWorld, save)
      .filter((l) => shown.has(l.from) && shown.has(l.to))
      .map((l) => ({
        id: l.id,
        points: l.points,
        speed: l.speed,
        ...(l.ends ? { ends: true } : {}),
      })),
  };
}

// The region map the view shows: its geometry to draw (L-924; maps-from-
// data.md §4.6), and its space, or nothing.
function regionDrawing(canonWorld) {
  const id = canonWorld.frame && canonWorld.frame.mapId;
  const region = id ? levels.mapOf(canonWorld, id) : null;
  const geometry = region ? drawnGeometry(region.geometry) : null;
  if (!geometry || !region.space) return {};
  return { geometry, space: { width: region.space.width, height: region.space.height } };
}

// The realms' borders on the region map the view shows (L-714; worlds-
// without-azgaar.md §4.4), or nothing: `{ realms: [{ id, name, colour,
// outlines, land, centre }] }` (../loom-canon/realm-borders.js).
function realmsDrawing(canonWorld) {
  const id = canonWorld.frame && canonWorld.frame.mapId;
  const realms = id ? realmBorders.bordersOn(canonWorld, id) : [];
  return realms.length ? { realms } : {};
}

// The level-up offer kept on the save (L-843's levelOffer), or null.
function levelUpView(canonWorld, save) {
  const sheet = save.character && save.character.sheet;
  if (!save.levelOffer || save.fight || !sheet) return null;
  const system = checks.systemOf(canonWorld);
  const offer = levelUp.offerOf(system, sheet, canonWorld);
  return offer
    ? { ...offer, suggestion: { choices: levelUp.fallback(system, sheet, canonWorld) } }
    : null;
}

// How long the trip from where the save stands to `toId` takes, setting out
// now (L-373; game time R3): `{ miles, seconds, label, arrives }`, by the
// same trip() that charges it (../loom-canon/travel.js), or null for a route
// with no length; `passage`, in words, what it costs to sail where it is sold
// (L-786).
function estimate(canonWorld, save, toId) {
  const t = travel.trip(canonWorld, save.location, toId, clock.timeOf(save));
  const leg = t && { from: save.location, to: toId, via: t.via, at: t.from, seconds: t.seconds };
  const fare = t && sailing.wordsOf(canonWorld, save, [leg]);
  return t
    ? {
        miles: t.miles,
        seconds: t.seconds,
        label: t.label,
        arrives: t.arrives,
        // Whether night falls or day breaks on the way (L-376; R3).
        crossesDuskOrDawn: t.crossed.length > 0,
        ...(fare ? { passage: fare } : {}),
      }
    : null;
}

// The world routes an entrance serves, in a fixed order (no list: all of them).
function servedRoutes(place) {
  const via = place.entrance && place.entrance.via;
  return Array.isArray(via) && via.length ? ROUTES.filter((r) => via.includes(r)) : ROUTES;
}

function positionIn(place) {
  const p = place.position;
  const inside = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= TOWN_SPAN;
  return p && inside(p.x) && inside(p.y) ? { x: p.x, y: p.y } : null;
}

/**
 * The town a save stands in (planning/the-loom-layered-worlds.md §8; L-345 /
 * #399), for the town view: every live place of the town, whether each is
 * open (the gate, L-322), which are ways in and out and the routes they
 * serve, their positions where set (the view places the rest), the links
 * between them, where the save stands, the places one step away (`next`, as
 * the rules engine allows: the links from here), and the world routes out of
 * town with the ways out that serve each and the ways in at the other end
 * (`exits`, discovered places only).
 * Like the world map: no descriptions, and nothing outside the town.
 */
function townView(canonWorld, save, discovered, townRecord) {
  const { location, place: here, point } = town.positionOf(canonWorld, save);
  if (!location) return null;
  // In a town with ground, only the places it has found (L-673).
  const found = foundIn(canonWorld, save, townRecord);
  const inTown = town
    .placesOf(canonWorld, location)
    .filter((p) => !found || found.has(p.id) || (here && here.id === p.id));
  // A retired place stays in view only while the save stands in it.
  if (here && !inTown.some((p) => p.id === here.id)) inTown.push(here);
  if (!inTown.length) return null;

  const ids = new Set(inTown.map((p) => p.id));
  const places = inTown.map((place) => {
    const row = {
      id: place.id,
      name: place.name,
      kind: place.kind || 'place',
      open: isPlaceOpen(canonWorld, place),
    };
    if (town.isEntrance(place)) row.entranceFor = servedRoutes(place);
    const position = positionIn(place);
    if (position) row.position = position;
    if (place.retired) row.retired = true;
    // Enter (L-742): it can be gone into now, from where the save stands.
    if (canEnter(canonWorld, save, place.id, found)) row.enter = true;
    Object.assign(row, placeCustomView(canonWorld, save, 'place', place));
    return row;
  });

  // A town with ground is walked on its streets (L-665): its links are
  // neither drawn nor walked.
  const settled = canonWorld.locations[location];
  const byGround = ground.hasGround(settled);
  const links = [];
  const seen = new Set();
  for (const place of byGround ? [] : inTown) {
    for (const other of place.connections || []) {
      const key = [place.id, other].sort().join('|');
      if (!ids.has(other) || seen.has(key)) continue;
      seen.add(key);
      links.push({ from: place.id, to: other });
    }
  }

  // Every place the save can walk to in one move (L-600 / #433), nearest
  // first: through places it may enter, to any linked to them.
  const next = byGround
    ? []
    : town
        .reachableFrom(canonWorld, location, here, town.passableFor(canonWorld, save))
        .map((p) => p.id)
        .filter((id) => ids.has(id));

  const settlement = canonWorld.locations[location];
  const entrances = inTown.filter((p) => town.isEntrance(p) && !p.retired);
  const exits = [];
  for (const id of settlement.connections || []) {
    const to = canonWorld.locations[id];
    if (!to || !discovered.has(id)) continue;
    const via = town.routeBetween(canonWorld, location, id);
    const open = isPlayable(canonWorld, to);
    exits.push({
      id,
      name: to.name,
      via,
      open,
      waysOut: town.waysFor(entrances, via, id).map((p) => p.id),
      travel: estimate(canonWorld, save, id),
    });
  }

  // Its ground (L-664), for walking it in the town view: the shapes, its
  // width in metres, and whether the save walks its streets now (off any
  // map). The town's paths are found in the page with the server's own rules
  // (town-paths.js).
  const walks = ground.hasGround(settlement) && walksTown(canonWorld, save);
  const walking = ground.hasGround(settlement)
    ? {
        ground: ground.groundOf(settlement),
        size: town.townSize(settlement).metres,
        walks,
        fog: fogOf(canonWorld, save, settlement, townRecord, walks),
      }
    : {};
  return {
    locationId: location,
    name: settlement.name,
    here: here ? here.id : null,
    // On the street of a town with ground (L-662): the point it stands at.
    at: point || null,
    next,
    places,
    links,
    exits,
    // The town's art (L-347), drawn behind the places, fitted to the town's
    // 0–1000 square: { url (a library image, L-704) or path (Cloud
    // Storage), width, height }, or null. Never the image's record (A5).
    image: artOf.forPlayer(artOf.townArt(settlement)),
    // Its area map's geometry, whole (L-924), and its space, for drawing.
    ...townDrawing(settlement),
    ...walking,
  };
}

// A town's area map as the page draws it (L-924): its geometry and space.
// A town with ground is drawn from it (L-928; EX3: its streets, roofs, water,
// crossings and walls, ../loom-canon/ground.js geometryOf), under its area
// map's own geometry, whose items win on an id; the town's 0–1000 square is
// its space when its map gives none.
function townDrawing(settlement) {
  const t = (settlement && settlement.town) || {};
  const fromGround = ground.geometryOf(t.ground);
  const own = t.geometry && typeof t.geometry === 'object' ? t.geometry : {};
  const taken = new Set();
  Object.values(own).forEach((list) =>
    (Array.isArray(list) ? list : []).forEach((item) => item && item.id && taken.add(item.id))
  );
  const merged = {};
  for (const key of new Set([...Object.keys(fromGround), ...Object.keys(own)])) {
    const under = (fromGround[key] || []).filter((item) => !taken.has(item.id));
    merged[key] = under.concat(Array.isArray(own[key]) ? own[key] : []);
  }
  const geometry = drawnGeometry(merged);
  const space =
    t.space && t.space.width
      ? { width: t.space.width, height: t.space.height }
      : Object.keys(fromGround).length
        ? { width: town.TOWN_SIDE, height: town.TOWN_SIDE }
        : null;
  if (!geometry || !space) return {};
  return { geometry, space };
}

/**
 * A town's fog (L-672), for the town view: what the save has seen of it (its
 * record, ./town-seen.js, with what is in sight now) and what is in sight
 * now, from where it stands on the street (nothing while it's in a place).
 * Each is the town's walking grid packed one bit a square, in base64, as the
 * record keeps it: `{ side, seen, inSight }`.
 */
function fogOf(canonWorld, save, settlement, record, walks) {
  const seen = townSeen.squaresOf(record);
  let now = new Uint8Array(seen.length);
  if (walks) {
    const from = streetOf(canonWorld, save).from;
    now = townPaths.inSight(ground.groundOf(settlement), from, townSeen.radiusIn(settlement));
    for (let i = 0; i < now.length; i++) if (now[i]) seen[i] = 1;
  }
  return { side: townSeen.SIDE, seen: townSeen.pack(seen), inSight: townSeen.pack(now) };
}

/**
 * The battle map a save stands on (planning/the-loom-layered-worlds.md §9;
 * L-354 / #403), for the grid view: its grid and art, where the save stands,
 * and what the save has seen of it (planning/the-loom-movement-and-vision.md
 * §5; L-633 / #456). Nothing the character hasn't seen leaves the server:
 *
 *   - the walls and doors along the sides of squares it has seen, each door
 *     in this save's state (L-624);
 *   - the obstacles on squares it has seen, cut down to those squares;
 *   - the entries, exits (and where each leads) and features on squares it
 *     has seen;
 *   - its areas (#670) with any square seen, each cut down to the squares
 *     seen, with the square to label it on and the area the save stands in;
 *   - the people found at the place: those standing on a square (`cell`,
 *     §6) only while it's in sight, with their square (`x`, `y`) for their
 *     token (L-642), where in it they stand in feet if they've moved
 *     (`point`) and how wide they are (`width`, L-922), and their token
 *     picture (`token: { link, crop }`, L-931); the rest, who have no
 *     square yet, listed;
 *   - `fog: { seen, inSight }`, the squares seen (ever, this one included)
 *     and in sight now, packed as ./seen.js packs them (one bit a square,
 *     y × width + x, lowest bit first, in base64), for the grid view's fog.
 *
 * Seen means the save's record for this map (`record`, ./seen.js) and
 * whatever is in sight now, so a save with no record yet still sees where
 * it stands. The art is sent whole: the fog covers it. Null off a map.
 */
/**
 * The player's attacks as the Loom offers them (L-828; combat UI2): each
 * one's id, name, reach or range, its roll's formula, whether it is lethal
 * and, for a weapon that uses something up, what and how many are left
 * (`uses`; L-777); and whether the system has a Subdue penalty (its toggle on the
 * turn bar). Null off a battle map.
 */
function combatView(canonWorld, save) {
  const { map } = maps.positionOf(canonWorld, save);
  if (!map) return null;
  const system = checks.systemOf(canonWorld);
  const sheet = sheets.sheetOf(save) || sheets.defaultSheet(system);
  const prices = apRules.pricesOf(system, sheet);
  return {
    attacks: combat.attacks.attacksOf(system, sheet).map((a) => ({
      id: a.id,
      name: a.name,
      ...(a.range
        ? { range: { normal: a.range.normal, long: a.range.long } }
        : { reach: a.reach || 1 }),
      attack: String(a.attack),
      // What it costs this character (L-837): for the menu's Attack and Ready.
      ...(apRules.isOff(system) ? {} : { ap: prices.of('attack', a.ap) }),
      lethal: a.lethal !== false,
      ...(a.uses
        ? { uses: { name: a.uses.name, left: ((sheet.gear || {}).ammo || {})[a.uses.id] || 0 } }
        : {}),
      ...(a.area ? { area: true } : {}),
    })),
    subdue: combat.settings.settingsOf(system).subduePenalty !== null,
  };
}

/**
 * The custom actions a thing's menu offers (L-743; click-actions.md §4.4):
 * `{ actions: [{ id, label, category, cost?, price? }] }`, or nothing, `price`
 * what it costs in the world's coins (L-762; ./custom.js viewOf). On a battle
 * map `cost` is what this character pays (their traits and conditions in
 * it, the action's own `ap` or the system's price for using an object),
 * left out with AP off. Never the rule or what it requires (A5).
 */
function customView(canonWorld, save, thing, { onMap = false, person = false } = {}) {
  const list = customs.viewOf(canonWorld, save, thing, { person });
  if (!list.length) return {};
  const system = checks.systemOf(canonWorld);
  const prices =
    onMap && !apRules.isOff(system) ? apRules.pricesOf(system, sheets.sheetOf(save)) : null;
  return {
    actions: list.map(({ ap, ...a }) => ({
      ...a,
      ...(prices ? { cost: prices.of('object', ap) } : {}),
    })),
  };
}

// A place's own actions, only while the save is at it (so a far-off place
// tells nothing of what is done there).
function placeCustomView(canonWorld, save, kind, place) {
  const located = { kind, id: place.id, thing: place, name: place.name };
  return customs.reachRefusal(canonWorld, save, located)
    ? {}
    : customView(canonWorld, save, place, { onMap: Boolean(save.mapId) });
}

/**
 * The objects of a battle map the save has seen that there is something to do
 * with (L-926): `{ objects: [{ id, name, state?, description?, cardArt?,
 * contents?, items?, actions: [{ id, name, cost?, long? }] }] }`, or nothing. `cost` is what
 * this character pays (their traits and conditions in it), left out with AP
 * off; `long` the AP of a long action. The page draws the menu and the card.
 */
function objectsView(canonWorld, save, map, on) {
  const system = checks.systemOf(canonWorld);
  const prices = apRules.pricesOf(system, sheets.sheetOf(save));
  const free = apRules.isOff(system);
  const states = objectStatesOf(save, map.id);
  const rows = mapObjects
    .usableOf(map)
    .filter((o) => mapObjects.squaresOf(map, o).some(on))
    .map((o) => {
      const state = mapObjects.stateOf(o, states);
      const actions = mapObjects
        .actionsOf(o, state, { hasKey: hasKey(canonWorld, save, o) })
        .map((a) => ({
          id: a.id,
          name: a.name,
          ...(free ? {} : { cost: prices.of(a.spend, a.own) }),
          ...(a.long ? { long: a.long } : {}),
        }));
      return {
        id: o.id,
        name: mapObjects.nameOf(o),
        ...(state ? { state } : {}),
        ...(o.description ? { description: o.description } : {}),
        // What it holds, once it has been opened (and not before).
        ...(state === 'open' && mapObjects.contentsOf(o)
          ? { contents: mapObjects.contentsOf(o) }
          : {}),
        // And the items in it (L-773), less what this save has taken.
        ...(state === 'open' && placed.heldIn(map, o, save).length
          ? {
              items: placed
                .heldIn(map, o, save)
                .map((entry) => placed.shown(canonWorld, entry, { linkOf: artLink })),
            }
          : {}),
        actions,
      };
    });
  return rows.length ? { objects: rows } : {};
}

function battleView(canonWorld, save, record) {
  const { map, cell, point } = maps.positionOf(canonWorld, save);
  if (!map) return null;
  const doors = doorStatesOf(save, map.id);
  const inSight = seen.inSightNow(canonWorld, save).squares;
  const known = Object.assign(seen.squaresOf(record, map), inSight);
  const on = (square) => Boolean(known[square.x + ',' + square.y]);
  const ground = knownMap(map, on, doors);

  const host = maps.hostOf(canonWorld, save);
  const isPlace = host && Boolean((canonWorld.places || {})[host.id]);
  // Where the player looks from, for the cover each has (L-923).
  const viewer = maps.viewerOf(canonWorld, save) || cell;
  const people = host
    ? Object.values(canonWorld.characters || {})
        .filter((c) => !c.retired)
        .filter((c) =>
          isPlace
            ? c.placeId === host.id || (host.npcIds || []).includes(c.id)
            : c.locationId === host.id && !c.placeId
        )
        .filter((c) => !c.cell || Boolean(inSight[c.cell.x + ',' + c.cell.y]))
        // Their square, for their token (L-642); none for those without one.
        .map((c) => {
          // Down in this save (L-822): dead or knocked out where they fell.
          const down = combat.play.downOf(save, c.id);
          // Where in their square they stand, in feet, and how wide they
          // are (L-922), for their token and the menu's reach.
          const spot = c.cell ? combat.play.spotOf(canonWorld, save, c) : null;
          // Their token picture (L-931): its link and crop only (A5).
          const token = tokens.forPlayer(tokens.tokenOf(c, canonWorld));
          return {
            id: c.id,
            name: c.name,
            ...(c.cell ? { x: c.cell.x, y: c.cell.y } : {}),
            ...(spot && spot.point ? { point: { x: spot.point.x, y: spot.point.y } } : {}),
            ...(spot ? { width: spot.width } : {}),
            ...(down ? { down } : {}),
            // What they carry, once searched where they lie (L-774).
            ...(down && (save.searched || {})[c.id]
              ? {
                  items: placed
                    .carriedBy(canonWorld, save, c)
                    .map((entry) => placed.shown(canonWorld, entry, { linkOf: artLink })),
                }
              : {}),
            // Their side, when they have one (L-824); a figure placed from a
            // stat block says so.
            ...(['hostile', 'party', 'wary'].includes(c.side) ? { side: c.side } : {}),
            ...(c.figure ? { figure: true } : {}),
            ...(token ? { token } : {}),
            // What they are, and what this save has set aside (L-752).
            ...metPeople.typesView(canonWorld, save, c),
            // Their shop, open or shut and when it opens (L-782), and what
            // they sell and pay once the player is near enough to deal (L-783).
            ...trading.viewOf(canonWorld, save, c, { linkOf: artLink }),
            // What an author made them do (L-743), and what their types
            // offer (L-754), a group of figures' too.
            ...customView(canonWorld, save, c, { onMap: true, person: true }),
            // The cover they have from where the player stands (L-828;
            // combat PS2), for Attack's note and the grid.
            ...(spot && combat.position.coverOf(map, doors, viewer, spot)
              ? { cover: combat.position.coverOf(map, doors, viewer, spot) }
              : {}),
          };
        })
    : [];
  return {
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    image: artOf.forPlayer(artOf.mapArt(map)),
    here: { x: cell.x, y: cell.y },
    // The player's own token on it (L-933), as the page draws it; left out
    // with none (initials).
    ...(tokens.forPlayer(save.character && save.character.token)
      ? { you: { token: tokens.forPlayer(save.character.token) } }
      : {}),
    // Where in it, in feet, and how wide the character is (L-922), for the
    // grid view's paths (../loom-canon/map-paths.js).
    herePoint: { x: point.x, y: point.y },
    size: {
      id: sheets.sizeOf(sheets.sheetOf(save)),
      width: sheets.widthOf(sheets.sheetOf(save)),
    },
    host: host ? { id: host.id, name: host.name } : null,
    entries: (map.entries || []).filter(on).map((e) => ({ id: e.id, x: e.x, y: e.y })),
    exits: (map.exits || []).filter(on).map((e) => {
      const next = e.to && e.to !== 'out' ? (canonWorld.battleMaps || {})[e.to.map] : null;
      return {
        id: e.id,
        name: e.name,
        x: e.x,
        y: e.y,
        to: next ? { map: next.id, name: next.name } : 'out',
      };
    }),
    features: (map.features || []).filter(on).map((f) => ({
      id: f.id,
      name: f.name,
      x: f.x,
      y: f.y,
      // A long action's AP (CT4), for the menu's Use (L-837).
      ...(f.long && Number.isInteger(f.long.ap) ? { long: { ap: f.long.ap } } : {}),
      // What an author gave it to do besides Use (L-743).
      ...customView(canonWorld, save, f, { onMap: true }),
    })),
    // The objects there is something to do with that it has seen (L-926): each
    // with its state and what its menu offers this character, at its AP cost.
    ...objectsView(canonWorld, save, map, on),
    // What lies on the squares it has seen (L-773), hidden things only once
    // found: for its markers. What someone carries is sent with them, only
    // once they are down and searched.
    items: placed.seenOn(canonWorld, save, map, on, { linkOf: artLink }),
    // Its areas (#670), as far as they've been seen: a label, never a target.
    areas: seenAreas(map, known, takenSquares(map, cell, people)),
    hereArea: (mapAreas.areaAt(map, cell) || {}).name || null,
    // Its geometry (L-921; its layers of before stored in it, L-928), as far
    // as it's been seen, each door in this save's state: the map a move is
    // planned on, so the grid view's paths are the server's (./known-map.js;
    // L-922).
    ...(ground.geometry ? { geometry: ground.geometry } : {}),
    // Hazards in sight (L-815; EF9): the squares of each in sight now, to
    // draw while it's seen, and the condition it puts on.
    hazards: hazards.seenOn(map, inSight, doors).map(({ hazard, squares }) => {
      const condition = conditions.conditionOf(
        checks.systemOf(canonWorld),
        hazard.effect && hazard.effect.condition
      );
      return {
        id: hazard.id,
        name: hazard.name,
        ...(condition ? { condition: condition.name } : {}),
        squares: squares.map((k) => {
          const [x, y] = k.split(',').map(Number);
          return { x, y };
        }),
      };
    }),
    people,
    fog: {
      seen: seen.pack(known, map.width, map.height),
      inSight: seen.pack(inSight, map.width, map.height),
      // What's in sight now as it is seen (L-924): the outline of the
      // region seen from the player's eyes, in feet, for the fog's edge.
      view: sight.outline(map, maps.viewerOf(canonWorld, save) || cell, doors),
    },
    // The world's own art for kinds of object (L-925), as links (A5).
    ...(objectKindsView(canonWorld) ? { objectKinds: objectKindsView(canonWorld) } : {}),
  };
}

// The world's own ground materials as the page draws them (L-713): id, name
// and the built-in ground each is like, its art as a link only (A5); null
// when it has none.
function ownMaterialsView(canonWorld) {
  const list = (canonWorld && canonWorld.materials) || [];
  if (!list.length) return null;
  return list.map((m) => ({
    id: m.id,
    name: m.name,
    like: m.like,
    ...(artLink(m.art) ? { art: artLink(m.art) } : {}),
  }));
}

// The world's own object kinds as the page draws them (L-924): each kind's
// art as a link, its name and size; null when it has none.
function objectKindsView(canonWorld) {
  const kinds = (canonWorld && canonWorld.objectKinds) || {};
  const out = {};
  Object.keys(kinds).forEach((id) => {
    const k = kinds[id] || {};
    const art = artLink(k.art);
    if (!art && !k.size) return;
    out[id] = {
      ...(art ? { art } : {}),
      ...(Array.isArray(k.size) ? { size: k.size.slice() } : {}),
      ...(k.name ? { name: k.name } : {}),
    };
  });
  return Object.keys(out).length ? out : null;
}

// A map's areas cut down to the squares seen (`known`), those with none
// left out (#670): [{ id, name, squares: [{ x, y }], label: { x, y } }],
// the label on a square clear of what's `taken`.
function seenAreas(map, known, taken) {
  return mapAreas
    .areasOf(map)
    .map(({ area, squares }) => ({ area, squares: squares.filter((k) => known[k]) }))
    .filter(({ squares }) => squares.length)
    .map(({ area, squares }) => ({
      id: area.id,
      name: area.name,
      squares: squares.map((k) => {
        const [x, y] = k.split(',').map(Number);
        return { x, y };
      }),
      label: mapAreas.labelSquare(squares, taken),
    }));
}

// The squares something stands on, that an area's label keeps clear of: the
// player, entries, exits, features and the people in sight (`people`, as
// sent: only they, so where a label goes gives nobody unseen away).
function takenSquares(map, here, people) {
  const at = (c) => c.x + ',' + c.y;
  return new Set(
    [here]
      .concat(map.entries || [], map.exits || [], map.features || [])
      .concat(people.filter((p) => p.x !== undefined))
      .map(at)
  );
}

// The plan shows only while it's for the map the save stands on (L-613), or
// the town it walks (L-664).
function turnView(save, canonWorld) {
  const { n, ap, kept, long, reserved, acted } = turnStateOf(save);
  // With AP off (L-838): whether the turn's action is used, no pool or prices.
  if (canonWorld && apRules.isOff(checks.systemOf(canonWorld))) {
    return {
      n,
      apOff: true,
      acted: Boolean(acted),
      // A town walk's points still go by the pool (20 m each).
      ap,
      pool: apOf(save),
      ...(long ? { long: { name: long.name, put: long.put, need: long.need } } : {}),
      plan: planOn(save) || townPlanOf(save),
    };
  }
  return {
    n,
    ap,
    pool: apOf(save),
    kept,
    // Set aside for a readied attack (L-833).
    ...(reserved ? { reserved } : {}),
    ...(long ? { long: { name: long.name, put: long.put, need: long.need } } : {}),
    plan: planOn(save) || townPlanOf(save),
    // What a step costs this character on a battle map (L-832), for the
    // path preview: { move, difficult, door } (a door's own `ap` first, by id).
    ...(canonWorld ? { prices: pricesView(canonWorld, save) } : {}),
  };
}

function pricesView(canonWorld, save) {
  const prices = pricesFor(canonWorld, save);
  const { map } = maps.positionOf(canonWorld, save);
  // A step's, difficult ground's and a door's, and each door's own (of the
  // map's layers and its geometry, L-922): as the server plans a move.
  const { move, difficult, climb, door, doors } = viewPrices(canonWorld, save, map);
  // And each action's, for the click menu (L-837): a feature's own cost by
  // id; Infinity (a condition's 'never') is sent as null.
  const finite = (n) => (Number.isFinite(n) ? n : null);
  const features = {};
  for (const f of (map && map.features) || []) features[f.id] = finite(prices.of('object', f.ap));
  const actions = {};
  for (const id of ['speak', 'standUp', 'lock', 'object', 'take', 'withdraw', 'dodge', 'attack']) {
    actions[id] = finite(prices.of(id));
  }
  // Changing what is wielded or worn costs only in a fight (L-774).
  actions.equip = combat.play.fightOf(save) ? finite(prices.of('equip')) : 0;
  // Searching the area for what is hidden (L-927) is a standard action.
  actions.search = finite(apRules.tierCost(checks.systemOf(canonWorld), 'standard'));
  return { move, difficult, climb: finite(climb), door, doors, features, actions };
}

module.exports = { mapView, townView, battleView, turnView, combatView };

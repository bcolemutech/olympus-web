'use strict';

const {
  gradeLocation,
  gradePlace,
  gradeEntity,
  gradeCharacter,
  gradeBattleMap,
  gradeRegionMap,
  gradeWorld,
  gradeMaps,
  placeWeights,
  settlementProgress,
  rank,
  QUALITY,
} = require('../../../loom-canon/grading');
const maps = require('../../../loom-canon/maps');
const layerGeometry = require('../../../loom-canon/layer-geometry');
const { nameKey } = require('../../../loom-canon/items');
const business = require('../../../loom-canon/business');
const { systemOf } = require('../../../loom-canon/checks');
const positions = require('../../../loom-canon/positions');
const ground = require('../../../loom-canon/ground');
const { hopsFrom, usersOf } = require('./views');

// The build work list (planning/the-loom-layered-worlds.md §6, L-323 / #392;
// ordered by score, planning/the-loom-grading.md §4.5, L-692 / #553): what to
// build next in a world, most useful first. A place is open to players once
// it is Playable, so closed places come first, growing the world outward from
// where the game is:
//
//   frontier  closed places players are about to reach: next to an open
//             place, the starting location (or `near`) itself, or a place in
//             an open town
//   closed    every other closed place
//
// Each says what opens it (`missing`: the gate's needs). Then comes the work
// that raises the world's score:
//
//   score     every unmet criterion of what is open (places, places in town,
//             characters, battle maps, realms, regions and the world itself),
//             grouped across entities ("12 settlements: town art · 90 points ·
//             the Cartographer page"), most points first. A piece of work's
//             points are the weight it would add times how near to play its
//             place is (§4.4: 3 for open places and their frontier, 1 within
//             two steps, 0.25 beyond), so work where the game is comes first.
//
// Closed places come nearest first (travel steps from `near`, or the start),
// then largest, then by name. Settlements also say whether their town has
// ground (L-653), and points of interest and places in town their battle map
// (L-352, L-628).
//
// Apart from the list, `unplaced` lists the characters without a valid
// position (L-683): a requirement, not a grade, so publishing refuses the
// world until each has one. Each comes with the default the tools suggest.
//
// `traders`, beside it, lists the shops with nothing to sell and those that no
// longer fit the world (L-781).
//
// `softItems`, beside it, lists what the GM has made up and given out in play
// (L-776), for the catalog.
//
// Grades are computed on every call (functions/loom-canon/grading.js), so an
// edit shows on the next one.

const TIERS = ['frontier', 'closed', 'score'];
const GROUP_SHOWN = 10;
const SOFT_SHOWN = 20;
const TRADERS_SHOWN = 20;

// Items list their needs by name; each need on a page is explained once.
const HOW_TO = {
  description:
    'Write a description: update_location for a place, update_place for a place in town, ' +
    'update_faction for a realm, update_region for a region, update_character for a ' +
    'character. Sending the current text again approves it as written. Scores ask for ' +
    `${QUALITY.words.place} words for a place, ${QUALITY.words.character} for a character ` +
    `and ${QUALITY.words.realm} for a realm or region.`,
  residents:
    'Add a character who lives there: add_character (with placeId for a place in town). A ' +
    'settlement needs more people the bigger it is (progress shows have and want); anyone ' +
    'living anywhere in its town counts.',
  lore:
    `Add lore about it: add_lore. An entry counts once it has ${QUALITY.words.lore} words; ` +
    'name every place, place in town, realm or person it is about.',
  town:
    'Lay out the town: add_place (ways in and out with entranceFor), connect_places; check ' +
    'it with get_town.',
  battleMap:
    'Give it a battle map: draw one with set_battle_map, or pick a generic one from ' +
    'list_battle_maps, then assign_battle_map. A generic map opens a place; only its own ' +
    'map, drawn (floors and walls, or art), counts in full toward its score.',
  ground:
    'Give the town its ground: set_town_ground, with its buildings, water, walls and ' +
    'crossings (bridges and fords) in the town’s 0–1000 square, lined up with its art. ' +
    'Doors (place positions) must be on open ground and walkable from a way in; get_town ' +
    'shows what is wrong.',
  drawn:
    'Draw its battle map from data: floors with set_ground and walls with set_walls (doors, ' +
    'windows and objects go in them: set_doors, set_windows, set_objects), or give it art. ' +
    'It is drawn when it has art, or both floors and walls; open country has no walls, so ' +
    'floors with lines or objects (set_lines, set_objects) are drawn. Check it with view_image.',
  look:
    'Paint what its battle map shows for the isometric view a grid is drawn in: `lacking` ' +
    'names the materials (wall/stone) and object kinds with no art made for it (the world’s ' +
    'art set paints the classic ones; art made for another view is not drawn on a grid). Give ' +
    'an object kind isometric art with set_object_art (a studio image marked iso), or choose ' +
    'an art set that paints them (list_art_sets, update_world art.set); a map with artwork ' +
    '(a top-down painting, shown flat) isn’t checked, and one with a floor ' +
    'painting is only checked for its walls, doors, windows and objects.',
  townArt:
    'Give the town art: a town image from the studio’s library, with studio_assign (target ' +
    'town), or upload it on the Cartographer page. Check it with view_image.',
  mapArt:
    'Give it art: an image from the studio’s library with studio_assign (target battleMap, or ' +
    'map for the world map), or upload it on the Cartographer page. A battle map’s art is ' +
    'artwork, the whole map painted from above and shown flat (studio_generate from the ' +
    'map; L-961), or a floor painting under what stands from its data (studio_generate ' +
    'with floor: true; view_image floor: true shows its guide). It is a small bonus: a map ' +
    'drawn from data can reach the top band without it.',
  token:
    'Give them a picture in the circle on a battle map: set_token (a studio image of kind ' +
    'token or portrait, with a crop to frame the face). A character with a stat block shows ' +
    'its picture if they have none of their own. Make one with studio_generate (from a ' +
    'character or stat block).',
  actions:
    'Give it something to do: set_actions adds custom actions ("Pull the lever", "Bribe the ' +
    'guard") to a character, a place or a battle map’s feature, each with a rule for the game ' +
    'master. A battle map wants a feature with one; a point of interest or a place in town ' +
    'wants one on itself, or on a feature or object of its own map. A small bonus: a place ' +
    'can reach the top band without it.',
  types:
    'Say what people are (L-751): update_character with types (merchant, guard, innkeeper ' +
    'and the rest; get_world lists the world’s), or types on a group of figures ' +
    '(place_figures). A settlement wants its named people to span several types, a town ' +
    'its guards and merchants, a city its priests and crafters too; `lacking` names what it ' +
    'still wants. A place’s kind suggests one: a tavern’s keeper is an innkeeper.',
  items:
    'Fill the world with things to find (L-773): first its catalog (add_items; update_world ' +
    'startingItems gives a new character their gear), then items lying on a battle map ' +
    '(set_map_items) or in its containers (set_objects, container.items). A point of interest ' +
    'or a place in town wants some on its own map. What no longer fits the world’s system is ' +
    'put right with update_item (list_items misfits: true).',
  itemArt:
    'Give the catalog’s items pictures: studio_generate, then studio_assign (target item). ' +
    '`lacking` names those with none.',
  carries:
    'Say what people have on them (L-773): update_character with carries, or carries on the ' +
    'stat block they name (set_stat_block), which reaches everyone who names it.',
  traders:
    'Give people shops (L-781): set_business for a character, or a group of figures on a ' +
    'battle map; fromDefaults fills one in from the kind of place or their type, to be looked ' +
    'over. A village wants a tavern or a market; a town three traders with both; a city five, ' +
    'with a smithy and a temple; a great city seven. `lacking` names the kinds still wanted. A ' +
    'shop with nothing to sell doesn’t count.',
  tokens:
    'Give each stat block placed on a battle map a token picture: set_token (target ' +
    'statBlock); `lacking` names them. Make them with studio_generate (from a stat block).',
  terrain:
    'Paint the land with set_ground on its region map: terrain areas (grassland, forest, ' +
    'desert, mountains, ocean, lake, …; list_materials, or the world’s own, ' +
    'set_world_materials), a later one over an earlier. Water counts. view_image shows what ' +
    'is still bare; it is covered at 95%.',
  shapes:
    'Give each region a shape: set_zones on a region map with `region` naming it ' +
    '(add_regions makes the regions). `lacking` names the regions with none.',
  land:
    'A realm’s land is its regions’ shapes: add_regions with factionId, then give a region a ' +
    'zone naming it (set_zones).',
  region:
    'Put the settlement in a region: shape a region over it (set_zones with region; the ' +
    'settlement takes it from where it sits), or name one by hand with update_location regionId.',
  danger:
    'Give the region a danger level with update_region (danger: 0.5 calm to 2 deadly, 1 by ' +
    'default). Journeys across its wilds roll for events by it, with the ground’s own danger ' +
    '(set_wilds).',
  encounters:
    'Write the region’s events on the way with set_encounters (regionId, or a region map’s ' +
    'mapId): rows of { what or text, kind, terrain, weight }, `terrain` naming the ground ' +
    'materials a row fits (list_materials; any if left out). `lacking` names the grounds ' +
    'under the region that no row fits. The world’s table and the built-in events are only ' +
    'the fallback.',
  wildMaps:
    'A bonus: make a generic battle map for each terrain on the land with generate_map (kind ' +
    'wilds, terrain; it is made generic for its scene and terrain). `lacking` names the ' +
    'terrains. Events are played on the world’s map for the ground, else one made on the spot.',
  brief:
    'Set the world’s brief with update_world (brief: genre, tone, era, artDirection): the GM ' +
    'is told it every turn, and the studio uses the art direction as the world’s style.',
  features: 'Name the features on its battle map (the bar, the altar): set_battle_map.',
  exits: 'Place its battle map’s exits: set_battle_map.',
  faction: 'Give them a realm: update_character with factionId.',
  people: 'Add notable people: add_character (with factionId for a realm).',
  hook: 'Give the world an opening hook and a tagline: publish_world.',
  cover:
    'Give the world a cover image: a cover image from the studio’s library, with studio_assign ' +
    '(target cover). Players see it on the Loom’s world list.',
};

// What a group of entities is called, by kind.
const NOUNS = {
  settlement: ['settlement', 'settlements'],
  poi: ['point of interest', 'points of interest'],
  place: ['place in town', 'places in town'],
  character: ['character', 'characters'],
  battleMap: ['battle map', 'battle maps'],
  map: ['region map', 'region maps'],
  faction: ['realm', 'realms'],
  region: ['region', 'regions'],
  world: ['the world', 'the world'],
};

const UNPLACED_SHOWN = 20;

// The characters still to place (L-683), each with a suggested position.
function unplacedOf(world) {
  const unplaced = positions.unplacedCharacters(world);
  if (!unplaced.length) return null;
  return {
    total: unplaced.length,
    characters: unplaced.slice(0, UNPLACED_SHOWN).map(({ character, problem }) => {
      const bare = { ...character };
      for (const field of positions.FIELDS) delete bare[field];
      const suggested = positions.defaultPosition(world, bare);
      return {
        id: character.id,
        name: character.name,
        problem,
        ...(suggested && Object.keys(suggested).length ? { suggested } : {}),
      };
    }),
    howTo:
      'Give each a position with update_character: cell, townPoint or worldPoint, as the ' +
      'problem says (suggested is a default that fits). Publishing refuses the world until ' +
      'everyone has one.',
  };
}

const geoOf = (location) => location.geo || {};
const live = (entity) => Boolean(entity) && !entity.retired;
const round1 = (n) => Math.round(n * 10) / 10;
const isOpenGrade = (grade) => rank(grade) >= rank('playable');

// "1 of 2" style counts for a settlement's people and lore.
function progressOf(world, settlement) {
  const { size, residents, lore } = settlementProgress(world, settlement);
  return {
    size,
    residents: `${residents.have} of ${residents.want}`,
    lore: `${lore.have} of ${lore.want}`,
  };
}
const byTierThenNearest = (a, b) =>
  TIERS.indexOf(a.priority) - TIERS.indexOf(b.priority) ||
  (a.hops ?? Infinity) - (b.hops ?? Infinity) ||
  (b.population || 0) - (a.population || 0) ||
  a.name.localeCompare(b.name);

// The gate's needs: what opens a place.
const gateNeeds = (checklist) =>
  checklist.filter((item) => item.for === 'playable').map((item) => item.need);

function mapInfo(world, entity) {
  const status = maps.kindOf(world, entity) || 'none';
  if (status !== 'own') return { battleMap: status };
  return { battleMap: 'own', drawn: layerGeometry.drawnOf(maps.mapOf(world, entity)) };
}

// Closed places: on the map, and in towns.
function closedItems(world, grades, hops, anchors) {
  const isOpen = (id) => grades.has(id) && isOpenGrade(grades.get(id).grade);
  const items = [];
  for (const place of Object.values(world.locations).filter(live)) {
    const { grade, band, score, checklist } = grades.get(place.id);
    if (isOpenGrade(grade)) continue;
    const geo = geoOf(place);
    const settled = geo.kind === 'settlement';
    const nextToOpen = (place.connections || []).some(isOpen);
    items.push({
      priority: anchors.has(place.id) || nextToOpen ? 'frontier' : 'closed',
      type: 'location',
      id: place.id,
      name: place.name,
      kind: geo.kind || 'place',
      grade,
      band,
      score,
      hops: hops.has(place.id) ? hops.get(place.id) : null,
      ...(settled ? { population: Math.round(geo.population || 0) } : {}),
      missing: gateNeeds(checklist),
      // Counts, so "missing residents" reads as "1 of 2", not "nobody".
      ...(settled ? { progress: progressOf(world, place) } : {}),
      ...(settled ? { ground: ground.hasGround(place) } : mapInfo(world, place)),
    });
  }
  // Places inside towns (L-343): a closed place in an open town is reachable.
  for (const place of Object.values(world.places || {}).filter(live)) {
    const settlement = world.locations[place.locationId];
    if (!live(settlement)) continue;
    const { grade, band, score, checklist } = gradePlace(world, place);
    if (isOpenGrade(grade)) continue;
    items.push({
      priority: isOpen(settlement.id) ? 'frontier' : 'closed',
      type: 'place',
      id: place.id,
      name: place.name,
      kind: 'place',
      grade,
      band,
      score,
      hops: hops.has(settlement.id) ? hops.get(settlement.id) : null,
      town: { id: settlement.id, name: settlement.name },
      missing: gateNeeds(checklist),
      ...mapInfo(world, place),
    });
  }
  return items;
}

// Everything that can still score, with how near play its place is.
function scorable(world, grades) {
  const weights = placeWeights(world, grades);
  const { far, play } = QUALITY.nearness;
  const weightOf = (locationId) => weights.get(locationId) ?? far;
  const settlementsOf = (test) =>
    Object.values(world.locations).filter(
      (l) => live(l) && geoOf(l).kind === 'settlement' && test(l)
    );
  const most = (ids) => (ids.length ? Math.max(...ids.map(weightOf)) : far);
  const out = [];
  for (const location of Object.values(world.locations).filter(live)) {
    const graded = grades.get(location.id);
    // A closed place scores nothing yet: the gate's work comes first.
    if (!isOpenGrade(graded.grade)) continue;
    out.push({
      type: 'location',
      kind: geoOf(location).kind === 'settlement' ? 'settlement' : 'poi',
      entity: location,
      graded,
      nearness: weightOf(location.id),
    });
  }
  for (const place of Object.values(world.places || {}).filter(live)) {
    if (!live(world.locations[place.locationId])) continue;
    const graded = gradePlace(world, place);
    if (!isOpenGrade(graded.grade)) continue;
    out.push({
      type: 'place',
      kind: 'place',
      entity: place,
      graded,
      nearness: weightOf(place.locationId),
    });
  }
  for (const character of Object.values(world.characters || {}).filter(live)) {
    out.push({
      type: 'character',
      kind: 'character',
      entity: character,
      graded: gradeCharacter(world, character),
      nearness: weightOf(character.locationId),
    });
  }
  for (const map of Object.values(world.battleMaps || {}).filter(live)) {
    const homes = usersOf(world, map.id).map((user) =>
      user.type === 'location' ? user.id : (world.places[user.id] || {}).locationId
    );
    out.push({
      type: 'battleMap',
      kind: 'battleMap',
      entity: map,
      graded: gradeBattleMap(world, map),
      nearness: most(homes),
    });
  }
  for (const faction of Object.values(world.factions || {}).filter(live)) {
    const homes = settlementsOf((l) => (l.factionIds || []).includes(faction.id));
    out.push({
      type: 'faction',
      kind: 'faction',
      entity: faction,
      graded: gradeEntity(world, 'faction', faction),
      nearness: most(homes.map((l) => l.id)),
    });
  }
  for (const region of Object.values(world.regions || {}).filter(live)) {
    const homes = settlementsOf(
      (l) => geoOf(l).regionId === region.id || (region.locationIds || []).includes(l.id)
    );
    out.push({
      type: 'region',
      kind: 'region',
      entity: region,
      graded: gradeEntity(world, 'region', region),
      nearness: most(homes.map((l) => l.id)),
    });
  }
  // Region maps (L-718): their terrain and their regions' shapes. A map is as
  // near play as the place that opens it on the top map; the top map is where
  // play begins.
  const frames = require('../../../loom-canon/frames');
  const mapsOf = frames.playWorld(world);
  const mapNearness = (id) => {
    if (id === mapsOf.topMapId) return play;
    let at = id;
    for (let hops = 0; hops < 32; hops++) {
      const parent = (mapsOf.maps[at] || {}).parent;
      if (!parent) return far;
      if (parent.mapId === mapsOf.topMapId) return parent.placeId ? weightOf(parent.placeId) : far;
      at = parent.mapId;
    }
    return far;
  };
  for (const [id, map] of Object.entries(mapsOf.maps || {})) {
    if (map.kind !== 'region' || map.retired || map.template || map.instanceOf) continue;
    out.push({
      type: 'map',
      kind: 'map',
      entity: { id, name: map.name || id },
      graded: gradeRegionMap(world, { ...map, id }),
      nearness: mapNearness(id),
    });
  }
  const summary = gradeWorld(world);
  out.push({
    type: 'world',
    kind: 'world',
    entity: { id: world.id, name: world.name },
    graded: { grade: 'playable', band: summary.band, criteria: summary.criteria },
    nearness: play,
  });
  return out;
}

// The unmet criteria, grouped by criterion (and the work it asks for).
function scoreGroups(
  world,
  grades,
  { kind, grade, band, need, entityLimit = GROUP_SHOWN, entityOffset = 0 }
) {
  const groups = new Map();
  for (const { type, kind: entityKind, entity, graded, nearness } of scorable(world, grades)) {
    if (kind && entityKind !== kind) continue;
    if (grade && graded.grade !== grade) continue;
    if (band && graded.band !== band) continue;
    for (const criterion of graded.criteria || []) {
      if (criterion.met) continue;
      if (need && criterion.need !== need && !(need === 'battleMap' && criterion.need === 'drawn'))
        continue;
      const missingWeight = criterion.weight * (1 - criterion.progress);
      // The same work with the same tool: realms and regions apart, say.
      const key = `${criterion.id}:${criterion.need}:${criterion.tool}`;
      if (!groups.has(key)) {
        groups.set(key, {
          criterion: criterion.id,
          label: criterion.label,
          need: criterion.need,
          tool: criterion.tool,
          weight: criterion.weight,
          entities: [],
        });
      }
      groups.get(key).entities.push({
        type,
        kind: entityKind,
        id: entity.id,
        name: entity.name,
        band: graded.band,
        points: round1(missingWeight * nearness),
        message: criterion.message,
        ...(criterion.have !== undefined ? { have: criterion.have, want: criterion.want } : {}),
        ...(criterion.lacking ? { lacking: criterion.lacking } : {}),
      });
    }
  }
  return [...groups.values()]
    .map((group) => {
      const entities = group.entities.sort(
        (a, b) => b.points - a.points || a.name.localeCompare(b.name)
      );
      const points = round1(entities.reduce((sum, e) => sum + e.points, 0));
      const kinds = [...new Set(entities.map((e) => e.kind))];
      const plural = entities.length === 1 ? 0 : 1;
      const noun =
        kinds.length === 1
          ? NOUNS[kinds[0]][plural]
          : kinds.every((k) => k === 'poi' || k === 'place')
            ? ['place', 'places'][plural]
            : ['entity', 'entities'][plural];
      const count = kinds[0] === 'world' ? '' : `${entities.length} `;
      return {
        priority: 'score',
        type: 'criterion',
        criterion: group.criterion,
        label: group.label,
        need: group.need,
        tool: group.tool,
        weight: group.weight,
        count: entities.length,
        points,
        summary: `${count}${noun}: ${group.label.toLowerCase()} · ${points} points · ${group.tool}`,
        // Paged within the criterion (L-395): entityLimit from entityOffset.
        entities: entities.slice(entityOffset, entityOffset + entityLimit),
        ...(entityOffset ? { entityOffset } : {}),
        ...(entities.length > entityOffset + entityLimit
          ? {
              more: entities.length - entityOffset - entityLimit,
              nextEntityOffset: entityOffset + entityLimit,
            }
          : {}),
      };
    })
    .sort(
      (a, b) => b.points - a.points || b.weight - a.weight || a.criterion.localeCompare(b.criterion)
    );
}

/**
 * The soft items the GM has given out in play that the catalog hasn't got
 * (planning/inventory.md §4.5; L-776), most often given first, or null. One
 * leaves the list once the catalog has an item of its name, retired or not.
 */
function softItemsOf(world, given) {
  const known = new Set(Object.values(world.items || {}).map((i) => nameKey(i.name)));
  const list = given
    .filter((s) => !known.has(nameKey(s.name)))
    .sort((a, b) => b.times - a.times || a.name.localeCompare(b.name));
  if (!list.length) return null;
  return {
    total: list.length,
    tool: 'add_items',
    note:
      'Made up by the game master and handed out in play, with no numbers of their own. Add ' +
      'the ones worth keeping to the catalog; what players already carry stays as it is.',
    items: list.slice(0, SOFT_SHOWN).map(({ name, kind, value, weight, description, times }) => ({
      name,
      kind,
      value,
      weight,
      ...(description ? { description } : {}),
      times,
    })),
  };
}

/**
 * The shops that want looking at (L-781), or null: those with nothing to sell,
 * and those that no longer fit the world, each with why.
 */
function tradersToFix(world) {
  const system = systemOf(world);
  const list = business
    .tradersOf(world)
    .map(({ target, id, name, business: own, holder }) => ({
      target,
      id,
      name,
      ...(business.sells({ business: own }) ? {} : { nothingToSell: true }),
      misfits: business.validate(world, system, own, holder),
    }))
    .filter((t) => t.nothingToSell || t.misfits.length);
  if (!list.length) return null;
  return {
    total: list.length,
    tool: 'set_business',
    traders: list.slice(0, TRADERS_SHOWN).map(({ misfits, ...t }) => ({
      ...t,
      ...(misfits.length ? { misfits } : {}),
    })),
  };
}

function workList(
  world,
  {
    kind,
    grade,
    band,
    need,
    near,
    limit,
    offset,
    entityLimit = GROUP_SHOWN,
    entityOffset = 0,
    softItems = [],
  }
) {
  const start = (world.rules || {}).startingLocationId;
  const usable = (id) => Boolean(id && world.locations[id] && !world.locations[id].retired);
  const origin = usable(near) ? near : usable(start) ? start : null;
  const hops = origin ? hopsFrom(world, origin) : new Map();
  const anchors = new Set([start, near].filter(usable));

  const grades = new Map(
    Object.values(world.locations)
      .filter(live)
      .map((l) => [l.id, gradeLocation(world, l)])
  );

  const closed = closedItems(world, grades, hops, anchors)
    .filter(
      (item) =>
        (!kind || item.kind === kind) &&
        (!grade || item.grade === grade) &&
        (!band || item.band === band) &&
        (!need ||
          item.missing.includes(need) ||
          (need === 'ground' && item.ground === false) ||
          (need === 'battleMap' && item.battleMap && item.battleMap !== 'own'))
    )
    .sort(byTierThenNearest);
  const matching = closed
    .concat(
      mapItems(world).filter((item) => (!kind || kind === 'map') && (!band || item.band === band))
    )
    .concat(scoreGroups(world, grades, { kind, grade, band, need, entityLimit, entityOffset }));

  const byTier = Object.fromEntries(TIERS.map((tier) => [tier, 0]));
  for (const item of matching) byTier[item.priority] += 1;
  const page = matching.slice(offset, offset + limit);
  const summary = gradeWorld(world);
  const result = {
    completion: summary.places,
    world: { score: summary.score, band: summary.band },
    origin: origin ? { id: origin, name: world.locations[origin].name } : null,
    total: matching.length,
    byTier,
    offset,
    count: page.length,
    items: page,
    howTo: Object.fromEntries(
      [
        ...new Set(
          page
            .flatMap((item) => (item.priority === 'score' ? [item.need] : item.missing))
            .concat(need ? [need] : [])
        ),
      ].map((n) => [n, HOW_TO[n] || n])
    ),
  };
  if (offset + page.length < matching.length) result.nextOffset = offset + page.length;
  const unplaced = unplacedOf(world);
  if (unplaced) result.unplaced = unplaced;
  const shops = tradersToFix(world);
  if (shops) result.traders = shops;
  const soft = softItemsOf(world, softItems);
  if (soft) result.softItems = soft;
  return result;
}

// Maps made with the map tools (L-905; planning/map-levels.md §4.7), each
// still closed, with what it lacks: their places in today's shape are on the
// list already, so maps carried over from today's world (migratedFrom) are
// left to them.
function mapItems(world) {
  const tree = gradeMaps(world);
  if (!tree) return [];
  const play = require('../../../loom-canon/frames').playWorld(world);
  const out = [];
  const walk = (node, depth) => {
    const map = (play.maps || {})[node.mapId] || {};
    if (!map.migratedFrom && rank(node.grade) < rank('playable')) {
      out.push({
        priority: 'closed',
        kind: 'map',
        mapKind: node.kind,
        id: node.mapId,
        name: node.name,
        grade: node.grade,
        band: node.band,
        depth,
        missing: [],
        lacks: node.lacks,
        tool: 'get_map',
      });
    }
    for (const child of node.children || []) walk(child, depth + 1);
  };
  walk(tree, 0);
  return out;
}

/**
 * A world's biggest gaps (L-693): the first `count` groups of score work, as
 * list_work orders them (most points first), in short, for the Cartographer
 * page.
 */
function biggestGaps(world, count = 5) {
  const grades = new Map(
    Object.values(world.locations)
      .filter(live)
      .map((l) => [l.id, gradeLocation(world, l)])
  );
  return scoreGroups(world, grades, {})
    .slice(0, count)
    .map(({ criterion, label, need, tool, count: entities, points, summary }) => ({
      criterion,
      label,
      need,
      tool,
      count: entities,
      points,
      summary,
    }));
}

module.exports = {
  GROUP_SHOWN,
  workList,
  biggestGaps,
  TIERS,
};

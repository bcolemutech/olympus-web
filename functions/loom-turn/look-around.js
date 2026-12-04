'use strict';

/**
 * Look, off the battle map (planning/click-actions.md §4.3, CK2; L-742 /
 * #941): a place in town, a place or a route on the world or a region map,
 * or a spot of ground (in the street of a town with ground, or open country
 * on a map with wilds), described by NARRATE from canon and what the save
 * has found, never from what it hasn't. Free, as "What's here?" on a battle
 * map is (./looking.js lookAt).
 *
 *   lookAround(canonWorld, save, target, { found, townSeen })
 *     → { refused }              nothing the save knows of there
 *     | { at, inSight, facts, empty: false }
 *
 * `target` is { place }, { route: { from, to } } or { point: { x, y } }.
 * `found` is the places the save has found in its town (./town-found.js;
 * null when it knows the town whole); `townSeen` the squares it has seen of
 * it (./town-seen.js squaresOf), for a spot in the street.
 *
 * Only what the save may know is said: a place in town it has found, a
 * world place it has discovered, a route between two of those, and the
 * people at a place only while it stands there.
 *
 * Pure.
 */

const town = require('../loom-canon/town');
const ground = require('../loom-canon/ground');
const paths = require('../loom-canon/town-paths');
const routes = require('../loom-canon/routes');
const travel = require('../loom-canon/travel');
const clock = require('../loom-canon/clock');
const materials = require('../loom-canon/materials');
const wildPlan = require('../loom-canon/wild-plan');
const { isPlaceOpen, isPlayable } = require('../loom-canon/grading');
const { discoveredBy } = require('./discovery');
// ./wild-journeys.js needs ./adjudicate.js: required when used.
const wildJourneys = () => require('./wild-journeys');

const UNSEEN_PLACE = "You don't know that place.";
const live = (e) => Boolean(e) && !e.retired;
const isPoint = (p) => Boolean(p) && Number.isFinite(p.x) && Number.isFinite(p.y);
const ROUTE_WORDS = { road: 'A road', trail: 'A trail', sea: 'A sea route' };

function andList(names) {
  if (names.length <= 1) return names.join('');
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

function metresWords(metres) {
  return metres >= 1000
    ? 'about ' + (metres / 1000).toFixed(1) + ' km'
    : 'about ' + Math.max(5, Math.round(metres / 5) * 5) + ' m';
}

// What the save knows of the world map's places.
function knownPlaces(canonWorld, save) {
  const ids = new Set(discoveredBy(canonWorld, save));
  if (save.location) ids.add(save.location);
  return ids;
}

// Where the save stands in town, as a town point (on the street, or at the
// door of the place it is at), or null.
function townFrom(save, here) {
  if (here.point) return here.point;
  return here.place && isPoint(here.place.position) ? here.place.position : null;
}

// The people at a place the save stands in, off its map: those the place
// keeps (`placeId`), not standing on a map.
function peopleAt(canonWorld, place) {
  return Object.values(canonWorld.characters || {})
    .filter((c) => live(c) && c.placeId === place.id && !c.cell)
    .map((c) => 'Someone there: ' + c.name + (c.description ? ', ' + c.description : '') + '.');
}

// ── A place in town ───────────────────────────────

function townPlace(canonWorld, save, place, found) {
  const here = town.positionOf(canonWorld, save);
  const standing = Boolean(here.place) && here.place.id === place.id;
  if (!standing && (!live(place) || (found && !found.has(place.id)))) {
    return { refused: UNSEEN_PLACE };
  }
  const settlement = canonWorld.locations[place.locationId];
  const facts = [
    'A place in ' +
      settlement.name +
      ': ' +
      place.name +
      (place.kind ? ' (' + place.kind + ')' : '') +
      (place.description ? ', ' + place.description : '') +
      '.',
  ];
  if (town.isEntrance(place)) facts.push('It is a way in and out of town.');
  if (place.retired) facts.push('It is gone now.');
  else if (!isPlaceOpen(canonWorld, place)) facts.push('Its way in is closed.');
  if (standing) {
    facts.push(save.mapId ? 'The player is inside it.' : 'The player stands at it.');
    if (!save.mapId) facts.push(...peopleAt(canonWorld, place));
  } else {
    const from = townFrom(save, here);
    if (from && isPoint(place.position)) {
      facts.push(
        'It is ' +
          metresWords(town.townMetres(settlement, from, place.position)) +
          ' from the player.'
      );
    }
  }
  return { at: place.name, inSight: true, facts, empty: false };
}

// ── A place on the world or a region map ─────────

function worldPlace(canonWorld, save, place) {
  if (
    place.id !== save.location &&
    (!live(place) || !knownPlaces(canonWorld, save).has(place.id))
  ) {
    return { refused: UNSEEN_PLACE };
  }
  const geo = place.geo || {};
  const kind =
    geo.kind === 'settlement'
      ? geo.capital
        ? 'A capital'
        : geo.port
          ? 'A port'
          : 'A settlement'
      : 'A point of interest';
  const people = geo.kind === 'settlement' && geo.population ? Math.round(geo.population) : 0;
  const facts = [
    kind +
      ': ' +
      place.name +
      (people ? ', home to some ' + people.toLocaleString('en-US') + ' people' : '') +
      (place.description ? '. ' + place.description : '') +
      (/[.!?]$/.test(place.description || '') ? '' : '.'),
  ];
  if (place.retired) facts.push('It is gone now.');
  else if (!isPlayable(canonWorld, place)) facts.push('Its way in is closed.');
  if (place.id === save.location) {
    facts.push('The player is here.');
  } else {
    const trip =
      save.location && travel.trip(canonWorld, save.location, place.id, clock.timeOf(save));
    if (trip) facts.push('A way leads there from here: ' + trip.label + '.');
  }
  return { at: place.name, inSight: true, facts, empty: false };
}

// ── A route ───────────────────────────────────────

function route(canonWorld, save, link) {
  const known = knownPlaces(canonWorld, save);
  const a = link && canonWorld.locations[link.from];
  const b = link && canonWorld.locations[link.to];
  const joined = a && b && (a.connections || []).includes(b.id);
  if (!joined || !known.has(a.id) || !known.has(b.id) || !live(a) || !live(b)) {
    return { refused: "You don't know that way." };
  }
  const kind = town.routeBetween(canonWorld, a.id, b.id);
  const facts = [(ROUTE_WORDS[kind] || 'A way') + ' between ' + a.name + ' and ' + b.name + '.'];
  const miles = routes.ownUnit(canonWorld) ? null : routes.routeMiles(canonWorld, a.id, b.id);
  if (miles !== null) facts.push('It is some ' + routes.roundMiles(miles) + ' miles long.');
  const from = save.location === a.id ? a : save.location === b.id ? b : null;
  if (from) {
    const trip = travel.trip(canonWorld, from.id, from === a ? b.id : a.id, clock.timeOf(save));
    if (trip) facts.push('From here, it takes ' + trip.label + '.');
  }
  return {
    at: (ROUTE_WORDS[kind] || 'the way').toLowerCase() + ' to ' + (from === b ? a : b).name,
    inSight: true,
    facts,
    empty: false,
  };
}

// ── A spot of ground ──────────────────────────────

// In the street of the town the save walks (L-662): seen before, the
// nearest places it has found, and how far.
function streetSpot(canonWorld, save, point, found, townSeen) {
  const settlement = canonWorld.locations[save.location];
  const g = ground.groundOf(settlement);
  const square = paths.squareFor(g, point) || paths.squareAt(point);
  const side = paths.SIDE / paths.CELL;
  if (!square || !townSeen || townSeen[square.y * side + square.x] !== 1) {
    return { refused: "You haven't seen that spot." };
  }
  const facts = ['A spot in the streets of ' + settlement.name + '.'];
  const near = town
    .placesOf(canonWorld, settlement.id)
    .filter((p) => (!found || found.has(p.id)) && isPoint(p.position))
    .map((p) => ({ p, m: town.townMetres(settlement, point, p.position) }))
    .filter((n) => n.m <= 100)
    .sort((x, y) => x.m - y.m)
    .slice(0, 3);
  if (near.length) {
    facts.push(
      'Near it: ' + andList(near.map((n) => n.p.name + ' (' + metresWords(n.m) + ')')) + '.'
    );
  }
  const here = townFrom(save, town.positionOf(canonWorld, save));
  if (here) {
    facts.push(
      'It is ' + metresWords(town.townMetres(settlement, here, point)) + ' from the player.'
    );
  }
  return { at: 'a spot in the street', inSight: true, facts, empty: false };
}

// Open country on a map with wilds (L-363): its ground and the nearest place
// the save knows.
function openCountry(canonWorld, save, point) {
  const bounds = wildPlan.boundsOf(canonWorld);
  if (
    !wildJourneys().settingsFor(canonWorld) ||
    !bounds ||
    point.x < 0 ||
    point.y < 0 ||
    point.x > bounds.width ||
    point.y > bounds.height
  ) {
    return { refused: "There's nothing there to look at." };
  }
  const g = wildPlan.groundAt(canonWorld, [point.x, point.y]);
  const m = g && g.material && materials.materialOf('ground', g.material, canonWorld.materials);
  const name = ((m && m.name) || (g && g.material) || 'open ground').toLowerCase();
  const facts = ['Open country: ' + name + '.'];
  const scale = wildPlan.scaleOf(canonWorld);
  const unit = routes.ownUnit(canonWorld)
    ? ((canonWorld.map && canonWorld.map.distance) || {}).unit || 'units'
    : 'miles';
  let nearest = null;
  for (const id of knownPlaces(canonWorld, save)) {
    const loc = canonWorld.locations[id];
    const at = loc && loc.geo;
    if (!live(loc) || !at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) continue;
    const d = Math.hypot(at.x - point.x, at.y - point.y);
    if (!nearest || d < nearest.d) nearest = { loc, d };
  }
  if (nearest && scale) {
    facts.push(
      'The nearest place the player knows is ' +
        nearest.loc.name +
        ', some ' +
        Math.max(1, Math.round(nearest.d * scale)) +
        ' ' +
        unit +
        ' away.'
    );
  }
  return { at: 'open country', inSight: true, facts, empty: false };
}

function lookAround(canonWorld, save, target, { found = null, townSeen = null } = {}) {
  if (target.place) {
    const id = String(target.place);
    const inTown = (canonWorld.places || {})[id];
    if (inTown && inTown.locationId === save.location) {
      return townPlace(canonWorld, save, inTown, found);
    }
    const place = canonWorld.locations[id];
    return place ? worldPlace(canonWorld, save, place) : { refused: UNSEEN_PLACE };
  }
  if (target.route) return route(canonWorld, save, target.route);
  if (target.point && isPoint(target.point)) {
    const point = { x: Number(target.point.x), y: Number(target.point.y) };
    const settlement = save.location && canonWorld.locations[save.location];
    if (target.street) {
      if (!settlement || !ground.hasGround(settlement)) return { refused: "You're not in a town." };
      return streetSpot(canonWorld, save, point, found, townSeen);
    }
    return openCountry(canonWorld, save, point);
  }
  return { refused: "There's nothing there to look at." };
}

/** Whether a look is at something off the battle map (L-742). */
function isAround(target) {
  return Boolean(target && (target.place || target.route || target.point));
}

module.exports = { lookAround, isAround };
